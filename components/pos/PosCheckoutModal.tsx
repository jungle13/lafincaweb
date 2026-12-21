'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { openCashDrawer } from '@/lib/posHardwareBridge';
import { normalizePhoneDigits, normalizeSearchText, searchPosClientes, type PosClienteLike } from '@/lib/posClientesUtils';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { useElianaNavLayer } from '@/components/ui/ElianaModalScope';
import type { ClienteCreditoResumen, OperarioPos, PosCliente, PosOrden, PosOrdenItem, PosOrdenPago, ProductoVenta } from './types';

export interface CheckoutReturnDraft {
  ordenId: string;
  consecutivo?: string | null;
  metodoPago?: string;
  mixtoEfectivo?: number;
  mixtoDatafono?: number;
  mixtoTransferencia?: number;
  mixtoCredito?: number;
  descuentoValor?: number;
  propinaValor?: number;
}

export type CheckoutMode = 'VENTA_ORDEN' | 'ABONO_CARTERA';
export type AbonoPaymentMethod = 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'MIXTO';
export type AbonoLegMethod = 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA';

export interface AbonoPagoLeg {
  metodo_pago: AbonoLegMethod;
  monto: number;
}

export interface ConfirmarAbonoPayload {
  monto_abono: number;
  metodo_pago: AbonoPaymentMethod;
  pagos_abono: AbonoPagoLeg[];
  efectivo_recibido: number;
  cambio_entregado: number;
  nota: string;
}

/**
 * Devuelve únicamente los métodos de pago permitidos según el modo del modal.
 * En modo ABONO_CARTERA quedan bloqueados CREDITO y CONSUMO_INTERNO.
 */
