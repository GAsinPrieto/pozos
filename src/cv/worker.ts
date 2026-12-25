import { extractFeatures } from './features';
import { compareFingerprints, computeImageFingerprint } from './fingerprint';
import { buildWorldAlignmentHypotheses, estimateAlignmentHypotheses } from './matcher';
import type { FeatureBundle } from './types';
import { findMissingWellCandidates, type LayerRgbSampleSource } from './wellFinder';
import type {
  AlignmentHypothesis,
  ConfidenceZone,
  ExifMetadata,
  ImageFingerprint,
  LayerTransform,
  NegativeSample,
  PhotoPairMatchSummary,
  PozoMarker,
  WellCandidate,
  WellHeatmapData,
  WellSearchConfig,
} from '../types/project';

export interface BatchAlignedEntry {
  layerId: string;
  referenceLayerId: string;
  hypothesis: AlignmentHypothesis;
}

export type WorkerRequest =
  | {
      id: string;
      type: 'register-image';
      layerId: string;
      rgba: Uint8ClampedArray;
      width: number;
      height: number;
      origWidth: number;
      origHeight: number;
      exif?: ExifMetadata;
    }
  | {
      id: string;
      type: 'align-pair';
      refLayerId: string;
      refTransform: LayerTransform;
      targetLayerId: string;
    }
  | {
      id: string;
      type: 'align-batch';
      baseLayerId: string;
      baseTransform: LayerTransform;
      targetLayerIds: string[];
      alreadyAligned?: { layerId: string; transform: LayerTransform }[];
    }
  | {
      id: string;
      type: 'analyze-all';
      baseLayerId: string;
      baseTransform: LayerTransform;
      layerIds: string[];
    }
  | {
      id: string;
      type: 'find-missing-wells';
      layers: { id: string; name: string; transform: LayerTransform }[];
      pozos: PozoMarker[];
      confidenceZones: ConfidenceZone[];
      negativeSamples: NegativeSample[];
      config: WellSearchConfig;
    }
  | {
      id: string;
      type: 'remove-image';
      layerId: string;
    }
  | {
      id: string;
      type: 'clear';
    };

export type WorkerResponse =
  | {
      id: string;
      type: 'progress';
      message: string;
      percent: number;
    }
  | {
      id: string;
      type: 'register-result';
      layerId: string;
      fingerprint: ImageFingerprint;
      keypointCount: number;
    }
  | {
      id: string;
      type: 'align-result';
      refLayerId: string;
      targetLayerId: string;
      hypotheses: AlignmentHypothesis[];
      totalMatches: number;
    }
  | {
      id: string;
      type: 'align-batch-result';
      aligned: BatchAlignedEntry[];
      failedLayerIds: string[];
    }
  | {
      id: string;
      type: 'analyze-all-result';
      summaries: PhotoPairMatchSummary[];
    }
  | {
      id: string;
      type: 'find-missing-wells-result';
      candidates: WellCandidate[];
      heatmap: WellHeatmapData;
      analyzedLayerCount: number;
    }
  | {
      id: string;
      type: 'ok';
    }
  | {
      id: string;
      type: 'error';
      error: string;
    };

interface CachedRgba {
  rgba: Uint8ClampedArray;
  rgbaWidth: number;
  rgbaHeight: number;
  origWidth: number;
  origHeight: number;
}

const featureCache = new Map<string, FeatureBundle>();
const fingerprintCache = new Map<string, ImageFingerprint>();
const rgbaCache = new Map<string, CachedRgba>();

