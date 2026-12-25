import type { Similarity2D } from '../utils/geometry';
import type { FeatureBundle } from './types';

/**
 * In-place 1D Radix-2 Cooley-Tukey FFT.
 * `re` and `im` must have power-of-2 length.
 */
function fft1d(re: Float32Array, im: Float32Array, inverse: boolean): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;

        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * In-place 2D FFT on an N x N square Float32Array pair (N must be a power of 2).
 */
function fft2d(re: Float32Array, im: Float32Array, n: number, inverse: boolean): void {
  const rowRe = new Float32Array(n);
  const rowIm = new Float32Array(n);

  // Rows
  for (let y = 0; y < n; y++) {
    const off = y * n;
    for (let x = 0; x < n; x++) {
      rowRe[x] = re[off + x];
      rowIm[x] = im[off + x];
    }
    fft1d(rowRe, rowIm, inverse);
    for (let x = 0; x < n; x++) {
      re[off + x] = rowRe[x];
      im[off + x] = rowIm[x];
    }
  }

  // Columns
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      rowRe[y] = re[y * n + x];
      rowIm[y] = im[y * n + x];
    }
    fft1d(rowRe, rowIm, inverse);
    for (let y = 0; y < n; y++) {
      re[y * n + x] = rowRe[y];
      im[y * n + x] = rowIm[y];
    }
  }
}

/**
 * Resamples a gradient-magnitude map into an N x N square canvas using a shared pixel scale
 * (preserving aspect ratio, centered, rotated by `angleRad`, multiplied by a Hann window to
 * suppress border edge artifacts during FFT phase correlation).
 */
function sampleCenteredGradientSquare(
  gradMag: Float32Array,
  w: number,
  h: number,
  n: number,
  pxPerGridCell: number,
  angleRad = 0
): Float32Array {
  const out = new Float32Array(n * n);
  const halfN = n / 2;
  const cx = w / 2;
  const cy = h / 2;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);

  let sum = 0;
  let count = 0;
  const mask = new Uint8Array(n * n);

  for (let gy = 0; gy < n; gy++) {
    const dy = (gy - halfN) * pxPerGridCell;
    const wy = 0.5 * (1 - Math.cos((2 * Math.PI * gy) / (n - 1)));
    for (let gx = 0; gx < n; gx++) {
      const dx = (gx - halfN) * pxPerGridCell;
      // Rotate backwards into source coordinates
      const sx = cx + dx * cos + dy * sin;
      const sy = cy - dx * sin + dy * cos;
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      if (ix >= 1 && ix < w - 2 && iy >= 1 && iy < h - 2) {
        const fx = sx - ix;
        const fy = sy - iy;
        const v00 = gradMag[iy * w + ix];
        const v10 = gradMag[iy * w + ix + 1];
        const v01 = gradMag[(iy + 1) * w + ix];
        const v11 = gradMag[(iy + 1) * w + ix + 1];
        const val = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
        const wx = 0.5 * (1 - Math.cos((2 * Math.PI * gx) / (n - 1)));
        const weighted = val * wx * wy;
        const idx = gy * n + gx;
        out[idx] = weighted;
        mask[idx] = 1;
        sum += weighted;
        count++;
      }
    }
  }

  // Zero-mean inside valid mask for cleaner correlation peak
  if (count > 0) {
    const mean = sum / count;
    for (let i = 0; i < n * n; i++) {
      if (mask[i]) out[i] -= mean;
    }
  }

  return out;
}

/**
 * Computes 2D FFT Phase Correlation between precomputed FFT of reference (`refRe`, `refIm`)
 * and a spatial square `targetGrid`. Returns sub-pixel translation `(shiftX, shiftY)` in grid
 * cells and peak sharpness `peakResponse`.
 */
