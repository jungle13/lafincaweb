'use client';

import React, { useMemo, useState } from 'react';
import { Clock, LogOut, Moon, Plus, RefreshCw, Settings, Sun, Utensils } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { formatMoney } from '@/lib/formatters';
import { formatDurationHMS } from '@/lib/empresaConfig';
import type { OperarioPos, PosMesa, PosOrden } from '@/components/pos/types';

interface ComanderoTablesScreenProps {
  waiter: OperarioPos;
  mesas: PosMesa[];
  ordenes: PosOrden[];
  hostLabel: string;
  lanConnected: boolean;
  nowMs: number;
  themeMode: 'LIGHT' | 'DARK';
  onToggleTheme: () => void;
  onOpenLanSetup: () => void;
  onRefreshState: () => void;
  onLogoutWaiter: () => void;
  onSelectMesa: (mesa: PosMesa) => void;
  onSelectOrdenParaLlevar: (orden: PosOrden) => void;
  onCreateParaLlevar: () => void;
}

type TableFilter = 'TODAS' | 'MIS_MESAS' | 'LIBRES' | 'OCUPADAS';

export default function ComanderoTablesScreen({
  waiter,
  mesas,
  ordenes,
  hostLabel,
  lanConnected,
  nowMs,
  themeMode,
  onToggleTheme,
  onOpenLanSetup,
  onRefreshState,
  onLogoutWaiter,
  onSelectMesa,
  onSelectOrdenParaLlevar,
  onCreateParaLlevar,
}: ComanderoTablesScreenProps) {
  const [zonaFiltro, setZonaFiltro] = useState('Todas');
  const [statusFiltro, setStatusFiltro] = useState<TableFilter>('TODAS');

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
    set.add('Para Llevar');
    return Array.from(set);
  }, [mesas]);

  const ordenesMostradorAbiertas = useMemo(
    () =>
      ordenes.filter(
        (o) =>
          (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') &&
          o.canal_venta === 'MOSTRADOR_LLEVAR'
      ),
    [ordenes]
  );

  const mesasFiltradas = useMemo(() => {
    return mesas.filter((m) => {
      if (zonaFiltro === 'Para Llevar') return false;
      if (zonaFiltro !== 'Todas' && m.zona !== zonaFiltro) return false;
      const ocupada = m.estado !== 'LIBRE';
      if (statusFiltro === 'LIBRES') return !ocupada;
      if (statusFiltro === 'OCUPADAS') return ocupada;
      if (statusFiltro === 'MIS_MESAS') {
        const ord = m.orden_activa_id ? ordenById.get(m.orden_activa_id) : undefined;
        const owner = (ord?.mesero_nombre || m.mesero_actual || '').toLowerCase().trim();
        return ocupada && owner === waiter.nombre_cajero.toLowerCase().trim();
      }
      return true;
    });
  }, [mesas, zonaFiltro, statusFiltro, ordenById, waiter.nombre_cajero]);

  return (
    <div
      data-pos-theme={themeMode}
      className="eliana-pos-editorial fixed inset-0 w-full h-dvh-safe bg-[#F4F3EF] text-[#111111] flex flex-col overflow-hidden safe-area-pb select-none"
    >
      {/* Barra superior compacta */}
      <header className="px-3 py-2 bg-[#FFFFFF] border-b border-[#DAD8D0] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
            <span className="px-1.5 py-0.5 border border-[#DAD8D0] bg-[#F8F7F3] font-mono text-[10px] font-bold uppercase truncate max-w-[120px]">
              {waiter.nombre_cajero}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span
              className={`eliana-status-dot w-2 h-2 ${lanConnected ? 'bg-[#15803D]' : 'bg-[#BE123C]'}`}
            />
            <span className="font-mono text-[10px] text-[#57554F] truncate">
              {lanConnected ? `LAN ${hostLabel}` : `Reconectando (${hostLabel})...`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRefreshState}
            title="Sincronizar"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenLanSetup}
            title="Red LAN"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            title="Cambiar tema"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            {themeMode === 'DARK' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onLogoutWaiter}
            title="Cambiar Mesero"
            className="h-9 px-2.5 border border-[#DAD8D0] bg-[#F8F7F3] text-[#111111] font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      {/* Zonas + Filtros rápidos */}
      <div className="bg-[#FFFFFF] border-b border-[#DAD8D0] px-3 py-2 space-y-2 shrink-0">
        <div className="flex items-center overflow-x-auto eliana-touch-scroll border border-[#DAD8D0] divide-x divide-[#DAD8D0]">
          {zonas.map((z) => {
            const active = zonaFiltro === z;
            return (
              <button
                key={z}
                type="button"
                onClick={() => setZonaFiltro(z)}
                className={`px-3 h-9 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-[#111111] text-white' : 'bg-[#F8F7F3] text-[#57554F]'
                }`}
              >
                {z}
                {z === 'Para Llevar' && ordenesMostradorAbiertas.length > 0
                  ? ` (${ordenesMostradorAbiertas.length})`
                  : ''}
              </button>
            );
          })}
        </div>

        {zonaFiltro !== 'Para Llevar' && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center overflow-x-auto eliana-touch-scroll gap-1.5">
              {(
                [
                  { id: 'TODAS', label: 'Todas' },
                  { id: 'MIS_MESAS', label: 'Mis Mesas' },
                  { id: 'LIBRES', label: 'Libres' },
                  { id: 'OCUPADAS', label: 'Ocupadas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFiltro(f.id)}
                  className={`px-2.5 h-8 border font-mono text-[10px] font-bold uppercase whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFiltro === f.id
                      ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                      : 'bg-[#F8F7F3] border-[#DAD8D0] text-[#57554F]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onCreateParaLlevar}
              className="h-8 px-2.5 bg-[#111111] text-white font-mono text-[10px] font-bold uppercase flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Llevar</span>
            </button>
          </div>
        )}
      </div>

      {/* Cuadrícula de Mesas o Pedidos Para Llevar */}
      <div className="flex-1 overflow-y-auto p-3">
        {zonaFiltro === 'Para Llevar' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={onCreateParaLlevar}
              className="w-full h-11 bg-[#1D4ED8] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Pedido Para Llevar</span>
            </button>

            {ordenesMostradorAbiertas.length === 0 ? (
              <div className="bg-[#FFFFFF] border border-[#DAD8D0] p-8 text-center text-xs text-[#57554F]">
                No hay pedidos para llevar abiertos en este momento.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 border-t border-l border-[#DAD8D0]">
                {ordenesMostradorAbiertas.map((ord) => (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => onSelectOrdenParaLlevar(ord)}
                    className="p-4 border-r border-b border-[#DAD8D0] bg-[#FFFFFF] hover:bg-[#F8F7F3] text-left flex flex-col justify-between min-h-[100px] cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm">{ord.consecutivo}</span>
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 bg-[#FBF4E4] border border-[#E5D2A6] text-[#9A6700]">
                        LLEVAR
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="text-[#57554F] truncate">{ord.mesero_nombre || waiter.nombre_cajero}</span>
                      <span className="font-mono font-extrabold tabular-nums">{formatMoney(ord.gran_total)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : mesasFiltradas.length === 0 ? (
          <div className="bg-[#FFFFFF] border border-[#DAD8D0] p-8 text-center text-xs text-[#57554F]">
            No hay mesas en esta vista con el filtro actual.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 border-t border-l border-[#DAD8D0]">
            {mesasFiltradas.map((m) => {
              const ord = m.orden_activa_id ? ordenById.get(m.orden_activa_id) : undefined;
              const ocupada = m.estado !== 'LIBRE';
              const precuenta = m.estado === 'PRECUENTA_IMPRESA';
              const isMine =
                ocupada &&
                (ord?.mesero_nombre || m.mesero_actual || '').toLowerCase().trim() ===
                  waiter.nombre_cajero.toLowerCase().trim();

              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMesa(m)}
                  className={`p-3.5 border-r border-b border-[#DAD8D0] text-left flex flex-col justify-between min-h-[118px] cursor-pointer transition-colors ${
                    precuenta
                      ? 'bg-[#E9F0FA] shadow-[inset_0_0_0_2px_#1D4ED8]'
                      : ocupada
                        ? isMine
                          ? 'bg-[#FFFFFF] shadow-[inset_0_0_0_2px_#111111]'
                          : 'bg-[#F8F7F3] shadow-[inset_0_0_0_2px_#85827A]'
                        : 'bg-[#FFFFFF] hover:bg-[#F8F7F3]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Utensils className="w-3.5 h-3.5 text-[#57554F] shrink-0" />
                      <span className="font-extrabold text-sm text-[#111111] truncate">{m.nombre}</span>
                    </div>
                    <span
                      className={`font-mono text-[9px] font-bold px-1.5 py-0.5 border uppercase shrink-0 ${
                        precuenta
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : ocupada
                            ? 'bg-[#111111] text-white border-[#111111]'
                            : 'bg-[#F8F7F3] text-[#57554F] border-[#DAD8D0]'
                      }`}
                    >
                      {precuenta ? 'PRECUENTA' : ocupada ? 'OCUPADA' : 'LIBRE'}
                    </span>
                  </div>

                  <div className="font-mono text-[10px] text-[#85827A] mt-0.5 truncate">{m.zona}</div>

                  {ocupada && ord ? (
                    <div className="mt-2 pt-2 border-t border-[#DAD8D0] space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono font-extrabold text-sm tabular-nums text-[#111111]">
                          {formatMoney(ord.gran_total)}
                        </span>
                        {(m.abierta_at || ord.created_at) && (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold text-[#9A6700] bg-[#FBF4E4] px-1 border border-[#E5D2A6]">
                            <Clock className="w-2.5 h-2.5" />
                            {formatDurationHMS(m.abierta_at || ord.created_at!, nowMs).slice(0, 5)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#57554F] truncate">
                        {ord.items?.filter((i) => i.estado_comanda !== 'ANULADO').length || 0} ítems ·{' '}
                        {ord.mesero_nombre || m.mesero_actual || 'Sin mesero'}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.08em] text-[#15803D] font-bold">
                      Tocar para abrir →
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
