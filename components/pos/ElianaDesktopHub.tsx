'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bike,
  Boxes,
  CheckCircle2,
  Download,
  LayoutGrid,
  Lock,
  LogOut,
  Minimize2,
  Package,
  Power,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';
import type { CachedSessionUser } from '@/lib/posApiClient';
import type { ElianaPosConfig } from '@/lib/posConfig';
import type { DesktopUpdateProgress } from '@/lib/posHardwareBridge';
import type { HubUpdateState, PosModuleKey } from '@/lib/posUpdater';

interface ElianaDesktopHubProps {
  user: CachedSessionUser;
  posConfig: ElianaPosConfig;
  hubState: HubUpdateState;
  binaryUpdateAvailable: boolean;
  checkingUpdates: boolean;
  installingUpdate: boolean;
  updateProgress: DesktopUpdateProgress | null;
  updateError: string | null;
  isOnline: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallAndRestart: () => Promise<void>;
  onOpenModule: (moduleKey: PosModuleKey) => void;
  onOpenSettings: () => void;
  onMinimize: () => void;
  onLogout: () => void;
  onCloseApp: () => void;
}

const MODULE_ICONS: Record<PosModuleKey, React.ComponentType<{ className?: string }>> = {
  VENTAS: ShoppingCart,
  MESAS: Utensils,
  DOMICILIOS: Bike,
  PRODUCTOS: Package,
  INVENTARIO: Boxes,
  VENTAS_DIA: Receipt,
  CORTE: Lock,
  MONITOREO: Activity,
};

const MODULE_ACCENTS: Record<PosModuleKey, string> = {
  VENTAS: 'text-blue-600 bg-blue-500/10 border-blue-500/25',
  MESAS: 'text-sky-600 bg-sky-500/10 border-sky-500/25',
  DOMICILIOS: 'text-emerald-600 bg-emerald-500/10 border-emerald-500/25',
  PRODUCTOS: 'text-amber-600 bg-amber-500/10 border-amber-500/25',
  INVENTARIO: 'text-indigo-600 bg-indigo-500/10 border-indigo-500/25',
  VENTAS_DIA: 'text-violet-600 bg-violet-500/10 border-violet-500/25',
  CORTE: 'text-rose-600 bg-rose-500/10 border-rose-500/25',
  MONITOREO: 'text-cyan-600 bg-cyan-500/10 border-cyan-500/25',
};

