'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, Printer, Receipt, Search, UserCheck, UserPlus, Wallet } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr, formatColombiaTime } from '@/lib/dateUtils';
import { normalizePhoneDigits, normalizeSearchText } from '@/lib/posClientesUtils';
import type { ElianaPosConfig } from '@/lib/posConfig';
import { printThermalTicket, type ThermalTicketData } from '@/lib/posHardwareBridge';
import PosCheckoutModal, { type AbonoPagoLeg, type ConfirmarAbonoPayload } from './PosCheckoutModal';
import type {
  ClienteCreditoResumen,
  CreditoMovimiento,
  PosOrden,
} from './types';

export type CarteraEstadoFilter = 'PENDIENTE' | 'PAZ_Y_SALVO' | 'TODOS';
export type CarteraPeriodoFilter = 'TURNO_ACTUAL' | 'HOY' | 'ULTIMOS_30_DIAS' | 'RANGO' | 'TODOS';

export interface CarteraFilterOptions {
  estado?: CarteraEstadoFilter;
  query?: string;
  periodo?: CarteraPeriodoFilter;
  fechaDesde?: string;
  fechaHasta?: string;
  todayStr?: string;
  activeSesionId?: string | null;
}

export interface CarteraRecaudoResumen {
  totalCarteraPendiente: number;
  totalRecaudado: number;
  recaudoEfectivo: number;
  recaudoDatafono: number;
  recaudoTransferencia: number;
  cantidadAbonos: number;
}

/**
 * Resta N días a una fecha YYYY-MM-DD de forma pura sin zonas horarias del navegador.
 */
function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!m) return dateStr;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/**
 * Determina si un movimiento de cartera pertenece al período/rango seleccionado.
 */
export function matchesCarteraPeriodo(
  mov: CreditoMovimiento,
  options: Pick<CarteraFilterOptions, 'periodo' | 'fechaDesde' | 'fechaHasta' | 'todayStr' | 'activeSesionId'>
): boolean {
  const periodo = options.periodo || 'TODOS';
  if (periodo === 'TODOS') return true;
  const today = (options.todayStr || getColombiaDateStr()).slice(0, 10);
  const movFecha = String(mov.fecha || mov.created_at || '').slice(0, 10);

  if (periodo === 'TURNO_ACTUAL') {
    if (!options.activeSesionId) return movFecha === today;
    return mov.sesion_caja_id === options.activeSesionId;
  }
  if (periodo === 'HOY') {
    return movFecha === today;
  }
  if (periodo === 'ULTIMOS_30_DIAS') {
    const minFecha = shiftIsoDate(today, -30);
    return movFecha >= minFecha && movFecha <= today;
  }
  if (periodo === 'RANGO') {
    const desde = (options.fechaDesde || '').trim();
    const hasta = (options.fechaHasta || '').trim();
    if (desde && movFecha < desde) return false;
    if (hasta && movFecha > hasta) return false;
    return true;
  }
  return true;
}

/**
 * Filtra clientes y sus tickets por estado (saldo pendiente / paz y salvo / todos),
 * búsqueda simultánea por nombre, teléfono (normalizado) o consecutivo (POS-... / OFF-...),
 * y período de movimientos.
 */
export function filterCarteraClientes(
  entries: ReadonlyArray<{
    cliente: ClienteCreditoResumen;
    tickets: CreditTicketGroup[];
    openTicketsCount: number;
  }>,
  options: CarteraFilterOptions = {}
) {
  const estado = options.estado || 'PENDIENTE';
  const rawQuery = String(options.query || '').trim();
  const qNorm = normalizeSearchText(rawQuery);
  const qDigits = normalizePhoneDigits(rawQuery);
  const periodo = options.periodo || 'TODOS';

  return entries.filter(({ cliente, tickets }) => {
    const saldo = Math.max(0, Number(cliente.saldo || 0));
    if (estado === 'PENDIENTE' && saldo <= 0) return false;
    if (estado === 'PAZ_Y_SALVO' && saldo > 0) return false;

    if (periodo !== 'TODOS') {
      const movs = cliente.movimientos || [];
      const hasMovInPeriodo = movs.some((m) => matchesCarteraPeriodo(m, options));
      // Si el estado es PENDIENTE y no hay movimientos en la ventana pero no tiene movimientos locales, conservar si no es TURNO_ACTUAL/RANGO
      if (!hasMovInPeriodo) {
        return false;
      }
    }

    if (!rawQuery) return true;

    const nameMatch = qNorm ? normalizeSearchText(cliente.cliente_nombre).includes(qNorm) : false;
    const telDigits = normalizePhoneDigits(cliente.cliente_telefono);
    const phoneMatch = qDigits.length >= 2 && telDigits.includes(qDigits);
    const consecMatch =
      qNorm.length > 0 &&
      (tickets.some((t) => normalizeSearchText(t.consecutivo).includes(qNorm)) ||
        (cliente.movimientos || []).some((m) =>
          normalizeSearchText(m.orden_consecutivo || '').includes(qNorm)
        ));

    return nameMatch || phoneMatch || consecMatch;
  });
}

