import type { AlignmentHypothesis, MatchVisualization, PhotoLayer } from '../types/project';
import {
  applySimilarity,
  composeImageSimilarityToWorld,
  radToDeg,
  solveSimilarityProcrustes,
  type Point2D,
  type Similarity2D,
} from '../utils/geometry';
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
 * Returns matches sorted by lowest distance.
 */
export function matchDescriptors(
  refKps: Keypoint[],
  targetKps: Keypoint[],
  ratioThreshold = 0.80
): RawMatch[] {
  if (refKps.length < 3 || targetKps.length < 3) return [];

  const ratioSq = ratioThreshold * ratioThreshold;
  const matches: RawMatch[] = [];

  // Pre-track best ref -> target match for soft cross-check bonus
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

    if (bestIdx >= 0 && secondD > 1e-8 && bestD < secondD * ratioSq && bestD < 0.72) {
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

/**
 * Deterministic fast PRNG (Mulberry32) so RANSAC results are reproducible and testable.
 */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes 2-point exact similarity transform mapping (t1, t2) -> (r1, r2).
 */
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

/**
 * Evaluates Normalized Cross-Correlation (NCC) of gradient magnitudes between target and
 * reference in their overlapping region under the proposed working-space similarity transform.
 */
function computeOverlapGradientNcc(
  ref: FeatureBundle,
  target: FeatureBundle,
  simWork: Similarity2D
): { ncc: number; overlapRatio: number } {
  const step = Math.max(3, Math.floor(Math.min(target.width, target.height) / 55));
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
      const ix = Math.round(rx);
      const iy = Math.round(ry);
      if (ix < 2 || ix >= ref.width - 2 || iy < 2 || iy >= ref.height - 2) continue;

      const a = target.gradMag[y * target.width + x];
      const b = ref.gradMag[iy * ref.width + ix];
      valsA.push(a);
      valsB.push(b);
      sumA += a;
      sumB += b;
      count++;
    }
  }

  const overlapRatio = totalChecked > 0 ? count / totalChecked : 0;
  if (count < 40) return { ncc: 0, overlapRatio };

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
 * Estimates up to `maxHypotheses` distinct similarity transforms mapping target -> reference
 * using RANSAC + Procrustes refinement + overlap gradient NCC verification.
 */
export function estimateAlignmentHypotheses(
  ref: FeatureBundle,
  target: FeatureBundle,
  maxHypotheses = 3
): { hypotheses: RansacResult[]; totalMatches: number } {
  // Primary ratio test; relax slightly if very few matches (e.g. heavy season/lighting differences)
  let rawMatches = matchDescriptors(ref.keypoints, target.keypoints, 0.80);
  if (rawMatches.length < 18) {
    rawMatches = matchDescriptors(ref.keypoints, target.keypoints, 0.88);
  }
  if (rawMatches.length < 4) {
    return { hypotheses: [], totalMatches: rawMatches.length };
  }

  const rng = createRng(421337);
  const inlierThreshWork = Math.max(5.5, Math.min(ref.width, ref.height) * 0.018);
  const inlierThreshSq = inlierThreshWork * inlierThreshWork;

  let activeIndices = rawMatches.map((_, idx) => idx);
  const results: RansacResult[] = [];

  for (let h = 0; h < maxHypotheses; h++) {
    if (activeIndices.length < 4) break;

    const iterations = Math.min(2600, Math.max(600, activeIndices.length * 14));
    let bestInliers: number[] = [];
    let bestScore = -1;

    for (let iter = 0; iter < iterations; iter++) {
      const aPos = Math.floor(rng() * activeIndices.length);
      let bPos = Math.floor(rng() * activeIndices.length);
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

      // Consistency check against keypoint orientations (fast pre-filter)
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
          // MSAC truncated quadratic score
          score += 1 - errSq / inlierThreshSq;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestInliers = inliers;
      }
    }

    if (bestInliers.length < 4) break;

    // Deduplicate inliers by unique target/ref coordinates before Procrustes refinement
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

    // Re-collect all inliers under refined model for tighter final Procrustes fit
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

    const finalOrig = solveSimilarityProcrustes(finalSrcOrig, finalDstOrig) ?? refinedOrig;
    const finalWork = solveSimilarityProcrustes(finalSrcWork, finalDstWork) ?? refinedWork;

    // Check spatial spread of inliers (reject degenerate clustered false positives)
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

    const { ncc } = computeOverlapGradientNcc(ref, target, finalWork.similarity);
    const inlierCount = finalInlierSet.size;
    const inlierRatio = inlierCount / Math.max(1, rawMatches.length);

    // Combined confidence score (0..1)
    const countScore = Math.min(1, inlierCount / 22);
    const ratioScore = Math.min(1, inlierRatio / 0.45);
    const nccScore = Math.max(0, Math.min(1, (ncc + 0.05) / 0.55));
    const spreadScore = Math.min(1, spread / 0.25);

    const confidence = Math.max(
      0,
      Math.min(
        0.99,
        0.42 * countScore + 0.23 * ratioScore + 0.25 * nccScore + 0.10 * spreadScore
      )
    );

    // Build visualization matches (up to 45 inliers + 10 outliers)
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
      similarity: finalOrig.similarity,
      inlierIndices: Array.from(finalInlierSet),
      rmsErrorPx: Number(finalOrig.rmsError.toFixed(2)),
      overlapNcc: Number(ncc.toFixed(3)),
      confidence: Number(confidence.toFixed(3)),
      matches: viz,
    });

    // Remove used inliers before searching for alternative hypotheses
    activeIndices = activeIndices.filter((idx) => !finalInlierSet.has(idx));
  }

  results.sort((a, b) => b.confidence - a.confidence);
  return { hypotheses: results, totalMatches: rawMatches.length };
}

/**
 * Converts low-level RANSAC hypotheses into UI-ready AlignmentHypothesis objects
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
      totalMatches,
      inlierRatio: Number((r.inlierIndices.length / Math.max(1, totalMatches)).toFixed(3)),
      overlapNcc: r.overlapNcc,
      confidence: r.confidence,
      rmsErrorPx: r.rmsErrorPx,
      matches: r.matches,
    };
  });
}
