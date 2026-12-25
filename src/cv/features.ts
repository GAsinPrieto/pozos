import type { FeatureBundle, GrayscaleImage, Keypoint } from './types';

const PYRAMID_SCALES = [1.0, 0.70710678, 0.5, 0.35355339, 0.25];
const MAX_WORK_DIM = 600;
const MAX_KEYPOINTS = 720;

/**
 * Robust 2%-98% percentile contrast normalization into 0..255 so hazy, dark,
 * or low-contrast real-world photos yield strong gradients and corners.
 */
function normalizeContrast(data: Float32Array): Float32Array {
  const hist = new Uint32Array(256);
  const n = data.length;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(255, Math.round(data[i])));
    hist[v]++;
  }
  const lowTarget = Math.floor(n * 0.02);
  const highTarget = Math.floor(n * 0.98);
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= lowTarget) {
      lo = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= highTarget) {
      hi = i;
      break;
    }
  }
  const range = hi - lo;
  if (range < 12) return data;
  const out = new Float32Array(n);
  const scale = 255 / range;
  for (let i = 0; i < n; i++) {
    const v = (data[i] - lo) * scale;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

/**
 * Downsamples an RGBA buffer to grayscale Float32Array (max dimension <= MAX_WORK_DIM).
 */
export function rgbaToWorkingGrayscale(
  rgba: Uint8ClampedArray,
  origWidth: number,
  origHeight: number,
  maxDim = MAX_WORK_DIM
): GrayscaleImage {
  const longest = Math.max(origWidth, origHeight);
  const scaleToWork = longest > maxDim ? maxDim / longest : 1;
  const width = Math.max(16, Math.round(origWidth * scaleToWork));
  const height = Math.max(16, Math.round(origHeight * scaleToWork));

  const data = new Float32Array(width * height);
  const invScaleX = origWidth / width;
  const invScaleY = origHeight / height;

  // Box-filter downsampling for anti-aliasing (much cleaner gradients than nearest-neighbor)
  const radiusX = Math.max(1, Math.ceil(invScaleX * 0.5));
  const radiusY = Math.max(1, Math.ceil(invScaleY * 0.5));

  for (let y = 0; y < height; y++) {
    const cy = (y + 0.5) * invScaleY;
    const y0 = Math.max(0, Math.floor(cy - radiusY));
    const y1 = Math.min(origHeight - 1, Math.floor(cy + radiusY));
    for (let x = 0; x < width; x++) {
      const cx = (x + 0.5) * invScaleX;
      const x0 = Math.max(0, Math.floor(cx - radiusX));
      const x1 = Math.min(origWidth - 1, Math.floor(cx + radiusX));

      let sum = 0;
      let count = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const rowOff = sy * origWidth;
        for (let sx = x0; sx <= x1; sx++) {
          const idx = (rowOff + sx) * 4;
          sum += 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
          count++;
        }
      }
      data[y * width + x] = count > 0 ? sum / count : 0;
    }
  }

  return { width, height, scaleToWork, origWidth, origHeight, data };
}

/**
 * Separable 5-tap Gaussian blur (sigma ~ 1.15).
 */
export function gaussianBlur(src: Float32Array, w: number, h: number): Float32Array {
  const k0 = 0.06136;
  const k1 = 0.24477;
  const k2 = 0.38774;

  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm2 = x >= 2 ? x - 2 : 0;
      const xm1 = x >= 1 ? x - 1 : 0;
      const xp1 = x + 1 < w ? x + 1 : w - 1;
      const xp2 = x + 2 < w ? x + 2 : w - 1;
      tmp[row + x] =
        k0 * (src[row + xm2] + src[row + xp2]) +
        k1 * (src[row + xm1] + src[row + xp1]) +
        k2 * src[row + x];
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const ym2 = (y >= 2 ? y - 2 : 0) * w;
    const ym1 = (y >= 1 ? y - 1 : 0) * w;
    const y0 = y * w;
    const yp1 = (y + 1 < h ? y + 1 : h - 1) * w;
    const yp2 = (y + 2 < h ? y + 2 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      dst[y0 + x] =
        k0 * (tmp[ym2 + x] + tmp[yp2 + x]) +
        k1 * (tmp[ym1 + x] + tmp[yp1 + x]) +
        k2 * tmp[y0 + x];
    }
  }

  return dst;
}

/**
 * Bilinearly resamples a grayscale Float32Array to target dimensions.
 */