export function getAllowedCheckoutMethods(
  checkoutMode: CheckoutMode = 'VENTA_ORDEN'
): Array<'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' | 'CONSUMO_INTERNO'> {
  if (checkoutMode === 'ABONO_CARTERA') {
    return ['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'MIXTO'];
  }
  return ['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'CREDITO', 'MIXTO', 'CONSUMO_INTERNO'];
}

/**
 * Valida y normaliza un abono de cartera en modo MIXTO.
 * Prohibido incluir patas de CREDITO o CONSUMO_INTERNO.
 */
export function validateAbonoMixto(
  pagos: Array<{ metodo_pago: string; monto: number }>,
  montoAbonoObjetivo: number
): { ok: boolean; error?: string; legs: AbonoPagoLeg[]; totalLegs: number } {
  const allowed = new Set<string>(['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA']);
  const objetivo = Math.max(0, Math.round(Number(montoAbonoObjetivo || 0)));
  if (objetivo <= 0) {
    return { ok: false, error: 'El monto a abonar debe ser mayor a $0.', legs: [], totalLegs: 0 };
  }
  const legs: AbonoPagoLeg[] = [];
  for (const p of pagos) {
    const method = String(p?.metodo_pago || '').trim().toUpperCase();
    const monto = Math.max(0, Math.round(Number(p?.monto || 0)));
    if (!allowed.has(method)) {
      return {
        ok: false,
        error: `Método no permitido en abono de cartera: ${method}.`,
        legs: [],
        totalLegs: 0,
      };
    }
    if (monto > 0) {
      legs.push({ metodo_pago: method as AbonoLegMethod, monto });
    }
  }
  const totalLegs = legs.reduce((acc, l) => acc + l.monto, 0);
  if (legs.length === 0) {
    return { ok: false, error: 'Ingresa al menos un valor positivo.', legs: [], totalLegs: 0 };
  }
  if (totalLegs !== objetivo) {
    return {
      ok: false,
      error: `La suma de los pagos (${formatMoney(totalLegs)}) debe coincidir exactamente con el abono (${formatMoney(objetivo)}).`,
      legs,
      totalLegs,
    };
  }
  return { ok: true, legs, totalLegs };
}

/**
 * Valida que toda factura con cargo a crédito (> $0) tenga un nombre de cliente no vacío.
 */
export function validateCreditCheckoutClient(
  pagoCredito: number,
  clienteNombre: string
): { ok: boolean; error?: string; cleanName: string } {
  const cleanName = String(clienteNombre || '').trim();
  if (Number(pagoCredito || 0) > 0 && cleanName === '') {
    return {
      ok: false,
      error: 'Debes indicar el nombre del cliente para registrar el cargo a crédito.',
      cleanName: '',
    };
  }
  return { ok: true, cleanName };
}

export const STRICT_CREDIT_CLIENT_ERROR =
  'Selecciona un cliente registrado para habilitar crédito';

/**
 * Validación antifraude estricta WP-F4-06:
 * - Si pagoCredito > 0 o metodoPago === 'CREDITO' o existe pago parcial en CREDITO (y no es CONSUMO_INTERNO):
 *   exige clienteId válido correspondiente a una ficha registrada con activo !== false.
 * - Las ventas de contado (EFECTIVO, DATAFONO, TRANSFERENCIA, CONSUMO_INTERNO) permiten clienteId = null.
 */
export function validateStrictCreditCheckoutClient(params: {
  metodoPago?: string;
  pagoCredito: number;
  hasCreditInRegistered?: boolean;
  clienteId?: string | null;
  clientes: ReadonlyArray<PosClienteLike>;
}): {
  ok: boolean;
  code?: 'CREDIT_REGISTERED_CLIENT_REQUIRED';
  error?: string;
  cliente: PosClienteLike | null;
} {
  const metodoUp = String(params.metodoPago || '').trim().toUpperCase();
  const isConsumo = metodoUp === 'CONSUMO_INTERNO';
  const requires =
    !isConsumo &&
    (metodoUp === 'CREDITO' ||
      Number(params.pagoCredito || 0) > 0 ||
      Boolean(params.hasCreditInRegistered));

  if (!requires) {
    return { ok: true, cliente: null };
  }

  const cleanId = String(params.clienteId || '').trim();
  if (!cleanId) {
    return {
      ok: false,
      code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
      error: STRICT_CREDIT_CLIENT_ERROR,
      cliente: null,
    };
  }

  const found = (params.clientes || []).find(
    (c) => c && String(c.id).trim() === cleanId && c.activo !== false
  );
  if (!found) {
    return {
      ok: false,
      code: 'CREDIT_REGISTERED_CLIENT_REQUIRED',
      error: STRICT_CREDIT_CLIENT_ERROR,
      cliente: null,
    };
  }

  return { ok: true, cliente: found };
}

interface PosCheckoutModalProps {
  checkoutMode?: CheckoutMode;
  abonoSaldoRestante?: number;
  abonoClienteNombre?: string;
  abonoClienteTelefono?: string;
  abonoConsecutivo?: string;
  onConfirmarAbono?: (payload: ConfirmarAbonoPayload) => Promise<void>;
  ordenActiva: PosOrden;
  itemsActivos: PosOrdenItem[];
  productos?: ProductoVenta[];
  operarios: OperarioPos[];
  creditosClientes: ClienteCreditoResumen[];
  clientes?: PosCliente[];
  preselectedCreditClient?: PosCliente | null;
  checkoutDraft?: CheckoutReturnDraft | null;
  onNavigateCreateClientForCheckout?: (options: {
    initialQuery?: string;
    checkoutDraft: CheckoutReturnDraft;
  }) => void;
  onClearPreselectedCreditClient?: () => void;
  habilitaPropinas: boolean;
  busyAction: boolean;
  hasPendingKitchenItems?: boolean;
  pendingKitchenCount?: number;
  isUncommandedModalOpen?: boolean;
  onRequestSendComandaBeforePay?: () => void;
  onClose: () => void;
  onRegistrarPagoParcial?: (
    pago: Omit<PosOrdenPago, 'numero_pago' | 'id' | 'orden_id'>
  ) => Promise<PosOrdenPago | null>;
  onEliminarPagoParcial?: (pagoId: string) => Promise<void>;
  onConfirmarCobro?: (payload: {
    metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' | 'CONSUMO_INTERNO';
    propina: number;
    descuento: number;
    pago_efectivo: number;
    pago_datafono: number;
    pago_transferencia: number;
    pago_credito: number;
    efectivo_recibido: number;
    comision_tarjeta: number;
    cliente_id?: string | null;
    cliente_nombre: string;
    cliente_telefono: string;
    area_consumo: string;
    pagos_detalle: PosOrdenPago[];
    mantener_mesa_ocupada?: boolean;
    motivo_ocupacion_post_pago?: string;
  }) => Promise<void>;
}

const BILLETES = [2000, 5000, 10000, 20000, 50000, 100000, 200000];

/**
 * Calcula el Servicio Voluntario (propina) estrictamente sobre el consumo de productos
 * (nunca sobre costo_domicilio), redondeado a múltiplos de $50 COP.
 */
export function calcularServicioVoluntario(baseConsumo: number, pct: number): number {
  const safeBase = Math.max(0, Number(baseConsumo || 0));
  const safePct = Math.max(0, Number(pct || 0));
  return roundToColombianCash50(safeBase * safePct).rounded;
}

type FocusZone =
  | 'ITEMS_MASTER_CHECK'
  | 'ITEMS'
  | 'RIGHT_PROPINA'
  | 'RIGHT_METODO'
  | 'RIGHT_EFECTIVO_INPUT'
  | 'RIGHT_BILLETES'
  | 'CONSUMO_AREA'
  | 'CONSUMO_EMPLEADO'
  | 'RIGHT_NOTA'
  | 'FINAL_CONFIRM';

export default function PosCheckoutModal(props: PosCheckoutModalProps) {
  if (props.checkoutMode === 'ABONO_CARTERA') {
    return (
      <PosAbonoCheckoutInner
        ordenActiva={props.ordenActiva}
        saldoRestante={Math.max(0, Math.round(Number(props.abonoSaldoRestante ?? props.ordenActiva.pago_credito ?? props.ordenActiva.gran_total ?? 0)))}
        clienteNombre={props.abonoClienteNombre || props.ordenActiva.cliente_nombre || 'Cliente'}
        clienteTelefono={props.abonoClienteTelefono || props.ordenActiva.cliente_telefono || ''}
        consecutivo={props.abonoConsecutivo || props.ordenActiva.consecutivo || ''}
        busyAction={props.busyAction}
        onClose={props.onClose}
        onConfirmarAbono={props.onConfirmarAbono}
      />
    );
  }
  return <PosVentaCheckoutInner {...props} />;
}

function PosAbonoCheckoutInner({
  saldoRestante,
  clienteNombre,
  clienteTelefono,
  consecutivo,
  busyAction,
  onClose,
  onConfirmarAbono,
}: {
  ordenActiva: PosOrden;
  saldoRestante: number;
  clienteNombre: string;
  clienteTelefono: string;
  consecutivo: string;
  busyAction: boolean;
  onClose: () => void;
  onConfirmarAbono?: (payload: ConfirmarAbonoPayload) => Promise<void>;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);
  const [montoAbono, setMontoAbono] = useState<number>(saldoRestante);
  const [metodo, setMetodo] = useState<AbonoPaymentMethod>('EFECTIVO');
  const [efectivoRecibido, setEfectivoRecibido] = useState<number>(saldoRestante);
  const [mixEfectivo, setMixEfectivo] = useState<number>(0);
  const [mixDatafono, setMixDatafono] = useState<number>(0);
  const [mixTransferencia, setMixTransferencia] = useState<number>(0);
  const [nota, setNota] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useElianaNavLayer({
    active: true,
    containerRef: rootRef,
    priority: 30,
    onEscape: onClose,
    autoFocusOnOpen: false,
    trapArrows: false,
  });

  const allowedMethods = useMemo(
    () => getAllowedCheckoutMethods('ABONO_CARTERA') as AbonoPaymentMethod[],
    []
  );

  const safeMontoAbono = Math.max(0, Math.min(saldoRestante, Math.round(Number(montoAbono || 0))));
  const montoRedondeadoEfectivo = roundToColombianCash50(safeMontoAbono).rounded;
  const cambioEfectivo =
    metodo === 'EFECTIVO'
      ? Math.max(0, roundToColombianCash50(efectivoRecibido - montoRedondeadoEfectivo).rounded)
      : metodo === 'MIXTO' && mixEfectivo > 0 && efectivoRecibido > mixEfectivo
        ? Math.max(0, roundToColombianCash50(efectivoRecibido - mixEfectivo).rounded)
        : 0;

  const mixSuma = mixEfectivo + mixDatafono + mixTransferencia;
  const mixDiferencia = safeMontoAbono - mixSuma;

  const handleConfirm = async () => {
    if (submittingRef.current || busyAction || !onConfirmarAbono) return;
    setErrorMsg('');
    if (safeMontoAbono <= 0 || safeMontoAbono > saldoRestante) {
      setErrorMsg(`El monto a abonar debe ser mayor a $0 y máximo ${formatMoney(saldoRestante)}.`);
      return;
    }

    let legs: AbonoPagoLeg[] = [];
    let efRec = 0;
    let cambio = 0;

    if (metodo === 'EFECTIVO') {
      const rec = Math.round(Number(efectivoRecibido || 0));
      if (rec < montoRedondeadoEfectivo) {
        setErrorMsg(`El efectivo recibido debe ser al menos ${formatMoney(montoRedondeadoEfectivo)}.`);
        return;
      }
      legs = [{ metodo_pago: 'EFECTIVO', monto: safeMontoAbono }];
      efRec = rec;
      cambio = Math.max(0, roundToColombianCash50(rec - montoRedondeadoEfectivo).rounded);
    } else if (metodo === 'DATAFONO') {
      legs = [{ metodo_pago: 'DATAFONO', monto: safeMontoAbono }];
    } else if (metodo === 'TRANSFERENCIA') {
      legs = [{ metodo_pago: 'TRANSFERENCIA', monto: safeMontoAbono }];
    } else {
      const check = validateAbonoMixto(
        [
          { metodo_pago: 'EFECTIVO', monto: mixEfectivo },
          { metodo_pago: 'DATAFONO', monto: mixDatafono },
          { metodo_pago: 'TRANSFERENCIA', monto: mixTransferencia },
        ],
        safeMontoAbono
      );
      if (!check.ok) {
        setErrorMsg(check.error || 'Revisa los montos del pago mixto.');
        return;
      }
      legs = check.legs;
      const efLeg = legs.find((l) => l.metodo_pago === 'EFECTIVO')?.monto || 0;
      efRec = efLeg > 0 ? Math.max(efLeg, Math.round(Number(efectivoRecibido || efLeg))) : 0;
      cambio = efLeg > 0 ? Math.max(0, roundToColombianCash50(efRec - efLeg).rounded) : 0;
    }

    submittingRef.current = true;
    try {
      const hasCash = legs.some((l) => l.metodo_pago === 'EFECTIVO' && l.monto > 0);
      if (hasCash) {
        void openCashDrawer().catch(() => undefined);
      }
      await onConfirmarAbono({
        monto_abono: safeMontoAbono,
        metodo_pago: metodo,
        pagos_abono: legs,
        efectivo_recibido: efRec,
        cambio_entregado: cambio,
        nota: nota.trim(),
      });
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[10010] bg-black/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Registrar Abono de Cartera"
    >
      <div className="bg-white text-zinc-950 border border-zinc-300 shadow-2xl w-full max-w-2xl flex flex-col max-h-[92vh] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between bg-zinc-50 shrink-0">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700">
              Recaudo de Cartera — Sin Propina ni Descuento
            </div>
            <h2 className="text-base font-extrabold text-zinc-950">
              Abonar Ticket {consecutivo || 'Crédito'}
            </h2>
            <p className="text-xs text-zinc-600">
              {clienteNombre}
              {clienteTelefono ? ` · ${clienteTelefono}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-zinc-200 text-zinc-600 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
          <div className="grid grid-cols-2 gap-3 p-3 bg-zinc-50 border border-zinc-200">
            <div>
              <div className="text-[11px] font-semibold text-zinc-500 uppercase">Saldo Pendiente</div>
              <div className="text-xl font-extrabold tabular-nums text-red-700">
                {formatMoney(saldoRestante)}
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-zinc-500 uppercase block mb-1">
                Monto a Abonar (COP)
              </label>
              <CurrencyInput
                value={montoAbono}
                onValueChange={(val) => {
                  const clamped = Math.max(0, Math.min(saldoRestante, Math.round(val)));
                  setMontoAbono(clamped);
                  if (metodo === 'EFECTIVO') setEfectivoRecibido(clamped);
                }}
                className="w-full px-3 py-1.5 border border-zinc-300 text-base font-extrabold tabular-nums text-zinc-950"
              />
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase text-zinc-600 mb-2">
              Medio de Pago (Crédito y Consumo Interno bloqueados)
            </div>
            <div className="grid grid-cols-4 gap-2">
              {allowedMethods.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMetodo(m);
                    setErrorMsg('');
                    if (m === 'EFECTIVO') setEfectivoRecibido(safeMontoAbono);
                    if (m === 'MIXTO' && mixSuma === 0) {
                      setMixEfectivo(safeMontoAbono);
                      setMixDatafono(0);
                      setMixTransferencia(0);
                      setEfectivoRecibido(safeMontoAbono);
                    }
                  }}
                  className={`py-2.5 px-2 border text-xs font-extrabold cursor-pointer transition-colors ${
                    metodo === m
                      ? 'bg-zinc-950 text-white border-zinc-950'
                      : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-100'
                  }`}
                >
                  {m === 'DATAFONO' ? 'DATÁFONO' : m}
                </button>
              ))}
            </div>
          </div>

          {metodo === 'EFECTIVO' && (
            <div className="space-y-3 p-3.5 border border-zinc-200 bg-zinc-50">
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <label className="text-[11px] font-bold uppercase text-zinc-600 block mb-1">
                    Efectivo Recibido
                  </label>
                  <CurrencyInput
                    value={efectivoRecibido}
                    onValueChange={(v) => setEfectivoRecibido(Math.max(0, Math.round(v)))}
                    className="w-full px-3 py-2 border border-zinc-300 bg-white text-lg font-extrabold tabular-nums"
                  />
                </div>
                <div className="text-right min-w-[140px]">
                  <div className="text-[11px] font-bold uppercase text-zinc-500">Vueltas ($50 COP)</div>
                  <div className="text-2xl font-extrabold tabular-nums text-emerald-700">
                    {formatMoney(cambioEfectivo)}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setEfectivoRecibido(montoRedondeadoEfectivo)}
                  className="px-2.5 py-1 text-[11px] font-bold border border-zinc-300 bg-white hover:bg-zinc-100 cursor-pointer"
                >
                  Exacto ({formatMoney(montoRedondeadoEfectivo)})
                </button>
                {BILLETES.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setEfectivoRecibido(b)}
                    className="px-2.5 py-1 text-[11px] font-bold border border-zinc-300 bg-white hover:bg-zinc-100 tabular-nums cursor-pointer"
                  >
                    {formatMoney(b)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {metodo === 'MIXTO' && (
            <div className="space-y-3 p-3.5 border border-zinc-200 bg-zinc-50">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 block mb-1">Efectivo</label>
                  <CurrencyInput
                    value={mixEfectivo}
                    onValueChange={(v) => {
                      const next = Math.max(0, Math.round(v));
                      setMixEfectivo(next);
                      setEfectivoRecibido(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 bg-white text-sm font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 block mb-1">Datáfono</label>
                  <CurrencyInput
                    value={mixDatafono}
                    onValueChange={(v) => setMixDatafono(Math.max(0, Math.round(v)))}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 bg-white text-sm font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-zinc-600 block mb-1">Transferencia</label>
                  <CurrencyInput
                    value={mixTransferencia}
                    onValueChange={(v) => setMixTransferencia(Math.max(0, Math.round(v)))}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 bg-white text-sm font-bold tabular-nums"
                  />
                </div>
              </div>
              {mixEfectivo > 0 && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-200">
                  <div className="flex-1">
                    <label className="text-[11px] font-bold text-zinc-600 block mb-1">
                      Efectivo entregado (para vueltas)
                    </label>
                    <CurrencyInput
                      value={efectivoRecibido}
                      onValueChange={(v) => setEfectivoRecibido(Math.max(0, Math.round(v)))}
                      className="w-full px-2.5 py-1.5 border border-zinc-300 bg-white text-sm font-bold tabular-nums"
                    />
                  </div>
                  <div className="text-right min-w-[120px]">
                    <div className="text-[10px] font-bold uppercase text-zinc-500">Vueltas</div>
                    <div className="text-lg font-extrabold tabular-nums text-emerald-700">
                      {formatMoney(cambioEfectivo)}
                    </div>
                  </div>
                </div>
              )}
              <div
                className={`text-xs font-bold tabular-nums ${
                  mixDiferencia === 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                Suma patas: {formatMoney(mixSuma)} / Objetivo: {formatMoney(safeMontoAbono)}{' '}
                {mixDiferencia !== 0 ? `(Diferencia: ${formatMoney(mixDiferencia)})` : '— Cuadre exacto'}
              </div>
            </div>
          )}

          <div>
            <label className="text-[11px] font-bold uppercase text-zinc-600 block mb-1">
              Nota del Recibo (opcional)
            </label>
            <input
              type="text"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="Ej: Pago parcial recibido en caja..."
              className="w-full px-3 py-2 border border-zinc-300 text-xs"
            />
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between shrink-0">
          <div className="text-xs text-zinc-600 tabular-nums">
            Saldo restante tras abono:{' '}
            <strong className="text-zinc-950">{formatMoney(Math.max(0, saldoRestante - safeMontoAbono))}</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-zinc-300 bg-white text-xs font-bold text-zinc-700 hover:bg-zinc-100 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busyAction || safeMontoAbono <= 0 || (metodo === 'MIXTO' && mixDiferencia !== 0)}
              onClick={handleConfirm}
              className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              Confirmar Abono {formatMoney(safeMontoAbono)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PosVentaCheckoutInner({
  ordenActiva,
  itemsActivos,
  productos = [],
  operarios,
  creditosClientes,
  clientes = [],
  preselectedCreditClient = null,
  checkoutDraft = null,
  onNavigateCreateClientForCheckout,
  onClearPreselectedCreditClient,
  habilitaPropinas,
  busyAction,
  hasPendingKitchenItems = false,
  pendingKitchenCount,
  isUncommandedModalOpen = false,
  onRequestSendComandaBeforePay,
  onClose,
  onRegistrarPagoParcial,
  onEliminarPagoParcial,
  onConfirmarCobro,
}: PosCheckoutModalProps) {
  const [propinaValor, setPropinaValor] = useState(0);

  // Blindaje WP-F4-02: la propina inicia estrictamente en 0 al abrir el modal o cambiar de orden.
  useEffect(() => {
    setPropinaValor(0);
  }, [ordenActiva.id]);
  const [descuentoValor, setDescuentoValor] = useState(0);
  const [metodoPago, setMetodoPago] = useState<
    'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' | 'CONSUMO_INTERNO'
  >('EFECTIVO');

  // Estado único de cobro (total o parcial)
  const [pagoConEfectivo, setPagoConEfectivo] = useState(0);
  const [mixDat, setMixDat] = useState(0);
  const [mixTrf, setMixTrf] = useState(0);
  const [mixCred, setMixCred] = useState(0);
  const [comisionTarjeta, setComisionTarjeta] = useState(0);
  const [pagoNota, setPagoNota] = useState('');

  // Catálogo activo de clientes registrados (WP-F4-06)
  const activeClientes = useMemo(
    () => (clientes || []).filter((c) => c && c.activo !== false),
    [clientes]
  );

  // Estado de Consumo Interno / Crédito
  const [selectedCreditoClienteId, setSelectedCreditoClienteId] = useState<string | null>(() => {
    if (preselectedCreditClient && preselectedCreditClient.activo !== false) {
      return preselectedCreditClient.id;
    }
    const ordCid = String(ordenActiva.cliente_id || '').trim();
    if (ordCid && (clientes || []).some((c) => c.id === ordCid && c.activo !== false)) {
      return ordCid;
    }
    return null;
  });
  const [clienteCreditoNombre, setClienteCreditoNombre] = useState(() => {
    if (preselectedCreditClient && preselectedCreditClient.activo !== false) {
      return preselectedCreditClient.nombre;
    }
    return ordenActiva.cliente_nombre || '';
  });
  const [clienteCreditoTel, setClienteCreditoTel] = useState(() => {
    if (preselectedCreditClient && preselectedCreditClient.activo !== false) {
      return preselectedCreditClient.telefono || '';
    }
    return ordenActiva.cliente_telefono || '';
  });
  const [creditComboOpen, setCreditComboOpen] = useState(false);
  const [creditComboHighlightIdx, setCreditComboHighlightIdx] = useState(0);
  const [creditClientError, setCreditClientError] = useState<string>('');
  const [areaConsumo, setAreaConsumo] = useState<string>('Todos');
  const [consumoNota, setConsumoNota] = useState('');

  // Restaurar borrador si vuelve desde "+ Crear Cliente" (WP-F4-05 / WP-F4-06)
  useEffect(() => {
    if (checkoutDraft && checkoutDraft.ordenId === ordenActiva.id) {
      const m = String(checkoutDraft.metodoPago || '').toUpperCase();
      if (
        m === 'EFECTIVO' ||
        m === 'DATAFONO' ||
        m === 'TRANSFERENCIA' ||
        m === 'CREDITO' ||
        m === 'MIXTO' ||
        m === 'CONSUMO_INTERNO'
      ) {
        setMetodoPago(m);
      }
      if (typeof checkoutDraft.mixtoEfectivo === 'number') setPagoConEfectivo(checkoutDraft.mixtoEfectivo);
      if (typeof checkoutDraft.mixtoDatafono === 'number') setMixDat(checkoutDraft.mixtoDatafono);
      if (typeof checkoutDraft.mixtoTransferencia === 'number') setMixTrf(checkoutDraft.mixtoTransferencia);
      if (typeof checkoutDraft.mixtoCredito === 'number') setMixCred(checkoutDraft.mixtoCredito);
      if (typeof checkoutDraft.descuentoValor === 'number') setDescuentoValor(checkoutDraft.descuentoValor);
      if (typeof checkoutDraft.propinaValor === 'number') setPropinaValor(checkoutDraft.propinaValor);
    }
  }, [checkoutDraft, ordenActiva.id]);

  // Preseleccionar automáticamente el cliente recién creado al retornar al cobro
  useEffect(() => {
    if (preselectedCreditClient && preselectedCreditClient.activo !== false) {
      setSelectedCreditoClienteId(preselectedCreditClient.id);
      setClienteCreditoNombre(preselectedCreditClient.nombre);
      setClienteCreditoTel(preselectedCreditClient.telefono || '');
      setCreditComboOpen(false);
      setCreditClientError('');
      onClearPreselectedCreditClient?.();
    }
  }, [preselectedCreditClient, onClearPreselectedCreditClient]);

  const selectedCreditoCliente = useMemo(() => {
    if (!selectedCreditoClienteId) return null;
    return activeClientes.find((c) => c.id === selectedCreditoClienteId) || null;
  }, [activeClientes, selectedCreditoClienteId]);

  const creditBalanceByClient = useMemo(() => {
    const byId = new Map<string, number>();
    const byPhone = new Map<string, number>();
    const byName = new Map<string, number>();
    for (const row of creditosClientes || []) {
      const saldo = Number(row.saldo || 0);
      if (row.cliente_id) byId.set(String(row.cliente_id).trim(), saldo);
      const telNorm = normalizePhoneDigits(row.cliente_telefono);
      if (telNorm.length >= 7) byPhone.set(telNorm, saldo);
      const nomNorm = normalizeSearchText(row.cliente_nombre);
      if (nomNorm) byName.set(nomNorm, saldo);
    }
    return { byId, byPhone, byName };
  }, [creditosClientes]);

  const getClienteSaldoCartera = useCallback(
    (c: PosCliente): number => {
      if (creditBalanceByClient.byId.has(c.id)) {
        return creditBalanceByClient.byId.get(c.id) || 0;
      }
      const telNorm = normalizePhoneDigits(c.telefono_normalizado || c.telefono);
      if (telNorm.length >= 7 && creditBalanceByClient.byPhone.has(telNorm)) {
        return creditBalanceByClient.byPhone.get(telNorm) || 0;
      }
      const nomNorm = normalizeSearchText(c.nombre);
      if (nomNorm && creditBalanceByClient.byName.has(nomNorm)) {
        return creditBalanceByClient.byName.get(nomNorm) || 0;
      }
      return 0;
    },
    [creditBalanceByClient]
  );

  const filteredCreditClientes = useMemo(
    () => searchPosClientes(activeClientes, selectedCreditoCliente ? '' : clienteCreditoNombre),
    [activeClientes, clienteCreditoNombre, selectedCreditoCliente]
  );

  const handleSelectCreditCliente = useCallback((c: PosCliente) => {
    setSelectedCreditoClienteId(c.id);
    setClienteCreditoNombre(c.nombre);
    setClienteCreditoTel(c.telefono || '');
    setCreditComboOpen(false);
    setCreditComboHighlightIdx(0);
    setCreditClientError('');
  }, []);

  const handleTriggerCreateClient = useCallback(() => {
    if (!onNavigateCreateClientForCheckout) return;
    const initialQuery = selectedCreditoCliente ? '' : clienteCreditoNombre.trim();
    onNavigateCreateClientForCheckout({
      initialQuery,
      checkoutDraft: {
        ordenId: ordenActiva.id,
        consecutivo: ordenActiva.consecutivo,
        metodoPago,
        mixtoEfectivo: pagoConEfectivo,
        mixtoDatafono: mixDat,
        mixtoTransferencia: mixTrf,
        mixtoCredito: mixCred,
        descuentoValor,
        propinaValor,
      },
    });
  }, [
    onNavigateCreateClientForCheckout,
    selectedCreditoCliente,
    clienteCreditoNombre,
    ordenActiva.id,
    ordenActiva.consecutivo,
    metodoPago,
    pagoConEfectivo,
    mixDat,
    mixTrf,
    mixCred,
    descuentoValor,
    propinaValor,
  ]);

  // Pagos registrados (inicializado desde BD) y checkboxes de insumos
  const [pagosRegistrados, setPagosRegistrados] = useState<PosOrdenPago[]>(
    () => ordenActiva.pagos_detalle || []
  );
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>(() => {
    const paidIds = new Set(
      (ordenActiva.pagos_detalle || []).flatMap((p) => (p.items_pagados || []).map((i) => i.item_id))
    );
    return itemsActivos.filter((it) => !paidIds.has(it.id)).map((it) => it.id);
  });
  const [drawerStepReady, setDrawerStepReady] = useState(false);
  const [mantenerMesaOcupada, setMantenerMesaOcupada] = useState(false);
  const [motivoPostPago, setMotivoPostPago] = useState('Pagó por adelantado — consumiendo en mesa');
  const [showPartialPanel, setShowPartialPanel] = useState(
    () => (ordenActiva.pagos_detalle?.length || 0) > 0
  );

  // Navegación teclado simplificada
  const [focusZone, setFocusZone] = useState<FocusZone>(() =>
    (ordenActiva.pagos_detalle?.length || 0) > 0 ? 'ITEMS' : 'RIGHT_BILLETES'
  );
  const [focusedItemIdx, setFocusedItemIdx] = useState(0);
  const [rightBilleteIdx, setRightBilleteIdx] = useState(0);
  const [consumoAreaIdx, setConsumoAreaIdx] = useState(0);
  const [consumoEmpIdx, setConsumoEmpIdx] = useState(0);

  const itemRowRefs = useRef<Array<HTMLLabelElement | null>>([]);
  const masterCheckRef = useRef<HTMLInputElement | null>(null);
  const rightEfInputRef = useRef<HTMLInputElement | null>(null);
  const rightNotaRef = useRef<HTMLInputElement | null>(null);
  const consumoNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const clienteCreditoInputRef = useRef<HTMLInputElement | null>(null);
  const finalConfirmRef = useRef<HTMLButtonElement | null>(null);
  const submittingRef = useRef(false);
  const checkoutRootRef = useRef<HTMLDivElement | null>(null);

  useElianaNavLayer({
    active: !isUncommandedModalOpen,
    containerRef: checkoutRootRef,
    priority: 30,
    onEscape: onClose,
    autoFocusOnOpen: false,
    trapArrows: false,
  });

  const AREAS_CONSUMO = useMemo(() => {
    const cargoSet = new Set<string>();
    for (const op of operarios) {
      if (op.cargo_area && op.aplica_consumo_personal !== false) {
        cargoSet.add(op.cargo_area);
      }
    }
    const list: Array<{ id: string; label: string }> = [{ id: 'Todos', label: 'Todos los Empleados' }];
    for (const c of Array.from(cargoSet)) {
      list.push({ id: c, label: c });
    }
    list.push({ id: 'Cortesía', label: 'Cortesía' });
    return list;
  }, [operarios]);

  const operariosConsumoArea = useMemo(() => {
    if (areaConsumo === 'Cortesía') return [];
    const elegibles = operarios.filter((op) => op.aplica_consumo_personal !== false);
    if (areaConsumo === 'Todos') return elegibles;
    return elegibles.filter((op) => op.cargo_area === areaConsumo);
  }, [operarios, areaConsumo]);

  const prodTaxMap = useMemo(() => {
    const map = new Map<string, { impo: number; iva: number }>();
    for (const p of productos) {
      map.set(p.id, {
        impo: Number(p.tarifa_impoconsumo ?? 8),
        iva: Number(p.tarifa_iva ?? 0),
      });
    }
    return map;
  }, [productos]);

  useEffect(() => {
    if (Array.isArray(ordenActiva.pagos_detalle)) {
      setPagosRegistrados(ordenActiva.pagos_detalle);
    }
  }, [ordenActiva.pagos_detalle]);

  const itemPagoMap = useMemo(() => {
    const map = new Map<string, { numero: number; metodo: string }>();
    for (const pg of pagosRegistrados) {
      for (const it of pg.items_pagados || []) {
        map.set(it.item_id, { numero: pg.numero_pago, metodo: pg.metodo_pago });
      }
    }
    return map;
  }, [pagosRegistrados]);

  const itemsPendientes = useMemo(
    () => itemsActivos.filter((it) => !itemPagoMap.has(it.id)),
    [itemsActivos, itemPagoMap]
  );

  // Mantener selección estable entre refrescos de fondo; solo resetear al cambiar de orden o tras un pago parcial
  const pendingIdsKey = itemsPendientes.map((it) => it.id).join('|');
  const lastResetScopeRef = useRef<string>('');
  useEffect(() => {
    const scopeKey = `${ordenActiva.id}:${pagosRegistrados.length}`;
    if (lastResetScopeRef.current !== scopeKey) {
      lastResetScopeRef.current = scopeKey;
      setSelectedItemIds(itemsPendientes.map((it) => it.id));
    } else {
      // Conservar la selección manual del usuario filtrando únicamente ítems que ya no están pendientes
      const pendingSet = new Set(itemsPendientes.map((it) => it.id));
      setSelectedItemIds((prev) => prev.filter((id) => pendingSet.has(id)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordenActiva.id, pagosRegistrados.length, pendingIdsKey]);

  const esSeleccionParcial =
    selectedItemIds.length > 0 && selectedItemIds.length < itemsPendientes.length;
  const ningunSeleccionado = itemsPendientes.length > 0 && selectedItemIds.length === 0;

  const sumaSeleccionados = useMemo(
    () =>
      itemsActivos
        .filter((it) => selectedItemIds.includes(it.id))
        .reduce((acc, it) => acc + Number(it.subtotal || 0), 0),
    [itemsActivos, selectedItemIds]
  );

  const subtotalPendiente = useMemo(
    () => itemsPendientes.reduce((acc, it) => acc + Number(it.subtotal || 0), 0),
    [itemsPendientes]
  );

  const propinaParcialAcumulada = useMemo(
    () => pagosRegistrados.reduce((acc, p) => acc + Number(p.propina_monto || 0), 0),
    [pagosRegistrados]
  );

  const propinaTotalTicket = propinaParcialAcumulada + propinaValor;

  const totalFinalCobroRaw = useMemo(() => {
    if (metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) {
      return Number(ordenActiva.subtotal_bruto || 0);
    }
    return Math.max(
      0,
      Number(ordenActiva.subtotal_bruto || 0) +
        Number(ordenActiva.costo_domicilio || 0) -
        descuentoValor +
        propinaTotalTicket
    );
  }, [ordenActiva, descuentoValor, propinaTotalTicket, metodoPago, esSeleccionParcial]);

  const redondeo50Total = useMemo(() => {
    if (metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) {
      return { original: totalFinalCobroRaw, rounded: totalFinalCobroRaw, adjustment: 0 };
    }
    return roundToColombianCash50(totalFinalCobroRaw);
  }, [totalFinalCobroRaw, metodoPago, esSeleccionParcial]);

  const totalFinalCobro = redondeo50Total.rounded;

  const totalPagadoMulti = useMemo(
    () => pagosRegistrados.reduce((acc, p) => acc + Number(p.monto_aplicado || 0), 0),
    [pagosRegistrados]
  );

  const faltaPorCobrar = Math.max(0, totalFinalCobro - totalPagadoMulti);

  // Base para calcular % de propina y monto objetivo del panel derecho
  const baseCobroActual = esSeleccionParcial ? sumaSeleccionados : subtotalPendiente;
  const montoACobrarAhora = esSeleccionParcial
    ? roundToColombianCash50(sumaSeleccionados + propinaValor).rounded
    : faltaPorCobrar;

  // Faltante en modo MIXTO sobre montoACobrarAhora
  const sumaMixNoEfectivo = mixDat + mixTrf + mixCred;
  const faltaMixEfectivo = Math.max(0, montoACobrarAhora - sumaMixNoEfectivo);

  // Al cambiar la selección de insumos o el monto objetivo, actualizar efectivo recibido
  useEffect(() => {
    setPagoConEfectivo(montoACobrarAhora);
    setRightBilleteIdx(0);
  }, [montoACobrarAhora]);

  // Si pasa a selección parcial, resetear propina del cobro actual y método CONSUMO_INTERNO si estaba activo
  useEffect(() => {
    if (esSeleccionParcial && metodoPago === 'CONSUMO_INTERNO') {
      setMetodoPago('EFECTIVO');
    }
  }, [esSeleccionParcial, metodoPago]);

  // Reiniciar paso 2 del botón Cobrar ante cualquier cambio
  useEffect(() => {
    setDrawerStepReady(false);
  }, [
    metodoPago,
    pagoConEfectivo,
    propinaValor,
    descuentoValor,
    pagosRegistrados.length,
    selectedItemIds.length,
    mixDat,
    mixTrf,
    mixCred,
  ]);

  // Enfocar automáticamente según focusZone
  useEffect(() => {
    if (focusZone === 'ITEMS_MASTER_CHECK') {
      setTimeout(() => masterCheckRef.current?.focus(), 15);
    } else if (focusZone === 'RIGHT_EFECTIVO_INPUT') {
      setTimeout(() => {
        rightEfInputRef.current?.focus();
        rightEfInputRef.current?.select();
      }, 15);
    } else if (focusZone === 'RIGHT_NOTA') {
      setTimeout(() => rightNotaRef.current?.focus(), 15);
    } else if (focusZone === 'FINAL_CONFIRM') {
      setTimeout(() => finalConfirmRef.current?.focus(), 15);
    } else if (focusZone === 'ITEMS') {
      if (document.activeElement instanceof HTMLElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
        document.activeElement.blur();
      }
      itemRowRefs.current[focusedItemIdx]?.scrollIntoView({ block: 'nearest' });
    } else if (
      focusZone === 'RIGHT_PROPINA' ||
      focusZone === 'RIGHT_METODO' ||
      focusZone === 'RIGHT_BILLETES' ||
      focusZone === 'CONSUMO_AREA' ||
      focusZone === 'CONSUMO_EMPLEADO'
    ) {
      if (document.activeElement instanceof HTMLElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
        document.activeElement.blur();
      }
    }
  }, [focusZone, focusedItemIdx]);

  const rightEfInsuficiente =
    !(metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial && pagosRegistrados.length === 0) &&
    montoACobrarAhora > 0 &&
    ((metodoPago === 'EFECTIVO' && pagoConEfectivo < montoACobrarAhora) ||
      (metodoPago === 'MIXTO' && faltaMixEfectivo > 0 && pagoConEfectivo < faltaMixEfectivo));

  const cambioDirecto =
    metodoPago === 'EFECTIVO'
      ? Math.max(0, pagoConEfectivo - montoACobrarAhora)
      : metodoPago === 'MIXTO'
        ? Math.max(0, (pagoConEfectivo || 0) - faltaMixEfectivo)
        : 0;

  const faltaDirecto =
    metodoPago === 'EFECTIVO'
      ? Math.max(0, montoACobrarAhora - pagoConEfectivo)
      : metodoPago === 'MIXTO'
        ? Math.max(0, faltaMixEfectivo - (pagoConEfectivo || 0))
        : 0;

  const hasCreditInRegistered = useMemo(
    () => pagosRegistrados.some((p) => p.metodo_pago === 'CREDITO' && Number(p.monto_aplicado || 0) > 0),
    [pagosRegistrados]
  );
  const requiresCreditClient =
    metodoPago === 'CREDITO' || (metodoPago === 'MIXTO' && mixCred > 0) || hasCreditInRegistered;
  const strictCreditValidation = useMemo(
    () =>
      validateStrictCreditCheckoutClient({
        metodoPago,
        pagoCredito: metodoPago === 'CREDITO' ? montoACobrarAhora : metodoPago === 'MIXTO' ? mixCred : 0,
        hasCreditInRegistered,
        clienteId: selectedCreditoClienteId,
        clientes: activeClientes,
      }),
    [metodoPago, montoACobrarAhora, mixCred, hasCreditInRegistered, selectedCreditoClienteId, activeClientes]
  );
  const creditClientMissing = requiresCreditClient && !strictCreditValidation.ok;

  useEffect(() => {
    if (!creditClientMissing && creditClientError) {
      setCreditClientError('');
    }
  }, [creditClientMissing, creditClientError]);

  const handleCobroParcialSeleccion = useCallback(async () => {
    if (busyAction || submittingRef.current || !esSeleccionParcial || rightEfInsuficiente || montoACobrarAhora <= 0) return;
    const partialUsesCredit =
      metodoPago === 'CREDITO' || (metodoPago === 'MIXTO' && mixCred > 0);
    if (partialUsesCredit) {
      const check = validateStrictCreditCheckoutClient({
        metodoPago,
        pagoCredito: metodoPago === 'CREDITO' ? montoACobrarAhora : mixCred,
        clienteId: selectedCreditoClienteId,
        clientes: activeClientes,
      });
      if (!check.ok) {
        setCreditClientError(check.error || STRICT_CREDIT_CLIENT_ERROR);
        setCreditComboOpen(true);
        clienteCreditoInputRef.current?.focus();
        return;
      }
    }
    submittingRef.current = true;
    try {

    const hayEfectivo =
      metodoPago === 'EFECTIVO' || (metodoPago === 'MIXTO' && faltaMixEfectivo > 0);
    if (hayEfectivo) {
      await openCashDrawer();
    }

    const itemsCovered = itemsActivos
      .filter((it) => selectedItemIds.includes(it.id))
      .map((it) => ({
        item_id: it.id,
        nombre_producto: it.nombre_producto,
        cantidad: Number(it.cantidad || 1),
        subtotal: Number(it.subtotal || 0),
      }));

    const pagosParaRegistrar: Array<Omit<PosOrdenPago, 'numero_pago' | 'id' | 'orden_id'>> = [];

    if (metodoPago === 'MIXTO') {
      if (faltaMixEfectivo > 0) {
        const rec = Math.max(faltaMixEfectivo, pagoConEfectivo || faltaMixEfectivo);
        pagosParaRegistrar.push({
          metodo_pago: 'EFECTIVO',
          monto_aplicado: faltaMixEfectivo,
          monto_recibido: rec,
          cambio_devuelto: Math.max(0, rec - faltaMixEfectivo),
          propina_monto: propinaValor,
          items_pagados: itemsCovered,
          nota: pagoNota.trim() || 'Parcial Mixto Efectivo',
        });
      }
      if (mixDat > 0) {
        pagosParaRegistrar.push({
          metodo_pago: 'DATAFONO',
          monto_aplicado: mixDat,
          monto_recibido: mixDat,
          cambio_devuelto: 0,
          propina_monto: pagosParaRegistrar.length === 0 ? propinaValor : 0,
          items_pagados: pagosParaRegistrar.length === 0 ? itemsCovered : [],
          nota: pagoNota.trim() || 'Parcial Mixto Datáfono',
        });
      }
      if (mixTrf > 0) {
        pagosParaRegistrar.push({
          metodo_pago: 'TRANSFERENCIA',
          monto_aplicado: mixTrf,
          monto_recibido: mixTrf,
          cambio_devuelto: 0,
          propina_monto: pagosParaRegistrar.length === 0 ? propinaValor : 0,
          items_pagados: pagosParaRegistrar.length === 0 ? itemsCovered : [],
          nota: pagoNota.trim() || 'Parcial Mixto Transferencia',
        });
      }
      if (mixCred > 0) {
        pagosParaRegistrar.push({
          metodo_pago: 'CREDITO',
          monto_aplicado: mixCred,
          monto_recibido: mixCred,
          cambio_devuelto: 0,
          propina_monto: pagosParaRegistrar.length === 0 ? propinaValor : 0,
          items_pagados: pagosParaRegistrar.length === 0 ? itemsCovered : [],
          nota: pagoNota.trim() || 'Parcial Mixto Crédito',
        });
      }
    } else {
      const mFinal = metodoPago === 'CONSUMO_INTERNO' ? 'EFECTIVO' : metodoPago;
      const rec = mFinal === 'EFECTIVO' ? Math.max(montoACobrarAhora, pagoConEfectivo) : montoACobrarAhora;
      pagosParaRegistrar.push({
        metodo_pago: mFinal,
        monto_aplicado: montoACobrarAhora,
        monto_recibido: rec,
        cambio_devuelto: mFinal === 'EFECTIVO' ? Math.max(0, rec - montoACobrarAhora) : 0,
        propina_monto: propinaValor,
        items_pagados: itemsCovered,
        nota: pagoNota.trim(),
      });
    }

    for (const pg of pagosParaRegistrar) {
      if (onRegistrarPagoParcial) {
        const saved = await onRegistrarPagoParcial(pg);
        if (saved) {
          setPagosRegistrados((prev) => [...prev, saved]);
        }
      } else {
        setPagosRegistrados((prev) => [
          ...prev,
          { numero_pago: prev.length + 1, ...pg },
        ]);
      }
    }

    setPropinaValor(0);
    setPagoNota('');
    setMixDat(0);
    setMixTrf(0);
    setMixCred(0);
    setFocusZone('ITEMS');
    } finally {
      submittingRef.current = false;
    }
  }, [
    busyAction,
    esSeleccionParcial,
    rightEfInsuficiente,
    montoACobrarAhora,
    metodoPago,
    faltaMixEfectivo,
    itemsActivos,
    selectedItemIds,
    pagoConEfectivo,
    propinaValor,
    pagoNota,
    mixDat,
    mixTrf,
    mixCred,
    clienteCreditoNombre,
    ordenActiva.cliente_nombre,
    onRegistrarPagoParcial,
  ]);

  const handleEliminarPago = async (pg: PosOrdenPago, idx: number) => {
    if (pg.id && onEliminarPagoParcial) {
      await onEliminarPagoParcial(pg.id);
    }
    setPagosRegistrados((prev) => prev.filter((_, i) => i !== idx));
  };

  const buildRemainingPayments = useCallback(
    (startNum: number): PosOrdenPago[] => {
      const monto = faltaPorCobrar;
      if (monto <= 0) return [];
      const pendingItems = itemsPendientes.map((it) => ({
        item_id: it.id,
        nombre_producto: it.nombre_producto,
        cantidad: Number(it.cantidad || 1),
        subtotal: Number(it.subtotal || 0),
      }));

      if (metodoPago === 'MIXTO') {
        const list: PosOrdenPago[] = [];
        let n = startNum;
        if (faltaMixEfectivo > 0) {
          const rec = Math.max(faltaMixEfectivo, pagoConEfectivo || faltaMixEfectivo);
          list.push({
            numero_pago: n++,
            metodo_pago: 'EFECTIVO',
            monto_aplicado: faltaMixEfectivo,
            monto_recibido: rec,
            cambio_devuelto: Math.max(0, rec - faltaMixEfectivo),
            propina_monto: propinaValor,
            items_pagados: list.length === 0 ? pendingItems : [],
            nota: pagoNota.trim() || 'Mixto Efectivo',
          });
        }
        if (mixDat > 0) {
          list.push({
            numero_pago: n++,
            metodo_pago: 'DATAFONO',
            monto_aplicado: mixDat,
            monto_recibido: mixDat,
            cambio_devuelto: 0,
            propina_monto: list.length === 0 ? propinaValor : 0,
            items_pagados: list.length === 0 ? pendingItems : [],
            nota: pagoNota.trim() || 'Mixto Datáfono',
          });
        }
        if (mixTrf > 0) {
          list.push({
            numero_pago: n++,
            metodo_pago: 'TRANSFERENCIA',
            monto_aplicado: mixTrf,
            monto_recibido: mixTrf,
            cambio_devuelto: 0,
            propina_monto: list.length === 0 ? propinaValor : 0,
            items_pagados: list.length === 0 ? pendingItems : [],
            nota: pagoNota.trim() || 'Mixto Transferencia',
          });
        }
        if (mixCred > 0) {
          list.push({
            numero_pago: n++,
            metodo_pago: 'CREDITO',
            monto_aplicado: mixCred,
            monto_recibido: mixCred,
            cambio_devuelto: 0,
            propina_monto: list.length === 0 ? propinaValor : 0,
            items_pagados: list.length === 0 ? pendingItems : [],
            nota: pagoNota.trim() || 'Mixto Crédito',
          });
        }
        return list;
      }

      if (metodoPago === 'CONSUMO_INTERNO') return [];

      const recibido = metodoPago === 'EFECTIVO' ? Math.max(monto, pagoConEfectivo) : monto;
      return [
        {
          numero_pago: startNum,
          metodo_pago: metodoPago,
          monto_aplicado: monto,
          monto_recibido: recibido,
          cambio_devuelto: metodoPago === 'EFECTIVO' ? Math.max(0, recibido - monto) : 0,
          propina_monto: propinaValor,
          items_pagados: pendingItems,
          nota: pagoNota.trim() || (pagosRegistrados.length > 0 ? 'Saldo restante' : ''),
        },
      ];
    },
    [
      faltaPorCobrar,
      itemsPendientes,
      metodoPago,
      faltaMixEfectivo,
      pagoConEfectivo,
      propinaValor,
      pagoNota,
      mixDat,
      mixTrf,
      mixCred,
      pagosRegistrados.length,
    ]
  );

  const handleFinalConfirm = useCallback(async () => {
    if (busyAction || rightEfInsuficiente || ningunSeleccionado) return;

    if (metodoPago === 'CONSUMO_INTERNO' && pagosRegistrados.length === 0) {
      await onConfirmarCobro?.({
        metodo_pago: 'CONSUMO_INTERNO',
        propina: 0,
        descuento: 0,
        pago_efectivo: 0,
        pago_datafono: 0,
        pago_transferencia: 0,
        pago_credito: 0,
        efectivo_recibido: 0,
        comision_tarjeta: 0,
        cliente_nombre:
          areaConsumo === 'Cortesía'
            ? consumoNota.trim() || clienteCreditoNombre.trim() || 'Cortesía'
            : clienteCreditoNombre.trim() || ordenActiva.cliente_nombre || '',
        cliente_telefono: clienteCreditoTel.trim() || ordenActiva.cliente_telefono || '',
        area_consumo: areaConsumo,
        pagos_detalle: [],
        mantener_mesa_ocupada:
          ordenActiva.canal_venta === 'SALON_MESA' ? mantenerMesaOcupada : false,
        motivo_ocupacion_post_pago: mantenerMesaOcupada ? motivoPostPago.trim() : '',
      });
      return;
    }

    const extraPagos = faltaPorCobrar > 0 ? buildRemainingPayments(pagosRegistrados.length + 1) : [];
    const todosPagos = [...pagosRegistrados, ...extraPagos];

    const sumEf = todosPagos
      .filter((p) => p.metodo_pago === 'EFECTIVO')
      .reduce((a, b) => a + Number(b.monto_aplicado || 0), 0);
    const sumDat = todosPagos
      .filter((p) => p.metodo_pago === 'DATAFONO')
      .reduce((a, b) => a + Number(b.monto_aplicado || 0), 0);
    const sumTrf = todosPagos
      .filter((p) => p.metodo_pago === 'TRANSFERENCIA')
      .reduce((a, b) => a + Number(b.monto_aplicado || 0), 0);
    const sumCred = todosPagos
      .filter((p) => p.metodo_pago === 'CREDITO')
      .reduce((a, b) => a + Number(b.monto_aplicado || 0), 0);

    if (sumCred > 0) {
      const creditCheck = validateStrictCreditCheckoutClient({
        metodoPago: 'CREDITO',
        pagoCredito: sumCred,
        clienteId: selectedCreditoClienteId,
        clientes: activeClientes,
      });
      if (!creditCheck.ok) {
        setCreditClientError(creditCheck.error || STRICT_CREDIT_CLIENT_ERROR);
        setCreditComboOpen(true);
        clienteCreditoInputRef.current?.focus();
        return;
      }
    }
    const sumEfRec = todosPagos
      .filter((p) => p.metodo_pago === 'EFECTIVO')
      .reduce((a, b) => a + Number(b.monto_recibido || b.monto_aplicado || 0), 0);

    const metodosActivos = [sumEf > 0, sumDat > 0, sumTrf > 0, sumCred > 0].filter(Boolean).length;
    const metodoFinal: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'MIXTO' =
      metodosActivos > 1 || todosPagos.length > 1
        ? 'MIXTO'
        : sumDat > 0
          ? 'DATAFONO'
          : sumTrf > 0
            ? 'TRANSFERENCIA'
            : sumCred > 0
              ? 'CREDITO'
              : 'EFECTIVO';

    const canonCli = sumCred > 0 ? selectedCreditoCliente : null;
    await onConfirmarCobro?.({
      metodo_pago: metodoFinal,
      propina: propinaTotalTicket,
      descuento: descuentoValor,
      pago_efectivo: sumEf,
      pago_datafono: sumDat,
      pago_transferencia: sumTrf,
      pago_credito: sumCred,
      efectivo_recibido: sumEf > 0 ? sumEfRec : totalFinalCobro,
      comision_tarjeta: comisionTarjeta,
      cliente_id: canonCli?.id || ordenActiva.cliente_id || null,
      cliente_nombre: canonCli ? canonCli.nombre : clienteCreditoNombre.trim() || ordenActiva.cliente_nombre || '',
      cliente_telefono: canonCli ? canonCli.telefono || '' : clienteCreditoTel.trim() || ordenActiva.cliente_telefono || '',
      area_consumo: areaConsumo,
      pagos_detalle: todosPagos,
      mantener_mesa_ocupada:
        ordenActiva.canal_venta === 'SALON_MESA' ? mantenerMesaOcupada : false,
      motivo_ocupacion_post_pago: mantenerMesaOcupada ? motivoPostPago.trim() : '',
    });
  }, [
    busyAction,
    rightEfInsuficiente,
    ningunSeleccionado,
    metodoPago,
    pagosRegistrados,
    faltaPorCobrar,
    buildRemainingPayments,
    onConfirmarCobro,
    areaConsumo,
    consumoNota,
    clienteCreditoNombre,
    clienteCreditoTel,
    ordenActiva.cliente_nombre,
    ordenActiva.cliente_telefono,
    ordenActiva.canal_venta,
    mantenerMesaOcupada,
    motivoPostPago,
    propinaTotalTicket,
    descuentoValor,
    totalFinalCobro,
    comisionTarjeta,
  ]);

  const handlePrimaryRightAction = useCallback(async () => {
    if (busyAction || submittingRef.current || rightEfInsuficiente || ningunSeleccionado) return;
    if (creditClientMissing) {
      setCreditClientError(STRICT_CREDIT_CLIENT_ERROR);
      setCreditComboOpen(true);
      clienteCreditoInputRef.current?.focus();
      return;
    }
    if (esSeleccionParcial) {
      await handleCobroParcialSeleccion();
      return;
    }
    if (metodoPago === 'CONSUMO_INTERNO' && pagosRegistrados.length === 0) {
      submittingRef.current = true;
      try {
        await handleFinalConfirm();
      } finally {
        submittingRef.current = false;
      }
      return;
    }
    const hayEfectivoSaldo =
      metodoPago === 'EFECTIVO' || (metodoPago === 'MIXTO' && faltaMixEfectivo > 0);
    if (hayEfectivoSaldo && !drawerStepReady) {
      await openCashDrawer();
      setDrawerStepReady(true);
      return;
    }
    submittingRef.current = true;
    try {
      await handleFinalConfirm();
    } finally {
      submittingRef.current = false;
    }
  }, [
    busyAction,
    rightEfInsuficiente,
    ningunSeleccionado,
    esSeleccionParcial,
    creditClientMissing,
    handleCobroParcialSeleccion,
    metodoPago,
    pagosRegistrados.length,
    drawerStepReady,
    faltaMixEfectivo,
    handleFinalConfirm,
  ]);

  // Navegación con flechas entre lista izquierda (Checkbox Maestro -> Insumos) y controles derechos
  useEffect(() => {
    const rightMetodos: Array<typeof metodoPago> =
      !esSeleccionParcial && pagosRegistrados.length === 0
        ? ['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'CREDITO', 'MIXTO', 'CONSUMO_INTERNO']
        : ['EFECTIVO', 'DATAFONO', 'TRANSFERENCIA', 'CREDITO', 'MIXTO'];
    const rightBilletesOpts = [
      metodoPago === 'MIXTO' ? faltaMixEfectivo : montoACobrarAhora,
      ...BILLETES,
    ];

    const toggleAllItems = () => {
      if (selectedItemIds.length === itemsPendientes.length && itemsPendientes.length > 0) {
        setSelectedItemIds([]);
      } else {
        setSelectedItemIds(itemsPendientes.map((it) => it.id));
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (isUncommandedModalOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        e.stopPropagation();
        setShowPartialPanel((prev) => {
          const next = !prev;
          if (next) {
            setFocusZone('ITEMS');
          } else {
            setSelectedItemIds(itemsPendientes.map((it) => it.id));
            setFocusZone('RIGHT_BILLETES');
          }
          return next;
        });
        return;
      }

      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void handlePrimaryRightAction();
        return;
      }

      if (focusZone === 'ITEMS_MASTER_CHECK') {
        if (e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          toggleAllItems();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (itemsActivos.length > 0) {
            setFocusedItemIdx(0);
            setFocusZone('ITEMS');
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          setFocusZone(
            habilitaPropinas && metodoPago !== 'CONSUMO_INTERNO' ? 'RIGHT_PROPINA' : 'RIGHT_METODO'
          );
          return;
        }
      }

      if (focusZone === 'ITEMS') {
        if (itemsActivos.length === 0) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          setFocusedItemIdx((i) => Math.min(itemsActivos.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (focusedItemIdx <= 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            setFocusedItemIdx((i) => Math.max(0, i - 1));
          }
          return;
        }
        if (e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          const it = itemsActivos[focusedItemIdx];
          if (it && !itemPagoMap.has(it.id)) {
            setSelectedItemIds((prev) =>
              prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
            );
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          setFocusZone(
            habilitaPropinas && metodoPago !== 'CONSUMO_INTERNO' ? 'RIGHT_PROPINA' : 'RIGHT_METODO'
          );
          return;
        }
      }

      if (focusZone === 'RIGHT_PROPINA') {
        const pcts = [0, 0.05, 0.1];
        const curIdx = pcts.findIndex(
          (p) => roundToColombianCash50(baseCobroActual * p).rounded === propinaValor
        );
        const effIdx = curIdx < 0 ? 0 : curIdx;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (effIdx <= 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            setPropinaValor(roundToColombianCash50(baseCobroActual * pcts[effIdx - 1]).rounded);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          const nextIdx = Math.min(pcts.length - 1, effIdx + 1);
          setPropinaValor(roundToColombianCash50(baseCobroActual * pcts[nextIdx]).rounded);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          setFocusZone('RIGHT_METODO');
          return;
        }
      }

      if (focusZone === 'RIGHT_METODO') {
        const curM = rightMetodos.indexOf(metodoPago);
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (curM <= 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            setMetodoPago(rightMetodos[curM - 1]);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          const nextM = Math.min(rightMetodos.length - 1, curM + 1);
          setMetodoPago(rightMetodos[nextM]);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          setFocusZone(
            habilitaPropinas && metodoPago !== 'CONSUMO_INTERNO' ? 'RIGHT_PROPINA' : 'ITEMS_MASTER_CHECK'
          );
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (metodoPago === 'EFECTIVO' || metodoPago === 'MIXTO') {
            setFocusZone('RIGHT_EFECTIVO_INPUT');
          } else if (metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial && pagosRegistrados.length === 0) {
            const areaIdx = AREAS_CONSUMO.findIndex((a) => a.id === areaConsumo);
            setConsumoAreaIdx(areaIdx >= 0 ? areaIdx : 0);
            setFocusZone('CONSUMO_AREA');
          } else {
            setFocusZone('RIGHT_NOTA');
          }
          return;
        }
      }

      if (focusZone === 'RIGHT_BILLETES') {
        const cols = 4;
        const cur = rightBilleteIdx < 0 ? 0 : rightBilleteIdx;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (cur % cols === 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            const nextIdx = cur - 1;
            setRightBilleteIdx(nextIdx);
            setPagoConEfectivo(rightBilletesOpts[nextIdx]);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          const nextIdx = Math.min(rightBilletesOpts.length - 1, cur + 1);
          setRightBilleteIdx(nextIdx);
          setPagoConEfectivo(rightBilletesOpts[nextIdx]);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (cur < cols) {
            setFocusZone('RIGHT_EFECTIVO_INPUT');
          } else {
            const nextIdx = cur - cols;
            setRightBilleteIdx(nextIdx);
            setPagoConEfectivo(rightBilletesOpts[nextIdx]);
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (cur + cols < rightBilletesOpts.length) {
            const nextIdx = cur + cols;
            setRightBilleteIdx(nextIdx);
            setPagoConEfectivo(rightBilletesOpts[nextIdx]);
          } else {
            // Desde la fila inferior de denominaciones baja directo al botón Cobrar
            setFocusZone('FINAL_CONFIRM');
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') {
          e.preventDefault();
          e.stopPropagation();
          setPagoConEfectivo(rightBilletesOpts[cur]);
          setFocusZone('FINAL_CONFIRM');
          return;
        }
      }

      if (focusZone === 'CONSUMO_AREA') {
        const cols = 2;
        const totalAreas = AREAS_CONSUMO.length;
        const selectAreaAt = (idx: number) => {
          const nextArea = AREAS_CONSUMO[idx];
          if (!nextArea) return;
          setConsumoAreaIdx(idx);
          setAreaConsumo(nextArea.id);
          setClienteCreditoNombre('');
          setConsumoNota('');
          setConsumoEmpIdx(0);
        };
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (consumoAreaIdx % cols === 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            selectAreaAt(consumoAreaIdx - 1);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          selectAreaAt(Math.min(totalAreas - 1, consumoAreaIdx + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (consumoAreaIdx < cols) {
            setFocusZone('RIGHT_METODO');
          } else {
            selectAreaAt(consumoAreaIdx - cols);
          }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'ArrowDown' && consumoAreaIdx + cols < totalAreas) {
            selectAreaAt(consumoAreaIdx + cols);
            return;
          }
          if (areaConsumo === 'Cortesía') {
            setTimeout(() => consumoNoteRef.current?.focus(), 15);
          } else if (operariosConsumoArea.length > 0) {
            setConsumoEmpIdx(0);
            setFocusZone('CONSUMO_EMPLEADO');
          } else {
            setFocusZone('FINAL_CONFIRM');
          }
          return;
        }
      }

      if (focusZone === 'CONSUMO_EMPLEADO') {
        const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
        const totalEmp = operariosConsumoArea.length;
        if (totalEmp === 0) {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            setFocusZone('CONSUMO_AREA');
          }
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (consumoEmpIdx % cols === 0) {
            setFocusZone('ITEMS_MASTER_CHECK');
          } else {
            setConsumoEmpIdx((i) => Math.max(0, i - 1));
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          setConsumoEmpIdx((i) => Math.min(totalEmp - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (consumoEmpIdx < cols) {
            setFocusZone('CONSUMO_AREA');
          } else {
            setConsumoEmpIdx((i) => Math.max(0, i - cols));
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (consumoEmpIdx + cols < totalEmp) {
            setConsumoEmpIdx((i) => Math.min(totalEmp - 1, i + cols));
          } else {
            setFocusZone('FINAL_CONFIRM');
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const chosen = operariosConsumoArea[consumoEmpIdx];
          if (chosen) {
            setClienteCreditoNombre(chosen.nombre_cajero);
          }
          setFocusZone('FINAL_CONFIRM');
          return;
        }
      }

      if (focusZone === 'FINAL_CONFIRM') {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          setFocusZone('ITEMS_MASTER_CHECK');
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (metodoPago === 'CONSUMO_INTERNO') {
            setFocusZone(
              areaConsumo !== 'Cortesía' && operariosConsumoArea.length > 0
                ? 'CONSUMO_EMPLEADO'
                : 'CONSUMO_AREA'
            );
          } else {
            setFocusZone('RIGHT_NOTA');
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void handlePrimaryRightAction();
          return;
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    focusZone,
    focusedItemIdx,
    itemsActivos,
    itemsPendientes,
    selectedItemIds,
    itemPagoMap,
    esSeleccionParcial,
    rightBilleteIdx,
    habilitaPropinas,
    metodoPago,
    pagosRegistrados.length,
    propinaValor,
    baseCobroActual,
    faltaMixEfectivo,
    montoACobrarAhora,
    consumoAreaIdx,
    consumoEmpIdx,
    areaConsumo,
    operariosConsumoArea,
    onClose,
    handlePrimaryRightAction,
    isUncommandedModalOpen,
  ]);

  return (
    <div
      ref={checkoutRootRef}
      data-pos-modal="true"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[10000] bg-zinc-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        className={`bg-white border border-zinc-300 w-full h-[96dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col overflow-hidden safe-area-pb transition-all ${
          showPartialPanel ? 'max-w-5xl' : 'max-w-2xl'
        }`}
      >
        {/* Cabecera */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="font-extrabold text-sm sm:text-base text-zinc-950 truncate">
              <span className="eliana-kbd">F12 — </span>Cobrar / Cerrar {ordenActiva.mesa_numero ? `Mesa ${ordenActiva.mesa_numero}` : ordenActiva.consecutivo}
            </h3>
            <p className="text-[11px] text-zinc-500 hidden sm:block">
              {showPartialPanel
                ? 'Desmarca los platos que no se cobrarán ahora para registrar un pago parcial.'
                : `Cobro total de ${itemsActivos.length} producto(s)${ordenActiva.mesero_nombre ? ` · Mesero: ${ordenActiva.mesero_nombre}` : ''}. Usa Pago Parcial si deseas dividir la cuenta.`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowPartialPanel((prev) => {
                  const next = !prev;
                  if (next) {
                    setFocusZone('ITEMS');
                  } else {
                    setSelectedItemIds(itemsPendientes.map((it) => it.id));
                    setFocusZone('RIGHT_BILLETES');
                  }
                  return next;
                });
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${
                showPartialPanel
                  ? 'bg-blue-600 text-white border-blue-700'
                  : 'bg-white hover:bg-zinc-100 text-zinc-800 border-zinc-300'
              }`}
            >
              {showPartialPanel ? 'Ocultar Ítems' : 'Pago Parcial / Dividir'}
            </button>
            <button onClick={onClose} className="w-8 h-8 border border-zinc-300 bg-white flex items-center justify-center text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Cuerpo en 1 o 2 Columnas según modo */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-y-auto lg:overflow-hidden">
          {/* COLUMNA IZQUIERDA (Oculta por defecto hasta activar Pago Parcial) */}
          {showPartialPanel && (
          <div
            onClick={() => setFocusZone('ITEMS')}
            className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-zinc-200 flex flex-col max-h-[38dvh] lg:max-h-none lg:min-h-0 overflow-hidden bg-white"
          >
            <div className="px-4 py-2.5 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between gap-2 shrink-0">
              <span className="text-xs font-bold text-zinc-800">
                Insumos del Ticket ({itemsActivos.length})
              </span>
              <label
                onClick={(e) => {
                  e.stopPropagation();
                  setFocusZone('ITEMS_MASTER_CHECK');
                }}
                className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border text-[11px] font-bold cursor-pointer select-none transition ${
                  focusZone === 'ITEMS_MASTER_CHECK'
                    ? 'bg-blue-50 border-blue-500 text-blue-900 ring-2 ring-blue-500/40'
                    : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <input
                  ref={masterCheckRef}
                  type="checkbox"
                  checked={itemsPendientes.length > 0 && selectedItemIds.length === itemsPendientes.length}
                  onChange={() => {
                    if (selectedItemIds.length === itemsPendientes.length && itemsPendientes.length > 0) {
                      setSelectedItemIds([]);
                    } else {
                      setSelectedItemIds(itemsPendientes.map((it) => it.id));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === ' ') {
                      e.stopPropagation();
                    }
                  }}
                  className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                />
                <span>
                  {itemsPendientes.length > 0 && selectedItemIds.length === itemsPendientes.length
                    ? 'Todos seleccionados'
                    : `Seleccionar todos (${selectedItemIds.length}/${itemsPendientes.length})`}
                </span>
              </label>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
              {itemsActivos.map((it, idx) => {
                const sub = Number(it.subtotal || 0);
                const taxInfo = it.producto_id ? prodTaxMap.get(it.producto_id) : undefined;
                const tarifa =
                  it.tarifa_impuesto !== undefined && it.tarifa_impuesto !== null
                    ? Number(it.tarifa_impuesto)
                    : taxInfo
                      ? taxInfo.impo + taxInfo.iva
                      : 8;
                const base = tarifa > 0 ? Math.round(sub / (1 + tarifa / 100)) : sub;
                const impo = sub - base;
                const taxLabel =
                  tarifa === 0
                    ? 'Exento (0%)'
                    : taxInfo && taxInfo.iva > 0 && taxInfo.impo === 0
                      ? `IVA (${tarifa}%)`
                      : `Impoconsumo (${tarifa}%)`;
                const pagoInfo = itemPagoMap.get(it.id);
                const checked = selectedItemIds.includes(it.id);
                const isFocused = focusZone === 'ITEMS' && focusedItemIdx === idx;

                return (
                  <label
                    key={it.id}
                    ref={(el) => {
                      itemRowRefs.current[idx] = el;
                    }}
                    onClick={() => {
                      setFocusedItemIdx(idx);
                      setFocusZone('ITEMS');
                    }}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition ${
                      pagoInfo
                        ? 'bg-emerald-50/60 opacity-80'
                        : checked
                          ? 'bg-blue-50/90'
                          : isFocused
                            ? 'bg-zinc-100 ring-1 ring-inset ring-blue-400'
                            : 'hover:bg-zinc-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        disabled={Boolean(pagoInfo)}
                        checked={checked || Boolean(pagoInfo)}
                        onChange={() => {
                          if (pagoInfo) return;
                          setSelectedItemIds((prev) =>
                            prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
                          );
                        }}
                        className="w-4 h-4 rounded accent-blue-600 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-xs text-zinc-900 truncate">
                          {it.cantidad}x {it.nombre_producto}
                        </div>
                        <div className="text-[11px] text-zinc-500 tabular-nums">
                          Base: {formatMoney(base)} · {taxLabel}: {formatMoney(impo)}
                        </div>
                        {pagoInfo && (
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            Pagado · Pago #{pagoInfo.numero} ({pagoInfo.metodo})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right font-extrabold text-sm tabular-nums text-zinc-950 shrink-0">
                      {formatMoney(sub)}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
          )}

          {/* COLUMNA DERECHA: Controles Únicos (Total o Selección Parcial) */}
          <div className={`${showPartialPanel ? 'lg:col-span-6' : 'lg:col-span-12'} p-4 overflow-y-auto space-y-3`}>
            {hasPendingKitchenItems && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900">
                <span className="font-semibold">
                  {pendingKitchenCount && pendingKitchenCount > 0
                    ? `Hay ${pendingKitchenCount} producto(s) sin comandar en cocina.`
                    : 'Hay productos sin comandar en cocina.'}
                </span>
                {onRequestSendComandaBeforePay && (
                  <button
                    type="button"
                    onClick={onRequestSendComandaBeforePay}
                    disabled={busyAction}
                    className="shrink-0 px-2.5 py-1 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-amber-900 font-bold text-[11px] transition cursor-pointer disabled:opacity-50"
                  >
                    Enviar pendientes a cocina
                  </button>
                )}
              </div>
            )}
            {/* Cuadre en Vivo */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-zinc-100 border border-zinc-200">
                <div className="text-zinc-500">Total Ticket</div>
                <div className="text-base font-extrabold tabular-nums text-zinc-950">
                  {metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial ? '$0' : formatMoney(totalFinalCobro)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-emerald-700">Pagado Parcial</div>
                <div className="text-base font-extrabold tabular-nums text-emerald-800">
                  {formatMoney(totalPagadoMulti)}
                </div>
              </div>
              <div
                className={`p-2.5 rounded-xl border ${
                  faltaPorCobrar === 0 && pagosRegistrados.length > 0
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <div>Falta por Cobrar</div>
                <div className="text-base font-extrabold tabular-nums">
                  {metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial ? '$0' : formatMoney(faltaPorCobrar)}
                </div>
                {redondeo50Total.adjustment !== 0 && !(metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) && (
                  <div className="text-[10px] font-semibold opacity-80 tabular-nums">
                    Ajuste $50: {redondeo50Total.adjustment > 0 ? '+' : ''}
                    {formatMoney(redondeo50Total.adjustment)}
                  </div>
                )}
              </div>
            </div>

            {/* Sumatoria destacada cuando solo hay algunos insumos marcados */}
            {esSeleccionParcial && (
              <div className="px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between text-xs">
                <span className="font-bold text-blue-950">
                  Insumos seleccionados ({selectedItemIds.length} de {itemsPendientes.length}):
                </span>
                <span className="font-extrabold text-base tabular-nums text-blue-900">
                  {formatMoney(sumaSeleccionados)}
                  {propinaValor > 0 ? ` + ${formatMoney(propinaValor)} prop. = ${formatMoney(montoACobrarAhora)}` : ''}
                </span>
              </div>
            )}

            {ningunSeleccionado && (
              <div className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                Marca uno o más insumos a la izquierda para registrar un cobro parcial o total.
              </div>
            )}

            {/* Servicio Voluntario (0% Impoconsumo — excluido de ventas_diarias) */}
            {habilitaPropinas && !(metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) && (
              <div className="space-y-1">
                <div
                  className={`bg-blue-50/60 border border-blue-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs transition ${
                    focusZone === 'RIGHT_PROPINA' ? 'ring-2 ring-blue-500' : ''
                  }`}
                >
                  <span className="font-semibold text-zinc-700">
                    {esSeleccionParcial
                      ? 'Servicio Voluntario (0% Imp.) cobro:'
                      : 'Servicio Voluntario (0% Imp.):'}
                  </span>
                  <div className="flex items-center gap-1">
                    {[0, 0.05, 0.1].map((pct) => {
                      const valPct = calcularServicioVoluntario(baseCobroActual, pct);
                      const isAct = propinaValor === valPct;
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setPropinaValor(valPct);
                            setFocusZone('RIGHT_PROPINA');
                          }}
                          className={`px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer ${
                            isAct
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-700'
                          }`}
                        >
                          {pct * 100}%
                        </button>
                      );
                    })}
                    <CurrencyInput
                      value={propinaValor}
                      onValueChange={(num) => setPropinaValor(num)}
                      placeholder="$0"
                      className="w-24 px-2 py-1 border border-zinc-300 rounded-md text-xs font-bold tabular-nums text-right bg-white"
                    />
                  </div>
                </div>
                {propinaParcialAcumulada > 0 && (
                  <div className="text-[11px] text-emerald-700 font-semibold px-1 tabular-nums">
                    Servicio en abonos: {formatMoney(propinaParcialAcumulada)} · Total servicio mesa: {formatMoney(propinaTotalTicket)}
                  </div>
                )}
              </div>
            )}

            {/* Resumen explícito: Consumo, Domicilio, Servicio Voluntario (0%) y Total a Pagar */}
            {!(metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) && (
              <div className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1 text-xs tabular-nums">
                <div className="flex justify-between text-zinc-600">
                  <span>Subtotal Consumo:</span>
                  <span className="font-semibold text-zinc-900">
                    {formatMoney(Math.max(0, Number(ordenActiva.subtotal_bruto || 0) - descuentoValor))}
                  </span>
                </div>
                {Number(ordenActiva.costo_domicilio || 0) > 0 && (
                  <div className="flex justify-between text-zinc-600">
                    <span>Domicilio:</span>
                    <span className="font-semibold text-zinc-900">
                      {formatMoney(Number(ordenActiva.costo_domicilio || 0))}
                    </span>
                  </div>
                )}
                {(habilitaPropinas || propinaTotalTicket > 0) && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Servicio Voluntario (0%):</span>
                    <span className="font-semibold">{formatMoney(propinaTotalTicket)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-1 border-t border-zinc-200 font-extrabold text-zinc-950">
                  <span>Total a Pagar:</span>
                  <span>{formatMoney(totalFinalCobro)}</span>
                </div>
              </div>
            )}

            {/* Descuento Global compacto (en cobro completo) */}
            {!esSeleccionParcial && metodoPago !== 'CONSUMO_INTERNO' && (
              <div className="flex items-center justify-between gap-2 text-xs px-1">
                <label className="font-semibold text-zinc-700">Descuento Global ($):</label>
                <CurrencyInput
                  value={descuentoValor}
                  onValueChange={(num) => setDescuentoValor(num)}
                  placeholder="0"
                  className="w-32 px-2.5 py-1 border border-zinc-300 rounded-lg text-xs font-bold tabular-nums text-right bg-white"
                />
              </div>
            )}

            {/* Lista de Pagos Registrados */}
            {pagosRegistrados.length > 0 && (
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-2">
                <div className="text-xs font-bold text-zinc-800">
                  Transacciones Registradas en este Ticket ({pagosRegistrados.length})
                </div>
                <div className="space-y-1.5 max-h-28 overflow-y-auto">
                  {pagosRegistrados.map((pg, idx) => (
                    <div
                      key={pg.id || idx}
                      className="px-3 py-2 rounded-lg bg-white border border-zinc-200 flex items-center justify-between text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-zinc-900">
                          Pago #{pg.numero_pago} · {pg.metodo_pago}
                        </span>
                        {pg.nota && <span className="ml-1.5 text-zinc-500">({pg.nota})</span>}
                        {Number(pg.propina_monto || 0) > 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            Propina +{formatMoney(pg.propina_monto || 0)}
                          </span>
                        )}
                        {pg.metodo_pago === 'EFECTIVO' && (
                          <span className="ml-2 text-blue-700 font-semibold">
                            Pagó {formatMoney(pg.monto_recibido)} · Devuelta {formatMoney(pg.cambio_devuelto)}
                          </span>
                        )}
                        {pg.items_pagados && pg.items_pagados.length > 0 && (
                          <div className="text-[11px] text-zinc-500 truncate">
                            {pg.items_pagados.map((i) => `${i.cantidad}x ${i.nombre_producto}`).join(', ')}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-extrabold tabular-nums">{formatMoney(pg.monto_aplicado)}</span>
                        <button
                          type="button"
                          onClick={() => void handleEliminarPago(pg, idx)}
                          className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Controles Únicos de Pago */}
            {(pagosRegistrados.length === 0 || faltaPorCobrar > 0) && (
              <>
                <div
                  className={`grid ${
                    !esSeleccionParcial && pagosRegistrados.length === 0
                      ? 'grid-cols-3 sm:grid-cols-6'
                      : 'grid-cols-5'
                  } gap-1 bg-zinc-100 p-1 rounded-xl border transition ${
                    focusZone === 'RIGHT_METODO' ? 'ring-2 ring-blue-500 border-blue-400' : 'border-zinc-200'
                  }`}
                >
                  {(
                    [
                      { id: 'EFECTIVO' as const, label: 'EFECTIVO' },
                      { id: 'DATAFONO' as const, label: 'DATÁFONO' },
                      { id: 'TRANSFERENCIA' as const, label: 'TRANSF.' },
                      { id: 'CREDITO' as const, label: 'CRÉDITO' },
                      { id: 'MIXTO' as const, label: 'MIXTO' },
                      ...(!esSeleccionParcial && pagosRegistrados.length === 0
                        ? [{ id: 'CONSUMO_INTERNO' as const, label: 'CONSUMO' }]
                        : []),
                    ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setMetodoPago(m.id);
                        setDrawerStepReady(false);
                      }}
                      className={`py-2 rounded-lg text-[11px] font-bold cursor-pointer ${
                        metodoPago === m.id ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-950'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {(metodoPago === 'EFECTIVO' || metodoPago === 'MIXTO') && (
                  <div
                    className={`bg-zinc-50 border rounded-xl p-3 space-y-2.5 text-xs transition ${
                      focusZone === 'RIGHT_EFECTIVO_INPUT' || focusZone === 'RIGHT_BILLETES'
                        ? 'border-blue-400 ring-2 ring-blue-500/40'
                        : 'border-zinc-200'
                    }`}
                  >
                    {metodoPago === 'MIXTO' && (
                      <>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="font-semibold text-zinc-700">Datáfono</label>
                            <CurrencyInput
                              value={mixDat}
                              onValueChange={(num) => setMixDat(num)}
                              placeholder="0"
                              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg font-bold mt-1 bg-white tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-zinc-700">Transferencia</label>
                            <CurrencyInput
                              value={mixTrf}
                              onValueChange={(num) => setMixTrf(num)}
                              placeholder="0"
                              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg font-bold mt-1 bg-white tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-zinc-700">Crédito</label>
                            <CurrencyInput
                              value={mixCred}
                              onValueChange={(num) => setMixCred(num)}
                              placeholder="0"
                              className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg font-bold mt-1 bg-white tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between font-bold text-amber-950">
                          <span>Falta para completar en Efectivo:</span>
                          <span className="text-sm tabular-nums">{formatMoney(faltaMixEfectivo)}</span>
                        </div>
                      </>
                    )}

                    <div className="flex items-center justify-between font-semibold text-zinc-700">
                      <span>Dinero entregado ($):</span>
                      <span className="text-[11px] text-zinc-500">
                        Usa flechas y <kbd className="px-1 py-0.5 bg-white border border-zinc-300 rounded font-mono text-[10px]">ESPACIO</kbd> para elegir billete
                      </span>
                    </div>
                    <CurrencyInput
                      ref={rightEfInputRef}
                      value={pagoConEfectivo}
                      onFocus={() => setFocusZone('RIGHT_EFECTIVO_INPUT')}
                      onValueChange={(num) => {
                        setPagoConEfectivo(num);
                        setRightBilleteIdx(-1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          setFocusZone('RIGHT_METODO');
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          setFocusZone('RIGHT_BILLETES');
                        } else if (e.key === 'ArrowLeft') {
                          const input = e.currentTarget;
                          if ((input.selectionStart ?? 0) === 0 && showPartialPanel) {
                            e.preventDefault();
                            e.stopPropagation();
                            setFocusZone('ITEMS_MASTER_CHECK');
                          }
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          setFocusZone('FINAL_CONFIRM');
                        }
                      }}
                      placeholder="Ingresa monto entregado..."
                      className="w-full px-3 py-2 bg-white border border-zinc-300 focus:border-blue-600 rounded-xl text-lg font-extrabold tabular-nums outline-none"
                    />
                    <div
                      className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between ${
                        faltaDirecto > 0
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : cambioDirecto > 0
                            ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      <span className="text-xs font-extrabold uppercase tracking-wide">
                        {faltaDirecto > 0
                          ? 'Falta por recibir:'
                          : cambioDirecto > 0
                            ? 'Devuelta / Cambio a entregar:'
                            : 'Pago Exacto · Devuelta:'}
                      </span>
                      <span className="text-2xl sm:text-3xl font-black tabular-nums leading-none">
                        {faltaDirecto > 0 ? formatMoney(faltaDirecto) : formatMoney(cambioDirecto)}
                      </span>
                    </div>
                    <div
                      className={`grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg ${
                        focusZone === 'RIGHT_BILLETES' ? 'ring-2 ring-blue-500 bg-blue-50/60' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setPagoConEfectivo(metodoPago === 'MIXTO' ? faltaMixEfectivo : montoACobrarAhora);
                          setRightBilleteIdx(0);
                          setFocusZone('RIGHT_BILLETES');
                        }}
                        className={`px-3 py-1.5 rounded-lg border font-bold cursor-pointer ${
                          (focusZone === 'RIGHT_BILLETES' && rightBilleteIdx === 0) ||
                          pagoConEfectivo === (metodoPago === 'MIXTO' ? faltaMixEfectivo : montoACobrarAhora)
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-800'
                        }`}
                      >
                        Exacto
                      </button>
                      {BILLETES.map((b, bIdx) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => {
                            setPagoConEfectivo(b);
                            setRightBilleteIdx(bIdx + 1);
                            setFocusZone('RIGHT_BILLETES');
                          }}
                          className={`px-3 py-1.5 rounded-lg border font-bold tabular-nums cursor-pointer ${
                            (focusZone === 'RIGHT_BILLETES' && rightBilleteIdx === bIdx + 1) ||
                            pagoConEfectivo === b
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-800'
                          }`}
                        >
                          {formatMoney(b)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {metodoPago === 'DATAFONO' && (
                  <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 text-xs">
                    <label className="font-semibold text-zinc-700 block mb-1">
                      Comisión Bancaria Datáfono (opcional $)
                    </label>
                    <CurrencyInput
                      value={comisionTarjeta}
                      onValueChange={(num) => setComisionTarjeta(num)}
                      placeholder="0"
                      className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-lg font-bold tabular-nums"
                    />
                  </div>
                )}

                {requiresCreditClient && (
                  <div
                    className={`rounded-xl p-3 space-y-2 text-xs border ${
                      creditClientMissing || creditClientError
                        ? 'bg-rose-50/70 border-rose-300'
                        : 'bg-emerald-50/50 border-emerald-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-zinc-800">
                        Cliente Registrado para Crédito <span className="text-rose-600">*</span>
                      </div>
                      {onNavigateCreateClientForCheckout && (
                        <button
                          type="button"
                          onClick={handleTriggerCreateClient}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-bold cursor-pointer transition"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          + Crear Cliente
                        </button>
                      )}
                    </div>

                    <div className="relative">
                      <input
                        ref={clienteCreditoInputRef}
                        type="text"
                        value={clienteCreditoNombre}
                        onFocus={() => {
                          setCreditComboOpen(true);
                          setCreditComboHighlightIdx(0);
                        }}
                        onBlur={() => {
                          setTimeout(() => setCreditComboOpen(false), 160);
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setClienteCreditoNombre(val);
                          setSelectedCreditoClienteId(null);
                          setClienteCreditoTel('');
                          setCreditComboOpen(true);
                          setCreditComboHighlightIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            e.stopPropagation();
                            setCreditComboOpen(true);
                            setCreditComboHighlightIdx((prev) =>
                              filteredCreditClientes.length === 0
                                ? 0
                                : Math.min(filteredCreditClientes.length - 1, prev + 1)
                            );
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            e.stopPropagation();
                            setCreditComboHighlightIdx((prev) => Math.max(0, prev - 1));
                          } else if (e.key === 'Enter' && creditComboOpen) {
                            e.preventDefault();
                            e.stopPropagation();
                            const target = filteredCreditClientes[creditComboHighlightIdx];
                            if (target) {
                              handleSelectCreditCliente(target);
                            }
                          } else if (e.key === 'Escape' && creditComboOpen) {
                            e.preventDefault();
                            e.stopPropagation();
                            setCreditComboOpen(false);
                          }
                        }}
                        placeholder="Buscar por nombre o teléfono..."
                        aria-autocomplete="list"
                        aria-expanded={creditComboOpen}
                        role="combobox"
                        className={`w-full px-3 py-2 bg-white border rounded-lg font-semibold outline-none ${
                          creditClientMissing || creditClientError
                            ? 'border-rose-500 ring-1 ring-rose-400'
                            : 'border-emerald-500 focus:border-emerald-600'
                        }`}
                      />

                      {creditComboOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-zinc-300 rounded-xl shadow-xl overflow-hidden max-h-56 flex flex-col">
                          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
                            {filteredCreditClientes.length === 0 ? (
                              <div className="px-3 py-2.5 text-[11px] text-zinc-500">
                                Sin coincidencias en clientes registrados.
                              </div>
                            ) : (
                              filteredCreditClientes.slice(0, 30).map((c, idx) => {
                                const saldo = getClienteSaldoCartera(c);
                                const isHi = idx === creditComboHighlightIdx;
                                const isSel = c.id === selectedCreditoClienteId;
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onMouseDown={(ev) => {
                                      ev.preventDefault();
                                      handleSelectCreditCliente(c);
                                    }}
                                    onMouseEnter={() => setCreditComboHighlightIdx(idx)}
                                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition ${
                                      isHi ? 'bg-blue-50' : isSel ? 'bg-emerald-50/70' : 'hover:bg-zinc-50'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-zinc-900 truncate">{c.nombre}</div>
                                      <div className="text-[10px] text-zinc-500 truncate">
                                        {c.telefono || 'Sin teléfono'}
                                        {c.direccion ? ` · ${c.direccion}` : ''}
                                      </div>
                                    </div>
                                    <span
                                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                        saldo > 0
                                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                          : 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                      }`}
                                    >
                                      {saldo > 0 ? `Saldo ${formatMoney(saldo)}` : 'Paz y salvo'}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                          {onNavigateCreateClientForCheckout && (
                            <button
                              type="button"
                              onMouseDown={(ev) => {
                                ev.preventDefault();
                                handleTriggerCreateClient();
                              }}
                              className="w-full px-3 py-2 bg-zinc-50 hover:bg-zinc-100 border-t border-zinc-200 text-[11px] font-bold text-blue-700 flex items-center gap-1.5 cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              + Crear Cliente
                              {!selectedCreditoCliente && clienteCreditoNombre.trim()
                                ? ` "${clienteCreditoNombre.trim()}"`
                                : ''}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {selectedCreditoCliente ? (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-800 font-semibold">
                        <span className="truncate">
                          Seleccionado: <strong>{selectedCreditoCliente.nombre}</strong>
                          {selectedCreditoCliente.telefono ? ` · ${selectedCreditoCliente.telefono}` : ''}
                        </span>
                        <span className="shrink-0">
                          Saldo: {formatMoney(getClienteSaldoCartera(selectedCreditoCliente))}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-bold text-rose-700">
                        {creditClientError || STRICT_CREDIT_CLIENT_ERROR}
                      </div>
                    )}
                  </div>
                )}

                {metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial && pagosRegistrados.length === 0 && (
                  <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-2.5 text-xs">
                    <div className="font-bold text-zinc-900">
                      Consumo Interno — Selecciona Cargo / Área ($0 Caja)
                    </div>
                    <div
                      className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl ${
                        focusZone === 'CONSUMO_AREA' ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''
                      }`}
                    >
                      {AREAS_CONSUMO.map((area, aIdx) => (
                        <button
                          key={area.id}
                          type="button"
                          onClick={() => {
                            setAreaConsumo(area.id);
                            setConsumoAreaIdx(aIdx);
                            setConsumoEmpIdx(0);
                            setClienteCreditoNombre('');
                            setConsumoNota('');
                            setFocusZone('CONSUMO_AREA');
                          }}
                          className={`py-2 px-2.5 rounded-xl border font-bold text-left cursor-pointer ${
                            areaConsumo === area.id
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-white text-zinc-700 border-zinc-300'
                          } ${focusZone === 'CONSUMO_AREA' && consumoAreaIdx === aIdx ? 'ring-2 ring-blue-500' : ''}`}
                        >
                          {area.label}
                        </button>
                      ))}
                    </div>
                    {areaConsumo === 'Cortesía' ? (
                      <textarea
                        ref={consumoNoteRef}
                        rows={3}
                        value={consumoNota}
                        onChange={(e) => setConsumoNota(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' && (e.currentTarget.selectionStart ?? 0) === 0) {
                            e.preventDefault();
                            e.stopPropagation();
                            setFocusZone('CONSUMO_AREA');
                          } else if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            setFocusZone('FINAL_CONFIRM');
                          }
                        }}
                        placeholder="Ej: Cortesía visita ingenieros / degustación..."
                        className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-xl text-xs"
                      />
                    ) : (
                      <div
                        className={`grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1 rounded-xl ${
                          focusZone === 'CONSUMO_EMPLEADO' ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''
                        }`}
                      >
                        {operariosConsumoArea.length === 0 ? (
                          <div className="col-span-full py-3 text-center text-zinc-500 font-medium">
                            No hay personal registrado en {areaConsumo}.
                          </div>
                        ) : (
                          operariosConsumoArea.map((op, empIdx) => {
                            const isSelected = clienteCreditoNombre === op.nombre_cajero;
                            const isFocused = focusZone === 'CONSUMO_EMPLEADO' && consumoEmpIdx === empIdx;
                            return (
                              <button
                                key={op.id}
                                type="button"
                                onClick={() => {
                                  setClienteCreditoNombre(op.nombre_cajero);
                                  setConsumoEmpIdx(empIdx);
                                  setFocusZone('FINAL_CONFIRM');
                                }}
                                className={`p-2 rounded-xl border text-left cursor-pointer transition ${
                                  isSelected
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-100'
                                } ${isFocused ? 'ring-2 ring-blue-500 border-blue-500' : ''}`}
                              >
                                <div className="font-bold truncate">{op.nombre_cajero}</div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Observación / Persona (aplica a cobro parcial o saldo final) */}
                {!(metodoPago === 'CONSUMO_INTERNO' && !esSeleccionParcial) && (
                  <input
                    ref={rightNotaRef}
                    type="text"
                    value={pagoNota}
                    onFocus={() => setFocusZone('RIGHT_NOTA')}
                    onChange={(e) => setPagoNota(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        e.stopPropagation();
                        setFocusZone(
                          metodoPago === 'EFECTIVO' || metodoPago === 'MIXTO'
                            ? 'RIGHT_BILLETES'
                            : 'RIGHT_METODO'
                        );
                      } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        setFocusZone('FINAL_CONFIRM');
                      }
                    }}
                    placeholder="Observación / Persona (opcional)"
                    className={`w-full px-3 py-2 border rounded-xl text-xs bg-white outline-none transition ${
                      focusZone === 'RIGHT_NOTA'
                        ? 'border-blue-600 ring-2 ring-blue-500/40'
                        : 'border-zinc-300 focus:border-blue-600'
                    }`}
                  />
                )}
              </>
            )}

            {ordenActiva.canal_venta === 'SALON_MESA' && !esSeleccionParcial && (
              <div className="px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 space-y-1.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-zinc-800">
                  <input
                    type="checkbox"
                    checked={mantenerMesaOcupada}
                    onChange={(e) => setMantenerMesaOcupada(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600 cursor-pointer"
                  />
                  <span>El cliente pagó por adelantado y sigue ocupando la mesa</span>
                </label>
                {mantenerMesaOcupada && (
                  <input
                    type="text"
                    value={motivoPostPago}
                    onChange={(e) => setMotivoPostPago(e.target.value)}
                    placeholder="Motivo breve (ej: Consumiendo en mesa)..."
                    className="w-full px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-[11px]"
                  />
                )}
              </div>
            )}

            <button
              ref={finalConfirmRef}
              type="button"
              disabled={busyAction || rightEfInsuficiente || ningunSeleccionado || creditClientMissing}
              onClick={() => void handlePrimaryRightAction()}
              className={`w-full py-3.5 rounded-xl disabled:opacity-45 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition ${
                esSeleccionParcial
                  ? 'bg-zinc-900 hover:bg-zinc-800'
                  : drawerStepReady
                    ? 'bg-blue-600 hover:bg-blue-700 ring-2 ring-blue-300'
                    : 'bg-emerald-600 hover:bg-emerald-700'
              } ${focusZone === 'FINAL_CONFIRM' ? 'ring-4 ring-blue-300' : ''}`}
            >
              {esSeleccionParcial ? <Plus className="w-4 h-4" /> : <Check className="w-4 h-4" />}
              {ningunSeleccionado
                ? 'Selecciona al menos 1 insumo a la izquierda'
                : creditClientMissing
                  ? STRICT_CREDIT_CLIENT_ERROR
                  : rightEfInsuficiente
                    ? `Falta ${formatMoney(faltaDirecto)} en efectivo`
                  : esSeleccionParcial
                    ? `Cobro Parcial (${formatMoney(montoACobrarAhora)})`
                    : metodoPago === 'CONSUMO_INTERNO' && pagosRegistrados.length === 0
                      ? 'Registrar Consumo Interno ($0 Caja)'
                      : drawerStepReady
                        ? 'Confirmar Pago e Imprimir Ticket (Enter)'
                        : pagosRegistrados.length > 0 && faltaPorCobrar > 0
                          ? `Cobrar Saldo (${formatMoney(faltaPorCobrar)})`
                          : 'Cobrar'}
            </button>

            <div className="flex items-center justify-end gap-2 pt-0.5">
              {drawerStepReady && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setDrawerStepReady(false)}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 cursor-pointer"
                >
                  Cambiar método de pago
                </button>
              )}
              <button
                type="button"
                disabled={busyAction}
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-[11px] font-semibold text-zinc-600 cursor-pointer transition"
              >
                {drawerStepReady
                  ? 'Cancelar confirmación de pago y mantener cuenta (Esc)'
                  : 'Cancelar cobro y volver al pedido (Esc)'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
