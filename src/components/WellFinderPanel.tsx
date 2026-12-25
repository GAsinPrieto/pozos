import React, { useState } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Flame,
  Navigation,
  Radar,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConfidenceZone,
  ConfidenceZoneKind,
  NegativeSample,
  WellCandidate,
  WellSearchConfig,
} from '../types/project';

interface WellFinderPanelProps {
  layerCount: number;
  pozoCount: number;
  confidenceZones: ConfidenceZone[];
  candidates: WellCandidate[];
  selectedCandidateId: string | null;
  negativeSamples: NegativeSample[];
  config: WellSearchConfig;
  showHeatmap: boolean;
  heatmapOpacity: number;
  isDrawingZone: boolean;
  drawZoneKind: ConfidenceZoneKind;
  isBusy: boolean;
  onStartDrawZone: (kind: ConfidenceZoneKind) => void;
  onUpdateZone: (id: string, patch: Partial<ConfidenceZone>) => void;
  onDeleteZone: (id: string) => void;
  onFocusPoint: (x: number, y: number) => void;
  onConfigChange: (next: WellSearchConfig) => void;
  onToggleHeatmap: () => void;
  onHeatmapOpacityChange: (val: number) => void;
  onRunSearch: () => void;
  onSelectCandidate: (cand: WellCandidate) => void;
  onPromoteCandidate: (cand: WellCandidate) => void;
  onDismissCandidate: (cand: WellCandidate) => void;
  onHighlightLayer: (layerId: string, x: number, y: number) => void;
  onClearNegatives: () => void;
}

