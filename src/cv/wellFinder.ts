import type {
  ConfidenceZone,
  LayerTransform,
  NegativeSample,
  PozoMarker,
  WellCandidate,
  WellHeatmapData,
  WellSearchConfig,
} from '../types/project';
import { getLayerWorldCorners, worldToImage } from '../utils/geometry';

export interface LayerRgbSampleSource {
  id: string;
  name: string;
  origWidth: number;
  origHeight: number;
  transform: LayerTransform;
  rgba: Uint8ClampedArray;
  rgbaWidth: number;
  rgbaHeight: number;
}

export interface WellSearchOutput {
  candidates: WellCandidate[];
  heatmap: WellHeatmapData;
  analyzedLayerCount: number;
}

export const DEFAULT_WELL_SEARCH_CONFIG: WellSearchConfig = {
  exemplarWeight: 0.35,
  circularityWeight: 0.32,
  geometryWeight: 0.20,
  anomalyWeight: 0.13,
  expectedRadius: 14,
  maxCandidates: 8,
};

interface SampledLayerGrid {
  id: string;
  name: string;
  gray: Float32Array;
  /** Excess Green vegetation/moisture index: 2G - R - B normalized */
  exg: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
  valid: Uint8Array;
}

/**
 * Samples all visible aligned layers onto a unified world-space analysis grid.
 */
function sampleLayersOntoWorldGrid(
  layers: LayerRgbSampleSource[],
  minX: number,
  minY: number,
  cellSize: number,
  gridW: number,
  gridH: number
): SampledLayerGrid[] {
  const n = gridW * gridH;
  const grids: SampledLayerGrid[] = [];

  for (const layer of layers) {
    const gray = new Float32Array(n);
    const exg = new Float32Array(n);
    const gx = new Float32Array(n);
    const gy = new Float32Array(n);
    const valid = new Uint8Array(n);

    const sxToRgba = layer.rgbaWidth / layer.origWidth;
    const syToRgba = layer.rgbaHeight / layer.origHeight;
    const rw = layer.rgbaWidth;
    const rh = layer.rgbaHeight;
    const rgba = layer.rgba;

    for (let y = 0; y < gridH; y++) {
      const wy = minY + (y + 0.5) * cellSize;
      const row = y * gridW;
      for (let x = 0; x < gridW; x++) {
        const wx = minX + (x + 0.5) * cellSize;
        const imgPt = worldToImage(
          { width: layer.origWidth, height: layer.origHeight, transform: layer.transform },
          { x: wx, y: wy }
        );
        const rx = imgPt.x * sxToRgba;
        const ry = imgPt.y * syToRgba;
        const ix = Math.floor(rx);
        const iy = Math.floor(ry);
        if (ix < 1 || ix >= rw - 2 || iy < 1 || iy >= rh - 2) continue;

        const fx = rx - ix;
        const fy = ry - iy;
        const i00 = (iy * rw + ix) * 4;
        const i10 = (iy * rw + ix + 1) * 4;
        const i01 = ((iy + 1) * rw + ix) * 4;
        const i11 = ((iy + 1) * rw + ix + 1) * 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const r = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
        const g =
          rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11;
        const b =
          rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11;

        const idx = row + x;
        gray[idx] = 0.299 * r + 0.587 * g + 0.114 * b;
        exg[idx] = 2 * g - r - b;
        valid[idx] = 1;
      }
    }

    // Sobel gradients inside valid mask
    for (let y = 1; y < gridH - 1; y++) {
      const r0 = (y - 1) * gridW;
      const r1 = y * gridW;
      const r2 = (y + 1) * gridW;
      for (let x = 1; x < gridW - 1; x++) {
        const idx = r1 + x;
        if (!valid[idx] || !valid[r1 + x - 1] || !valid[r1 + x + 1] || !valid[r0 + x] || !valid[r2 + x]) {
          continue;
        }
        gx[idx] =
          (-gray[r0 + x - 1] +
            gray[r0 + x + 1] -
            2 * gray[r1 + x - 1] +
            2 * gray[r1 + x + 1] -
            gray[r2 + x - 1] +
            gray[r2 + x + 1]) *
          0.125;
        gy[idx] =
          (-gray[r0 + x - 1] -
            2 * gray[r0 + x] -
            gray[r0 + x + 1] +
            gray[r2 + x - 1] +
            2 * gray[r2 + x] +
            gray[r2 + x + 1]) *
          0.125;
      }
    }

    grids.push({ id: layer.id, name: layer.name, gray, exg, gx, gy, valid });
  }

  return grids;
}

