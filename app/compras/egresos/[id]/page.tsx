'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Ban, Printer } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getCachedCompanyDisplayName } from '@/lib/empresaConfig';

export default function ComprobanteEgresoDetallePage() {
  const params = useParams<{ id: string }>();
  const [ce, setCe] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showVoid, setShowVoid] = useState(false);
  const [motivoVoid, setMotivoVoid] = useState('');
  const [voiding, setVoiding] = useState(false);

  const loadCe = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/egresos/${params.id}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Comprobante no encontrado');
      setCe(json.comprobante);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error cargando comprobante');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    loadCe();
  }, [loadCe]);

  const handleAnular = async (e: React.FormEvent) => {
    e.preventDefault();
    setVoiding(true);
    try {
      const res = await fetch(`/api/egresos/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo: motivoVoid.trim() || 'Anulado por administrador' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'No se pudo anular');
      setShowVoid(false);
      await loadCe();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error anulando comprobante');
    } finally {
      setVoiding(false);
    }
  };

  if (loading) return <main className="p-6 text-sm text-zinc-500">Cargando Comprobante de Egreso...</main>;
  if (!ce) return <main className="p-6 text-sm text-rose-700">{errorMsg || 'No encontrado'}</main>;

  return (
    <main className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href="/compras" className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950">
          <ArrowLeft className="w-4 h-4" />
          Volver a Facturas Proveedores
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" /> Imprimir
          </button>
          {ce.estado === 'ACTIVO' && (
            <button
              type="button"
              onClick={() => setShowVoid(true)}
              className="px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Ban className="w-4 h-4" /> Anular CE
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
      )}

      {showVoid && (
        <form onSubmit={handleAnular} className="bg-rose-50 border border-rose-200 rounded-xl p-4 space-y-2 print:hidden">
          <div className="text-xs font-extrabold text-rose-900">
            Anular {ce.consecutivo} (esto revertirá el saldo pendiente en las facturas vinculadas)
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              required
              value={motivoVoid}
              onChange={(e) => setMotivoVoid(e.target.value)}
              placeholder="Motivo de anulación..."
              className="flex-1 px-3 py-1.5 border border-rose-300 rounded-lg text-xs bg-white"
            />
            <button type="submit" disabled={voiding} className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer">
              {voiding ? 'Anulando...' : 'Confirmar Anulación'}
            </button>
            <button type="button" onClick={() => setShowVoid(false)} className="px-3 py-1.5 text-xs font-bold text-zinc-600 cursor-pointer">
              Cancelar
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-zinc-300 rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between border-b border-zinc-200 pb-4">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              {getCachedCompanyDisplayName()}
            </div>
            <h1 className="text-xl font-extrabold text-zinc-950">Comprobante de Egreso {ce.consecutivo}</h1>
            <div className="text-xs text-zinc-600 mt-1">
              Fecha Pago: <strong>{ce.fecha_pago}</strong> · Medio: <strong>{ce.medio_pago}</strong>
              {ce.referencia_pago ? ` · Ref: ${ce.referencia_pago}` : ''}
            </div>
          </div>
          <div className="text-right">
            <span className={`px-2.5 py-1 rounded text-xs font-bold ${ce.estado === 'ANULADO' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
              {ce.estado}
            </span>
            <div className="text-2xl font-extrabold text-zinc-950 mt-2">${formatMoney(ce.valor_total)}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <span className="text-zinc-500 font-bold uppercase text-[10px]">Pagado a (Beneficiario)</span>
            <div className="font-extrabold text-zinc-900 text-sm">{ce.proveedor_nombre}</div>
          </div>
          <div>
            <span className="text-zinc-500 font-bold uppercase text-[10px]">Origen de Fondos (PUC)</span>
            <div className="font-bold text-zinc-800">
              PUC {ce.puc_origen_fondos || '1110'} {ce.banco_cuenta ? `— ${ce.banco_cuenta}` : ''}
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-xs font-extrabold uppercase text-zinc-500 mb-2">Facturas Aplicadas</h2>
          <table className="w-full text-xs text-left border border-zinc-200">
            <thead className="bg-zinc-50 border-b border-zinc-200 font-bold text-zinc-700">
              <tr>
                <th className="px-3 py-2">N° Factura</th>
                <th className="px-3 py-2">Fecha Factura</th>
                <th className="px-3 py-2">Cuenta Pasivo (PUC)</th>
                <th className="px-3 py-2 text-right">Valor Aplicado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {(ce.facturas || []).map((l: any) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 font-bold">
                    <Link href={`/compras/${l.compra_id}`} className="text-sky-700 hover:underline">
                      {l.compra?.numero_factura || l.compra_id}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{l.compra?.fecha || '—'}</td>
                  <td className="px-3 py-2">PUC {l.puc_pasivo_debitado}</td>
                  <td className="px-3 py-2 text-right font-extrabold">${formatMoney(l.monto_aplicado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Asiento Contable de Partida Doble */}
        <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3">
          <div className="text-[10.5px] font-extrabold uppercase text-zinc-500 mb-1.5">
            Contabilización Automática (PUC 4 Dígitos)
          </div>
          <div className="grid grid-cols-3 text-xs font-semibold text-zinc-700 py-0.5">
            <span>PUC {(ce.facturas?.[0]?.puc_pasivo_debitado) || '2205'} (CxP Proveedores)</span>
            <span className="text-right">Débito: ${formatMoney(ce.valor_total)}</span>
            <span className="text-right">Crédito: $0</span>
          </div>
          <div className="grid grid-cols-3 text-xs font-semibold text-zinc-700 py-0.5">
            <span>PUC {ce.puc_origen_fondos || '1110'} ({ce.puc_origen_fondos === '1105' ? 'Caja' : 'Bancos'})</span>
            <span className="text-right">Débito: $0</span>
            <span className="text-right">Crédito: ${formatMoney(ce.valor_total)}</span>
          </div>
        </div>
      </div>
    </main>
  );
}
