'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Edit2,
  FileText,
  Trash2,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';

export default function FacturaDetallePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Pago inline en página (sin modal)
  const [montoPago, setMontoPago] = useState('');
  const [fechaPago, setFechaPago] = useState(getColombiaDateStr());
  const [medioPago, setMedioPago] = useState('TRANSFERENCIA');
  const [consecutivoCE, setConsecutivoCE] = useState('');
  const [referenciaPago, setReferenciaPago] = useState('');
  const [paying, setPaying] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/compras/${params.id}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Factura no encontrada');
      setData(json);
      setMontoPago(String(Math.round(Number(json.factura?.saldo_pendiente || 0))));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error consultando factura');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleRegistrarPago = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.factura) return;
    const monto = Number(montoPago || 0);
    if (monto <= 0) return;
    setPaying(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/egresos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consecutivo: consecutivoCE.trim() || null,
          fecha_pago: fechaPago,
          proveedor_id: data.proveedor?.id || null,
          proveedor_nombre: data.factura.proveedor,
          medio_pago: medioPago,
          puc_origen_fondos: medioPago === 'EFECTIVO' ? '1105' : '1110',
          referencia_pago: referenciaPago.trim() || null,
          facturas: [{ compra_id: data.factura.id, monto_aplicado: monto }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Error registrando egreso');
      setStatusMsg(`Comprobante de Egreso ${json.comprobante?.consecutivo} registrado correctamente.`);
      setConsecutivoCE('');
      setReferenciaPago('');
      await loadDetail();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error registrando pago');
    } finally {
      setPaying(false);
    }
  };

  const handleDelete = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/compras/${params.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'No se pudo eliminar la factura');
      router.push('/compras');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error eliminando factura');
      setConfirmDelete(false);
    }
  };

  if (loading) return <main className="p-6 text-sm text-zinc-500">Cargando detalle de factura...</main>;
  if (!data?.factura) {
    return (
      <main className="p-6 max-w-4xl mx-auto space-y-3">
        <Link href="/compras" className="text-xs font-bold text-zinc-600 underline">
          ← Volver a Facturas Proveedores
        </Link>
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold text-rose-800">
          {errorMsg || 'Factura no encontrada'}
        </div>
      </main>
    );
  }

  const f = data.factura;
  const items = data.items || [];
  const comprobantes = data.comprobantes || [];

  return (
    <main className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/compras"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a Facturas Proveedores
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/compras/${f.id}/editar`}
            className="px-3.5 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5"
          >
            <Edit2 className="w-3.5 h-3.5" />
            Editar Factura
          </Link>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Eliminar
            </button>
          ) : (
            <div className="flex items-center gap-2 bg-rose-50 border border-rose-300 px-3 py-1.5 rounded-lg">
              <span className="text-xs font-bold text-rose-800">¿Eliminar factura?</span>
              <button
                type="button"
                onClick={handleDelete}
                className="px-2.5 py-1 rounded bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Sí, eliminar
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-xs font-bold text-zinc-600 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">{statusMsg}</div>
      )}

      {/* Cabecera Fiscal y Contable */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="w-5 h-5 text-sky-700" />
              <h1 className="text-xl font-semibold text-zinc-900">Factura {f.numero_factura}</h1>
              {f.consecutivo_causacion && (
                <span className="px-2.5 py-0.5 border border-sky-200 bg-sky-50 text-sky-800 font-mono text-xs font-medium">
                  {f.consecutivo_causacion}
                </span>
              )}
              <span
                className={`px-2.5 py-0.5 rounded text-xs font-bold ${
                  f.estado_pago === 'PAGADO'
                    ? 'bg-emerald-100 text-emerald-800'
                    : f.estado_pago === 'PARCIAL'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-rose-100 text-rose-800'
                }`}
              >
                {f.estado_pago}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-600">
              <span>Fecha: <strong>{f.fecha}</strong></span>
              <span>Tipo Doc: <strong>{f.tipo_documento || 'FACTURA_ELECTRONICA'}</strong></span>
              <span>PUC Causación: <strong>{f.puc_causacion || '6140'}</strong></span>
              <span>PUC Pasivo: <strong>{f.puc_pasivo || '2205'}</strong></span>
            </div>
          </div>

          <div className="text-right">
            {data.proveedor ? (
              <Link
                href={`/proveedores/${data.proveedor.id}`}
                className="inline-flex items-center gap-1.5 text-sm font-extrabold text-indigo-700 hover:underline"
              >
                <Building2 className="w-4 h-4" />
                {f.proveedor}
              </Link>
            ) : (
              <div className="text-sm font-extrabold text-zinc-900">{f.proveedor}</div>
            )}
            <div className="text-xs text-zinc-500">
              {f.categoria} · Origen: {f.origen || 'Manual'}
            </div>
          </div>
        </div>

        {/* Resumen Tributario y Financiero */}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Subtotal Base</div>
            <div className="text-sm font-extrabold text-zinc-900">${formatMoney(f.subtotal_base ?? f.valor_total)}</div>
          </div>
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">IVA / INC</div>
            <div className="text-sm font-extrabold text-zinc-900">${formatMoney(Number(f.valor_iva || 0) + Number(f.valor_inc || 0))}</div>
          </div>
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Retenciones (2365/68)</div>
            <div className="text-sm font-extrabold text-zinc-900">-${formatMoney(Number(f.valor_retefuente || 0) + Number(f.valor_reteica || 0))}</div>
          </div>
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
            <div className="text-[10px] font-bold text-zinc-500 uppercase">Neto a Pagar</div>
            <div className="text-sm font-extrabold text-zinc-950">${formatMoney(f.valor_total)}</div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
            <div className="text-[10px] font-bold text-emerald-700 uppercase">Pagado (CE)</div>
            <div className="text-sm font-extrabold text-emerald-800">${formatMoney(f.valor_pagado)}</div>
          </div>
          <div className={`${f.saldo_pendiente > 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'} border rounded-lg p-2.5`}>
            <div className="text-[10px] font-bold text-zinc-600 uppercase">Saldo CxP</div>
            <div className={`text-sm font-extrabold ${f.saldo_pendiente > 0 ? 'text-rose-800' : 'text-emerald-800'}`}>
              ${formatMoney(f.saldo_pendiente)}
            </div>
          </div>
        </div>

        {f.observaciones && (
          <div className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2">
            <strong>Observaciones:</strong> {f.observaciones}
          </div>
        )}
      </div>

      {/* Tabla Enriquecida de Insumos */}
      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200 text-xs font-extrabold text-zinc-800">
          Insumos / Conceptos Causados en la Factura ({items.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold uppercase text-[10px]">
              <tr>
                <th className="px-4 py-2.5">Insumo (BD)</th>
                <th className="px-3 py-2.5">Detalle Original</th>
                <th className="px-3 py-2.5">Categoría / PUC</th>
                <th className="px-3 py-2.5 text-right">Cantidad</th>
                <th className="px-3 py-2.5 text-center">Unidad</th>
                <th className="px-3 py-2.5 text-right">Costo Unit.</th>
                <th className="px-3 py-2.5 text-right">Ref. Catálogo</th>
                <th className="px-4 py-2.5 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {items.map((it: any) => (
                <tr key={it.id} className="hover:bg-zinc-50">
                  <td className="px-4 py-2.5 font-bold text-zinc-900">{it.nombre_insumo}</td>
                  <td className="px-3 py-2.5 text-zinc-600">{it.detalle || '—'}</td>
                  <td className="px-3 py-2.5 text-zinc-600">
                    {it.categoria} <span className="text-[10px] text-zinc-400">(PUC {it.puc_costo_gasto || '6140'})</span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold">{Number(it.cantidad || 0)}</td>
                  <td className="px-3 py-2.5 text-center">{it.unidad}</td>
                  <td className="px-3 py-2.5 text-right">${formatMoney(it.costo_unitario)}</td>
                  <td className="px-3 py-2.5 text-right text-zinc-500">
                    {it.costo_catalogo_ref ? `$${formatMoney(it.costo_catalogo_ref)}` : '—'}
                    {it.variacion_pct !== null && (
                      <span className={`ml-1 font-bold ${it.variacion_pct > 5 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        ({it.variacion_pct > 0 ? '+' : ''}{it.variacion_pct}%)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-extrabold text-zinc-950">${formatMoney(it.valor_compra)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Comprobantes de Egreso Aplicados + Pago Inline */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-emerald-700" />
            Comprobantes de Egreso Aplicados ({comprobantes.length})
          </h2>
          {f.saldo_pendiente > 0 && (
            <Link
              href={`/compras/egresos/nuevo?compra_id=${f.id}`}
              className="text-xs font-bold text-indigo-700 hover:underline"
            >
              Pagar junto con otras facturas →
            </Link>
          )}
        </div>

        {comprobantes.length > 0 && (
          <div className="border border-zinc-200 rounded-lg divide-y divide-zinc-100">
            {comprobantes.map((ce: any) => (
              <div key={ce.link_id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <Link href={`/compras/egresos/${ce.id}`} className="font-extrabold text-zinc-950 hover:underline">
                    {ce.consecutivo}
                  </Link>
                  <span className="text-zinc-500 ml-2">
                    {ce.fecha_pago} · {ce.medio_pago} {ce.referencia_pago ? `· Ref: ${ce.referencia_pago}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ce.estado === 'ANULADO' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {ce.estado}
                  </span>
                  <span className="font-extrabold text-zinc-950">${formatMoney(ce.monto_aplicado)}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {f.saldo_pendiente > 0 && (
          <form onSubmit={handleRegistrarPago} className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3">
            <div className="text-xs font-extrabold text-zinc-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Registrar Pago / Emitir Comprobante de Egreso en esta Factura
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Valor a Pagar *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={montoPago}
                  onChange={(e) => setMontoPago(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Fecha Pago</label>
                <input
                  type="date"
                  value={fechaPago}
                  onChange={(e) => setFechaPago(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Medio de Pago</label>
                <select
                  value={medioPago}
                  onChange={(e) => setMedioPago(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                >
                  <option value="TRANSFERENCIA">Transferencia / Banco (1110)</option>
                  <option value="EFECTIVO">Efectivo / Caja (1105)</option>
                  <option value="CHEQUE">Cheque (1110)</option>
                  <option value="CONSIGNACION">Consignación (1110)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">N° CE (Opcional)</label>
                <input
                  type="text"
                  value={consecutivoCE}
                  onChange={(e) => setConsecutivoCE(e.target.value)}
                  placeholder="Auto CE-XXXX"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Referencia / Cheque</label>
                <input
                  type="text"
                  value={referenciaPago}
                  onChange={(e) => setReferenciaPago(e.target.value)}
                  placeholder="Ref. / Banco"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={paying}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {paying ? 'Registrando...' : 'Emitir Comprobante de Egreso'}
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
