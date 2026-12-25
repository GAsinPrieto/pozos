export type BlendMode = 'source-over' | 'difference' | 'multiply' | 'screen' | 'overlay';

export interface LayerTransform {
  /** World X of the layer center */
  x: number;
  /** World Y of the layer center */
  y: number;
  /** Uniform scale factor (1 = 1 world unit per source pixel) */
  scale: number;
  /** Clockwise rotation in radians */
  rotation: number;
}

export interface ExifMetadata {
  dateTime?: string;
  camera?: string;
  gps?: {
    lat: number;
    lon: number;
  };
  orientation?: number;
}

export interface ImageFingerprint {
  /** 64-bit difference hash as 16-char hex string */
  dHash: string;
  /** 16-bin normalized grayscale histogram */
  histogram: number[];
  /** Edge/texture richness score 0..1 */
  textureScore: number;
  /** Aspect ratio width/height */
  aspectRatio: number;
  exif?: ExifMetadata;
}

export interface PhotoLayer {
  id: string;
  name: string;
  blobId: string;
  width: number;
  height: number;
  visible: boolean;
  locked: boolean;
  isBase: boolean;
  opacity: number;
  blendMode: BlendMode;
  transform: LayerTransform;
  fingerprint?: ImageFingerprint;
  similarityToBase?: number;
  alignedWith?: {
    referenceLayerId: string;
    confidence: number;
    inliers: number;
    method: 'auto' | 'control-points' | 'manual';
  };
  createdAt: number;
}

export type PozoStatus = 'confirmado' | 'posible' | 'en_uso' | 'seco';

export interface PozoMarker {
  id: string;
  code: string;
  name: string;
  /** World coordinate X */
  x: number;
  /** World coordinate Y */
  y: number;
  status: PozoStatus;
  depthMeters?: number;
  diameterMeters?: number;
  notes: string;
  sourceLayerId?: string;
  createdAt: number;
  updatedAt: number;
}

export type ToolMode = 'pan' | 'transform' | 'pozo' | 'control-points' | 'confidence-zone';

export type ConfidenceZoneKind = 'priority' | 'exclusion';

export interface ConfidenceZone {
  id: string;
  name: string;
  kind: ConfidenceZoneKind;
  /** World X center */
  x: number;
  /** World Y center */
  y: number;
  /** World radius */
  radius: number;
  /** Relative priority strength (e.g. 1.0 medium, 1.5 high) */
  weight: number;
}

export interface WellSearchConfig {
  /** Weight for visual similarity to already-marked pozos (0..1) */
  exemplarWeight: number;
  /** Weight for circular / brocal ring structure detection (0..1) */
  circularityWeight: number;
  /** Weight for geometric alignment & spacing relative to known pozos (0..1) */
  geometryWeight: number;
  /** Weight for multi-layer temporal / vegetation moisture anomaly (0..1) */
  anomalyWeight: number;
  /** Expected well radius in base-world units (px) */
  expectedRadius: number;
  /** Maximum number of candidates to propose */
  maxCandidates: number;
}

export interface WellCandidateScores {
  exemplar: number;
  circularity: number;
  geometry: number;
  anomaly: number;
  zonePrior: number;
}

export interface WellCandidate {
  id: string;
  rank: number;
  x: number;
  y: number;
  /** Combined probability score 0..1 */
  probability: number;
  inConfidenceZone: boolean;
  zoneName?: string;
  bestLayerId: string;
  bestLayerName: string;
  scores: WellCandidateScores;
  reasons: string[];
}

export interface WellHeatmapData {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  values: Float32Array;
}

export interface NegativeSample {
  id: string;
  x: number;
  y: number;
}

export interface ControlPointPair {
  id: string;
  /** Point in reference/base image local pixel coordinates */
  refPoint: { x: number; y: number };
  /** Point in target image local pixel coordinates */
  targetPoint?: { x: number; y: number };
}

export interface MatchVisualization {
  refX: number;
  refY: number;
  targetX: number;
  targetY: number;
  inlier: boolean;
}

export interface AlignmentHypothesis {
  /** Transform for target layer in world coordinates */
  proposedTransform: LayerTransform;
  /** Relative transform from target pixels to reference pixels */
  relativeScale: number;
  relativeRotationDeg: number;
  inliers: number;
  totalMatches: number;
  inlierRatio: number;
  /** Gradient Normalized Cross-Correlation in overlap region (-1..1) */
  overlapNcc: number;
  /** Combined confidence 0..1 */
  confidence: number;
  /** Residual RMS error in pixels (reference space) */
  rmsErrorPx: number;
  /** Sampled match pairs in image pixel coords for overlay visualization */
  matches: MatchVisualization[];
}

export interface ActiveProposal {
  targetLayerId: string;
  referenceLayerId: string;
  originalTransform: LayerTransform;
  hypotheses: AlignmentHypothesis[];
  activeIndex: number;
}

export interface PhotoPairMatchSummary {
  layerAId: string;
  layerBId: string;
  visualSimilarity: number;
  featureMatches: number;
  inliers: number;
  confidence: number;
  recommended: boolean;
  hypothesis?: AlignmentHypothesis;
}

export interface ProjectState {
  id: string;
  name: string;
  layers: PhotoLayer[];
  pozos: PozoMarker[];
  confidenceZones?: ConfidenceZone[];
  updatedAt: number;
}
