'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArrowLeft, Eye, Package } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { CompraDetalleItem } from '@/services/comprasService';

interface InsumoComprasMesViewProps {
  insumoNombre: string;
  mesNombre: string;
  periodoId: string;
  lineas: CompraDetalleItem[];
  onBack: () => void;
  onSelectProveedor: (proveedor: string) => void;
}

export default function InsumoComprasMesView({
  insumoNombre,
  mesNombre,
  periodoId,
  lineas,
  onBack,
  onSelectProveedor,
}: InsumoComprasMesViewProps) {
  const sorted = useMemo(
    () => [...lineas].sort((a, b) => b.fecha.localeCompare(a.fecha)),
    [lineas]
  );

  const stats = useMemo(() => {
    let totalDinero = 0;
    let totalCantidad = 0;
    let minPrecio = Infinity;
    let maxPrecio = 0;
    const facturasSet = new Set<string>();

    for (const l of sorted) {
      totalDinero += Number(l.valor_compra || 0);
      totalCantidad += Number(l.cantidad || 0);
      const p = Number(l.costo_unitario || 0);
      if (p > 0) {
        minPrecio = Math.min(minPrecio, p);
        maxPrecio = Math.max(maxPrecio, p);
      }
      facturasSet.add(l.compra_id);
    }

    const precioPromedio = totalCantidad > 0 ? totalDinero / totalCantidad : 0;
    const ultimoPrecio = sorted[0]?.costo_unitario || 0;
    const unidad = sorted[0]?.unidad || 'Und';
    const subcategoria = sorted[0]?.subcategoria_nombre || sorted[0]?.categoria || 'Sin Clasificar';

    return {
      totalDinero,
      totalCantidad,
      precioPromedio,
      ultimoPrecio,
      minPrecio: minPrecio === Infinity ? 0 : minPrecio,
      maxPrecio,
      numFacturas: facturasSet.size,
      unidad,
      subcategoria,
    };
  }, [sorted]);

  return (
    <div className="space-y-3">
      {/* Cabecera de la vista */}
      <div className="bg-white border border-neutral-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Volver a Por Insumo
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Package className="w-4 h-4 text-sky-700" />
              <h2 className="text-[16px] font-bold text-neutral-900">{insumoNombre}</h2>
              <span className="px-2 py-0.5 text-[11px] font-medium bg-neutral-100 border border-neutral-200 text-neutral-700">
                {stats.subcategoria}
              </span>
            </div>
            <p className="text-[12px] text-neutral-500">
              Historial de compras en {mesNombre} ({sorted.length} registros en {stats.numFacturas} facturas)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
          <div className="px-3 py-1.5 bg-neutral-50 border border-neutral-200">
            <div className="text-[10px] uppercase text-neutral-500 font-semibold">Cantidad Total</div>
            <div className="font-mono font-bold text-neutral-900">
              {Number(stats.totalCantidad.toFixed(2))} {stats.unidad}
            </div>
          </div>
          <div className="px-3 py-1.5 bg-neutral-50 border border-neutral-200">
            <div className="text-[10px] uppercase text-neutral-500 font-semibold">Precio Prom.</div>
            <div className="font-mono font-bold text-neutral-900">
              ${formatMoney(stats.precioPromedio)}
            </div>
          </div>
          <div className="px-3 py-1.5 bg-neutral-50 border border-neutral-200">
            <div className="text-[10px] uppercase text-neutral-500 font-semibold">Último Precio</div>
            <div className="font-mono font-bold text-neutral-900">
              ${formatMoney(stats.ultimoPrecio)}
            </div>
          </div>
          <div className="px-3 py-1.5 bg-sky-50 border border-sky-200">
            <div className="text-[10px] uppercase text-sky-700 font-semibold">Total Comprado</div>
            <div className="font-mono font-bold text-sky-900">
              ${formatMoney(stats.totalDinero)}
            </div>
          </div>
        </div>
      </div>

      {/* Tabla cronológica */}
      <div className="bg-white border border-neutral-200 overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-600">
              <th className="py-2.5 px-3 text-left">Fecha</th>
              <th className="py-2.5 px-3 text-left">N° Factura</th>
              <th className="py-2.5 px-3 text-left">Doc. Soporte</th>
              <th className="py-2.5 px-3 text-left">Proveedor</th>
              <th className="py-2.5 px-3 text-left">Detalle en Factura</th>
              <th className="py-2.5 px-3 text-right">Cantidad</th>
              <th className="py-2.5 px-3 text-center">Unidad</th>
              <th className="py-2.5 px-3 text-right">Precio Unit.</th>
              <th className="py-2.5 px-3 text-right">Total</th>
              <th className="py-2.5 px-3 text-center">Ver</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-8 text-center text-neutral-500">
                  No hay compras registradas para este insumo con los filtros actuales.
                </td>
              </tr>
            ) : (
              sorted.map((it) => (
                <tr key={it.id} className="hover:bg-neutral-50">
                  <td className="py-2 px-3 whitespace-nowrap">{it.fecha}</td>
                  <td className="py-2 px-3 font-semibold">
                    <Link
                      href={`/compras/${it.compra_id}?periodo=${encodeURIComponent(periodoId)}`}
                      className="text-neutral-900 underline decoration-neutral-300 hover:text-sky-700 hover:decoration-sky-600"
                    >
                      {it.numero_factura}
                    </Link>
                  </td>
                  <td className="py-2 px-3 font-mono text-[11.5px] text-neutral-600">
                    {it.consecutivo_causacion || '-'}
                  </td>
                  <td className="py-2 px-3">
                    <button
                      type="button"
                      onClick={() => onSelectProveedor(it.proveedor)}
                      className="text-left text-sky-700 hover:underline font-medium cursor-pointer"
                    >
                      {it.proveedor}
                    </button>
                  </td>
                  <td className="py-2 px-3 text-neutral-600 max-w-xs truncate" title={it.detalle}>
                    {it.detalle || it.nombre_insumo}
                  </td>
                  <td className="py-2 px-3 text-right font-mono">{Number(it.cantidad || 0)}</td>
                  <td className="py-2 px-3 text-center text-neutral-600">{it.unidad}</td>
                  <td className="py-2 px-3 text-right font-mono">${formatMoney(it.costo_unitario)}</td>
                  <td className="py-2 px-3 text-right font-mono font-semibold text-neutral-900">
                    ${formatMoney(it.valor_compra)}
                  </td>
                  <td className="py-2 px-3 text-center">
                    <Link
                      href={`/compras/${it.compra_id}?periodo=${encodeURIComponent(periodoId)}`}
                      title="Ver detalle de factura"
                      className="inline-flex p-1 text-neutral-500 hover:text-sky-700"
                    >
                      <Eye className="w-4 h-4" />
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
          {sorted.length > 0 && (
            <tfoot>
              <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                <td colSpan={5} className="py-2.5 px-3 text-right text-neutral-700">
                  Totales del Filtro ({sorted.length} compras):
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-neutral-950">
                  {Number(stats.totalCantidad.toFixed(2))}
                </td>
                <td className="py-2.5 px-3 text-center text-neutral-600">{stats.unidad}</td>
                <td className="py-2.5 px-3 text-right font-mono text-neutral-600">
                  Prom. ${formatMoney(stats.precioPromedio)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-neutral-950">
                  ${formatMoney(stats.totalDinero)}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
