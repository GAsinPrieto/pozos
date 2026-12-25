import type { MatchVisualization } from '../types/project';
import type { Similarity2D } from '../utils/geometry';

export interface GrayscaleImage {
  width: number;
  height: number;
  /** Scale factor from original image pixels to this downsampled image: downX = origX * scaleToWork */
  scaleToWork: number;
  origWidth: number;
  origHeight: number;
  /** Grayscale intensities in 0..255 */
  data: Float32Array;
}

export interface Keypoint {
  /** Coordinate in working (downsampled) image pixels */
  x: number;
  y: number;
  /** Coordinate in original full-resolution image pixels */
  origX: number;
  origY: number;
  /** Pyramid scale (1.0, 0.707, 0.5, ...) */
  scale: number;
  /** Dominant orientation in radians (-PI..PI) */
  angle: number;
  /** Corner strength response */
  response: number;
  /** 128-dim L2-normalized SIFT-like gradient descriptor */
  descriptor: Float32Array;
}

export interface FeatureBundle {
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
  scaleToWork: number;
  keypoints: Keypoint[];
  /** Gradient magnitude map of the base working image for overlap NCC verification */
  gradMag: Float32Array;
}

export interface RawMatch {
  refIdx: number;
  targetIdx: number;
  distance: number;
  ratio: number;
}

export interface RansacResult {
  similarity: Similarity2D;
  inlierIndices: number[];
  rmsErrorPx: number;
  overlapNcc: number;
  confidence: number;
  matches: MatchVisualization[];
}
