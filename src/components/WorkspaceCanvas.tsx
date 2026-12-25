import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Crosshair,
  Eye,
  RotateCcw,
  Sparkles,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import type {
  ActiveProposal,
  ConfidenceZone,
  ConfidenceZoneKind,
  ControlPointPair,
  LayerTransform,
  PhotoLayer,
  PozoMarker,
  ToolMode,
  WellCandidate,
  WellHeatmapData,
} from '../types/project';
import {
  getLayerWorldCorners,
  imageToWorld,
  isWorldPointInLayer,
  radToDeg,
  type Point2D,
} from '../utils/geometry';
import { POZO_STATUS_META } from '../utils/exporter';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

interface WorkspaceCanvasProps {
  layers: PhotoLayer[];
  bitmaps: Map<string, ImageBitmap>;
  pozos: PozoMarker[];
  selectedLayerId: string | null;
  selectedPozoId: string | null;
  toolMode: ToolMode;
  camera: CameraState;
  showPozos: boolean;
  curtainEnabled: boolean;
  activeProposal: ActiveProposal | null;
  controlPoints: ControlPointPair[];
  confidenceZones: ConfidenceZone[];
  drawZoneKind: ConfidenceZoneKind;
  wellCandidates: WellCandidate[];
  selectedCandidateId: string | null;
  wellHeatmap: WellHeatmapData | null;
  showHeatmap: boolean;
  heatmapOpacity: number;
  onCameraChange: (next: CameraState) => void;
  onSelectLayer: (id: string | null) => void;
  onUpdateLayerTransform: (layerId: string, transform: LayerTransform) => void;
  onAddPozo: (worldX: number, worldY: number) => void;
  onSelectPozo: (id: string | null) => void;
  onMovePozo: (id: string, worldX: number, worldY: number) => void;
  onAddConfidenceZone: (x: number, y: number, radius: number, kind: ConfidenceZoneKind) => void;
  onSelectCandidate: (cand: WellCandidate) => void;
  onAddControlPointClick: (worldPt: Point2D) => void;
  onApplyControlPoints: () => void;
  onClearControlPoints: () => void;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  onCycleProposal: () => void;
  onToggleProposalDiff: () => void;
  proposalDiffActive: boolean;
  onDropFiles: (files: File[]) => void;
  onLoadDemo: () => void;
  onUploadClick: () => void;
}

type DragInteraction =
  | { type: 'pan'; startScreen: Point2D; startCam: CameraState }
  | {
      type: 'move-layer';
      layerId: string;
      startWorld: Point2D;
      startTransform: LayerTransform;
    }
  | {
      type: 'rotate-layer';
      layerId: string;
      centerWorld: Point2D;
      startPointerAngle: number;
      startRotation: number;
    }
  | {
      type: 'scale-layer';
      layerId: string;
      centerWorld: Point2D;
      startDist: number;
      startScale: number;
    }
  | {
      type: 'move-pozo';
      pozoId: string;
    }
  | {
      type: 'curtain';
    }
  | {
      type: 'draw-zone';
      centerWorld: Point2D;
    };