/**
 * Signal 1: Multi-scale Circular / Concentric Wellhead (Brocal) Detector.
 * Combines:
 *   - Concentric core-vs-rim-vs-surround contrast (dark shaft inside bright stone/concrete casing,
 *     OR dark circular depression/vegetation disc surrounded by soil)
 *   - 360-degree radial gradient alignment & angular completeness (rejects straight roads/edges!)
 */
function computeCircularityScoreForLayer(
  layer: SampledLayerGrid,
  gridW: number,
  gridH: number,
  radiiCells: number[]
): Float32Array {
  const n = gridW * gridH;
  const out = new Float32Array(n);

  // Precompute 12 angular unit directions around a circle
  const numAngles = 12;
  const dirs: { cos: number; sin: number }[] = [];
  for (let a = 0; a < numAngles; a++) {
    const theta = (a * Math.PI * 2) / numAngles;
    dirs.push({ cos: Math.cos(theta), sin: Math.sin(theta) });
  }

  for (const r of radiiCells) {
    const radOuter = Math.max(2.5, r * 1.65);
    const margin = Math.ceil(radOuter) + 1;
    if (margin * 2 >= Math.min(gridW, gridH)) continue;

    for (let y = margin; y < gridH - margin; y++) {
      const row = y * gridW;
      for (let x = margin; x < gridW - margin; x++) {
        const idx = row + x;
        if (!layer.valid[idx]) continue;

        // 1. Core intensity (center + 4 inner neighbors)
        const rInner = Math.max(0.8, r * 0.42);
        let coreSum = layer.gray[idx] * 2;
        let coreCnt = 2;
        for (let a = 0; a < numAngles; a += 3) {
          const sx = Math.round(x + dirs[a].cos * rInner);
          const sy = Math.round(y + dirs[a].sin * rInner);
          const si = sy * gridW + sx;
          if (layer.valid[si]) {
            coreSum += layer.gray[si];
            coreCnt++;
          }
        }
        const coreMean = coreSum / coreCnt;

        // 2. Rim (r) & Surround (1.65 * r) intensity + radial gradient alignment
        let rimSum = 0;
        let rimSq = 0;
        let rimCnt = 0;
        let surrSum = 0;
        let surrCnt = 0;
        let radGradPos = 0; // gradients pointing outward (dark center -> bright rim)
        let radGradNeg = 0; // gradients pointing inward (bright center -> dark surround)
        let posDirs = 0;
        let negDirs = 0;

        for (let a = 0; a < numAngles; a++) {
          const d = dirs[a];
          const rx = Math.round(x + d.cos * r);
          const ry = Math.round(y + d.sin * r);
          const ri = ry * gridW + rx;
          if (layer.valid[ri]) {
            const v = layer.gray[ri];
            rimSum += v;
            rimSq += v * v;
            rimCnt++;

            // Project gradient onto radial vector (d.cos, d.sin)
            const proj = layer.gx[ri] * d.cos + layer.gy[ri] * d.sin;
            const mag = Math.hypot(layer.gx[ri], layer.gy[ri]) + 1e-4;
            const align = proj / mag; // -1..1
            if (align > 0.45 && mag > 4) {
              radGradPos += mag * align;
              posDirs++;
            } else if (align < -0.45 && mag > 4) {
              radGradNeg += mag * -align;
              negDirs++;
            }
          }

          const ox = Math.round(x + d.cos * radOuter);
          const oy = Math.round(y + d.sin * radOuter);
          const oi = oy * gridW + ox;
          if (layer.valid[oi]) {
            surrSum += layer.gray[oi];
            surrCnt++;
          }
        }

        if (rimCnt < 9 || surrCnt < 8) continue;

        const rimMean = rimSum / rimCnt;
        const rimStd = Math.sqrt(Math.max(0, rimSq / rimCnt - rimMean * rimMean));
        const surrMean = surrSum / surrCnt;

        // Pattern A: Classic wellhead (dark shaft core + brighter stone/concrete rim > surround)
        const darkCoreContrast = Math.max(0, rimMean - coreMean);
        const rimOverSurr = Math.max(0, rimMean - surrMean);
        const radialSymPos =
          posDirs >= 7 ? (posDirs / numAngles) * Math.min(1, radGradPos / (numAngles * 16)) : 0;
        const ringUniformity = Math.max(0.25, 1 - rimStd / 65);

        const brocalScore =
          (Math.min(1, darkCoreContrast / 55) * 0.45 +
            Math.min(1, rimOverSurr / 35) * 0.25 +
            radialSymPos * 0.30) *
          ringUniformity;

        // Pattern B: Dark circular pit / shadowed disc / filled well contrasting with surround
        const darkDiscContrast = Math.max(0, surrMean - coreMean);
        const radialSymAny = Math.max(
          posDirs >= 8 ? (posDirs / numAngles) * Math.min(1, radGradPos / (numAngles * 18)) : 0,
          negDirs >= 8 ? (negDirs / numAngles) * Math.min(1, radGradNeg / (numAngles * 18)) : 0
        );
        const discScore =
          Math.min(1, darkDiscContrast / 50) * 0.45 + radialSymAny * 0.55;

        const combined = Math.max(brocalScore, discScore * 0.88);
        if (combined > out[idx]) {
          out[idx] = combined;
        }
      }
    }
  }

  return out;
}

