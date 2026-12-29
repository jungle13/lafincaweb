'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChefHat, Clock, Download, FileText, LogOut, Moon, Plus, Printer, RefreshCw, Search, Settings, Sun, Utensils, X } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getComanderoTheme, getTransportBadgeInfo } from '@/components/comandero/comanderoTheme';
import { formatMoney } from '@/lib/formatters';
import { formatDurationHMS } from '@/lib/empresaConfig';
import type { ConnectionTransportMode } from '@/lib/comanderoLanClient';
import { hasActiveModalNavLayer } from '@/lib/elianaKeyboardNavEngine';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';
import {
  findMatchingTableIndex,
  getComanderoMesaGridColumns,
  moveTableScreenFocus,
  nextTableDigitBuffer,
  type TableScreenFocusZone,
} from '@/lib/tableGridKeyboardEngine';
import {
  COMANDERO_TABLE_FILTERS,
  filterComanderoTables,
  isMesaOwnedByWaiter,
  type ComanderoTableStatusFilter,
} from '@/lib/posMultiTerminal';
import { isTicketOwnedByWaiterStrict } from '@/lib/posTicketVisibility';
import type { OperarioPos, PosMesa, PosOrden } from '@/components/pos/types';

interface ComanderoTablesScreenProps {
  waiter: OperarioPos;
  mesas: PosMesa[];
  ordenes: PosOrden[];
  hostLabel: string;
  boundCajaNombre?: string;
  transportMode: ConnectionTransportMode;
  nowMs: number;
  themeMode: 'LIGHT' | 'DARK';
  updateAvailableVersion?: string | null;
  onTriggerUpdate?: () => void;
  onToggleTheme: () => void;
  onOpenLanSetup?: () => void;
  onOpenKitchenKanban?: () => void;
  onOpenMyMovements?: () => void;
  onTestPrint?: () => void;
  testingPrint?: boolean;
  onRefreshState: () => void;
  onLogoutWaiter: () => void;
  onSelectMesa: (mesa: PosMesa, forceOpenNew?: boolean) => void;
  onManageManualTableState?: (mesa: PosMesa) => void;
  onSelectOrdenParaLlevar: (orden: PosOrden) => void;
  onCreateParaLlevar: () => void;
}

type TableFilter = ComanderoTableStatusFilter;

