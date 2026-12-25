import React from 'react';
import { AlertCircle, Download, Loader2, RefreshCw } from 'lucide-react';

export interface PosUpdateActionButtonProps {
  available: boolean;
  targetVersion?: string | null;
  installing?: boolean;
  progress?: number | null;
  error?: string | null;
  onTriggerUpdate?: () => void;
  compact?: boolean;
  className?: string;
}

export function computeUpdateProgressPercent(
  progress?: { downloaded: number; total: number | null; phase?: string } | null
): number | null {
  if (!progress) return null;
  if (progress.phase === 'INSTALLING') return 100;
  if (typeof progress.total === 'number' && progress.total > 0) {
    return Math.min(100, Math.max(0, Math.round((progress.downloaded / progress.total) * 100)));
  }
  return null;
}

export function PosUpdateActionButton({
  available,
  targetVersion = null,
  installing = false,
  progress = null,
  error = null,
  onTriggerUpdate,
  compact = false,
  className = '',
}: PosUpdateActionButtonProps) {
  if (!available && !installing && !error) {
    return null;
  }

  const cleanVersion = typeof targetVersion === 'string' && targetVersion.trim() ? targetVersion.trim() : null;
  const clampedPct =
    typeof progress === 'number' && Number.isFinite(progress)
      ? Math.min(100, Math.max(0, Math.round(progress)))
      : null;

  let label = cleanVersion ? `Actualizar v${cleanVersion}` : 'Actualizar';
  if (installing) {
    label = clampedPct !== null && clampedPct < 100 ? `Descargando ${clampedPct}%...` : 'Instalando...';
  } else if (error && !available) {
    label = 'Reintentar actualización';
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (installing || !onTriggerUpdate) return;
    onTriggerUpdate();
  };

  const showButton = (available || installing || Boolean(error)) && Boolean(onTriggerUpdate || installing);

  return (
    <div
      data-eliana-no-wake="true"
      onPointerDown={handlePointerDown}
      className={`inline-flex flex-col items-end gap-1 max-w-full ${className}`.trim()}
    >
      {showButton && (
        <button
          type="button"
          data-eliana-no-wake="true"
          disabled={installing || !onTriggerUpdate}
          onPointerDown={handlePointerDown}
          onClick={handleClick}
          title={
            error
              ? `${error} — Clic para reintentar`
              : cleanVersion
                ? `Descargar e instalar actualización v${cleanVersion}`
                : 'Descargar e instalar actualización'
          }
          className={`inline-flex items-center gap-1.5 rounded-none border border-[#1D4ED8] bg-[#1D4ED8] hover:bg-[#1E40AF] active:bg-[#1E3A8A] disabled:opacity-75 text-white font-mono font-bold uppercase tracking-[0.04em] cursor-pointer disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 shadow-sm ${
            compact ? 'h-7 px-2 text-[10px]' : 'h-8 px-2.5 text-[11px]'
          }`}
        >
          {installing ? (
            <Loader2 className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin shrink-0`} />
          ) : error ? (
            <RefreshCw className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
          ) : (
            <Download className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
          )}
          <span>{label}</span>
        </button>
      )}

      {error && !installing && (
        <div
          role="alert"
          data-eliana-no-wake="true"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-none border border-red-300 bg-red-50 text-red-800 dark:border-red-500/50 dark:bg-red-950/90 dark:text-red-200 font-mono text-[9.5px] font-semibold max-w-[260px]"
          title={error}
        >
          <AlertCircle className="w-3 h-3 shrink-0 text-red-600 dark:text-red-300" />
          <span className="truncate">{error}</span>
          {onTriggerUpdate && (
            <button
              type="button"
              data-eliana-no-wake="true"
              onPointerDown={handlePointerDown}
              onClick={handleClick}
              className="underline font-bold shrink-0 cursor-pointer hover:text-red-950 dark:hover:text-white ml-0.5"
            >
              Reintentar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default PosUpdateActionButton;