/**
 * Extracts a compact rotation-invariant radial+ring visual descriptor (10 floats) around a cell
 * so we can compare every map location against the user's known marked pozos (few-shot) AND
 * against rejected false positives (active learning)!
 */
function extractRadialPatchSignature(
  layer: SampledLayerGrid,
  gridW: number,
  gridH: number,
  cx: number,
  cy: number,
  rCells: number
): Float32Array | null {
  const r2 = Math.max(2.5, rCells * 1.7);
  const m = Math.ceil(r2) + 1;
  if (cx < m || cx >= gridW - m || cy < m || cy >= gridH - m) return null;
  const cIdx = cy * gridW + cx;
  if (!layer.valid[cIdx]) return null;

  // Sample 4 concentric rings: core (0..0.45R), inner-rim (0.8R), outer-rim (1.2R), surround (1.65R)
  const radii = [0, rCells * 0.45, rCells * 0.9, rCells * 1.3, rCells * 1.7];
  const ringGray = new Float32Array(radii.length);
  const ringExg = new Float32Array(radii.length);

  for (let ri = 0; ri < radii.length; ri++) {
    const rad = radii[ri];
    if (rad === 0) {
      ringGray[0] = layer.gray[cIdx];
      ringExg[0] = layer.exg[cIdx];
      continue;
    }
    let gSum = 0;
    let eSum = 0;
    let cnt = 0;
    const steps = 12;
    for (let a = 0; a < steps; a++) {
      const ang = (a * Math.PI * 2) / steps;
      const sx = Math.round(cx + Math.cos(ang) * rad);
      const sy = Math.round(cy + Math.sin(ang) * rad);
      const si = sy * gridW + sx;
      if (layer.valid[si]) {
        gSum += layer.gray[si];
        eSum += layer.exg[si];
        cnt++;
      }
    }
    if (cnt < 6) return null;
    ringGray[ri] = gSum / cnt;
    ringExg[ri] = eSum / cnt;
  }

  // Build illumination-robust relative profile (differences relative to local surround ringGray[4])
  const baseG = ringGray[4];
  const baseE = ringExg[4];
  const sig = new Float32Array(8);
  sig[0] = (ringGray[0] - baseG) / 60;
  sig[1] = (ringGray[1] - baseG) / 60;
  sig[2] = (ringGray[2] - baseG) / 60;
  sig[3] = (ringGray[3] - baseG) / 60;
  sig[4] = (ringGray[2] - ringGray[0]) / 60; // rim minus core contrast
  sig[5] = (ringExg[0] - baseE) / 50;
  sig[6] = (ringExg[2] - baseE) / 50;
  sig[7] = (ringGray[0] - 128) / 128; // weak absolute brightness cue

  return sig;
}