export const WorkspaceCanvas: React.FC<WorkspaceCanvasProps> = ({
  layers,
  bitmaps,
  pozos,
  selectedLayerId,
  selectedPozoId,
  toolMode,
  camera,
  showPozos,
  curtainEnabled,
  activeProposal,
  controlPoints,
  confidenceZones,
  drawZoneKind,
  wellCandidates,
  selectedCandidateId,
  wellHeatmap,
  showHeatmap,
  heatmapOpacity,
  onCameraChange,
  onSelectLayer,
  onUpdateLayerTransform,
  onAddPozo,
  onSelectPozo,
  onMovePozo,
  onAddConfidenceZone,
  onSelectCandidate,
  onAddControlPointClick,
  onApplyControlPoints,
  onClearControlPoints,
  onAcceptProposal,
  onRejectProposal,
  onCycleProposal,
  onToggleProposalDiff,
  proposalDiffActive,
  onDropFiles,
  onLoadDemo,
  onUploadClick,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [curtainRatio, setCurtainRatio] = useState(0.5);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hoverCursor, setHoverCursor] = useState<string>('default');
  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [zoneDraft, setZoneDraft] = useState<{ x: number; y: number; radius: number } | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Pre-render heatmap offscreen canvas whenever heatmap data updates (keeps pan/zoom 60fps!)
  useEffect(() => {
    if (!wellHeatmap) {
      heatmapCanvasRef.current = null;
      return;
    }
    const off = document.createElement('canvas');
    off.width = wellHeatmap.width;
    off.height = wellHeatmap.height;
    const octx = off.getContext('2d');
    if (!octx) return;
    const img = octx.createImageData(wellHeatmap.width, wellHeatmap.height);
    const d = img.data;
    const vals = wellHeatmap.values;

    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v < 0.22) {
        d[i * 4 + 3] = 0;
        continue;
      }
      // Smooth thermal palette: cyan (0.22) -> amber (0.62) -> bright fuchsia/rose (0.95)
      const t = Math.min(1, (v - 0.22) / 0.72);
      let r = 0;
      let g = 0;
      let b = 0;
      if (t < 0.5) {
        const u = t * 2;
        r = Math.round(34 + u * (245 - 34));
        g = Math.round(211 + u * (158 - 211));
        b = Math.round(238 + u * (11 - 238));
      } else {
        const u = (t - 0.5) * 2;
        r = Math.round(245 + u * (232 - 245));
        g = Math.round(158 + u * (45 - 158));
        b = Math.round(11 + u * (249 - 11));
      }
      d[i * 4] = r;
      d[i * 4 + 1] = g;
      d[i * 4 + 2] = b;
      d[i * 4 + 3] = Math.round(Math.pow(t, 0.85) * 235);
    }

    octx.putImageData(img, 0, 0);
    heatmapCanvasRef.current = off;
  }, [wellHeatmap]);

  const dragRef = useRef<DragInteraction | null>(null);
  const activePointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number; mid: Point2D; cam: CameraState } | null>(
    null
  );

  // Observe container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: (sx - size.width / 2) / camera.zoom + camera.x,
      y: (sy - size.height / 2) / camera.zoom + camera.y,
    }),
    [camera, size]
  );

  const worldToScreen = useCallback(
    (wx: number, wy: number): Point2D => ({
      x: (wx - camera.x) * camera.zoom + size.width / 2,
      y: (wy - camera.y) * camera.zoom + size.height / 2,
    }),
    [camera, size]
  );

  // Selected layer gizmo handle positions in screen space
  const getGizmoHandles = useCallback(
    (layer: PhotoLayer) => {
      const corners = getLayerWorldCorners(layer).map((c) => worldToScreen(c.x, c.y));
      const topMidWorld = imageToWorld(layer, { x: layer.width / 2, y: 0 });
      const topMidScreen = worldToScreen(topMidWorld.x, topMidWorld.y);
      const centerScreen = worldToScreen(layer.transform.x, layer.transform.y);

      // Rotation handle extends 34px outward from top edge
      const ux = topMidScreen.x - centerScreen.x;
      const uy = topMidScreen.y - centerScreen.y;
      const len = Math.hypot(ux, uy) || 1;
      const rotHandle: Point2D = {
        x: topMidScreen.x + (ux / len) * 34,
        y: topMidScreen.y + (uy / len) * 34,
      };
      return { corners, topMidScreen, rotHandle, centerScreen };
    },
    [worldToScreen]
  );

  // Main high-DPI Canvas render pass
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background + subtle cartographic grid
    ctx.fillStyle = '#0b1117';
    ctx.fillRect(0, 0, size.width, size.height);

    const gridWorldStep = camera.zoom > 1.2 ? 50 : camera.zoom > 0.45 ? 100 : 250;
    const gridPxStep = gridWorldStep * camera.zoom;
    if (gridPxStep >= 18) {
      const startX =
        (((-camera.x * camera.zoom + size.width / 2) % gridPxStep) + gridPxStep) % gridPxStep;
      const startY =
        (((-camera.y * camera.zoom + size.height / 2) % gridPxStep) + gridPxStep) % gridPxStep;

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = startX; x < size.width; x += gridPxStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, size.height);
      }
      for (let y = startY; y < size.height; y += gridPxStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(size.width, y);
      }
      ctx.stroke();
    }

    // Determine which layer is clipped when Curtain Compare is active
    const visibleLayers = layers.filter((l) => l.visible && bitmaps.has(l.id));
    const curtainLayerId =
      curtainEnabled && visibleLayers.length >= 2
        ? selectedLayerId && visibleLayers.some((l) => l.id === selectedLayerId && !l.isBase)
          ? selectedLayerId
          : visibleLayers[visibleLayers.length - 1].id
        : null;

    // 2. Draw all visible photo layers
    for (const layer of visibleLayers) {
      const bmp = bitmaps.get(layer.id);
      if (!bmp) continue;

      ctx.save();

      if (curtainLayerId === layer.id) {
        const splitX = curtainRatio * size.width;
        ctx.beginPath();
        ctx.rect(splitX, 0, size.width - splitX, size.height);
        ctx.clip();
      }

      // World -> screen camera transform
      ctx.translate(size.width / 2, size.height / 2);
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-camera.x, -camera.y);

      // Layer transform (center-pivoted)
      ctx.translate(layer.transform.x, layer.transform.y);
      ctx.rotate(layer.transform.rotation);
      ctx.scale(layer.transform.scale, layer.transform.scale);

      const isProposalTarget = activeProposal?.targetLayerId === layer.id;
      ctx.globalAlpha = isProposalTarget && proposalDiffActive ? 1 : layer.opacity;
      ctx.globalCompositeOperation =
        isProposalTarget && proposalDiffActive ? 'difference' : layer.blendMode;

      ctx.drawImage(bmp, -layer.width / 2, -layer.height / 2);
      ctx.restore();
    }

    // 2.5. Draw Well Probability Heatmap overlay (if enabled)
    if (showHeatmap && wellHeatmap && heatmapCanvasRef.current) {
      ctx.save();
      ctx.translate(size.width / 2, size.height / 2);
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-camera.x, -camera.y);
      ctx.globalAlpha = heatmapOpacity;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        heatmapCanvasRef.current,
        wellHeatmap.minX,
        wellHeatmap.minY,
        wellHeatmap.maxX - wellHeatmap.minX,
        wellHeatmap.maxY - wellHeatmap.minY
      );
      ctx.restore();
    }

    // 2.6. Draw Confidence & Exclusion Zones (plus live drag-to-draw draft)
    const zonesToDraw: (ConfidenceZone | { id: string; name: string; kind: ConfidenceZoneKind; x: number; y: number; radius: number; weight: number })[] = [
      ...confidenceZones,
      ...(zoneDraft
        ? [
            {
              id: 'draft',
              name: drawZoneKind === 'priority' ? 'Nueva zona confianza' : 'Nueva zona exclusión',
              kind: drawZoneKind,
              x: zoneDraft.x,
              y: zoneDraft.y,
              radius: zoneDraft.radius,
              weight: 1.5,
            },
          ]
        : []),
    ];

    if (zonesToDraw.length > 0) {
      ctx.save();
      for (const z of zonesToDraw) {
        const sc = worldToScreen(z.x, z.y);
        const rScreen = z.radius * camera.zoom;
        const isPriority = z.kind === 'priority';

        ctx.beginPath();
        ctx.arc(sc.x, sc.y, Math.max(8, rScreen), 0, Math.PI * 2);
        ctx.fillStyle = isPriority
          ? 'rgba(16, 185, 129, 0.11)'
          : 'rgba(244, 63, 94, 0.13)';
        ctx.fill();
        ctx.strokeStyle = isPriority ? '#34d399' : '#fb7185';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 5]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Zone title badge at top of circle
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const label = z.name;
        const lw = ctx.measureText(label).width;
        const lx = sc.x - lw / 2 - 7;
        const ly = sc.y - Math.max(8, rScreen) - 24;
        ctx.fillStyle = 'rgba(11, 17, 23, 0.88)';
        ctx.beginPath();
        ctx.roundRect(lx, ly, lw + 14, 20, 6);
        ctx.fill();
        ctx.strokeStyle = isPriority ? 'rgba(52, 211, 153, 0.65)' : 'rgba(251, 113, 133, 0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = isPriority ? '#a7f3d0' : '#fecdd3';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx + 7, ly + 10.5);
      }
      ctx.restore();
    }

    // 3. Draw active alignment proposal matched keypoints & rays
    if (activeProposal) {
      const hyp = activeProposal.hypotheses[activeProposal.activeIndex];
      const refLayer = layers.find((l) => l.id === activeProposal.referenceLayerId);
      const targetLayer = layers.find((l) => l.id === activeProposal.targetLayerId);
      if (hyp && refLayer && targetLayer) {
        ctx.save();
        for (const m of hyp.matches) {
          const rw = imageToWorld(refLayer, { x: m.refX, y: m.refY });
          const tw = imageToWorld(
            { ...targetLayer, transform: hyp.proposedTransform },
            { x: m.targetX, y: m.targetY }
          );
          const rs = worldToScreen(rw.x, rw.y);
          const ts = worldToScreen(tw.x, tw.y);

          // Connecting ray (shows tight residual alignment)
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(rs.x, rs.y);
          ctx.lineTo(ts.x, ts.y);
          ctx.stroke();

          // Feature zone ring
          ctx.beginPath();
          ctx.arc(rs.x, rs.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
          ctx.fill();
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 4. Draw transform gizmo for selected layer
    const selectedLayer = layers.find((l) => l.id === selectedLayerId && l.visible);
    if (selectedLayer && (toolMode === 'transform' || activeProposal?.targetLayerId === selectedLayer.id)) {
      const { corners, topMidScreen, rotHandle } = getGizmoHandles(selectedLayer);
      ctx.save();
      ctx.strokeStyle = selectedLayer.locked ? '#94a3b8' : '#38bdf8';
      ctx.lineWidth = 1.75;
      ctx.setLineDash(selectedLayer.locked ? [5, 5] : []);
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      if (!selectedLayer.locked && toolMode === 'transform') {
        // Rotation stem + knob
        ctx.beginPath();
        ctx.moveTo(topMidScreen.x, topMidScreen.y);
        ctx.lineTo(rotHandle.x, rotHandle.y);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.75;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(rotHandle.x, rotHandle.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Corner scale handles
        for (const c of corners) {
          ctx.fillStyle = '#0f172a';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.rect(c.x - 5.5, c.y - 5.5, 11, 11);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 5. Draw manual control points (2+ pin alignment)
    if (toolMode === 'control-points' && controlPoints.length > 0) {
      const baseLayer = layers.find((l) => l.isBase) ?? layers[0];
      const targetLayer =
        layers.find((l) => l.id === selectedLayerId && l.id !== baseLayer?.id) ??
        layers.find((l) => l.id !== baseLayer?.id);

      const palette = ['#22d3ee', '#fbbf24', '#f472b6', '#4ade80', '#a78bfa', '#fb923c'];
      ctx.save();
      controlPoints.forEach((pair, idx) => {
        const col = palette[idx % palette.length];
        if (baseLayer) {
          const rw = imageToWorld(baseLayer, pair.refPoint);
          const rs = worldToScreen(rw.x, rw.y);

          if (targetLayer && pair.targetPoint) {
            const tw = imageToWorld(targetLayer, pair.targetPoint);
            const ts = worldToScreen(tw.x, tw.y);
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(rs.x, rs.y);
            ctx.lineTo(ts.x, ts.y);
            ctx.stroke();
            ctx.setLineDash([]);

            // Target pin
            drawControlPin(ctx, ts.x, ts.y, `${idx + 1}B`, col);
          }
          // Reference pin
          drawControlPin(ctx, rs.x, rs.y, `${idx + 1}A`, col);
        }
      });
      ctx.restore();
    }

    // 6. Draw Curtain divider line
    if (curtainLayerId) {
      const splitX = curtainRatio * size.width;
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, size.height);
      ctx.stroke();

      // Handle pill in center
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(splitX - 14, size.height / 2 - 22, 28, 44, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.moveTo(splitX - 5, size.height / 2 - 6);
      ctx.lineTo(splitX - 10, size.height / 2);
      ctx.lineTo(splitX - 5, size.height / 2 + 6);
      ctx.moveTo(splitX + 5, size.height / 2 - 6);
      ctx.lineTo(splitX + 10, size.height / 2);
      ctx.lineTo(splitX + 5, size.height / 2 + 6);
      ctx.fill();
      ctx.restore();
    }

    // 6.5. Draw Proposed Missing Well Candidates (?1, ?2, ...)
    if (wellCandidates.length > 0) {
      for (const cand of wellCandidates) {
        const sp = worldToScreen(cand.x, cand.y);
        if (sp.x < -70 || sp.x > size.width + 70 || sp.y < -70 || sp.y > size.height + 70) {
          continue;
        }
        const isSel = cand.id === selectedCandidateId;
        const pct = Math.round(cand.probability * 100);
        const accent = cand.inConfidenceZone ? '#e879f9' : '#38bdf8';

        ctx.save();
        ctx.translate(sp.x, sp.y);

        // Outer dashed discovery halo
        ctx.beginPath();
        ctx.arc(0, 0, isSel ? 21 : 16, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? 'rgba(232, 121, 249, 0.22)' : 'rgba(232, 121, 249, 0.12)';
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffffff' : accent;
        ctx.lineWidth = isSel ? 2.4 : 1.8;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Center diamond / question dot
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();

        // Candidate label pill (?1 · 87%)
        ctx.font = '700 11px system-ui, -apple-system, sans-serif';
        const label = `?${cand.rank} · ${pct}%`;
        const lw = ctx.measureText(label).width;
        ctx.fillStyle = isSel ? 'rgba(88, 28, 135, 0.96)' : 'rgba(15, 23, 42, 0.90)';
        ctx.beginPath();
        ctx.roundRect(14, -22, lw + 12, 20, 6);
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#fae8ff';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 20, -11.5);

        ctx.restore();
      }
    }

    // 7. Draw Pozo markers (world-anchored, zoom-invariant screen size)
    if (showPozos) {
      for (const pozo of pozos) {
        const sp = worldToScreen(pozo.x, pozo.y);
        if (sp.x < -60 || sp.x > size.width + 60 || sp.y < -60 || sp.y > size.height + 60) {
          continue;
        }
        const meta = POZO_STATUS_META[pozo.status];
        const isSelected = pozo.id === selectedPozoId;

        ctx.save();
        ctx.translate(sp.x, sp.y);

        // Pulse ring for selected pozo
        if (isSelected) {
          ctx.beginPath();
          ctx.arc(0, 0, 22, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Crosshair ticks
        ctx.strokeStyle = meta.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.lineTo(-10, 0);
        ctx.moveTo(10, 0);
        ctx.lineTo(16, 0);
        ctx.moveTo(0, -16);
        ctx.lineTo(0, -10);
        ctx.moveTo(0, 10);
        ctx.lineTo(0, 16);
        ctx.stroke();

        // Well casing circle
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(11, 17, 23, 0.85)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#ffffff' : meta.color;
        ctx.lineWidth = isSelected ? 2.8 : 2.2;
        ctx.stroke();

        // Water/well core dot
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fillStyle = meta.ring;
        ctx.fill();

        // Label badge
        ctx.font = '600 11.5px system-ui, -apple-system, sans-serif';
        const text = `${pozo.code}${pozo.name && pozo.name !== pozo.code ? ` · ${pozo.name}` : ''}`;
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = isSelected ? 'rgba(15, 23, 42, 0.96)' : 'rgba(11, 17, 23, 0.82)';
        ctx.beginPath();
        ctx.roundRect(15, -11, tw + 12, 22, 5);
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#fbbf24' : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 21, 0.5);

        ctx.restore();
      }
    }

    ctx.restore();
  }, [
    size,
    layers,
    bitmaps,
    pozos,
    camera,
    selectedLayerId,
    selectedPozoId,
    toolMode,
    showPozos,
    curtainEnabled,
    curtainRatio,
    activeProposal,
    proposalDiffActive,
    controlPoints,
    confidenceZones,
    zoneDraft,
    drawZoneKind,
    wellCandidates,
    selectedCandidateId,
    wellHeatmap,
    showHeatmap,
    heatmapOpacity,
    worldToScreen,
    getGizmoHandles,
  ]);

  // Wheel & Mac Trackpad pinch-zoom handler
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = {
        x: (sx - size.width / 2) / camera.zoom + camera.x,
        y: (sy - size.height / 2) / camera.zoom + camera.y,
      };
      const sensitivity = e.ctrlKey ? 0.01 : 0.0018;
      const factor = Math.exp(-e.deltaY * sensitivity);
      const nextZoom = Math.max(0.08, Math.min(12, camera.zoom * factor));
      onCameraChange({
        x: before.x - (sx - size.width / 2) / nextZoom,
        y: before.y - (sy - size.height / 2) / nextZoom,
        zoom: nextZoom,
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [camera, size, onCameraChange]);

  const hitTestPozo = (sx: number, sy: number): PozoMarker | null => {
    if (!showPozos) return null;
    for (let i = pozos.length - 1; i >= 0; i--) {
      const sp = worldToScreen(pozos[i].x, pozos[i].y);
      if (Math.hypot(sp.x - sx, sp.y - sy) <= 18) {
        return pozos[i];
      }
    }
    return null;
  };

  const hitTestCandidate = (sx: number, sy: number): WellCandidate | null => {
    for (let i = wellCandidates.length - 1; i >= 0; i--) {
      const sp = worldToScreen(wellCandidates[i].x, wellCandidates[i].y);
      if (Math.hypot(sp.x - sx, sp.y - sy) <= 20) {
        return wellCandidates[i];
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPt = screenToWorld(sx, sy);

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: sx, y: sy });

    // 2-finger touch pinch-to-zoom
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      pinchStartRef.current = { dist: Math.max(10, dist), zoom: camera.zoom, mid, cam: { ...camera } };
      dragRef.current = null;
      return;
    }

    // Middle-click or Space-like pan always pans
    if (e.button === 1) {
      dragRef.current = { type: 'pan', startScreen: { x: sx, y: sy }, startCam: { ...camera } };
      return;
    }

    // Curtain divider drag
    if (curtainEnabled && Math.abs(sx - curtainRatio * size.width) <= 18) {
      dragRef.current = { type: 'curtain' };
      return;
    }

    // Confidence zone drawing mode: click center & drag outward to set radius
    if (toolMode === 'confidence-zone') {
      dragRef.current = { type: 'draw-zone', centerWorld: worldPt };
      setZoneDraft({ x: worldPt.x, y: worldPt.y, radius: 40 / camera.zoom });
      return;
    }

    // Control points mode: click places point pair
    if (toolMode === 'control-points') {
      onAddControlPointClick(worldPt);
      return;
    }

    // Pozo mode: click existing to select/drag, or empty space to drop a new pozo
    if (toolMode === 'pozo') {
      const hit = hitTestPozo(sx, sy);
      if (hit) {
        onSelectPozo(hit.id);
        dragRef.current = { type: 'move-pozo', pozoId: hit.id };
      } else {
        onAddPozo(worldPt.x, worldPt.y);
      }
      return;
    }

    // Transform mode: check gizmo handles first, then layer body, then pozo click, then pan
    if (toolMode === 'transform') {
      const selLayer = layers.find((l) => l.id === selectedLayerId && l.visible);
      if (selLayer && !selLayer.locked) {
        const { corners, rotHandle } = getGizmoHandles(selLayer);

        // Rotation knob
        if (Math.hypot(sx - rotHandle.x, sy - rotHandle.y) <= 14) {
          const centerW = { x: selLayer.transform.x, y: selLayer.transform.y };
          dragRef.current = {
            type: 'rotate-layer',
            layerId: selLayer.id,
            centerWorld: centerW,
            startPointerAngle: Math.atan2(worldPt.y - centerW.y, worldPt.x - centerW.x),
            startRotation: selLayer.transform.rotation,
          };
          return;
        }

        // Corner scale handles
        for (const c of corners) {
          if (Math.hypot(sx - c.x, sy - c.y) <= 13) {
            const centerW = { x: selLayer.transform.x, y: selLayer.transform.y };
            dragRef.current = {
              type: 'scale-layer',
              layerId: selLayer.id,
              centerWorld: centerW,
              startDist: Math.max(10, Math.hypot(worldPt.x - centerW.x, worldPt.y - centerW.y)),
              startScale: selLayer.transform.scale,
            };
            return;
          }
        }
      }

      // Check pozo or candidate hit
      const hitCand = hitTestCandidate(sx, sy);
      if (hitCand) {
        onSelectCandidate(hitCand);
        return;
      }

      const hitPozo = hitTestPozo(sx, sy);
      if (hitPozo) {
        onSelectPozo(hitPozo.id);
        return;
      }

      // Hit-test topmost visible unlocked layer (preferring already-selected layer)
      const candidates = [...layers].reverse().filter((l) => l.visible);
      const hitLayer =
        (selLayer && !selLayer.locked && isWorldPointInLayer(selLayer, worldPt) ? selLayer : null) ??
        candidates.find((l) => !l.locked && isWorldPointInLayer(l, worldPt));

      if (hitLayer) {
        onSelectLayer(hitLayer.id);
        dragRef.current = {
          type: 'move-layer',
          layerId: hitLayer.id,
          startWorld: worldPt,
          startTransform: { ...hitLayer.transform },
        };
        return;
      }
    }

    // Pan mode (or clicked empty background)
    const hitCandPan = hitTestCandidate(sx, sy);
    if (hitCandPan && toolMode === 'pan') {
      onSelectCandidate(hitCandPan);
      return;
    }
    const hitPozo = hitTestPozo(sx, sy);
    if (hitPozo && toolMode === 'pan') {
      onSelectPozo(hitPozo.id);
      return;
    }

    dragRef.current = { type: 'pan', startScreen: { x: sx, y: sy }, startCam: { ...camera } };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPt = screenToWorld(sx, sy);
    setCursorWorld(worldPt);

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: sx, y: sy });
    }

    // Active 2-finger pinch
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const p = pinchStartRef.current;
      const nextZoom = Math.max(0.08, Math.min(12, p.zoom * (dist / p.dist)));
      const dx = (mid.x - p.mid.x) / nextZoom;
      const dy = (mid.y - p.mid.y) / nextZoom;
      onCameraChange({ x: p.cam.x - dx, y: p.cam.y - dy, zoom: nextZoom });
      return;
    }

    const drag = dragRef.current;
    if (!drag) {
      // Hover cursor feedback
      if (curtainEnabled && Math.abs(sx - curtainRatio * size.width) <= 16) {
        setHoverCursor('ew-resize');
      } else if (toolMode === 'pozo' || toolMode === 'control-points' || toolMode === 'confidence-zone') {
        setHoverCursor('crosshair');
      } else if (toolMode === 'pan') {
        setHoverCursor('grab');
      } else {
        setHoverCursor('move');
      }
      return;
    }

    if (drag.type === 'pan') {
      const dx = (sx - drag.startScreen.x) / camera.zoom;
      const dy = (sy - drag.startScreen.y) / camera.zoom;
      onCameraChange({
        ...drag.startCam,
        x: drag.startCam.x - dx,
        y: drag.startCam.y - dy,
      });
      return;
    }

    if (drag.type === 'curtain') {
      setCurtainRatio(Math.max(0.04, Math.min(0.96, sx / size.width)));
      return;
    }

    if (drag.type === 'draw-zone') {
      const r = Math.max(
        25,
        Math.hypot(worldPt.x - drag.centerWorld.x, worldPt.y - drag.centerWorld.y)
      );
      setZoneDraft({ x: drag.centerWorld.x, y: drag.centerWorld.y, radius: r });
      return;
    }

    if (drag.type === 'move-pozo') {
      onMovePozo(drag.pozoId, worldPt.x, worldPt.y);
      return;
    }

    if (drag.type === 'move-layer') {
      onUpdateLayerTransform(drag.layerId, {
        ...drag.startTransform,
        x: drag.startTransform.x + (worldPt.x - drag.startWorld.x),
        y: drag.startTransform.y + (worldPt.y - drag.startWorld.y),
      });
      return;
    }

    if (drag.type === 'rotate-layer') {
      const layer = layers.find((l) => l.id === drag.layerId);
      if (!layer) return;
      const currAngle = Math.atan2(
        worldPt.y - drag.centerWorld.y,
        worldPt.x - drag.centerWorld.x
      );
      let nextRot = drag.startRotation + (currAngle - drag.startPointerAngle);
      if (e.shiftKey) {
        const snap = Math.PI / 12; // 15 degrees
        nextRot = Math.round(nextRot / snap) * snap;
      }
      onUpdateLayerTransform(drag.layerId, { ...layer.transform, rotation: nextRot });
      return;
    }

    if (drag.type === 'scale-layer') {
      const layer = layers.find((l) => l.id === drag.layerId);
      if (!layer) return;
      const currDist = Math.max(
        10,
        Math.hypot(worldPt.x - drag.centerWorld.x, worldPt.y - drag.centerWorld.y)
      );
      const nextScale = Math.max(0.05, Math.min(10, drag.startScale * (currDist / drag.startDist)));
      onUpdateLayerTransform(drag.layerId, { ...layer.transform, scale: nextScale });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.type === 'draw-zone' && zoneDraft) {
      onAddConfidenceZone(zoneDraft.x, zoneDraft.y, Math.max(35, zoneDraft.radius), drawZoneKind);
      setZoneDraft(null);
    }
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    dragRef.current = null;
  };

  const activeHyp = activeProposal?.hypotheses[activeProposal.activeIndex];
  const completeControlPairs = controlPoints.filter((p) => Boolean(p.targetPoint)).length;
  const awaitingTargetClick =
    controlPoints.length > 0 && !controlPoints[controlPoints.length - 1].targetPoint;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 overflow-hidden bg-[#0b1117] select-none"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
        if (files.length > 0) onDropFiles(files);
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: size.width, height: size.height, cursor: hoverCursor, touchAction: 'none' }}
        className="block"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />

      {/* Empty state onboarding */}
      {layers.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="pointer-events-auto max-w-md rounded-2xl border border-slate-700/70 bg-slate-900/90 p-7 text-center shadow-2xl backdrop-blur-md">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 ring-1 ring-cyan-400/40">
              <Crosshair className="h-7 w-7 text-cyan-400" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Superposición de Fotos y Marcado de Pozos
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Sube dos o más fotos aéreas, planos o imágenes del terreno. El motor de visión
              identificará zonas similares, propondrá la rotación y escala óptimas y te permitirá
              marcar <strong className="text-amber-300">pozos</strong> sobre la superposición.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={onUploadClick}
                className="rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
              >
                Subir fotos
              </button>
              <button
                onClick={onLoadDemo}
                className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
              >
                <Sparkles className="h-4 w-4 text-amber-400" />
                Probar con fotos de ejemplo
              </button>
            </div>
            <p className="mt-4 text-xs text-slate-500">
              También puedes arrastrar y soltar imágenes directamente aquí · Funciona 100% offline
            </p>
          </div>
        </div>
      )}

      {/* Drag-and-drop highlight overlay */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-2xl border-2 border-dashed border-cyan-400 bg-cyan-950/50 backdrop-blur-xs">
          <div className="rounded-xl bg-slate-900/90 px-5 py-3 text-sm font-semibold text-cyan-300 shadow-lg">
            Suelta las fotos aquí para añadirlas como capas
          </div>
        </div>
      )}

      {/* Contextual Mode Helper Banner (Pozo mode, Zone mode, or Control Points mode) */}
      {layers.length > 0 && toolMode === 'pozo' && !activeProposal && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-500/40 bg-slate-900/90 px-4 py-1.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md">
          Haz clic en cualquier punto del mapa para marcar un pozo · Arrastra un pozo para moverlo
        </div>
      )}

      {layers.length > 0 && toolMode === 'confidence-zone' && !activeProposal && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-emerald-500/45 bg-slate-900/90 px-4 py-1.5 text-xs font-medium text-emerald-200 shadow-lg backdrop-blur-md">
          {drawZoneKind === 'priority'
            ? 'Haz clic en el centro y arrastra para trazar una zona de confianza prioritaria'
            : 'Haz clic y arrastra para trazar una zona a excluir de la búsqueda'}
        </div>
      )}

      {layers.length > 0 && toolMode === 'control-points' && !activeProposal && (
        <div className="absolute top-3 left-1/2 flex -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-2xl border border-cyan-500/40 bg-slate-900/95 px-4 py-2 text-xs shadow-xl backdrop-blur-md">
          <span className="font-medium text-cyan-200">
            {awaitingTargetClick
              ? `Paso 2: Haz clic en el MISMO punto sobre la foto superpuesta (${controlPoints.length}B)`
              : `Paso 1: Haz clic en un punto reconocible de la foto base (${controlPoints.length + 1}A)`}
          </span>
          <button
            onClick={onApplyControlPoints}
            disabled={completeControlPairs < 2}
            className="rounded-lg bg-cyan-500 px-3 py-1 font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Alinear ({completeControlPairs} {completeControlPairs === 1 ? 'par' : 'pares'})
          </button>
          {controlPoints.length > 0 && (
            <button
              onClick={onClearControlPoints}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
            >
              Limpiar
            </button>
          )}
        </div>
      )}

      {/* Active Auto-Alignment Proposal Floating Decision Bar */}
      {activeProposal && activeHyp && (
        <div className="absolute bottom-4 left-1/2 z-20 flex w-[min(94%,740px)] -translate-x-1/2 flex-col gap-3 rounded-2xl border border-emerald-500/45 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <span>Propuesta de superposición automática</span>
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    Confianza {Math.round(activeHyp.confidence * 100)}%
                  </span>
                  {activeProposal.hypotheses.length > 1 && (
                    <span className="text-xs text-slate-400">
                      (Hipótesis {activeProposal.activeIndex + 1}/{activeProposal.hypotheses.length})
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                  <span>{activeHyp.inliers} zonas coincidentes</span>
                  <span>Rotación: {activeHyp.relativeRotationDeg > 0 ? '+' : ''}{activeHyp.relativeRotationDeg.toFixed(1)}°</span>
                  <span>Escala: {(activeHyp.relativeScale * 100).toFixed(0)}%</span>
                  <span>Error RMS: {activeHyp.rmsErrorPx.toFixed(1)} px</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={onToggleProposalDiff}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  proposalDiffActive
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-600'
                }`}
                title="Resalta diferencias de píxeles (negro = encaje perfecto)"
              >
                <Eye className="h-3.5 w-3.5" />
                Diferencia
              </button>

              {activeProposal.hypotheses.length > 1 && (
                <button
                  onClick={onCycleProposal}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Otra opción
                </button>
              )}

              <button
                onClick={onRejectProposal}
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-200"
              >
                <X className="h-3.5 w-3.5" />
                Descartar
              </button>

              <button
                onClick={onAcceptProposal}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <Check className="h-3.5 w-3.5" />
                Aceptar superposición
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom-left coordinate & transform readout */}
      {layers.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 hidden items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-400 backdrop-blur-sm sm:flex">
          <span>Zoom: {Math.round(camera.zoom * 100)}%</span>
          {cursorWorld && (
            <span>
              X: {Math.round(cursorWorld.x)} · Y: {Math.round(cursorWorld.y)}
            </span>
          )}
          {curtainEnabled && (
            <span className="flex items-center gap-1 text-cyan-400">
              <SplitSquareHorizontal className="h-3 w-3" /> Cortina activa
            </span>
          )}
          {selectedLayerId && (
            <span>
              Rot:{' '}
              {radToDeg(
                layers.find((l) => l.id === selectedLayerId)?.transform.rotation ?? 0
              ).toFixed(1)}
              °
            </span>
          )}
        </div>
      )}
    </div>
  );
};

function drawControlPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  color: string
) {
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(11, 17, 23, 0.9)';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.font = '700 10px system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 0.5);
  ctx.textAlign = 'left';
}
