'use client';

import React, { useMemo, useState } from 'react';
import { Printer, Receipt, Search, UserCheck, Wallet } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr, formatColombiaTime } from '@/lib/dateUtils';
import type { ElianaPosConfig } from '@/lib/posConfig';
import { printThermalTicket, type ThermalTicketData } from '@/lib/posHardwareBridge';
import PosCheckoutModal, { type AbonoPagoLeg, type ConfirmarAbonoPayload } from './PosCheckoutModal';
import type {
  ClienteCreditoResumen,
  CreditoMovimiento,
  PosOrden,
} from './types';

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
  const monto = Math.max(0, Math.round(Number(cargo.monto || 0)));
  if (!cleanName || monto <= 0) return [...prev];

  const key = cleanName.toLowerCase();
  const newMov: CreditoMovimiento = {
    id: `opt-cargo-${cargo.orden_id}`,
    fecha: cargo.fecha,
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

  const idx = prev.findIndex((c) => c.cliente_nombre.trim().toLowerCase() === key);
  if (idx < 0) {
    return [
      {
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
  clientes: ClienteCreditoResumen[];
  ordenes: PosOrden[];
  busyAction: boolean;
  onRegistrarAbonoTicket: (payload: {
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
  clientes,
  ordenes,
  busyAction,
  onRegistrarAbonoTicket,
  onReimprimirComprobanteOrden,
}: PosCreditsPortfolioViewProps) {
  const [query, setQuery] = useState('');
  const [selectedName, setSelectedName] = useState<string>(clientes[0]?.cliente_nombre || '');
  const [abonoTargetTicket, setAbonoTargetTicket] = useState<CreditTicketGroup | null>(null);

  const clientesConResumen = useMemo(() => {
    return clientes.map((c) => {
      const tickets = buildClientCreditTickets(c, ordenes);
      const openTicketsCount = tickets.filter((t) => t.saldoRestante > 0).length;
      return { cliente: c, tickets, openTicketsCount };
    });
  }, [clientes, ordenes]);

  const filtrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clientesConResumen;
    return clientesConResumen.filter(
      ({ cliente }) =>
        cliente.cliente_nombre.toLowerCase().includes(q) ||
        (cliente.cliente_telefono || '').toLowerCase().includes(q)
    );
  }, [clientesConResumen, query]);

  const totalCarteraPendiente = useMemo(
    () => clientes.reduce((acc, c) => acc + Math.max(0, Number(c.saldo || 0)), 0),
    [clientes]
  );

  const selectedEntry = useMemo(
    () =>
      clientesConResumen.find(({ cliente }) => cliente.cliente_nombre === selectedName) ||
      filtrados[0] ||
      null,
    [clientesConResumen, filtrados, selectedName]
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
      {/* Encabezado compacto */}
      <div className="shrink-0 px-4 py-3 bg-white border-b border-zinc-200 flex items-center justify-between gap-4">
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
        <div className="text-right tabular-nums">
          <div className="text-[10px] font-bold uppercase text-zinc-500">Total Cartera Pendiente</div>
          <div className="text-lg font-extrabold text-red-700">{formatMoney(totalCarteraPendiente)}</div>
        </div>
      </div>

      {/* Cuerpo 2 columnas con scroll vertical independiente */}
      <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Columna izquierda: Buscador + Clientes */}
        <div className="md:col-span-4 border-r border-zinc-200 bg-white flex flex-col min-h-0 overflow-hidden">
          <div className="shrink-0 p-3 border-b border-zinc-200 bg-zinc-50 relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar cliente por nombre o teléfono..."
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-zinc-300 text-xs outline-none focus:border-zinc-700"
            />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
            {filtrados.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-400">
                No hay clientes con créditos activos.
              </div>
            ) : (
              filtrados.map(({ cliente, openTicketsCount }) => {
                const active = selectedEntry?.cliente.cliente_nombre === cliente.cliente_nombre;
                return (
                  <button
                    key={cliente.cliente_nombre}
                    type="button"
                    onClick={() => setSelectedName(cliente.cliente_nombre)}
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
                      <div className="text-[10px] text-zinc-400">Saldo</div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Columna derecha: Tickets a crédito y acciones */}
        <div className="md:col-span-8 flex flex-col min-h-0 overflow-hidden bg-zinc-50">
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
                            Insumos Consumidos
                          </div>
                          {ticket.items.map((it, idx) => (
                            <div key={idx} className="flex items-center justify-between text-zinc-800 tabular-nums">
                              <span>
                                {it.cantidad}x {it.nombre}
                              </span>
                              <span className="font-semibold">{formatMoney(it.subtotal)}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {ticket.abonos.length > 0 && (
                        <div className="space-y-1">
                          <div className="font-bold uppercase text-zinc-500 text-[10px]">
                            Historial de Abonos Aplicados
                          </div>
                          <div className="divide-y divide-zinc-100 border border-zinc-100">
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
