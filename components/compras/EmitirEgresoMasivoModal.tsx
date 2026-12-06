'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CreditCard, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { posFetch } from '@/lib/posApiClient';
import type { CompraFacturaGroup } from '@/services/comprasService';

interface EmitirEgresoMasivoModalProps {
  isOpen: boolean;
  onClose: () => void;
  facturas: CompraFacturaGroup[];
  onSuccess: () => void;
}

export default function EmitirEgresoMasivoModal({
  isOpen,
  onClose,
  facturas,
  onSuccess,
}: EmitirEgresoMasivoModalProps) {
  const [nextCe, setNextCe] = useState('CE-XXXX');
  const [fechaPago, setFechaPago] = useState(() => new Date().toISOString().slice(0, 10));
  const [medioPago, setMedioPago] = useState<'TRANSFERENCIA' | 'EFECTIVO' | 'OTRO'>('TRANSFERENCIA');
  const [bancoCuenta, setBancoCuenta] = useState('');
  const [referencia, setReferencia] = useState('');
  const [montos, setMontos] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const facturasConSaldo = useMemo(
    () => facturas.filter((f) => f.saldo_pendiente > 0),
    [facturas]
  );

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    const initial: Record<string, number> = {};
    for (const f of facturasConSaldo) {
      initial[f.id] = f.saldo_pendiente;
    }
    setMontos(initial);
    posFetch('/api/egresos?action=NEXT_CONSECUTIVO', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j?.consecutivo) setNextCe(j.consecutivo);
      })
      .catch(() => {});
  }, [isOpen, facturasConSaldo]);

  if (!isOpen) return null;

  const totalAPagar = facturasConSaldo.reduce((acc, f) => acc + Number(montos[f.id] || 0), 0);
  const proveedoresUnicos = Array.from(new Set(facturasConSaldo.map((f) => f.proveedor)));

  const handleConfirm = async () => {
    if (totalAPagar <= 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const items = facturasConSaldo
        .map((f) => ({ compra_id: f.id, monto_abono: Number(montos[f.id] || 0) }))
        .filter((i) => i.monto_abono > 0);

      const res = await posFetch('/api/egresos/lote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha_pago: fechaPago,
          medio_pago: medioPago,
          banco_cuenta: bancoCuenta.trim() || null,
          referencia_pago: referencia.trim() || null,
          items,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error emitiendo egresos');
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error generando comprobante');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white border border-neutral-300 w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-emerald-700" />
            <h2 className="text-[15px] font-bold text-neutral-900">
              Generar Comprobante de Egreso ({proveedoresUnicos.length > 1 ? `Desde ${nextCe}` : nextCe})
            </h2>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-neutral-500 hover:text-neutral-900">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Fecha de Pago</label>
              <input
                type="date"
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
                className="w-full h-9 px-2.5 text-[12.5px] border border-neutral-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Medio de Pago</label>
              <select
                value={medioPago}
                onChange={(e) => setMedioPago(e.target.value as 'TRANSFERENCIA' | 'EFECTIVO' | 'OTRO')}
                className="w-full h-9 px-2 text-[12.5px] border border-neutral-300 bg-white"
              >
                <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                <option value="EFECTIVO">Efectivo / Caja</option>
                <option value="OTRO">Cheque / Otro</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Banco / Referencia</label>
              <input
                type="text"
                value={bancoCuenta}
                onChange={(e) => setBancoCuenta(e.target.value)}
                placeholder="Ej. Bancolombia / Ref"
                className="w-full h-9 px-2.5 text-[12.5px] border border-neutral-300"
              />
            </div>
          </div>

          <div className="border border-neutral-200 divide-y divide-neutral-100">
            {facturasConSaldo.map((f) => (
              <div key={f.id} className="px-3 py-2 flex items-center justify-between gap-3 text-[12.5px]">
                <div className="min-w-0">
                  <div className="font-semibold text-neutral-900 truncate">
                    {f.numero_factura} · {f.proveedor}
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    {f.fecha} · Saldo pendiente: ${formatMoney(f.saldo_pendiente)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={0}
                    max={f.saldo_pendiente}
                    value={montos[f.id] ?? f.saldo_pendiente}
                    onChange={(e) =>
                      setMontos((prev) => ({
                        ...prev,
                        [f.id]: Math.min(f.saldo_pendiente, Math.max(0, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-32 h-8 px-2 text-right font-mono border border-neutral-300"
                  />
                </div>
              </div>
            ))}
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-[12px]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <div className="text-[13px] font-bold">
            Total Egreso: <span className="text-emerald-700 font-mono">${formatMoney(totalAPagar)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-[12.5px] font-semibold border border-neutral-300 bg-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={totalAPagar <= 0 || saving}
              onClick={handleConfirm}
              className="px-4 py-1.5 text-[12.5px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {saving ? 'Generando...' : 'Emitir Comprobante(s)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
