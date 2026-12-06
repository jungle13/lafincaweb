'use client';

import React, { useMemo, useState } from 'react';
import { FileText, Plus, Search, Sparkles } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { MesComprasResumen } from '@/services/comprasService';

interface ComprasMonthSelectorViewProps {
  meses: MesComprasResumen[];
  loading: boolean;
  onSelectMes: (periodoId: string) => void;
  onNuevaFactura: () => void;
  onOpenIA: () => void;
}

export default function ComprasMonthSelectorView({
  meses,
  loading,
  onSelectMes,
  onNuevaFactura,
  onOpenIA,
}: ComprasMonthSelectorViewProps) {
  const [search, setSearch] = useState('');

  const filteredMeses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return meses;
    return meses.filter(
      (m) => m.nombre.toLowerCase().includes(q) || m.periodo_id.toLowerCase().includes(q)
    );
  }, [meses, search]);

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-900 py-8 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Encabezado sereno idéntico a Hojas de Libro de Caja */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold tracking-tight text-neutral-900">
              Hojas de Facturas Proveedores
            </h1>
            <p className="text-[12.5px] text-neutral-500 mt-0.5">
              Listado de meses con facturas causadas ordenados desde el más reciente.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenIA}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              Importar con IA
            </button>
            <button
              type="button"
              onClick={onNuevaFactura}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Causar Factura
            </button>
          </div>
        </div>

        {/* Buscador */}
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por mes o año..."
            className="w-full h-10 pl-9 pr-3 bg-white border border-neutral-200 text-[13px] focus:border-neutral-900 focus:outline-none"
          />
        </div>

        <div className="text-[11.5px] text-neutral-500">
          {loading ? 'Cargando meses registrados...' : `${filteredMeses.length} meses registrados`}
        </div>

        {/* Listado de Tarjetas Mensuales */}
        <div className="space-y-2.5">
          {filteredMeses.map((m) => (
            <div
              key={m.periodo_id}
              onClick={() => onSelectMes(m.periodo_id)}
              className="bg-white border border-neutral-200 hover:border-neutral-400 px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-8 h-8 rounded bg-neutral-100 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-neutral-500" />
                </div>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold text-neutral-900 truncate">
                    {m.nombre} — Facturas Proveedores
                  </div>
                  <div className="text-[12px] text-neutral-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    <span>{m.total_facturas} facturas</span>
                    <span>•</span>
                    <span>Total causado: ${formatMoney(m.total_dinero)}</span>
                    <span>•</span>
                    <span className="text-emerald-700">Pagado: ${formatMoney(m.total_pagado)}</span>
                    {m.saldo_pendiente > 0 && (
                      <>
                        <span>•</span>
                        <span className="text-amber-700 font-medium">
                          Por pagar: ${formatMoney(m.saldo_pendiente)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <span className="text-[12.5px] font-semibold text-neutral-700 hover:text-neutral-950 shrink-0">
                Abrir
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
