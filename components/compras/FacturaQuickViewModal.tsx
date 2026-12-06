'use client';

import React from 'react';
import Link from 'next/link';
import { Edit2, Eye, FileText, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { CompraFacturaGroup } from '@/services/comprasService';

interface FacturaQuickViewModalProps {
  factura: CompraFacturaGroup | null;
  periodoId?: string | null;
  onClose: () => void;
  onSelectProveedor?: (proveedor: string) => void;
}

export default function FacturaQuickViewModal({
  factura,
  periodoId,
  onClose,
  onSelectProveedor,
}: FacturaQuickViewModalProps) {
  if (!factura) return null;

  const qPeriodo = periodoId ? `?periodo=${encodeURIComponent(periodoId)}` : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-neutral-300 shadow-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-neutral-50 border-b border-neutral-200 flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="w-4 h-4 text-sky-700" />
              <h2 className="text-[16px] font-bold text-neutral-900">
                Factura {factura.numero_factura}
              </h2>
              {factura.consecutivo_causacion && (
                <span className="px-2 py-0.5 text-[11px] font-mono bg-sky-50 border border-sky-200 text-sky-800">
                  {factura.consecutivo_causacion}
                </span>
              )}
              <span
                className={`px-2 py-0.5 text-[10.5px] font-semibold border ${
                  factura.estado_pago === 'PAGADO'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : factura.estado_pago === 'PARCIAL'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {factura.estado_pago}
                {factura.comprobante_egreso ? ` · ${factura.comprobante_egreso}` : ''}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-neutral-600">
              <span>
                Fecha: <b className="text-neutral-900">{factura.fecha}</b>
              </span>
              <span>
                Proveedor:{' '}
                {onSelectProveedor ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectProveedor(factura.proveedor);
                      onClose();
                    }}
                    className="font-semibold text-sky-700 hover:underline cursor-pointer"
                  >
                    {factura.proveedor}
                  </button>
                ) : (
                  <b className="text-neutral-900">{factura.proveedor}</b>
                )}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Resumen Financiero */}
        <div className="px-5 py-3 grid grid-cols-3 gap-3 border-b border-neutral-200 bg-white text-[12px]">
          <div className="px-3 py-2 bg-neutral-50 border border-neutral-200">
            <div className="text-[10px] font-semibold uppercase text-neutral-500">Total Causado</div>
            <div className="text-[14px] font-bold font-mono text-neutral-900">
              ${formatMoney(factura.valor_total)}
            </div>
          </div>
          <div className="px-3 py-2 bg-emerald-50 border border-emerald-200">
            <div className="text-[10px] font-semibold uppercase text-emerald-700">Pagado</div>
            <div className="text-[14px] font-bold font-mono text-emerald-800">
              ${formatMoney(factura.valor_pagado)}
            </div>
          </div>
          <div
            className={`px-3 py-2 border ${
              factura.saldo_pendiente > 0
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-neutral-50 border-neutral-200 text-neutral-700'
            }`}
          >
            <div className="text-[10px] font-semibold uppercase">Saldo Por Pagar</div>
            <div className="text-[14px] font-bold font-mono">
              ${formatMoney(factura.saldo_pendiente)}
            </div>
          </div>
        </div>

        {/* Detalle de insumos */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          <div className="text-[12px] font-semibold text-neutral-700">
            Insumos ingresados ({factura.items.length})
          </div>
          <div className="border border-neutral-200 overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="bg-neutral-50 border-b border-neutral-200 text-[10.5px] uppercase text-neutral-600">
                  <th className="py-2 px-3 text-left">Insumo</th>
                  <th className="py-2 px-3 text-left">Subcategoría</th>
                  <th className="py-2 px-3 text-right">Cantidad</th>
                  <th className="py-2 px-3 text-center">Unidad</th>
                  <th className="py-2 px-3 text-right">Costo Unit.</th>
                  <th className="py-2 px-3 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {factura.items.map((it) => (
                  <tr key={it.id} className="hover:bg-neutral-50">
                    <td className="py-2 px-3">
                      <div className="font-semibold text-neutral-900">{it.nombre_insumo}</div>
                      {it.detalle && it.detalle !== it.nombre_insumo && (
                        <div className="text-[11px] text-neutral-500">{it.detalle}</div>
                      )}
                    </td>
                    <td className="py-2 px-3 text-neutral-600">
                      {it.subcategoria_nombre || it.categoria}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">{Number(it.cantidad || 0)}</td>
                    <td className="py-2 px-3 text-center text-neutral-600">{it.unidad}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      ${formatMoney(it.costo_unitario)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-neutral-900">
                      ${formatMoney(it.valor_compra)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-neutral-50 border-t border-neutral-200 font-bold text-[12.5px]">
                  <td colSpan={5} className="py-2 px-3 text-right text-neutral-700">
                    Total Ítems:
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-neutral-950">
                    ${formatMoney(factura.items.reduce((acc, i) => acc + Number(i.valor_compra || 0), 0))}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {factura.observaciones && (
            <div className="text-[11.5px] text-neutral-600 bg-neutral-50 border border-neutral-200 px-3 py-2">
              <b>Observaciones:</b> {factura.observaciones}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-100 cursor-pointer"
          >
            Cerrar
          </button>
          <div className="flex items-center gap-2">
            <Link
              href={`/compras/${factura.id}${qPeriodo}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100"
            >
              <Eye className="w-3.5 h-3.5" />
              Ver Detalle Completo
            </Link>
            <Link
              href={`/compras/${factura.id}/editar${qPeriodo}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800"
            >
              <Edit2 className="w-3.5 h-3.5" />
              Editar Factura
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
