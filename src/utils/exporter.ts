import type { PhotoLayer, PozoMarker, PozoStatus, ProjectState } from '../types/project';
import { getLayerWorldCorners, worldToImage } from './geometry';

export const POZO_STATUS_META: Record<
  PozoStatus,
  { label: string; color: string; ring: string }
> = {
  confirmado: { label: 'Confirmado', color: '#f59e0b', ring: '#fef3c7' },
  en_uso: { label: 'En uso / Activo', color: '#06b6d4', ring: '#cffafe' },
  posible: { label: 'Indicio / Posible', color: '#a855f7', ring: '#f3e8ff' },
  seco: { label: 'Seco / Tapado', color: '#94a3b8', ring: '#e2e8f0' },
};

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports all marked pozos as a UTF-8 CSV (Excel & GIS friendly).
 */
export function exportPozosCsv(pozos: PozoMarker[], baseLayer?: PhotoLayer): void {
  const headers = [
    'codigo',
    'nombre',
    'estado',
    'mundo_x',
    'mundo_y',
    'base_px_x',
    'base_px_y',
    'profundidad_m',
    'diametro_m',
    'notas',
    'creado',
  ];

  const rows = pozos.map((p) => {
    const basePt = baseLayer ? worldToImage(baseLayer, { x: p.x, y: p.y }) : null;
    const vals = [
      p.code,
      p.name,
      POZO_STATUS_META[p.status]?.label ?? p.status,
      p.x.toFixed(2),
      p.y.toFixed(2),
      basePt ? basePt.x.toFixed(1) : '',
      basePt ? basePt.y.toFixed(1) : '',
      p.depthMeters ?? '',
      p.diameterMeters ?? '',
      p.notes.replace(/\r?\n/g, ' '),
      new Date(p.createdAt).toISOString(),
    ];
    return vals.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',');
  });

  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'pozos_marcados.csv');
}

/**
 * Exports pozos as GeoJSON FeatureCollection (in planar coordinates or base-pixel coordinates).
 */
export function exportPozosJson(pozos: PozoMarker[], projectName: string): void {
  const payload = {
    type: 'FeatureCollection',
    project: projectName,
    exportedAt: new Date().toISOString(),
    features: pozos.map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: {
        type: 'Point',
        coordinates: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2))],
      },
      properties: {
        code: p.code,
        name: p.name,
        status: p.status,
        depthMeters: p.depthMeters ?? null,
        diameterMeters: p.diameterMeters ?? null,
        notes: p.notes,
        createdAt: new Date(p.createdAt).toISOString(),
      },
    })),
  };

  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    'pozos_marcados.geojson'
  );
}

/**
 * Renders the full superposed composite (all visible layers + pozo pins & labels) to PNG.
 */
export async function exportCompositePng(
  layers: PhotoLayer[],
  bitmaps: Map<string, ImageBitmap>,
  pozos: PozoMarker[]
): Promise<void> {
  const visibleLayers = layers.filter((l) => l.visible && bitmaps.has(l.id));
  if (visibleLayers.length === 0) {
    throw new Error('No hay capas visibles para exportar.');
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const layer of visibleLayers) {
    for (const c of getLayerWorldCorners(layer)) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
  }

  for (const p of pozos) {
    if (p.x - 40 < minX) minX = p.x - 40;
    if (p.y - 40 < minY) minY = p.y - 40;
    if (p.x + 40 > maxX) maxX = p.x + 40;
    if (p.y + 40 > maxY) maxY = p.y + 40;
  }

  const worldW = Math.max(100, maxX - minX);
  const worldH = Math.max(100, maxY - minY);
  const maxOutDim = 2600;
  const scale = Math.min(1.5, maxOutDim / Math.max(worldW, worldH));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.round(worldW * scale);
  outCanvas.height = Math.round(worldH * scale);
  const ctx = outCanvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo crear el lienzo de exportación.');

  ctx.fillStyle = '#0b1117';
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);

  // Draw layers bottom-to-top
  for (const layer of visibleLayers) {
    const bmp = bitmaps.get(layer.id);
    if (!bmp) continue;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = layer.blendMode;
    ctx.translate(layer.transform.x, layer.transform.y);
    ctx.rotate(layer.transform.rotation);
    ctx.scale(layer.transform.scale, layer.transform.scale);
    ctx.drawImage(bmp, -layer.width / 2, -layer.height / 2);
    ctx.restore();
  }

  // Draw pozo markers crisp on top
  const invS = 1 / scale;
  for (const p of pozos) {
    const meta = POZO_STATUS_META[p.status];
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(invS, invS);

    // Outer target halo
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11, 17, 23, 0.72)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = meta.color;
    ctx.stroke();

    // Inner dot
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = meta.ring;
    ctx.fill();

    // Label pill
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    const label = `${p.code} · ${p.name}`;
    const textW = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(11, 17, 23, 0.88)';
    ctx.beginPath();
    ctx.roundRect(20, -13, textW + 14, 26, 6);
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 27, 0);
    ctx.restore();
  }

  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Fallo al codificar PNG'))),
      'image/png'
    );
  });
  triggerDownload(blob, 'superposicion_pozos.png');
}

interface PortableProjectBundle {
  version: 1;
  project: ProjectState;
  blobs: Record<string, { mimeType: string; dataUrl: string }>;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportFullProjectBundle(
  project: ProjectState,
  loadBlobFn: (blobId: string) => Promise<Blob | undefined>
): Promise<void> {
  const blobs: PortableProjectBundle['blobs'] = {};
  for (const layer of project.layers) {
    const blob = await loadBlobFn(layer.blobId);
    if (blob) {
      blobs[layer.blobId] = {
        mimeType: blob.type || 'image/jpeg',
        dataUrl: await blobToDataUrl(blob),
      };
    }
  }
  const bundle: PortableProjectBundle = { version: 1, project, blobs };
  triggerDownload(
    new Blob([JSON.stringify(bundle)], { type: 'application/json' }),
    `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'proyecto'}.pozos.json`
  );
}

export async function parseProjectBundle(file: File): Promise<{
  project: ProjectState;
  blobs: Map<string, Blob>;
}> {
  const text = await file.text();
  const parsed = JSON.parse(text) as PortableProjectBundle;
  if (!parsed || parsed.version !== 1 || !parsed.project) {
    throw new Error('Archivo de proyecto .pozos.json no válido.');
  }
  const blobs = new Map<string, Blob>();
  for (const [blobId, entry] of Object.entries(parsed.blobs || {})) {
    const resp = await fetch(entry.dataUrl);
    blobs.set(blobId, await resp.blob());
  }
  return { project: parsed.project, blobs };
}