/**
 * Calcula el resumen de cartera pendiente y total recaudado (Efectivo / Datáfono / Transferencia)
 * sobre el conjunto de clientes y el filtro de período activos.
 */
export function computeCarteraRecaudoResumen(
  entries: ReadonlyArray<{
    cliente: ClienteCreditoResumen;
    tickets: CreditTicketGroup[];
    openTicketsCount: number;
  }>,
  options: CarteraFilterOptions = {}
): CarteraRecaudoResumen {
  let totalCarteraPendiente = 0;
  let recaudoEfectivo = 0;
  let recaudoDatafono = 0;
  let recaudoTransferencia = 0;
  let cantidadAbonos = 0;
  const seenAbonoIds = new Set<string>();

  for (const { cliente } of entries) {
    totalCarteraPendiente += Math.max(0, Number(cliente.saldo || 0));
    for (const mov of cliente.movimientos || []) {
      if (mov.tipo !== 'ABONO') continue;
      if (!matchesCarteraPeriodo(mov, options)) continue;
      const dedupKey = mov.idempotency_key || mov.id;
      if (dedupKey && seenAbonoIds.has(dedupKey)) continue;
      if (dedupKey) seenAbonoIds.add(dedupKey);

      const monto = Math.max(0, Number(mov.monto || 0));
      const metodo = String(mov.metodo_pago || 'EFECTIVO').trim().toUpperCase();
      if (metodo === 'DATAFONO') {
        recaudoDatafono += monto;
      } else if (metodo === 'TRANSFERENCIA') {
        recaudoTransferencia += monto;
      } else {
        recaudoEfectivo += monto;
      }
      cantidadAbonos += 1;
    }
  }

  return {
    totalCarteraPendiente,
    totalRecaudado: recaudoEfectivo + recaudoDatafono + recaudoTransferencia,
    recaudoEfectivo,
    recaudoDatafono,
    recaudoTransferencia,
    cantidadAbonos,
  };
}

export interface CreditTicketItemSummary {
  nombre: string;
  cantidad: number;
  subtotal: number;
}

export interface CreditTicketGroup {
  key: string;
  ordenId: string | null;
  consecutivo: string;
  fecha: string;
  canalLabel: string;
  valorInicial: number;
  totalAbonado: number;
  saldoRestante: number;
  items: CreditTicketItemSummary[];
  abonos: CreditoMovimiento[];
  ordenOriginal: PosOrden | null;
}

export interface BuildAbonoReceiptInput {
  clienteNombre: string;
  clienteTelefono?: string;
  consecutivo: string;
  fecha?: string;
  hora?: string;
  cajaNombre: string;
  cajeroNombre: string;
  montoAbonado: number;
  pagosAbono: AbonoPagoLeg[];
  efectivoRecibido?: number;
  cambioEntregado?: number;
  saldoAnterior: number;
  saldoRestante: number;
  nota?: string;
  config?: ElianaPosConfig;
}

/**
 * Construye el payload térmico para recibo de abono de cartera.
 * Título único sin "/": COMPROBANTE DE ABONO CARTERA.
 */