export default function ElianaDesktopHub({
  user,
  posConfig,
  hubState,
  binaryUpdateAvailable,
  checkingUpdates,
  installingUpdate,
  updateProgress,
  updateError,
  isOnline,
  onCheckUpdates,
  onInstallAndRestart,
  onOpenModule,
  onOpenSettings,
  onMinimize,
  onLogout,
  onCloseApp,
}: ElianaDesktopHubProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'UPDATES'>('ALL');
  const [showChangelogModal, setShowChangelogModal] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const isDark = posConfig.themeDesktop === 'DARK';
  const canAdmin = user.role === 'ADMIN' || user.role === 'GESTOR';
  const showUpdateBanner =
    (hubState.hasAppUpdate || binaryUpdateAvailable) && posConfig.notifyOnUpdate !== false;

  const permittedModules = useMemo(
    () => hubState.modules.filter((m) => !m.adminOnly || canAdmin),
    [canAdmin, hubState.modules]
  );

  const visibleModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return permittedModules.filter((m) => {
      if (filterMode === 'UPDATES' && !m.hasModuleUpdate) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.shortcut.toLowerCase().includes(q)
      );
    });
  }, [filterMode, permittedModules, search]);

  const updatedVisibleCount = useMemo(
    () => permittedModules.filter((m) => m.hasModuleUpdate).length,
    [permittedModules]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showChangelogModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setShowChangelogModal(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (e.key === 'F1') {
        e.preventDefault();
        onOpenModule('VENTAS');
        return;
      }
      if (e.key === 'F2' && e.shiftKey) {
        e.preventDefault();
        onOpenModule('DOMICILIOS');
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        onOpenModule('MESAS');
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        onOpenModule('PRODUCTOS');
        return;
      }
      if (e.key === 'F4' && e.shiftKey) {
        e.preventDefault();
        onOpenModule('CORTE');
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        onOpenModule('INVENTARIO');
        return;
      }
      if (e.key === 'F5') {
        e.preventDefault();
        onOpenModule('VENTAS_DIA');
        return;
      }

      if (!isInput && /^[1-8]$/.test(e.key)) {
        const mod = visibleModules[Number(e.key) - 1];
        if (mod) {
          e.preventDefault();
          onOpenModule(mod.key);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenModule, showChangelogModal, visibleModules]);

  const progressPercent = useMemo(() => {
    if (!updateProgress) return 0;
    if (updateProgress.phase === 'INSTALLING') return 100;
    if (!updateProgress.total || updateProgress.total <= 0) return 35;
    return Math.min(99, Math.round((updateProgress.downloaded / updateProgress.total) * 100));
  }, [updateProgress]);

  return (
    <div
      className={`min-h-screen flex flex-col select-none transition-colors ${
        isDark ? 'bg-zinc-950 text-zinc-100' : 'bg-zinc-100 text-zinc-950'
      }`}
    >
      {/* Cabecera Superior */}
      <header
        className={`px-5 py-3 border-b flex items-center justify-between gap-3 shrink-0 ${
          isDark ? 'bg-zinc-950 border-zinc-800' : 'bg-white border-zinc-200'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-2">
            <span className="text-lg font-black tracking-tight">ELIANA</span>
            <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold">
              POS HUB
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md border font-mono text-[11px] font-bold ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 text-zinc-300'
                : 'bg-zinc-50 border-zinc-200 text-zinc-700'
            }`}
          >
            v{hubState.localAppVersion}
          </span>
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              isOnline
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`}
            />
            {isOnline ? 'En línea' : 'Modo Offline LAN'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex flex-col text-right mr-2 leading-tight">
            <span className="text-xs font-extrabold">{user.name}</span>
            <span className="text-[10px] font-mono opacity-60">{user.role}</span>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Ajustes del aplicativo"
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 hover:bg-zinc-800 text-zinc-200'
                : 'bg-zinc-50 border-zinc-300 hover:bg-zinc-100 text-zinc-800'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ajustes</span>
          </button>

          <button
            type="button"
            onClick={onMinimize}
            title="Minimizar ventana"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 hover:bg-zinc-800 text-zinc-300'
                : 'bg-white border-zinc-300 hover:bg-zinc-100 text-zinc-700'
            }`}
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Minimizar</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            title="Cerrar sesión"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 hover:bg-zinc-800 text-zinc-300'
                : 'bg-white border-zinc-300 hover:bg-zinc-100 text-zinc-700'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Salir</span>
          </button>

          <button
            type="button"
            onClick={onCloseApp}
            title="Cerrar aplicación"
            className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Cerrar App</span>
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-5 py-5 max-w-[1440px] w-full mx-auto space-y-4">
        {/* Banner Global de Actualización */}
        {showUpdateBanner && (
          <div
            className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              isDark
                ? 'bg-blue-950/40 border-blue-500/40 text-zinc-100'
                : 'bg-blue-50 border-blue-300 text-zinc-950'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider shrink-0">
                ACTUALIZAR
              </span>
              <div className="text-xs font-semibold truncate">
                <b>ELIANA POS v{hubState.targetVersion}</b> está disponible
                {hubState.updatedModulesCount > 0
                  ? ` (${hubState.updatedModulesCount} módulo${
                      hubState.updatedModulesCount > 1 ? 's' : ''
                    } con mejoras)`
                  : ''}
                .
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowChangelogModal(true)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  isDark
                    ? 'border-blue-400/30 bg-zinc-900 hover:bg-zinc-800 text-blue-300'
                    : 'border-blue-300 bg-white hover:bg-blue-100 text-blue-800'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Novedades
              </button>

              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => void onInstallAndRestart()}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-70 text-white text-xs font-black uppercase tracking-wide flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {installingUpdate
                  ? updateProgress?.phase === 'INSTALLING'
                    ? 'Instalando y reiniciando...'
                    : `Descargando ${progressPercent}%...`
                  : 'Actualizar y Reiniciar'}
              </button>
            </div>
          </div>
        )}

        {updateError && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300">
            {updateError}
          </div>
        )}

        {/* Barra de Herramientas de la Grilla */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checkingUpdates}
              onClick={() => void onCheckUpdates()}
              title="Buscar actualizaciones ahora"
              className={`p-2 rounded-lg border cursor-pointer disabled:opacity-50 ${
                isDark
                  ? 'bg-zinc-900 border-zinc-800 hover:bg-zinc-800 text-zinc-200'
                  : 'bg-white border-zinc-300 hover:bg-zinc-50 text-zinc-700'
              }`}
            >
              <RefreshCw className={`w-4 h-4 ${checkingUpdates ? 'animate-spin' : ''}`} />
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                  filterMode === 'ALL'
                    ? isDark
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-zinc-900 text-white border-zinc-900'
                    : isDark
                      ? 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      : 'bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50'
                }`}
              >
                Todos ({permittedModules.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('UPDATES')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                  filterMode === 'UPDATES'
                    ? 'bg-amber-500 text-zinc-950 border-amber-500'
                    : isDark
                      ? 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      : 'bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50'
                }`}
              >
                Con actualización ({updatedVisibleCount})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-1 max-w-sm">
            <div className="relative flex-1">
              <Search className="w-4 h-4 opacity-50 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar módulo o atajo (F1-F5)..."
                className={`w-full pl-9 pr-3 py-2 rounded-lg border text-xs font-medium outline-none ${
                  isDark
                    ? 'bg-zinc-900 border-zinc-800 text-zinc-100 focus:border-blue-500'
                    : 'bg-white border-zinc-300 text-zinc-900 focus:border-blue-600'
                }`}
              />
            </div>
            <LayoutGrid className="w-4 h-4 opacity-40 hidden sm:block" />
          </div>
        </div>

        {/* Grilla de Contenedores de Módulos */}
        {visibleModules.length === 0 ? (
          <div
            className={`rounded-xl border p-10 text-center text-xs ${
              isDark ? 'bg-zinc-900/50 border-zinc-800 text-zinc-400' : 'bg-white border-zinc-200 text-zinc-500'
            }`}
          >
            No hay módulos que coincidan con tu filtro.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {visibleModules.map((mod, idx) => {
              const Icon = MODULE_ICONS[mod.key];
              const accent = MODULE_ACCENTS[mod.key];
              return (
                <div
                  key={mod.key}
                  data-testid={`hub-module-${mod.key}`}
                  className={`min-h-[224px] flex flex-col justify-between p-4 rounded-xl border transition-all ${
                    mod.hasModuleUpdate
                      ? isDark
                        ? 'bg-zinc-900/95 border-amber-500/40 hover:border-amber-400/70'
                        : 'bg-white border-amber-400/70 hover:border-amber-500 shadow-xs'
                      : isDark
                        ? 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700'
                        : 'bg-white border-zinc-200 hover:border-zinc-400 shadow-2xs'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Fila Superior: Versión + Atajo */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-mono text-[11px] tabular-nums">
                        {mod.hasModuleUpdate ? (
                          <span>
                            <span className="opacity-60">{mod.localVersion}</span>
                            <span className="mx-1 opacity-50">→</span>
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">
                              {mod.remoteVersion}
                            </span>
                          </span>
                        ) : (
                          <span className="opacity-60">v{mod.localVersion}</span>
                        )}
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${
                          isDark
                            ? 'bg-zinc-950 border-zinc-800 text-zinc-400'
                            : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                        }`}
                      >
                        {idx + 1} · {mod.shortcut}
                      </span>
                    </div>

                    {/* Identidad del Módulo */}
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${accent}`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-extrabold tracking-tight leading-snug truncate">
                          {mod.title}
                        </h4>
                        <div className="text-[10px] font-bold uppercase tracking-wider opacity-55 mt-0.5">
                          {mod.category}
                        </div>
                      </div>
                    </div>

                    {/* Cuerpo Informativo */}
                    {mod.hasModuleUpdate ? (
                      <div className="space-y-1.5">
                        <span className="inline-block px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase tracking-wider">
                          ACTUALIZACIÓN DISPONIBLE
                        </span>
                        <p className="text-xs opacity-80 line-clamp-2 leading-relaxed">
                          {mod.changelog}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs opacity-70 line-clamp-2 leading-relaxed">
                        {mod.description}
                      </p>
                    )}
                  </div>

                  {/* Pie: Fecha + Acciones */}
                  <div className="space-y-2.5 pt-3">
                    <div className="text-[10px] font-mono opacity-50">
                      Última mejora: {mod.updatedAt}
                    </div>
                    <div
                      className={`pt-2.5 border-t ${
                        isDark ? 'border-zinc-800' : 'border-zinc-100'
                      }`}
                    >
                      {mod.hasModuleUpdate ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenModule(mod.key)}
                            className={`py-2 px-2 rounded-lg border text-[11px] font-bold uppercase tracking-wide cursor-pointer ${
                              isDark
                                ? 'bg-zinc-950 border-zinc-700 hover:bg-zinc-800 text-zinc-200'
                                : 'bg-zinc-50 border-zinc-300 hover:bg-zinc-100 text-zinc-800'
                            }`}
                          >
                            ABRIR {mod.localVersion}
                          </button>
                          <button
                            type="button"
                            disabled={installingUpdate}
                            onClick={() => void onInstallAndRestart()}
                            className={`py-2 px-2 rounded-lg text-[11px] font-black uppercase tracking-wide cursor-pointer disabled:opacity-60 ${
                              isDark
                                ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                                : 'bg-zinc-900 text-white hover:bg-zinc-800'
                            }`}
                          >
                            ACTUALIZAR
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenModule(mod.key)}
                          className={`w-full py-2 px-3 rounded-lg text-[11px] font-black uppercase tracking-wide cursor-pointer ${
                            isDark
                              ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                              : 'bg-zinc-900 hover:bg-zinc-800 text-white'
                          }`}
                        >
                          ABRIR
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Pie Técnico */}
      <footer
        className={`px-5 py-2 border-t text-[10px] font-mono flex items-center justify-between ${
          isDark
            ? 'bg-zinc-950 border-zinc-900 text-zinc-500'
            : 'bg-white border-zinc-200 text-zinc-500'
        }`}
      >
        <span>Atajos: F1-F5 o teclas 1-8 para abrir módulo · Actualización atómica firmada</span>
        <span className="inline-flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
          ELIANA POS Suite v{hubState.localAppVersion}
        </span>
      </footer>

      {/* Modal Novedades */}
      {showChangelogModal && (
        <div className="fixed inset-0 z-[10006] bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div
            className={`rounded-2xl border max-w-lg w-full p-5 space-y-4 shadow-2xl ${
              isDark ? 'bg-zinc-950 border-zinc-800 text-zinc-100' : 'bg-white border-zinc-300 text-zinc-950'
            }`}
          >
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
              <div>
                <h3 className="text-sm font-black">
                  Novedades — ELIANA POS v{hubState.targetVersion}
                </h3>
                <p className="text-[11px] font-mono opacity-60">Publicado: {hubState.publishedAt}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowChangelogModal(false)}
                className="p-1 rounded-lg opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="font-bold uppercase text-[10px] tracking-wider text-blue-500">
                Mejoras incluidas en esta versión
              </div>
              <ul className="space-y-1.5 list-disc pl-4">
                {hubState.releaseNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setShowChangelogModal(false)}
                className="px-4 py-2 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => {
                  setShowChangelogModal(false);
                  void onInstallAndRestart();
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Actualizar y Reiniciar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
