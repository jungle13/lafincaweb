'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, CreditCard, Search, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { posFetch } from '@/lib/posApiClient';

interface FacturaPendiente {
  id: string;
  fecha: string;
  numero_factura: string;
  consecutivo_causacion?: string | null;
  proveedor: string;
  valor_total: number;
  valor_pagado: number;
  saldo_pendiente: number;
  estado_pago: string;
}

interface ProveedorCxP {
  id: string;
  nombre: string;
  nit_cc?: string | null;
  saldoPendiente: number;
  facturasPendientesCount: number;
}

export default function NuevoComprobanteEgresoPage() {
  const router = useRouter();
  const [proveedores, setProveedores] = useState<ProveedorCxP[]>([]);
  const [facturasPendientes, setFacturasPendientes] = useState<FacturaPendiente[]>([]);
  const [nextCe, setNextCe] = useState('CE-XXXX');
  const [loading, setLoading] = useState(true);

  const [smartSearch, setSmartSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedProveedor, setSelectedProveedor] = useState<string>('');
  const [selectedFacturas, setSelectedFacturas] = useState<Record<string, number>>({});

  const [fechaPago, setFechaPago] = useState(() => getColombiaDateStr());
  const [medioPago, setMedioPago] = useState<'TRANSFERENCIA' | 'EFECTIVO' | 'OTRO'>('TRANSFERENCIA');
  const [bancoCuenta, setBancoCuenta] = useState('');
  const [referenciaPago, setReferenciaPago] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      posFetch('/api/proveedores', { cache: 'no-store' }).then((r) => r.json()),
      posFetch('/api/egresos?action=NEXT_CONSECUTIVO', { cache: 'no-store' }).then((r) => r.json()),
    ])
      .then(([provJson, ceJson]) => {
        if (ceJson?.consecutivo) setNextCe(ceJson.consecutivo);
        const provs = Array.isArray(provJson?.proveedores) ? provJson.proveedores : [];
        const pend = Array.isArray(provJson?.facturasPendientes)
          ? provJson.facturasPendientes
          : [];
        setProveedores(provs.filter((p: ProveedorCxP) => Number(p.saldoPendiente || 0) > 0));
        setFacturasPendientes(pend);
      })
      .finally(() => setLoading(false));
  }, []);

  const searchResults = useMemo(() => {
    const q = smartSearch.trim().toLowerCase();
    const provMatches = proveedores
      .filter(
        (p) =>
          !q ||
          p.nombre.toLowerCase().includes(q) ||
          (p.nit_cc && p.nit_cc.toLowerCase().includes(q))
      )
      .slice(0, 10)
      .map((p) => ({ type: 'PROVEEDOR' as const, proveedor: p }));

    const facMatches = q
      ? facturasPendientes
          .filter(
            (f) =>
              f.numero_factura.toLowerCase().includes(q) ||
              (f.consecutivo_causacion && f.consecutivo_causacion.toLowerCase().includes(q))
          )
          .slice(0, 10)
          .map((f) => ({ type: 'FACTURA' as const, factura: f }))
      : [];

    return [...facMatches, ...provMatches];
  }, [smartSearch, proveedores, facturasPendientes]);

  const facturasDelProveedor = useMemo(() => {
    if (!selectedProveedor) return [];
    return facturasPendientes.filter(
      (f) => f.proveedor.toLowerCase() === selectedProveedor.toLowerCase() && f.saldo_pendiente > 0
    );
  }, [facturasPendientes, selectedProveedor]);

  const totalEgreso = useMemo(
    () => Object.values(selectedFacturas).reduce((acc, v) => acc + Number(v || 0), 0),
    [selectedFacturas]
  );

  const selectProveedorAndOptionalFactura = (provNombre: string, facturaToSelect?: FacturaPendiente) => {
    setSelectedProveedor(provNombre);
    setSmartSearch(provNombre);
    setShowDropdown(false);
    if (facturaToSelect) {
      setSelectedFacturas({ [facturaToSelect.id]: facturaToSelect.saldo_pendiente });
    } else {
      setSelectedFacturas({});
    }
  };

  const toggleFactura = (f: FacturaPendiente) => {
    setSelectedFacturas((prev) => {
      const next = { ...prev };
      if (next[f.id] !== undefined) {
        delete next[f.id];
      } else {
        next[f.id] = f.saldo_pendiente;
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProveedor || totalEgreso <= 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const items = Object.entries(selectedFacturas)
        .filter(([, monto]) => Number(monto) > 0)
        .map(([compra_id, monto_abono]) => ({ compra_id, monto_abono }));

      const res = await posFetch('/api/egresos/lote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha_pago: fechaPago,
          medio_pago: medioPago,
          banco_cuenta: bancoCuenta.trim() || null,
          referencia_pago: referenciaPago.trim() || null,
          observaciones: observaciones.trim() || null,
          items,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error emitiendo comprobante');
      router.push(`/compras?periodo=per-${fechaPago.slice(0, 7)}`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error registrando egreso');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-900 py-6 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-4">
        <Link
          href="/compras"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-neutral-600 hover:text-neutral-950"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a Facturas Proveedores
        </Link>

        <form onSubmit={handleSubmit} className="bg-white border border-neutral-200 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-200">
            <div className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-700" />
              <h1 className="text-[18px] font-bold">Emitir Comprobante de Egreso</h1>
            </div>
            <span className="px-2.5 py-1 text-[12px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
              Auto: {nextCe}
            </span>
          </div>

          {/* Buscador Unificado por Proveedor o N° de Factura */}
          <div className="relative">
            <label className="block text-[11.5px] font-semibold text-neutral-700 mb-1">
              Buscar Proveedor o N° de Factura *
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={smartSearch}
                onFocus={() => setShowDropdown(true)}
                onChange={(e) => {
                  setSmartSearch(e.target.value);
                  setShowDropdown(true);
                }}
                placeholder={loading ? 'Cargando cartera...' : 'Escribe proveedor, NIT o número de factura (ej. VC265046)...'}
                className="w-full h-10 pl-9 pr-8 text-[13px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
              {smartSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSmartSearch('');
                    setSelectedProveedor('');
                    setSelectedFacturas({});
                    setShowDropdown(true);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {showDropdown && searchResults.length > 0 && (
              <div className="absolute z-40 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-neutral-300 shadow-xl divide-y divide-neutral-100">
                {searchResults.map((res, idx) =>
                  res.type === 'FACTURA' ? (
                    <button
                      key={`f-${res.factura.id}-${idx}`}
                      type="button"
                      onClick={() => selectProveedorAndOptionalFactura(res.factura.proveedor, res.factura)}
                      className="w-full px-3 py-2 text-left hover:bg-neutral-50 flex items-center justify-between text-[12.5px]"
                    >
                      <div>
                        <span className="font-bold text-neutral-900">{res.factura.numero_factura}</span>{' '}
                        <span className="text-neutral-600">· {res.factura.proveedor}</span>
                        <div className="text-[11px] text-neutral-400">{res.factura.fecha}</div>
                      </div>
                      <span className="font-mono font-semibold text-amber-700">
                        Saldo: ${formatMoney(res.factura.saldo_pendiente)}
                      </span>
                    </button>
                  ) : (
                    <button
                      key={`p-${res.proveedor.id}-${idx}`}
                      type="button"
                      onClick={() => selectProveedorAndOptionalFactura(res.proveedor.nombre)}
                      className="w-full px-3 py-2 text-left hover:bg-neutral-50 flex items-center justify-between text-[12.5px]"
                    >
                      <div>
                        <div className="font-bold text-neutral-900">{res.proveedor.nombre}</div>
                        <div className="text-[11px] text-neutral-500">
                          {res.proveedor.facturasPendientesCount} factura(s) pendiente(s)
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-neutral-800">
                        ${formatMoney(res.proveedor.saldoPendiente)}
                      </span>
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {/* Facturas Pendientes del Proveedor Seleccionado */}
          {selectedProveedor && (
            <div className="space-y-2">
              <div className="text-[11.5px] font-semibold text-neutral-700">
                Facturas Pendientes de {selectedProveedor} ({facturasDelProveedor.length})
              </div>
              <div className="border border-neutral-200 divide-y divide-neutral-100">
                {facturasDelProveedor.length === 0 ? (
                  <div className="p-3 text-[12px] text-neutral-500">
                    Este proveedor no tiene facturas pendientes.
                  </div>
                ) : (
                  facturasDelProveedor.map((f) => {
                    const checked = selectedFacturas[f.id] !== undefined;
                    const montoActual = selectedFacturas[f.id] ?? f.saldo_pendiente;
                    const restante = Math.max(0, f.saldo_pendiente - (checked ? montoActual : 0));
                    return (
                      <div key={f.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFactura(f)}
                          />
                          <div>
                            <div className="text-[13px] font-bold text-neutral-900">
                              {f.numero_factura}
                            </div>
                            <div className="text-[11.5px] text-neutral-500">
                              {f.fecha} · Saldo: ${formatMoney(f.saldo_pendiente)}
                            </div>
                          </div>
                        </label>

                        {checked && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedFacturas((p) => ({ ...p, [f.id]: f.saldo_pendiente }))
                              }
                              className={`px-2 py-1 text-[11px] font-semibold border ${
                                montoActual === f.saldo_pendiente
                                  ? 'bg-neutral-900 text-white border-neutral-900'
                                  : 'bg-white text-neutral-700 border-neutral-300'
                              }`}
                            >
                              Total
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={f.saldo_pendiente}
                              value={montoActual}
                              onChange={(e) =>
                                setSelectedFacturas((p) => ({
                                  ...p,
                                  [f.id]: Math.min(
                                    f.saldo_pendiente,
                                    Math.max(0, Number(e.target.value) || 0)
                                  ),
                                }))
                              }
                              className="w-32 h-8 px-2 text-right font-mono text-[12.5px] border border-neutral-300"
                            />
                            <span className="text-[11px] text-neutral-500 w-24 text-right font-mono">
                              Resta: ${formatMoney(restante)}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Datos de Pago */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Fecha de Pago</label>
              <input
                type="date"
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Medio de Pago</label>
              <select
                value={medioPago}
                onChange={(e) => setMedioPago(e.target.value as 'TRANSFERENCIA' | 'EFECTIVO' | 'OTRO')}
                className="w-full h-9 px-2 text-[13px] border border-neutral-300 bg-white"
              >
                <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                <option value="EFECTIVO">Efectivo / Caja</option>
                <option value="OTRO">Cheque / Otro</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Cuenta / Banco</label>
              <input
                type="text"
                value={bancoCuenta}
                onChange={(e) => setBancoCuenta(e.target.value)}
                placeholder="Ej. Bancolombia / Caja Principal"
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Referencia / Observación</label>
              <input
                type="text"
                value={referenciaPago}
                onChange={(e) => {
                  setReferenciaPago(e.target.value);
                  setObservaciones(e.target.value);
                }}
                placeholder="Opcional..."
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-[12px]">
              {errorMsg}
            </div>
          )}

          <div className="pt-3 border-t border-neutral-200 flex items-center justify-between">
            <div>
              <span className="text-[12px] text-neutral-500">Total Comprobante de Egreso: </span>
              <span className="text-[18px] font-bold font-mono text-emerald-700">
                ${formatMoney(totalEgreso)}
              </span>
            </div>

            <button
              type="submit"
              disabled={totalEgreso <= 0 || saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 text-white text-[13px] font-semibold hover:bg-emerald-700 disabled:opacity-40"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Emitiendo...' : 'Emitir Comprobante de Egreso'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