function signatureSimilarity(a: Float32Array, b: Float32Array): number {
  let distSq = 0;
  let normA = 0;
  let normB = 0;
  let dot = 0;
  for (let i = 0; i < 7; i++) {
    const d = a[i] - b[i];
    distSq += d * d;
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const cos = normA > 1e-4 && normB > 1e-4 ? dot / Math.sqrt(normA * normB) : 0;
  const rbf = Math.exp(-distSq / 1.35);
  return Math.max(0, Math.min(1, 0.55 * rbf + 0.45 * Math.max(0, cos)));
}

/**
 * Signal 2: Few-Shot Exemplar Matching against user's known pozos (with negative feedback penalty).
 */
function computeExemplarScoreForLayer(
  layer: SampledLayerGrid,
  gridW: number,
  gridH: number,
  pozoCells: { x: number; y: number }[],
  negativeCells: { x: number; y: number }[],
  rCells: number
): Float32Array {
  const n = gridW * gridH;
  const out = new Float32Array(n);
  if (pozoCells.length === 0) return out;

  const posSigs: Float32Array[] = [];
  for (const p of pozoCells) {
    const sig = extractRadialPatchSignature(layer, gridW, gridH, p.x, p.y, rCells);
    if (sig) posSigs.push(sig);
  }
  if (posSigs.length === 0) return out;

  const negSigs: Float32Array[] = [];
  for (const ng of negativeCells) {
    const sig = extractRadialPatchSignature(layer, gridW, gridH, ng.x, ng.y, rCells);
    if (sig) negSigs.push(sig);
  }

  const margin = Math.ceil(rCells * 1.7) + 1;
  for (let y = margin; y < gridH - margin; y++) {
    const row = y * gridW;
    for (let x = margin; x < gridW - margin; x++) {
      const idx = row + x;
      if (!layer.valid[idx]) continue;

      const sig = extractRadialPatchSignature(layer, gridW, gridH, x, y, rCells);
      if (!sig) continue;

      let bestPos = 0;
      for (let i = 0; i < posSigs.length; i++) {
        const s = signatureSimilarity(sig, posSigs[i]);
        if (s > bestPos) bestPos = s;
      }

      let bestNeg = 0;
      for (let i = 0; i < negSigs.length; i++) {
        const s = signatureSimilarity(sig, negSigs[i]);
        if (s > bestNeg) bestNeg = s;
      }

      // Active learning suppression: penalize regions visually similar to dismissed false positives
      const score = Math.max(0, bestPos - bestNeg * 0.65);
      // Sharpen high matches so generic flat terrain stays low
      out[idx] = Math.pow(score, 1.6);
    }
  }

  return out;
}

/**
 * Signal 3: Multi-temporal change & localized vegetation/moisture anomaly ("cropmarks").
 */
function computeAnomalyMap(
  grids: SampledLayerGrid[],
  gridW: number,
  gridH: number,
  rCells: number
): Float32Array {
  const n = gridW * gridH;
  const out = new Float32Array(n);
  const radSurr = Math.max(3, Math.round(rCells * 1.8));

  // Part A: Localized moisture/vegetation cropmark (Excess Green anomaly relative to surroundings)
  for (const g of grids) {
    for (let y = radSurr; y < gridH - radSurr; y++) {
      const row = y * gridW;
      for (let x = radSurr; x < gridW - radSurr; x++) {
        const idx = row + x;
        if (!g.valid[idx]) continue;

        let surrE = 0;
        let cnt = 0;
        const offsets = [
          [radSurr, 0],
          [-radSurr, 0],
          [0, radSurr],
          [0, -radSurr],
          [Math.round(radSurr * 0.7), Math.round(radSurr * 0.7)],
          [-Math.round(radSurr * 0.7), Math.round(radSurr * 0.7)],
          [Math.round(radSurr * 0.7), -Math.round(radSurr * 0.7)],
          [-Math.round(radSurr * 0.7), -Math.round(radSurr * 0.7)],
        ];
        for (const [dx, dy] of offsets) {
          const si = (y + dy) * gridW + (x + dx);
          if (g.valid[si]) {
            surrE += g.exg[si];
            cnt++;
          }
        }
        if (cnt < 5) continue;
        const deltaExg = Math.max(0, g.exg[idx] - surrE / cnt);
        const greenCropmark = Math.min(1, deltaExg / 45);
        if (greenCropmark > out[idx]) out[idx] = greenCropmark;
      }
    }
  }

  // Part B: Multi-layer localized temporal difference (structure visible in 1 layer vs changed in another)
  if (grids.length >= 2) {
    // Normalize each layer's global mean/std so exposure shifts don't create false temporal anomalies
    const stats = grids.map((g) => {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < n; i++) {
        if (g.valid[i]) {
          sum += g.gray[i];
          cnt++;
        }
      }
      const mean = cnt > 0 ? sum / cnt : 128;
      let vSum = 0;
      for (let i = 0; i < n; i++) {
        if (g.valid[i]) {
          const d = g.gray[i] - mean;
          vSum += d * d;
        }
      }
      const std = Math.max(12, Math.sqrt(cnt > 0 ? vSum / cnt : 400));
      return { mean, std };
    });

    for (let i = 0; i < n; i++) {
      let minZ = Infinity;
      let maxZ = -Infinity;
      let validCount = 0;
      for (let li = 0; li < grids.length; li++) {
        if (!grids[li].valid[i]) continue;
        const z = (grids[li].gray[i] - stats[li].mean) / stats[li].std;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        validCount++;
      }
      if (validCount >= 2) {
        const temporalDiff = Math.min(1, Math.max(0, (maxZ - minZ - 0.65) / 2.2));
        out[i] = Math.max(out[i], temporalDiff * 0.85);
      }
    }
  }

  return out;
}

