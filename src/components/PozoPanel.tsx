import React, { useMemo, useState } from 'react';
import { Crosshair, MapPin, Navigation, Plus, Search, Trash2 } from 'lucide-react';
import type { PhotoLayer, PozoMarker, PozoStatus } from '../types/project';
import { POZO_STATUS_META } from '../utils/exporter';
import { worldToImage } from '../utils/geometry';

interface PozoPanelProps {
  pozos: PozoMarker[];
  selectedPozoId: string | null;
  baseLayer?: PhotoLayer;
  isPozoMode: boolean;
  onEnablePozoMode: () => void;
  onSelectPozo: (id: string) => void;
  onFocusPozo: (pozo: PozoMarker) => void;
  onUpdatePozo: (id: string, patch: Partial<PozoMarker>) => void;
  onDeletePozo: (id: string) => void;
}

const STATUS_KEYS: PozoStatus[] = ['confirmado', 'en_uso', 'posible', 'seco'];

export const PozoPanel: React.FC<PozoPanelProps> = ({
  pozos,
  selectedPozoId,
  baseLayer,
  isPozoMode,
  onEnablePozoMode,
  onSelectPozo,
  onFocusPozo,
  onUpdatePozo,
  onDeletePozo,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PozoStatus | 'all'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pozos.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q)
      );
    });
  }, [pozos, query, statusFilter]);

  const selectedPozo = pozos.find((p) => p.id === selectedPozoId) ?? null;
  const baseCoords =
    selectedPozo && baseLayer
      ? worldToImage(baseLayer, { x: selectedPozo.x, y: selectedPozo.y })
      : null;

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800 bg-[#0e1520] md:w-80">
      {/* Header */}
      <div className="border-b border-slate-800 p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <MapPin className="h-3.5 w-3.5 text-amber-400" />
            Pozos Marcados ({pozos.length})
          </h2>
          <button
            onClick={onEnablePozoMode}
            className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              isPozoMode
                ? 'bg-amber-500 text-slate-950'
                : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40 hover:bg-amber-500/25'
            }`}
          >
            <Plus className="h-3 w-3" />
            {isPozoMode ? 'Marcando...' : 'Marcar pozo'}
          </button>
        </div>

        {/* Search & status filter */}
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar pozo..."
              className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-amber-500/60 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as PozoStatus | 'all')}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300 focus:border-amber-500/60 focus:outline-none"
          >
            <option value="all">Todos</option>
            {STATUS_KEYS.map((s) => (
              <option key={s} value={s}>
                {POZO_STATUS_META[s].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Pozo List */}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
            <Crosshair className="mx-auto mb-2 h-5 w-5 text-slate-600" />
            {pozos.length === 0
              ? 'Activa «Marcar pozo» y haz clic sobre las fotos superpuestas para señalar pozos.'
              : 'No hay pozos que coincidan con el filtro.'}
          </div>
        ) : (
          filtered.map((pozo) => {
            const meta = POZO_STATUS_META[pozo.status];
            const isSel = pozo.id === selectedPozoId;
            return (
              <div
                key={pozo.id}
                onClick={() => {
                  onSelectPozo(pozo.id);
                  onFocusPozo(pozo);
                }}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                  isSel
                    ? 'border-amber-500/60 bg-slate-800/80'
                    : 'border-slate-800/80 bg-slate-900/50 hover:border-slate-700'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full ring-2 ring-slate-950"
                    style={{ backgroundColor: meta.color }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {pozo.code} · {pozo.name}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {meta.label}
                      {pozo.depthMeters ? ` · ${pozo.depthMeters} m` : ''}
                      {pozo.notes ? ` · ${pozo.notes}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusPozo(pozo);
                  }}
                  title="Centrar vista en este pozo"
                  className="rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-amber-300"
                >
                  <Navigation className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Pozo Inspector */}
      {selectedPozo && (
        <div className="space-y-2.5 border-t border-slate-800 bg-slate-950/65 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300">
              Ficha de {selectedPozo.code}
            </span>
            <button
              onClick={() => onDeletePozo(selectedPozo.id)}
              className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-rose-400 hover:bg-rose-500/15"
            >
              <Trash2 className="h-3 w-3" />
              Eliminar
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-0.5 block text-[10px] text-slate-400">Código</label>
              <input
                type="text"
                value={selectedPozo.code}
                onChange={(e) => onUpdatePozo(selectedPozo.id, { code: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-0.5 block text-[10px] text-slate-400">Nombre</label>
              <input
                type="text"
                value={selectedPozo.name}
                onChange={(e) => onUpdatePozo(selectedPozo.id, { name: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10px] text-slate-400">Estado / Tipo</label>
            <div className="grid grid-cols-2 gap-1.5">
              {STATUS_KEYS.map((st) => {
                const meta = POZO_STATUS_META[st];
                const active = selectedPozo.status === st;
                return (
                  <button
                    key={st}
                    onClick={() => onUpdatePozo(selectedPozo.id, { status: st })}
                    className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition ${
                      active
                        ? 'border-amber-400/70 bg-slate-800 text-white'
                        : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span className="truncate">{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 block text-[10px] text-slate-400">Profundidad (m)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                placeholder="ej. 18"
                value={selectedPozo.depthMeters ?? ''}
                onChange={(e) =>
                  onUpdatePozo(selectedPozo.id, {
                    depthMeters: e.target.value === '' ? undefined : parseFloat(e.target.value),
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] text-slate-400">Diámetro (m)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                placeholder="ej. 1.5"
                value={selectedPozo.diameterMeters ?? ''}
                onChange={(e) =>
                  onUpdatePozo(selectedPozo.id, {
                    diameterMeters: e.target.value === '' ? undefined : parseFloat(e.target.value),
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-0.5 block text-[10px] text-slate-400">Notas / Observaciones</label>
            <textarea
              rows={2}
              value={selectedPozo.notes}
              onChange={(e) => onUpdatePozo(selectedPozo.id, { notes: e.target.value })}
              placeholder="Ej. Brocal de piedra visible en foto de 1980..."
              className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 font-mono text-[10px] text-slate-400">
            <div>
              Mundo: X {selectedPozo.x.toFixed(1)}, Y {selectedPozo.y.toFixed(1)}
            </div>
            {baseCoords && (
              <div>
                Foto base: px ({baseCoords.x.toFixed(0)}, {baseCoords.y.toFixed(0)})
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
