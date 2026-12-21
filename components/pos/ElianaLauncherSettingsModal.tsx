'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  FolderOpen,
  Monitor,
  RefreshCw,
  Server,
  Settings,
  Sliders,
  X,
} from 'lucide-react';
import { type ElianaPosConfig } from '@/lib/posConfig';
import {
  DESKTOP_SERVER_URL_KEY,
  POS_CLOUD_FORCE_SYNC_EVENT,
  getApiBaseUrl,
  probePosCloudHealthAndResetCircuit,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import { getDefaultPrintablesDir, openLocalFolder } from '@/lib/posHardwareBridge';
import ElianaModalScope from '@/components/ui/ElianaModalScope';

interface ElianaLauncherSettingsModalProps {
  config: ElianaPosConfig;
  installedVersion: string;
  checkingUpdates: boolean;
  onCheckUpdatesNow: () => Promise<void>;
  onSaveConfig: (next: ElianaPosConfig) => void;
  onOpenHardwareSettings: () => void;
  onClose: () => void;
}

export default function ElianaLauncherSettingsModal({
  config,
  installedVersion,
  checkingUpdates,
  onCheckUpdatesNow,
  onSaveConfig,
  onOpenHardwareSettings,
  onClose,
}: ElianaLauncherSettingsModalProps) {
  const [draft, setDraft] = useState<ElianaPosConfig>({
    ...config,
    autoCheckUpdates: config.autoCheckUpdates !== false,
    notifyOnUpdate: config.notifyOnUpdate !== false,
    startupScreen: config.startupScreen || 'HUB',
    themeDesktop: config.themeDesktop || 'LIGHT',
    carpetaImpresionesPdf: config.carpetaImpresionesPdf || '',
  });
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [defaultPdfDir, setDefaultPdfDir] = useState('Escritorio\\Impresiones_POS');
  const [serverTestMsg, setServerTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingServer, setTestingServer] = useState(false);

  const isDark = draft.themeDesktop === 'DARK';

  useEffect(() => {
    void getDefaultPrintablesDir().then((dir) => setDefaultPdfDir(dir));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleTestServer = async () => {
    setTestingServer(true);
    setServerTestMsg(null);
    try {
      const result = await probePosCloudHealthAndResetCircuit(serverUrl);
      if (result.ok) {
        setServerTestMsg({
          ok: true,
          text: `Conectado correctamente (${result.latencyMs} ms)${result.baseUrl ? ` — ${result.baseUrl}` : ''}`,
        });
      } else {
        setServerTestMsg({
          ok: false,
          text: result.error || `Respuesta HTTP ${result.status ?? 'desconocida'}`,
        });
      }
    } catch (e: unknown) {
      setServerTestMsg({
        ok: false,
        text: e instanceof Error ? e.message : 'No se pudo conectar al servidor',
      });
    } finally {
      setTestingServer(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    if (cleanUrl) {
      localStorage.setItem(DESKTOP_SERVER_URL_KEY, cleanUrl);
    }
    resetPosCloudCircuit();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(POS_CLOUD_FORCE_SYNC_EVENT, { detail: { forceNow: true } })
      );
    }
    onSaveConfig({
      ...draft,
      urlServidorNube: cleanUrl,
    });
    onClose();
  };

  const cardCls = isDark
    ? 'bg-zinc-900/80 border-zinc-800 text-zinc-100'
    : 'bg-zinc-50 border-zinc-200 text-zinc-900';
  const inputCls = isDark
    ? 'bg-zinc-950 border-zinc-700 text-zinc-100 placeholder:text-zinc-500'
    : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400';

  return (
    <ElianaModalScope
      open
      priority={40}
      onClose={onClose}
      className="fixed inset-0 z-[10005] bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className={`rounded-2xl border max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
          isDark ? 'bg-zinc-950 border-zinc-800 text-zinc-100' : 'bg-white border-zinc-300 text-zinc-950'
        }`}
      >
        <div
          className={`px-5 py-3.5 border-b flex items-center justify-between ${
            isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-600/15 text-blue-500">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black tracking-tight">Ajustes de ELIANA POS</h3>
              <p className={`text-[11px] font-mono ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                ELIANA HUB v{installedVersion}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg cursor-pointer ${
              isDark ? 'hover:bg-zinc-800 text-zinc-400' : 'hover:bg-zinc-200 text-zinc-500'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Columna Izquierda */}
          <div className="space-y-4">
            <div className={`p-4 rounded-xl border space-y-3 ${cardCls}`}>
              <div className="text-[11px] font-black uppercase tracking-wider text-blue-500">
                Actualizaciones
              </div>

              <div>
                <label className="block font-semibold mb-1.5">Buscar actualizaciones</label>
                <select
                  value={draft.autoCheckUpdates ? 'AUTO' : 'MANUAL'}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, autoCheckUpdates: e.target.value === 'AUTO' }))
                  }
                  className={`w-full px-3 py-2 rounded-lg border font-medium ${inputCls}`}
                >
                  <option value="AUTO">Automáticamente al iniciar y cada 30 min</option>
                  <option value="MANUAL">Solo manualmente</option>
                </select>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(draft.notifyOnUpdate)}
                  onChange={(e) => setDraft((p) => ({ ...p, notifyOnUpdate: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-blue-600"
                />
                <span className="leading-snug">
                  Avisarme en pantalla cuando haya mejoras disponibles en los módulos
                </span>
              </label>

              <div
                className={`pt-2.5 border-t flex items-center justify-between gap-2 ${
                  isDark ? 'border-zinc-800' : 'border-zinc-200'
                }`}
              >
                <div>
                  <div className="text-[10px] uppercase font-bold opacity-60">Versión instalada</div>
                  <div className="font-mono font-bold">v{installedVersion}</div>
                </div>
                <button
                  type="button"
                  disabled={checkingUpdates}
                  onClick={() => void onCheckUpdatesNow()}
                  className={`px-3 py-1.5 rounded-lg border font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                      : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
                  Buscar ahora
                </button>
              </div>
            </div>

            <div className={`p-4 rounded-xl border space-y-3 ${cardCls}`}>
              <div className="text-[11px] font-black uppercase tracking-wider text-blue-500">
                Apariencia y Arranque
              </div>

              <div>
                <label className="block font-semibold mb-1.5">Al iniciar sesión</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'HUB', label: 'Hub de Módulos' },
                      { id: 'POS_VENTAS', label: 'Directo a Caja F1' },
                    ] as const
                  ).map((opt) => {
                    const active = draft.startupScreen === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, startupScreen: opt.id }))}
                        className={`py-2 px-2.5 rounded-lg border font-bold cursor-pointer transition ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600'
                            : isDark
                              ? 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                              : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1.5">Apariencia del Hub</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'LIGHT', label: 'Claro' },
                      { id: 'DARK', label: 'Oscuro' },
                    ] as const
                  ).map((opt) => {
                    const active = draft.themeDesktop === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, themeDesktop: opt.id }))}
                        className={`py-2 px-2.5 rounded-lg border font-bold cursor-pointer transition ${
                          active
                            ? isDark
                              ? 'bg-white text-zinc-950 border-white'
                              : 'bg-zinc-900 text-white border-zinc-900'
                            : isDark
                              ? 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                              : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Columna Derecha */}
          <div className="space-y-4">
            <div className={`p-4 rounded-xl border space-y-3 ${cardCls}`}>
              <div className="text-[11px] font-black uppercase tracking-wider text-blue-500">
                Carpeta Local de Impresiones PDF
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Ruta base (organizada por Fecha y Categoría)
                </label>
                <input
                  type="text"
                  value={draft.carpetaImpresionesPdf || ''}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, carpetaImpresionesPdf: e.target.value }))
                  }
                  placeholder={defaultPdfDir}
                  className={`w-full px-3 py-2 rounded-lg border font-mono text-[11px] ${inputCls}`}
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() =>
                    void openLocalFolder(draft.carpetaImpresionesPdf?.trim() || defaultPdfDir)
                  }
                  className={`px-3 py-1.5 rounded-lg border font-bold flex items-center gap-1.5 cursor-pointer ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                      : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
                  }`}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Abrir carpeta
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, carpetaImpresionesPdf: '' }))}
                  className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-950 hover:bg-zinc-800 text-zinc-300'
                      : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700'
                  }`}
                >
                  Usar predeterminada
                </button>
              </div>
            </div>

            <div className={`p-4 rounded-xl border space-y-3 ${cardCls}`}>
              <div className="text-[11px] font-black uppercase tracking-wider text-blue-500 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5" />
                Servidor Nube y Periféricos
              </div>

              <div>
                <label className="block font-semibold mb-1">URL del Servidor Nube</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    className={`flex-1 px-3 py-2 rounded-lg border font-mono text-[11px] ${inputCls}`}
                  />
                  <button
                    type="button"
                    disabled={testingServer}
                    onClick={() => void handleTestServer()}
                    className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {testingServer ? '...' : 'Probar'}
                  </button>
                </div>
                {serverTestMsg && (
                  <p
                    className={`mt-1.5 text-[11px] font-semibold ${
                      serverTestMsg.ok ? 'text-emerald-500' : 'text-red-500'
                    }`}
                  >
                    {serverTestMsg.text}
                  </p>
                )}
              </div>

              <div
                className={`pt-2.5 border-t flex items-center justify-between gap-2 ${
                  isDark ? 'border-zinc-800' : 'border-zinc-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Monitor className="w-4 h-4 opacity-60" />
                  <span className="font-semibold">Impresora, Báscula y Caja</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHardwareSettings();
                  }}
                  className={`px-3 py-1.5 rounded-lg border font-bold flex items-center gap-1.5 cursor-pointer ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                      : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  Configurar Terminal
                </button>
              </div>
            </div>
          </div>
        </div>

        <div
          className={`px-5 py-3 border-t flex items-center justify-end gap-2 ${
            isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
              isDark
                ? 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100'
            }`}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className={`px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              isDark
                ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                : 'bg-zinc-900 text-white hover:bg-zinc-800'
            }`}
          >
            <Check className="w-4 h-4" />
            Guardar Ajustes
          </button>
        </div>
      </form>
    </ElianaModalScope>
  );
}
