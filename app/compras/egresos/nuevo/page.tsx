'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, CreditCard } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';

function NuevoEgresoContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialProvId = searchParams.get('proveedor_id') || '';
  const initialCompraId = searchParams.get('compra_id') || '';

  const [proveedores, setProveedores] = useState<any[]>([]);
  const [selectedProvId, setSelectedProvId] = useState(initialProvId);
  const [selectedMap, setSelectedMap] = useState<Record<string, number>>({});
  const [fechaPago, setFechaPago] = useState(getColombiaDateStr());
  const [consecutivo, setConsecutivo] = useState('');
  const [medioPago, setMedioPago] = useState('TRANSFERENCIA');
  const [bancoCuenta, setBancoCuenta] = useState('');
  const [referenciaPago, setReferenciaPago] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/proveedores', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        const list = json.proveedores || [];
        setProveedores(list);
        if (initialCompraId) {
          for (const p of list) {
            const found = (p.facturas || []).find((f: any) => f.id === initialCompraId);
            if (found) {
              setSelectedProvId(p.id);
              setSelectedMap({ [found.id]: Number(found.saldo_pendiente || 0) });
              break;
            }
          }
        }
      })
      .catch(() => {});
  }, [initialCompraId]);

  const proveedoresConSaldo = useMemo(
    () => proveedores.filter((p) => p.saldo_pendiente > 0 || p.id === selectedProvId),
    [proveedores, selectedProvId]
  );

  const activeProv = useMemo(
    () => proveedores.find((p) => p.id === selectedProvId) || null,
    [proveedores, selectedProvId]
  );

  const facturasPendientes = useMemo(
    () => (activeProv?.facturas || []).filter((f: any) => f.saldo_pendiente > 0),
    [activeProv]
  );

  const totalEgreso = useMemo(
    () => Object.values(selectedMap).reduce((a, v) => a + Number(v || 0), 0),
    [selectedMap]
  );

  const toggleFactura = (f: any) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[f.id] !== undefined) delete next[f.id];
      else next[f.id] = Number(f.saldo_pendiente || 0);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const facturasPayload = Object.entries(selectedMap)
      .filter(([, monto]) => Number(monto) > 0)
      .map(([compra_id, monto_aplicado]) => ({ compra_id, monto_aplicado: Number(monto_aplicado) }));

    if (!activeProv || facturasPayload.length === 0) {
      setErrorMsg('Selecciona un proveedor y al menos una factura con valor a pagar.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/egresos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consecutivo: consecutivo.trim() || null,
          fecha_pago: fechaPago,
          proveedor_id: activeProv.id,
          proveedor_nombre: activeProv.nombre,
          medio_pago: medioPago,
          puc_origen_fondos: medioPago === 'EFECTIVO' ? '1105' : '1110',
          banco_cuenta: bancoCuenta.trim() || activeProv.banco || null,
          referencia_pago: referenciaPago.trim() || null,
          observaciones: observaciones.trim() || null,
          facturas: facturasPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Error registrando comprobante');
      router.push(`/compras/egresos/${json.comprobante.id}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error registrando comprobante');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="p-4 sm:p-6 max-w-5xl mx-auto space-y-4">
      <Link href="/compras" className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950">
        <ArrowLeft className="w-4 h-4" />
        Volver a Facturas Proveedores
      </Link>

      <form onSubmit={handleSubmit} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
        <div className="border-b border-zinc-200 pb-3">
          <h1 className="text-lg font-extrabold text-zinc-950 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-emerald-700" />
            Emitir Comprobante de Egreso (CE)
          </h1>
          <p className="text-xs text-zinc-500">
            Cancela o abona una o varias facturas de un proveedor en un mismo comprobante contable.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
        )}

        <div>
          <label className="block text-xs font-bold text-zinc-700 mb-1">1. Seleccionar Proveedor *</label>
          <select
            required
            value={selectedProvId}
            onChange={(e) => {
              setSelectedProvId(e.target.value);
              setSelectedMap({});
            }}
            className="w-full px-3 py-2.5 border border-zinc-300 rounded-lg text-sm bg-white font-semibold"
          >
            <option value="">-- Elige un proveedor con saldo pendiente --</option>
            {proveedoresConSaldo.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre} — Saldo CxP: ${formatMoney(p.saldo_pendiente)}
              </option>
            ))}
          </select>
          {activeProv?.banco && (
            <p className="text-[11px] text-zinc-500 mt-1">
              Cuenta registrada: {activeProv.banco} ({activeProv.tipo_cuenta || 'Cuenta'}) {activeProv.numero_cuenta || ''}
            </p>
          )}
        </div>

        {activeProv && (
          <div className="space-y-2">
            <div className="text-xs font-bold text-zinc-700">
              2. Facturas Pendientes / Parciales ({facturasPendientes.length})
            </div>
            {facturasPendientes.length === 0 ? (
              <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                Este proveedor está al día (sin saldos pendientes).
              </div>
            ) : (
              <div className="border border-zinc-200 rounded-lg divide-y divide-zinc-100">
                {facturasPendientes.map((f: any) => {
                  const checked = selectedMap[f.id] !== undefined;
                  return (
                    <div key={f.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input type="checkbox" checked={checked} onChange={() => toggleFactura(f)} />
                        <div>
                          <span className="font-extrabold text-zinc-900">{f.numero_factura}</span>
                          <span className="text-zinc-500 ml-2">{f.fecha} · Saldo: ${formatMoney(f.saldo_pendiente)}</span>
                        </div>
                      </label>
                      {checked && (
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-zinc-500">Abono ($):</span>
                          <input
                            type="number"
                            step="0.01"
                            max={f.saldo_pendiente + 1}
                            value={selectedMap[f.id]}
                            onChange={(e) =>
                              setSelectedMap((prev) => ({ ...prev, [f.id]: Number(e.target.value || 0) }))
                            }
                            className="w-32 px-2.5 py-1 border border-zinc-300 rounded text-xs font-bold text-right"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-zinc-100">
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Fecha de Pago</label>
            <input type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">N° Comprobante (Opcional)</label>
            <input type="text" value={consecutivo} onChange={(e) => setConsecutivo(e.target.value)} placeholder="Auto CE-XXXX" className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Medio de Pago</label>
            <select value={medioPago} onChange={(e) => setMedioPago(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white">
              <option value="TRANSFERENCIA">Transferencia Bancaria (1110)</option>
              <option value="EFECTIVO">Efectivo Caja (1105)</option>
              <option value="CHEQUE">Cheque (1110)</option>
              <option value="CONSIGNACION">Consignación (1110)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Banco / Referencia</label>
            <input type="text" value={referenciaPago} onChange={(e) => setReferenciaPago(e.target.value)} placeholder="Cheque # / Ref." className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Cuenta Origen</label>
            <input type="text" value={bancoCuenta} onChange={(e) => setBancoCuenta(e.target.value)} placeholder="BBVA / Bancolombia / Caja Principal" className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Observaciones</label>
            <input type="text" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between pt-3 border-t border-zinc-200">
          <div className="text-base font-extrabold text-zinc-950">
            Total Comprobante de Egreso: <span className="text-emerald-700">${formatMoney(totalEgreso)}</span>
          </div>
          <button
            type="submit"
            disabled={saving || totalEgreso <= 0}
            className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? 'Emitiendo...' : 'Emitir Comprobante de Egreso'}
          </button>
        </div>
      </form>
    </main>
  );
}

export default function NuevoEgresoPage() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-zinc-500">Cargando...</main>}>
      <NuevoEgresoContent />
    </Suspense>
  );
}