function phaseCorrelateWithPrecomputedRef(
  refRe: Float32Array,
  refIm: Float32Array,
  targetGrid: Float32Array,
  n: number
): { shiftX: number; shiftY: number; peak: number } {
  const tRe = new Float32Array(targetGrid);
  const tIm = new Float32Array(n * n);
  fft2d(tRe, tIm, n, false);

  // Cross-power spectrum: (F_ref * conj(F_target)) / (|F_ref * conj(F_target)| + eps)
  const cRe = new Float32Array(n * n);
  const cIm = new Float32Array(n * n);
  const eps = 1e-4;

  for (let i = 0; i < n * n; i++) {
    const a = refRe[i];
    const b = refIm[i];
    const c = tRe[i];
    const d = tIm[i];
    const re = a * c + b * d;
    const im = b * c - a * d;
    const mag = Math.hypot(re, im) + eps;
    cRe[i] = re / mag;
    cIm[i] = im / mag;
  }

  fft2d(cRe, cIm, n, true);

  let bestVal = -Infinity;
  let bestX = 0;
  let bestY = 0;
  let secondVal = -Infinity;

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = cRe[y * n + x];
      if (v > bestVal) {
        bestVal = v;
        bestX = x;
        bestY = y;
      }
    }
  }

  // Sub-pixel parabolic refinement around peak
  const xm = (bestX - 1 + n) % n;
  const xp = (bestX + 1) % n;
  const ym = (bestY - 1 + n) % n;
  const yp = (bestY + 1) % n;

  const vXm = cRe[bestY * n + xm];
  const vXp = cRe[bestY * n + xp];
  const vYm = cRe[ym * n + bestX];
  const vYp = cRe[yp * n + bestX];

  const denomX = vXm - 2 * bestVal + vXp;
  const denomY = vYm - 2 * bestVal + vYp;
  const subX = Math.abs(denomX) > 1e-7 ? (0.5 * (vXm - vXp)) / denomX : 0;
  const subY = Math.abs(denomY) > 1e-7 ? (0.5 * (vYm - vYp)) / denomY : 0;

  // Measure background peak away from best peak for SNR quality check
  for (let y = 0; y < n; y++) {
    const dy = Math.min(Math.abs(y - bestY), n - Math.abs(y - bestY));
    for (let x = 0; x < n; x++) {
      const dx = Math.min(Math.abs(x - bestX), n - Math.abs(x - bestX));
      if (dx <= 3 && dy <= 3) continue;
      const v = cRe[y * n + x];
      if (v > secondVal) secondVal = v;
    }
  }

  let sx = bestX + Math.max(-0.5, Math.min(0.5, subX));
  let sy = bestY + Math.max(-0.5, Math.min(0.5, subY));
  if (sx > n / 2) sx -= n;
  if (sy > n / 2) sy -= n;

  const peakRatio = secondVal > 1e-6 ? bestVal / secondVal : bestVal * 20;
  return { shiftX: sx, shiftY: sy, peak: bestVal * Math.min(3, peakRatio) };
}

/**
 * Evaluates bilinearly interpolated Normalized Cross-Correlation of gradient magnitudes
 * in the overlap area for a working-space similarity transform mapping target -> ref.
 */