/**
 * Signal 4: Geometric & Hydrogeological Prior from known pozos:
 * - Collinear alignment corridors (water veins / qanats / parcel lines)
 * - Missing intermediate gap peaks (P1 --- [?] --- P2)
 * - Regular spacing extrapolation peaks (P1 --- P2 --- [?])
 */
function computeGeometryPriorMap(
  pozos: PozoMarker[],
  minX: number,
  minY: number,
  cellSize: number,
  gridW: number,
  gridH: number
): { map: Float32Array; typicalSpacing: number } {
  const n = gridW * gridH;
  const out = new Float32Array(n);
  if (pozos.length < 2) return { map: out, typicalSpacing: 0 };

  // Estimate typical nearest-neighbor spacing between known pozos
  const nnDists: number[] = [];
  for (let i = 0; i < pozos.length; i++) {
    let bestD = Infinity;
    for (let j = 0; j < pozos.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(pozos[i].x - pozos[j].x, pozos[i].y - pozos[j].y);
      if (d < bestD) bestD = d;
    }
    if (Number.isFinite(bestD)) nnDists.push(bestD);
  }
  nnDists.sort((a, b) => a - b);
  const typicalSpacing = nnDists[Math.floor(nnDists.length / 2)] || 150;

  // Build candidate geometric hotspots (midpoints & regular extrapolations) + corridor lines
  interface GeoPeak {
    x: number;
    y: number;
    sigma: number;
    strength: number;
  }
  const peaks: GeoPeak[] = [];
  const corridors: { x1: number; y1: number; ux: number; uy: number; len: number; sigma: number }[] =
    [];

  for (let i = 0; i < pozos.length; i++) {
    for (let j = i + 1; j < pozos.length; j++) {
      const a = pozos[i];
      const b = pozos[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 25) continue;
      const ux = dx / dist;
      const uy = dy / dist;

      corridors.push({
        x1: a.x,
        y1: a.y,
        ux,
        uy,
        len: dist,
        sigma: Math.max(22, dist * 0.085),
      });

      // Missing middle well hypothesis (especially strong if dist is ~1.5..2.6x typicalSpacing or only 2 pozos)
      const isDoubleGap =
        pozos.length === 2 || (dist >= typicalSpacing * 1.55 && dist <= typicalSpacing * 2.55);
      if (isDoubleGap) {
        peaks.push({
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          sigma: Math.max(26, dist * 0.14),
          strength: pozos.length === 2 ? 0.72 : 0.92,
        });
      }

      // Regular spacing extrapolation on both ends of close pairs
      if (dist <= typicalSpacing * 1.45) {
        peaks.push({
          x: b.x + ux * dist,
          y: b.y + uy * dist,
          sigma: Math.max(28, dist * 0.18),
          strength: 0.82,
        });
        peaks.push({
          x: a.x - ux * dist,
          y: a.y - uy * dist,
          sigma: Math.max(28, dist * 0.18),
          strength: 0.82,
        });
      }
    }
  }

  for (let y = 0; y < gridH; y++) {
    const wy = minY + (y + 0.5) * cellSize;
    const row = y * gridW;
    for (let x = 0; x < gridW; x++) {
      const wx = minX + (x + 0.5) * cellSize;
      let val = 0;

      // Collinear corridor contribution
      for (let ci = 0; ci < corridors.length; ci++) {
        const c = corridors[ci];
        const rx = wx - c.x1;
        const ry = wy - c.y1;
        const along = rx * c.ux + ry * c.uy;
        if (along < -c.len * 1.3 || along > c.len * 2.3) continue;
        const perp = Math.abs(rx * -c.uy + ry * c.ux);
        const corrScore = 0.45 * Math.exp(-(perp * perp) / (2 * c.sigma * c.sigma));
        if (corrScore > val) val = corrScore;
      }

      // Hotspot peaks (missing midpoint & extrapolated regular steps)
      for (let pi = 0; pi < peaks.length; pi++) {
        const p = peaks[pi];
        const d2 = (wx - p.x) ** 2 + (wy - p.y) ** 2;
        const peakScore = p.strength * Math.exp(-d2 / (2 * p.sigma * p.sigma));
        if (peakScore > val) val = peakScore;
      }

      out[row + x] = Math.min(1, val);
    }
  }

  return { map: out, typicalSpacing };
}

