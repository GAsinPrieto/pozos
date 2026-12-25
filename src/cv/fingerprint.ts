import type { ExifMetadata, ImageFingerprint } from '../types/project';

/**
 * Computes a lightweight perceptual fingerprint (64-bit dHash, 16-bin grayscale histogram,
 * and gradient texture score) from RGBA image pixels.
 */
export function computeImageFingerprint(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  exif?: ExifMetadata
): ImageFingerprint {
  // 1. 9x8 downsampled grayscale grid for 64-bit dHash
  const gw = 9;
  const gh = 8;
  const grid = new Float32Array(gw * gh);
  const cellW = width / gw;
  const cellH = height / gh;

  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * cellW));
      let sum = 0;
      let count = 0;
      const stepY = Math.max(1, Math.floor((y1 - y0) / 8));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 8));
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const idx = (y * width + x) * 4;
          sum += 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
          count++;
        }
      }
      grid[gy * gw + gx] = count > 0 ? sum / count : 0;
    }
  }

  let hex = '';
  for (let gy = 0; gy < gh; gy++) {
    let byte = 0;
    for (let gx = 0; gx < 8; gx++) {
      const bit = grid[gy * gw + gx] < grid[gy * gw + gx + 1] ? 1 : 0;
      byte = (byte << 1) | bit;
    }
    hex += byte.toString(16).padStart(2, '0');
  }

  // 2. 16-bin normalized grayscale histogram + edge texture score
  const bins = new Float64Array(16);
  const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 16000)));
  let samples = 0;
  let edgeSum = 0;
  let prevLum = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const bin = Math.min(15, Math.floor(lum / 16));
      bins[bin]++;
      if (x > 0) {
        edgeSum += Math.abs(lum - prevLum);
      }
      prevLum = lum;
      samples++;
    }
  }

  const histogram = Array.from(bins, (v) => (samples > 0 ? Number((v / samples).toFixed(4)) : 0));
  const textureScore = Math.min(1, samples > 0 ? edgeSum / (samples * 28) : 0);

  return {
    dHash: hex,
    histogram,
    textureScore: Number(textureScore.toFixed(3)),
    aspectRatio: Number((width / Math.max(1, height)).toFixed(3)),
    exif,
  };
}

/**
 * Computes fast visual similarity (0..1) between two image fingerprints
 * combining Hamming similarity of dHash and Bhattacharyya histogram similarity.
 */
export function compareFingerprints(a: ImageFingerprint, b: ImageFingerprint): number {
  let diffBits = 0;
  const len = Math.min(a.dHash.length, b.dHash.length);
  for (let i = 0; i < len; i++) {
    const x = parseInt(a.dHash[i], 16) ^ parseInt(b.dHash[i], 16);
    diffBits +=
      ((x >> 0) & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1);
  }
  const hashSim = Math.max(0, 1 - diffBits / 64);

  let bc = 0;
  for (let i = 0; i < Math.min(a.histogram.length, b.histogram.length); i++) {
    bc += Math.sqrt(Math.max(0, a.histogram[i] * b.histogram[i]));
  }
  const histSim = Math.min(1, bc);

  return Number((0.45 * hashSim + 0.55 * histSim).toFixed(3));
}

/**
 * Zero-dependency lightweight JPEG EXIF parser (reads Orientation, DateTime, Camera Model, and GPS).
 */
