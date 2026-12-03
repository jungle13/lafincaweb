'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  Phone,
  FileText,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';

interface ProveedorRow {
  id: string;
  codigo: string;
  nombre: string;
  tipo_documento?: string;
  numero_documento?: string | null;
  digito_verificacion?: string | null;
  rut_nit?: string | null;
  telefono?: string | null;
  celular_contacto?: string | null;
  persona_contacto?: string | null;
  regimen_tributario?: string | null;
  categoria_principal?: string | null;
  condicion_pago?: string | null;
  puc_pasivo_default?: string | null;
  activo?: boolean;
  cantidad_facturas: number;
  total_comprado: number;
  total_pagado: number;
  saldo_pendiente: number;
  ultima_compra: string | null;
}

export default function ProveedoresPage() {
  const [proveedores, setProveedores] = useState<ProveedorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroSaldo, setFiltroSaldo] = useState<'TODOS' | 'CON_SALDO' | 'AL_DIA'>('TODOS');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadProveedores = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/proveedores', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error cargando proveedores');
      setProveedores(data.proveedores || []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error consultando proveedores');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProveedores();
  }, [loadProveedores]);

  const filtrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    return proveedores.filter((p) => {
      if (p.activo === false) return false;
      if (filtroSaldo === 'CON_SALDO' && p.saldo_pendiente <= 0) return false;
      if (filtroSaldo === 'AL_DIA' && p.saldo_pendiente > 0) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        p.codigo.toLowerCase().includes(q) ||
        String(p.rut_nit || p.numero_documento || '').toLowerCase().includes(q) ||
        String(p.telefono || '').toLowerCase().includes(q) ||
        String(p.categoria_principal || '').toLowerCase().includes(q)
      );
    });
  }, [proveedores, search, filtroSaldo]);

  const totales = useMemo(() => {
    const activos = proveedores.filter((p) => p.activo !== false);
    return {
      cantidad: activos.length,
      comprado: activos.reduce((a, p) => a + p.total_comprado, 0),
      pagado: activos.reduce((a, p) => a + p.total_pagado, 0),
      pendiente: activos.reduce((a, p) => a + p.saldo_pendiente, 0),
    };
  }, [proveedores]);

  return (
    <main className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-4">
      {/* Header limpio */}
      <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-zinc-950 tracking-tight flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-700" />
            Directorio de Proveedores
          </h1>
          <p className="text-xs text-zinc-500">
            Gestión integral de terceros, perfil tributario DIAN, contacto y cartera por pagar (PUC 2205 / 2335).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadProveedores}
            disabled={loading}
            className="px-3 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          <Link
            href="/proveedores/nuevo"
            className="px-3.5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Nuevo Proveedor
          </Link>
        </div>
      </div>

      {/* 4 KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Proveedores Activos</div>
          <div className="text-xl font-extrabold text-zinc-950 mt-0.5">{totales.cantidad}</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Total Facturado</div>
          <div className="text-xl font-extrabold text-zinc-950 mt-0.5">${formatMoney(totales.comprado)}</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Total Pagado (CE)</div>
          <div className="text-xl font-extrabold text-emerald-700 mt-0.5">${formatMoney(totales.pagado)}</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold text-zinc-500 uppercase">Saldo Por Pagar (CxP)</div>
          <div className={`text-xl font-extrabold mt-0.5 ${totales.pendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            ${formatMoney(totales.pendiente)}
          </div>
        </div>
      </div>

      {/* Buscador único + Tabs simples */}
      <div className="bg-white border border-zinc-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'TODOS', label: 'Todos' },
              { id: 'CON_SALDO', label: 'Con Saldo por Pagar' },
              { id: 'AL_DIA', label: 'Al Día' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFiltroSaldo(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                filtroSaldo === t.id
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
            placeholder="Buscar proveedor, NIT/RUT, teléfono o categoría..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs font-medium outline-none focus:border-zinc-900"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
      )}

      {/* Tabla limpia sin modales */}
      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold uppercase text-[10.5px]">
              <tr>
                <th className="px-4 py-3">Proveedor</th>
                <th className="px-3 py-3">NIT / RUT y Régimen</th>
                <th className="px-3 py-3">Contacto / Teléfono</th>
                <th className="px-3 py-3 text-center">Facturas</th>
                <th className="px-3 py-3 text-right">Facturado</th>
                <th className="px-3 py-3 text-right">Pagado</th>
                <th className="px-3 py-3 text-right">Saldo CxP</th>
                <th className="px-4 py-3 text-right">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-zinc-400">
                    Cargando directorio de proveedores...
                  </td>
                </tr>
              ) : filtrados.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-zinc-400">
                    No se encontraron proveedores con ese criterio.
                  </td>
                </tr>
              ) : (
                filtrados.map((p) => {
                  const docDisplay = p.numero_documento || p.rut_nit;
                  return (
                    <tr key={p.id} className="hover:bg-zinc-50/80 transition">
                      <td className="px-4 py-3">
                        <div className="font-bold text-zinc-950">{p.nombre}</div>
                        <div className="text-[11px] text-zinc-500">
                          {p.codigo} · {p.categoria_principal || 'General'} · PUC {p.puc_pasivo_default || '2205'}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-zinc-800">
                          {docDisplay
                            ? `${p.tipo_documento || 'NIT'} ${docDisplay}${p.digito_verificacion ? `-${p.digito_verificacion}` : ''}`
                            : 'Sin NIT/RUT'}
                        </div>
                        <div className="text-[10.5px] text-zinc-500">
                          {p.regimen_tributario || 'RESPONSABLE_IVA'}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1 text-zinc-800 font-medium">
                          <Phone className="w-3 h-3 text-zinc-400" />
                          {p.telefono || p.celular_contacto || '—'}
                        </div>
                        {p.persona_contacto && (
                          <div className="text-[10.5px] text-zinc-500">{p.persona_contacto}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 font-bold">
                          <FileText className="w-3 h-3" />
                          {p.cantidad_facturas}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-zinc-800">
                        ${formatMoney(p.total_comprado)}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-emerald-700">
                        ${formatMoney(p.total_pagado)}
                      </td>
                      <td className="px-3 py-3 text-right font-extrabold">
                        <span className={p.saldo_pendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                          ${formatMoney(p.saldo_pendiente)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/proveedores/${p.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-900 hover:text-white text-[11px] font-bold text-zinc-800 transition"
                        >
                          Ver Ficha
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
