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
import type { BatchAlignedEntry, WorkerRequest, WorkerResponse } from './worker';

type ProgressCallback = (message: string, percent: number) => void;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerRequestPayload = DistributiveOmit<WorkerRequest, 'id'>;

interface PendingCall {
  resolve: (value: WorkerResponse) => void;
  reject: (err: Error) => void;
  onProgress?: ProgressCallback;
}

class CvEngineClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingCall>();
  private counter = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        const entry = this.pending.get(msg.id);
        if (!entry) return;

        if (msg.type === 'progress') {
          entry.onProgress?.(msg.message, msg.percent);
          return;
        }

        this.pending.delete(msg.id);
        if (msg.type === 'error') {
          entry.reject(new Error(msg.error));
        } else {
          entry.resolve(msg);
        }
      };
      this.worker.onerror = (err) => {
        for (const [, p] of this.pending) {
          p.reject(new Error(err.message || 'Error en Web Worker de visión'));
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private call(
    req: WorkerRequestPayload,
    onProgress?: ProgressCallback,
    transfer?: Transferable[]
  ): Promise<WorkerResponse> {
    const id = `cv_${++this.counter}_${Date.now()}`;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      const payload = { ...req, id } as WorkerRequest;
      if (transfer && transfer.length > 0) {
        worker.postMessage(payload, transfer);
      } else {
        worker.postMessage(payload);
      }
    });
  }

  async registerImage(
    layerId: string,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    origWidth: number,
    origHeight: number,
    exif?: ExifMetadata,
    onProgress?: ProgressCallback
  ): Promise<{ fingerprint: ImageFingerprint; keypointCount: number }> {
    const copy = new Uint8ClampedArray(rgba);
    const res = await this.call(
      {
        type: 'register-image',
        layerId,
        rgba: copy,
        width,
        height,
        origWidth,
        origHeight,
        exif,
      },
      onProgress,
      [copy.buffer]
    );
    if (res.type !== 'register-result') {
      throw new Error('Respuesta inesperada al registrar imagen');
    }
    return { fingerprint: res.fingerprint, keypointCount: res.keypointCount };
  }

  async alignPair(
    refLayerId: string,
    refTransform: LayerTransform,
    targetLayerId: string,
    onProgress?: ProgressCallback
  ): Promise<{ hypotheses: AlignmentHypothesis[]; totalMatches: number }> {
    const res = await this.call(
      {
        type: 'align-pair',
        refLayerId,
        refTransform,
        targetLayerId,
      },
      onProgress
    );
    if (res.type !== 'align-result') {
      throw new Error('Respuesta inesperada al alinear imágenes');
    }
    return { hypotheses: res.hypotheses, totalMatches: res.totalMatches };
  }

  async alignBatch(
    baseLayerId: string,
    baseTransform: LayerTransform,
    targetLayerIds: string[],
    alreadyAligned?: { layerId: string; transform: LayerTransform }[],
    onProgress?: ProgressCallback
  ): Promise<{ aligned: BatchAlignedEntry[]; failedLayerIds: string[] }> {
    const res = await this.call(
      {
        type: 'align-batch',
        baseLayerId,
        baseTransform,
        targetLayerIds,
        alreadyAligned,
      },
      onProgress
    );
    if (res.type !== 'align-batch-result') {
      throw new Error('Respuesta inesperada al alinear el lote de imágenes');
    }
    return { aligned: res.aligned, failedLayerIds: res.failedLayerIds };
  }

  async analyzeAll(
    baseLayerId: string,
    baseTransform: LayerTransform,
    layerIds: string[],
    onProgress?: ProgressCallback
  ): Promise<PhotoPairMatchSummary[]> {
    const res = await this.call(
      {
        type: 'analyze-all',
        baseLayerId,
        baseTransform,
        layerIds,
      },
      onProgress
    );
    if (res.type !== 'analyze-all-result') {
      throw new Error('Respuesta inesperada al analizar el conjunto de fotos');
    }
    return res.summaries;
  }

  async findMissingWells(
    layers: { id: string; name: string; transform: LayerTransform }[],
    pozos: PozoMarker[],
    confidenceZones: ConfidenceZone[],
    negativeSamples: NegativeSample[],
    config: WellSearchConfig,
    onProgress?: ProgressCallback
  ): Promise<{
    candidates: WellCandidate[];
    heatmap: WellHeatmapData;
    analyzedLayerCount: number;
  }> {
    const res = await this.call(
      {
        type: 'find-missing-wells',
        layers,
        pozos,
        confidenceZones,
        negativeSamples,
        config,
      },
      onProgress
    );
    if (res.type !== 'find-missing-wells-result') {
      throw new Error('Respuesta inesperada al buscar pozos faltantes');
    }
    return {
      candidates: res.candidates,
      heatmap: res.heatmap,
      analyzedLayerCount: res.analyzedLayerCount,
    };
  }

  async removeImage(layerId: string): Promise<void> {
    if (!this.worker) return;
    await this.call({ type: 'remove-image', layerId });
  }

  async clear(): Promise<void> {
    if (!this.worker) return;
    await this.call({ type: 'clear' });
  }
}

export const cvClient = new CvEngineClient();
