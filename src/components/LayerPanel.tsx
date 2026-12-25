import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Layers,
  Lock,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { BlendMode, LayerTransform, PhotoLayer, PhotoPairMatchSummary } from '../types/project';
import { degToRad, radToDeg } from '../utils/geometry';

interface LayerPanelProps {
  layers: PhotoLayer[];
  thumbnails: Map<string, string>;
  selectedLayerId: string | null;
  pairSummaries: Map<string, PhotoPairMatchSummary>;
  isBusy: boolean;
  onSelectLayer: (id: string) => void;
  onUploadClick: () => void;
  onLoadDemo: () => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onSetBase: (id: string) => void;
  onMoveOrder: (id: string, dir: 'up' | 'down') => void;
  onDeleteLayer: (id: string) => void;
  onUpdateOpacity: (id: string, opacity: number) => void;
  onUpdateBlendMode: (id: string, blendMode: BlendMode) => void;
  onUpdateTransform: (id: string, transform: LayerTransform) => void;
  onResetTransform: (id: string) => void;
  onAutoAlignLayer: (targetLayerId: string) => void;
  onAnalyzeAll: () => void;
}

const BLEND_OPTIONS: { value: BlendMode; label: string }[] = [
  { value: 'source-over', label: 'Normal' },
  { value: 'difference', label: 'Diferencia (encaje)' },
  { value: 'multiply', label: 'Multiplicar' },
  { value: 'screen', label: 'Trama (aclarar)' },
  { value: 'overlay', label: 'Superponer' },
];

