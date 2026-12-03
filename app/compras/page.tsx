'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ChevronRight,
  CreditCard,
  FileText,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { usePeriodo } from '@/context/PeriodoContext';
import type { CompraFacturaGroup, CompraInsumoGroup, MesComprasResumen } from '@/services/comprasService';

type MainTab = 'TODAS' | 'PENDIENTES' | 'PARCIALES' | 'PAGADAS' | 'EGRESOS' | 'INSUMOS';

function FacturasProveedoresContent() {
  const searchParams = useSearchParams();
  const { currentPeriodo } = usePeriodo();

  const initialProv = searchParams.get('proveedor') || '';
  const initialPer = searchParams.get('periodo') || '';
  const initialCat = searchParams.get('categoria') || '';
  const initialTab = (searchParams.get('tab') || '').toUpperCase() as MainTab | '';

  const [periodoId, setPeriodoId] = useState<string>(initialPer || currentPeriodo?.id || 'per-2026-11');
  const [proveedorChip, setProveedorChip] = useState<string>(initialProv);
  const [categoriaChip, setCategoriaChip] = useState<string>(initialCat);
  const [meses, setMeses] = useState<MesComprasResumen[]>([]);
  const [facturas, setFacturas] = useState<CompraFacturaGroup[]>([]);
  const [insumos, setInsumos] = useState<CompraInsumoGroup[]>([]);
  const [egresos, setEgresos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<MainTab>(
    initialTab && ['TODAS', 'PENDIENTES', 'PARCIALES', 'PAGADAS', 'EGRESOS', 'INSUMOS'].includes(initialTab)
      ? initialTab
      : 'TODAS'
  );
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (initialProv) setProveedorChip(initialProv);
    if (initialPer) setPeriodoId(initialPer);
    if (initialCat) setCategoriaChip(initialCat);
    if (initialTab && ['TODAS', 'PENDIENTES', 'PARCIALES', 'PAGADAS', 'EGRESOS', 'INSUMOS'].includes(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialProv, initialPer, initialCat, initialTab]);

  const loadMeses = useCallback(async () => {
    try {
      const res = await fetch(`/api/compras?view=MESES&t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.success && Array.isArray(data.meses)) setMeses(data.meses);
    } catch {
      // ignore
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [resC, resE] = await Promise.all([
        fetch(`/api/compras?periodo_id=${encodeURIComponent(periodoId)}&t=${Date.now()}`, { cache: 'no-store' }),
        fetch(`/api/egresos?periodo_id=${encodeURIComponent(periodoId)}`, { cache: 'no-store' }),
      ]);
      const jsonC = await resC.json();
      const jsonE = await resE.json();
      if (jsonC.success) {
        setFacturas(jsonC.facturas || []);
        setInsumos(jsonC.insumos || []);
      }
      if (jsonE.success) {
        setEgresos(jsonE.egresos || []);
      }
    } finally {
      setLoading(false);
    }
  }, [periodoId]);

  useEffect(() => {
    loadMeses();
  }, [loadMeses]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const facturasBase = useMemo(() => {
    const q = search.trim().toLowerCase();
    const provNorm = proveedorChip.trim().toLowerCase();
    const catNorm = categoriaChip.trim().toLowerCase();
    return facturas.filter((f) => {
      if (provNorm && f.proveedor.toLowerCase() !== provNorm) return false;
      if (catNorm) {
        const matchHead = f.categoria.toLowerCase() === catNorm;
        const matchItem = f.items.some((it) => it.categoria.toLowerCase() === catNorm);
        if (!matchHead && !matchItem) return false;
      }
      if (!q) return true;
      return (
        f.numero_factura.toLowerCase().includes(q) ||
        String(f.consecutivo_causacion || '').toLowerCase().includes(q) ||
        f.proveedor.toLowerCase().includes(q) ||
        String(f.comprobante_egreso || '').toLowerCase().includes(q) ||
        f.categoria.toLowerCase().includes(q) ||
        f.items.some((it) => it.nombre_insumo.toLowerCase().includes(q))
      );
    });
  }, [facturas, search, proveedorChip, categoriaChip]);

  const insumosFiltrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    const catNorm = categoriaChip.trim().toLowerCase();
    return insumos.filter((i) => {
      if (catNorm && i.categoria.toLowerCase() !== catNorm) return false;
      if (!q) return true;
      return (
        i.nombre_insumo.toLowerCase().includes(q) ||
        i.categoria.toLowerCase().includes(q)
      );
    });
  }, [insumos, search, categoriaChip]);

  const facturasTab = useMemo(() => {
    if (activeTab === 'PENDIENTES') return facturasBase.filter((f) => f.estado_pago === 'PENDIENTE');
    if (activeTab === 'PARCIALES') return facturasBase.filter((f) => f.estado_pago === 'PARCIAL');
    if (activeTab === 'PAGADAS') return facturasBase.filter((f) => f.estado_pago === 'PAGADO');
    return facturasBase;
  }, [facturasBase, activeTab]);

  const kpis = useMemo(() => {
    const totalCausado = facturasBase.reduce((a, f) => a + f.valor_total, 0);
    const totalPagado = facturasBase.reduce((a, f) => a + f.valor_pagado, 0);
    const saldoPendiente = facturasBase.reduce((a, f) => a + f.saldo_pendiente, 0);
    const pctPagado = totalCausado > 0 ? Math.round((totalPagado / totalCausado) * 100) : 0;
    const egresosActivos = egresos.filter((e) => e.estado === 'ACTIVO');
    return {
      count: facturasBase.length,
      totalCausado,
      totalPagado,
      saldoPendiente,
      pctPagado,
      egresosCount: egresosActivos.length,
      egresosTotal: egresosActivos.reduce((a, e) => a + Number(e.valor_total || 0), 0),
    };
  }, [facturasBase, egresos]);

  const egresosFiltrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    const provNorm = proveedorChip.trim().toLowerCase();
    return egresos.filter((e) => {
      if (provNorm && String(e.proveedor_nombre || '').toLowerCase() !== provNorm) return false;
      if (!q) return true;
      return (
        String(e.consecutivo || '').toLowerCase().includes(q) ||
        String(e.proveedor_nombre || '').toLowerCase().includes(q) ||
        String(e.referencia_pago || '').toLowerCase().includes(q)
      );
    });
  }, [egresos, search, proveedorChip]);

  return (
    <main className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-4">
      {/* Header limpio */}
      <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-zinc-950 tracking-tight flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-sky-700" />
            Facturas Proveedores y Cuentas por Pagar (CxP)
          </h1>
          <p className="text-xs text-zinc-500">
            Causación de facturas, documentos soporte (DS), retenciones DIAN y Comprobantes de Egreso (CE).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodoId}
            onChange={(e) => setPeriodoId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-zinc-300 bg-white text-xs font-bold text-zinc-800"
          >
            <option value="TODOS">Todos los períodos</option>
            {meses.map((m) => (
              <option key={m.periodo_id} value={m.periodo_id}>
                {m.nombre} ({m.total_facturas} fac.)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="px-3 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <Link
            href="/compras/categorias"
            className="px-3.5 py-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-medium inline-flex items-center gap-1.5"
          >
            Categorías
          </Link>

          <Link
            href="/compras/egresos/nuevo"
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <CreditCard className="w-4 h-4" />
            Emitir Egreso (CE)
          </Link>

          <Link
            href="/compras/nueva"
            className="px-3.5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Causar Factura
          </Link>
        </div>
      </div>

      {/* 4 KPIs Protagonistas CxP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Total Causado</div>
          <div className="text-xl font-extrabold text-zinc-950 mt-0.5">${formatMoney(kpis.totalCausado)}</div>
          <div className="text-[11px] text-zinc-500">{kpis.count} facturas</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Total Pagado</div>
          <div className="text-xl font-extrabold text-emerald-700 mt-0.5">${formatMoney(kpis.totalPagado)}</div>
          <div className="w-full bg-zinc-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
            <div className="bg-emerald-600 h-full" style={{ width: `${Math.min(100, kpis.pctPagado)}%` }} />
          </div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Saldo Por Pagar (CxP)</div>
          <div className={`text-xl font-extrabold mt-0.5 ${kpis.saldoPendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            ${formatMoney(kpis.saldoPendiente)}
          </div>
          <div className="text-[11px] text-zinc-500">{100 - kpis.pctPagado}% pendiente</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Comprobantes Egreso (CE)</div>
          <div className="text-xl font-extrabold text-zinc-950 mt-0.5">{kpis.egresosCount}</div>
          <div className="text-[11px] text-zinc-500">Total egresado: ${formatMoney(kpis.egresosTotal)}</div>
        </div>
      </div>

      {/* Tabs simples + Buscador único */}
      <div className="bg-white border border-zinc-200 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'TODAS', label: `Todas (${facturasBase.length})` },
                { id: 'PENDIENTES', label: `Pendientes (${facturasBase.filter((f) => f.estado_pago === 'PENDIENTE').length})` },
                { id: 'PARCIALES', label: `Parciales (${facturasBase.filter((f) => f.estado_pago === 'PARCIAL').length})` },
                { id: 'PAGADAS', label: `Pagadas (${facturasBase.filter((f) => f.estado_pago === 'PAGADO').length})` },
                { id: 'EGRESOS', label: `Comprobantes Egreso (${egresosFiltrados.length})` },
                { id: 'INSUMOS', label: `Insumos (${insumosFiltrados.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                  activeTab === t.id
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar factura, proveedor, CE o insumo..."
              className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs font-medium outline-none focus:border-zinc-900"
            />
          </div>
        </div>

        {(proveedorChip || categoriaChip) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {proveedorChip && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 border border-indigo-200 text-indigo-900 font-medium">
                Proveedor: {proveedorChip}
                <button type="button" onClick={() => setProveedorChip('')} className="cursor-pointer hover:text-rose-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            {categoriaChip && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                Categoría: {categoriaChip}
                <button type="button" onClick={() => setCategoriaChip('')} className="cursor-pointer hover:text-rose-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Contenido según Tab */}
      {activeTab === 'EGRESOS' ? (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Consecutivo</th>
                  <th className="px-3 py-3">Fecha Pago</th>
                  <th className="px-3 py-3">Proveedor / Beneficiario</th>
                  <th className="px-3 py-3">Medio / PUC</th>
                  <th className="px-3 py-3">Facturas Cubiertas</th>
                  <th className="px-3 py-3 text-center">Estado</th>
                  <th className="px-3 py-3 text-right">Valor Total</th>
                  <th className="px-4 py-3 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {egresosFiltrados.map((ce) => (
                  <tr key={ce.id} className="hover:bg-zinc-50">
                    <td className="px-4 py-3 font-extrabold text-zinc-950">{ce.consecutivo}</td>
                    <td className="px-3 py-3 text-zinc-600">{ce.fecha_pago}</td>
                    <td className="px-3 py-3 font-semibold text-zinc-800">{ce.proveedor_nombre}</td>
                    <td className="px-3 py-3 text-zinc-600">
                      {ce.medio_pago} · PUC {ce.puc_origen_fondos || '1110'}
                    </td>
                    <td className="px-3 py-3 text-zinc-600">
                      {(ce.facturas || []).map((f: any) => f.compra?.numero_factura).filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="px-3 py-3 text-center">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          ce.estado === 'ANULADO' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {ce.estado}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-extrabold text-zinc-950">${formatMoney(ce.valor_total)}</td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/compras/egresos/${ce.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-300 text-[11px] font-bold text-zinc-800 hover:bg-zinc-900 hover:text-white"
                      >
                        Ver CE <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'INSUMOS' ? (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Insumo</th>
                  <th className="px-3 py-3">Categoría</th>
                  <th className="px-3 py-3 text-right">Cantidad</th>
                  <th className="px-3 py-3 text-right">Costo Promedio</th>
                  <th className="px-3 py-3 text-right">Compras</th>
                  <th className="px-4 py-3 text-right">Total Causado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {insumosFiltrados.map((ins) => (
                    <tr key={`${ins.nombre_insumo}-${ins.categoria}`} className="hover:bg-zinc-50">
                      <td className="px-4 py-2.5 font-bold text-zinc-900">{ins.nombre_insumo}</td>
                      <td className="px-3 py-2.5 text-zinc-600">{ins.categoria}</td>
                      <td className="px-3 py-2.5 text-right">
                        {ins.cantidad_total.toLocaleString('es-CO')} {ins.unidad}
                      </td>
                      <td className="px-3 py-2.5 text-right">${formatMoney(ins.costo_promedio)}</td>
                      <td className="px-3 py-2.5 text-right">{ins.num_compras}</td>
                      <td className="px-4 py-2.5 text-right font-extrabold">${formatMoney(ins.total_dinero)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-3 py-3">N° Factura / Doc.</th>
                  <th className="px-3 py-3">Proveedor</th>
                  <th className="px-3 py-3">Categoría / PUC</th>
                  <th className="px-3 py-3 text-right">Total</th>
                  <th className="px-3 py-3 text-right">Pagado</th>
                  <th className="px-3 py-3 text-right">Saldo CxP</th>
                  <th className="px-3 py-3 text-center">Estado / Comprobante</th>
                  <th className="px-4 py-3 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-zinc-400">
                      Cargando facturas de proveedores...
                    </td>
                  </tr>
                ) : facturasTab.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-zinc-400">
                      No hay facturas en esta vista.
                    </td>
                  </tr>
                ) : (
                  facturasTab.map((f) => (
                    <tr key={f.id} className="hover:bg-zinc-50/90 transition">
                      <td className="px-4 py-3 text-zinc-600 whitespace-nowrap">{f.fecha}</td>
                      <td className="px-3 py-3">
                        <Link href={`/compras/${f.id}`} className="font-semibold text-zinc-900 hover:text-sky-700 inline-flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-zinc-400" />
                          {f.numero_factura}
                        </Link>
                        {f.consecutivo_causacion && (
                          <div className="font-mono text-[11px] text-sky-700 mt-0.5">
                            {f.consecutivo_causacion}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 font-semibold text-zinc-800">{f.proveedor}</td>
                      <td className="px-3 py-3 text-zinc-600">
                        <div>{f.categoria}</div>
                        <div className="text-[10px] text-zinc-400">
                          PUC {f.puc_causacion || '6140'} / {f.puc_pasivo || '2205'} · {f.total_items} ítems
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-zinc-900">${formatMoney(f.valor_total)}</td>
                      <td className="px-3 py-3 text-right font-semibold text-emerald-700">${formatMoney(f.valor_pagado)}</td>
                      <td className="px-3 py-3 text-right font-extrabold">
                        <span className={f.saldo_pendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                          ${formatMoney(f.saldo_pendiente)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold ${
                            f.estado_pago === 'PAGADO'
                              ? 'bg-emerald-100 text-emerald-800'
                              : f.estado_pago === 'PARCIAL'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {f.estado_pago}
                          {f.comprobante_egreso ? ` · ${f.comprobante_egreso}` : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/compras/${f.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-950 hover:text-white text-[11px] font-bold text-zinc-800 transition"
                        >
                          Ver Detalle
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </main>
  );
}

export default function ComprasPage() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-zinc-500">Cargando Facturas Proveedores...</main>}>
      <FacturasProveedoresContent />
    </Suspense>
  );
}
