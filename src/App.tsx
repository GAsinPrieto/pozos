import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MapPin, Radar } from 'lucide-react';
import { LayerPanel } from './components/LayerPanel';
import { PozoPanel } from './components/PozoPanel';
import { Toolbar } from './components/Toolbar';
import { WellFinderPanel } from './components/WellFinderPanel';
import { WorkspaceCanvas, type CameraState } from './components/WorkspaceCanvas';
import { cvClient } from './cv/client';
import { generateDemoPhotoFiles } from './cv/demoGenerator';
import { DEFAULT_WELL_SEARCH_CONFIG } from './cv/wellFinder';
import { usePwaInstall } from './hooks/usePwaInstall';
import {
  DEFAULT_PROJECT_ID,
  deleteImageBlob,
  loadImageBlob,
  loadProjectState,
  saveImageBlob,
  saveProjectState,
} from './storage/db';
import type {
  ActiveProposal,
  BlendMode,
  ConfidenceZone,
  ConfidenceZoneKind,
  ControlPointPair,
  LayerTransform,
  NegativeSample,
  PhotoLayer,
  PhotoPairMatchSummary,
  PozoMarker,
  ProjectState,
  ToolMode,
  WellCandidate,
  WellHeatmapData,
  WellSearchConfig,
} from './types/project';
import {
  exportCompositePng,
  exportFullProjectBundle,
  exportPozosCsv,
  exportPozosJson,
  parseProjectBundle,
} from './utils/exporter';
import {
  composeImageSimilarityToWorld,
  getLayerWorldCorners,
  solveSimilarityProcrustes,
  worldToImage,
  type Point2D,
} from './utils/geometry';
import { decodePhotoBlob } from './utils/imageLoader';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [projectName, setProjectName] = useState('Proyecto Pozos');
  const [layers, setLayers] = useState<PhotoLayer[]>([]);
  const [pozos, setPozos] = useState<PozoMarker[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [selectedPozoId, setSelectedPozoId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('transform');
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 0.75 });
  const [showPozos, setShowPozos] = useState(true);
  const [curtainEnabled, setCurtainEnabled] = useState(false);

  const [bitmaps, setBitmaps] = useState<Map<string, ImageBitmap>>(() => new Map());
  const [thumbnails, setThumbnails] = useState<Map<string, string>>(() => new Map());
  const [pairSummaries, setPairSummaries] = useState<Map<string, PhotoPairMatchSummary>>(
    () => new Map()
  );

  const [activeProposal, setActiveProposal] = useState<ActiveProposal | null>(null);
  const [proposalDiffActive, setProposalDiffActive] = useState(false);
  const [controlPoints, setControlPoints] = useState<ControlPointPair[]>([]);

  // Missing Well Finder state
  const [rightTab, setRightTab] = useState<'pozos' | 'finder'>('pozos');
  const [confidenceZones, setConfidenceZones] = useState<ConfidenceZone[]>([]);
  const [drawZoneKind, setDrawZoneKind] = useState<ConfidenceZoneKind>('priority');
  const [wellSearchConfig, setWellSearchConfig] = useState<WellSearchConfig>(
    DEFAULT_WELL_SEARCH_CONFIG
  );
  const [wellCandidates, setWellCandidates] = useState<WellCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [wellHeatmap, setWellHeatmap] = useState<WellHeatmapData | null>(null);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.5);
  const [negativeSamples, setNegativeSamples] = useState<NegativeSample[]>([]);

  const [busyStatus, setBusyStatus] = useState<{ message: string; percent: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'success' | 'warn' } | null>(
    null
  );
  const [mobilePanel, setMobilePanel] = useState<'canvas' | 'layers' | 'pozos'>('canvas');
  const [hydrated, setHydrated] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const { canInstall, isOnline, promptInstall } = usePwaInstall();

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'warn' = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4600);
  }, []);

  const baseLayer = useMemo(
    () => layers.find((l) => l.isBase) ?? layers[0],
    [layers]
  );

  const fitViewToLayers = useCallback((targetLayers: PhotoLayer[]) => {
    const visible = targetLayers.filter((l) => l.visible);
    if (visible.length === 0) {
      setCamera({ x: 0, y: 0, zoom: 0.8 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const l of visible) {
      for (const c of getLayerWorldCorners(l)) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.x > maxX) maxX = c.x;
        if (c.y > maxY) maxY = c.y;
      }
    }
    const w = Math.max(100, maxX - minX);
    const h = Math.max(100, maxY - minY);
    const viewportW = Math.max(320, window.innerWidth - (window.innerWidth >= 768 ? 660 : 24));
    const viewportH = Math.max(300, window.innerHeight - 100);
    const zoom = Math.max(0.12, Math.min(2.2, Math.min(viewportW / w, viewportH / h) * 0.86));
    setCamera({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom });
  }, []);

  // Hydrate saved project + image blobs from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await loadProjectState(DEFAULT_PROJECT_ID);
        if (!saved || cancelled) {
          setHydrated(true);
          return;
        }

        const loadedBitmaps = new Map<string, ImageBitmap>();
        const loadedThumbs = new Map<string, string>();
        const validLayers: PhotoLayer[] = [];

        for (const layer of saved.layers) {
          const blob = await loadImageBlob(layer.blobId);
          if (!blob) continue;
          const decoded = await decodePhotoBlob(blob);
          loadedBitmaps.set(layer.id, decoded.bitmap);
          loadedThumbs.set(layer.id, decoded.thumbnailUrl);
          validLayers.push(layer);

          // Re-index features in background worker for instant alignment
          cvClient
            .registerImage(
              layer.id,
              decoded.rgba,
              decoded.rgbaWidth,
              decoded.rgbaHeight,
              decoded.width,
              decoded.height,
              decoded.exif
            )
            .catch(() => {});
        }

        if (cancelled) return;
        setProjectName(saved.name || 'Proyecto Pozos');
        setLayers(validLayers);
        setPozos(saved.pozos || []);
        setConfidenceZones(saved.confidenceZones || []);
        setBitmaps(loadedBitmaps);
        setThumbnails(loadedThumbs);
        if (validLayers.length > 0) {
          setSelectedLayerId(validLayers[validLayers.length - 1].id);
          fitViewToLayers(validLayers);
        }
      } catch (err) {
        console.error('Error cargando proyecto guardado:', err);
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fitViewToLayers]);

  // Auto-save project metadata to IndexedDB whenever layers/pozos change
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      const state: ProjectState = {
        id: DEFAULT_PROJECT_ID,
        name: projectName,
        layers,
        pozos,
        confidenceZones,
        updatedAt: Date.now(),
      };
      saveProjectState(state).catch((err) => console.error('Error guardando proyecto:', err));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, projectName, layers, pozos, confidenceZones]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'v' || e.key === 'V') setToolMode('pan');
      else if (e.key === 't' || e.key === 'T') setToolMode('transform');
      else if (e.key === 'p' || e.key === 'P') setToolMode('pozo');
      else if (e.key === 'c' || e.key === 'C') setToolMode('control-points');
      else if (e.key === 'z' || e.key === 'Z') {
        setDrawZoneKind('priority');
        setToolMode('confidence-zone');
        setRightTab('finder');
      } else if (e.key === 'Escape') {
        if (activeProposal) {
          setLayers((prev) =>
            prev.map((l) =>
              l.id === activeProposal.targetLayerId
                ? { ...l, transform: activeProposal.originalTransform }
                : l
            )
          );
          setActiveProposal(null);
          setProposalDiffActive(false);
        } else if (controlPoints.length > 0) {
          setControlPoints([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeProposal, controlPoints.length]);

  const proposeAlignmentForLayer = useCallback(
    async (
      targetLayer: PhotoLayer,
      refLayer: PhotoLayer,
      silentIfLowConfidence = false
    ) => {
      setBusyStatus({ message: `Buscando zonas similares en ${targetLayer.name}...`, percent: 25 });
      try {
        const { hypotheses } = await cvClient.alignPair(
          refLayer.id,
          refLayer.transform,
          targetLayer.id,
          (message, percent) => setBusyStatus({ message, percent })
        );

        const best = hypotheses[0];
        if (!best || best.inliers < 4) {
          if (!silentIfLowConfidence) {
            showToast(
              'No se encontraron suficientes zonas idénticas automáticamente. Prueba «Puntos guía» (2+ clics) para alinear manualmente.',
              'warn'
            );
          }
          return false;
        }

        if (silentIfLowConfidence && (best.inliers < 6 || best.confidence < 0.38)) {
          showToast(
            `${targetLayer.name} añadida. Pulsa «Auto» o «Puntos guía» para alinearla sobre la base.`,
            'info'
          );
          return false;
        }

        const originalTransform = { ...targetLayer.transform };
        setActiveProposal({
          targetLayerId: targetLayer.id,
          referenceLayerId: refLayer.id,
          originalTransform,
          hypotheses,
          activeIndex: 0,
        });
        setProposalDiffActive(false);
        setSelectedLayerId(targetLayer.id);

        // Live-preview the top hypothesis with semi-transparent overlay
        setLayers((prev) =>
          prev.map((l) =>
            l.id === targetLayer.id
              ? {
                  ...l,
                  visible: true,
                  opacity: l.opacity > 0.85 ? 0.72 : l.opacity,
                  transform: best.proposedTransform,
                }
              : l
          )
        );
        return true;
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Error analizando la superposición.',
          'warn'
        );
        return false;
      } finally {
        setBusyStatus(null);
      }
    },
    [showToast]
  );

  // Upload and register photo files
  const handleFilesAdded = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setBusyStatus({ message: 'Cargando y analizando fotos...', percent: 15 });

      try {
        const addedLayers: PhotoLayer[] = [];
        const newBitmaps = new Map(bitmaps);
        const newThumbs = new Map(thumbnails);

        const existingHasBase = layers.some((l) => l.isBase);

        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          setBusyStatus({
            message: `Procesando ${file.name} (${i + 1}/${files.length})...`,
            percent: Math.round(((i + 0.25) / files.length) * 75),
          });

          const decoded = await decodePhotoBlob(file);
          const layerId = makeId('layer');
          const blobId = makeId('blob');

          await saveImageBlob(blobId, file);

          const { fingerprint } = await cvClient.registerImage(
            layerId,
            decoded.rgba,
            decoded.rgbaWidth,
            decoded.rgbaHeight,
            decoded.width,
            decoded.height,
            decoded.exif
          );

          const isFirstBase = !existingHasBase && layers.length === 0 && i === 0;
          const existingBase = layers.find((l) => l.isBase) ?? layers[0];
          const initX = isFirstBase ? 0 : (existingBase?.transform.x ?? 0);
          const initY = isFirstBase ? 0 : (existingBase?.transform.y ?? 0);

          const newLayer: PhotoLayer = {
            id: layerId,
            name: file.name.replace(/\.[^/.]+$/, ''),
            blobId,
            width: decoded.width,
            height: decoded.height,
            visible: true,
            locked: isFirstBase,
            isBase: isFirstBase,
            opacity: isFirstBase ? 1 : 0.72,
            blendMode: 'source-over',
            transform: {
              x: initX,
              y: initY,
              scale: 1,
              rotation: 0,
            },
            fingerprint,
            createdAt: Date.now(),
          };

          newBitmaps.set(layerId, decoded.bitmap);
          newThumbs.set(layerId, decoded.thumbnailUrl);
          addedLayers.push(newLayer);
        }

        const nextLayers = [...layers, ...addedLayers];
        setBitmaps(newBitmaps);
        setThumbnails(newThumbs);
        setLayers(nextLayers);
        setSelectedLayerId(addedLayers[addedLayers.length - 1].id);
        setMobilePanel('canvas');

        if (layers.length === 0) {
          fitViewToLayers(nextLayers);
        }

        // Automatically align all newly added non-base photos!
        const ref = nextLayers.find((l) => l.isBase) ?? nextLayers[0];
        const newOverlays = addedLayers.filter((l) => l.id !== ref.id);
        if (ref && newOverlays.length === 1) {
          await proposeAlignmentForLayer(newOverlays[0], ref, true);
        } else if (ref && newOverlays.length > 1) {
          const alreadyAligned = layers
            .filter((l) => l.id !== ref.id && l.alignedWith)
            .map((l) => ({ layerId: l.id, transform: l.transform }));

          const { aligned, failedLayerIds } = await cvClient.alignBatch(
            ref.id,
            ref.transform,
            newOverlays.map((l) => l.id),
            alreadyAligned,
            (message, percent) => setBusyStatus({ message, percent })
          );

          if (aligned.length > 0) {
            const alignedById = new Map(aligned.map((a) => [a.layerId, a]));
            const updatedAll = nextLayers.map((l) => {
              const entry = alignedById.get(l.id);
              if (!entry) return l;
              return {
                ...l,
                visible: true,
                transform: entry.hypothesis.proposedTransform,
                alignedWith: {
                  referenceLayerId: entry.referenceLayerId,
                  confidence: entry.hypothesis.confidence,
                  inliers: entry.hypothesis.inliers,
                  method: 'auto' as const,
                },
              };
            });
            setLayers(updatedAll);
            fitViewToLayers(updatedAll);

            const avgConf = Math.round(
              (aligned.reduce((s, a) => s + a.hypothesis.confidence, 0) / aligned.length) * 100
            );
            showToast(
              failedLayerIds.length === 0
                ? `${aligned.length}/${newOverlays.length} fotos superpuestas automáticamente (confianza media ${avgConf}%).`
                : `${aligned.length}/${newOverlays.length} fotos superpuestas automáticamente (${failedLayerIds.length} requieren «Puntos guía» o ajuste manual).`,
              failedLayerIds.length === 0 ? 'success' : 'info'
            );
          } else {
            showToast(
              'No se pudieron alinear automáticamente. Usa «Auto» en cada capa o «Puntos guía» (2+ clics).',
              'warn'
            );
          }
        } else {
          showToast(
            `${addedLayers.length} foto añadida como base. Sube otra foto para superponerla automáticamente.`,
            'success'
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'No se pudieron procesar las imágenes.',
          'warn'
        );
      } finally {
        setBusyStatus(null);
      }
    },
    [bitmaps, thumbnails, layers, fitViewToLayers, proposeAlignmentForLayer, showToast]
  );

  const handleLoadDemo = useCallback(async () => {
    setBusyStatus({ message: 'Generando par de fotos aéreas de demostración...', percent: 15 });
    try {
      const demoFiles = await generateDemoPhotoFiles();
      await handleFilesAdded(demoFiles);
    } catch (err) {
      setBusyStatus(null);
      showToast(err instanceof Error ? err.message : 'Error creando demo.', 'warn');
    }
  }, [handleFilesAdded, showToast]);

  const handleAnalyzeAll = useCallback(async () => {
    if (!baseLayer || layers.length < 2) return;
    const overlays = layers.filter((l) => l.id !== baseLayer.id);
    if (overlays.length === 1) {
      await proposeAlignmentForLayer(overlays[0], baseLayer, false);
      return;
    }

    setBusyStatus({ message: 'Identificando y superponiendo todas las fotos...', percent: 15 });
    try {
      const { aligned, failedLayerIds } = await cvClient.alignBatch(
        baseLayer.id,
        baseLayer.transform,
        overlays.map((l) => l.id),
        [],
        (message, percent) => setBusyStatus({ message, percent })
      );

      const summaryMap = new Map<string, PhotoPairMatchSummary>();
      const alignedById = new Map(aligned.map((a) => [a.layerId, a]));

      for (const a of aligned) {
        summaryMap.set(a.layerId, {
          layerAId: a.referenceLayerId,
          layerBId: a.layerId,
          visualSimilarity: a.hypothesis.overlapNcc,
          featureMatches: a.hypothesis.totalMatches,
          inliers: a.hypothesis.inliers,
          confidence: a.hypothesis.confidence,
          recommended: true,
          hypothesis: a.hypothesis,
        });
      }
      setPairSummaries(summaryMap);

      if (aligned.length > 0) {
        const updatedLayers = layers.map((l) => {
          const entry = alignedById.get(l.id);
          if (!entry) return l;
          return {
            ...l,
            visible: true,
            opacity: l.opacity > 0.88 ? 0.72 : l.opacity,
            transform: entry.hypothesis.proposedTransform,
            alignedWith: {
              referenceLayerId: entry.referenceLayerId,
              confidence: entry.hypothesis.confidence,
              inliers: entry.hypothesis.inliers,
              method: 'auto' as const,
            },
          };
        });
        setLayers(updatedLayers);
        fitViewToLayers(updatedLayers);

        const avgConf = Math.round(
          (aligned.reduce((s, a) => s + a.hypothesis.confidence, 0) / aligned.length) * 100
        );
        showToast(
          failedLayerIds.length === 0
            ? `Todas las fotos (${aligned.length}/${overlays.length}) superpuestas automáticamente (confianza media ${avgConf}%).`
            : `${aligned.length}/${overlays.length} fotos superpuestas (${failedLayerIds.length} sin coincidencia clara; usa «Puntos guía»).`,
          failedLayerIds.length === 0 ? 'success' : 'info'
        );
      } else {
        showToast(
          'No hubo coincidencias automáticas claras; prueba «Puntos guía» (2+ clics) en cada capa.',
          'warn'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error en análisis global.', 'warn');
    } finally {
      setBusyStatus(null);
    }
  }, [baseLayer, layers, fitViewToLayers, proposeAlignmentForLayer, showToast]);

  const handleAutoAlignSelectedOrAll = useCallback(() => {
    if (!baseLayer || layers.length < 2) return;
    const overlays = layers.filter((l) => l.id !== baseLayer.id);
    if (overlays.length === 1) {
      proposeAlignmentForLayer(overlays[0], baseLayer, false);
    } else {
      handleAnalyzeAll();
    }
  }, [baseLayer, layers, proposeAlignmentForLayer, handleAnalyzeAll]);

  const handleAcceptProposal = useCallback(() => {
    if (!activeProposal) return;
    const hyp = activeProposal.hypotheses[activeProposal.activeIndex];
    if (!hyp) return;
    setLayers((prev) =>
      prev.map((l) =>
        l.id === activeProposal.targetLayerId
          ? {
              ...l,
              transform: hyp.proposedTransform,
              alignedWith: {
                referenceLayerId: activeProposal.referenceLayerId,
                confidence: hyp.confidence,
                inliers: hyp.inliers,
                method: 'auto',
              },
            }
          : l
      )
    );
    setActiveProposal(null);
    setProposalDiffActive(false);
    showToast(
      `Superposición aplicada (rotación ${hyp.relativeRotationDeg.toFixed(1)}°, escala ${(hyp.relativeScale * 100).toFixed(0)}%).`,
      'success'
    );
  }, [activeProposal, showToast]);

  const handleRejectProposal = useCallback(() => {
    if (!activeProposal) return;
    setLayers((prev) =>
      prev.map((l) =>
        l.id === activeProposal.targetLayerId
          ? { ...l, transform: activeProposal.originalTransform }
          : l
      )
    );
    setActiveProposal(null);
    setProposalDiffActive(false);
  }, [activeProposal]);

  const handleCycleProposal = useCallback(() => {
    if (!activeProposal || activeProposal.hypotheses.length < 2) return;
    const nextIdx = (activeProposal.activeIndex + 1) % activeProposal.hypotheses.length;
    const hyp = activeProposal.hypotheses[nextIdx];
    setActiveProposal({ ...activeProposal, activeIndex: nextIdx });
    setLayers((prev) =>
      prev.map((l) =>
        l.id === activeProposal.targetLayerId ? { ...l, transform: hyp.proposedTransform } : l
      )
    );
  }, [activeProposal]);

  // Manual 2+ control points workflow
  const handleAddControlPointClick = useCallback(
    (worldPt: Point2D) => {
      if (!baseLayer || layers.length < 2) {
        showToast('Necesitas al menos 2 fotos para usar puntos guía.', 'warn');
        return;
      }
      const targetLayer =
        layers.find((l) => l.id === selectedLayerId && l.id !== baseLayer.id) ??
        layers.find((l) => l.id !== baseLayer.id);
      if (!targetLayer) return;

      setControlPoints((prev) => {
        const last = prev[prev.length - 1];
        if (last && !last.targetPoint) {
          const targetPt = worldToImage(targetLayer, worldPt);
          const updated = [...prev];
          updated[updated.length - 1] = { ...last, targetPoint: targetPt };
          return updated;
        }
        const refPt = worldToImage(baseLayer, worldPt);
        return [...prev, { id: makeId('cp'), refPoint: refPt }];
      });
    },
    [baseLayer, layers, selectedLayerId, showToast]
  );

  const handleApplyControlPoints = useCallback(() => {
    if (!baseLayer) return;
    const targetLayer =
      layers.find((l) => l.id === selectedLayerId && l.id !== baseLayer.id) ??
      layers.find((l) => l.id !== baseLayer.id);
    if (!targetLayer) return;

    const complete = controlPoints.filter((p) => Boolean(p.targetPoint));
    if (complete.length < 2) {
      showToast('Marca al menos 2 pares de puntos coincidentes (A y B).', 'warn');
      return;
    }

    const src = complete.map((p) => p.targetPoint!);
    const dst = complete.map((p) => p.refPoint);
    const solved = solveSimilarityProcrustes(src, dst);
    if (!solved) {
      showToast('Los puntos marcados están demasiado juntos para calcular escala y rotación.', 'warn');
      return;
    }

    const nextTransform = composeImageSimilarityToWorld(
      baseLayer,
      { width: targetLayer.width, height: targetLayer.height },
      solved.similarity
    );

    setLayers((prev) =>
      prev.map((l) =>
        l.id === targetLayer.id
          ? {
              ...l,
              transform: nextTransform,
              alignedWith: {
                referenceLayerId: baseLayer.id,
                confidence: Math.max(0.6, Math.min(0.99, 1 - solved.rmsError / 50)),
                inliers: complete.length,
                method: 'control-points',
              },
            }
          : l
      )
    );
    setControlPoints([]);
    setToolMode('transform');
    showToast(
      `Capa alineada con ${complete.length} puntos guía (error RMS: ${solved.rmsError.toFixed(1)} px).`,
      'success'
    );
  }, [baseLayer, layers, selectedLayerId, controlPoints, showToast]);

  // Pozo operations
  const handleAddPozo = useCallback(
    (worldX: number, worldY: number) => {
      const nextNum = pozos.length + 1;
      const code = `P-${String(nextNum).padStart(2, '0')}`;
      const newPozo: PozoMarker = {
        id: makeId('pozo'),
        code,
        name: `Pozo ${nextNum}`,
        x: worldX,
        y: worldY,
        status: 'confirmado',
        notes: '',
        sourceLayerId: selectedLayerId ?? baseLayer?.id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setPozos((prev) => [...prev, newPozo]);
      setSelectedPozoId(newPozo.id);
      showToast(`${code} marcado en el mapa.`, 'success');
    },
    [pozos.length, selectedLayerId, baseLayer?.id, showToast]
  );

  const handleUpdatePozo = useCallback((id: string, patch: Partial<PozoMarker>) => {
    setPozos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p))
    );
  }, []);

  const handleDeletePozo = useCallback(
    (id: string) => {
      setPozos((prev) => prev.filter((p) => p.id !== id));
      if (selectedPozoId === id) setSelectedPozoId(null);
    },
    [selectedPozoId]
  );

  const handleMovePozo = useCallback((id: string, worldX: number, worldY: number) => {
    setPozos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, x: worldX, y: worldY, updatedAt: Date.now() } : p))
    );
  }, []);

  const handleFocusPozo = useCallback((pozo: PozoMarker) => {
    setCamera((prev) => ({
      x: pozo.x,
      y: pozo.y,
      zoom: Math.max(prev.zoom, 1.15),
    }));
    setMobilePanel('canvas');
  }, []);

  // Missing Well Finder handlers
  const handleAddConfidenceZone = useCallback(
    (x: number, y: number, radius: number, kind: ConfidenceZoneKind) => {
      const sameKindCount = confidenceZones.filter((z) => z.kind === kind).length + 1;
      const newZone: ConfidenceZone = {
        id: makeId('zone'),
        name: kind === 'priority' ? `Zona ${sameKindCount}` : `Exclusión ${sameKindCount}`,
        kind,
        x,
        y,
        radius,
        weight: kind === 'priority' ? 1.55 : 1.0,
      };
      setConfidenceZones((prev) => [...prev, newZone]);
      setToolMode('transform');
      setRightTab('finder');
      showToast(
        `${newZone.name} creada. Pulsa «Buscar pozo faltante» para priorizar esta área.`,
        'success'
      );
    },
    [confidenceZones, showToast]
  );

  const handleRunWellSearch = useCallback(
    async (overrideNegatives?: NegativeSample[], overridePozos?: PozoMarker[]) => {
      const visibleLayers = layers.filter((l) => l.visible);
      if (visibleLayers.length === 0) {
        showToast('Activa al menos una foto visible para analizar.', 'warn');
        return;
      }
      setRightTab('finder');
      setBusyStatus({ message: 'Escaneando capas en busca de posibles pozos...', percent: 20 });
      try {
        const res = await cvClient.findMissingWells(
          visibleLayers.map((l) => ({ id: l.id, name: l.name, transform: l.transform })),
          overridePozos ?? pozos,
          confidenceZones,
          overrideNegatives ?? negativeSamples,
          wellSearchConfig,
          (message, percent) => setBusyStatus({ message, percent })
        );
        setWellCandidates(res.candidates);
        setWellHeatmap(res.heatmap);
        setShowHeatmap(true);
        setSelectedCandidateId(res.candidates[0]?.id ?? null);

        if (res.candidates.length > 0) {
          const top = res.candidates[0];
          const outsideCount = res.candidates.filter((c) => !c.inConfidenceZone).length;
          const hasZones = confidenceZones.some((z) => z.kind === 'priority');
          showToast(
            hasZones && outsideCount > 0
              ? `Encontrados ${res.candidates.length} candidatos (máx. ${Math.round(top.probability * 100)}%, incluyendo ${outsideCount} hallazgos alternativos fuera de zona).`
              : `Encontrados ${res.candidates.length} posibles pozos (mejor probabilidad: ${Math.round(top.probability * 100)}%).`,
            'success'
          );
        } else {
          showToast(
            'No se encontraron candidatos claros. Prueba ajustar el radio estimado del pozo o los pesos.',
            'info'
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Error buscando pozos faltantes.', 'warn');
      } finally {
        setBusyStatus(null);
      }
    },
    [layers, pozos, confidenceZones, negativeSamples, wellSearchConfig, showToast]
  );

  const handlePromoteCandidate = useCallback(
    (cand: WellCandidate) => {
      const nextNum = pozos.length + 1;
      const code = `P-${String(nextNum).padStart(2, '0')}`;
      const newPozo: PozoMarker = {
        id: makeId('pozo'),
        code,
        name: `Pozo ${nextNum} (indicio)`,
        x: cand.x,
        y: cand.y,
        status: 'posible',
        notes: `Propuesto automáticamente (${Math.round(cand.probability * 100)}%). ${cand.reasons.join('. ')}.`,
        sourceLayerId: cand.bestLayerId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const nextPozos = [...pozos, newPozo];
      setPozos(nextPozos);
      setSelectedPozoId(newPozo.id);
      setWellCandidates((prev) => prev.filter((c) => c.id !== cand.id));
      showToast(`${code} añadido como Indicio / Posible.`, 'success');
    },
    [pozos, showToast]
  );

  const handleDismissCandidate = useCallback(
    (cand: WellCandidate) => {
      const nextNegs = [...negativeSamples, { id: makeId('neg'), x: cand.x, y: cand.y }];
      setNegativeSamples(nextNegs);
      setWellCandidates((prev) => prev.filter((c) => c.id !== cand.id));
      if (selectedCandidateId === cand.id) setSelectedCandidateId(null);
      showToast(
        'Candidato descartado. Al recalcular, el motor evitará zonas visualmente similares.',
        'info'
      );
    },
    [negativeSamples, selectedCandidateId, showToast]
  );

  const handleHighlightLayer = useCallback(
    (layerId: string, x: number, y: number) => {
      setSelectedLayerId(layerId);
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === layerId);
        if (idx < 0) return prev;
        const copy = prev.map((l) =>
          l.id === layerId ? { ...l, visible: true, opacity: Math.max(0.85, l.opacity) } : l
        );
        // Move highlighted layer to top so user sees the structure clearly
        const [item] = copy.splice(idx, 1);
        copy.push(item);
        return copy;
      });
      setCamera((prev) => ({ x, y, zoom: Math.max(prev.zoom, 1.25) }));
      setMobilePanel('canvas');
    },
    []
  );

  // Layer actions
  const handleDeleteLayer = useCallback(
    async (id: string) => {
      const target = layers.find((l) => l.id === id);
      if (!target) return;
      if (activeProposal?.targetLayerId === id || activeProposal?.referenceLayerId === id) {
        setActiveProposal(null);
      }

      const next = layers.filter((l) => l.id !== id);
      if (target.isBase && next.length > 0) {
        next[0] = { ...next[0], isBase: true };
      }
      setLayers(next);

      setBitmaps((prev) => {
        const copy = new Map(prev);
        copy.get(id)?.close();
        copy.delete(id);
        return copy;
      });
      setThumbnails((prev) => {
        const copy = new Map(prev);
        copy.delete(id);
        return copy;
      });
      if (selectedLayerId === id) {
        setSelectedLayerId(next[next.length - 1]?.id ?? null);
      }
      await Promise.all([deleteImageBlob(target.blobId), cvClient.removeImage(id)]);
    },
    [layers, selectedLayerId, activeProposal]
  );

  const handleMoveLayerOrder = useCallback((id: string, dir: 'up' | 'down') => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      if (idx < 0) return prev;
      const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  }, []);

  const handleImportProject = useCallback(
    async (file: File) => {
      setBusyStatus({ message: 'Importando proyecto...', percent: 25 });
      try {
        const { project, blobs } = await parseProjectBundle(file);
        await cvClient.clear();

        const loadedBitmaps = new Map<string, ImageBitmap>();
        const loadedThumbs = new Map<string, string>();
        const validLayers: PhotoLayer[] = [];

        for (const layer of project.layers) {
          const blob = blobs.get(layer.blobId);
          if (!blob) continue;
          await saveImageBlob(layer.blobId, blob);
          const decoded = await decodePhotoBlob(blob);
          loadedBitmaps.set(layer.id, decoded.bitmap);
          loadedThumbs.set(layer.id, decoded.thumbnailUrl);
          validLayers.push(layer);
          await cvClient.registerImage(
            layer.id,
            decoded.rgba,
            decoded.rgbaWidth,
            decoded.rgbaHeight,
            decoded.width,
            decoded.height,
            decoded.exif
          );
        }

        setProjectName(project.name || 'Proyecto Pozos');
        setLayers(validLayers);
        setPozos(project.pozos || []);
        setConfidenceZones(project.confidenceZones || []);
        setBitmaps(loadedBitmaps);
        setThumbnails(loadedThumbs);
        setActiveProposal(null);
        setControlPoints([]);
        if (validLayers.length > 0) {
          setSelectedLayerId(validLayers[validLayers.length - 1].id);
          fitViewToLayers(validLayers);
        }
        showToast('Proyecto importado correctamente.', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Error importando el archivo.', 'warn');
      } finally {
        setBusyStatus(null);
      }
    },
    [fitViewToLayers, showToast]
  );

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#0b1117] text-slate-100">
      {/* Hidden multi-photo file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) handleFilesAdded(files);
          e.target.value = '';
        }}
      />

      <Toolbar
        toolMode={toolMode}
        onToolModeChange={(mode) => {
          setToolMode(mode);
          if (mode !== 'control-points') setControlPoints([]);
        }}
        zoomPercent={Math.round(camera.zoom * 100)}
        onZoomIn={() => setCamera((c) => ({ ...c, zoom: Math.min(12, c.zoom * 1.25) }))}
        onZoomOut={() => setCamera((c) => ({ ...c, zoom: Math.max(0.08, c.zoom / 1.25) }))}
        onFitView={() => fitViewToLayers(layers)}
        curtainEnabled={curtainEnabled}
        onToggleCurtain={() => setCurtainEnabled((v) => !v)}
        showPozos={showPozos}
        onToggleShowPozos={() => setShowPozos((v) => !v)}
        canAutoAlign={layers.length >= 2}
        isBusy={Boolean(busyStatus)}
        onAutoAlignAll={handleAutoAlignSelectedOrAll}
        onOpenWellFinder={() => {
          setRightTab('finder');
          setMobilePanel('pozos');
          if (wellCandidates.length === 0 && layers.length > 0) {
            handleRunWellSearch();
          }
        }}
        candidateCount={wellCandidates.length}
        onExportPng={async () => {
          try {
            await exportCompositePng(layers, bitmaps, pozos);
            showToast('Imagen compuesta PNG exportada.', 'success');
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Error exportando PNG.', 'warn');
          }
        }}
        onExportCsv={() => {
          exportPozosCsv(pozos, baseLayer);
          showToast('Lista de pozos CSV exportada.', 'success');
        }}
        onExportGeoJson={() => {
          exportPozosJson(pozos, projectName);
          showToast('GeoJSON de pozos exportado.', 'success');
        }}
        onExportProject={async () => {
          setBusyStatus({ message: 'Empaquetando proyecto portable...', percent: 50 });
          try {
            await exportFullProjectBundle(
              {
                id: DEFAULT_PROJECT_ID,
                name: projectName,
                layers,
                pozos,
                confidenceZones,
                updatedAt: Date.now(),
              },
              loadImageBlob
            );
            showToast('Proyecto .pozos.json guardado.', 'success');
          } finally {
            setBusyStatus(null);
          }
        }}
        onImportProject={handleImportProject}
        canInstallPwa={canInstall}
        onInstallPwa={promptInstall}
        isOnline={isOnline}
        layerCount={layers.length}
        pozoCount={pozos.length}
        mobilePanel={mobilePanel}
        onMobilePanelChange={setMobilePanel}
      />

      {/* Main 3-column workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Layers / Photos */}
        <div
          className={`${
            mobilePanel === 'layers' ? 'flex w-full' : 'hidden md:flex'
          } h-full shrink-0`}
        >
          <LayerPanel
            layers={layers}
            thumbnails={thumbnails}
            selectedLayerId={selectedLayerId}
            pairSummaries={pairSummaries}
            isBusy={Boolean(busyStatus)}
            onSelectLayer={(id) => setSelectedLayerId(id)}
            onUploadClick={() => fileInputRef.current?.click()}
            onLoadDemo={handleLoadDemo}
            onToggleVisible={(id) =>
              setLayers((prev) =>
                prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l))
              )
            }
            onToggleLocked={(id) =>
              setLayers((prev) =>
                prev.map((l) => (l.id === id ? { ...l, locked: !l.locked } : l))
              )
            }
            onSetBase={(id) =>
              setLayers((prev) =>
                prev.map((l) => ({
                  ...l,
                  isBase: l.id === id,
                  locked: l.id === id ? true : l.locked,
                  opacity: l.id === id ? 1 : l.opacity,
                }))
              )
            }
            onMoveOrder={handleMoveLayerOrder}
            onDeleteLayer={handleDeleteLayer}
            onUpdateOpacity={(id, opacity) =>
              setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, opacity } : l)))
            }
            onUpdateBlendMode={(id, blendMode: BlendMode) =>
              setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, blendMode } : l)))
            }
            onUpdateTransform={(id, transform: LayerTransform) =>
              setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, transform } : l)))
            }
            onResetTransform={(id) =>
              setLayers((prev) =>
                prev.map((l) =>
                  l.id === id
                    ? {
                        ...l,
                        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
                        alignedWith: undefined,
                      }
                    : l
                )
              )
            }
            onAutoAlignLayer={(targetId) => {
              const target = layers.find((l) => l.id === targetId);
              if (target && baseLayer && target.id !== baseLayer.id) {
                setMobilePanel('canvas');
                proposeAlignmentForLayer(target, baseLayer, false);
              }
            }}
            onAnalyzeAll={() => {
              setMobilePanel('canvas');
              handleAnalyzeAll();
            }}
          />
        </div>

        {/* Center Canvas */}
        <div
          className={`${
            mobilePanel === 'canvas' ? 'flex' : 'hidden md:flex'
          } min-w-0 flex-1 flex-col`}
        >
          <WorkspaceCanvas
            layers={layers}
            bitmaps={bitmaps}
            pozos={pozos}
            selectedLayerId={selectedLayerId}
            selectedPozoId={selectedPozoId}
            toolMode={toolMode}
            camera={camera}
            showPozos={showPozos}
            curtainEnabled={curtainEnabled}
            activeProposal={activeProposal}
            controlPoints={controlPoints}
            confidenceZones={confidenceZones}
            drawZoneKind={drawZoneKind}
            wellCandidates={wellCandidates}
            selectedCandidateId={selectedCandidateId}
            wellHeatmap={wellHeatmap}
            showHeatmap={showHeatmap}
            heatmapOpacity={heatmapOpacity}
            onCameraChange={setCamera}
            onSelectLayer={setSelectedLayerId}
            onUpdateLayerTransform={(id, transform) =>
              setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, transform } : l)))
            }
            onAddPozo={handleAddPozo}
            onSelectPozo={setSelectedPozoId}
            onMovePozo={handleMovePozo}
            onAddConfidenceZone={handleAddConfidenceZone}
            onSelectCandidate={(cand) => {
              setSelectedCandidateId(cand.id);
              setRightTab('finder');
            }}
            onAddControlPointClick={handleAddControlPointClick}
            onApplyControlPoints={handleApplyControlPoints}
            onClearControlPoints={() => setControlPoints([])}
            onAcceptProposal={handleAcceptProposal}
            onRejectProposal={handleRejectProposal}
            onCycleProposal={handleCycleProposal}
            onToggleProposalDiff={() => setProposalDiffActive((v) => !v)}
            proposalDiffActive={proposalDiffActive}
            onDropFiles={handleFilesAdded}
            onLoadDemo={handleLoadDemo}
            onUploadClick={() => fileInputRef.current?.click()}
          />
        </div>

        {/* Right Sidebar: Pozos & Missing Well Finder Tabs */}
        <div
          className={`${
            mobilePanel === 'pozos' ? 'flex w-full' : 'hidden md:flex'
          } h-full shrink-0`}
        >
          <aside className="flex h-full w-full flex-col border-l border-slate-800 bg-[#0e1520] md:w-80">
            <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/60 p-1.5">
              <button
                onClick={() => setRightTab('pozos')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                  rightTab === 'pozos'
                    ? 'bg-slate-800 text-amber-300 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
                Pozos ({pozos.length})
              </button>
              <button
                onClick={() => setRightTab('finder')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                  rightTab === 'finder'
                    ? 'bg-slate-800 text-fuchsia-300 shadow-xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Radar className="h-3.5 w-3.5" />
                Buscar pozo
                {wellCandidates.length > 0 && (
                  <span className="rounded-full bg-fuchsia-500/25 px-1.5 text-[10px] text-fuchsia-200">
                    {wellCandidates.length}
                  </span>
                )}
              </button>
            </div>

            {rightTab === 'pozos' ? (
              <PozoPanel
                pozos={pozos}
                selectedPozoId={selectedPozoId}
                baseLayer={baseLayer}
                isPozoMode={toolMode === 'pozo'}
                onEnablePozoMode={() => {
                  setToolMode((m) => (m === 'pozo' ? 'transform' : 'pozo'));
                  setMobilePanel('canvas');
                }}
                onSelectPozo={setSelectedPozoId}
                onFocusPozo={handleFocusPozo}
                onUpdatePozo={handleUpdatePozo}
                onDeletePozo={handleDeletePozo}
              />
            ) : (
              <WellFinderPanel
                layerCount={layers.length}
                pozoCount={pozos.length}
                confidenceZones={confidenceZones}
                candidates={wellCandidates}
                selectedCandidateId={selectedCandidateId}
                negativeSamples={negativeSamples}
                config={wellSearchConfig}
                showHeatmap={showHeatmap}
                heatmapOpacity={heatmapOpacity}
                isDrawingZone={toolMode === 'confidence-zone'}
                drawZoneKind={drawZoneKind}
                isBusy={Boolean(busyStatus)}
                onStartDrawZone={(kind) => {
                  setDrawZoneKind(kind);
                  setToolMode((m) =>
                    m === 'confidence-zone' && drawZoneKind === kind
                      ? 'transform'
                      : 'confidence-zone'
                  );
                  setMobilePanel('canvas');
                }}
                onUpdateZone={(id, patch) =>
                  setConfidenceZones((prev) =>
                    prev.map((z) => (z.id === id ? { ...z, ...patch } : z))
                  )
                }
                onDeleteZone={(id) =>
                  setConfidenceZones((prev) => prev.filter((z) => z.id !== id))
                }
                onFocusPoint={(x, y) => {
                  setCamera((prev) => ({ x, y, zoom: Math.max(prev.zoom, 1.15) }));
                  setMobilePanel('canvas');
                }}
                onConfigChange={setWellSearchConfig}
                onToggleHeatmap={() => setShowHeatmap((v) => !v)}
                onHeatmapOpacityChange={setHeatmapOpacity}
                onRunSearch={() => handleRunWellSearch()}
                onSelectCandidate={(cand) => {
                  setSelectedCandidateId(cand.id);
                  setCamera((prev) => ({
                    x: cand.x,
                    y: cand.y,
                    zoom: Math.max(prev.zoom, 1.15),
                  }));
                  setMobilePanel('canvas');
                }}
                onPromoteCandidate={handlePromoteCandidate}
                onDismissCandidate={handleDismissCandidate}
                onHighlightLayer={handleHighlightLayer}
                onClearNegatives={() => {
                  setNegativeSamples([]);
                  showToast('Descartes limpiados.', 'info');
                }}
              />
            )}
          </aside>
        </div>

        {/* CV Engine Busy Progress Overlay */}
        {busyStatus && (
          <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-4 py-3 shadow-2xl backdrop-blur-md">
            <Loader2 className="h-4.5 w-4.5 animate-spin text-cyan-400" />
            <div>
              <div className="text-xs font-semibold text-white">{busyStatus.message}</div>
              <div className="mt-1.5 h-1.5 w-48 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all duration-200"
                  style={{ width: `${Math.max(10, Math.min(100, busyStatus.percent))}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toast && !busyStatus && (
          <div
            className={`fixed right-4 bottom-4 z-50 max-w-sm rounded-xl border px-4 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-md ${
              toast.tone === 'success'
                ? 'border-emerald-500/50 bg-emerald-950/90 text-emerald-100'
                : toast.tone === 'warn'
                  ? 'border-amber-500/50 bg-amber-950/90 text-amber-100'
                  : 'border-slate-700 bg-slate-900/95 text-slate-100'
            }`}
          >
            {toast.text}
          </div>
        )}
      </div>
    </div>
  );
}
