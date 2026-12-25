import { describe, expect, it } from 'vitest';
import { extractFeatures } from '../features';
import { buildWorldAlignmentHypotheses, estimateAlignmentHypotheses } from '../matcher';
import { degToRad, radToDeg } from '../../utils/geometry';

/**
 * Generates a synthetic rich-textured RGBA scene (sharp corners, roads, geometric structures,
 * circles, and gradients) without requiring DOM Canvas in Node.
 */
function renderSyntheticTerrain(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  let seed = 123456;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Base terrain waves
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const base =
        105 +
        22 * Math.sin(x * 0.032 + y * 0.014) +
        18 * Math.cos(y * 0.041 - x * 0.019) +
        12 * Math.sin((x + y) * 0.075);
      rgba[idx] = Math.max(0, Math.min(255, base));
      rgba[idx + 1] = Math.max(0, Math.min(255, base * 0.96 + 8));
      rgba[idx + 2] = Math.max(0, Math.min(255, base * 0.85));
      rgba[idx + 3] = 255;
    }
  }

  // Draw crisp rectangles, L-shapes, and circular landmarks
  const drawRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y0 + h)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x0 + w)); x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
      }
    }
  };

  const drawDisk = (cx: number, cy: number, rad: number, r: number, g: number, b: number) => {
    const r2 = rad * rad;
    for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(height - 1, Math.ceil(cy + rad)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(width - 1, Math.ceil(cx + rad)); x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          const idx = (y * width + x) * 4;
          rgba[idx] = r;
          rgba[idx + 1] = g;
          rgba[idx + 2] = b;
        }
      }
    }
  };

  // Distinct non-repetitive landmarks across the terrain
  for (let i = 0; i < 42; i++) {
    const x = 40 + rand() * (width - 120);
    const y = 40 + rand() * (height - 120);
    const w = 14 + rand() * 42;
    const h = 12 + rand() * 36;
    const bright = rand() > 0.5 ? 220 : 35;
    drawRect(x, y, w, h, bright, bright * 0.92, bright * 0.8);
  }

  for (let i = 0; i < 36; i++) {
    const cx = 35 + rand() * (width - 70);
    const cy = 35 + rand() * (height - 70);
    const rad = 5 + rand() * 14;
    const col = rand() > 0.5 ? 240 : 25;
    drawDisk(cx, cy, rad, col, col, col);
  }

  return rgba;
}

/**
 * Generates a transformed target image from a reference image such that:
 *   p_ref = trueScale * R(trueRotRad) * p_target + (trueTx, trueTy)
 * Plus optional brightness/contrast shift and noise to simulate a different camera/day.
 */
function warpReferenceToTarget(
  refRgba: Uint8ClampedArray,
  refW: number,
  refH: number,
  targetW: number,
  targetH: number,
  trueScale: number,
  trueRotRad: number,
  trueTx: number,
  trueTy: number,
  contrast = 1.0,
  brightness = 0,
  noiseAmp = 0
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  const cos = Math.cos(trueRotRad);
  const sin = Math.sin(trueRotRad);

  let seed = 77777;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const rx = trueScale * (x * cos - y * sin) + trueTx;
      const ry = trueScale * (x * sin + y * cos) + trueTy;

      const x0 = Math.floor(rx);
      const y0 = Math.floor(ry);
      const dstIdx = (y * targetW + x) * 4;

      if (x0 >= 0 && x0 < refW - 1 && y0 >= 0 && y0 < refH - 1) {
        const fx = rx - x0;
        const fy = ry - y0;
        for (let c = 0; c < 3; c++) {
          const i00 = (y0 * refW + x0) * 4 + c;
          const i10 = (y0 * refW + x0 + 1) * 4 + c;
          const i01 = ((y0 + 1) * refW + x0) * 4 + c;
          const i11 = ((y0 + 1) * refW + x0 + 1) * 4 + c;
          const top = refRgba[i00] * (1 - fx) + refRgba[i10] * fx;
          const bot = refRgba[i01] * (1 - fx) + refRgba[i11] * fx;
          const val = (top * (1 - fy) + bot * fy) * contrast + brightness + (rand() - 0.5) * noiseAmp;
          out[dstIdx + c] = Math.max(0, Math.min(255, val));
        }
        out[dstIdx + 3] = 255;
      } else {
        out[dstIdx] = 50;
        out[dstIdx + 1] = 50;
        out[dstIdx + 2] = 50;
        out[dstIdx + 3] = 255;
      }
    }
  }

  return out;
}