export default function ComanderoTablesScreen({
  waiter,
  mesas,
  ordenes,
  hostLabel,
  boundCajaNombre,
  transportMode,
  nowMs,
  themeMode,
  updateAvailableVersion = null,
  onTriggerUpdate,
  onToggleTheme,
  onOpenLanSetup,
  onOpenKitchenKanban,
  onOpenMyMovements,
  onTestPrint,
  testingPrint = false,
  onRefreshState,
  onLogoutWaiter,
  onSelectMesa,
  onManageManualTableState,
  onSelectOrdenParaLlevar,
  onCreateParaLlevar,
}: ComanderoTablesScreenProps) {
  const t = getComanderoTheme(themeMode);
  const badge = getTransportBadgeInfo(transportMode, boundCajaNombre || 'Comandero');

  const [zonaFiltro, setZonaFiltro] = useState('Todas');
  const [statusFiltro, setStatusFiltro] = useState<TableFilter>('TODAS');
  const [mesaQuery, setMesaQuery] = useState('');
  const [focusZone, setFocusZone] = useState<TableScreenFocusZone>('FILTERS');
  const [focusedFilterIdx, setFocusedFilterIdx] = useState(0);
  const [focusedTableIdx, setFocusedTableIdx] = useState(0);

  const mesaSearchInputRef = useRef<HTMLInputElement | null>(null);
  const mesaRefs = useRef<Array<HTMLDivElement | null>>([]);
  const filterBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastDigitAtRef = useRef<number>(0);
  const pendingScrollMesaNumRef = useRef<number | null>(null);

  const ordenById = useMemo(() => {
    const map = new Map<string, PosOrden>();
    for (const o of ordenes) map.set(o.id, o);
    return map;
  }, [ordenes]);

  const zonas = useMemo(() => {
    const set = new Set<string>(['Todas']);
    for (const m of mesas) {
      if (m.zona) set.add(m.zona);
    }
    set.add('Mis Tickets');
    return Array.from(set);
  }, [mesas]);

  const misTicketsAbiertos = useMemo(
    () =>
      ordenes.filter(
        (o) =>
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
          isTicketOwnedByWaiterStrict(o, {
            id: waiter.id,
            username: waiter.username,
            nombre: waiter.nombre_cajero,
          })
      ),
    [ordenes, waiter.id, waiter.username, waiter.nombre_cajero]
  );

  const mesasFiltradas = useMemo(() => {
    if (zonaFiltro === 'Mis Tickets') return [];
    const byZone = mesas.filter((m) => zonaFiltro === 'Todas' || m.zona === zonaFiltro);
    return filterComanderoTables(
      byZone,
      statusFiltro,
      waiter.nombre_cajero,
      (id) => ordenById.get(id)
    );
  }, [mesas, zonaFiltro, statusFiltro, ordenById, waiter.nombre_cajero]);

  const openMesaCard = useCallback(
    (mesa: PosMesa) => {
      const ocupada = mesa.estado !== 'LIBRE';
      const manualState = !ocupada ? mesa.estado_manual : null;
      if (manualState) {
        if (onManageManualTableState) {
          onManageManualTableState(mesa);
        }
        return;
      }
      onSelectMesa(mesa);
    },
    [onManageManualTableState, onSelectMesa]
  );

  const resolveAndFocusMesaQuery = useCallback(
    (rawQuery: string) => {
      const digits = rawQuery.replace(/\D/g, '');
      if (!digits) return;

      const idxInFiltered =
        zonaFiltro !== 'Mis Tickets' ? findMatchingTableIndex(mesasFiltradas, digits) : -1;
      if (idxInFiltered >= 0) {
        pendingScrollMesaNumRef.current = null;
        setFocusZone('TABLES');
        setFocusedTableIdx(idxInFiltered);
        window.requestAnimationFrame(() => {
          ensureElementVisibleInScrollContainer(mesaRefs.current[idxInFiltered], { behavior: 'smooth', marginPx: 10 });
        });
        return;
      }

      const idxInAll = findMatchingTableIndex(mesas, digits);
      if (idxInAll >= 0) {
        const matchedMesa = mesas[idxInAll];
        pendingScrollMesaNumRef.current = matchedMesa.numero;
        setZonaFiltro('Todas');
        setStatusFiltro('TODAS');
        setFocusedFilterIdx(0);
        setFocusZone('TABLES');
      }
    },
    [mesas, mesasFiltradas, zonaFiltro]
  );

  useEffect(() => {
    setFocusedTableIdx((prev) => {
      if (mesasFiltradas.length === 0) return 0;
      return Math.min(prev, mesasFiltradas.length - 1);
    });
  }, [mesasFiltradas.length]);

  useEffect(() => {
    const targetNum = pendingScrollMesaNumRef.current;
    if (targetNum === null || zonaFiltro === 'Mis Tickets') return;
    const idx = mesasFiltradas.findIndex((m) => Number(m.numero) === targetNum);
    if (idx < 0) return;
    pendingScrollMesaNumRef.current = null;
    setFocusZone('TABLES');
    setFocusedTableIdx(idx);
    window.requestAnimationFrame(() => {
      ensureElementVisibleInScrollContainer(mesaRefs.current[idx], { behavior: 'smooth', marginPx: 10 });
    });
  }, [mesasFiltradas, zonaFiltro]);

  const latestNavRef = useRef({
    mesaQuery,
    zonaFiltro,
    focusZone,
    focusedFilterIdx,
    focusedTableIdx,
    mesasFiltradas,
    resolveAndFocusMesaQuery,
    openMesaCard,
  });
  latestNavRef.current = {
    mesaQuery,
    zonaFiltro,
    focusZone,
    focusedFilterIdx,
    focusedTableIdx,
    mesasFiltradas,
    resolveAndFocusMesaQuery,
    openMesaCard,
  };

  useEffect(() => {
    const isModalOrSheetOpen = () => {
      if (hasActiveModalNavLayer()) return true;
      return Boolean(
        document.querySelector('[role="dialog"], [aria-modal="true"], .fixed.inset-0[class*="z-"]')
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isModalOrSheetOpen()) return;

      const target = e.target as HTMLElement | null;
      const isMesaInput = target === mesaSearchInputRef.current;
      const tag = target?.tagName;
      const isOtherEditable =
        !isMesaInput &&
        (tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          Boolean(target?.isContentEditable));
      if (isOtherEditable) return;

      const cur = latestNavRef.current;

      if (e.key === 'Escape') {
        if (cur.mesaQuery) {
          e.preventDefault();
          setMesaQuery('');
          lastDigitAtRef.current = 0;
          pendingScrollMesaNumRef.current = null;
        }
        return;
      }

      if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (isMesaInput) return;
        e.preventDefault();
        const now = Date.now();
        const nextQuery = nextTableDigitBuffer(cur.mesaQuery, e.key, now - lastDigitAtRef.current);
        lastDigitAtRef.current = now;
        setMesaQuery(nextQuery);
        cur.resolveAndFocusMesaQuery(nextQuery);
        return;
      }

      if (e.key === 'Backspace' && !isMesaInput && cur.mesaQuery.length > 0) {
        e.preventDefault();
        const nextQuery = cur.mesaQuery.slice(0, -1);
        lastDigitAtRef.current = nextQuery ? Date.now() : 0;
        setMesaQuery(nextQuery);
        if (nextQuery) {
          cur.resolveAndFocusMesaQuery(nextQuery);
        }
        return;
      }

      if (cur.zonaFiltro === 'Mis Tickets') return;

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        const w = typeof window !== 'undefined' ? window.innerWidth : 768;
        const cols = getComanderoMesaGridColumns(w);
        const next = moveTableScreenFocus(
          {
            zone: cur.focusZone,
            filterIdx: cur.focusedFilterIdx,
            tableIdx: cur.focusedTableIdx,
          },
          e.key,
          {
            filtersCount: COMANDERO_TABLE_FILTERS.length,
            tablesCount: cur.mesasFiltradas.length,
            cols,
          }
        );
        setFocusZone(next.zone);
        setFocusedFilterIdx(next.filterIdx);
        setFocusedTableIdx(next.tableIdx);

        if (next.zone === 'FILTERS') {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            const nextFilter = COMANDERO_TABLE_FILTERS[next.filterIdx];
            if (nextFilter) setStatusFiltro(nextFilter.id);
          }
          window.requestAnimationFrame(() => {
            filterBtnRefs.current[next.filterIdx]?.scrollIntoView({
              inline: 'nearest',
              block: 'nearest',
              behavior: 'smooth',
            });
          });
        } else {
          window.requestAnimationFrame(() => {
            ensureElementVisibleInScrollContainer(mesaRefs.current[next.tableIdx], {
              behavior: 'smooth',
              marginPx: 10,
            });
          });
        }
        return;
      }

      if (e.key === 'Enter' && (cur.focusZone === 'TABLES' || isMesaInput)) {
        const mesa = cur.mesasFiltradas[cur.focusedTableIdx];
        if (mesa) {
          e.preventDefault();
          cur.openMesaCard(mesa);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      data-pos-theme={themeMode}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-hidden safe-area-pb select-none`}
    >
      <header className={`px-3 py-2 ${t.surface} border-b ${t.border} flex items-center justify-between gap-2 shrink-0`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ElianaBrandLogo variant="pos" theme={t.isDark ? 'dark' : 'light'} size="sm" />
            <span className={`px-1.5 py-0.5 border ${t.border} ${t.panel} font-mono text-[10px] font-bold uppercase truncate max-w-[115px]`}>
              {waiter.nombre_cajero}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5" title={badge.title}>
            <span className={`eliana-status-dot w-2 h-2 ${badge.dotClass}`} />
            <span className={`font-mono text-[10px] ${t.muted} truncate`}>
              {boundCajaNombre ? `${boundCajaNombre} · ${badge.label}` : badge.label}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {updateAvailableVersion && onTriggerUpdate && (
            <button
              type="button"
              data-eliana-no-wake="true"
              onClick={onTriggerUpdate}
              title={`Actualizar APK a v${updateAvailableVersion}`}
              className="h-9 px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Actualizar v{updateAvailableVersion}</span>
            </button>
          )}
          {onOpenKitchenKanban && (
            <button
              type="button"
              onClick={onOpenKitchenKanban}
              title="Ver Pantalla Cocina (Kanban)"
              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
            >
              <ChefHat className="w-4 h-4 text-blue-600" />
            </button>
          )}
          {onOpenMyMovements && (
            <button
              type="button"
              onClick={onOpenMyMovements}
              title="Mis Movimientos / Ventas del Día"
              className={`h-9 px-2.5 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer`}
            >
              <FileText className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">Mis Ventas</span>
            </button>
          )}
          {onTestPrint && (
            <button
              type="button"
              disabled={testingPrint}
              onClick={onTestPrint}
              title="Probar Ticket en impresora de comandas asignada"
              className={`h-9 px-2.5 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1 disabled:opacity-50 cursor-pointer`}
            >
              <Printer className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">{testingPrint ? 'Probando...' : 'Probar Ticket'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefreshState}
            title="Sincronizar"
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {onOpenLanSetup && (
            <button
              type="button"
              onClick={onOpenLanSetup}
              title="Ajustes / Impresoras (Requiere Admin)"
              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            title="Cambiar tema"
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
          >
            {t.isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onLogoutWaiter}
            title="Cambiar Mesera"
            className={`h-9 px-2.5 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cambiar Mesera</span>
          </button>
        </div>
      </header>

      <div className={`${t.surface} border-b ${t.border} px-3 py-2 space-y-2 shrink-0`}>
        <div className={`flex items-center overflow-x-auto eliana-touch-scroll border ${t.border} divide-x ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'}`}>
          {zonas.map((z) => {
            const active = zonaFiltro === z;
            return (
              <button
                key={z}
                type="button"
                onClick={() => setZonaFiltro(z)}
                className={`px-3 h-9 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? t.primaryBtn : `${t.panel} ${t.muted}`
                }`}
              >
                {z}
                {z === 'Mis Tickets' && misTicketsAbiertos.length > 0
                  ? ` (${misTicketsAbiertos.length})`
                  : ''}
              </button>
            );
          })}
        </div>

        {zonaFiltro !== 'Mis Tickets' && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center overflow-x-auto eliana-touch-scroll gap-1.5 min-w-0">
              {COMANDERO_TABLE_FILTERS.map((f, fIdx) => {
                const isFilterFocused = focusZone === 'FILTERS' && focusedFilterIdx === fIdx;
                return (
                  <button
                    key={f.id}
                    ref={(el) => {
                      filterBtnRefs.current[fIdx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      setStatusFiltro(f.id);
                      setFocusedFilterIdx(fIdx);
                      setFocusZone('FILTERS');
                      setFocusedTableIdx(0);
                    }}
                    className={`px-2.5 h-8 border font-mono text-[10px] font-bold uppercase whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFiltro === f.id
                        ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                        : `${t.secondaryBtn} ${t.muted}`
                    } ${isFilterFocused ? 'ring-2 ring-blue-500 ring-offset-1' : ''}`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className={`relative flex items-center h-8 w-[92px] sm:w-[110px] border ${t.border} ${t.panel}`}>
                <Search className={`w-3.5 h-3.5 ml-2 shrink-0 ${t.muted}`} />
                <input
                  ref={mesaSearchInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={mesaQuery}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '');
                    lastDigitAtRef.current = digits ? Date.now() : 0;
                    setMesaQuery(digits);
                    if (digits) resolveAndFocusMesaQuery(digits);
                  }}
                  placeholder="Mesa #"
                  aria-label="Buscar mesa por número"
                  className={`w-full h-full bg-transparent px-1.5 pr-6 font-mono text-[11px] font-bold ${t.text} placeholder:${t.muted} focus:outline-none`}
                />
                {mesaQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setMesaQuery('');
                      lastDigitAtRef.current = 0;
                      pendingScrollMesaNumRef.current = null;
                    }}
                    aria-label="Limpiar búsqueda de mesa"
                    className={`absolute right-1 p-0.5 ${t.muted} cursor-pointer`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onCreateParaLlevar}
                className={`h-8 px-2.5 ${t.primaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Llevar</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {zonaFiltro === 'Mis Tickets' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={onCreateParaLlevar}
              className="w-full h-11 bg-[#1D4ED8] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Pedido Para Llevar</span>
            </button>

            {misTicketsAbiertos.length === 0 ? (
              <div className={`${t.surface} border ${t.border} p-8 text-center text-xs ${t.muted}`}>
                No tienes tickets abiertos asignados en este momento.
              </div>
            ) : (
              <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 border-t border-l ${t.border}`}>
                {misTicketsAbiertos.map((ord) => (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => onSelectOrdenParaLlevar(ord)}
                    className={`p-4 border-r border-b ${t.border} ${t.surface} text-left flex flex-col justify-between min-h-[100px] cursor-pointer`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm">
                        {ord.canal_venta === 'SALON_MESA' && ord.mesa_numero
                          ? `Mesa ${ord.mesa_numero}`
                          : ord.consecutivo}
                      </span>
                      <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 border ${
                        ord.canal_venta === 'SALON_MESA'
                          ? 'bg-sky-500/15 border-sky-500/40 text-sky-600'
                          : 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                      }`}>
                        {ord.canal_venta === 'SALON_MESA' ? 'MESA' : 'LLEVAR'}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className={`${t.muted} truncate`}>{ord.mesero_nombre || waiter.nombre_cajero}</span>
                      <span className="font-mono font-extrabold tabular-nums">{formatMoney(ord.gran_total)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : mesasFiltradas.length === 0 ? (
          <div className={`${t.surface} border ${t.border} p-8 text-center text-xs ${t.muted}`}>
            No hay mesas en esta vista con el filtro actual.
          </div>
        ) : (
          <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 border-t border-l ${t.border}`}>
            {mesasFiltradas.map((m, mIdx) => {
              const ord = m.orden_activa_id ? ordenById.get(m.orden_activa_id) : undefined;
              const ocupada = m.estado !== 'LIBRE';
              const manualState = !ocupada ? m.estado_manual : null;
              const precuenta = m.estado === 'PRECUENTA_IMPRESA';
              const isMine = isMesaOwnedByWaiter(m, ord, waiter.nombre_cajero);
              const isFocused = focusZone === 'TABLES' && focusedTableIdx === mIdx;

              return (
                <div
                  key={m.id}
                  ref={(el) => {
                    mesaRefs.current[mIdx] = el;
                  }}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setFocusZone('TABLES');
                    setFocusedTableIdx(mIdx);
                    openMesaCard(m);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setFocusZone('TABLES');
                      setFocusedTableIdx(mIdx);
                      openMesaCard(m);
                    }
                  }}
                  className={`p-3.5 border-r border-b ${t.border} text-left flex flex-col justify-between min-h-[118px] cursor-pointer transition-colors ${
                    isFocused
                      ? `${t.surface} shadow-[inset_0_0_0_3px_#2563EB]`
                      : precuenta
                        ? `${t.surface} shadow-[inset_0_0_0_2px_#2563EB]`
                        : ocupada
                          ? isMine
                            ? `${t.surface} shadow-[inset_0_0_0_2px_${t.isDark ? '#F4F4F6' : '#111111'}]`
                            : `${t.panel} shadow-[inset_0_0_0_2px_#71717A]`
                          : manualState === 'OCUPADA_PAGADA'
                            ? `${t.surface} shadow-[inset_0_0_0_2px_#4F46E5]`
                            : manualState === 'RESERVADA'
                              ? `${t.surface} shadow-[inset_0_0_0_2px_#D97706]`
                              : manualState === 'FUERA_SERVICIO'
                                ? `${t.panel} opacity-75 shadow-[inset_0_0_0_2px_#71717A]`
                                : t.surface
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Utensils className={`w-3.5 h-3.5 ${t.muted} shrink-0`} />
                      <span className={`font-extrabold text-sm ${t.text} truncate`}>{m.nombre}</span>
                    </div>
                    <span
                      className={`font-mono text-[9px] font-bold px-1.5 py-0.5 border uppercase shrink-0 ${
                        precuenta
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : ocupada
                            ? `${t.primaryBtn} ${t.border}`
                            : manualState === 'OCUPADA_PAGADA'
                              ? 'bg-indigo-600 text-white border-indigo-700'
                              : manualState === 'RESERVADA'
                                ? 'bg-amber-500 text-white border-amber-600'
                                : manualState === 'FUERA_SERVICIO'
                                  ? 'bg-rose-600 text-white border-rose-700'
                                  : `${t.panel} ${t.muted} ${t.border}`
                      }`}
                    >
                      {precuenta
                        ? 'PRECUENTA'
                        : ocupada
                          ? 'OCUPADA'
                          : manualState === 'OCUPADA_PAGADA'
                            ? 'OCUPADA · PAGÓ'
                            : manualState === 'RESERVADA'
                              ? 'RESERVADA'
                              : manualState === 'FUERA_SERVICIO'
                                ? 'FUERA SERV.'
                                : 'LIBRE'}
                    </span>
                  </div>
                  {ocupada && ord?.estado_cocina && ord.estado_cocina !== 'PENDIENTE' && ord.estado_cocina !== 'ENTREGADO' && (
                    <div className="mt-1">
                      <span
                        className={`inline-block font-mono text-[9px] font-bold px-1.5 py-0.5 border ${
                          ord.estado_cocina === 'LISTO'
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : ord.estado_cocina === 'PREPARANDO'
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-blue-100 text-blue-900 border-blue-300'
                        }`}
                      >
                        {ord.estado_cocina === 'LISTO'
                          ? 'COCINA: ¡LISTO!'
                          : ord.estado_cocina === 'PREPARANDO'
                            ? 'COCINA: PREPARANDO'
                            : 'COCINA: NUEVO'}
                      </span>
                    </div>
                  )}

                  <div className={`font-mono text-[10px] ${t.micro} mt-0.5 truncate`}>{m.zona}</div>

                  {ocupada && ord ? (
                    <div className={`mt-2 pt-2 border-t ${t.border} space-y-1`}>
                      <div className="flex items-center justify-between gap-1">
                        <span className={`font-mono font-extrabold text-sm tabular-nums ${t.text}`}>
                          {formatMoney(ord.gran_total)}
                        </span>
                        {(m.abierta_at || ord.created_at) && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold text-amber-500 bg-amber-500/15 px-1 border border-amber-500/35">
                            <Clock className="w-2.5 h-2.5" />
                            {formatDurationHMS(m.abierta_at || ord.created_at!, nowMs).slice(0, 5)}
                          </span>
                        )}
                      </div>
                      <div className={`text-[11px] ${t.muted} truncate`}>
                        {ord.items?.filter((i) => i.estado_comanda !== 'ANULADO').length || 0} ítems ·{' '}
                        {ord.mesero_nombre || m.mesero_actual || 'Sin mesero'}
                      </div>
                    </div>
                  ) : manualState ? (
                    <div className={`mt-2 pt-2 border-t ${t.border} space-y-1`}>
                      <div className={`text-[11px] font-semibold ${t.text} line-clamp-2`}>
                        {m.motivo_estado || 'Ocupada sin ticket'}
                      </div>
                      <div
                        className={`font-mono text-[10px] uppercase tracking-[0.06em] font-bold ${
                          onManageManualTableState ? 'text-blue-500' : t.muted
                        }`}
                      >
                        {onManageManualTableState
                          ? 'Tocar para liberar / editar →'
                          : 'Gestionado en Caja'}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-emerald-500 font-bold">
                        Abrir →
                      </span>
                      {onManageManualTableState && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManageManualTableState(m);
                          }}
                          className={`px-2 py-0.5 border ${t.secondaryBtn} font-mono text-[9.5px] font-bold uppercase cursor-pointer`}
                        >
                          Estado
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