function postProgress(id: string, message: string, percent: number) {
  self.postMessage({ id, type: 'progress', message, percent } satisfies WorkerResponse);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'register-image') {
      postProgress(req.id, 'Analizando rasgos visuales y puntos clave...', 25);
      rgbaCache.set(req.layerId, {
        rgba: req.rgba,
        rgbaWidth: req.width,
        rgbaHeight: req.height,
        origWidth: req.origWidth,
        origHeight: req.origHeight,
      });
      const fingerprint = computeImageFingerprint(req.rgba, req.width, req.height, req.exif);
      fingerprintCache.set(req.layerId, fingerprint);

      postProgress(req.id, 'Extrayendo descriptores multiescala...', 65);
      const bundle = extractFeatures(
        req.rgba,
        req.width,
        req.height,
        undefined,
        req.origWidth,
        req.origHeight
      );
      featureCache.set(req.layerId, bundle);

      self.postMessage({
        id: req.id,
        type: 'register-result',
        layerId: req.layerId,
        fingerprint,
        keypointCount: bundle.keypoints.length,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'align-pair') {
      const ref = featureCache.get(req.refLayerId);
      const target = featureCache.get(req.targetLayerId);
      if (!ref || !target) {
        self.postMessage({
          id: req.id,
          type: 'error',
          error: 'No se encontraron los descriptores de alguna de las imágenes.',
        } satisfies WorkerResponse);
        return;
      }

      postProgress(req.id, 'Comparando zonas similares entre fotos...', 35);
      const { hypotheses: ransacResults, totalMatches } = estimateAlignmentHypotheses(
        ref,
        target,
        3
      );

      postProgress(req.id, 'Calculando rotación, escala y superposición óptima...', 80);
      const hypotheses = buildWorldAlignmentHypotheses(
        { width: ref.origWidth, height: ref.origHeight, transform: req.refTransform },
        { width: target.origWidth, height: target.origHeight },
        ransacResults,
        totalMatches
      );

      self.postMessage({
        id: req.id,
        type: 'align-result',
        refLayerId: req.refLayerId,
        targetLayerId: req.targetLayerId,
        hypotheses,
        totalMatches,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'align-batch') {
      // Multi-photo / chain-aware alignment:
      // Keeps a pool of already-aligned reference layers (starting with baseLayer + any previously aligned).
      // For each unaligned photo, tests against the base layer first; if confidence isn't very high,
      // also tests against the most recently aligned neighbors so progressive chains (A->B->C->D) align too!
      const alignedTransforms = new Map<string, LayerTransform>();
      alignedTransforms.set(req.baseLayerId, req.baseTransform);
      for (const a of req.alreadyAligned ?? []) {
        alignedTransforms.set(a.layerId, a.transform);
      }

      const alignedOrder: string[] = [req.baseLayerId];
      for (const a of req.alreadyAligned ?? []) {
        if (!alignedOrder.includes(a.layerId)) alignedOrder.push(a.layerId);
      }

      const targets = req.targetLayerIds.filter((id) => id !== req.baseLayerId);
      const aligned: BatchAlignedEntry[] = [];
      const failedLayerIds: string[] = [];

      for (let i = 0; i < targets.length; i++) {
        const targetId = targets[i];
        const target = featureCache.get(targetId);
        if (!target) {
          failedLayerIds.push(targetId);
          continue;
        }

        postProgress(
          req.id,
          `Superponiendo foto ${i + 1} de ${targets.length}...`,
          Math.round(((i + 0.25) / Math.max(1, targets.length)) * 95)
        );

        // Candidate references: base first, then last 2 aligned layers (for sequential chains)
        const refCandidates: string[] = [req.baseLayerId];
        for (let r = alignedOrder.length - 1; r >= 0 && refCandidates.length < 3; r--) {
          const rid = alignedOrder[r];
          if (!refCandidates.includes(rid)) refCandidates.push(rid);
        }

        let bestRefId: string | null = null;
        let bestHyp: AlignmentHypothesis | null = null;

        for (const refId of refCandidates) {
          const refBundle = featureCache.get(refId);
          const refTr = alignedTransforms.get(refId);
          if (!refBundle || !refTr) continue;

          const { hypotheses: rawHyps, totalMatches } = estimateAlignmentHypotheses(
            refBundle,
            target,
            2
          );
          const worldHyps = buildWorldAlignmentHypotheses(
            { width: refBundle.origWidth, height: refBundle.origHeight, transform: refTr },
            { width: target.origWidth, height: target.origHeight },
            rawHyps,
            totalMatches
          );

          const cand = worldHyps[0];
          if (cand && (!bestHyp || cand.confidence > bestHyp.confidence)) {
            bestHyp = cand;
            bestRefId = refId;
          }

          // Early exit if base layer already gave a strong lock
          if (bestHyp && bestHyp.confidence >= 0.72 && bestHyp.overlapNcc >= 0.35) {
            break;
          }
        }

        if (bestRefId && bestHyp && bestHyp.confidence >= 0.28) {
          alignedTransforms.set(targetId, bestHyp.proposedTransform);
          alignedOrder.push(targetId);
          aligned.push({
            layerId: targetId,
            referenceLayerId: bestRefId,
            hypothesis: bestHyp,
          });
        } else {
          failedLayerIds.push(targetId);
        }
      }

      self.postMessage({
        id: req.id,
        type: 'align-batch-result',
        aligned,
        failedLayerIds,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'analyze-all') {
      const base = featureCache.get(req.baseLayerId);
      const baseFp = fingerprintCache.get(req.baseLayerId);
      if (!base) {
        self.postMessage({
          id: req.id,
          type: 'error',
          error: 'La foto base aún no está analizada.',
        } satisfies WorkerResponse);
        return;
      }

      const targets = req.layerIds.filter((id) => id !== req.baseLayerId);
      const summaries: PhotoPairMatchSummary[] = [];

      for (let i = 0; i < targets.length; i++) {
        const targetId = targets[i];
        postProgress(
          req.id,
          `Identificando coincidencias (${i + 1}/${targets.length})...`,
          Math.round(((i + 0.3) / Math.max(1, targets.length)) * 100)
        );
        const target = featureCache.get(targetId);
        const targetFp = fingerprintCache.get(targetId);
        if (!target) continue;

        const visualSimilarity =
          baseFp && targetFp ? compareFingerprints(baseFp, targetFp) : 0;

        const { hypotheses: ransacResults, totalMatches } = estimateAlignmentHypotheses(
          base,
          target,
          2
        );
        const worldHyps = buildWorldAlignmentHypotheses(
          { width: base.origWidth, height: base.origHeight, transform: req.baseTransform },
          { width: target.origWidth, height: target.origHeight },
          ransacResults,
          totalMatches
        );

        const best = worldHyps[0];
        summaries.push({
          layerAId: req.baseLayerId,
          layerBId: targetId,
          visualSimilarity,
          featureMatches: totalMatches,
          inliers: best?.inliers ?? 0,
          confidence: best?.confidence ?? 0,
          recommended: Boolean(best && best.confidence >= 0.30),
          hypothesis: best,
        });
      }

      self.postMessage({
        id: req.id,
        type: 'analyze-all-result',
        summaries,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'find-missing-wells') {
      postProgress(req.id, 'Escaneando capas, estructuras circulares y zonas de confianza...', 30);
      const sources: LayerRgbSampleSource[] = [];
      for (const l of req.layers) {
        const cached = rgbaCache.get(l.id);
        if (!cached) continue;
        sources.push({
          id: l.id,
          name: l.name,
          origWidth: cached.origWidth,
          origHeight: cached.origHeight,
          transform: l.transform,
          rgba: cached.rgba,
          rgbaWidth: cached.rgbaWidth,
          rgbaHeight: cached.rgbaHeight,
        });
      }

      if (sources.length === 0) {
        self.postMessage({
          id: req.id,
          type: 'error',
          error: 'No hay capas visibles cargadas en el motor de análisis.',
        } satisfies WorkerResponse);
        return;
      }

      postProgress(req.id, 'Calculando mapa de probabilidad y candidatos de pozo...', 72);
      const result = findMissingWellCandidates(
        sources,
        req.pozos,
        req.confidenceZones,
        req.negativeSamples,
        req.config
      );

      self.postMessage({
        id: req.id,
        type: 'find-missing-wells-result',
        candidates: result.candidates,
        heatmap: result.heatmap,
        analyzedLayerCount: result.analyzedLayerCount,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'remove-image') {
      featureCache.delete(req.layerId);
      fingerprintCache.delete(req.layerId);
      rgbaCache.delete(req.layerId);
      self.postMessage({ id: req.id, type: 'ok' } satisfies WorkerResponse);
      return;
    }

    if (req.type === 'clear') {
      featureCache.clear();
      fingerprintCache.clear();
      rgbaCache.clear();
      self.postMessage({ id: req.id, type: 'ok' } satisfies WorkerResponse);
      return;
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Error interno en el motor de visión.',
    } satisfies WorkerResponse);
  }
};
