import React, { useState } from 'react';
import {
  Crosshair,
  Download,
  FileSpreadsheet,
  FolderDown,
  FolderUp,
  Hand,
  Image as ImageIcon,
  Layers,
  MapPin,
  Maximize2,
  Move,
  Pin,
  Radar,
  Sparkles,
  SplitSquareHorizontal,
  Target,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ToolMode } from '../types/project';

interface ToolbarProps {
  toolMode: ToolMode;
  onToolModeChange: (mode: ToolMode) => void;
  zoomPercent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  showPozos: boolean;
  onToggleShowPozos: () => void;
  canAutoAlign: boolean;
  isBusy: boolean;
  onAutoAlignAll: () => void;
  onOpenWellFinder: () => void;
  candidateCount: number;
  onExportPng: () => void;
  onExportCsv: () => void;
  onExportGeoJson: () => void;
  onExportProject: () => void;
  onImportProject: (file: File) => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  isOnline: boolean;
  layerCount: number;
  pozoCount: number;
  mobilePanel: 'canvas' | 'layers' | 'pozos';
  onMobilePanelChange: (panel: 'canvas' | 'layers' | 'pozos') => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  toolMode,
  onToolModeChange,
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onFitView,
  curtainEnabled,
  onToggleCurtain,
  showPozos,
  onToggleShowPozos,
  canAutoAlign,
  isBusy,
  onAutoAlignAll,
  onOpenWellFinder,
  candidateCount,
  onExportPng,
  onExportCsv,
  onExportGeoJson,
  onExportProject,
  onImportProject,
  canInstallPwa,
  onInstallPwa,
  isOnline,
  layerCount,
  pozoCount,
  mobilePanel,
  onMobilePanelChange,
}) => {
  const [exportOpen, setExportOpen] = useState(false);

  const tools: { id: ToolMode; label: string; short: string; icon: React.ReactNode; hint: string }[] = [
    {
      id: 'pan',
      label: 'Mover vista',
      short: 'Vista',
      icon: <Hand className="h-4 w-4" />,
      hint: 'Desplazar el lienzo (V)',
    },
    {
      id: 'transform',
      label: 'Ajustar foto',
      short: 'Foto',
      icon: <Move className="h-4 w-4" />,
      hint: 'Mover, rotar y escalar la capa seleccionada (T)',
    },
    {
      id: 'pozo',
      label: 'Marcar pozo',
      short: 'Pozo',
      icon: <Crosshair className="h-4 w-4" />,
      hint: 'Hacer clic en el mapa para marcar un pozo (P)',
    },
    {
      id: 'control-points',
      label: 'Puntos guía',
      short: 'Puntos',
      icon: <Pin className="h-4 w-4" />,
      hint: 'Alinear manualmente con 2+ puntos coincidentes (C)',
    },
    {
      id: 'confidence-zone',
      label: 'Zona confianza',
      short: 'Zona',
      icon: <Target className="h-4 w-4" />,
      hint: 'Dibujar una zona prioritaria de búsqueda de pozos (Z)',
    },
  ];

  return (
    <header className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0f1722] px-3 py-2">
      {/* Brand */}
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-sky-600 text-slate-950 shadow-sm">
          <Crosshair className="h-4.5 w-4.5 stroke-[2.4]" />
        </div>
        <div className="leading-tight">
          <div className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-white">
            <span>Pozos</span>
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
              PWA
            </span>
          </div>
          <div className="hidden text-[11px] text-slate-400 md:block">
            Superposición inteligente y mapeo
          </div>
        </div>
      </div>

      {/* Primary Tool Switcher */}
      <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1">
        {tools.map((t) => {
          const active = toolMode === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onToolModeChange(t.id)}
              title={t.hint}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                active
                  ? t.id === 'pozo'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : t.id === 'confidence-zone'
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              {t.icon}
              <span className="hidden lg:inline">{t.label}</span>
              <span className="inline lg:hidden">{t.short}</span>
            </button>
          );
        })}
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-1.5">
        {/* Auto-align action */}
        <button
          onClick={onAutoAlignAll}
          disabled={!canAutoAlign || isBusy}
          title="Analizar zonas similares y proponer superposición automática"
          className="flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/40 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Superponer</span>
        </button>

        {/* Missing Well Finder CTA */}
        <button
          onClick={onOpenWellFinder}
          disabled={layerCount === 0 || isBusy}
          title="Buscar pozo faltante con mapa de probabilidad y zonas de confianza"
          className="flex items-center gap-1.5 rounded-xl bg-fuchsia-500/15 px-3 py-1.5 text-xs font-semibold text-fuchsia-300 ring-1 ring-fuchsia-500/40 transition hover:bg-fuchsia-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Radar className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Buscar pozo</span>
          {candidateCount > 0 && (
            <span className="rounded-full bg-fuchsia-500 px-1.5 text-[10px] font-bold text-slate-950">
              {candidateCount}
            </span>
          )}
        </button>

        {/* Split Curtain Compare */}
        <button
          onClick={onToggleCurtain}
          disabled={layerCount < 2}
          title="Comparar con cortina deslizable"
          className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition disabled:opacity-35 ${
            curtainEnabled
              ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
              : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
          }`}
        >
          <SplitSquareHorizontal className="h-4 w-4" />
        </button>

        {/* Toggle Pozos visibility */}
        <button
          onClick={onToggleShowPozos}
          title={showPozos ? 'Ocultar pozos' : 'Mostrar pozos'}
          className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
            showPozos
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-slate-800 bg-slate-900 text-slate-400'
          }`}
        >
          <MapPin className="h-4 w-4" />
          <span className="hidden xl:inline">{pozoCount}</span>
        </button>

        {/* Zoom group */}
        <div className="hidden items-center rounded-lg border border-slate-800 bg-slate-900 sm:flex">
          <button
            onClick={onZoomOut}
            className="p-1.5 text-slate-300 hover:text-white"
            title="Alejar"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onFitView}
            className="min-w-[46px] px-1 text-center text-[11px] font-medium text-slate-300 hover:text-white"
            title="Encajar todo en pantalla"
          >
            {zoomPercent}%
          </button>
          <button
            onClick={onZoomIn}
            className="p-1.5 text-slate-300 hover:text-white"
            title="Acercar"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onFitView}
            className="border-l border-slate-800 p-1.5 text-slate-300 hover:text-white"
            title="Encajar vista"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Export / Import dropdown */}
        <div className="relative">
          <button
            onClick={() => setExportOpen((o) => !o)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Exportar</span>
          </button>

          {exportOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
              <div className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl">
                <button
                  onClick={() => {
                    setExportOpen(false);
                    onExportPng();
                  }}
                  disabled={layerCount === 0}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  <ImageIcon className="h-4 w-4 text-cyan-400" />
                  Imagen compuesta (.PNG)
                </button>
                <button
                  onClick={() => {
                    setExportOpen(false);
                    onExportCsv();
                  }}
                  disabled={pozoCount === 0}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  <FileSpreadsheet className="h-4 w-4 text-amber-400" />
                  Lista de pozos (.CSV)
                </button>
                <button
                  onClick={() => {
                    setExportOpen(false);
                    onExportGeoJson();
                  }}
                  disabled={pozoCount === 0}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  <MapPin className="h-4 w-4 text-emerald-400" />
                  Pozos (.GeoJSON)
                </button>
                <div className="my-1 border-t border-slate-800" />
                <button
                  onClick={() => {
                    setExportOpen(false);
                    onExportProject();
                  }}
                  disabled={layerCount === 0 && pozoCount === 0}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  <FolderDown className="h-4 w-4 text-sky-400" />
                  Guardar proyecto (.pozos.json)
                </button>
                <label className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800">
                  <FolderUp className="h-4 w-4 text-purple-400" />
                  Abrir proyecto (.pozos.json)
                  <input
                    type="file"
                    accept=".json,.pozos.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setExportOpen(false);
                        onImportProject(f);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </>
          )}
        </div>

        {/* Install PWA button */}
        {canInstallPwa && (
          <button
            onClick={onInstallPwa}
            className="rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            Instalar app
          </button>
        )}

        {!isOnline && (
          <span
            title="Trabajando sin conexión (Offline PWA)"
            className="flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-amber-300"
          >
            <WifiOff className="h-3.5 w-3.5" />
          </span>
        )}

        {/* Mobile panel switchers */}
        <div className="flex items-center gap-1 md:hidden">
          <button
            onClick={() => onMobilePanelChange(mobilePanel === 'layers' ? 'canvas' : 'layers')}
            className={`rounded-lg border p-1.5 ${
              mobilePanel === 'layers'
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-800 text-slate-300'
            }`}
            title="Capas"
          >
            <Layers className="h-4 w-4" />
          </button>
          <button
            onClick={() => onMobilePanelChange(mobilePanel === 'pozos' ? 'canvas' : 'pozos')}
            className={`rounded-lg border p-1.5 ${
              mobilePanel === 'pozos'
                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                : 'border-slate-800 text-slate-300'
            }`}
            title="Pozos"
          >
            <MapPin className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
