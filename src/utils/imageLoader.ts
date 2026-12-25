import { parseExifFromArrayBuffer } from '../cv/fingerprint';
import type { ExifMetadata } from '../types/project';

export interface DecodedPhoto {
  bitmap: ImageBitmap;
  thumbnailUrl: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  rgbaWidth: number;
  rgbaHeight: number;
  exif?: ExifMetadata;
}

/**
 * Decodes an image Blob/File into an ImageBitmap (auto-oriented by browser EXIF handling),
 * extracts lightweight EXIF metadata, generates a compact thumbnail, and extracts downsampled
 * RGBA pixels (max 960px) for fast computer-vision processing.
 */
export async function decodePhotoBlob(blob: Blob): Promise<DecodedPhoto> {
  const buffer = await blob.arrayBuffer();
  const exif = parseExifFromArrayBuffer(buffer);

  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'from-image',
  });

  const width = bitmap.width;
  const height = bitmap.height;

  // Extract RGBA at reasonable working resolution (<= 960px) for CV worker
  const maxCvDim = 960;
  const cvScale = Math.max(width, height) > maxCvDim ? maxCvDim / Math.max(width, height) : 1;
  const rgbaWidth = Math.max(16, Math.round(width * cvScale));
  const rgbaHeight = Math.max(16, Math.round(height * cvScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = rgbaWidth;
  workCanvas.height = rgbaHeight;
  const wctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!wctx) throw new Error('Canvas 2D no disponible');
  wctx.drawImage(bitmap, 0, 0, rgbaWidth, rgbaHeight);
  const imgData = wctx.getImageData(0, 0, rgbaWidth, rgbaHeight);

  // Small thumbnail data URL for the layer sidebar
  const thumbMax = 140;
  const tScale = Math.min(1, thumbMax / Math.max(width, height));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(16, Math.round(width * tScale));
  thumbCanvas.height = Math.max(16, Math.round(height * tScale));
  const tctx = thumbCanvas.getContext('2d');
  tctx?.drawImage(bitmap, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbnailUrl = thumbCanvas.toDataURL('image/jpeg', 0.78);

  return {
    bitmap,
    thumbnailUrl,
    width,
    height,
    rgba: imgData.data,
    rgbaWidth,
    rgbaHeight,
    exif,
  };
}
