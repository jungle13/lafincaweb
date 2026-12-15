'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Beef,
  Bell,
  Briefcase,
  Building2,
  CalendarRange,
  ClipboardCheck,
  ExternalLink,
  FileSpreadsheet,
  Layers,
  LayoutGrid,
  List,
  LogOut,
  Minimize2,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  Settings2,
  ShoppingCart,
  Store,
  Sun,
  Moon,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wallet,
  BookOpen,
  X,
  ArrowUpRight,
} from 'lucide-react';
import type { CachedSessionUser } from '@/lib/posApiClient';
import type { ElianaPosConfig } from '@/lib/posConfig';
import type { DesktopUpdateProgress } from '@/lib/posHardwareBridge';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  filterSuiteModulesForUser,
  type ComputedModuleCardState,
  type HubUpdateState,
  type PosModuleKey,
  type SuiteCategoryGroup,
} from '@/lib/posUpdater';

interface ElianaDesktopHubProps {
  user: CachedSessionUser;
  posConfig: ElianaPosConfig;
  hubState: HubUpdateState;
  binaryUpdateAvailable: boolean;
  checkingUpdates: boolean;
  installingUpdate: boolean;
  updateProgress: DesktopUpdateProgress | null;
  updateError: string | null;
  lastCheckedAt: number | null;
  isOnline: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallAndRestart: () => Promise<void>;
  onSyncWebModules?: (mods: ComputedModuleCardState[]) => void;
  onOpenModule: (mod: ComputedModuleCardState, mode?: 'WINDOW' | 'BROWSER') => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onMinimize: () => void;
  onLogout: () => void;
  onCloseApp: () => void;
}

const MODULE_ICONS: Record<PosModuleKey, React.ComponentType<{ className?: string }>> = {
  POS: Store,
  LIBRO_CAJA: Wallet,
  COMPRAS: ShoppingCart,
  VENTAS: TrendingUp,
  PROVEEDORES: Building2,
  INFORMES: TrendingUp,
  CATALOGO: Beef,
  PRODUCTOS_VENTA: UtensilsCrossed,
  RECETAS: BookOpen,
  COSTEO_DIARIO: FileSpreadsheet,
  INVENTARIO_CONSOLIDADO: Layers,
  AUDITORIA_COCINA: ClipboardCheck,
  OPERARIOS: Users,
  PERIODOS: CalendarRange,
  ADMIN_POS: Settings2,
  CRM: Briefcase,
  NOTIFICACIONES: Bell,
};

const MODULE_ACCENTS: Record<PosModuleKey, { light: string; dark: string }> = {
  POS: { light: 'bg-[#E9F0FA] border-[#B8CEE9] text-[#1D4ED8]', dark: 'bg-blue-950/50 border-blue-800/60 text-blue-400' },
  LIBRO_CAJA: { light: 'bg-[#FBECEE] border-[#E7BDC5] text-[#BE123C]', dark: 'bg-rose-950/50 border-rose-800/60 text-rose-400' },
  COMPRAS: { light: 'bg-[#EAF3FA] border-[#BED5E8] text-[#0369A1]', dark: 'bg-sky-950/50 border-sky-800/60 text-sky-400' },
  VENTAS: { light: 'bg-[#EAF6EF] border-[#B9DEC8] text-[#15803D]', dark: 'bg-emerald-950/50 border-emerald-800/60 text-emerald-400' },
  PROVEEDORES: { light: 'bg-[#EEF0FB] border-[#C5CBEB] text-[#4338CA]', dark: 'bg-indigo-950/50 border-indigo-800/60 text-indigo-400' },
  INFORMES: { light: 'bg-[#E9F6EF] border-[#B9DEC8] text-[#15803D]', dark: 'bg-emerald-950/50 border-emerald-800/60 text-emerald-400' },
  CATALOGO: { light: 'bg-[#FCF0E7] border-[#E9CBB3] text-[#C2410C]', dark: 'bg-orange-950/50 border-orange-800/60 text-orange-400' },
  PRODUCTOS_VENTA: { light: 'bg-[#F2EEFB] border-[#CFC3EA] text-[#6D28D9]', dark: 'bg-violet-950/50 border-violet-800/60 text-violet-400' },
  RECETAS: { light: 'bg-[#E9F6F4] border-[#B7DDD7] text-[#0F766E]', dark: 'bg-teal-950/50 border-teal-800/60 text-teal-400' },
  COSTEO_DIARIO: { light: 'bg-[#FBF4E4] border-[#E5D2A6] text-[#9A6700]', dark: 'bg-amber-950/50 border-amber-800/60 text-amber-400' },
  INVENTARIO_CONSOLIDADO: { light: 'bg-[#E9F6F9] border-[#B6DCE6] text-[#0E7490]', dark: 'bg-cyan-950/50 border-cyan-800/60 text-cyan-400' },
  AUDITORIA_COCINA: { light: 'bg-[#F6EEFA] border-[#DEC1EB] text-[#7E22CE]', dark: 'bg-purple-950/50 border-purple-800/60 text-purple-400' },
  OPERARIOS: { light: 'bg-[#EDF2FA] border-[#C4D3EA] text-[#1D4ED8]', dark: 'bg-blue-950/50 border-blue-800/60 text-blue-400' },
  PERIODOS: { light: 'bg-[#EFEFF2] border-[#CAC9D2] text-[#3F3F46]', dark: 'bg-zinc-900 border-zinc-700 text-zinc-300' },
  ADMIN_POS: { light: 'bg-[#E9F0FA] border-[#B8CEE9] text-[#1E40AF]', dark: 'bg-blue-950/50 border-blue-800/60 text-blue-400' },
  CRM: { light: 'bg-[#EFEFF2] border-[#CAC9D2] text-[#3F3F46]', dark: 'bg-zinc-900 border-zinc-700 text-zinc-300' },
  NOTIFICACIONES: { light: 'bg-[#F5EFE0] border-[#D8C59B] text-[#78591C]', dark: 'bg-amber-950/40 border-amber-800/50 text-amber-300' },
};