export function evaluateGradientNcc(
  ref: FeatureBundle,
  target: FeatureBundle,
  simWork: Similarity2D,
  sampleDensity = 48
): { ncc: number; overlapRatio: number } {
  const step = Math.max(2, Math.floor(Math.min(target.width, target.height) / sampleDensity));
  const cos = Math.cos(simWork.rotation);
  const sin = Math.sin(simWork.rotation);

  let count = 0;
  let totalChecked = 0;
  let sumA = 0;
  let sumB = 0;
  const valsA: number[] = [];
  const valsB: number[] = [];

  for (let y = 4; y < target.height - 4; y += step) {
    for (let x = 4; x < target.width - 4; x += step) {
      totalChecked++;
      const rx = simWork.scale * (x * cos - y * sin) + simWork.tx;
      const ry = simWork.scale * (x * sin + y * cos) + simWork.ty;
      const ix = Math.floor(rx);
      const iy = Math.floor(ry);
      if (ix < 2 || ix >= ref.width - 3 || iy < 2 || iy >= ref.height - 3) continue;

      const fx = rx - ix;
      const fy = ry - iy;
      const b00 = ref.gradMag[iy * ref.width + ix];
      const b10 = ref.gradMag[iy * ref.width + ix + 1];
      const b01 = ref.gradMag[(iy + 1) * ref.width + ix];
      const b11 = ref.gradMag[(iy + 1) * ref.width + ix + 1];
      const b = (b00 * (1 - fx) + b10 * fx) * (1 - fy) + (b01 * (1 - fx) + b11 * fx) * fy;

      const a = target.gradMag[y * target.width + x];
      valsA.push(a);
      valsB.push(b);
      sumA += a;
      sumB += b;
      count++;
    }
  }

  const overlapRatio = totalChecked > 0 ? count / totalChecked : 0;
  if (count < 36 || overlapRatio < 0.08) return { ncc: 0, overlapRatio };

  const meanA = sumA / count;
  const meanB = sumB / count;
  let num = 0;
  let denA = 0;
  let denB = 0;

  for (let i = 0; i < count; i++) {
    const da = valsA[i] - meanA;
    const db = valsB[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }

  const denom = Math.sqrt(denA * denB);
  const ncc = denom > 1e-6 ? num / denom : 0;
  return { ncc: Math.max(-1, Math.min(1, ncc)), overlapRatio };
}

/**
 * Local coordinate-descent refinement on `(tx, ty, rotation, scale)` maximizing gradient NCC
 * around a center-pivoted transform so translation, rotation, and scale don't fight each other.
 */
export function refineSimilarityByGradientNcc(
  ref: FeatureBundle,
  target: FeatureBundle,
  initialWork: Similarity2D
): { similarityWork: Similarity2D; ncc: number; overlapRatio: number } {
  const cx = target.width / 2;
  const cy = target.height / 2;

  // Parameterize around target center: centerInRef = (mx, my), rotation, scale
  const initCos = Math.cos(initialWork.rotation);
  const initSin = Math.sin(initialWork.rotation);
  let mx = initialWork.scale * (cx * initCos - cy * initSin) + initialWork.tx;
  let my = initialWork.scale * (cx * initSin + cy * initCos) + initialWork.ty;
  let rot = initialWork.rotation;
  let scale = initialWork.scale;

  const toSim = (cmX: number, cmY: number, r: number, s: number): Similarity2D => {
    const c = Math.cos(r);
    const sn = Math.sin(r);
    return {
      scale: s,
      rotation: r,
      tx: cmX - s * (cx * c - cy * sn),
      ty: cmY - s * (cx * sn + cy * c),
    };
  };

  let best = evaluateGradientNcc(ref, target, toSim(mx, my, rot, scale), 44);

  const steps = [
    { dPos: 6.0, dRot: (2.0 * Math.PI) / 180, dScale: 0.03 },
    { dPos: 2.0, dRot: (0.7 * Math.PI) / 180, dScale: 0.01 },
    { dPos: 0.65, dRot: (0.22 * Math.PI) / 180, dScale: 0.0035 },
  ];

  for (const st of steps) {
    for (let pass = 0; pass < 2; pass++) {
      let improved = false;

      // Refine translation X
      for (const dir of [-1, 1]) {
        const cand = evaluateGradientNcc(ref, target, toSim(mx + dir * st.dPos, my, rot, scale), 44);
        if (cand.ncc > best.ncc + 1e-4) {
          mx += dir * st.dPos;
          best = cand;
          improved = true;
          break;
        }
      }

      // Refine translation Y
      for (const dir of [-1, 1]) {
        const cand = evaluateGradientNcc(ref, target, toSim(mx, my + dir * st.dPos, rot, scale), 44);
        if (cand.ncc > best.ncc + 1e-4) {
          my += dir * st.dPos;
          best = cand;
          improved = true;
          break;
        }
      }

      // Refine rotation
      for (const dir of [-1, 1]) {
        const cand = evaluateGradientNcc(ref, target, toSim(mx, my, rot + dir * st.dRot, scale), 44);
        if (cand.ncc > best.ncc + 1e-4) {
          rot += dir * st.dRot;
          best = cand;
          improved = true;
          break;
        }
      }

      // Refine scale
      for (const dir of [-1, 1]) {
        const nextScale = scale * (1 + dir * st.dScale);
        if (nextScale < 0.2 || nextScale > 5) continue;
        const cand = evaluateGradientNcc(ref, target, toSim(mx, my, rot, nextScale), 44);
        if (cand.ncc > best.ncc + 1e-4) {
          scale = nextScale;
          best = cand;
          improved = true;
          break;
        }
      }

      if (!improved) break;
    }
  }

  return {
    similarityWork: toSim(mx, my, rot, scale),
    ncc: best.ncc,
    overlapRatio: best.overlapRatio,
  };
}

/**
 * Multi-angle 2D FFT Phase Correlation registration on gradient-magnitude maps.
 * Robustly aligns overlapping photos (including nearly 100% overlapping stacks, slight shifts,
 * low-contrast/blurry images, or arbitrary rotations) even when sparse corner matching struggles.
 */
export function estimateAlignmentByPhaseCorrelation(
  ref: FeatureBundle,
  target: FeatureBundle
): { similarityWork: Similarity2D; ncc: number; overlapRatio: number } | null {
  const n = 128;
  // Shared physical pixel density per grid cell so same-scale features match directly
  const maxDim = Math.max(ref.width, ref.height, target.width, target.height);
  const pxPerCell = maxDim / (n * 0.78);

  const refGrid = sampleCenteredGradientSquare(ref.gradMag, ref.width, ref.height, n, pxPerCell, 0);
  const refRe = new Float32Array(refGrid);
  const refIm = new Float32Array(n * n);
  fft2d(refRe, refIm, n, false);

  // Coarse rotation sweep: prioritize 0 deg + small tilts + 90/180/270 + full 360 every 15 deg
  const coarseAnglesDeg = [
    0, -4, 4, -8, 8, -15, 15, -30, 30, -45, 45, -60, 60, -75, 75, -90, 90,
    -105, 105, -120, 120, -135, 135, -150, 150, -165, 165, 180,
  ];

  const candidates: { sim: Similarity2D; peak: number; ncc: number; overlapRatio: number }[] = [];

  for (const deg of coarseAnglesDeg) {
    const rad = (deg * Math.PI) / 180;
    const tGrid = sampleCenteredGradientSquare(
      target.gradMag,
      target.width,
      target.height,
      n,
      pxPerCell,
      rad
    );
    const { shiftX, shiftY, peak } = phaseCorrelateWithPrecomputedRef(refRe, refIm, tGrid, n);

    // Target center lands at ref center + (shiftX, shiftY) * pxPerCell
    const centerInRefX = ref.width / 2 + shiftX * pxPerCell;
    const centerInRefY = ref.height / 2 + shiftY * pxPerCell;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const cx = target.width / 2;
    const cy = target.height / 2;
    const sim: Similarity2D = {
      scale: 1,
      rotation: rad,
      tx: centerInRefX - (cx * cos - cy * sin),
      ty: centerInRefY - (cx * sin + cy * cos),
    };

    candidates.push({ sim, peak, ncc: 0, overlapRatio: 0 });
  }

  // Evaluate gradient NCC on the top 5 phase-correlation peaks (plus always index 0 = 0 deg)
  candidates.sort((a, b) => b.peak - a.peak);
  const top = candidates.slice(0, 5);
  const zeroCand = candidates.find((c) => Math.abs(c.sim.rotation) < 1e-5);
  if (zeroCand && !top.includes(zeroCand)) top.push(zeroCand);

  let bestCand = top[0];
  let bestScore = -1;
  for (const c of top) {
    const evalRes = evaluateGradientNcc(ref, target, c.sim, 38);
    c.ncc = evalRes.ncc;
    c.overlapRatio = evalRes.overlapRatio;
    const score = evalRes.ncc * Math.min(1, evalRes.overlapRatio / 0.25);
    if (score > bestScore) {
      bestScore = score;
      bestCand = c;
    }
  }

  if (!bestCand || bestCand.ncc < 0.14) return null;

  // Polish with sub-pixel coordinate descent on (tx, ty, rotation, scale)
  const refined = refineSimilarityByGradientNcc(ref, target, bestCand.sim);
  if (refined.ncc < 0.18 || refined.overlapRatio < 0.1) return null;

  return refined;
}