export function buildAbonoCarteraThermalPayload(input: BuildAbonoReceiptInput): ThermalTicketData {
  const fecha = input.fecha || getColombiaDateStr();
  const metodoResumen =
    input.pagosAbono.length === 1
      ? input.pagosAbono[0].metodo_pago
      : input.pagosAbono.length > 1
        ? `MIXTO (${input.pagosAbono.map((p) => `${p.metodo_pago} ${formatMoney(p.monto)}`).join(' + ')})`
        : 'EFECTIVO';

  const efLeg = input.pagosAbono.find((p) => p.metodo_pago === 'EFECTIVO')?.monto || 0;
  const datLeg = input.pagosAbono.find((p) => p.metodo_pago === 'DATAFONO')?.monto || 0;
  const trfLeg = input.pagosAbono.find((p) => p.metodo_pago === 'TRANSFERENCIA')?.monto || 0;

  return {
    titulo: 'COMPROBANTE DE ABONO CARTERA',
    subtitulo: input.consecutivo ? `Ticket abonado: ${input.consecutivo}` : undefined,
    consecutivo: input.consecutivo || 'ABONO',
    fecha,
    canal: 'MOSTRADOR_LLEVAR',
    caja: input.cajaNombre,
    cajero: input.cajeroNombre,
    clienteNombre: input.clienteNombre,
    clienteTelefono: input.clienteTelefono || undefined,
    items: input.pagosAbono.map((p) => ({
      nombre: `Abono ${p.metodo_pago}`,
      cantidad: 1,
      precioUnitario: p.monto,
      subtotal: p.monto,
      tarifaImpoconsumo: 0,
    })),
    subtotal: input.montoAbonado,
    descuento: 0,
    propina: 0,
    total: input.montoAbonado,
    resumenImpoconsumo: {
      baseGravable8: 0,
      impoconsumo8: 0,
      excluido0: input.montoAbonado,
      propina0: 0,
    },
    metodoPago: metodoResumen,
    pagoEfectivo: efLeg,
    pagoDatafono: datLeg,
    pagoTransferencia: trfLeg,
    efectivoRecibido: input.efectivoRecibido || (efLeg > 0 ? efLeg : undefined),
    cambio: input.cambioEntregado || 0,
    notaGeneral: [
      `Saldo anterior: ${formatMoney(input.saldoAnterior)}`,
      `Saldo restante: ${formatMoney(Math.max(0, input.saldoRestante))}`,
      input.nota ? `Nota: ${input.nota}` : '',
    ]
      .filter(Boolean)
      .join(' | '),
    footer: 'Recaudo de cartera - No duplica venta ni Impoconsumo',
  };
}

/**
 * Agrupa los movimientos de crédito de un cliente por ticket (consecutivo / orden_id)
 * y enlaza con el detalle de la orden original si está disponible.
 */
export function buildClientCreditTickets(
  cliente: ClienteCreditoResumen,
  ordenes: ReadonlyArray<PosOrden>
): CreditTicketGroup[] {
  const ordenById = new Map<string, PosOrden>();
  const ordenByConsec = new Map<string, PosOrden>();
  for (const o of ordenes) {
    if (o.id) ordenById.set(o.id, o);
    if (o.consecutivo) ordenByConsec.set(o.consecutivo.trim().toUpperCase(), o);
  }

  const groups = new Map<string, CreditTicketGroup>();
  const unlinkedAbonos: CreditoMovimiento[] = [];

  for (const m of cliente.movimientos || []) {
    const consec = String(m.orden_consecutivo || '').trim();
    const ordId = m.orden_id || null;
    if (m.tipo === 'CARGO_CREDITO') {
      const key = ordId || (consec ? `CONSEC:${consec.toUpperCase()}` : `MOV:${m.id}`);
      const ord =
        (ordId ? ordenById.get(ordId) : undefined) ||
        (consec ? ordenByConsec.get(consec.toUpperCase()) : undefined) ||
        null;
      const canalLabel = ord
        ? ord.canal_venta === 'SALON_MESA'
          ? `Mesa ${ord.mesa_numero || '—'}`
          : ord.canal_venta === 'DOMICILIO'
            ? 'Domicilio'
            : 'Mostrador'
        : 'Crédito';
      const items: CreditTicketItemSummary[] = ord
        ? (ord.items || [])
            .filter((it) => it.estado_comanda !== 'ANULADO')
            .map((it) => ({
              nombre: it.nombre_producto,
              cantidad: Number(it.cantidad || 1),
              subtotal: Number(it.subtotal || 0),
            }))
        : [];

      const existing = groups.get(key);
      if (existing) {
        existing.valorInicial += Math.max(0, Number(m.monto || 0));
      } else {
        groups.set(key, {
          key,
          ordenId: ord?.id || ordId,
          consecutivo: consec || ord?.consecutivo || 'CREDITO',
          fecha: m.fecha || ord?.fecha || '',
          canalLabel,
          valorInicial: Math.max(0, Number(m.monto || 0)),
          totalAbonado: 0,
          saldoRestante: 0,
          items,
          abonos: [],
          ordenOriginal: ord,
        });
      }
    } else if (m.tipo === 'ABONO') {
      const key = ordId || (consec ? `CONSEC:${consec.toUpperCase()}` : '');
      if (key && groups.has(key)) {
        const g = groups.get(key)!;
        g.totalAbonado += Math.max(0, Number(m.monto || 0));
        g.abonos.push(m);
      } else {
        unlinkedAbonos.push(m);
      }
    }
  }

  const ordered = Array.from(groups.values()).sort((a, b) =>
    String(b.fecha || '').localeCompare(String(a.fecha || ''))
  );

  for (const g of ordered) {
    g.saldoRestante = Math.max(0, g.valorInicial - g.totalAbonado);
    g.abonos.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }

  // Distribuir abonos históricos sin orden_id en FIFO (ticket más antiguo primero)
  if (unlinkedAbonos.length > 0) {
    const fifo = [...ordered].reverse();
    for (const ab of unlinkedAbonos) {
      let rem = Math.max(0, Number(ab.monto || 0));
      for (const g of fifo) {
        if (rem <= 0) break;
        if (g.saldoRestante <= 0) continue;
        const applied = Math.min(rem, g.saldoRestante);
        g.totalAbonado += applied;
        g.saldoRestante = Math.max(0, g.valorInicial - g.totalAbonado);
        g.abonos.push(ab);
        rem -= applied;
      }
    }
  }

  // Fallback si el cliente viene solo con saldo agregado del RPC sin movimientos de cargo en ventana
  if (ordered.length === 0 && Number(cliente.saldo || 0) > 0) {
    ordered.push({
      key: `SALDO:${cliente.cliente_nombre}`,
      ordenId: null,
      consecutivo: 'SALDO-ANTERIOR',
      fecha: '',
      canalLabel: 'Cartera',
      valorInicial: Math.max(0, Number(cliente.total_cargos || cliente.saldo || 0)),
      totalAbonado: Math.max(0, Number(cliente.total_abonos || 0)),
      saldoRestante: Math.max(0, Number(cliente.saldo || 0)),
      items: [],
      abonos: (cliente.movimientos || []).filter((m) => m.tipo === 'ABONO'),
      ordenOriginal: null,
    });
  }

  return ordered;
}