export const LayerPanel: React.FC<LayerPanelProps> = ({
  layers,
  thumbnails,
  selectedLayerId,
  pairSummaries,
  isBusy,
  onSelectLayer,
  onUploadClick,
  onLoadDemo,
  onToggleVisible,
  onToggleLocked,
  onSetBase,
  onMoveOrder,
  onDeleteLayer,
  onUpdateOpacity,
  onUpdateBlendMode,
  onUpdateTransform,
  onResetTransform,
  onAutoAlignLayer,
  onAnalyzeAll,
}) => {
  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;
  const displayLayers = [...layers].reverse(); // Topmost layer first in list

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-800 bg-[#0e1520] md:w-80">
      {/* Header + Upload CTA */}
      <div className="border-b border-slate-800 p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Layers className="h-3.5 w-3.5 text-cyan-400" />
            Fotos / Capas ({layers.length})
          </h2>
          {layers.length >= 2 && (
            <button
              onClick={onAnalyzeAll}
              disabled={isBusy}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-300 transition hover:bg-slate-700 disabled:opacity-40"
              title="Identificar similitudes entre todas las fotos y proponer superposiciones"
            >
              <ScanSearch className="h-3 w-3" />
              Identificar
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <button
            onClick={onUploadClick}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
          >
            <Upload className="h-3.5 w-3.5" />
            Subir fotos
          </button>
          {layers.length === 0 && (
            <button
              onClick={onLoadDemo}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-2 text-xs font-medium text-amber-300 hover:border-amber-500/40"
              title="Cargar dos fotos aéreas de prueba"
            >
              Demo
            </button>
          )}
        </div>
      </div>

      {/* Layer List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {displayLayers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
            Sube fotos aéreas, planos o imágenes del terreno para empezar a superponerlas.
          </div>
        ) : (
          displayLayers.map((layer) => {
            const isSelected = layer.id === selectedLayerId;
            const thumb = thumbnails.get(layer.id);
            const summary = pairSummaries.get(layer.id);
            const actualIndex = layers.findIndex((l) => l.id === layer.id);

            return (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                className={`cursor-pointer rounded-xl border p-2.5 transition ${
                  isSelected
                    ? 'border-cyan-500/60 bg-slate-800/75 shadow-sm'
                    : 'border-slate-800/90 bg-slate-900/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
                    {thumb && (
                      <img src={thumb} alt={layer.name} className="h-full w-full object-cover" />
                    )}
                    {layer.isBase && (
                      <span
                        title="Foto base de referencia"
                        className="absolute top-0.5 left-0.5 rounded bg-amber-500 px-1 py-0.5 text-[9px] font-bold text-slate-950"
                      >
                        BASE
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {layer.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400">
                      <span>
                        {layer.width}×{layer.height}
                      </span>
                      {layer.fingerprint?.exif?.gps && (
                        <span className="text-emerald-400">GPS</span>
                      )}
                      {layer.alignedWith && (
                        <span className="text-emerald-400">
                          Alineada ({Math.round(layer.alignedWith.confidence * 100)}%)
                        </span>
                      )}
                      {!layer.isBase && summary && !layer.alignedWith && (
                        <span
                          className={
                            summary.recommended ? 'text-cyan-300' : 'text-slate-500'
                          }
                        >
                          {summary.recommended
                            ? `Coincidencia ${Math.round(summary.confidence * 100)}% (${summary.inliers} pts)`
                            : `Similitud ${Math.round(summary.visualSimilarity * 100)}%`}
                        </span>
                      )}
                    </div>

                    {/* Row quick buttons */}
                    <div
                      className="mt-2 flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => onToggleVisible(layer.id)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-700/70 hover:text-white"
                        title={layer.visible ? 'Ocultar capa' : 'Mostrar capa'}
                      >
                        {layer.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        onClick={() => onToggleLocked(layer.id)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-700/70 hover:text-white"
                        title={layer.locked ? 'Desbloquear posición' : 'Bloquear posición'}
                      >
                        {layer.locked ? (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        onClick={() => onSetBase(layer.id)}
                        className={`rounded p-1 hover:bg-slate-700/70 ${
                          layer.isBase ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
                        }`}
                        title="Usar como foto base de referencia"
                      >
                        <Star className="h-3.5 w-3.5" fill={layer.isBase ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        onClick={() => onMoveOrder(layer.id, 'up')}
                        disabled={actualIndex === layers.length - 1}
                        className="rounded p-1 text-slate-400 hover:bg-slate-700/70 hover:text-white disabled:opacity-25"
                        title="Subir capa"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onMoveOrder(layer.id, 'down')}
                        disabled={actualIndex === 0}
                        className="rounded p-1 text-slate-400 hover:bg-slate-700/70 hover:text-white disabled:opacity-25"
                        title="Bajar capa"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>

                      {!layer.isBase && layers.length >= 2 && (
                        <button
                          onClick={() => onAutoAlignLayer(layer.id)}
                          disabled={isBusy}
                          className="ml-auto flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 hover:bg-emerald-500/25 disabled:opacity-40"
                          title="Buscar zonas similares con la foto base y proponer rotación/escala"
                        >
                          <Sparkles className="h-3 w-3" />
                          Auto
                        </button>
                      )}

                      <button
                        onClick={() => onDeleteLayer(layer.id)}
                        className={`${
                          layer.isBase || layers.length < 2 ? 'ml-auto' : ''
                        } rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300`}
                        title="Eliminar foto"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Layer Transform & Blending Controls */}
      {selectedLayer && (
        <div className="space-y-3 border-t border-slate-800 bg-slate-950/60 p-3">
          <div className="flex items-center justify-between">
            <span className="truncate text-xs font-semibold text-cyan-300">
              Ajustes: {selectedLayer.name}
            </span>
            <button
              onClick={() => onResetTransform(selectedLayer.id)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Restablecer rotación, escala y posición"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          {/* Opacity */}
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-slate-400">
              <span>Opacidad</span>
              <span className="font-mono text-slate-200">
                {Math.round(selectedLayer.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={selectedLayer.opacity}
              onChange={(e) => onUpdateOpacity(selectedLayer.id, parseFloat(e.target.value))}
              className="h-1.5 w-full accent-cyan-400"
            />
          </div>

          {/* Blend mode */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">Fusión</span>
            <select
              value={selectedLayer.blendMode}
              onChange={(e) => onUpdateBlendMode(selectedLayer.id, e.target.value as BlendMode)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              {BLEND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Rotation slider */}
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-slate-400">
              <span>Rotación</span>
              <span className="font-mono text-slate-200">
                {radToDeg(selectedLayer.transform.rotation).toFixed(1)}°
              </span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={0.5}
              disabled={selectedLayer.locked}
              value={radToDeg(selectedLayer.transform.rotation)}
              onChange={(e) =>
                onUpdateTransform(selectedLayer.id, {
                  ...selectedLayer.transform,
                  rotation: degToRad(parseFloat(e.target.value)),
                })
              }
              className="h-1.5 w-full accent-cyan-400 disabled:opacity-40"
            />
          </div>

          {/* Scale slider */}
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-slate-400">
              <span>Escala</span>
              <span className="font-mono text-slate-200">
                {Math.round(selectedLayer.transform.scale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={3.5}
              step={0.01}
              disabled={selectedLayer.locked}
              value={selectedLayer.transform.scale}
              onChange={(e) =>
                onUpdateTransform(selectedLayer.id, {
                  ...selectedLayer.transform,
                  scale: parseFloat(e.target.value),
                })
              }
              className="h-1.5 w-full accent-cyan-400 disabled:opacity-40"
            />
          </div>

          {selectedLayer.fingerprint && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[10px] text-slate-400">
              <div>Huella dHash: <span className="font-mono text-slate-300">{selectedLayer.fingerprint.dHash}</span></div>
              {selectedLayer.fingerprint.exif?.dateTime && (
                <div>Fecha EXIF: {selectedLayer.fingerprint.exif.dateTime}</div>
              )}
              {selectedLayer.fingerprint.exif?.camera && (
                <div>Cámara: {selectedLayer.fingerprint.exif.camera}</div>
              )}
              {selectedLayer.fingerprint.exif?.gps && (
                <div>
                  GPS: {selectedLayer.fingerprint.exif.gps.lat}, {selectedLayer.fingerprint.exif.gps.lon}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