type CategoryFilter = 'TODOS' | SuiteCategoryGroup;
type SortMode = 'OPERATIVO' | 'NOMBRE_AZ' | 'ACTUALIZACIONES';

function formatEditorialDate(isoDate: string): string {
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    const months = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.'];
    return `${d} ${months[m - 1] || ''} ${y}`;
  } catch {
    return isoDate;
  }
}

function formatLastCheckedLabel(ts: number | null): string {
  if (!ts) return 'COMPROBADO RECIENTEMENTE';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin === 0) return 'COMPROBADO AHORA MISMO';
  if (diffMin === 1) return 'COMPROBADO HACE 1 MIN';
  return `COMPROBADO HACE ${diffMin} MIN`;
}

export default function ElianaDesktopHub({
  user,
  posConfig,
  hubState,
  binaryUpdateAvailable,
  checkingUpdates,
  installingUpdate,
  updateProgress,
  updateError,
  lastCheckedAt,
  isOnline,
  onCheckUpdates,
  onInstallAndRestart,
  onSyncWebModules,
  onOpenModule,
  onToggleTheme,
  onOpenSettings,
  onMinimize,
  onLogout,
  onCloseApp,
}: ElianaDesktopHubProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('TODOS');
  const [sortMode, setSortMode] = useState<SortMode>('OPERATIVO');
  const [viewLayout, setViewLayout] = useState<'GRID' | 'LIST'>('GRID');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [showChangelogModal, setShowChangelogModal] = useState(false);
  const [openMenuKey, setOpenMenuKey] = useState<PosModuleKey | null>(null);
  const [detailMod, setDetailMod] = useState<ComputedModuleCardState | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const isDark = posConfig.themeDesktop === 'DARK';
  const showUpdateBanner =
    !bannerDismissed &&
    (hubState.hasAppUpdate || binaryUpdateAvailable) &&
    posConfig.notifyOnUpdate !== false;

  const permittedModules = useMemo(
    () => filterSuiteModulesForUser(hubState.modules, user),
    [hubState.modules, user]
  );

  const updatedVisibleCount = useMemo(
    () => permittedModules.filter((m) => m.hasModuleUpdate).length,
    [permittedModules]
  );

  const visibleModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = permittedModules.filter((m) => {
      if (categoryFilter !== 'TODOS' && m.categoryGroup !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.areaBadge.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      );
    });

    if (sortMode === 'NOMBRE_AZ') {
      return [...filtered].sort((a, b) => a.title.localeCompare(b.title, 'es'));
    }
    if (sortMode === 'ACTUALIZACIONES') {
      return [...filtered].sort((a, b) => Number(b.hasModuleUpdate) - Number(a.hasModuleUpdate));
    }
    return filtered;
  }, [categoryFilter, permittedModules, search, sortMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isAltL = e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l';
      const isCtrlShiftL = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'l';
      if ((isAltL || isCtrlShiftL) && !e.repeat) {
        e.preventDefault();
        onLogout();
        return;
      }
      if (e.key === 'Escape') {
        setOpenMenuKey(null);
        setShowChangelogModal(false);
        setDetailMod(null);
        return;
      }
      if (e.key === 'F1') {
        const posMod = permittedModules.find((m) => m.key === 'POS');
        if (posMod) {
          e.preventDefault();
          onOpenModule(posMod, 'WINDOW');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onLogout, onOpenModule, permittedModules]);

  useEffect(() => {
    const closeMenus = () => setOpenMenuKey(null);
    if (openMenuKey) {
      window.addEventListener('click', closeMenus);
      return () => window.removeEventListener('click', closeMenus);
    }
  }, [openMenuKey]);

  const progressPercent = useMemo(() => {
    if (!updateProgress) return 0;
    if (updateProgress.phase === 'INSTALLING') return 100;
    if (!updateProgress.total || updateProgress.total <= 0) return 35;
    return Math.min(99, Math.round((updateProgress.downloaded / updateProgress.total) * 100));
  }, [updateProgress]);

  const borderCol = isDark ? 'border-[#242429]' : 'border-[#E4E4E7]';
  const baseBg = isDark ? 'bg-[#0D0D0F] text-[#F4F4F6]' : 'bg-[#FFFFFF] text-[#111111]';
  const cellBg = isDark
    ? 'bg-[#121216] hover:bg-[#17171C]'
    : 'bg-[#FAFAFA] hover:bg-[#FFFFFF]';
  const mutedTxt = isDark ? 'text-[#9E9EA8]' : 'text-[#52525B]';
  const microTxt = isDark ? 'text-[#71717A]' : 'text-[#71717A]';

  const categoryTabs: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'TODOS' as const, label: 'TODOS' },
    { id: 'OPERACIÓN Y CAJA' as const, label: 'CAJA' },
    { id: 'COSTOS E INVENTARIO' as const, label: 'COSTOS E INVENTARIO' },
    { id: 'COMPRAS Y COMERCIAL' as const, label: 'COMPRAS Y VENTAS' },
    { id: 'ADMINISTRACIÓN' as const, label: 'ADMINISTRACIÓN' },
  ].filter((tab) => tab.id === 'TODOS' || permittedModules.some((m) => m.categoryGroup === tab.id));

  return (
    <div className={`min-h-screen flex flex-col select-none transition-colors ${baseBg}`}>
      {/* 1. Barra Superior de Ventana (44px editorial) */}
      <header className={`h-11 border-b flex items-center justify-between shrink-0 ${borderCol}`}>
        <div className="flex items-center h-full pl-5 gap-3 min-w-0">
          <ElianaBrandLogo theme={isDark ? 'dark' : 'light'} size="xs" />
          <span className={`h-4 w-px ${isDark ? 'bg-[#242429]' : 'bg-[#E4E4E7]'}`} />
          <span className={`text-[12.5px] font-medium truncate ${mutedTxt}`}>
            Suite Operativa y de Gestión
          </span>
        </div>

        <div className="flex items-center h-full">
          <div className={`hidden md:flex items-center gap-2 pr-4 font-mono text-[10px] uppercase ${mutedTxt}`}>
            <span
              className={`w-1.5 h-1.5 ${isOnline ? 'bg-emerald-600' : 'bg-amber-600'}`}
            />
            <span>{user.name}</span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            className={`w-11 h-11 border-l flex items-center justify-center cursor-pointer transition-colors ${borderCol} ${
              isDark ? 'hover:bg-[#1A1A20]' : 'hover:bg-white'
            }`}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Ajustes del aplicativo"
            className={`w-11 h-11 border-l flex items-center justify-center cursor-pointer transition-colors ${borderCol} ${
              isDark ? 'hover:bg-[#1A1A20]' : 'hover:bg-white'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onMinimize}
            title="Minimizar"
            className={`w-11 h-11 border-l flex items-center justify-center cursor-pointer transition-colors ${borderCol} ${
              isDark ? 'hover:bg-[#1A1A20]' : 'hover:bg-white'
            }`}
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onLogout}
            title="Cerrar sesión de usuario (Alt+L)"
            className={`w-11 h-11 border-l flex items-center justify-center cursor-pointer transition-colors ${borderCol} ${
              isDark ? 'hover:bg-[#1A1A20]' : 'hover:bg-white'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onCloseApp}
            title="Cerrar aplicación"
            className={`w-11 h-11 border-l flex items-center justify-center cursor-pointer transition-colors ${borderCol} ${
              isDark ? 'hover:bg-red-950/70 hover:text-red-300' : 'hover:bg-red-600 hover:text-white'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* 2. Franja de Actualización Rectangular */}
        {showUpdateBanner && (
          <div
            className={`border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 rounded-none ${
              isDark
                ? 'bg-[#121926] border-[#2C4164] text-zinc-100'
                : 'bg-[#EBF1FA] border-[#BCCAE0] text-[#111111]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="px-2 py-0.5 bg-[#1D4ED8] text-white font-mono text-[10px] font-bold tracking-[0.14em] uppercase shrink-0">
                ACTUALIZAR
              </span>
              <span className="text-xs font-medium truncate">
                <b>ELIANA Suite {hubState.targetVersion}</b> está disponible.
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowChangelogModal(true)}
                className={`px-2.5 py-1.5 font-mono text-[10px] font-bold tracking-[0.14em] uppercase flex items-center gap-1 cursor-pointer ${
                  isDark ? 'text-zinc-300 hover:text-white' : 'text-[#52525B] hover:text-[#111111]'
                }`}
              >
                NOVEDADES <ArrowUpRight className="w-3 h-3" />
              </button>

              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => void onInstallAndRestart()}
                className={`px-4 py-1.5 font-mono text-[10px] font-bold tracking-[0.14em] uppercase cursor-pointer disabled:opacity-60 ${
                  isDark
                    ? 'bg-[#F4F4F6] text-[#0D0D0F] hover:bg-white'
                    : 'bg-[#111111] text-white hover:bg-[#27272A]'
                }`}
              >
                {installingUpdate
                  ? updateProgress?.phase === 'INSTALLING'
                    ? 'INSTALANDO Y REINICIANDO...'
                    : `DESCARGANDO ${progressPercent}%...`
                  : 'ACTUALIZAR Y REINICIAR'}
              </button>

              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                title="Ocultar aviso temporalmente"
                className={`w-7 h-7 border flex items-center justify-center cursor-pointer ${
                  isDark ? 'border-[#2C4164] hover:bg-[#1B2538]' : 'border-[#BCCAE0] bg-white/70 hover:bg-white'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {updateError && (
          <div className="border border-amber-600/40 bg-amber-500/10 px-3.5 py-2 font-mono text-[11px] text-amber-800 dark:text-amber-300">
            {updateError}
          </div>
        )}

        {/* 3. Barra Técnica de Herramientas */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="hub-refresh-btn"
              disabled={checkingUpdates}
              onClick={() => void onCheckUpdates()}
              title="Buscar actualizaciones"
              className={`w-8 h-8 border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 ${borderCol} ${
                isDark ? 'bg-[#121216] hover:bg-[#1A1A20]' : 'bg-[#FAFAFA] hover:bg-white'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
            </button>

            {permittedModules.length > 2 && (
              <div className={`flex items-center overflow-x-auto no-scrollbar border ${borderCol} min-w-0 flex-1 xl:flex-initial`}>
                {categoryTabs.map((t, idx) => {
                  const active = categoryFilter === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCategoryFilter(t.id)}
                      className={`px-2.5 h-8 font-mono text-[10px] font-bold tracking-[0.1em] uppercase whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        idx > 0 ? `border-l ${borderCol}` : ''
                      } ${
                        active
                          ? isDark
                            ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                            : 'bg-[#111111] text-white'
                          : isDark
                            ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                            : 'bg-[#FAFAFA] text-[#52525B] hover:bg-white hover:text-[#111111]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap xl:ml-auto">
            {updatedVisibleCount > 0 && (
              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => {
                  const updatables = permittedModules.filter((m) => m.hasModuleUpdate);
                  const onlyWeb =
                    !binaryUpdateAvailable &&
                    !hubState.hasAppUpdate &&
                    updatables.every((m) => m.executionMode === 'WEB_SUITE');
                  if (onlyWeb && onSyncWebModules) {
                    onSyncWebModules(updatables);
                    return;
                  }
                  void onInstallAndRestart();
                }}
                className={`h-8 px-3.5 font-mono text-[10px] font-bold tracking-[0.14em] uppercase cursor-pointer disabled:opacity-60 ${
                  isDark
                    ? 'bg-[#F4F4F6] text-[#0D0D0F] hover:bg-white'
                    : 'bg-[#111111] text-white hover:bg-[#27272A]'
                }`}
              >
                ACTUALIZAR TODAS ({updatedVisibleCount})
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <span className={`hidden sm:inline font-mono text-[10px] tracking-[0.14em] uppercase ${microTxt}`}>
                ORDENAR
              </span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className={`h-8 px-2.5 border text-xs font-medium outline-none cursor-pointer ${borderCol} ${
                  isDark ? 'bg-[#121216] text-zinc-100' : 'bg-white text-[#111111]'
                }`}
              >
                <option value="OPERATIVO">Flujo Operativo</option>
                <option value="NOMBRE_AZ">Nombre (A-Z)</option>
                <option value="ACTUALIZACIONES">Actualizaciones</option>
              </select>
            </div>

            <div className="relative flex-1 sm:flex-initial min-w-[140px]">
              <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${microTxt}`} />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar módulos..."
                className={`h-8 w-full sm:w-52 pl-8 pr-2.5 border text-xs outline-none ${borderCol} ${
                  isDark
                    ? 'bg-[#121216] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500'
                    : 'bg-white text-[#111111] placeholder:text-[#71717A] focus:border-[#111111]'
                }`}
              />
            </div>

            <div className={`flex items-center border ${borderCol}`}>
              <button
                type="button"
                data-testid="hub-view-grid"
                onClick={() => setViewLayout('GRID')}
                title="Vista en cuadrícula"
                className={`w-8 h-8 flex items-center justify-center cursor-pointer ${
                  viewLayout === 'GRID'
                    ? isDark
                      ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                      : 'bg-[#111111] text-white'
                    : isDark
                      ? 'bg-[#121216] text-[#9E9EA8]'
                      : 'bg-white text-[#52525B]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="hub-view-list"
                onClick={() => setViewLayout('LIST')}
                title="Vista en lista"
                className={`w-8 h-8 border-l flex items-center justify-center cursor-pointer ${borderCol} ${
                  viewLayout === 'LIST'
                    ? isDark
                      ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                      : 'bg-[#111111] text-white'
                    : isDark
                      ? 'bg-[#121216] text-[#9E9EA8]'
                      : 'bg-white text-[#52525B]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* 4. Retícula Continua (1px sin huecos) o Lista Editorial */}
        {visibleModules.length === 0 ? (
          <div className={`border p-12 text-center font-mono text-xs ${borderCol} ${cellBg} ${mutedTxt}`}>
            No hay módulos que coincidan con &ldquo;{search}&rdquo;.
          </div>
        ) : viewLayout === 'GRID' ? (
          <div className={`border-t border-l grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 ${borderCol}`}>
            {visibleModules.map((mod) => {
              const Icon = MODULE_ICONS[mod.key];
              const accent = isDark ? MODULE_ACCENTS[mod.key].dark : MODULE_ACCENTS[mod.key].light;
              const requiresCloudOffline = !isOnline && mod.executionMode === 'WEB_SUITE';
              return (
                <div
                  key={mod.key}
                  data-testid={`hub-module-${mod.key}`}
                  className={`relative min-h-[242px] p-4 border-r border-b flex flex-col justify-between transition-colors ${borderCol} ${cellBg} ${
                    mod.hasModuleUpdate
                      ? isDark
                        ? 'shadow-[inset_0_2px_0_0_#D97706]'
                        : 'shadow-[inset_0_2px_0_0_#9A6700]'
                      : ''
                  }`}
                >
                  <div className="space-y-3">
                    {/* Fila Superior: Versión + Origen */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] tabular-nums">
                        {mod.hasModuleUpdate ? (
                          <span>
                            <span className={microTxt}>{mod.localVersion}</span>
                            <span className={`mx-1 ${microTxt}`}>→</span>
                            <span className={isDark ? 'font-bold text-emerald-400' : 'font-bold text-[#15803D]'}>
                              {mod.remoteVersion}
                            </span>
                          </span>
                        ) : (
                          <span className={isDark ? 'text-sky-400' : 'text-[#245885]'}>
                            V{mod.localVersion}
                          </span>
                        )}
                      </span>

                      <span className={`font-mono text-[9.5px] tracking-[0.14em] uppercase flex items-center gap-0.5 ${microTxt}`}>
                        {mod.executionMode === 'LOCAL_POS' ? (
                          'LOCAL · LAN'
                        ) : (
                          <>
                            SUITE WEB <ArrowUpRight className="w-2.5 h-2.5" />
                          </>
                        )}
                      </span>
                    </div>

                    {/* Bloque de Identidad */}
                    <div className="flex items-start gap-3">
                      <div className={`w-10 h-10 border flex items-center justify-center shrink-0 ${accent}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="text-[14.5px] leading-snug tracking-tight truncate">
                            <span className="font-semibold">{mod.brandPrefix}</span>{' '}
                            <span className={isDark ? 'font-medium text-blue-400' : 'font-medium text-[#1D4ED8]'}>
                              {mod.brandAccent}
                            </span>
                          </h4>
                          <span
                            className={`border px-1.5 py-[1px] text-[10.5px] font-medium ${borderCol} ${microTxt}`}
                          >
                            {mod.areaBadge}
                          </span>
                        </div>
                        <p className={`text-[12.5px] leading-snug mt-0.5 line-clamp-1 ${mutedTxt}`}>
                          {mod.subtitle}
                        </p>
                      </div>
                    </div>

                    {/* Estado de actualización o descripción */}
                    <div className="space-y-1.5 pt-0.5">
                      {mod.hasModuleUpdate ? (
                        <>
                          <span
                            className={`inline-block border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-[0.12em] uppercase ${
                              isDark
                                ? 'border-amber-600/50 bg-amber-950/50 text-amber-300'
                                : 'border-[#C9B589] bg-[#F5EFE0] text-[#5E4A1E]'
                            }`}
                          >
                            ACTUALIZACIÓN DISPONIBLE
                          </span>
                          <p className={`text-[11.5px] leading-relaxed line-clamp-2 ${mutedTxt}`}>
                            {mod.changelog}
                          </p>
                        </>
                      ) : (
                        <p className={`text-[11.5px] leading-relaxed line-clamp-2 ${mutedTxt}`}>
                          {mod.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Pie: Fecha + Acciones */}
                  <div className="space-y-2.5 pt-3">
                    <div className={`text-[10.5px] ${microTxt}`}>
                      Última actualización: {formatEditorialDate(mod.updatedAt)}
                    </div>

                    <div className="flex items-center gap-1.5 h-[34px]">
                      {mod.hasModuleUpdate ? (
                        <>
                          <button
                            type="button"
                            disabled={requiresCloudOffline}
                            onClick={() => onOpenModule(mod, 'WINDOW')}
                            className={`flex-1 h-full border font-mono text-[10px] font-bold tracking-[0.12em] uppercase cursor-pointer disabled:opacity-45 transition-colors ${borderCol} ${
                              isDark
                                ? 'bg-[#18181D] hover:bg-[#222229] text-zinc-200'
                                : 'bg-white hover:bg-[#F4F4F5] text-[#111111]'
                            }`}
                          >
                            {requiresCloudOffline ? 'OFFLINE' : `ABRIR ${mod.localVersion}`}
                          </button>
                          <button
                            type="button"
                            disabled={installingUpdate}
                            onClick={() => {
                              if (
                                mod.executionMode === 'WEB_SUITE' &&
                                !binaryUpdateAvailable &&
                                !hubState.hasAppUpdate &&
                                onSyncWebModules
                              ) {
                                onSyncWebModules([mod]);
                                return;
                              }
                              void onInstallAndRestart();
                            }}
                            className={`flex-1 h-full font-mono text-[10px] font-bold tracking-[0.12em] uppercase cursor-pointer disabled:opacity-60 transition-colors ${
                              isDark
                                ? 'bg-[#F4F4F6] text-[#0D0D0F] hover:bg-white'
                                : 'bg-[#111111] text-white hover:bg-[#27272A]'
                            }`}
                          >
                            ACTUALIZAR
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={requiresCloudOffline}
                          onClick={() => onOpenModule(mod, 'WINDOW')}
                          className={`flex-1 h-full border font-mono text-[10px] font-bold tracking-[0.16em] uppercase cursor-pointer disabled:opacity-45 transition-colors ${
                            isDark
                              ? 'border-[#2E2E36] bg-[#16161B] hover:bg-[#F4F4F6] hover:text-[#0D0D0F] text-zinc-100'
                              : 'border-[#C8C6BE] bg-white hover:bg-[#111111] hover:text-white hover:border-[#111111] text-[#111111]'
                          }`}
                        >
                          {requiresCloudOffline ? 'SIN CONEXIÓN NUBE' : 'ABRIR'}
                        </button>
                      )}

                      <div className="relative h-full">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuKey((prev) => (prev === mod.key ? null : mod.key));
                          }}
                          title="Más opciones"
                          className={`w-[34px] h-full border flex items-center justify-center cursor-pointer ${
                            isDark
                              ? 'border-[#2E2E36] bg-[#16161B] hover:bg-[#222229]'
                              : 'border-[#C8C6BE] bg-white hover:bg-[#F4F4F5]'
                          }`}
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>

                        {openMenuKey === mod.key && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute right-0 bottom-9 w-52 border z-30 py-1 font-mono text-[10.5px] ${
                              isDark
                                ? 'bg-[#141418] border-[#2E2E36] text-zinc-200'
                                : 'bg-white border-[#C8C6BE] text-[#111111]'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={requiresCloudOffline}
                              onClick={() => {
                                setOpenMenuKey(null);
                                onOpenModule(mod, 'WINDOW');
                              }}
                              className={`w-full px-3 py-2 text-left uppercase tracking-wider flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                                isDark ? 'hover:bg-[#1F1F26]' : 'hover:bg-[#FFFFFF]'
                              }`}
                            >
                              <span>Abrir módulo</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                            {mod.executionMode === 'WEB_SUITE' && (
                              <button
                                type="button"
                                disabled={requiresCloudOffline}
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  onOpenModule(mod, 'BROWSER');
                                }}
                                className={`w-full px-3 py-2 text-left uppercase tracking-wider flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                                  isDark ? 'hover:bg-[#1F1F26]' : 'hover:bg-[#FFFFFF]'
                                }`}
                              >
                                <span>Navegador externo</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuKey(null);
                                setDetailMod(mod);
                              }}
                              className={`w-full px-3 py-2 text-left uppercase tracking-wider border-t cursor-pointer ${borderCol} ${
                                isDark ? 'hover:bg-[#1F1F26]' : 'hover:bg-[#FFFFFF]'
                              }`}
                            >
                              Detalle y versión
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Vista Lista Editorial Continua */
          <div className={`border ${borderCol}`}>
            {visibleModules.map((mod, idx) => {
              const Icon = MODULE_ICONS[mod.key];
              const accent = isDark ? MODULE_ACCENTS[mod.key].dark : MODULE_ACCENTS[mod.key].light;
              const requiresCloudOffline = !isOnline && mod.executionMode === 'WEB_SUITE';
              return (
                <div
                  key={mod.key}
                  data-testid={`hub-module-${mod.key}`}
                  className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                    idx > 0 ? `border-t ${borderCol}` : ''
                  } ${cellBg}`}
                >
                  <div className="flex items-center gap-3 min-w-[240px] flex-1">
                    <div className={`w-9 h-9 border flex items-center justify-center shrink-0 ${accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold">{mod.title}</span>
                        <span className={`border px-1.5 py-[1px] font-mono text-[8.5px] uppercase ${borderCol} ${microTxt}`}>
                          {mod.areaBadge}
                        </span>
                        {mod.hasModuleUpdate && (
                          <span className="border border-[#C9B589] bg-[#F5EFE0] text-[#5E4A1E] px-1.5 py-[1px] font-mono text-[8.5px] font-bold uppercase">
                            ACTUALIZACIÓN
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] truncate ${mutedTxt}`}>{mod.subtitle}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className={`font-mono text-[11px] tabular-nums ${microTxt}`}>
                      {mod.hasModuleUpdate
                        ? `${mod.localVersion} → ${mod.remoteVersion}`
                        : `V${mod.localVersion}`}
                    </span>
                    <button
                      type="button"
                      disabled={requiresCloudOffline}
                      onClick={() => onOpenModule(mod, 'WINDOW')}
                      className={`h-8 px-4 border font-mono text-[10px] font-bold tracking-[0.14em] uppercase cursor-pointer disabled:opacity-45 ${
                        isDark
                          ? 'border-[#2E2E36] bg-[#16161B] hover:bg-[#F4F4F6] hover:text-[#0D0D0F]'
                          : 'border-[#C8C6BE] bg-white hover:bg-[#111111] hover:text-white'
                      }`}
                    >
                      {requiresCloudOffline ? 'SIN NUBE' : 'ABRIR'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* 5. Pie de Telemetría */}
      <footer
        className={`h-7 px-5 border-t font-mono text-[9.5px] tracking-[0.14em] uppercase flex items-center justify-between shrink-0 ${borderCol} ${microTxt}`}
      >
        <span>
          {formatLastCheckedLabel(lastCheckedAt)} · ELIANA SUITE &amp; GITHUB RELEASES
        </span>
        <span>
          {isOnline ? 'EN LÍNEA' : 'MODO OFFLINE LAN'} · {user.username} · V{hubState.localAppVersion}
        </span>
      </footer>

      {/* Modal Novedades */}
      {showChangelogModal && (
        <div className="fixed inset-0 z-[10006] bg-black/50 flex items-center justify-center p-4">
          <div
            className={`border max-w-lg w-full p-5 space-y-4 ${
              isDark ? 'bg-[#121216] border-[#2E2E36] text-zinc-100' : 'bg-[#FAFAFA] border-[#C8C6BE] text-[#111111]'
            }`}
          >
            <div className={`flex items-center justify-between border-b pb-3 ${borderCol}`}>
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider">
                  Novedades — ELIANA Suite v{hubState.targetVersion}
                </h3>
                <p className={`text-[11px] font-mono ${microTxt}`}>
                  Publicado: {formatEditorialDate(hubState.publishedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowChangelogModal(false)}
                className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="space-y-1.5 list-disc pl-4 text-xs">
              {hubState.releaseNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <div className={`flex justify-end gap-2 pt-3 border-t ${borderCol}`}>
              <button
                type="button"
                onClick={() => setShowChangelogModal(false)}
                className={`px-4 py-2 border font-mono text-[10px] font-bold uppercase tracking-wider cursor-pointer ${borderCol}`}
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
                className={`px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-wider cursor-pointer ${
                  isDark ? 'bg-[#F4F4F6] text-[#0D0D0F]' : 'bg-[#111111] text-white'
                }`}
              >
                Actualizar y Reiniciar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Detalle de Módulo */}
      {detailMod && (
        <div className="fixed inset-0 z-[10006] bg-black/50 flex items-center justify-center p-4">
          <div
            className={`border max-w-md w-full p-5 space-y-3 ${
              isDark ? 'bg-[#121216] border-[#2E2E36] text-zinc-100' : 'bg-[#FAFAFA] border-[#C8C6BE] text-[#111111]'
            }`}
          >
            <div className={`flex items-center justify-between border-b pb-2.5 ${borderCol}`}>
              <span className="text-sm font-black">{detailMod.title}</span>
              <button type="button" onClick={() => setDetailMod(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className={`font-mono text-[11px] ${microTxt}`}>
                Versión instalada: <b>v{detailMod.localVersion}</b> · Ruta: <b>{detailMod.href}</b>
              </div>
              <p className={mutedTxt}>{detailMod.description}</p>
              <div className={`pt-2 font-mono text-[10px] uppercase ${microTxt}`}>
                Último cambio ({formatEditorialDate(detailMod.updatedAt)}): {detailMod.changelog}
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  const target = detailMod;
                  setDetailMod(null);
                  onOpenModule(target, 'WINDOW');
                }}
                className={`px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-wider cursor-pointer ${
                  isDark ? 'bg-[#F4F4F6] text-[#0D0D0F]' : 'bg-[#111111] text-white'
                }`}
              >
                Abrir Módulo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