function resizeGrayscale(
  src: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number
): Float32Array {
  const dst = new Float32Array(dw * dh);
  const rx = sw / dw;
  const ry = sh / dh;

  for (let y = 0; y < dh; y++) {
    const fy = (y + 0.5) * ry - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));

    for (let x = 0; x < dw; x++) {
      const fx = (x + 0.5) * rx - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));

      const v00 = src[y0 * sw + x0];
      const v10 = src[y0 * sw + x1];
      const v01 = src[y1 * sw + x0];
      const v11 = src[y1 * sw + x1];

      const top = v00 + (v10 - v00) * wx;
      const bot = v01 + (v11 - v01) * wx;
      dst[y * dw + x] = top + (bot - top) * wy;
    }
  }
  return dst;
}

interface Gradients {
  gx: Float32Array;
  gy: Float32Array;
  mag: Float32Array;
  ori: Float32Array;
}

function computeGradients(img: Float32Array, w: number, h: number): Gradients {
  const n = w * h;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  const ori = new Float32Array(n);

  for (let y = 1; y < h - 1; y++) {
    const r0 = (y - 1) * w;
    const r1 = y * w;
    const r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      // Scharr-like / Sobel derivative
      const dx =
        -img[r0 + x - 1] +
        img[r0 + x + 1] -
        2 * img[r1 + x - 1] +
        2 * img[r1 + x + 1] -
        img[r2 + x - 1] +
        img[r2 + x + 1];
      const dy =
        -img[r0 + x - 1] -
        2 * img[r0 + x] -
        img[r0 + x + 1] +
        img[r2 + x - 1] +
        2 * img[r2 + x] +
        img[r2 + x + 1];
      const idx = r1 + x;
      gx[idx] = dx * 0.125;
      gy[idx] = dy * 0.125;
      mag[idx] = Math.hypot(gx[idx], gy[idx]);
      ori[idx] = Math.atan2(gy[idx], gx[idx]);
    }
  }

  return { gx, gy, mag, ori };
}

interface CandidateCorner {
  x: number;
  y: number;
  response: number;
}

/**
 * Shi-Tomasi / Harris corner detector with grid-bucketed non-maximum suppression
 * so keypoints are spatially well distributed across the whole photo.
 */
function detectCornersAtScale(
  grad: Gradients,
  w: number,
  h: number,
  maxPoints: number
): CandidateCorner[] {
  const n = w * h;
  const ixx = new Float32Array(n);
  const iyy = new Float32Array(n);
  const ixy = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const x = grad.gx[i];
    const y = grad.gy[i];
    ixx[i] = x * x;
    iyy[i] = y * y;
    ixy[i] = x * y;
  }

  const sxx = gaussianBlur(ixx, w, h);
  const syy = gaussianBlur(iyy, w, h);
  const sxy = gaussianBlur(ixy, w, h);

  const response = new Float32Array(n);
  const border = 14;
  let maxResp = 0;

  for (let y = border; y < h - border; y++) {
    const row = y * w;
    for (let x = border; x < w - border; x++) {
      const idx = row + x;
      const a = sxx[idx];
      const b = syy[idx];
      const c = sxy[idx];
      // Shi-Tomasi minimum eigenvalue: 0.5 * ((a + b) - sqrt((a - b)^2 + 4*c^2))
      const diff = a - b;
      const disc = Math.sqrt(diff * diff + 4 * c * c);
      const minEig = 0.5 * (a + b - disc);
      if (minEig > 0.8) {
        response[idx] = minEig;
        if (minEig > maxResp) maxResp = minEig;
      }
    }
  }

  if (maxResp <= 0) return [];
  const threshold = Math.max(0.8, maxResp * 0.005);

  // Local 5x5 Non-Maximum Suppression
  const raw: CandidateCorner[] = [];
  for (let y = border; y < h - border; y++) {
    const row = y * w;
    for (let x = border; x < w - border; x++) {
      const val = response[row + x];
      if (val < threshold) continue;

      let isMax = true;
      for (let dy = -2; dy <= 2 && isMax; dy++) {
        const r = (y + dy) * w;
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (response[r + x + dx] > val) {
            isMax = false;
            break;
          }
        }
      }

      if (isMax) {
        raw.push({ x, y, response: val });
      }
    }
  }

  // Spatial bucketing (6x6 grid) so corners spread across the whole image
  const gridCols = 6;
  const gridRows = 6;
  const buckets: CandidateCorner[][] = Array.from({ length: gridCols * gridRows }, () => []);
  for (const pt of raw) {
    const gx = Math.min(gridCols - 1, Math.floor((pt.x / w) * gridCols));
    const gy = Math.min(gridRows - 1, Math.floor((pt.y / h) * gridRows));
    buckets[gy * gridCols + gx].push(pt);
  }

  for (const b of buckets) {
    b.sort((a, c) => c.response - a.response);
  }

  const selected: CandidateCorner[] = [];
  const perBucket = Math.max(3, Math.ceil(maxPoints / (gridCols * gridRows)) + 2);
  // Round-robin pick strongest from each bucket
  for (let rank = 0; rank < perBucket && selected.length < maxPoints; rank++) {
    for (let bi = 0; bi < buckets.length && selected.length < maxPoints; bi++) {
      if (rank < buckets[bi].length) {
        selected.push(buckets[bi][rank]);
      }
    }
  }

  return selected;
}