export const WellFinderPanel: React.FC<WellFinderPanelProps> = ({
  layerCount,
  pozoCount,
  confidenceZones,
  candidates,
  selectedCandidateId,
  negativeSamples,
  config,
  showHeatmap,
  heatmapOpacity,
  isDrawingZone,
  drawZoneKind,
  isBusy,
  onStartDrawZone,
  onUpdateZone,
  onDeleteZone,
  onFocusPoint,
  onConfigChange,
  onToggleHeatmap,
  onHeatmapOpacityChange,
  onRunSearch,
  onSelectCandidate,
  onPromoteCandidate,
  onDismissCandidate,
  onHighlightLayer,
  onClearNegatives,
}) => {
  const [paramsOpen, setParamsOpen] = useState(false);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Main Search CTA + Heatmap toggle */}
      <div className="space-y-2.5 border-b border-slate-800 p-3">
        <button
          onClick={onRunSearch}
          disabled={layerCount === 0 || isBusy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-cyan-500 px-3 py-2.5 text-xs font-bold text-slate-950 shadow-md transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Radar className="h-4 w-4" />
          {candidates.length > 0 ? 'Recalcular pozos probables' : 'Buscar pozo faltante'}
        </button>

        <p className="text-[11px] leading-snug text-slate-400">
          Analiza todas las capas superpuestas combinando{' '}
          {pozoCount > 0
            ? `apariencia de tus ${pozoCount} pozos marcados, estructuras circulares, alineaciones y anomalías`
            : 'estructuras circulares (brocales), anomalías de humedad y cambios entre capas'}
          .
        </p>

        {/* Heatmap controls */}
        {candidates.length > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5">
            <button
              onClick={onToggleHeatmap}
              className={`flex items-center gap-1.5 text-[11px] font-medium ${
                showHeatmap ? 'text-fuchsia-300' : 'text-slate-400'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              Mapa de calor
            </button>
            {showHeatmap && (
              <input
                type="range"
                min={0.15}
                max={0.85}
                step={0.05}
                value={heatmapOpacity}
                onChange={(e) => onHeatmapOpacityChange(parseFloat(e.target.value))}
                className="h-1.5 w-24 accent-fuchsia-400"
                title="Opacidad del mapa de calor"
              />
            )}
          </div>
        )}
      </div>

      {/* Scrollable Body: Zones + Params + Ranked Candidates */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {/* Confidence & Exclusion Zones */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/45 p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              <Target className="h-3.5 w-3.5 text-emerald-400" />
              Zonas de confianza ({confidenceZones.length})
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onStartDrawZone('priority')}
              disabled={layerCount === 0}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                isDrawingZone && drawZoneKind === 'priority'
                  ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
              }`}
            >
              <Target className="h-3.5 w-3.5" />
              + Confianza
            </button>
            <button
              onClick={() => onStartDrawZone('exclusion')}
              disabled={layerCount === 0}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                isDrawingZone && drawZoneKind === 'exclusion'
                  ? 'border-rose-400 bg-rose-500 text-slate-950'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              }`}
            >
              <Ban className="h-3.5 w-3.5" />
              + Excluir
            </button>
          </div>

          <p className="mt-1.5 text-[10px] text-slate-500">
            Prioriza estas áreas sin impedir que el motor proponga hallazgos claros fuera de ellas.
          </p>

          {confidenceZones.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {confidenceZones.map((z) => (
                <div
                  key={z.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      onClick={() => onFocusPoint(z.x, z.y)}
                      className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-200 hover:text-white"
                    >
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          z.kind === 'priority' ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                      />
                      <span className="truncate">{z.name}</span>
                    </button>
                    <div className="flex items-center gap-1">
                      {z.kind === 'priority' && (
                        <select
                          value={z.weight >= 1.35 ? 'high' : 'med'}
                          onChange={(e) =>
                            onUpdateZone(z.id, {
                              weight: e.target.value === 'high' ? 1.55 : 1.0,
                            })
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-emerald-300"
                        >
                          <option value="high">Alta</option>
                          <option value="med">Media</option>
                        </select>
                      )}
                      <button
                        onClick={() => onDeleteZone(z.id)}
                        className="rounded p-0.5 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                        title="Eliminar zona"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
                    <span>Radio</span>
                    <input
                      type="range"
                      min={30}
                      max={600}
                      step={5}
                      value={Math.round(z.radius)}
                      onChange={(e) =>
                        onUpdateZone(z.id, { radius: parseFloat(e.target.value) })
                      }
                      className="h-1 flex-1 accent-emerald-400"
                    />
                    <span className="w-10 text-right font-mono">{Math.round(z.radius)}px</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Collapsible Detection Parameters */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/45">
          <button
            onClick={() => setParamsOpen((v) => !v)}
            className="flex w-full items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-slate-300 hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              <Sliders className="h-3.5 w-3.5 text-cyan-400" />
              Parámetros y pesos del análisis
            </span>
            {paramsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          {paramsOpen && (
            <div className="space-y-2.5 border-t border-slate-800 px-2.5 py-2.5 text-[11px]">
              <ParamSlider
                label="Similitud con pozos marcados"
                value={config.exemplarWeight}
                onChange={(v) => onConfigChange({ ...config, exemplarWeight: v })}
              />
              <ParamSlider
                label="Estructura circular / brocal"
                value={config.circularityWeight}
                onChange={(v) => onConfigChange({ ...config, circularityWeight: v })}
              />
              <ParamSlider
                label="Alineación y espaciado entre pozos"
                value={config.geometryWeight}
                onChange={(v) => onConfigChange({ ...config, geometryWeight: v })}
              />
              <ParamSlider
                label="Anomalía humedad / cambio entre capas"
                value={config.anomalyWeight}
                onChange={(v) => onConfigChange({ ...config, anomalyWeight: v })}
              />
              <div>
                <div className="mb-1 flex justify-between text-slate-400">
                  <span>Radio estimado de un pozo</span>
                  <span className="font-mono text-slate-200">{config.expectedRadius} px</span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={42}
                  step={1}
                  value={config.expectedRadius}
                  onChange={(e) =>
                    onConfigChange({ ...config, expectedRadius: parseInt(e.target.value, 10) })
                  }
                  className="h-1.5 w-full accent-cyan-400"
                />
              </div>
            </div>
          )}
        </section>

        {/* Active Learning Negative Feedback Banner */}
        {negativeSamples.length > 0 && (
          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[10px] text-slate-400">
            <span>
              Aprendizaje activo: <strong className="text-slate-200">{negativeSamples.length}</strong>{' '}
              {negativeSamples.length === 1 ? 'descarte' : 'descartes'} evitados
            </span>
            <button
              onClick={onClearNegatives}
              className="text-cyan-400 hover:underline"
              title="Reiniciar descartes"
            >
              Limpiar
            </button>
          </div>
        )}

        {/* Ranked Candidate List */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />
              Posibles posiciones ({candidates.length})
            </span>
          </div>

          {candidates.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              Pulsa <strong className="text-slate-300">«Buscar pozo faltante»</strong> para generar
              un mapa de probabilidad y proponer candidatos explicados.
            </div>
          ) : (
            candidates.map((cand) => {
              const isSelected = cand.id === selectedCandidateId;
              const pct = Math.round(cand.probability * 100);
              return (
                <div
                  key={cand.id}
                  onClick={() => onSelectCandidate(cand)}
                  className={`cursor-pointer rounded-xl border p-2.5 transition ${
                    isSelected
                      ? 'border-fuchsia-400/70 bg-slate-800/85 shadow-sm'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 min-w-6 items-center justify-center rounded-md bg-fuchsia-500/20 px-1.5 text-[11px] font-bold text-fuchsia-300 ring-1 ring-fuchsia-500/40">
                        ?{cand.rank}
                      </span>
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <span>Probabilidad {pct}%</span>
                          {cand.inConfidenceZone ? (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                              {cand.zoneName || 'En zona'}
                            </span>
                          ) : confidenceZones.some((z) => z.kind === 'priority') ? (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                              Fuera de zona
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onFocusPoint(cand.x, cand.y);
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-fuchsia-300"
                      title="Centrar en candidato"
                    >
                      <Navigation className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Signal mini bars */}
                  <div className="mt-2 grid grid-cols-4 gap-1 text-[9px] text-slate-400">
                    <MiniBar label="Circular" value={cand.scores.circularity} color="bg-cyan-400" />
                    <MiniBar label="Similitud" value={cand.scores.exemplar} color="bg-fuchsia-400" />
                    <MiniBar label="Geometría" value={cand.scores.geometry} color="bg-amber-400" />
                    <MiniBar label="Anomalía" value={cand.scores.anomaly} color="bg-emerald-400" />
                  </div>

                  {/* Explainable reasons */}
                  <ul className="mt-2 space-y-0.5 text-[10.5px] leading-snug text-slate-300">
                    {cand.reasons.slice(0, 3).map((r, i) => (
                      <li key={i} className="flex items-start gap-1">
                        <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-fuchsia-400" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>

                  {/* Actions */}
                  <div
                    className="mt-2.5 flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => onPromoteCandidate(cand)}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-500/20 px-2 py-1 text-[10.5px] font-semibold text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Marcar pozo
                    </button>
                    <button
                      onClick={() => onHighlightLayer(cand.bestLayerId, cand.x, cand.y)}
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] text-slate-200 hover:border-cyan-500/50"
                      title={`Resaltar capa «${cand.bestLayerName}»`}
                    >
                      <Eye className="h-3 w-3 text-cyan-400" />
                      Capa
                    </button>
                    <button
                      onClick={() => onDismissCandidate(cand)}
                      className="rounded-lg border border-slate-700 bg-slate-800 p-1 text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                      title="Descartar (enseña al motor a evitar falsos positivos similares)"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
};

const ParamSlider: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, value, onChange }) => (
  <div>
    <div className="mb-0.5 flex justify-between text-slate-400">
      <span>{label}</span>
      <span className="font-mono text-slate-200">{Math.round(value * 100)}%</span>
    </div>
    <input
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full accent-fuchsia-400"
    />
  </div>
);

const MiniBar: React.FC<{ label: string; value: number; color: string }> = ({
  label,
  value,
  color,
}) => (
  <div>
    <div className="mb-0.5 truncate">{label}</div>
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
      <div
        className={`h-full rounded-full ${color}`}
        style={{ width: `${Math.round(Math.max(4, value * 100))}%` }}
      />
    </div>
  </div>
);