/**
 * Inserta o acumula optimistamente un CARGO_CREDITO en la lista local de clientes de cartera
 * de forma idempotente por orden_id.
 */
export function mergeOptimisticCreditCargo(
  prev: ReadonlyArray<ClienteCreditoResumen>,
  cargo: {
    orden_id: string;
    orden_consecutivo: string;
    cliente_id?: string | null;
    cliente_nombre: string;
    cliente_telefono?: string;
    monto: number;
    fecha: string;
    caja_nombre?: string;
    cajero_nombre?: string;
    created_at?: string;
  }
): ClienteCreditoResumen[] {
  const cleanName = String(cargo.cliente_nombre || '').trim();
  const cleanTel = String(cargo.cliente_telefono || '').trim();
  const cleanClienteId = String(cargo.cliente_id || '').trim() || null;
  const monto = Math.max(0, Math.round(Number(cargo.monto || 0)));
  if (!cleanName || monto <= 0) return [...prev];

  const key = cleanName.toLowerCase();
  const newMov: CreditoMovimiento = {
    id: `opt-cargo-${cargo.orden_id}`,
    fecha: cargo.fecha,
    cliente_id: cleanClienteId,
    cliente_nombre: cleanName,
    cliente_telefono: cleanTel || null,
    tipo: 'CARGO_CREDITO',
    orden_id: cargo.orden_id,
    orden_consecutivo: cargo.orden_consecutivo,
    monto,
    metodo_pago: 'CREDITO',
    caja_nombre: cargo.caja_nombre,
    cajero_nombre: cargo.cajero_nombre,
    observaciones: `Venta a crédito ${cargo.orden_consecutivo}`,
    created_at: cargo.created_at || new Date().toISOString(),
  };

  const idx = prev.findIndex((c) =>
    cleanClienteId && c.cliente_id
      ? c.cliente_id === cleanClienteId
      : c.cliente_nombre.trim().toLowerCase() === key
  );
  if (idx < 0) {
    return [
      {
        cliente_id: cleanClienteId,
        cliente_nombre: cleanName,
        cliente_telefono: cleanTel,
        total_cargos: monto,
        total_abonos: 0,
        saldo: monto,
        movimientos: [newMov],
      },
      ...prev,
    ];
  }

  const existing = prev[idx];
  const prevMovs = existing.movimientos || [];
  if (
    cargo.orden_id &&
    prevMovs.some((m) => m.tipo === 'CARGO_CREDITO' && m.orden_id === cargo.orden_id)
  ) {
    return [...prev];
  }

  const updated: ClienteCreditoResumen = {
    ...existing,
    cliente_telefono: existing.cliente_telefono || cleanTel,
    total_cargos: Number(existing.total_cargos || 0) + monto,
    saldo: Number(existing.saldo || 0) + monto,
    movimientos: [newMov, ...prevMovs],
  };

  const next = [...prev];
  next[idx] = updated;
  next.sort((a, b) => Number(b.saldo || 0) - Number(a.saldo || 0));
  return next;
}

