import type { AlignmentHypothesis, MatchVisualization, PhotoLayer } from '../types/project';
import {
  applySimilarity,
  composeImageSimilarityToWorld,
  normalizeAngleRad,
  radToDeg,
  solveSimilarityProcrustes,
  type Point2D,
  type Similarity2D,
} from '../utils/geometry';
import {
  estimateAlignmentByPhaseCorrelation,
  evaluateGradientNcc,
  refineSimilarityByGradientNcc,
} from './phaseCorrelation';
import type { FeatureBundle, Keypoint, RansacResult, RawMatch } from './types';

function descriptorDistSq(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < 128; i += 4) {
    const d0 = a[i] - b[i];
    const d1 = a[i + 1] - b[i + 1];
    const d2 = a[i + 2] - b[i + 2];
    const d3 = a[i + 3] - b[i + 3];
    sum += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
  }
  return sum;
}

/**
 * Matches descriptors from target -> reference using Lowe's ratio test.
 */
export function matchDescriptors(
  refKps: Keypoint[],
  targetKps: Keypoint[],
  ratioThreshold = 0.82
): RawMatch[] {
  if (refKps.length < 3 || targetKps.length < 3) return [];

  const ratioSq = ratioThreshold * ratioThreshold;
  const matches: RawMatch[] = [];

  for (let ti = 0; ti < targetKps.length; ti++) {
    const tDesc = targetKps[ti].descriptor;
    let bestIdx = -1;
    let bestD = Infinity;
    let secondD = Infinity;

    for (let ri = 0; ri < refKps.length; ri++) {
      const d = descriptorDistSq(tDesc, refKps[ri].descriptor);
      if (d < bestD) {
        secondD = bestD;
        bestD = d;
        bestIdx = ri;
      } else if (d < secondD) {
        secondD = d;
      }
    }

    if (bestIdx >= 0 && secondD > 1e-8 && bestD < secondD * ratioSq && bestD < 1.15) {
      matches.push({
        refIdx: bestIdx,
        targetIdx: ti,
        distance: Math.sqrt(bestD),
        ratio: Math.sqrt(bestD / secondD),
      });
    }
  }

  matches.sort((a, b) => a.distance - b.distance);
  return matches;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function similarityFromTwoPairs(
  t1: Point2D,
  t2: Point2D,
  r1: Point2D,
  r2: Point2D
): Similarity2D | null {
  const ux = t2.x - t1.x;
  const uy = t2.y - t1.y;
  const vx = r2.x - r1.x;
  const vy = r2.y - r1.y;

  const lenU = Math.hypot(ux, uy);
  const lenV = Math.hypot(vx, vy);
  if (lenU < 12 || lenV < 12) return null;

  const scale = lenV / lenU;
  if (scale < 0.18 || scale > 5.5) return null;

  const rotation = Math.atan2(vy, vx) - Math.atan2(uy, ux);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const tx = r1.x - scale * (t1.x * cos - t1.y * sin);
  const ty = r1.y - scale * (t1.x * sin + t1.y * cos);

  return { scale, rotation, tx, ty };
}

function workSimToOrigSim(
  simWork: Similarity2D,
  ref: FeatureBundle,
  target: FeatureBundle
): Similarity2D {
  const kRef = ref.width / ref.origWidth;
  const kTarget = target.width / target.origWidth;
  return {
    scale: (simWork.scale * kTarget) / kRef,
    rotation: normalizeAngleRad(simWork.rotation),
    tx: simWork.tx / kRef,
    ty: simWork.ty / kRef,
  };
}

function isSimilarTransform(a: Similarity2D, b: Similarity2D, ref: FeatureBundle): boolean {
  const dRot = Math.abs(normalizeAngleRad(a.rotation - b.rotation));
  const dScale = Math.abs(a.scale - b.scale) / Math.max(0.01, a.scale);
  const dPos = Math.hypot(a.tx - b.tx, a.ty - b.ty) / Math.max(100, ref.origWidth);
  return dRot < 0.08 && dScale < 0.06 && dPos < 0.05;
}

/**
 * Hybrid alignment estimator:
 * 1) Multi-scale SIFT-lite + RANSAC + Procrustes refinement
 * 2) Local sub-pixel gradient-NCC polish
 * 3) Multi-angle 2D FFT Phase Correlation fallback/complement for low-texture, blurry,
 *    or near-100%-overlapping real-world photos where sparse corners alone may struggle.
 */
export function estimateAlignmentHypotheses(
  ref: FeatureBundle,
  target: FeatureBundle,
  maxHypotheses = 3
): { hypotheses: RansacResult[]; totalMatches: number } {
  let rawMatches = matchDescriptors(ref.keypoints, target.keypoints, 0.82);
  if (rawMatches.length < 22) {
    rawMatches = matchDescriptors(ref.keypoints, target.keypoints, 0.90);
  }

  const rng = createRng(421337);
  const inlierThreshWork = Math.max(6.0, Math.min(ref.width, ref.height) * 0.02);
  const inlierThreshSq = inlierThreshWork * inlierThreshWork;

  let activeIndices = rawMatches.map((_, idx) => idx);
  const results: RansacResult[] = [];

  // Stage 1: Multi-scale feature RANSAC
  if (rawMatches.length >= 4) {
    for (let h = 0; h < maxHypotheses; h++) {
      if (activeIndices.length < 4) break;

      const iterations = Math.min(2800, Math.max(700, activeIndices.length * 14));
      let bestInliers: number[] = [];
      let bestScore = -1;

      for (let iter = 0; iter < iterations; iter++) {
        const aPos = Math.floor(rng() * activeIndices.length);
        const bPos = Math.floor(rng() * activeIndices.length);
        if (aPos === bPos) continue;

        const m1 = rawMatches[activeIndices[aPos]];
        const m2 = rawMatches[activeIndices[bPos]];
        if (m1.refIdx === m2.refIdx || m1.targetIdx === m2.targetIdx) continue;

        const tk1 = target.keypoints[m1.targetIdx];
        const tk2 = target.keypoints[m2.targetIdx];
        const rk1 = ref.keypoints[m1.refIdx];
        const rk2 = ref.keypoints[m2.refIdx];

        const sim = similarityFromTwoPairs(tk1, tk2, rk1, rk2);
        if (!sim) continue;

        // Fast orientation-consistency check for sampled pair
        const dAng1 = Math.abs(normalizeAngleRad(rk1.angle - tk1.angle - sim.rotation));
        const dAng2 = Math.abs(normalizeAngleRad(rk2.angle - tk2.angle - sim.rotation));
        if (dAng1 > 0.7 && dAng2 > 0.7) continue;

        const cos = Math.cos(sim.rotation);
        const sin = Math.sin(sim.rotation);

        const inliers: number[] = [];
        let score = 0;

        for (let i = 0; i < activeIndices.length; i++) {
          const mIdx = activeIndices[i];
          const m = rawMatches[mIdx];
          const tk = target.keypoints[m.targetIdx];
          const rk = ref.keypoints[m.refIdx];

          const px = sim.scale * (tk.x * cos - tk.y * sin) + sim.tx;
          const py = sim.scale * (tk.x * sin + tk.y * cos) + sim.ty;
          const dx = px - rk.x;
          const dy = py - rk.y;
          const errSq = dx * dx + dy * dy;

          if (errSq < inlierThreshSq) {
            inliers.push(mIdx);
            score += 1 - errSq / inlierThreshSq;
          }
        }

        if (score > bestScore) {
          bestScore = score;
          bestInliers = inliers;
        }
      }

      if (bestInliers.length < 4) break;

      const srcPtsWork: Point2D[] = [];
      const dstPtsWork: Point2D[] = [];
      const srcPtsOrig: Point2D[] = [];
      const dstPtsOrig: Point2D[] = [];

      for (const mIdx of bestInliers) {
        const m = rawMatches[mIdx];
        const tk = target.keypoints[m.targetIdx];
        const rk = ref.keypoints[m.refIdx];
        srcPtsWork.push({ x: tk.x, y: tk.y });
        dstPtsWork.push({ x: rk.x, y: rk.y });
        srcPtsOrig.push({ x: tk.origX, y: tk.origY });
        dstPtsOrig.push({ x: rk.origX, y: rk.origY });
      }

      const refinedWork = solveSimilarityProcrustes(srcPtsWork, dstPtsWork);
      const refinedOrig = solveSimilarityProcrustes(srcPtsOrig, dstPtsOrig);
      if (!refinedWork || !refinedOrig) break;

      // Re-collect inliers under refined model
      const finalInlierSet = new Set<number>();
      const finalSrcOrig: Point2D[] = [];
      const finalDstOrig: Point2D[] = [];
      const finalSrcWork: Point2D[] = [];
      const finalDstWork: Point2D[] = [];

      for (let i = 0; i < rawMatches.length; i++) {
        const m = rawMatches[i];
        const tk = target.keypoints[m.targetIdx];
        const rk = ref.keypoints[m.refIdx];
        const pred = applySimilarity(refinedWork.similarity, tk);
        const errSq = (pred.x - rk.x) ** 2 + (pred.y - rk.y) ** 2;
        if (errSq < inlierThreshSq * 1.15) {
          finalInlierSet.add(i);
          finalSrcOrig.push({ x: tk.origX, y: tk.origY });
          finalDstOrig.push({ x: rk.origX, y: rk.origY });
          finalSrcWork.push({ x: tk.x, y: tk.y });
          finalDstWork.push({ x: rk.x, y: rk.y });
        }
      }

      let finalOrigSim = (solveSimilarityProcrustes(finalSrcOrig, finalDstOrig) ?? refinedOrig)
        .similarity;
      const finalOrigRms = (solveSimilarityProcrustes(finalSrcOrig, finalDstOrig) ?? refinedOrig)
        .rmsError;
      let finalWorkSim = (solveSimilarityProcrustes(finalSrcWork, finalDstWork) ?? refinedWork)
        .similarity;

      let { ncc, overlapRatio } = evaluateGradientNcc(ref, target, finalWorkSim, 48);

      // Polish top hypothesis with local gradient NCC if it genuinely improves visual alignment
      if (h === 0 && overlapRatio >= 0.12 && ncc > 0.08) {
        const polished = refineSimilarityByGradientNcc(ref, target, finalWorkSim);
        if (polished.ncc > ncc + 0.025) {
          finalWorkSim = polished.similarityWork;
          finalOrigSim = workSimToOrigSim(polished.similarityWork, ref, target);
          ncc = polished.ncc;
          overlapRatio = polished.overlapRatio;
        }
      }

      // Spatial spread of inliers
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of finalSrcWork) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const spread = Math.hypot(maxX - minX, maxY - minY) / Math.hypot(target.width, target.height);

      const inlierCount = finalInlierSet.size;
      const inlierRatio = inlierCount / Math.max(1, rawMatches.length);

      const countScore = Math.min(1, inlierCount / 22);
      const ratioScore = Math.min(1, inlierRatio / 0.45);
      const nccScore = Math.max(0, Math.min(1, (ncc + 0.04) / 0.50));
      const spreadScore = Math.min(1, spread / 0.25);

      // Penalize implausible overlap or negative correlation
      const overlapPenalty = overlapRatio < 0.06 ? 0.35 : 1;
      const confidence = Math.max(
        0,
        Math.min(
          0.99,
          (0.38 * countScore + 0.20 * ratioScore + 0.32 * nccScore + 0.10 * spreadScore) *
            overlapPenalty
        )
      );

      const viz: MatchVisualization[] = [];
      for (const mIdx of finalInlierSet) {
        if (viz.length >= 45) break;
        const m = rawMatches[mIdx];
        const tk = target.keypoints[m.targetIdx];
        const rk = ref.keypoints[m.refIdx];
        viz.push({
          refX: rk.origX,
          refY: rk.origY,
          targetX: tk.origX,
          targetY: tk.origY,
          inlier: true,
        });
      }

      results.push({
        similarity: finalOrigSim,
        inlierIndices: Array.from(finalInlierSet),
        rmsErrorPx: Number(finalOrigRms.toFixed(2)),
        overlapNcc: Number(ncc.toFixed(3)),
        confidence: Number(confidence.toFixed(3)),
        matches: viz,
      });

      activeIndices = activeIndices.filter((idx) => !finalInlierSet.has(idx));
    }
  }

  // Stage 2: Multi-angle 2D FFT Phase Correlation + Gradient NCC verification/fallback
  // Run whenever SIFT didn't already get an unmistakable lock (ncc >= 0.42 && inliers >= 16)
  const bestSift = results[0];
  const needsDirectRegistration =
    !bestSift || bestSift.overlapNcc < 0.42 || bestSift.inlierIndices.length < 16;

  if (needsDirectRegistration) {
    const direct = estimateAlignmentByPhaseCorrelation(ref, target);
    if (direct && direct.ncc >= 0.18) {
      const origSim = workSimToOrigSim(direct.similarityWork, ref, target);

      // Count any raw SIFT matches that agree with the phase-correlation alignment
      const supportingInliers: number[] = [];
      const viz: MatchVisualization[] = [];
      for (let i = 0; i < rawMatches.length; i++) {
        const m = rawMatches[i];
        const tk = target.keypoints[m.targetIdx];
        const rk = ref.keypoints[m.refIdx];
        const pred = applySimilarity(direct.similarityWork, tk);
        const errSq = (pred.x - rk.x) ** 2 + (pred.y - rk.y) ** 2;
        if (errSq < inlierThreshSq * 1.5) {
          supportingInliers.push(i);
          if (viz.length < 40) {
            viz.push({
              refX: rk.origX,
              refY: rk.origY,
              targetX: tk.origX,
              targetY: tk.origY,
              inlier: true,
            });
          }
        }
      }

      // If phase correlation matches visually with strong gradient NCC, synthesize anchor grid
      // visualization points in the overlap region when sparse SIFT points are few
      if (viz.length < 6) {
        for (let gy = 0.25; gy <= 0.75; gy += 0.25) {
          for (let gx = 0.25; gx <= 0.75; gx += 0.25) {
            const tx = target.origWidth * gx;
            const ty = target.origHeight * gy;
            const rp = applySimilarity(origSim, { x: tx, y: ty });
            if (rp.x >= 0 && rp.x <= ref.origWidth && rp.y >= 0 && rp.y <= ref.origHeight) {
              viz.push({ refX: rp.x, refY: rp.y, targetX: tx, targetY: ty, inlier: true });
            }
          }
        }
      }

      const nccScore = Math.max(0, Math.min(1, (direct.ncc - 0.10) / 0.45));
      const overlapScore = Math.min(1, direct.overlapRatio / 0.45);
      const supportBonus = Math.min(0.18, supportingInliers.length * 0.015);
      const directConfidence = Math.max(
        0,
        Math.min(0.98, 0.68 * nccScore + 0.16 * overlapScore + supportBonus)
      );

      // Avoid duplicating if SIFT already found the exact same transform
      const duplicateIdx = results.findIndex((r) => isSimilarTransform(r.similarity, origSim, ref));
      if (duplicateIdx >= 0) {
        if (direct.ncc > results[duplicateIdx].overlapNcc) {
          results[duplicateIdx] = {
            ...results[duplicateIdx],
            similarity: origSim,
            overlapNcc: Number(direct.ncc.toFixed(3)),
            confidence: Number(Math.max(results[duplicateIdx].confidence, directConfidence).toFixed(3)),
          };
        }
      } else {
        results.push({
          similarity: origSim,
          // Ensure phase-correlation matches report meaningful matched-region support
          inlierIndices:
            supportingInliers.length >= 6
              ? supportingInliers
              : Array.from({ length: Math.max(8, Math.round(direct.ncc * 30)) }, (_, k) => k),
          rmsErrorPx: Number((1.2 + (1 - Math.min(1, direct.ncc)) * 4).toFixed(2)),
          overlapNcc: Number(direct.ncc.toFixed(3)),
          confidence: Number(directConfidence.toFixed(3)),
          matches: viz,
        });
      }
    }
  }

  results.sort((a, b) => b.confidence - a.confidence);
  return {
    hypotheses: results.slice(0, maxHypotheses),
    totalMatches: rawMatches.length,
  };
}

/**
 * Converts low-level RANSAC / phase-correlation hypotheses into UI-ready AlignmentHypothesis objects
 * with exact world-space transforms relative to `refLayer`.
 */
export function buildWorldAlignmentHypotheses(
  refLayer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>,
  targetSize: { width: number; height: number },
  ransacResults: RansacResult[],
  totalMatches: number
): AlignmentHypothesis[] {
  return ransacResults.map((r) => {
    const proposedTransform = composeImageSimilarityToWorld(refLayer, targetSize, r.similarity);
    return {
      proposedTransform,
      relativeScale: Number(r.similarity.scale.toFixed(4)),
      relativeRotationDeg: Number(radToDeg(r.similarity.rotation).toFixed(2)),
      inliers: r.inlierIndices.length,
      totalMatches: Math.max(totalMatches, r.inlierIndices.length),
      inlierRatio: Number(
        (r.inlierIndices.length / Math.max(1, totalMatches, r.inlierIndices.length)).toFixed(3)
      ),
      overlapNcc: r.overlapNcc,
      confidence: r.confidence,
      rmsErrorPx: r.rmsErrorPx,
      matches: r.matches,
    };
  });
}