describe('Computer Vision Auto-Alignment Engine', () => {
  it('recovers rotation (+34 deg), scale (0.82x), and translation under lighting & noise changes', () => {
    const refW = 640;
    const refH = 480;
    const targetW = 420;
    const targetH = 320;

    const refRgba = renderSyntheticTerrain(refW, refH);

    const trueScale = 0.82;
    const trueRotDeg = 34;
    const trueRotRad = degToRad(trueRotDeg);
    const trueTx = 210;
    const trueTy = 45;

    const targetRgba = warpReferenceToTarget(
      refRgba,
      refW,
      refH,
      targetW,
      targetH,
      trueScale,
      trueRotRad,
      trueTx,
      trueTy,
      1.12,
      -12,
      10
    );

    const refFeat = extractFeatures(refRgba, refW, refH);
    const targetFeat = extractFeatures(targetRgba, targetW, targetH);

    expect(refFeat.keypoints.length).toBeGreaterThan(80);
    expect(targetFeat.keypoints.length).toBeGreaterThan(80);

    const { hypotheses, totalMatches } = estimateAlignmentHypotheses(refFeat, targetFeat, 2);
    expect(totalMatches).toBeGreaterThan(15);
    expect(hypotheses.length).toBeGreaterThanOrEqual(1);

    const best = hypotheses[0];
    expect(best.inlierIndices.length).toBeGreaterThanOrEqual(12);
    expect(best.confidence).toBeGreaterThan(0.5);

    const estDeg = radToDeg(best.similarity.rotation);
    expect(Math.abs(estDeg - trueRotDeg)).toBeLessThan(2.0);
    expect(Math.abs(best.similarity.scale - trueScale)).toBeLessThan(0.03);
    expect(Math.abs(best.similarity.tx - trueTx)).toBeLessThan(6.0);
    expect(Math.abs(best.similarity.ty - trueTy)).toBeLessThan(6.0);

    // Also verify world-space transform composition
    const worldHyps = buildWorldAlignmentHypotheses(
      { width: refW, height: refH, transform: { x: 0, y: 0, scale: 1, rotation: 0 } },
      { width: targetW, height: targetH },
      hypotheses,
      totalMatches
    );
    expect(Math.abs(worldHyps[0].relativeRotationDeg - trueRotDeg)).toBeLessThan(2.0);
  });

  it('recovers large rotation (-122 deg) and upscaled zoom (1.28x)', () => {
    const refW = 600;
    const refH = 480;
    const targetW = 300;
    const targetH = 240;

    const refRgba = renderSyntheticTerrain(refW, refH);

    const trueScale = 1.28;
    const trueRotDeg = -122;
    const trueRotRad = degToRad(trueRotDeg);
    // Pick tx, ty so target center (150, 120) lands near ref center (300, 240)
    const cos = Math.cos(trueRotRad);
    const sin = Math.sin(trueRotRad);
    const trueTx = 300 - trueScale * (150 * cos - 120 * sin);
    const trueTy = 240 - trueScale * (150 * sin + 120 * cos);

    const targetRgba = warpReferenceToTarget(
      refRgba,
      refW,
      refH,
      targetW,
      targetH,
      trueScale,
      trueRotRad,
      trueTx,
      trueTy,
      0.9,
      15,
      8
    );

    const refFeat = extractFeatures(refRgba, refW, refH);
    const targetFeat = extractFeatures(targetRgba, targetW, targetH);

    const { hypotheses } = estimateAlignmentHypotheses(refFeat, targetFeat, 1);
    expect(hypotheses.length).toBeGreaterThanOrEqual(1);

    const best = hypotheses[0];
    const estDeg = radToDeg(best.similarity.rotation);
    expect(Math.abs(estDeg - trueRotDeg)).toBeLessThan(2.5);
    expect(Math.abs(best.similarity.scale - trueScale)).toBeLessThan(0.04);
    expect(best.inlierIndices.length).toBeGreaterThanOrEqual(10);
  });

  it('aligns nearly 100% overlapping photos (tiny shift + slight tilt + strong exposure shift)', () => {
    const w = 640;
    const h = 480;
    const refRgba = renderSyntheticTerrain(w, h);

    // Almost 100% identical framing: +14px right, -9px up, +1.5 deg tilt, very hazy/dark lighting
    const trueScale = 1.0;
    const trueRotDeg = 1.5;
    const trueRotRad = degToRad(trueRotDeg);
    const trueTx = 14;
    const trueTy = -9;

    const targetRgba = warpReferenceToTarget(
      refRgba,
      w,
      h,
      w,
      h,
      trueScale,
      trueRotRad,
      trueTx,
      trueTy,
      0.55,
      35,
      16
    );

    const refFeat = extractFeatures(refRgba, w, h);
    const targetFeat = extractFeatures(targetRgba, w, h);

    const { hypotheses } = estimateAlignmentHypotheses(refFeat, targetFeat, 2);
    expect(hypotheses.length).toBeGreaterThanOrEqual(1);

    const best = hypotheses[0];
    expect(best.confidence).toBeGreaterThan(0.55);
    expect(Math.abs(radToDeg(best.similarity.rotation) - trueRotDeg)).toBeLessThan(1.5);
    expect(Math.abs(best.similarity.scale - trueScale)).toBeLessThan(0.025);
    expect(Math.abs(best.similarity.tx - trueTx)).toBeLessThan(5.0);
    expect(Math.abs(best.similarity.ty - trueTy)).toBeLessThan(5.0);
  });

  it('aligns low-contrast smooth terrain via hybrid phase correlation + gradient NCC', () => {
    const w = 512;
    const h = 384;
    const refRgba = new Uint8ClampedArray(w * h * 4);
    // Smooth organic hills + soft curved river (very few sharp corners!)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const riverDist = Math.abs(y - (180 + 60 * Math.sin(x * 0.015) + 25 * Math.cos(x * 0.032)));
        const river = Math.exp(-(riverDist * riverDist) / 260) * 42;
        const roadDist = Math.abs(x - (240 + 45 * Math.sin(y * 0.018)));
        const road = Math.exp(-(roadDist * roadDist) / 140) * 32;
        const base =
          120 +
          16 * Math.sin(x * 0.022 + y * 0.017) +
          12 * Math.cos(y * 0.029 - x * 0.013) -
          river +
          road;
        refRgba[idx] = Math.max(0, Math.min(255, base));
        refRgba[idx + 1] = Math.max(0, Math.min(255, base));
        refRgba[idx + 2] = Math.max(0, Math.min(255, base));
        refRgba[idx + 3] = 255;
      }
    }

    const trueTx = 22;
    const trueTy = 18;
    const targetRgba = warpReferenceToTarget(
      refRgba,
      w,
      h,
      w,
      h,
      1.0,
      0,
      trueTx,
      trueTy,
      0.7,
      20,
      8
    );

    const refFeat = extractFeatures(refRgba, w, h);
    const targetFeat = extractFeatures(targetRgba, w, h);
    const { hypotheses } = estimateAlignmentHypotheses(refFeat, targetFeat, 2);

    expect(hypotheses.length).toBeGreaterThanOrEqual(1);
    const best = hypotheses[0];
    expect(Math.abs(best.similarity.tx - trueTx)).toBeLessThan(6.0);
    expect(Math.abs(best.similarity.ty - trueTy)).toBeLessThan(6.0);
    expect(Math.abs(radToDeg(best.similarity.rotation))).toBeLessThan(2.0);
  });
});