/**
 * Computes 1 or 2 dominant gradient orientations (in radians) using a 36-bin
 * Gaussian-weighted histogram with parabolic peak interpolation (SIFT style).
 */
function computeDominantOrientations(
  grad: Gradients,
  w: number,
  h: number,
  cx: number,
  cy: number
): number[] {
  const bins = 36;
  const hist = new Float32Array(bins);
  const radius = 8;
  const twoSigmaSq = 2 * 4.5 * 4.5;

  const x0 = Math.max(1, cx - radius);
  const x1 = Math.min(w - 2, cx + radius);
  const y0 = Math.max(1, cy - radius);
  const y1 = Math.min(h - 2, cy + radius);

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const r2 = dx * dx + dy * dy;
      if (r2 > radius * radius) continue;
      const idx = row + x;
      const weight = Math.exp(-r2 / twoSigmaSq) * grad.mag[idx];
      let angle = grad.ori[idx];
      if (angle < 0) angle += Math.PI * 2;
      const bin = Math.floor((angle / (Math.PI * 2)) * bins) % bins;
      hist[bin] += weight;
    }
  }

  // Smooth circular histogram twice with [0.25, 0.5, 0.25]
  const smooth = new Float32Array(bins);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? hist : smooth;
    const tmp = new Float32Array(bins);
    for (let i = 0; i < bins; i++) {
      const prev = src[(i + bins - 1) % bins];
      const next = src[(i + 1) % bins];
      tmp[i] = 0.25 * prev + 0.5 * src[i] + 0.25 * next;
    }
    smooth.set(tmp);
  }

  let maxVal = 0;
  for (let i = 0; i < bins; i++) {
    if (smooth[i] > maxVal) maxVal = smooth[i];
  }
  if (maxVal <= 1e-6) return [0];

  const peaks: { angle: number; val: number }[] = [];
  for (let i = 0; i < bins; i++) {
    const prev = smooth[(i + bins - 1) % bins];
    const curr = smooth[i];
    const next = smooth[(i + 1) % bins];
    if (curr >= prev && curr >= next && curr >= maxVal * 0.8) {
      // Parabolic interpolation
      const denom = prev - 2 * curr + next;
      const offset = Math.abs(denom) > 1e-6 ? (0.5 * (prev - next)) / denom : 0;
      let binPos = (i + offset + bins) % bins;
      let angle = (binPos / bins) * Math.PI * 2;
      if (angle > Math.PI) angle -= Math.PI * 2;
      peaks.push({ angle, val: curr });
    }
  }

  peaks.sort((a, b) => b.val - a.val);
  return peaks.slice(0, 2).map((p) => p.angle);
}

/**
 * Computes a 128-dim rotation- & illumination-invariant SIFT-like gradient descriptor
 * (4x4 spatial cells x 8 relative orientation bins, trilinearly weighted, L2 normalized & clamped).
 */