export function parseExifFromArrayBuffer(buffer: ArrayBuffer): ExifMetadata | undefined {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return undefined;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1
        const length = view.getUint16(offset, false);
        const exifHeader = readAscii(view, offset + 2, 4);
        if (exifHeader === 'Exif') {
          return parseTiff(view, offset + 8);
        }
        offset += length;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const size = view.getUint16(offset, false);
        offset += size;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readAscii(view: DataView, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < view.byteLength; i++) {
    const c = view.getUint8(start + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out.trim();
}

function parseTiff(view: DataView, tiffStart: number): ExifMetadata | undefined {
  if (tiffStart + 8 > view.byteLength) return undefined;
  const little = view.getUint16(tiffStart, false) === 0x4949;
  const firstIfdOffset = view.getUint32(tiffStart + 4, little);
  const ifd0 = tiffStart + firstIfdOffset;
  if (ifd0 + 2 > view.byteLength) return undefined;

  const meta: ExifMetadata = {};
  let make = '';
  let model = '';
  let exifIfdOffset = 0;
  let gpsIfdOffset = 0;

  const entries = view.getUint16(ifd0, little);
  for (let i = 0; i < entries; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    const count = view.getUint32(entry + 4, little);
    const valOffset = view.getUint32(entry + 8, little);

    if (tag === 0x0112) {
      meta.orientation = view.getUint16(entry + 8, little);
    } else if (tag === 0x010f && count < 64) {
      make = readAscii(view, count > 4 ? tiffStart + valOffset : entry + 8, count);
    } else if (tag === 0x0110 && count < 64) {
      model = readAscii(view, count > 4 ? tiffStart + valOffset : entry + 8, count);
    } else if (tag === 0x0132 && count < 32) {
      meta.dateTime = readAscii(view, tiffStart + valOffset, count);
    } else if (tag === 0x8769) {
      exifIfdOffset = tiffStart + valOffset;
    } else if (tag === 0x8825) {
      gpsIfdOffset = tiffStart + valOffset;
    }
  }

  if (make || model) {
    meta.camera = model.toLowerCase().startsWith(make.toLowerCase())
      ? model
      : `${make} ${model}`.trim();
  }

  if (exifIfdOffset && exifIfdOffset + 2 < view.byteLength) {
    const countEntries = view.getUint16(exifIfdOffset, little);
    for (let i = 0; i < countEntries; i++) {
      const entry = exifIfdOffset + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      const tag = view.getUint16(entry, little);
      const count = view.getUint32(entry + 4, little);
      const valOffset = view.getUint32(entry + 8, little);
      if (tag === 0x9003 && count < 32) {
        meta.dateTime = readAscii(view, tiffStart + valOffset, count);
      }
    }
  }

  if (gpsIfdOffset && gpsIfdOffset + 2 < view.byteLength) {
    const gpsEntries = view.getUint16(gpsIfdOffset, little);
    let latRef = 'N';
    let lonRef = 'E';
    let latVals: number[] | undefined;
    let lonVals: number[] | undefined;

    for (let i = 0; i < gpsEntries; i++) {
      const entry = gpsIfdOffset + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      const tag = view.getUint16(entry, little);
      const valOffset = view.getUint32(entry + 8, little);
      if (tag === 0x0001) {
        latRef = String.fromCharCode(view.getUint8(entry + 8));
      } else if (tag === 0x0003) {
        lonRef = String.fromCharCode(view.getUint8(entry + 8));
      } else if (tag === 0x0002) {
        latVals = readGpsRationals(view, tiffStart + valOffset, little);
      } else if (tag === 0x0004) {
        lonVals = readGpsRationals(view, tiffStart + valOffset, little);
      }
    }

    if (latVals && lonVals) {
      let lat = latVals[0] + latVals[1] / 60 + latVals[2] / 3600;
      let lon = lonVals[0] + lonVals[1] / 60 + lonVals[2] / 3600;
      if (latRef === 'S') lat = -lat;
      if (lonRef === 'W') lon = -lon;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        meta.gps = {
          lat: Number(lat.toFixed(6)),
          lon: Number(lon.toFixed(6)),
        };
      }
    }
  }

  return Object.keys(meta).length > 0 ? meta : undefined;
}

function readGpsRationals(view: DataView, offset: number, little: boolean): number[] | undefined {
  if (offset + 24 > view.byteLength) return undefined;
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const num = view.getUint32(offset + i * 8, little);
    const den = view.getUint32(offset + i * 8 + 4, little);
    if (den === 0) return undefined;
    out.push(num / den);
  }
  return out;
}