interface PosCreditsPortfolioViewProps {
  config: ElianaPosConfig;
  cajaNombre: string;
  cajeroNombre: string;
  activeSesionId?: string | null;
  clientes: ClienteCreditoResumen[];
  ordenes: PosOrden[];
  busyAction: boolean;
  onOpenCreateClient?: () => void;
  onRegistrarAbonoTicket: (payload: {
    cliente_id?: string | null;
    cliente_nombre: string;
    cliente_telefono: string;
    orden_id: string | null;
    orden_consecutivo: string;
    saldo_anterior: number;
    abono: ConfirmarAbonoPayload;
  }) => Promise<void>;
  onReimprimirComprobanteOrden?: (orden: PosOrden) => Promise<void>;
}

export default function PosCreditsPortfolioView({
  config,
  cajaNombre,
  cajeroNombre,
  activeSesionId = null,
  clientes,
  ordenes,
  busyAction,
  onOpenCreateClient,
  onRegistrarAbonoTicket,
  onReimprimirComprobanteOrden,
}: PosCreditsPortfolioViewProps) {
  const todayStr = getColombiaDateStr();
  const [query, setQuery] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState<CarteraEstadoFilter>('PENDIENTE');
  const [periodoFiltro, setPeriodoFiltro] = useState<CarteraPeriodoFilter>('TODOS');
  const [fechaDesde, setFechaDesde] = useState<string>(todayStr);
  const [fechaHasta, setFechaHasta] = useState<string>(todayStr);
  const [selectedKey, setSelectedKey] = useState<string>(
    clientes[0]?.cliente_id || clientes[0]?.cliente_nombre || ''
  );
  const [abonoTargetTicket, setAbonoTargetTicket] = useState<CreditTicketGroup | null>(null);

  const clientesConResumen = useMemo(() => {
    return clientes.map((c) => {
      const tickets = buildClientCreditTickets(c, ordenes);
      const openTicketsCount = tickets.filter((t) => t.saldoRestante > 0).length;
      return { cliente: c, tickets, openTicketsCount };
    });
  }, [clientes, ordenes]);

  const filterOpts = useMemo<CarteraFilterOptions>(
    () => ({
      estado: estadoFiltro,
      query,
      periodo: periodoFiltro,
      fechaDesde,
      fechaHasta,
      todayStr,
      activeSesionId,
    }),
    [estadoFiltro, query, periodoFiltro, fechaDesde, fechaHasta, todayStr, activeSesionId]
  );

  const filtrados = useMemo(
    () => filterCarteraClientes(clientesConResumen, filterOpts),
    [clientesConResumen, filterOpts]
  );

  const recaudoResumen = useMemo(
    () => computeCarteraRecaudoResumen(filtrados, filterOpts),
    [filtrados, filterOpts]
  );

  const getClientRowKey = (c: ClienteCreditoResumen) => c.cliente_id || c.cliente_nombre;

  const selectedEntry = useMemo(
    () =>
      filtrados.find(({ cliente }) => getClientRowKey(cliente) === selectedKey) ||
      filtrados[0] ||
      null,
    [filtrados, selectedKey]
  );

  const handleReprintAbonoReceipt = async (ticket: CreditTicketGroup, abono: CreditoMovimiento) => {
    const payload = buildAbonoCarteraThermalPayload({
      clienteNombre: selectedEntry?.cliente.cliente_nombre || abono.cliente_nombre,
      clienteTelefono: selectedEntry?.cliente.cliente_telefono || abono.cliente_telefono || '',
      consecutivo: ticket.consecutivo,
      fecha: abono.fecha,
      hora: abono.created_at ? formatColombiaTime(abono.created_at) : undefined,
      cajaNombre: abono.caja_nombre || cajaNombre,
      cajeroNombre: abono.cajero_nombre || cajeroNombre,
      montoAbonado: Number(abono.monto || 0),
      pagosAbono: [
        {
          metodo_pago:
            String(abono.metodo_pago || '').toUpperCase() === 'DATAFONO'
              ? 'DATAFONO'
              : String(abono.metodo_pago || '').toUpperCase() === 'TRANSFERENCIA'
                ? 'TRANSFERENCIA'
                : 'EFECTIVO',
          monto: Number(abono.monto || 0),
        },
      ],
      saldoAnterior: ticket.saldoRestante + Number(abono.monto || 0),
      saldoRestante: ticket.saldoRestante,
      nota: abono.observaciones || 'COPIA RECIBO DE ABONO',
      config,
    });
    await printThermalTicket({ ...payload, subtitulo: 'COPIA' });
  };

  const handleConfirmAbonoModal = async (abono: ConfirmarAbonoPayload) => {
    if (!selectedEntry || !abonoTargetTicket) return;
    await onRegistrarAbonoTicket({
      cliente_id: selectedEntry.cliente.cliente_id || null,
      cliente_nombre: selectedEntry.cliente.cliente_nombre,
      cliente_telefono: selectedEntry.cliente.cliente_telefono || '',
      orden_id: abonoTargetTicket.ordenId,
      orden_consecutivo: abonoTargetTicket.consecutivo,
      saldo_anterior: abonoTargetTicket.saldoRestante,
      abono,
    });
    setAbonoTargetTicket(null);
  };

  const dummyOrdenForModal: PosOrden | null = abonoTargetTicket
    ? abonoTargetTicket.ordenOriginal || {
        id: abonoTargetTicket.ordenId || 'abono-cartera',
        consecutivo: abonoTargetTicket.consecutivo,
        fecha: abonoTargetTicket.fecha || getColombiaDateStr(),
        caja_nombre: cajaNombre,
        cajero_nombre: cajeroNombre,
        mesero_nombre: null,
        canal_venta: 'MOSTRADOR_LLEVAR',
        mesa_numero: null,
        cliente_nombre: selectedEntry?.cliente.cliente_nombre || '',
        cliente_telefono: selectedEntry?.cliente.cliente_telefono || '',
        cliente_direccion: null,
        domiciliario_nombre: null,
        costo_domicilio: 0,
        estado_domicilio: null,
        subtotal_bruto: abonoTargetTicket.saldoRestante,
        descuento: 0,
        propina: 0,
        gran_total: abonoTargetTicket.saldoRestante,
        metodo_pago: 'CREDITO',
        pago_efectivo: 0,
        pago_datafono: 0,
        pago_transferencia: 0,
        pago_credito: abonoTargetTicket.saldoRestante,
        estado: 'FACTURADA',
        precuenta_impresa_veces: 0,
        items: [],
      }
    : null;

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col bg-zinc-50 text-zinc-950">
      {/* Encabezado compacto + Resumen de Recaudo Total */}
      <div className="shrink-0 px-4 py-3 bg-white border-b border-zinc-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-zinc-800" />
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-zinc-950">
                Cartera de Clientes y Abonos
              </h2>
              <p className="text-[11px] text-zinc-500">
                Los abonos recaudan dinero real en caja sin duplicar ventas ni Impoconsumo 8%.
              </p>
            </div>
          </div>
          {onOpenCreateClient && (
            <button
              type="button"
              onClick={onOpenCreateClient}
              className="px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-extrabold cursor-pointer flex items-center gap-1.5 shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              + Crear Cliente
            </button>
          )}
        </div>

        {/* Franja Resumen de Recaudo Total */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-xs tabular-nums">
          <div className="px-3 py-2 bg-red-50/70 border border-red-200">
            <div className="text-[10px] font-bold uppercase text-red-800">Total Cartera Pendiente</div>
            <div className="text-base font-extrabold text-red-700">
              {formatMoney(recaudoResumen.totalCarteraPendiente)}
            </div>
          </div>
          <div className="px-3 py-2 bg-emerald-50/70 border border-emerald-200">
            <div className="text-[10px] font-bold uppercase text-emerald-800">
              Total Recaudado ({recaudoResumen.cantidadAbonos})
            </div>
            <div className="text-base font-extrabold text-emerald-700">
              {formatMoney(recaudoResumen.totalRecaudado)}
            </div>
          </div>
          <div className="px-3 py-2 bg-zinc-50 border border-zinc-200">
            <div className="text-[10px] font-bold uppercase text-zinc-500">Efectivo</div>
            <div className="text-sm font-extrabold text-zinc-900">
              {formatMoney(recaudoResumen.recaudoEfectivo)}
            </div>
          </div>
          <div className="px-3 py-2 bg-zinc-50 border border-zinc-200">
            <div className="text-[10px] font-bold uppercase text-zinc-500">Datáfono</div>
            <div className="text-sm font-extrabold text-zinc-900">
              {formatMoney(recaudoResumen.recaudoDatafono)}
            </div>
          </div>
          <div className="px-3 py-2 bg-zinc-50 border border-zinc-200 col-span-2 lg:col-span-1">
            <div className="text-[10px] font-bold uppercase text-zinc-500">Transferencia</div>
            <div className="text-sm font-extrabold text-zinc-900">
              {formatMoney(recaudoResumen.recaudoTransferencia)}
            </div>
          </div>
        </div>

        {/* Barra de filtros prácticos */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                { id: 'PENDIENTE', label: 'Con saldo pendiente' },
                { id: 'PAZ_Y_SALVO', label: 'Paz y salvo' },
                { id: 'TODOS', label: 'Todos' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setEstadoFiltro(st.id)}
                className={`px-2.5 py-1 text-[11px] font-bold border cursor-pointer transition-colors ${
                  estadoFiltro === st.id
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <Calendar className="w-3.5 h-3.5 text-zinc-500" />
            <select
              value={periodoFiltro}
              onChange={(e) => setPeriodoFiltro(e.target.value as CarteraPeriodoFilter)}
              aria-label="Filtro de período de cartera"
              className="px-2 py-1 border border-zinc-300 bg-white font-semibold text-zinc-800 outline-none focus:border-zinc-700"
            >
              <option value="TURNO_ACTUAL">Turno actual</option>
              <option value="HOY">Hoy</option>
              <option value="ULTIMOS_30_DIAS">Últimos 30 días</option>
              <option value="RANGO">Rango de fechas</option>
              <option value="TODOS">Todos</option>
            </select>
            {periodoFiltro === 'RANGO' && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  aria-label="Fecha desde"
                  className="px-1.5 py-1 border border-zinc-300 bg-white text-[11px]"
                />
                <span className="text-zinc-400">a</span>
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  aria-label="Fecha hasta"
                  className="px-1.5 py-1 border border-zinc-300 bg-white text-[11px]"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Cuerpo 2 columnas con scroll vertical independiente */}
      <div className="flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden">
        {/* Columna izquierda: Buscador + Clientes */}
        <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-zinc-200 bg-white flex flex-col min-h-0 overflow-hidden max-h-[38vh] md:max-h-none">
          <div className="shrink-0 p-3 border-b border-zinc-200 bg-zinc-50 relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nombre, teléfono o POS-... / OFF-..."
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-zinc-300 text-xs outline-none focus:border-zinc-700"
            />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
            {filtrados.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-400">
                No hay clientes que coincidan con los filtros activos.
              </div>
            ) : (
              filtrados.map(({ cliente, openTicketsCount }) => {
                const rowKey = getClientRowKey(cliente);
                const active = selectedEntry ? getClientRowKey(selectedEntry.cliente) === rowKey : false;
                return (
                  <button
                    key={rowKey}
                    type="button"
                    onClick={() => setSelectedKey(rowKey)}
                    className={`w-full px-3.5 py-3 text-left flex items-center justify-between gap-2 text-xs cursor-pointer border-l-4 transition-colors ${
                      active
                        ? 'bg-blue-50 border-l-blue-600'
                        : 'border-l-transparent hover:bg-zinc-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-zinc-900 truncate">{cliente.cliente_nombre}</div>
                      <div className="text-[11px] text-zinc-500 truncate">
                        {cliente.cliente_telefono || 'Sin teléfono'} · {openTicketsCount} ticket(s) con saldo
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className={`font-extrabold ${cliente.saldo > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {formatMoney(cliente.saldo)}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {cliente.saldo > 0 ? 'Saldo' : 'Paz y salvo'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Columna derecha: Tickets a crédito y acciones */}
        <div className="md:col-span-8 flex-1 flex flex-col min-h-0 overflow-hidden bg-zinc-50">
          {selectedEntry ? (
            <>
              <div className="shrink-0 px-5 py-3.5 bg-white border-b border-zinc-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <UserCheck className="w-5 h-5 text-zinc-700" />
                  <div>
                    <h3 className="font-extrabold text-sm text-zinc-950">
                      {selectedEntry.cliente.cliente_nombre}
                    </h3>
                    <div className="text-[11px] text-zinc-500 tabular-nums">
                      {selectedEntry.cliente.cliente_telefono || 'Sin teléfono'} ·{' '}
                      {selectedEntry.openTicketsCount} ticket(s) abiertos con saldo
                    </div>
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-[10px] uppercase font-bold text-zinc-500">Saldo Total Cliente</div>
                  <div className="text-xl font-extrabold text-red-700">
                    {formatMoney(selectedEntry.cliente.saldo)}
                  </div>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                {selectedEntry.tickets.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-400 bg-white border border-zinc-200">
                    Este cliente no tiene tickets detallados a crédito.
                  </div>
                ) : (
                  selectedEntry.tickets.map((ticket) => (
                    <div key={ticket.key} className="bg-white border border-zinc-200 p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-100 pb-2.5">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-sm text-zinc-950">
                              {ticket.consecutivo}
                            </span>
                            <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-zinc-100 border border-zinc-200 text-zinc-700">
                              {ticket.canalLabel}
                            </span>
                            {ticket.saldoRestante <= 0 && (
                              <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                                PAZ Y SALVO
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            Fecha: {ticket.fecha || '—'} · Crédito inicial:{' '}
                            <strong className="tabular-nums text-zinc-800">
                              {formatMoney(ticket.valorInicial)}
                            </strong>{' '}
                            · Abonado:{' '}
                            <strong className="tabular-nums text-emerald-700">
                              {formatMoney(ticket.totalAbonado)}
                            </strong>
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="text-[10px] uppercase font-bold text-zinc-500">Saldo Ticket</div>
                          <div
                            className={`text-lg font-extrabold ${
                              ticket.saldoRestante > 0 ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(ticket.saldoRestante)}
                          </div>
                        </div>
                      </div>

                      {ticket.items.length > 0 && (
                        <div className="bg-zinc-50 border border-zinc-100 p-2.5 text-[11px] space-y-1">
                          <div className="font-bold uppercase text-zinc-500 text-[10px]">
                            Insumos Consumidos ({ticket.items.length})
                          </div>
                          <div className="max-h-48 overflow-y-auto pr-1 space-y-1">
                            {ticket.items.map((it, idx) => (
                              <div key={idx} className="flex items-center justify-between text-zinc-800 tabular-nums">
                                <span>
                                  {it.cantidad}x {it.nombre}
                                </span>
                                <span className="font-semibold">{formatMoney(it.subtotal)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {ticket.abonos.length > 0 && (
                        <div className="space-y-1">
                          <div className="font-bold uppercase text-zinc-500 text-[10px]">
                            Historial de Abonos Aplicados ({ticket.abonos.length})
                          </div>
                          <div className="max-h-48 overflow-y-auto pr-1 divide-y divide-zinc-100 border border-zinc-100">
                            {ticket.abonos.map((ab) => (
                              <div
                                key={ab.id}
                                className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums"
                              >
                                <div className="min-w-0">
                                  <span className="font-bold text-emerald-700">
                                    -{formatMoney(ab.monto)}
                                  </span>{' '}
                                  <span className="text-zinc-700 font-semibold">{ab.metodo_pago}</span>{' '}
                                  <span className="text-zinc-500">
                                    · {ab.fecha}
                                    {ab.observaciones ? ` · ${ab.observaciones}` : ''}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleReprintAbonoReceipt(ticket, ab)}
                                  className="px-2 py-1 text-[10px] font-bold border border-zinc-300 bg-white hover:bg-zinc-100 cursor-pointer flex items-center gap-1 shrink-0"
                                >
                                  <Receipt className="w-3 h-3" />
                                  Reimprimir Recibo de Abono
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        {ticket.ordenOriginal && onReimprimirComprobanteOrden && (
                          <button
                            type="button"
                            onClick={() => onReimprimirComprobanteOrden(ticket.ordenOriginal!)}
                            className="px-3 py-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-bold text-zinc-800 cursor-pointer flex items-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Reimprimir Comprobante
                          </button>
                        )}
                        {ticket.saldoRestante > 0 && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setAbonoTargetTicket(ticket)}
                            className="px-3.5 py-1.5 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            Registrar Abono
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
              Selecciona un cliente en la columna izquierda para ver sus tickets a crédito.
            </div>
          )}
        </div>
      </div>

      {abonoTargetTicket && dummyOrdenForModal && selectedEntry && (
        <PosCheckoutModal
          checkoutMode="ABONO_CARTERA"
          abonoSaldoRestante={abonoTargetTicket.saldoRestante}
          abonoClienteId={selectedEntry.cliente.cliente_id || null}
          abonoClienteNombre={selectedEntry.cliente.cliente_nombre}
          abonoClienteTelefono={selectedEntry.cliente.cliente_telefono || ''}
          abonoConsecutivo={abonoTargetTicket.consecutivo}
          ordenActiva={dummyOrdenForModal}
          itemsActivos={[]}
          operarios={[]}
          creditosClientes={[]}
          habilitaPropinas={false}
          busyAction={busyAction}
          onClose={() => setAbonoTargetTicket(null)}
          onConfirmarAbono={handleConfirmAbonoModal}
        />
      )}
    </div>
  );
}