function computeSiftDescriptor(
  grad: Gradients,
  w: number,
  h: number,
  cx: number,
  cy: number,
  angle: number
): Float32Array {
  const desc = new Float32Array(128);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  // Patch radius = 12px (4 cells of 6px -> 24x24 rotated patch)
  const cellWidth = 5.5;
  const halfExtent = 2 * cellWidth; // 11px
  const sampleRadius = Math.ceil(halfExtent * Math.SQRT2);
  const sigma = 2.0; // in cell units
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  const twoPi = Math.PI * 2;

  for (let dy = -sampleRadius; dy <= sampleRadius; dy++) {
    const py = cy + dy;
    if (py < 1 || py >= h - 1) continue;
    const row = py * w;

    for (let dx = -sampleRadius; dx <= sampleRadius; dx++) {
      const px = cx + dx;
      if (px < 1 || px >= w - 1) continue;

      // Rotate offset into keypoint's canonical orientation frame
      const rx = (dx * cos + dy * sin) / cellWidth;
      const ry = (-dx * sin + dy * cos) / cellWidth;

      // Map [-2, 2] to cell index coordinates [-0.5, 3.5]
      const cxf = rx + 1.5;
      const cyf = ry + 1.5;
      if (cxf <= -1 || cxf >= 4 || cyf <= -1 || cyf >= 4) continue;

      const idx = row + px;
      const mag = grad.mag[idx];
      if (mag <= 1e-5) continue;

      const gaussWeight = Math.exp(-(rx * rx + ry * ry) * invTwoSigmaSq);
      const weight = mag * gaussWeight;

      let relOri = grad.ori[idx] - angle;
      while (relOri < 0) relOri += twoPi;
      while (relOri >= twoPi) relOri -= twoPi;

      const obin = (relOri / twoPi) * 8;
      const x0 = Math.floor(cxf);
      const y0 = Math.floor(cyf);
      const o0 = Math.floor(obin) % 8;

      const fx = cxf - x0;
      const fy = cyf - y0;
      const fo = obin - Math.floor(obin);

      // Trilinear distribution into adjacent spatial cells & orientation bins
      for (let iy = 0; iy <= 1; iy++) {
        const yy = y0 + iy;
        if (yy < 0 || yy >= 4) continue;
        const wy = iy === 0 ? 1 - fy : fy;

        for (let ix = 0; ix <= 1; ix++) {
          const xx = x0 + ix;
          if (xx < 0 || xx >= 4) continue;
          const wxy = wy * (ix === 0 ? 1 - fx : fx);

          const base = (yy * 4 + xx) * 8;
          const o1 = (o0 + 1) & 7;
          desc[base + o0] += weight * wxy * (1 - fo);
          desc[base + o1] += weight * wxy * fo;
        }
      }
    }
  }

  // L2 normalize, clamp at 0.2 (for non-linear illumination invariance), re-normalize
  let normSq = 0;
  for (let i = 0; i < 128; i++) normSq += desc[i] * desc[i];
  const norm = Math.sqrt(normSq) + 1e-7;
  for (let i = 0; i < 128; i++) {
    const v = desc[i] / norm;
    desc[i] = v > 0.2 ? 0.2 : v;
  }

  let normSq2 = 0;
  for (let i = 0; i < 128; i++) normSq2 += desc[i] * desc[i];
  const norm2 = Math.sqrt(normSq2) + 1e-7;
  for (let i = 0; i < 128; i++) {
    desc[i] /= norm2;
  }

  return desc;
}

/**
 * Extracts multi-scale rotation- & illumination-invariant keypoints and 128-dim descriptors.
 */
export function extractFeatures(
  rgba: Uint8ClampedArray,
  rgbaWidth: number,
  rgbaHeight: number,
  maxKeypoints = MAX_KEYPOINTS,
  fullOrigWidth = rgbaWidth,
  fullOrigHeight = rgbaHeight
): FeatureBundle {
  const gray = rgbaToWorkingGrayscale(rgba, rgbaWidth, rgbaHeight);
  const normalizedGray = normalizeContrast(gray.data);
  const smoothedBase = gaussianBlur(normalizedGray, gray.width, gray.height);
  const baseGrads = computeGradients(smoothedBase, gray.width, gray.height);
  const workToOrigX = fullOrigWidth / gray.width;
  const workToOrigY = fullOrigHeight / gray.height;

  const keypoints: Keypoint[] = [];
  // Budget per pyramid scale (heavier on higher scales, still strong on coarser scales for 2x-4x zoom differences)
  const scaleWeights = [0.30, 0.25, 0.21, 0.14, 0.10];

  for (let si = 0; si < PYRAMID_SCALES.length; si++) {
    const sc = PYRAMID_SCALES[si];
    const sw = Math.round(gray.width * sc);
    const sh = Math.round(gray.height * sc);
    if (sw < 48 || sh < 48) continue;

    const levelImg =
      si === 0
        ? smoothedBase
        : gaussianBlur(resizeGrayscale(smoothedBase, gray.width, gray.height, sw, sh), sw, sh);
    const levelGrads = si === 0 ? baseGrads : computeGradients(levelImg, sw, sh);

    const budget = Math.max(25, Math.round(maxKeypoints * scaleWeights[si]));
    const corners = detectCornersAtScale(levelGrads, sw, sh, budget);

    for (const c of corners) {
      const orientations = computeDominantOrientations(levelGrads, sw, sh, c.x, c.y);
      for (const angle of orientations) {
        const descriptor = computeSiftDescriptor(levelGrads, sw, sh, c.x, c.y, angle);
        const workX = c.x / sc;
        const workY = c.y / sc;
        keypoints.push({
          x: workX,
          y: workY,
          origX: workX * workToOrigX,
          origY: workY * workToOrigY,
          scale: sc,
          angle,
          response: c.response,
          descriptor,
        });
      }
    }
  }

  return {
    width: gray.width,
    height: gray.height,
    origWidth: fullOrigWidth,
    origHeight: fullOrigHeight,
    scaleToWork: gray.width / fullOrigWidth,
    keypoints,
    gradMag: baseGrads.mag,
  };
}