/**
 * Main Multi-Signal Missing Well Finder.
 * Combines visual few-shot similarity to marked pozos, multi-scale circular brocal detection,
 * multi-temporal moisture/change anomalies, geometric well alignment/spacing, user-defined
 * confidence & exclusion zones, and active negative feedback.
 */
export function findMissingWellCandidates(
  layers: LayerRgbSampleSource[],
  pozos: PozoMarker[],
  confidenceZones: ConfidenceZone[],
  negativeSamples: NegativeSample[],
  config: WellSearchConfig = DEFAULT_WELL_SEARCH_CONFIG
): WellSearchOutput {
  if (layers.length === 0) {
    return {
      candidates: [],
      heatmap: { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1, values: new Float32Array(1) },
      analyzedLayerCount: 0,
    };
  }

  // 1. World bounding box across all visible layers
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const l of layers) {
    for (const c of getLayerWorldCorners({
      width: l.origWidth,
      height: l.origHeight,
      transform: l.transform,
    })) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
  }

  const worldW = Math.max(50, maxX - minX);
  const worldH = Math.max(50, maxY - minY);
  const maxGridDim = 180;
  const cellSize = Math.max(worldW, worldH) / maxGridDim;
  const gridW = Math.max(24, Math.round(worldW / cellSize));
  const gridH = Math.max(24, Math.round(worldH / cellSize));
  const n = gridW * gridH;

  const rCells = Math.max(2.0, config.expectedRadius / cellSize);
  const radiiCells = [
    Math.max(1.8, rCells * 0.72),
    Math.max(2.2, rCells),
    Math.max(2.8, rCells * 1.38),
  ];

  // 2. Sample all aligned layers onto unified world grid
  const grids = sampleLayersOntoWorldGrid(layers, minX, minY, cellSize, gridW, gridH);

  // Convert marked pozos & negative feedback samples to grid cells
  const pozoCells = pozos.map((p) => ({
    x: Math.round((p.x - minX) / cellSize - 0.5),
    y: Math.round((p.y - minY) / cellSize - 0.5),
  }));
  const negCells = negativeSamples.map((ns) => ({
    x: Math.round((ns.x - minX) / cellSize - 0.5),
    y: Math.round((ns.y - minY) / cellSize - 0.5),
  }));

  // 3. Per-layer Circularity & Few-Shot Exemplar maps (tracking which layer gave the best visual evidence!)
  const bestCircularity = new Float32Array(n);
  const bestExemplar = new Float32Array(n);
  const bestLayerIndex = new Int16Array(n).fill(-1);
  const bestVisualForLayer = new Float32Array(n);
  const anyValid = new Uint8Array(n);

  for (let li = 0; li < grids.length; li++) {
    const g = grids[li];
    const circ = computeCircularityScoreForLayer(g, gridW, gridH, radiiCells);
    const exem = computeExemplarScoreForLayer(g, gridW, gridH, pozoCells, negCells, rCells);

    for (let i = 0; i < n; i++) {
      if (!g.valid[i]) continue;
      anyValid[i] = 1;
      if (circ[i] > bestCircularity[i]) bestCircularity[i] = circ[i];
      if (exem[i] > bestExemplar[i]) bestExemplar[i] = exem[i];

      const layerVisual = 0.55 * circ[i] + 0.45 * exem[i];
      if (layerVisual >= bestVisualForLayer[i] || bestLayerIndex[i] === -1) {
        bestVisualForLayer[i] = layerVisual;
        bestLayerIndex[i] = li;
      }
    }
  }

  // 4. Multi-temporal / vegetation moisture anomaly
  const anomalyMap = computeAnomalyMap(grids, gridW, gridH, rCells);

  // 5. Geometric / hydrogeological prior from marked pozos
  const { map: geoMap } = computeGeometryPriorMap(pozos, minX, minY, cellSize, gridW, gridH);

  // 6. Adaptive weights (redistribute cleanly when 0 or 1 pozos are marked)
  let wEx = pozos.length >= 1 ? config.exemplarWeight : 0;
  let wCirc = config.circularityWeight;
  let wGeo = pozos.length >= 2 ? config.geometryWeight : 0;
  let wAnom = config.anomalyWeight;
  const wSum = wEx + wCirc + wGeo + wAnom || 1;
  wEx /= wSum;
  wCirc /= wSum;
  wGeo /= wSum;
  wAnom /= wSum;

  const priorityZones = confidenceZones.filter((z) => z.kind === 'priority');
  const exclusionZones = confidenceZones.filter((z) => z.kind === 'exclusion');
  const hasPriorityZones = priorityZones.length > 0;

  // 7. Fuse all signals into final probability heatmap
  const rawProb = new Float32Array(n);
  const zonePriorArr = new Float32Array(n);
  const inZoneArr = new Uint8Array(n);
  const zoneIdxArr = new Int16Array(n).fill(-1);

  const pozoExcludeRadius = Math.max(config.expectedRadius * 2.4, cellSize * 3.2);
  const negExcludeRadius = Math.max(config.expectedRadius * 2.2, cellSize * 3.0);

  let maxRawProb = 0;

  for (let y = 0; y < gridH; y++) {
    const wy = minY + (y + 0.5) * cellSize;
    const row = y * gridW;
    for (let x = 0; x < gridW; x++) {
      const idx = row + x;
      if (!anyValid[idx]) continue;
      const wx = minX + (x + 0.5) * cellSize;

      // Suppress spots right on top of already-known pozos or explicitly dismissed spots
      let suppressed = false;
      for (const p of pozos) {
        if (Math.hypot(wx - p.x, wy - p.y) < pozoExcludeRadius) {
          suppressed = true;
          break;
        }
      }
      if (suppressed) continue;

      for (const ns of negativeSamples) {
        if (Math.hypot(wx - ns.x, wy - ns.y) < negExcludeRadius) {
          suppressed = true;
          break;
        }
      }
      if (suppressed) continue;

      // Soft zone prior: focuses inside priority zones while still clearly surfacing strong outside finds!
      let zoneMult = hasPriorityZones ? 0.84 : 1.0;
      let matchedZoneIdx = -1;
      for (let zi = 0; zi < priorityZones.length; zi++) {
        const z = priorityZones[zi];
        const d = Math.hypot(wx - z.x, wy - z.y);
        if (d <= z.radius * 1.15) {
          const edgeFactor = d <= z.radius ? 1.0 : Math.max(0, 1 - (d - z.radius) / (z.radius * 0.15));
          const mult = 1.0 + 0.25 * z.weight * edgeFactor;
          if (mult > zoneMult) {
            zoneMult = mult;
            if (d <= z.radius) matchedZoneIdx = zi;
          }
        }
      }

      // Exclusion zones strongly suppress false areas (houses, roads, etc.)
      for (const ez of exclusionZones) {
        if (Math.hypot(wx - ez.x, wy - ez.y) <= ez.radius) {
          zoneMult *= 0.08;
        }
      }

      const visualEvidence = wEx * bestExemplar[idx] + wCirc * bestCircularity[idx] + wAnom * anomalyMap[idx];
      const baseScore = visualEvidence + wGeo * geoMap[idx];
      // Small synergy bonus when BOTH visual structure AND geometry agree
      const synergy =
        bestCircularity[idx] > 0.35 && geoMap[idx] > 0.4 ? 0.12 * bestCircularity[idx] * geoMap[idx] : 0;

      const score = Math.max(0, (baseScore + synergy) * zoneMult);
      rawProb[idx] = score;
      zonePriorArr[idx] = zoneMult;
      if (matchedZoneIdx >= 0) {
        inZoneArr[idx] = 1;
        zoneIdxArr[idx] = matchedZoneIdx;
      }
      if (score > maxRawProb) maxRawProb = score;
    }
  }

  // Smooth normalization so probabilities feel intuitive (0..0.97) while preserving genuine weakness
  const heatmapValues = new Float32Array(n);
  const normDenom = Math.max(0.55, maxRawProb * 1.04);
  for (let i = 0; i < n; i++) {
    heatmapValues[i] = Math.min(0.97, rawProb[i] / normDenom);
  }

  // 8. Non-Maximum Suppression to extract distinct ranked candidates
  // If user drew confidence zones, guarantee both top in-zone candidates AND up to 2 standout out-of-zone finds!
  const minPeakDistCells = Math.max(4, Math.round((config.expectedRadius * 3.0) / cellSize));
  const candidatePool: number[] = [];

  // Collect local 3x3 maxima above a minimum threshold
  const minPeakVal = Math.max(0.20, (maxRawProb / normDenom) * 0.28);
  for (let y = 2; y < gridH - 2; y++) {
    const row = y * gridW;
    for (let x = 2; x < gridW - 2; x++) {
      const idx = row + x;
      const v = heatmapValues[idx];
      if (v < minPeakVal) continue;
      let isPeak = true;
      for (let dy = -1; dy <= 1 && isPeak; dy++) {
        const r = (y + dy) * gridW;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (heatmapValues[r + x + dx] > v) {
            isPeak = false;
            break;
          }
        }
      }
      if (isPeak) candidatePool.push(idx);
    }
  }

  candidatePool.sort((a, b) => heatmapValues[b] - heatmapValues[a]);

  const pickedIndices: number[] = [];
  const isTooClose = (idx: number) => {
    const x = idx % gridW;
    const y = Math.floor(idx / gridW);
    for (const prev of pickedIndices) {
      const px = prev % gridW;
      const py = Math.floor(prev / gridW);
      if (Math.hypot(x - px, y - py) < minPeakDistCells) return true;
    }
    return false;
  };

  if (hasPriorityZones) {
    // First reserve top slots inside confidence zones
    const inZoneTarget = Math.max(2, config.maxCandidates - 2);
    for (const idx of candidatePool) {
      if (pickedIndices.length >= inZoneTarget) break;
      if (!inZoneArr[idx] || isTooClose(idx)) continue;
      pickedIndices.push(idx);
    }
    // Then allow strong alternative finds anywhere on the map (including outside zones!)
    for (const idx of candidatePool) {
      if (pickedIndices.length >= config.maxCandidates) break;
      if (isTooClose(idx)) continue;
      pickedIndices.push(idx);
    }
  } else {
    for (const idx of candidatePool) {
      if (pickedIndices.length >= config.maxCandidates) break;
      if (isTooClose(idx)) continue;
      pickedIndices.push(idx);
    }
  }

  pickedIndices.sort((a, b) => heatmapValues[b] - heatmapValues[a]);

  const candidates: WellCandidate[] = pickedIndices.map((idx, rankIdx) => {
    const gx = idx % gridW;
    const gy = Math.floor(idx / gridW);
    const wx = minX + (gx + 0.5) * cellSize;
    const wy = minY + (gy + 0.5) * cellSize;
    const li = bestLayerIndex[idx] >= 0 ? bestLayerIndex[idx] : 0;
    const layer = layers[li];

    const sEx = Number(bestExemplar[idx].toFixed(2));
    const sCirc = Number(bestCircularity[idx].toFixed(2));
    const sGeo = Number(geoMap[idx].toFixed(2));
    const sAnom = Number(anomalyMap[idx].toFixed(2));
    const inZone = inZoneArr[idx] === 1;
    const zName = inZone && zoneIdxArr[idx] >= 0 ? priorityZones[zoneIdxArr[idx]].name : undefined;

    const reasons: string[] = [];
    if (inZone && zName) {
      reasons.push(`Dentro de ${zName} (zona prioritaria)`);
    } else if (hasPriorityZones) {
      reasons.push('Hallazgo alternativo fuera de las zonas marcadas');
    }
    if (sCirc >= 0.35) {
      reasons.push(`Estructura circular / brocal detectada en «${layer.name}»`);
    }
    if (sEx >= 0.35 && pozos.length > 0) {
      reasons.push('Apariencia visual similar a los pozos ya marcados');
    }
    if (sGeo >= 0.42 && pozos.length >= 2) {
      reasons.push('Coincide con la alineación / espaciado de otros pozos');
    }
    if (sAnom >= 0.38) {
      reasons.push(
        grids.length >= 2
          ? 'Anomalía de humedad/vegetación o cambio visible entre capas'
          : 'Contraste puntual de vegetación/humedad en el terreno'
      );
    }
    if (reasons.length === 0) {
      reasons.push(`Indicio visual combinado en «${layer.name}»`);
    }

    return {
      id: `cand_${rankIdx + 1}_${Math.round(wx)}_${Math.round(wy)}`,
      rank: rankIdx + 1,
      x: Number(wx.toFixed(1)),
      y: Number(wy.toFixed(1)),
      probability: Number(heatmapValues[idx].toFixed(3)),
      inConfidenceZone: inZone,
      zoneName: zName,
      bestLayerId: layer.id,
      bestLayerName: layer.name,
      scores: {
        exemplar: sEx,
        circularity: sCirc,
        geometry: sGeo,
        anomaly: sAnom,
        zonePrior: Number(zonePriorArr[idx].toFixed(2)),
      },
      reasons,
    };
  });

  return {
    candidates,
    heatmap: {
      minX,
      minY,
      maxX,
      maxY,
      width: gridW,
      height: gridH,
      values: heatmapValues,
    },
    analyzedLayerCount: layers.length,
  };
}
