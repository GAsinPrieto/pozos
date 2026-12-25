import type { LayerTransform, PhotoLayer } from '../types/project';

export interface Point2D {
  x: number;
  y: number;
}

export interface Similarity2D {
  /** Scale factor */
  scale: number;
  /** Clockwise rotation in radians */
  rotation: number;
  /** Translation X */
  tx: number;
  /** Translation Y */
  ty: number;
}

/**
 * Converts a point from a layer's local image pixel coordinates (0..w, 0..h)
 * into unified world coordinates.
 */
export function imageToWorld(
  layer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>,
  pt: Point2D
): Point2D {
  const dx = pt.x - layer.width / 2;
  const dy = pt.y - layer.height / 2;
  const cos = Math.cos(layer.transform.rotation);
  const sin = Math.sin(layer.transform.rotation);
  return {
    x: layer.transform.x + layer.transform.scale * (dx * cos - dy * sin),
    y: layer.transform.y + layer.transform.scale * (dx * sin + dy * cos),
  };
}

/**
 * Converts a world coordinate into a layer's local image pixel coordinates (0..w, 0..h).
 */
export function worldToImage(
  layer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>,
  pt: Point2D
): Point2D {
  const invScale = 1 / (layer.transform.scale || 1);
  const rx = (pt.x - layer.transform.x) * invScale;
  const ry = (pt.y - layer.transform.y) * invScale;
  const cos = Math.cos(layer.transform.rotation);
  const sin = Math.sin(layer.transform.rotation);
  return {
    x: layer.width / 2 + (rx * cos + ry * sin),
    y: layer.height / 2 + (-rx * sin + ry * cos),
  };
}

/**
 * Checks whether a world point falls inside the rotated bounding box of a layer.
 */
export function isWorldPointInLayer(
  layer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>,
  worldPt: Point2D
): boolean {
  const local = worldToImage(layer, worldPt);
  return local.x >= 0 && local.x <= layer.width && local.y >= 0 && local.y <= layer.height;
}

/**
 * Returns the 4 world-space corners of a layer: TL, TR, BR, BL.
 */
export function getLayerWorldCorners(
  layer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>
): [Point2D, Point2D, Point2D, Point2D] {
  return [
    imageToWorld(layer, { x: 0, y: 0 }),
    imageToWorld(layer, { x: layer.width, y: 0 }),
    imageToWorld(layer, { x: layer.width, y: layer.height }),
    imageToWorld(layer, { x: 0, y: layer.height }),
  ];
}

/**
 * Given a similarity transform `sim` mapping target image pixels -> reference image pixels:
 *   p_ref = sim.scale * R(sim.rotation) * p_target + (sim.tx, sim.ty)
 * Computes the exact world LayerTransform for the target layer so it aligns with `refLayer`.
 */
export function composeImageSimilarityToWorld(
  refLayer: Pick<PhotoLayer, 'width' | 'height' | 'transform'>,
  targetSize: { width: number; height: number },
  sim: Similarity2D
): LayerTransform {
  const cx = targetSize.width / 2;
  const cy = targetSize.height / 2;
  const cos = Math.cos(sim.rotation);
  const sin = Math.sin(sim.rotation);

  // Target center mapped into reference image pixel coordinates
  const centerInRef: Point2D = {
    x: sim.scale * (cx * cos - cy * sin) + sim.tx,
    y: sim.scale * (cx * sin + cy * cos) + sim.ty,
  };

  // Reference image pixel coordinate mapped into world coordinates
  const worldCenter = imageToWorld(refLayer, centerInRef);

  return {
    x: worldCenter.x,
    y: worldCenter.y,
    scale: refLayer.transform.scale * sim.scale,
    rotation: normalizeAngleRad(refLayer.transform.rotation + sim.rotation),
  };
}

/**
 * Solves exact 2D Similarity Transform (scale, rotation, tx, ty) in closed form
 * minimizing sum_i || s * R(theta) * src[i] + t - dst[i] ||^2 (2D Procrustes / Umeyama).
 */
export function solveSimilarityProcrustes(
  src: Point2D[],
  dst: Point2D[]
): { similarity: Similarity2D; rmsError: number } | null {
  const n = Math.min(src.length, dst.length);
  if (n < 2) return null;

  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i].x;
    sy += src[i].y;
    dx += dst[i].x;
    dy += dst[i].y;
  }
  const mxSrc = sx / n;
  const mySrc = sy / n;
  const mxDst = dx / n;
  const myDst = dy / n;

  let denom = 0;
  let a = 0; // sum (u*x' + v*y')
  let b = 0; // sum (u*y' - v*x')
  for (let i = 0; i < n; i++) {
    const u = src[i].x - mxSrc;
    const v = src[i].y - mySrc;
    const xp = dst[i].x - mxDst;
    const yp = dst[i].y - myDst;
    denom += u * u + v * v;
    a += u * xp + v * yp;
    b += u * yp - v * xp;
  }

  if (denom < 1e-6) return null;

  // Linear similarity matrix entries:
  // x' = c * u - s * v + tx
  // y' = s * u + c * v + ty
  const c = a / denom;
  const s = b / denom;
  const scale = Math.hypot(c, s);
  if (!Number.isFinite(scale) || scale < 1e-4) return null;

  const rotation = Math.atan2(s, c);
  const tx = mxDst - (c * mxSrc - s * mySrc);
  const ty = myDst - (s * mxSrc + c * mySrc);

  let errSq = 0;
  for (let i = 0; i < n; i++) {
    const predX = c * src[i].x - s * src[i].y + tx;
    const predY = s * src[i].x + c * src[i].y + ty;
    const ex = predX - dst[i].x;
    const ey = predY - dst[i].y;
    errSq += ex * ex + ey * ey;
  }

  return {
    similarity: { scale, rotation, tx, ty },
    rmsError: Math.sqrt(errSq / n),
  };
}

export function applySimilarity(sim: Similarity2D, pt: Point2D): Point2D {
  const cos = Math.cos(sim.rotation);
  const sin = Math.sin(sim.rotation);
  return {
    x: sim.scale * (pt.x * cos - pt.y * sin) + sim.tx,
    y: sim.scale * (pt.x * sin + pt.y * cos) + sim.ty,
  };
}

export function normalizeAngleRad(rad: number): number {
  let r = rad % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
