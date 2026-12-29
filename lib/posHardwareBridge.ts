'use client';

import { useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import {
  loadElianaPosConfig,
  type ElianaPosConfig,
  type ModeloBascula,
  type ModeloCajon,
} from '@/lib/posConfig';
import {
  centerWrapped,
  enforceCols,
  formatThermalItemsBlock58,
  getPaperCols,
  itemRow58,
  kvRow,
  sepLine,
  wrapWords,
} from '@/lib/thermal58Layout';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';
import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { loadCachedEmpresaConfig } from '@/lib/empresaConfig';

export function buildOfficialThermalHeader(cfg: ElianaPosConfig, cols: number): string[] {
  const emp = loadCachedEmpresaConfig();
  const rawName = String(cfg.nombreComercial || '').trim();
  const empName = String(emp.nombre_comercial || emp.razon_social || '').trim();
  const isGeneric = (val: string) =>
    !val || ['ELIANA', 'ELIANA POS', 'MI EMPRESA'].includes(val.toUpperCase());
  const nombreEmpresa = !isGeneric(rawName)
    ? rawName
    : !isGeneric(empName)
      ? empName
      : rawName || empName || 'ELIANA POS';
  const nit = String(cfg.nit || emp.nit || '').trim();
  const direccion = String(cfg.direccion || emp.direccion || '').trim();
  const telefono = String(cfg.telefono || emp.telefono || '').trim();
  const rawSub = String(cfg.subtituloComercial || '').trim();
  const regimen =
    !rawSub || rawSub.toUpperCase() === 'PUNTO DE VENTA'
      ? String(emp.lema_fiscal || emp.subtitulo || '').trim()
      : rawSub;

  return [
    ...centerWrapped(nombreEmpresa, cols),
    ...(nit ? centerWrapped(`NIT: ${nit}`, cols) : []),
    ...(direccion ? centerWrapped(direccion, cols) : []),
    ...(telefono ? centerWrapped(`Tel: ${telefono}`, cols) : []),
    ...(regimen ? centerWrapped(regimen, cols) : []),
  ];
}

export interface ThermalTicketData {
  titulo: string;
  subtitulo?: string;
  consecutivo: string;
  fecha: string;
  caja: string;
  cajero: string;
  mesero?: string | null;
  canal: 'SALON_MESA' | 'DOMICILIO' | 'MOSTRADOR_LLEVAR';
  mesaNumero?: number | null;
  clienteNombre?: string | null;
  clienteTelefono?: string | null;
  clienteDireccion?: string | null;
  domiciliarioNombre?: string | null;
  notaGeneral?: string | null;
  items: Array<{
    nombre: string;
    cantidad: number;
    precioUnitario: number;
    subtotal: number;
    tarifaImpoconsumo?: number;
    notas?: string | null;
    componentesCompuesto?: Array<{ grupo: string; opcion: string }> | null;
    devuelto?: boolean;
  }>;
  subtotal: number;
  descuento?: number;
  propina?: number;
  costoDomicilio?: number;
  total: number;
  isCorteCaja?: boolean;
  resumenImpoconsumo?: {
    baseGravable8: number;
    impoconsumo8: number;
    excluido0: number;
    propina0?: number;
  };
  metodoPago?: string;
  pagoEfectivo?: number;
  pagoDatafono?: number;
  pagoTransferencia?: number;
  pagoCredito?: number;
  pagosDetalle?: Array<{ metodo: string; monto: number; recibido?: number; cambio?: number }>;
  efectivoRecibido?: number;
  cambio?: number;
  esAnulado?: boolean;
  motivoAnulacion?: string | null;
  anuladoPor?: string | null;
  footer?: string;
}

interface TauriWindowLike {
  __TAURI__?: {
    core?: {
      invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
  __TAURI_INTERNALS__?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as TauriWindowLike;
  return Boolean(w.__TAURI__ || w.__TAURI_INTERNALS__);
}

async function invokeTauri<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
  opts?: { timeoutMs?: number }
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  if (!isTauriDesktop()) return { ok: false, error: 'Entorno web sin puente Tauri' };
  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    const w = window as unknown as TauriWindowLike;
    const core = w.__TAURI__?.core || w.__TAURI_INTERNALS__;
    if (core?.invoke) {
      const callPromise = core.invoke<T>(cmd, args);
      const timeoutMs = opts?.timeoutMs;
      const data =
        typeof timeoutMs === 'number' && timeoutMs > 0
          ? await Promise.race([
              callPromise,
              new Promise<never>((_, reject) => {
                timerId = setTimeout(() => {
                  reject(new Error(`Timeout IPC ${cmd} (${timeoutMs}ms)`));
                }, timeoutMs);
              }),
            ])
          : await callPromise;
      return { ok: true, data };
    }
    return { ok: false, error: 'Bridge Tauri no disponible' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[ElianaBridge] Error invocando comando ${cmd}:`, msg);
    return { ok: false, error: msg };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

/**
 * Construye el texto plano formateado para tirilla térmica de 80mm (42 col) o 58mm (32 col),
 * usando exclusivamente la identidad comercial configurada por el usuario (cero textos quemados).
 */
export function formatThermalTicket(
  ticket: ThermalTicketData,
  configOverride?: ElianaPosConfig
): string {
  const cfg = configOverride || loadElianaPosConfig();
  const cols = getPaperCols(cfg.anchoTicketMm ?? 58);
  const line = sepLine(cols, '-');
  const upTitle = (ticket.titulo || '').toUpperCase();
  const isComanda =
    upTitle.includes('COMANDA') ||
    upTitle.includes('ANULACIÓN DE COMANDA') ||
    upTitle.includes('ANULACION DE COMANDA') ||
    upTitle.includes('CANCELACION') ||
    upTitle.includes('CANCELACIÓN') ||
    upTitle.includes('COCINA') ||
    upTitle.includes('BAR') ||
    upTitle.includes('PARRILLA');

  const cleanNotaGeneral = String(ticket.notaGeneral ?? '')
    .replace(/\[REF-OFFLINE:[^\]]*\]/gi, '')
    .replace(/\r\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (isComanda) {
    const canalCorto =
      ticket.canal === 'SALON_MESA'
        ? `MESA ${ticket.mesaNumero || ''}`.trim()
        : ticket.canal === 'DOMICILIO'
          ? 'DOMICILIO'
          : 'MOSTRADOR';
    const horaMatch = String(ticket.fecha || '').match(/(\d{1,2}:\d{2})/);
    const horaCorta = horaMatch ? horaMatch[1] : String(ticket.fecha || '').trim();
    const lines: string[] = [
      ...centerWrapped(upTitle, cols),
      ...(ticket.subtitulo ? centerWrapped(ticket.subtitulo, cols) : []),
      line,
      ...kvRow(canalCorto, ticket.consecutivo, cols),
      ...wrapWords(`Mesero: ${ticket.mesero || ticket.cajero} | Hora: ${horaCorta}`, cols),
    ];
    if (cleanNotaGeneral) {
      lines.push(line);
      lines.push(...wrapWords(`NOTA: ${cleanNotaGeneral}`, cols));
    }
    lines.push(line);
    lines.push('CANT / PRODUCTO');
    lines.push(line);
    lines.push(...formatThermalItemsBlock58(ticket.items, cols, { isComanda: true }));
    return enforceCols(lines, cols);
  }

  const lines: string[] = [
    ...buildOfficialThermalHeader(cfg, cols),
    line,
    ...(ticket.esAnulado
      ? [
          sepLine(cols, '='),
          ...centerWrapped('*** TICKET CANCELADO ***', cols),
          ...centerWrapped('DOCUMENTO ANULADO - VALOR $0', cols),
          sepLine(cols, '='),
        ]
      : []),
    ...centerWrapped(upTitle, cols),
    ...(ticket.subtitulo ? centerWrapped(ticket.subtitulo, cols) : []),
    ...wrapWords(`Doc: ${ticket.consecutivo}`, cols),
    ...wrapWords(`Fecha: ${ticket.fecha}`, cols),
    ...wrapWords(`Caja: ${ticket.caja}`, cols),
    ...wrapWords(`Cajero: ${ticket.cajero}`, cols),
    ...(ticket.esAnulado && ticket.anuladoPor ? wrapWords(`Anulo: ${ticket.anuladoPor}`, cols) : []),
    ...(ticket.esAnulado && ticket.motivoAnulacion ? wrapWords(`Motivo: ${ticket.motivoAnulacion}`, cols) : []),
    ...(ticket.mesero || ticket.canal === 'SALON_MESA'
      ? wrapWords(`Mesero: ${ticket.mesero || ticket.cajero}`, cols)
      : []),
    ...wrapWords(
      ticket.canal === 'SALON_MESA'
        ? `Canal: MESA ${ticket.mesaNumero || ''}`
        : ticket.canal === 'DOMICILIO'
          ? 'Canal: DOMICILIO'
          : 'Canal: MOSTRADOR',
      cols
    ),
  ];

  if (ticket.clienteNombre) lines.push(...wrapWords(`Cliente: ${ticket.clienteNombre}`, cols));
  if (ticket.clienteTelefono) lines.push(...wrapWords(`Tel: ${ticket.clienteTelefono}`, cols));
  if (ticket.clienteDireccion) {
    lines.push(...wrapWords(`Dir: ${ticket.clienteDireccion}`, cols));
  } else if (ticket.canal === 'DOMICILIO') {
    lines.push('Dir: (Sin direccion)');
  }
  if (ticket.domiciliarioNombre) {
    lines.push(...wrapWords(`Domicil.: ${ticket.domiciliarioNombre}`, cols));
  }
  if (cleanNotaGeneral) {
    lines.push(line);
    lines.push(...wrapWords(`NOTA TICKET: ${cleanNotaGeneral}`, cols));
  }

  lines.push(line);
  lines.push(
    cols <= 32
      ? 'CANT PRODUCTO              TOTAL'
      : 'CANT  DESCRIPCION                  TOTAL'
  );
  lines.push(line);

  lines.push(...formatThermalItemsBlock58(ticket.items, cols, { isComanda: false }));

  const isCorte =
    Boolean(ticket.isCorteCaja) ||
    upTitle.includes('CORTE') ||
    upTitle.includes('CIERRE');
  const isConsumoInt = upTitle.includes('CONSUMO INTERNO');
  const isPrecuenta =
    upTitle.includes('PRECUENTA') ||
    upTitle.includes('PREFACTURA') ||
    upTitle.includes('PRE-CUENTA');
  const isOrdenDespacho =
    upTitle.includes('ORDEN DE DESPACHO') ||
    upTitle.includes('COMPROBANTE DOMICILIO');
  const isComprobantePago =
    !isCorte &&
    !isConsumoInt &&
    !isPrecuenta &&
    !isOrdenDespacho &&
    !ticket.esAnulado &&
    (upTitle.includes('COMPROBANTE DE PAGO') ||
      upTitle.includes('DOCUMENTO EQUIVALENTE') ||
      upTitle.includes('FACTURA DE VENTA') ||
      upTitle.includes('COPIA DE FACTURA'));

  if (!isComanda) {
    lines.push(line);
    if (isCorte) {
      lines.push(...kvRow('VENTA TURNO:', `$${Math.round(ticket.subtotal).toLocaleString('es-CO')}`, cols));
      if (ticket.resumenImpoconsumo) {
        lines.push(
          ...kvRow(
            'BASE CONSUMO (8%):',
            `$${Math.round(ticket.resumenImpoconsumo.baseGravable8).toLocaleString('es-CO')}`,
            cols
          )
        );
        lines.push(
          ...kvRow(
            'IMPOCONSUMO (8%):',
            `$${Math.round(ticket.resumenImpoconsumo.impoconsumo8).toLocaleString('es-CO')}`,
            cols
          )
        );
        if (ticket.resumenImpoconsumo.excluido0 > 0) {
          lines.push(
            ...kvRow(
              'EXCLUIDO (0%):',
              `$${Math.round(ticket.resumenImpoconsumo.excluido0).toLocaleString('es-CO')}`,
              cols
            )
          );
        }
      }
      if (ticket.propina && ticket.propina > 0) {
        lines.push(...kvRow('SERV. VOLUNTARIO (0%):', `$${Math.round(ticket.propina).toLocaleString('es-CO')}`, cols));
      }
      lines.push(...kvRow('EFECTIVO ESP.:', `$${Math.round(ticket.total).toLocaleString('es-CO')}`, cols));
    } else {
      const fiscal = ticket.resumenImpoconsumo
        ? {
            baseGravable8: ticket.resumenImpoconsumo.baseGravable8,
            impoconsumo8: ticket.resumenImpoconsumo.impoconsumo8,
            excluido0: ticket.resumenImpoconsumo.excluido0,
            propina0: ticket.resumenImpoconsumo.propina0 ?? (ticket.propina || 0),
          }
        : calcularDiscriminacionImpoconsumo({
            items: ticket.items,
            descuento: ticket.descuento,
            costoDomicilio: ticket.costoDomicilio,
            propina: ticket.propina,
          });

      lines.push(...kvRow('SUBTOTAL:', `$${Math.round(ticket.subtotal).toLocaleString('es-CO')}`, cols));
      if (ticket.descuento && ticket.descuento > 0) {
        lines.push(...kvRow('DESCUENTO:', `-$${Math.round(ticket.descuento).toLocaleString('es-CO')}`, cols));
      }
      if (ticket.costoDomicilio && ticket.costoDomicilio > 0) {
        lines.push(...kvRow('DOMICILIO:', `$${Math.round(ticket.costoDomicilio).toLocaleString('es-CO')}`, cols));
      }
      if (!isConsumoInt && !ticket.esAnulado) {
        lines.push(...kvRow('BASE CONSUMO 8%:', `$${Math.round(fiscal.baseGravable8).toLocaleString('es-CO')}`, cols));
        lines.push(...kvRow('IMPOCONSUMO 8%:', `$${Math.round(fiscal.impoconsumo8).toLocaleString('es-CO')}`, cols));
        if (fiscal.excluido0 > 0) {
          lines.push(...kvRow('EXCLUIDO 0%:', `$${Math.round(fiscal.excluido0).toLocaleString('es-CO')}`, cols));
        }
      }
      if (ticket.propina && ticket.propina > 0 && !ticket.esAnulado) {
        lines.push(
          ...kvRow(
            cols <= 32 ? 'SERV. VOLUNTARIO (0%):' : 'SERVICIO VOLUNTARIO (0%):',
            `$${Math.round(ticket.propina).toLocaleString('es-CO')}`,
            cols
          )
        );
      }
      if (ticket.esAnulado) {
        lines.push(...kvRow('VALOR ANULADO:', `$${Math.round(ticket.total || ticket.subtotal).toLocaleString('es-CO')}`, cols));
        lines.push(...kvRow('TOTAL COBRADO:', '$0 (ANULADO)', cols));
      } else if (isPrecuenta && ticket.canal === 'SALON_MESA' && cfg.habilitaPropinas !== false) {
        const pctSug = Number(cfg.porcentajePropinaSugerida || 0);
        if (pctSug > 0) {
          lines.push(...kvRow('TOTAL CONSUMO:', `$${Math.round(ticket.total).toLocaleString('es-CO')}`, cols));
          const baseSug = Math.max(0, Number(ticket.subtotal || 0) - Number(ticket.descuento || 0));
          const servSug = roundToColombianCash50(baseSug * (pctSug / 100)).rounded;
          const totalConServ = Math.round(Number(ticket.total || 0)) + servSug;
          lines.push(
            ...kvRow(
              `SERV. VOLUNTARIO SUG. (${pctSug}%):`,
              `$${servSug.toLocaleString('es-CO')}`,
              cols
            )
          );
          lines.push(
            ...kvRow(
              'TOTAL CON SERVICIO:',
              `$${totalConServ.toLocaleString('es-CO')}`,
              cols
            )
          );
        }
        lines.push(...kvRow('TOTAL A PAGAR:', `$${Math.round(ticket.total).toLocaleString('es-CO')}`, cols));
      } else {
        lines.push(...kvRow('TOTAL A PAGAR:', `$${Math.round(ticket.total).toLocaleString('es-CO')}`, cols));
      }
    }

    if (ticket.metodoPago) {
      lines.push(...wrapWords(`PAGO: ${ticket.metodoPago}`, cols));
    }
    const pEf = Math.round(Number(ticket.pagoEfectivo || 0));
    const pTrf = Math.round(Number(ticket.pagoTransferencia || 0));
    const pDat = Math.round(Number(ticket.pagoDatafono || 0));
    const pCred = Math.round(Number(ticket.pagoCredito || 0));
    const legsCount = [pEf > 0, pTrf > 0, pDat > 0, pCred > 0].filter(Boolean).length;
    const isMixedTicket = String(ticket.metodoPago || '').toUpperCase().includes('MIXTO') || legsCount > 1;
    if (isMixedTicket) {
      if (Array.isArray(ticket.pagosDetalle) && ticket.pagosDetalle.length > 0 && legsCount === 0) {
        for (const leg of ticket.pagosDetalle) {
          if (Number(leg.monto || 0) > 0) {
            lines.push(...kvRow(`  ${leg.metodo}:`, `$${Math.round(leg.monto).toLocaleString('es-CO')}`, cols));
          }
        }
      } else {
        if (pEf > 0) lines.push(...kvRow('  EFECTIVO:', `$${pEf.toLocaleString('es-CO')}`, cols));
        if (pTrf > 0) lines.push(...kvRow('  TRANSFERENCIA:', `$${pTrf.toLocaleString('es-CO')}`, cols));
        if (pDat > 0) lines.push(...kvRow('  DATAFONO:', `$${pDat.toLocaleString('es-CO')}`, cols));
        if (pCred > 0) lines.push(...kvRow('  CREDITO:', `$${pCred.toLocaleString('es-CO')}`, cols));
      }
    }
    if (ticket.efectivoRecibido && ticket.efectivoRecibido > 0) {
      lines.push(...kvRow(isMixedTicket ? '  RECIBIDO EFEC.:' : 'RECIBIDO:', `$${Math.round(ticket.efectivoRecibido).toLocaleString('es-CO')}`, cols));
      lines.push(...kvRow(isMixedTicket ? '  CAMBIO:' : 'CAMBIO:', `$${Math.round(ticket.cambio || 0).toLocaleString('es-CO')}`, cols));
    }
  }

  lines.push(line);
  if (isPrecuenta && !ticket.esAnulado && cfg.habilitaPropinas !== false) {
    lines.push(
      ...centerWrapped(
        '¿Te gustó nuestro sabor y servicio? Puedes Sumar una Propina Voluntaria',
        cols
      )
    );
    lines.push(line);
  } else if (isComprobantePago) {
    lines.push(
      ...centerWrapped(
        '¡Gracias por elegirnos! Recuerda que la propina es voluntaria y reconoce el trabajo de nuestro equipo.',
        cols
      )
    );
    lines.push(line);
  }

  const pieLegal = isPrecuenta
    ? 'Detalle de consumo - No válido como factura'
    : isComprobantePago
      ? 'Documento interno de control - No equivale a factura electrónica'
      : ticket.footer || cfg.mensajePieTicket || '¡Gracias por su compra!';
  lines.push(...centerWrapped(pieLegal, cols));
  return enforceCols(lines, cols);
}

export function formatPeripheralTestSlip(params: {
  nombre: string;
  conexion: string;
  direccion: string;
  anchoMm?: 58 | 80;
}): string {
  const cfg = loadElianaPosConfig();
  const cols = getPaperCols(params.anchoMm ?? cfg.anchoTicketMm ?? 58);
  const line = sepLine(cols, '-');
  const lines = [
    ...buildOfficialThermalHeader(cfg, cols),
    line,
    ...centerWrapped(`PRUEBA DE IMPRESION (${params.anchoMm ?? 58}MM)`, cols),
    line,
    ...wrapWords(`Equipo: ${params.nombre}`, cols),
    ...wrapWords(`Tipo: ${params.conexion}`, cols),
    ...wrapWords(`Ruta: ${params.direccion}`, cols),
    ...wrapWords(`Hora: ${new Date().toLocaleTimeString('es-CO')}`, cols),
    line,
    ...centerWrapped('IMPRESION CORRECTA', cols),
  ];
  return enforceCols(lines, cols);
}

export interface ReciboCajaTicketData {
  consecutivo: string;
  fecha: string;
  hora: string;
  cajaNombre: string;
  cajeroNombre: string;
  clasificacion: string;
  categoria?: string;
  concepto: string;
  beneficiario?: string;
  cantidad?: number | null;
  unidadMedida?: string | null;
  costoUnitario?: number | null;
  valor: number;
  itemsDetalle?: Array<{
    concepto: string;
    cantidad: number;
    unidad_medida: string;
    valor_unitario: number;
    subtotal: number;
  }>;
}

function fitLinesToCols(lines: string[], cols: number): string {
  const fitted = lines.flatMap((l) => {
    if (l.length <= cols) return [l];
    const chunks: string[] = [];
    for (let i = 0; i < l.length; i += cols) {
      chunks.push(l.slice(i, i + cols));
    }
    return chunks;
  });
  fitted.push('\n\n\n');
  return fitted.join('\n');
}

export function formatReciboCajaTicket(
  recibo: ReciboCajaTicketData,
  configOverride?: ElianaPosConfig
): string {
  const cfg = configOverride || loadElianaPosConfig();
  const cols = getPaperCols(cfg.anchoTicketMm ?? 58);
  const line = sepLine(cols, '-');

  const lines: string[] = [
    ...buildOfficialThermalHeader(cfg, cols),
    line,
    ...centerWrapped('RECIBO DE CAJA', cols),
    ...centerWrapped(`No. ${recibo.consecutivo}`, cols),
    line,
    ...wrapWords(`Fecha: ${recibo.fecha} ${recibo.hora}`, cols),
    ...wrapWords(`Caja: ${recibo.cajaNombre}`, cols),
    ...wrapWords(`Entrega: ${recibo.cajeroNombre}`, cols),
    ...wrapWords(`Tipo: ${recibo.clasificacion}`, cols),
  ];

  if (recibo.categoria) lines.push(...wrapWords(`Categ.: ${recibo.categoria}`, cols));
  if (recibo.beneficiario) lines.push(...wrapWords(`Benef.: ${recibo.beneficiario}`, cols));
  lines.push(line);
  if (recibo.itemsDetalle && recibo.itemsDetalle.length > 0) {
    lines.push('DETALLE DE CONCEPTOS:');
    for (const it of recibo.itemsDetalle) {
      lines.push(
        ...itemRow58(
          it.cantidad,
          `${it.unidad_medida} ${it.concepto}`,
          `$${Math.round(it.subtotal).toLocaleString('es-CO')}`,
          cols
        )
      );
    }
  } else {
    lines.push(...wrapWords(`Concepto: ${recibo.concepto}`, cols));
    if (recibo.cantidad && recibo.unidadMedida) {
      lines.push(...wrapWords(`Cant.: ${recibo.cantidad} ${recibo.unidadMedida}`, cols));
      if (recibo.costoUnitario) {
        lines.push(...kvRow('Costo Unit.:', `$${Math.round(recibo.costoUnitario).toLocaleString('es-CO')}`, cols));
      }
    }
  }
  lines.push(line);
  lines.push(...kvRow('ENTREGADO:', `$${Math.round(recibo.valor).toLocaleString('es-CO')}`, cols));

  if (/pr[eé]stamo|anticipo|cobrar/i.test(recibo.clasificacion)) {
    lines.push(...wrapWords('Soporte anticipo/prestamo.', cols));
  }

  lines.push('');
  lines.push('Recibi conforme: _______________'.slice(0, cols));
  lines.push('C.C. / Firma:    _______________'.slice(0, cols));
  lines.push(...wrapWords(`Entregado: ${recibo.cajeroNombre}`, cols));

  return enforceCols(lines, cols);
}

export function formatSalidaEfectivoThermalTicket(
  recibo: ReciboCajaTicketData,
  configOverride?: ElianaPosConfig
): string {
  const cfg = configOverride || loadElianaPosConfig();
  const cols = getPaperCols(cfg.anchoTicketMm ?? 58);
  const line = sepLine(cols, '-');

  const lines: string[] = [
    ...buildOfficialThermalHeader(cfg, cols),
    line,
    ...centerWrapped('SALIDA DE EFECTIVO', cols),
    ...centerWrapped(`Soporte: ${recibo.consecutivo}`, cols),
    line,
    ...wrapWords(`Fecha: ${recibo.fecha} ${recibo.hora}`, cols),
    ...wrapWords(`Caja: ${recibo.cajaNombre}`, cols),
    ...wrapWords(`Cajero: ${recibo.cajeroNombre}`, cols),
    ...wrapWords(`Clase: ${recibo.clasificacion}`, cols),
    ...(recibo.categoria ? wrapWords(`Categ: ${recibo.categoria}`, cols) : []),
    ...(recibo.beneficiario ? wrapWords(`Benef: ${recibo.beneficiario}`, cols) : []),
    line,
  ];

  if (recibo.itemsDetalle && recibo.itemsDetalle.length > 0) {
    for (const it of recibo.itemsDetalle) {
      lines.push(
        ...itemRow58(
          it.cantidad,
          `${it.unidad_medida} ${it.concepto}`,
          `$${Math.round(it.subtotal).toLocaleString('es-CO')}`,
          cols
        )
      );
    }
  } else {
    lines.push(...wrapWords(`Concepto: ${recibo.concepto}`, cols));
  }
  lines.push(line);
  lines.push(...kvRow('TOTAL RETIRADO:', `$${Math.round(recibo.valor).toLocaleString('es-CO')}`, cols));
  lines.push(line);

  return enforceCols(lines, cols);
}

export type PrintablePdfCategory =
  | 'Comprobantes_de_Pago'
  | 'Abonos'
  | 'Cortes'
  | 'Cierres_y_Tickets'
  | 'Comandas'
  | 'Precuentas';

export function inferPdfCategoryFromTitle(title: string): PrintablePdfCategory {
  const up = (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

  // 0. Cierre Z General consolidado (subcarpeta dedicada Cortes/)
  if (up.includes('CIERRE Z GENERAL')) {
    return 'Cortes';
  }

  // 1. Abonos (precedencia máxima para evitar colisión con "COMPROBANTE")
  if (
    up.includes('COMPROBANTE DE ABONO CARTERA') ||
    up.includes('ABONO CARTERA') ||
    up.includes('RECIBO DE ABONO') ||
    up.includes('ABONO')
  ) {
    return 'Abonos';
  }

  // 2. Precuentas y órdenes de despacho contraentrega (precedencia sobre Comandas/Cocina/Bar)
  if (
    up.includes('PRECUENTA') ||
    up.includes('PRE-CUENTA') ||
    up.includes('PREFACTURA') ||
    up.includes('ORDEN DE DESPACHO')
  ) {
    return 'Precuentas';
  }

  // 3. Comandas (cocina, barra, remota y anulaciones de comanda)
  if (
    up.includes('ANULACION DE COMANDA') ||
    up.includes('COMANDA REMOTA') ||
    up.includes('COMANDA COCINA') ||
    up.includes('COMANDA BARRA') ||
    up.includes('COMANDA') ||
    up.includes('COCINA') ||
    up.includes('PARRILLA') ||
    /\bBAR\b/.test(up)
  ) {
    return 'Comandas';
  }

  // 4. Comprobantes de pago, documento equivalente, consumo interno y tickets cancelados
  if (
    up.includes('COMPROBANTE DE PAGO') ||
    up.includes('DOCUMENTO EQUIVALENTE') ||
    up.includes('FACTURA') ||
    up.includes('VALE DE CONSUMO INTERNO') ||
    up.includes('CONSUMO INTERNO') ||
    up.includes('TICKET CANCELADO')
  ) {
    return 'Comprobantes_de_Pago';
  }

  // 5. Cierres X/Z, reportes/tiras de ventas, recibos de caja, salidas, apertura cajón, prueba y fallback
  if (
    up.includes('CORTE X') ||
    up.includes('CORTE Z') ||
    up.includes('CORTE DE CAJERO') ||
    up.includes('CORTE DEL DIA') ||
    up.includes('CIERRE') ||
    up.includes('INFORME DE VENTAS') ||
    up.includes('TIRA DE VENTAS') ||
    up.includes('TIRA DETALLADA') ||
    up.includes('REPORTE DE VENTAS') ||
    up.includes('REPORTE RESUMIDO') ||
    up.includes('SALIDA DE EFECTIVO') ||
    up.includes('RECIBO DE CAJA') ||
    up.startsWith('RECIBO RC-') ||
    up.includes('APERTURA MANUAL DE CAJON') ||
    up.includes('PRUEBA DE IMPRESION')
  ) {
    return 'Cierres_y_Tickets';
  }

  return 'Cierres_y_Tickets';
}

function getBogotaDateFolder(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export async function archivePrintableAsPdf(params: {
  categoria: PrintablePdfCategory;
  consecutivo: string;
  prefix?: string;
  rawText: string;
  anchoMm: 80 | 58;
}): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    const lines = params.rawText.replace(/\r/g, '').split('\n');
    const widthMm = params.anchoMm === 58 ? 58 : 80;
    const heightMm = Math.max(95, lines.length * 4.1 + 18);
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [widthMm, heightMm],
    });
    doc.setFont('courier', 'normal');
    doc.setFontSize(widthMm === 58 ? 7.5 : 8.5);

    let y = 7;
    for (const line of lines) {
      doc.text(line, 3.5, y);
      y += 4;
    }

    const cfg = loadElianaPosConfig();
    const bytes = Array.from(new Uint8Array(doc.output('arraybuffer')));
    const now = new Date();
    const nowTag = now.toTimeString().slice(0, 8).replace(/:/g, '');
    const msTag = String(now.getMilliseconds()).padStart(3, '0');
    const cleanRef = (params.consecutivo || 'DOC').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanPrefix = params.prefix
      ? params.prefix
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32)
      : '';
    const filePrefix = cleanPrefix ? `${cleanPrefix}_` : '';
    await invokeTauri<string>('save_printable_pdf', {
      fechaCarpeta: getBogotaDateFolder(),
      categoriaCarpeta: params.categoria,
      nombreArchivo: `${filePrefix}${cleanRef}_${nowTag}_${msTag}.pdf`,
      pdfBytes: bytes,
      customBaseDir: cfg.carpetaImpresionesPdf?.trim() || null,
    });
  } catch (err) {
    console.warn('[ElianaPDF] No se pudo archivar PDF local:', err);
  }
}

export async function minimizeDesktopApp(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invokeTauri('minimize_app');
}

export async function closeDesktopApp(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invokeTauri('allow_close_app');
}

export interface DesktopUpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  body?: string | null;
  date?: string | null;
}

export interface DesktopUpdateProgress {
  downloaded: number;
  total: number | null;
  phase: 'DOWNLOADING' | 'INSTALLING' | string;
}

export async function getDesktopAppVersion(): Promise<string> {
  if (!isTauriDesktop()) return '1.0.0';
  const res = await invokeTauri<string>('get_app_version', undefined, { timeoutMs: 2000 });
  return res.ok && res.data ? res.data : '1.0.0';
}

export async function checkDesktopBinaryUpdate(): Promise<DesktopUpdateCheckResult | null> {
  if (!isTauriDesktop()) return null;
  const res = await invokeTauri<DesktopUpdateCheckResult>('check_app_update', undefined, { timeoutMs: 8000 });
  return res.ok ? res.data : null;
}

export async function installAndRestartDesktopUpdate(
  onProgress?: (progress: DesktopUpdateProgress) => void
): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriDesktop()) {
    return { ok: false, error: 'Disponible únicamente en la aplicación de escritorio.' };
  }
  let unlisten: (() => void) | null = null;
  try {
    const tauri = (window as unknown as {
      __TAURI__?: {
        event?: {
          listen?: <T>(
            event: string,
            cb: (ev: { payload: T }) => void
          ) => Promise<() => void>;
        };
      };
    }).__TAURI__;
    if (onProgress && tauri?.event?.listen) {
      unlisten = await tauri.event.listen<DesktopUpdateProgress>(
        'eliana-update-progress',
        (ev) => {
          if (ev?.payload) onProgress(ev.payload);
        }
      );
    }
    const res = await invokeTauri<void>('install_and_restart_update');
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error instalando actualización' };
  } finally {
    if (unlisten) {
      try {
        unlisten();
      } catch {
        // ignore
      }
    }
  }
}

export async function getDefaultPrintablesDir(): Promise<string> {
  if (!isTauriDesktop()) return 'Escritorio\\Impresiones_POS';
  const res = await invokeTauri<string>('get_default_printables_dir');
  return res.ok && res.data ? res.data : 'Escritorio\\Impresiones_POS';
}

export async function openLocalFolder(path: string): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriDesktop()) {
    return { ok: false, error: 'Disponible únicamente en la aplicación de escritorio.' };
  }
  const res = await invokeTauri<void>('open_local_folder', { path });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function openSuiteModuleWindow(params: {
  moduleKey: string;
  title: string;
  url: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriDesktop()) {
    if (typeof window !== 'undefined') {
      window.open(params.url, '_blank', 'noopener,noreferrer');
    }
    return { ok: true };
  }
  const res = await invokeTauri<void>('open_suite_module_window', {
    moduleKey: params.moduleKey,
    title: params.title,
    url: params.url,
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function openExternalBrowser(url: string): Promise<void> {
  if (!isTauriDesktop()) {
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return;
  }
  await invokeTauri<void>('open_external_browser', { url });
}

function isComanderoTerminal(cfg: ElianaPosConfig): boolean {
  if (cfg.rolTerminal === 'COMANDERO') return true;
  if (typeof window !== 'undefined') {
    if (window.location.pathname.startsWith('/comandero')) return true;
    try {
      const rawBound = localStorage.getItem('eliana_bound_caja_v1');
      if (rawBound) {
        const parsed = JSON.parse(rawBound) as { tipo_terminal?: string };
        if (parsed?.tipo_terminal === 'COMANDERO_SALON') return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

const recentPrintFingerprints = new Map<string, number>();
const printQueueByPrinter = new Map<string, Promise<unknown>>();
const PRINT_DEDUP_WINDOW_MS = 10000;

export function computePrintFingerprint(printerKey: string, title: string, rawText: string): string {
  const normalizedTitle = (title || '').trim().toUpperCase();
  const normalizedBody = (rawText || '').replace(/\s+/g, ' ').trim();
  return `${printerKey}::${normalizedTitle}::${normalizedBody.slice(0, 400)}::${normalizedBody.length}`;
}

export function clearPrintGuardCache(): void {
  recentPrintFingerprints.clear();
}

function enqueueSerializedPrint<T>(printerKey: string, job: () => Promise<T>): Promise<T> {
  const prev = printQueueByPrinter.get(printerKey) || Promise.resolve();
  const next = prev.then(job, job);
  printQueueByPrinter.set(
    printerKey,
    next.catch(() => {})
  );
  return next;
}

export async function sendRawTicketOutput(
  title: string,
  rawText: string,
  cfg: ElianaPosConfig,
  printerIpOverride?: string,
  pdfMeta?: { categoria: PrintablePdfCategory; consecutivo: string; prefix?: string },
  options?: { allowDuplicate?: boolean; targetLanHost?: string | null; isLocalToCurrentTerminal?: boolean }
): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string; rawText?: string; deduplicated?: boolean }> {
  const upTitle = (title || '').toUpperCase();
  let stationPrinter = '';
  if (cfg.impresorasEstaciones) {
    for (const [estKey, estIp] of Object.entries(cfg.impresorasEstaciones)) {
      if (estIp && upTitle.includes(estKey.toUpperCase())) {
        stationPrinter = estIp;
        break;
      }
    }
  }
  const rawTarget = printerIpOverride || stationPrinter || cfg.ipImpresora || '';
  const printerIp =
    !rawTarget || rawTarget === '127.0.0.1:9100' || rawTarget === 'localhost:9100'
      ? 'usb:default'
      : rawTarget;

  if (!options?.allowDuplicate) {
    const now = Date.now();
    for (const [k, ts] of Array.from(recentPrintFingerprints.entries())) {
      if (now - ts > PRINT_DEDUP_WINDOW_MS) recentPrintFingerprints.delete(k);
    }
    const fp = computePrintFingerprint(printerIp, title, rawText);
    const lastTs = recentPrintFingerprints.get(fp);
    if (lastTs && now - lastTs < PRINT_DEDUP_WINDOW_MS) {
      return { ok: true, mode: isTauriDesktop() ? 'tauri' : 'browser', deduplicated: true };
    }
    recentPrintFingerprints.set(fp, now);
  }

  if (pdfMeta) {
    void archivePrintableAsPdf({
      categoria: pdfMeta.categoria,
      consecutivo: pdfMeta.consecutivo,
      prefix: pdfMeta.prefix || title,
      rawText,
      anchoMm: cfg.anchoTicketMm || 58,
    });
  }

  return enqueueSerializedPrint(printerIp, async () => {
    const isComandero = isComanderoTerminal(cfg);
    const isLocalUsb = options?.isLocalToCurrentTerminal === true;
    const isUsbTarget = /^(usb|win|spool):/i.test(printerIp);
    const isDirectTcp = !isUsbTarget && /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(printerIp.trim());
    const isPrecuentaTicket =
      pdfMeta?.categoria === 'Precuentas' ||
      upTitle.includes('PRECUENTA') ||
      upTitle.includes('PRE-CUENTA') ||
      upTitle.includes('PREFACTURA');
    const estacionCloud = isPrecuentaTicket ? 'PRECUENTA' : 'COCINA';

    const tryCloudQueueFallback = async (prevErr?: string) => {
      try {
        const { posFetch } = await import('@/lib/posApiClient');
        const jobKey = `cmd-bridge-${cfg.nombreCaja || 'cmd'}-${estacionCloud}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const cloudRes = await posFetch('/api/pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'ENCOLAR_IMPRESION_COMANDA',
            estacion: estacionCloud,
            printer_ip: printerIp,
            contenido_escpos: rawText,
            job_key: jobKey,
          }),
          timeoutMs: 5000,
        });
        const cloudData = (await cloudRes.json().catch(() => null)) as { success?: boolean; error?: string } | null;
        if (cloudRes.ok && cloudData?.success) {
          return { ok: true, mode: (isTauriDesktop() ? 'tauri' : 'browser') as 'tauri' | 'browser' };
        }
        return {
          ok: false,
          mode: (isTauriDesktop() ? 'tauri' : 'browser') as 'tauri' | 'browser',
          error: cloudData?.error || prevErr || `Error encolando impresión remota (HTTP ${cloudRes.status})`,
          rawText,
        };
      } catch (err: unknown) {
        return {
          ok: false,
          mode: (isTauriDesktop() ? 'tauri' : 'browser') as 'tauri' | 'browser',
          error: prevErr || (err instanceof Error ? err.message : 'Sin conexión para imprimir desde comandera'),
          rawText,
        };
      }
    };

    // 1) Impresora USB conectada localmente a la propia Comandera PC: imprimir directo por Spooler
    if (isLocalUsb && isTauriDesktop()) {
      const localRes = await invokeTauri<string>('print_escpos_ticket', {
        printerIp,
        content: rawText,
      });
      if (localRes.ok) return { ok: true, mode: 'tauri' };
      return { ok: false, mode: 'tauri', error: localRes.error, rawText };
    }

    // 2) TCP/IP (:9100) en Tauri Desktop (incluyendo Comanderas PC): intentar socket directo antes de relevo :4545
    if (isDirectTcp && isTauriDesktop() && !options?.targetLanHost) {
      const directRes = await invokeTauri<string>('print_escpos_ticket', {
        printerIp,
        content: rawText,
      });
      if (directRes.ok) return { ok: true, mode: 'tauri' };
      let relayError = directRes.error;
      if (cfg.ipCajaPrincipal) {
        const relayRes = await lanRemotePrint(cfg.ipCajaPrincipal, { printerIp, content: rawText });
        if (relayRes.ok) return { ok: true, mode: 'tauri' };
        relayError = relayRes.error || relayError;
      }
      if (isComandero) {
        return tryCloudQueueFallback(relayError);
      }
      return { ok: false, mode: 'tauri', error: relayError, rawText };
    }

    // 3) USB conectada a otra terminal / Caja Principal (targetLanHost) o relevo Comandera
    const remoteHost =
      options?.targetLanHost ||
      (!isLocalUsb && isComandero && cfg.imprimirComandasPorPrincipal !== false ? cfg.ipCajaPrincipal : '');
    let lanError: string | undefined;
    if (remoteHost) {
      const remoteRes = await lanRemotePrint(remoteHost, {
        printerIp,
        content: rawText,
        ticket_type: isPrecuentaTicket ? 'PRECUENTA' : 'COMANDA',
        title,
        consecutivo: pdfMeta?.consecutivo,
      });
      if (remoteRes.ok) return { ok: true, mode: isTauriDesktop() ? 'tauri' : 'browser' };
      lanError = remoteRes.error;
      if (isComandero) {
        return tryCloudQueueFallback(lanError);
      }
      if (!isTauriDesktop() || options?.targetLanHost) {
        return { ok: false, mode: isTauriDesktop() ? 'tauri' : 'browser', error: remoteRes.error, rawText };
      }
    }

    if (isComandero && !isTauriDesktop()) {
      return tryCloudQueueFallback(lanError);
    }

    if (isTauriDesktop()) {
      const res = await invokeTauri<string>('print_escpos_ticket', {
        printerIp,
        content: rawText,
      });
      if (res.ok) return { ok: true, mode: 'tauri' };
      if (isComandero) {
        return tryCloudQueueFallback(res.error);
      }
      return { ok: false, mode: 'tauri', error: res.error, rawText };
    }

    if (typeof window !== 'undefined') {
      const win = window.open('', '_blank', 'width=320,height=600');
      if (win) {
        const mm = cfg.anchoTicketMm || 58;
        win.document.write(`
          <html>
            <head>
              <title>${title}</title>
              <style>
                @page { size: ${mm}mm auto; margin: 2mm; }
                body { font-family: 'Courier New', monospace; font-size: 12px; white-space: pre-wrap; margin: 0; padding: 6px; }
              </style>
            </head>
            <body>${rawText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</body>
            <script>window.onload = () => { window.print(); setTimeout(() => window.close(), 300); };</script>
          </html>
        `);
        win.document.close();
      }
    }
    return { ok: true, mode: 'browser' };
  });
}

export async function printReciboCaja(
  recibo: ReciboCajaTicketData,
  printerIpOverride?: string
): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string; rawText?: string }> {
  const cfg = loadElianaPosConfig();
  const rawText = formatReciboCajaTicket(recibo, cfg);
  return sendRawTicketOutput(`Recibo ${recibo.consecutivo}`, rawText, cfg, printerIpOverride, {
    categoria: 'Cierres_y_Tickets',
    consecutivo: recibo.consecutivo,
    prefix: 'RECIBO_CAJA',
  });
}

/**
 * Para Salidas de Caja (F8): archiva automáticamente el PDF del Recibo de Caja (RC)
 * y emite/archiva el ticket térmico de retiro de efectivo.
 */
export async function printSalidaEfectivoTicket(
  recibo: ReciboCajaTicketData,
  printerIpOverride?: string
): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string; rawText?: string }> {
  const cfg = loadElianaPosConfig();
  const reciboRaw = formatReciboCajaTicket(recibo, cfg);
  await archivePrintableAsPdf({
    categoria: 'Cierres_y_Tickets',
    consecutivo: recibo.consecutivo,
    prefix: 'RECIBO_CAJA',
    rawText: reciboRaw,
    anchoMm: cfg.anchoTicketMm || 58,
  });

  const thermalRaw = formatSalidaEfectivoThermalTicket(recibo, cfg);
  return sendRawTicketOutput(`Salida ${recibo.consecutivo}`, thermalRaw, cfg, printerIpOverride, {
    categoria: 'Cierres_y_Tickets',
    consecutivo: recibo.consecutivo,
    prefix: 'SALIDA_CAJA',
  });
}

/**
 * Envía el ticket a la impresora térmica nativa en Tauri o usa diálogo de impresión del navegador.
 */
export async function printThermalTicket(
  ticket: ThermalTicketData,
  printerIpOverride?: string,
  options?: { allowDuplicate?: boolean; targetLanHost?: string | null; isLocalToCurrentTerminal?: boolean }
): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string; rawText?: string; deduplicated?: boolean }> {
  const cfg = loadElianaPosConfig();
  const rawText = formatThermalTicket(ticket, cfg);
  return sendRawTicketOutput(
    ticket.titulo,
    rawText,
    cfg,
    printerIpOverride,
    {
      categoria: inferPdfCategoryFromTitle(ticket.titulo),
      consecutivo: ticket.consecutivo || 'TICKET',
    },
    options
  );
}

export type RemotePrintJobKind = 'PRECUENTA' | 'COMANDA' | 'PRUEBA_TERMINAL';

export interface RemotePrintJobDescriptor {
  id?: string;
  orden_id?: string | null;
  estacion?: string | null;
  printer_ip?: string | null;
  contenido_escpos: string;
  printerIpOverride?: string;
}

export interface ClassifiedRemotePrintJob {
  kind: RemotePrintJobKind;
  title: 'PRECUENTA' | 'COMANDA COCINA' | 'PRUEBA DE CONEXION';
  categoriaPdf: 'Precuentas' | 'Comandas' | 'Otros';
  consecutivo: string;
}

function normalizeTicketScanText(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function extractRemoteTicketConsecutivo(
  rawText: string,
  ordenId?: string | null,
  fallback = 'TICKET'
): string {
  const norm = normalizeTicketScanText(rawText);
  const mesaMatch = norm.match(/\bMESA\s*[:#-]?\s*(\d{1,3})\b/);
  if (mesaMatch?.[1]) return `MESA-${mesaMatch[1]}`;

  const ordMatch = norm.match(/\bORD(?:EN)?[-_\s#]*([A-Z0-9]{4,16})\b/);
  if (ordMatch?.[1]) return `ORD-${ordMatch[1]}`;

  const cleanOrdId = String(ordenId || '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '');
  if (cleanOrdId) return `ORD-${cleanOrdId.slice(0, 8).toUpperCase()}`;

  return fallback;
}

export function classifyRemotePrintJob(
  job: RemotePrintJobDescriptor
): ClassifiedRemotePrintJob {
  const estacionUp = normalizeTicketScanText(String(job.estacion || '')).trim();
  const contentLines = String(job.contenido_escpos || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);
  const headerUp = normalizeTicketScanText(contentLines.join('\n'));
  const fullUp = normalizeTicketScanText(String(job.contenido_escpos || ''));

  const hasPrecuentaEstacion =
    estacionUp === 'PRECUENTA' ||
    estacionUp === 'PRE-CUENTA' ||
    estacionUp === 'PREFACTURA';
  const hasComandaHeader = /\bCOMANDA\b/.test(headerUp);
  const hasPrecuentaContent =
    /\bPRE-?CUENTA\b/.test(headerUp) ||
    /\bPREFACTURA\b/.test(headerUp) ||
    (/\bTOTAL\s+A\s+PAGAR\b/.test(fullUp) && !hasComandaHeader) ||
    (/\bPROPINA\s+SUGERIDA\b/.test(fullUp) && !hasComandaHeader);

  if (hasPrecuentaEstacion || (!hasComandaHeader && hasPrecuentaContent)) {
    return {
      kind: 'PRECUENTA',
      title: 'PRECUENTA',
      categoriaPdf: 'Precuentas',
      consecutivo: extractRemoteTicketConsecutivo(job.contenido_escpos, job.orden_id, 'TICKET'),
    };
  }

  if (
    estacionUp === 'PRUEBA_TERMINAL' ||
    headerUp.includes('PRUEBA DE IMPRESION') ||
    headerUp.includes('PRUEBA DE CONEXION')
  ) {
    return {
      kind: 'PRUEBA_TERMINAL',
      title: 'PRUEBA DE CONEXION',
      categoriaPdf: 'Otros',
      consecutivo: extractRemoteTicketConsecutivo(job.contenido_escpos, job.orden_id, 'TEST'),
    };
  }

  return {
    kind: 'COMANDA',
    title: 'COMANDA COCINA',
    categoriaPdf: 'Comandas',
    consecutivo: extractRemoteTicketConsecutivo(job.contenido_escpos, job.orden_id, 'COMANDA'),
  };
}

export interface ExecuteClaimedRemotePrintContext {
  cajasCatalogo?: import('@/components/pos/types').PosCaja[];
  dispositivos?: import('@/components/pos/types').PosDispositivo[];
  fallbackConfig?: ElianaPosConfig;
}

function isGenericPrinterPlaceholder(addr: string | null | undefined): boolean {
  const low = String(addr || '').trim().toLowerCase();
  return !low || low === '127.0.0.1:9100' || low === 'localhost:9100' || low === 'usb:default';
}

function isUsbPrinterTarget(addr: string | null | undefined): boolean {
  const low = String(addr || '').trim().toLowerCase();
  return low.startsWith('usb:') || low.startsWith('win:') || low.startsWith('spool:');
}

export interface ResolvedRemoteJobPrinterExecution {
  targetPrinter: string | undefined;
  anchoTicketMm: 58 | 80;
  targetLanHost: string | null;
  usedJobPrinterIp: boolean;
}

/**
 * Resuelve de forma pura la impresora efectiva, ancho de papel y host LAN destino
 * para trabajos remotos reclamados de `pos_cola_impresion`.
 * - En `PRECUENTA`, respeta `job.printer_ip` cuando es una dirección específica válida
 *   y no pertenece a una impresora exclusiva de `COMANDAS_COCINA`; en caso contrario
 *   cae al fallback de Caja Principal.
 */
export function resolveRemoteJobPrinterExecution(
  job: RemotePrintJobDescriptor,
  classified: ClassifiedRemotePrintJob,
  ctx?: ExecuteClaimedRemotePrintContext
): ResolvedRemoteJobPrinterExecution {
  const cfg = ctx?.fallbackConfig || loadElianaPosConfig();
  const cajasCatalogo = ctx?.cajasCatalogo || [];
  const dispositivos = ctx?.dispositivos || [];
  const activePrinters = dispositivos.filter((d) => d.activo && d.tipo === 'IMPRESORA_TERMICA');
  const principalCaja = cajasCatalogo.find((c) => c.es_principal) || null;

  const rawJobPrinter = (job.printerIpOverride || job.printer_ip || '').trim();
  const hasExplicitJobPrinter = !isGenericPrinterPlaceholder(rawJobPrinter);
  const matchedJobDisp = hasExplicitJobPrinter
    ? activePrinters.find(
        (d) => String(d.direccion || '').trim().toLowerCase() === rawJobPrinter.toLowerCase()
      ) || null
    : null;

  let targetPrinter: string | undefined = hasExplicitJobPrinter ? rawJobPrinter : undefined;
  let usedJobPrinterIp = hasExplicitJobPrinter;

  if (classified.kind === 'PRECUENTA') {
    const jobPrinterIsKitchenOnly = matchedJobDisp?.rol_uso === 'COMANDAS_COCINA';
    if (hasExplicitJobPrinter && !jobPrinterIsKitchenOnly) {
      targetPrinter = rawJobPrinter;
      usedJobPrinterIp = true;
    } else {
      usedJobPrinterIp = false;
      const isKitchenOnly = (d: { rol_uso?: string | null } | null | undefined) =>
        Boolean(d && d.rol_uso === 'COMANDAS_COCINA');
      let fallbackDisp: import('@/components/pos/types').PosDispositivo | null = null;
      if (principalCaja?.impresora_recibos_id) {
        const cand = activePrinters.find((d) => d.id === principalCaja.impresora_recibos_id) || null;
        if (cand && !isKitchenOnly(cand)) fallbackDisp = cand;
      }
      if (!fallbackDisp) {
        fallbackDisp =
          activePrinters.find((d) => d.rol_uso === 'RECIBOS_CAJA' || d.rol_uso === 'AMBOS') ||
          activePrinters.find((d) => !isKitchenOnly(d) && isUsbPrinterTarget(d.direccion)) ||
          null;
      }
      if (fallbackDisp?.direccion && fallbackDisp.direccion.trim()) {
        targetPrinter = fallbackDisp.direccion.trim();
      } else {
        targetPrinter = cfg.ipImpresora || undefined;
      }
    }
    // Blindaje adicional: nunca enviar una PRECUENTA a la IP exclusiva de cocina
    const cocinaStationIp = String(
      cfg.impresorasEstaciones?.COCINA_PARRILLA || cfg.impresorasEstaciones?.COCINA || ''
    ).trim();
    if (
      targetPrinter &&
      cocinaStationIp &&
      targetPrinter === cocinaStationIp &&
      cfg.ipImpresora &&
      cfg.ipImpresora !== cocinaStationIp
    ) {
      targetPrinter = cfg.ipImpresora;
      usedJobPrinterIp = false;
    }
  } else if (classified.kind === 'COMANDA' && !hasExplicitJobPrinter) {
    usedJobPrinterIp = false;
    const contingencia = activePrinters.find((d) => d.es_contingencia_cocina) || null;
    const principalComanda = principalCaja?.impresora_comandas_id
      ? activePrinters.find((d) => d.id === principalCaja.impresora_comandas_id) || null
      : null;
    const fallbackDisp =
      contingencia ||
      principalComanda ||
      activePrinters.find((d) => d.rol_uso === 'COMANDAS_COCINA') ||
      activePrinters.find((d) => d.rol_uso === 'AMBOS') ||
      null;
    if (fallbackDisp?.direccion && fallbackDisp.direccion.trim()) {
      targetPrinter = fallbackDisp.direccion.trim();
    }
  }

  const matchedTargetDisp = targetPrinter
    ? activePrinters.find(
        (d) => String(d.direccion || '').trim().toLowerCase() === targetPrinter!.toLowerCase()
      ) || null
    : null;

  const anchoTicketMm: 58 | 80 = matchedTargetDisp
    ? Number(matchedTargetDisp.ancho_papel) === 80
      ? 80
      : 58
    : Number(cfg.anchoTicketMm) === 80
      ? 80
      : 58;

  let targetLanHost: string | null = null;
  if (matchedTargetDisp && isUsbPrinterTarget(matchedTargetDisp.direccion)) {
    const hostId = matchedTargetDisp.caja_host_usb_id || null;
    if (hostId && (!principalCaja || hostId !== principalCaja.id)) {
      const hostCaja = cajasCatalogo.find((c) => c.id === hostId);
      targetLanHost = hostCaja?.ip_local || matchedTargetDisp.host_ip_lan || null;
    }
  }

  return {
    targetPrinter,
    anchoTicketMm,
    targetLanHost,
    usedJobPrinterIp,
  };
}

export async function executeClaimedRemotePrintJob(
  job: RemotePrintJobDescriptor,
  ctx?: ExecuteClaimedRemotePrintContext
): Promise<{ ok: boolean; error?: string; classified: ClassifiedRemotePrintJob }> {
  const cfg = ctx?.fallbackConfig || loadElianaPosConfig();
  const classified = classifyRemotePrintJob(job);
  const resolved = resolveRemoteJobPrinterExecution(job, classified, {
    ...ctx,
    fallbackConfig: cfg,
  });

  const pdfCategoria: PrintablePdfCategory =
    classified.categoriaPdf === 'Otros' ? 'Cierres_y_Tickets' : classified.categoriaPdf;

  const res = await sendRawTicketOutput(
    classified.title,
    String(job.contenido_escpos || ''),
    { ...cfg, anchoTicketMm: resolved.anchoTicketMm },
    resolved.targetPrinter,
    {
      categoria: pdfCategoria,
      consecutivo: classified.consecutivo,
      prefix: classified.kind === 'PRECUENTA' ? 'PRECUENTA' : undefined,
    },
    resolved.targetLanHost ? { targetLanHost: resolved.targetLanHost } : undefined
  );
  return { ok: res.ok, error: res.error, classified };
}

export async function printRawEscPosRemote(
  rawText: string,
  printerIpOverride?: string,
  estacion?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const res = await executeClaimedRemotePrintJob({
    contenido_escpos: rawText,
    printerIpOverride,
    estacion,
  });
  return { ok: res.ok, error: res.error };
}

const DRAWER_DEDUP_WINDOW_MS = 1500;
const lastDrawerOpenByPrinter = new Map<string, number>();

/**
 * Envía el pulso de apertura de cajón monedero según el perfil de impresora configurado.
 */
export async function openCashDrawer(
  printerIpOverride?: string,
  modelOverride?: ModeloCajon,
  options?: { allowDuplicate?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadElianaPosConfig();
  if (isComanderoTerminal(cfg)) {
    return { ok: false, error: 'Terminal Comandero no tiene permitido abrir el cajón.' };
  }
  if (isTauriDesktop()) {
    const rawTarget = printerIpOverride || cfg.ipImpresora || '';
    const effectivePrinter =
      !rawTarget || rawTarget === '127.0.0.1:9100' || rawTarget === 'localhost:9100'
        ? 'usb:default'
        : rawTarget;
    const now = Date.now();
    const lastOpenTs = lastDrawerOpenByPrinter.get(effectivePrinter) || 0;
    if (!options?.allowDuplicate && now - lastOpenTs < DRAWER_DEDUP_WINDOW_MS) {
      return { ok: true };
    }
    lastDrawerOpenByPrinter.set(effectivePrinter, now);
    const res = await invokeTauri('open_cash_drawer', {
      printerIp: effectivePrinter,
      model: modelOverride || cfg.modeloCajon || 'UNIVERSAL_RJ11',
    });
    if (!res.ok) {
      lastDrawerOpenByPrinter.delete(effectivePrinter);
    }
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }
  return { ok: false, error: 'Disponible solo en aplicativo de escritorio' };
}

/**
 * Lee peso en vivo desde una báscula o gramera serial RS-232 / USB (o WebSerial).
 */
export async function readScaleWeightOnce(
  portNameOverride?: string,
  modelOverride?: ModeloBascula
): Promise<number | null> {
  const cfg = loadElianaPosConfig();
  const portName = portNameOverride || cfg.puertoBascula || 'COM3';
  const model = modelOverride || cfg.modeloBascula || 'SERIAL_TIPO_A';

  if (isTauriDesktop()) {
    const res = await invokeTauri<number>('read_scale_weight', { portName, model });
    return res.ok && typeof res.data === 'number' ? res.data : null;
  }

  try {
    const nav = navigator as unknown as {
      serial?: {
        requestPort: () => Promise<{
          open: (opts: { baudRate: number }) => Promise<void>;
          readable: { getReader: () => { read: () => Promise<{ value?: Uint8Array }>; releaseLock: () => void } };
          close: () => Promise<void>;
        }>;
      };
    };
    if (nav?.serial?.requestPort) {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      const reader = port.readable.getReader();
      const { value } = await reader.read();
      reader.releaseLock();
      await port.close();
      if (value) {
        const text = new TextDecoder().decode(value);
        const match = text.match(/(\d+(?:\.\d+)?)/);
        if (match) return parseFloat(match[1]);
      }
    }
  } catch (err) {
    console.warn('[WebSerial] No se pudo leer gramera:', err);
  }
  return null;
}

/**
 * Puente LAN Multi-Caja: obtiene la IP local del PC principal y sincroniza con el servidor LAN Rust (:4545).
 */
export async function getLocalLanIp(): Promise<string> {
  if (isTauriDesktop()) {
    const res = await invokeTauri<string>('get_local_ip');
    if (res.ok && res.data) return res.data;
  }
  return '127.0.0.1';
}

export function normalizeLanBaseUrl(ipCajaPrincipal: string): string {
  const clean = (ipCajaPrincipal || '127.0.0.1:4545').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const withPort = clean.includes(':') ? clean : `${clean}:4545`;
  return `http://${withPort}`;
}

function getLanHeaders(): Record<string, string> {
  const cfg = loadElianaPosConfig();
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.lanSharedKey && cfg.lanSharedKey.trim()) {
    h['X-Eliana-Lan-Key'] = cfg.lanSharedKey.trim();
  }
  return h;
}

export async function syncLanNodeConfigToRust(
  cfg: ElianaPosConfig,
  establishmentNodeId?: string
): Promise<void> {
  if (!isTauriDesktop()) return;
  await invokeTauri('configure_lan_node', {
    rolTerminal: cfg.rolTerminal || 'PRINCIPAL',
    cajaNombre: cfg.nombreCaja || 'Caja 1',
    lanSharedKey: cfg.lanSharedKey || '',
    defaultPrinterIp: cfg.ipImpresora || '127.0.0.1:9100',
    establishmentNodeId: establishmentNodeId || '',
    politicaAnulacionComandados: cfg.politicaAnulacionComandados || 'CAJA_CON_AUDITORIA',
    permitirAnulacionAuditoriaEnSecundaria: cfg.permitirAnulacionAuditoriaEnSecundaria === true,
  });
}

export interface LanHealthResult {
  ok: boolean;
  isPrimaryServer?: boolean;
  rolTerminal?: string;
  cajaNombre?: string;
  establishmentNodeId?: string;
  localIp?: string;
  error?: string;
}

export async function checkLanHealth(ipCajaPrincipal: string): Promise<LanHealthResult> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as {
      ok?: boolean;
      isPrimaryServer?: boolean;
      rolTerminal?: string;
      cajaNombre?: string;
      establishmentNodeId?: string;
      localIp?: string;
    };
    return {
      ok: Boolean(data?.ok),
      isPrimaryServer: data?.isPrimaryServer,
      rolTerminal: data?.rolTerminal,
      cajaNombre: data?.cajaNombre,
      establishmentNodeId: data?.establishmentNodeId,
      localIp: data?.localIp,
    };
  } catch {
    return { ok: false, error: 'Sin respuesta del servidor LAN' };
  }
}

export async function lanSyncSnapshot(ipCajaPrincipal: string, snapshot: unknown): Promise<void> {
  try {
    await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/sync-cache`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // ignore if LAN server is not active (e.g. web browser mode)
  }
}

export async function lanGetState<T = Record<string, unknown>>(
  ipCajaPrincipal: string,
  cajaNombre?: string,
  sinceVersion?: number,
  fecha?: string
): Promise<T | null> {
  try {
    const params = new URLSearchParams();
    if (cajaNombre) params.set('caja', cajaNombre);
    if (typeof sinceVersion === 'number' && sinceVersion > 0) params.set('since_version', String(sinceVersion));
    if (fecha && fecha.trim()) params.set('fecha', fecha.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/state${qs}`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function lanWaitChange<T = Record<string, unknown>>(
  ipCajaPrincipal: string,
  sinceVersion: number,
  cajaNombre?: string,
  timeoutMs = 10000,
  signal?: AbortSignal
): Promise<T | null> {
  try {
    const params = new URLSearchParams({
      since_version: String(sinceVersion),
      timeout_ms: String(timeoutMs),
      lite: '1',
    });
    if (cajaNombre) params.set('caja', cajaNombre);
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/wait-change?${params.toString()}`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: signal || AbortSignal.timeout(timeoutMs + 2500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function lanPostAction<T = Record<string, unknown>>(
  ipCajaPrincipal: string,
  payload: Record<string, unknown>
): Promise<T | null> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/action`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (errData && typeof errData === 'object') {
        return {
          ...errData,
          status: typeof errData.status === 'number' ? errData.status : res.status,
        } as T;
      }
      return null;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function lanRemotePrint(
  ipCajaPrincipal: string,
  payload: {
    printerIp: string;
    content: string;
    job_key?: string;
    ticket_type?: 'PRECUENTA' | 'COMANDA' | 'PRUEBA_TERMINAL';
    title?: string;
    consecutivo?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/print`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { success?: boolean; error?: string };
    return data.success ? { ok: true } : { ok: false, error: data.error || 'Error imprimiendo por LAN' };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Sin conexión con impresora LAN' };
  }
}

export async function lanRemoteOpenDrawer(
  targetHostIp: string,
  payload: { printerIp: string; model?: string }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(targetHostIp)}/lan/open-drawer`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { success?: boolean; error?: string };
    return data.success ? { ok: true } : { ok: false, error: data.error || 'Error abriendo monedero por LAN' };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Sin conexión con terminal de monedero' };
  }
}

export interface LanPendingOpsResult {
  ok: boolean;
  pendingOps: Array<Record<string, unknown>>;
  status?: number;
  error?: string;
}

export async function lanGetPendingOpsDetailed(
  ipCajaPrincipal: string
): Promise<LanPendingOpsResult> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        pendingOps: [],
        status: res.status,
        error: bodyText ? `HTTP ${res.status}: ${bodyText.slice(0, 180)}` : `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { pendingOps?: Array<Record<string, unknown>> };
    return {
      ok: true,
      pendingOps: Array.isArray(data.pendingOps) ? data.pendingOps : [],
      status: res.status,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      pendingOps: [],
      error: err instanceof Error ? err.message : 'Error leyendo cola pendiente LAN',
    };
  }
}

export async function lanGetPendingOps(
  ipCajaPrincipal: string
): Promise<Array<Record<string, unknown>>> {
  const result = await lanGetPendingOpsDetailed(ipCajaPrincipal);
  return result.pendingOps;
}

export async function lanAckPendingOps(
  ipCajaPrincipal: string,
  opIds: string[]
): Promise<boolean> {
  if (!opIds.length) return true;
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending/ack`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify({ opIds }),
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface LanQuarantinedOp {
  op_id: string;
  action: string;
  payload: Record<string, unknown>;
  reason: string;
  http_status?: number | null;
  quarantined_at?: string;
  quarantined_at_ms?: number;
  retries?: number;
  created_at_ms?: number;
}

export async function lanQuarantinePendingOp(
  ipCajaPrincipal: string,
  params: {
    op_id: string;
    reason: string;
    http_status?: number | null;
    quarantined_at?: string;
  }
): Promise<{ success: boolean; remaining?: number; quarantinedCount?: number }> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending/quarantine`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify({
        op_id: params.op_id,
        reason: params.reason,
        http_status: params.http_status ?? null,
        quarantined_at: params.quarantined_at ?? new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { success: false };
    return (await res.json()) as {
      success: boolean;
      remaining?: number;
      quarantinedCount?: number;
    };
  } catch {
    return { success: false };
  }
}

export async function lanGetQuarantinedOps(
  ipCajaPrincipal: string
): Promise<{ count: number; quarantinedOps: LanQuarantinedOp[] }> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending/quarantine`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { count: 0, quarantinedOps: [] };
    const data = (await res.json()) as {
      count?: number;
      quarantinedOps?: LanQuarantinedOp[];
    };
    const list = Array.isArray(data.quarantinedOps) ? data.quarantinedOps : [];
    return { count: typeof data.count === 'number' ? data.count : list.length, quarantinedOps: list };
  } catch {
    return { count: 0, quarantinedOps: [] };
  }
}

export async function lanRetryQuarantinedOps(
  ipCajaPrincipal: string,
  opId?: string
): Promise<{ success: boolean; requeuedCount?: number; pendingCount?: number; quarantinedCount?: number }> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending/retry-quarantine`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify(opId ? { op_id: opId } : {}),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { success: false };
    return (await res.json()) as {
      success: boolean;
      requeuedCount?: number;
      pendingCount?: number;
      quarantinedCount?: number;
    };
  } catch {
    return { success: false };
  }
}

export async function lanDiscardQuarantinedOp(
  ipCajaPrincipal: string,
  opId: string
): Promise<{ success: boolean; quarantinedCount?: number }> {
  const cleanId = opId.trim();
  if (!cleanId) return { success: false };
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/pending/discard-quarantine`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify({ op_id: cleanId }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { success: false };
    return (await res.json()) as {
      success: boolean;
      quarantinedCount?: number;
    };
  } catch {
    return { success: false };
  }
}

export async function lanGetIdMap(ipCajaPrincipal: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/id-map`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return {};
    const data = (await res.json()) as { idMap?: Record<string, string> };
    return data?.idMap && typeof data.idMap === 'object' ? data.idMap : {};
  } catch {
    return {};
  }
}

export async function lanMergeIdMap(
  ipCajaPrincipal: string,
  idMap: Record<string, string>
): Promise<void> {
  if (!idMap || Object.keys(idMap).length === 0) return;
  try {
    await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/id-map`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify({ idMap }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // ignore
  }
}

export interface LanPeripheralsPayload {
  op: 'ASSIGN_CAJA' | 'UPSERT_DEVICE' | 'DELETE_DEVICE' | 'SYNC_CATALOG' | 'ACK_PERIPHERAL_SYNC';
  caja?: Record<string, unknown>;
  dispositivo?: Record<string, unknown>;
  dispositivo_id?: string;
  cajasCatalogo?: unknown[];
  dispositivos?: unknown[];
  acked_ids?: string[];
  mutation_id?: string;
  updated_at_ms?: number;
  dirty_for_cloud?: boolean;
}

export interface LanPeripheralsResponse {
  success: boolean;
  cajasCatalogo: unknown[];
  dispositivos: unknown[];
  pendingPeripheralSync: Array<LanPeripheralsPayload & { mutation_id?: string }>;
  windowsPrinters: WindowsPrinterDetailInfo[];
  hostCajaId: string | null;
  hostIpLan: string | null;
  state_version: number;
  error?: string;
}

export async function lanGetPeripherals(
  ipCajaPrincipal: string
): Promise<LanPeripheralsResponse | null> {
  if (!ipCajaPrincipal || !ipCajaPrincipal.trim()) return null;
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/peripherals`, {
      headers: getLanHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LanPeripheralsResponse>;
    if (!data?.success) return null;
    return {
      success: true,
      cajasCatalogo: Array.isArray(data.cajasCatalogo) ? data.cajasCatalogo : [],
      dispositivos: Array.isArray(data.dispositivos) ? data.dispositivos : [],
      pendingPeripheralSync: Array.isArray(data.pendingPeripheralSync)
        ? data.pendingPeripheralSync
        : [],
      windowsPrinters: Array.isArray(data.windowsPrinters)
        ? (data.windowsPrinters as WindowsPrinterDetailInfo[])
        : [],
      hostCajaId: typeof data.hostCajaId === 'string' && data.hostCajaId.trim() ? data.hostCajaId : null,
      hostIpLan: typeof data.hostIpLan === 'string' && data.hostIpLan.trim() ? data.hostIpLan : null,
      state_version: Number(data.state_version || 0),
    };
  } catch {
    return null;
  }
}

export async function lanSavePeripherals(
  ipCajaPrincipal: string,
  payload: LanPeripheralsPayload
): Promise<LanPeripheralsResponse | null> {
  if (!ipCajaPrincipal || !ipCajaPrincipal.trim()) return null;
  try {
    const res = await fetch(`${normalizeLanBaseUrl(ipCajaPrincipal)}/lan/peripherals`, {
      method: 'POST',
      headers: getLanHeaders(),
      body: JSON.stringify({
        ...payload,
        updated_at_ms: payload.updated_at_ms ?? Date.now(),
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LanPeripheralsResponse>;
    if (!data?.success) return null;
    return {
      success: true,
      cajasCatalogo: Array.isArray(data.cajasCatalogo) ? data.cajasCatalogo : [],
      dispositivos: Array.isArray(data.dispositivos) ? data.dispositivos : [],
      pendingPeripheralSync: Array.isArray(data.pendingPeripheralSync)
        ? data.pendingPeripheralSync
        : [],
      windowsPrinters: Array.isArray(data.windowsPrinters)
        ? (data.windowsPrinters as WindowsPrinterDetailInfo[])
        : [],
      hostCajaId: typeof data.hostCajaId === 'string' && data.hostCajaId.trim() ? data.hostCajaId : null,
      hostIpLan: typeof data.hostIpLan === 'string' && data.hostIpLan.trim() ? data.hostIpLan : null,
      state_version: Number(data.state_version || 0),
    };
  } catch {
    return null;
  }
}

/**
 * Hook global para pistolas lectoras de código de barras (USB HID / emulación teclado).
 */
export function useBarcodeScanner(onScan: (code: string) => void, enabled = true) {
  const bufferRef = useRef('');
  const lastTimeRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      const now = Date.now();
      const diff = now - lastTimeRef.current;
      lastTimeRef.current = now;

      if (e.key === 'Enter') {
        if (bufferRef.current.length >= 3 && diff < 120) {
          const code = bufferRef.current.trim();
          bufferRef.current = '';
          if (!isInput) {
            e.preventDefault();
          }
          onScan(code);
          return;
        }
        bufferRef.current = '';
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (diff > 80) {
          bufferRef.current = e.key;
        } else {
          bufferRef.current += e.key;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onScan, enabled]);
}

export interface DesktopDiagnostics {
  localIp: string;
  lanServerRunning: boolean;
  lanPort: number;
  lanBindError: string | null;
  lanStorePath: string;
  pendingOpsCount: number;
  stateFileBytes: number;
  serialPorts: string[];
}

export async function getDesktopDiagnostics(): Promise<
  { ok: true; data: DesktopDiagnostics } | { ok: false; error: string }
> {
  return invokeTauri<DesktopDiagnostics>('get_desktop_diagnostics');
}

export async function testPrinterConnection(
  printerIp: string
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const cleanIp = (printerIp || '').trim();
  if (!cleanIp) {
    return { ok: false, error: 'No hay IP de impresora configurada.' };
  }
  const res = await invokeTauri<string>('test_printer_connection', { printerIp: cleanIp });
  if (res.ok) {
    return { ok: true, message: res.data };
  }
  return { ok: false, error: res.error };
}

export async function scanLanPrinters(): Promise<string[]> {
  const res = await invokeTauri<string[]>('scan_lan_printers');
  return res.ok && Array.isArray(res.data) ? res.data : [];
}

export interface WindowsPrinterDetailInfo {
  name: string;
  port_name: string;
  driver_name: string;
  share_name: string;
  is_default: boolean;
  is_network_port: boolean;
  status: number;
}

export async function listWindowsPrinters(): Promise<string[]> {
  const res = await invokeTauri<string[]>('list_windows_printers');
  return res.ok && Array.isArray(res.data) ? res.data : [];
}

export async function listWindowsPrintersDetailed(): Promise<WindowsPrinterDetailInfo[]> {
  const res = await invokeTauri<WindowsPrinterDetailInfo[]>('list_windows_printers_detailed');
  if (res.ok && Array.isArray(res.data)) {
    return res.data;
  }
  const names = await listWindowsPrinters();
  return names.map((name, idx) => ({
    name,
    port_name: 'USB',
    driver_name: '',
    share_name: '',
    is_default: idx === 0,
    is_network_port: false,
    status: 0,
  }));
}

export interface DetailedSalesStripOrderItem {
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  estado_comanda?: string;
  notas_comanda?: string | null;
}

export interface DetailedSalesStripPago {
  metodo_pago: string;
  monto_aplicado: number;
}

export interface DetailedSalesStripOrder {
  id: string;
  consecutivo: string;
  fecha?: string;
  caja_nombre?: string;
  cajero_nombre?: string;
  mesero_nombre?: string | null;
  canal_venta: string;
  mesa_numero?: number | null;
  cliente_nombre?: string | null;
  cliente_telefono?: string | null;
  cliente_direccion?: string | null;
  metodo_pago?: string;
  gran_total: number;
  descuento?: number;
  propina?: number;
  pago_efectivo?: number;
  pago_datafono?: number;
  pago_transferencia?: number;
  pago_credito?: number;
  sesion_caja_id?: string | null;
  pagado_at?: string | null;
  closed_at?: string | null;
  updated_at?: string | null;
  items?: DetailedSalesStripOrderItem[];
  pagos_detalle?: DetailedSalesStripPago[];
}

export interface DetailedSalesStripSession {
  id: string;
  numero_turno?: number;
  caja_nombre?: string;
  cajero_nombre?: string;
  hora_apertura?: string | null;
  hora_cierre?: string | null;
  estado?: string;
}

export interface DetailedSalesStripDevolucion {
  id?: string;
  orden_consecutivo?: string;
  nombre_producto?: string | null;
  cantidad_devuelta?: number;
  valor_devuelto: number;
  metodo_reembolso?: string;
  motivo?: string | null;
  caja_nombre?: string | null;
  cajero_nombre?: string;
  sesion_caja_id?: string | null;
  created_at?: string;
}

export interface DetailedSalesStripInput {
  fecha: string;
  scopeLabel: string;
  impresoPor: string;
  cajaActual: string;
  ordenes: DetailedSalesStripOrder[];
  devoluciones: DetailedSalesStripDevolucion[];
  sesiones?: DetailedSalesStripSession[];
}

function fmtStripMoney(val: number): string {
  return '$' + Math.round(Number(val || 0)).toLocaleString('es-CO');
}

function fmtStripTime(iso?: string | null): string {
  if (!iso) return '--:--';
  try {
    return new Date(iso).toLocaleTimeString('es-CO', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

export function formatDetailedSalesStripTicket(
  input: DetailedSalesStripInput,
  configOverride?: ElianaPosConfig
): string {
  const cfg = configOverride || loadElianaPosConfig();
  const cols = getPaperCols(cfg.anchoTicketMm ?? 58);
  const lines: string[] = [];
  const sep = sepLine(cols, '-');
  const dsep = sepLine(cols, '=');

  lines.push(...buildOfficialThermalHeader(cfg, cols));
  lines.push(sep);
  lines.push(...centerWrapped('INFORME DETALLADO DE VENTAS (F5)', cols));
  lines.push(dsep);
  lines.push(...wrapWords(`Fecha: ${input.fecha}`, cols));
  lines.push(...wrapWords(`Alcance: ${input.scopeLabel}`, cols));
  lines.push(...wrapWords(`Caja: ${input.cajaActual}`, cols));
  lines.push(...wrapWords(`Usuario: ${input.impresoPor}`, cols));
  lines.push(...wrapWords(`Impreso: ${fmtStripTime(new Date().toISOString())}`, cols));
  lines.push(dsep);

  const sessionMap = new Map<string, DetailedSalesStripSession>();
  for (const s of input.sesiones || []) {
    if (s?.id) sessionMap.set(s.id, s);
  }

  const groups = new Map<string, { title: string; ordenes: DetailedSalesStripOrder[] }>();
  for (const o of input.ordenes) {
    const sid = o.sesion_caja_id || '';
    const ses = sid ? sessionMap.get(sid) : undefined;
    const key = ses ? `SES_${ses.id}` : `CAJA_${o.caja_nombre || 'GENERAL'}`;
    if (!groups.has(key)) {
      const title = ses
        ? `TURNO #${ses.numero_turno || 1} | ${ses.caja_nombre || o.caja_nombre || 'CAJA'} (${ses.cajero_nombre || o.cajero_nombre || 'Cajero'}) ${fmtStripTime(ses.hora_apertura)}-${ses.hora_cierre ? fmtStripTime(ses.hora_cierre) : 'ACTIVO'}`
        : `SIN TURNO | ${o.caja_nombre || 'GENERAL'}`;
      groups.set(key, { title, ordenes: [] });
    }
    groups.get(key)!.ordenes.push(o);
  }

  let granEf = 0;
  let granDat = 0;
  let granTrf = 0;
  let granCred = 0;
  let granConsumo = 0;
  let granPropina = 0;
  let granDesc = 0;
  let granTotalDia = 0;

  const creditosList: DetailedSalesStripOrder[] = [];
  const consumosList: DetailedSalesStripOrder[] = [];

  for (const grp of Array.from(groups.values())) {
    lines.push('');
    lines.push(...wrapWords(grp.title, cols));
    lines.push(sep);

    const sorted = [...grp.ordenes].sort((a, b) =>
      String(a.pagado_at || a.closed_at || a.updated_at || '').localeCompare(
        String(b.pagado_at || b.closed_at || b.updated_at || '')
      )
    );

    let turnoTotal = 0;
    for (const o of sorted) {
      const isConsumo = o.metodo_pago === 'CONSUMO_INTERNO';
      const horaPago = fmtStripTime(o.pagado_at || o.closed_at || o.updated_at);
      const canalTxt =
        o.canal_venta === 'SALON_MESA'
          ? `Mesa ${o.mesa_numero ?? '?'}`
          : o.canal_venta === 'DOMICILIO'
            ? `Domicilio${o.cliente_direccion ? ` (${o.cliente_direccion})` : ''}`
            : 'Mostrador';

      lines.push(...wrapWords(`${o.consecutivo} [${horaPago}] ${canalTxt}`, cols));
      lines.push(
        ...wrapWords(
          `${o.caja_nombre || '-'} | Caj:${o.cajero_nombre || '-'} | Mes:${o.mesero_nombre || 'N/A'}`,
          cols
        )
      );
      if (o.cliente_nombre) {
        lines.push(...wrapWords(`Cli: ${o.cliente_nombre}${o.cliente_telefono ? ` (${o.cliente_telefono})` : ''}`, cols));
      }

      const items = (o.items || []).filter((it) => it.estado_comanda !== 'ANULADO');
      for (const it of items) {
        lines.push(
          ...itemRow58(
            Number(it.cantidad || 1),
            String(it.nombre_producto || ''),
            fmtStripMoney(Number(it.subtotal || 0)),
            cols
          )
        );
        if (it.notas_comanda) {
          lines.push(...wrapWords(`* ${it.notas_comanda}`, cols, '  '));
        }
      }

      if (Number(o.descuento || 0) > 0) {
        lines.push(...kvRow('Desc:', `-${fmtStripMoney(Number(o.descuento || 0))}`, cols));
        granDesc += Number(o.descuento || 0);
      }
      if (Number(o.propina || 0) > 0) {
        lines.push(...kvRow('Propina:', fmtStripMoney(Number(o.propina || 0)), cols));
        granPropina += Number(o.propina || 0);
      }

      if (isConsumo) {
        lines.push(...kvRow('CONSUMO INT:', fmtStripMoney(o.gran_total), cols));
        granConsumo += Number(o.gran_total || 0);
        consumosList.push(o);
      } else {
        const ef = Number(o.pago_efectivo || 0);
        const dat = Number(o.pago_datafono || 0);
        const trf = Number(o.pago_transferencia || 0);
        const cred = Number(o.pago_credito || 0);
        granEf += ef;
        granDat += dat;
        granTrf += trf;
        granCred += cred;
        granTotalDia += Number(o.gran_total || 0);
        turnoTotal += Number(o.gran_total || 0);
        if (cred > 0) creditosList.push(o);

        const medios: string[] = [];
        if (ef > 0) medios.push(`EF:${fmtStripMoney(ef)}`);
        if (dat > 0) medios.push(`DAT:${fmtStripMoney(dat)}`);
        if (trf > 0) medios.push(`TRF:${fmtStripMoney(trf)}`);
        if (cred > 0) medios.push(`CRED:${fmtStripMoney(cred)}`);
        lines.push(...wrapWords(`PAGO: ${medios.length > 0 ? medios.join(' | ') : o.metodo_pago || 'EFECTIVO'}`, cols));
        lines.push(...kvRow('TOTAL FAC:', fmtStripMoney(o.gran_total), cols));
      }
      lines.push(sep);
    }
    lines.push(...kvRow(`SUBT. TURNO (${sorted.length}):`, fmtStripMoney(turnoTotal), cols));
    lines.push(dsep);
  }

  if (input.devoluciones.length > 0) {
    lines.push('');
    lines.push(`DEVOLUCIONES (${input.devoluciones.length})`);
    lines.push(sep);
    for (const d of input.devoluciones) {
      lines.push(
        ...wrapWords(
          `${d.orden_consecutivo || '-'} | ${d.nombre_producto || 'Ticket'} | -${fmtStripMoney(d.valor_devuelto)}`,
          cols
        )
      );
      if (d.motivo) lines.push(...wrapWords(`Motivo: ${d.motivo}`, cols, '  '));
    }
  }

  if (consumosList.length > 0) {
    lines.push('');
    lines.push(`CONSUMOS INTERNOS (${consumosList.length})`);
    lines.push(sep);
    for (const c of consumosList) {
      lines.push(...kvRow(`${c.consecutivo} ${c.cliente_nombre || ''}`.trim(), fmtStripMoney(c.gran_total), cols));
    }
  }

  if (creditosList.length > 0) {
    lines.push('');
    lines.push(`VENTAS A CREDITO (${creditosList.length})`);
    lines.push(sep);
    for (const cr of creditosList) {
      lines.push(
        ...kvRow(`${cr.consecutivo} ${cr.cliente_nombre || ''}`.trim(), fmtStripMoney(cr.pago_credito || cr.gran_total), cols)
      );
    }
  }

  const totalDevoluciones = input.devoluciones.reduce((acc, d) => acc + Number(d.valor_devuelto || 0), 0);
  let stripBase8 = 0;
  let stripImp8 = 0;
  let stripExc0 = 0;
  for (const o of input.ordenes) {
    if (o.metodo_pago === 'CONSUMO_INTERNO') continue;
    const itemsOrd = (o.items || []).filter((it) => it.estado_comanda !== 'ANULADO');
    const brk = calcularDiscriminacionImpoconsumo({
      items: itemsOrd.map((it) => ({
        subtotal: Number(it.subtotal || 0),
        tarifaImpoconsumo: (it as { tarifa_impuesto?: number | null }).tarifa_impuesto ?? 8,
      })),
      descuento: Number(o.descuento || 0),
      costoDomicilio: Number((o as { costo_domicilio?: number }).costo_domicilio || 0),
      propina: Number(o.propina || 0),
    });
    stripBase8 += brk.baseGravable8;
    stripImp8 += brk.impoconsumo8;
    stripExc0 += brk.excluido0;
  }

  lines.push('');
  lines.push(dsep);
  lines.push('RESUMEN GENERAL DE VENTAS');
  lines.push(...kvRow('Facturas Venta:', String(input.ordenes.filter((o) => o.metodo_pago !== 'CONSUMO_INTERNO').length), cols));
  lines.push(...kvRow('Efectivo:', fmtStripMoney(granEf), cols));
  lines.push(...kvRow('Datafono:', fmtStripMoney(granDat), cols));
  lines.push(...kvRow('Transferencias:', fmtStripMoney(granTrf), cols));
  lines.push(...kvRow('Creditos:', fmtStripMoney(granCred), cols));
  lines.push(...kvRow('Propinas (0%):', fmtStripMoney(granPropina), cols));
  lines.push(...kvRow('Descuentos:', `-${fmtStripMoney(granDesc)}`, cols));
  lines.push(...kvRow('Consumos Int.:', fmtStripMoney(granConsumo), cols));
  lines.push(...kvRow('Devoluciones:', `-${fmtStripMoney(totalDevoluciones)}`, cols));
  lines.push(sep);
  lines.push('DISCRIMINACION IMPOCONSUMO (8%)');
  lines.push(...kvRow('Base Gravable 8%:', fmtStripMoney(stripBase8), cols));
  lines.push(...kvRow('Impoconsumo 8%:', fmtStripMoney(stripImp8), cols));
  if (stripExc0 > 0) {
    lines.push(...kvRow('Excluidos 0%:', fmtStripMoney(stripExc0), cols));
  }
  lines.push(sep);
  lines.push(...kvRow('TOTAL BRUTO:', fmtStripMoney(granTotalDia), cols));
  lines.push(...kvRow('TOTAL NETO:', fmtStripMoney(Math.max(0, granTotalDia - totalDevoluciones)), cols));
  lines.push(dsep);

  return enforceCols(lines, cols);
}

export async function printDetailedSalesStrip(
  input: DetailedSalesStripInput
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadElianaPosConfig();
  const rawText = formatDetailedSalesStripTicket(input);
  const res = await sendRawTicketOutput(
    'TIRA DETALLADA DE VENTAS',
    rawText,
    cfg,
    undefined,
    {
      categoria: 'Cierres_y_Tickets',
      consecutivo: `TIRA-VENTAS-${input.fecha}`,
    },
    { allowDuplicate: true }
  );
  return { ok: res.ok, error: res.error };
}

export function formatSummarySalesStripTicket(
  input: DetailedSalesStripInput,
  configOverride?: ElianaPosConfig
): string {
  const cfg = configOverride || loadElianaPosConfig();
  const cols = getPaperCols(cfg.anchoTicketMm ?? 58);
  const lines: string[] = [];
  const sep = sepLine(cols, '-');
  const dsep = sepLine(cols, '=');

  lines.push(...buildOfficialThermalHeader(cfg, cols));
  lines.push(sep);
  lines.push(...centerWrapped('REPORTE RESUMIDO DE VENTAS', cols));
  lines.push(...centerWrapped('COMPROBANTE POR COMPROBANTE', cols));
  lines.push(dsep);
  lines.push(...wrapWords(`Fecha: ${input.fecha}`, cols));
  lines.push(...wrapWords(`Alcance: ${input.scopeLabel}`, cols));
  lines.push(...wrapWords(`Caja: ${input.cajaActual}`, cols));
  lines.push(...wrapWords(`Usuario: ${input.impresoPor}`, cols));
  lines.push(...wrapWords(`Impreso: ${fmtStripTime(new Date().toISOString())}`, cols));
  lines.push(dsep);

  const sorted = [...input.ordenes].sort((a, b) =>
    String(a.pagado_at || a.closed_at || a.updated_at || '').localeCompare(
      String(b.pagado_at || b.closed_at || b.updated_at || '')
    )
  );

  let granEf = 0;
  let granDat = 0;
  let granTrf = 0;
  let granCred = 0;
  let granConsumo = 0;
  let granPropina = 0;
  let granDesc = 0;
  let granTotalDia = 0;
  let countComerciales = 0;
  let countConsumos = 0;

  for (const o of sorted) {
    const isConsumo = o.metodo_pago === 'CONSUMO_INTERNO';
    const hora = fmtStripTime(o.pagado_at || o.closed_at || o.updated_at);
    const pagoTag = isConsumo
      ? 'CONS.INT'
      : o.metodo_pago === 'TRANSFERENCIA'
        ? 'TRANSF'
        : o.metodo_pago === 'DATAFONO'
          ? 'DATAF'
          : o.metodo_pago === 'CREDITO'
            ? 'CRED'
            : o.metodo_pago === 'MIXTO'
              ? 'MIXTO'
              : 'EFECT';

    if (isConsumo) {
      countConsumos += 1;
      granConsumo += Number(o.gran_total || 0);
      lines.push(...kvRow(`${o.consecutivo} ${hora} ${pagoTag}`, `Ref ${fmtStripMoney(o.gran_total)}`, cols));
      if (o.cliente_nombre) {
        lines.push(...wrapWords(`  Benef: ${o.cliente_nombre}`, cols));
      }
    } else {
      countComerciales += 1;
      granEf += Number(o.pago_efectivo || 0);
      granDat += Number(o.pago_datafono || 0);
      granTrf += Number(o.pago_transferencia || 0);
      granCred += Number(o.pago_credito || 0);
      granPropina += Number(o.propina || 0);
      granDesc += Number(o.descuento || 0);
      granTotalDia += Number(o.gran_total || 0);
      lines.push(...kvRow(`${o.consecutivo} ${hora} ${pagoTag}`, fmtStripMoney(o.gran_total), cols));
    }
  }

  const totalDevoluciones = input.devoluciones.reduce((acc, d) => acc + Number(d.valor_devuelto || 0), 0);

  lines.push(dsep);
  lines.push('RESUMEN DE COMPROBANTES');
  lines.push(...kvRow('Comprobantes Venta:', String(countComerciales), cols));
  lines.push(...kvRow('Consumos Internos:', String(countConsumos), cols));
  lines.push(sep);
  lines.push(...kvRow('Efectivo:', fmtStripMoney(granEf), cols));
  lines.push(...kvRow('Datafono:', fmtStripMoney(granDat), cols));
  lines.push(...kvRow('Transferencias:', fmtStripMoney(granTrf), cols));
  lines.push(...kvRow('Creditos:', fmtStripMoney(granCred), cols));
  lines.push(...kvRow('Propinas (0%):', fmtStripMoney(granPropina), cols));
  lines.push(...kvRow('Descuentos:', `-${fmtStripMoney(granDesc)}`, cols));
  lines.push(...kvRow('Consumos Int. (Ref):', fmtStripMoney(granConsumo), cols));
  lines.push(...kvRow('Devoluciones:', `-${fmtStripMoney(totalDevoluciones)}`, cols));
  lines.push(sep);
  lines.push(...kvRow('TOTAL BRUTO:', fmtStripMoney(granTotalDia), cols));
  lines.push(...kvRow('TOTAL NETO:', fmtStripMoney(Math.max(0, granTotalDia - totalDevoluciones)), cols));
  lines.push(dsep);

  return enforceCols(lines, cols);
}

export async function printSummarySalesStrip(
  input: DetailedSalesStripInput
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadElianaPosConfig();
  const rawText = formatSummarySalesStripTicket(input, cfg);
  const res = await sendRawTicketOutput(
    'REPORTE RESUMIDO DE VENTAS',
    rawText,
    cfg,
    undefined,
    {
      categoria: 'Cierres_y_Tickets',
      consecutivo: `RESUMEN-VENTAS-${input.fecha}`,
    },
    { allowDuplicate: true }
  );
  return { ok: res.ok, error: res.error };
}

export async function printSalesReportRawText(params: {
  title: string;
  rawText: string;
  consecutivo: string;
  anchoMm: 58 | 80;
  configOverride?: ElianaPosConfig;
  printerIpOverride?: string;
  targetLanHost?: string | null;
  isLocalToCurrentTerminal?: boolean;
}): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string }> {
  const baseCfg = params.configOverride || loadElianaPosConfig();
  const cfg: ElianaPosConfig = {
    ...baseCfg,
    anchoTicketMm: params.anchoMm,
  };
  const res = await sendRawTicketOutput(
    params.title,
    params.rawText,
    cfg,
    params.printerIpOverride,
    {
      categoria: 'Cierres_y_Tickets',
      consecutivo: params.consecutivo,
      prefix: params.title,
    },
    {
      allowDuplicate: true,
      targetLanHost: params.targetLanHost,
      isLocalToCurrentTerminal: params.isLocalToCurrentTerminal,
    }
  );
  return { ok: res.ok, mode: res.mode, error: res.error };
}

export async function printCashCloseThermalTicket(params: {
  title: string;
  rawText: string;
  consecutivo: string;
  categoria?: PrintablePdfCategory;
  anchoMm?: 58 | 80;
  configOverride?: ElianaPosConfig;
  printerIpOverride?: string;
  targetLanHost?: string | null;
  isLocalToCurrentTerminal?: boolean;
}): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; error?: string }> {
  const baseCfg = params.configOverride || loadElianaPosConfig();
  const effectiveAncho: 58 | 80 =
    params.anchoMm === 80 || params.anchoMm === 58
      ? params.anchoMm
      : baseCfg.anchoTicketMm === 80
        ? 80
        : 58;
  const cfg: ElianaPosConfig = {
    ...baseCfg,
    anchoTicketMm: effectiveAncho,
  };
  const effectiveCategoria: PrintablePdfCategory =
    params.categoria || inferPdfCategoryFromTitle(params.title);
  const res = await sendRawTicketOutput(
    params.title,
    params.rawText,
    cfg,
    params.printerIpOverride,
    {
      categoria: effectiveCategoria,
      consecutivo: params.consecutivo,
      prefix: params.title,
    },
    {
      allowDuplicate: true,
      targetLanHost: params.targetLanHost,
      isLocalToCurrentTerminal: params.isLocalToCurrentTerminal,
    }
  );
  return { ok: res.ok, mode: res.mode, error: res.error };
}

export async function exportThermalReportPdf(params: {
  filename: string;
  rawText: string;
  anchoMm: 58 | 80;
  consecutivo?: string;
  categoria?: PrintablePdfCategory;
}): Promise<{ ok: boolean; savedToTauri?: boolean; path?: string; error?: string }> {
  try {
    const lines = params.rawText.replace(/\r/g, '').split('\n');
    const widthMm = params.anchoMm === 58 ? 58 : 80;
    const heightMm = Math.max(95, lines.length * 4.1 + 18);
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [widthMm, heightMm],
    });
    doc.setFont('courier', 'normal');
    doc.setFontSize(widthMm === 58 ? 7.5 : 8.5);

    let y = 7;
    for (const line of lines) {
      doc.text(line, 3.5, y);
      y += 4;
    }

    const cleanFile = params.filename.endsWith('.pdf')
      ? params.filename
      : `${params.filename}.pdf`;

    if (isTauriDesktop()) {
      const cfg = loadElianaPosConfig();
      const bytes = Array.from(new Uint8Array(doc.output('arraybuffer')));
      const cleanName = cleanFile.replace(/[^a-zA-Z0-9._-]/g, '_');
      const saveRes = await invokeTauri<string>('save_printable_pdf', {
        fechaCarpeta: getBogotaDateFolder(),
        categoriaCarpeta: params.categoria || 'Cierres_y_Tickets',
        nombreArchivo: cleanName,
        pdfBytes: bytes,
        customBaseDir: cfg.carpetaImpresionesPdf?.trim() || null,
      });
      if (saveRes.ok) {
        return { ok: true, savedToTauri: true, path: saveRes.data };
      }
      return { ok: false, error: saveRes.error };
    }

    doc.save(cleanFile);
    return { ok: true, savedToTauri: false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo generar el PDF térmico',
    };
  }
}

export interface LocalDbStatusInfo {
  dbPath: string;
  sizeBytes: number;
  totalOrdenesLocales: number;
  pendingOutboxCount: number;
  journalMode: string;
}

export interface LocalBackupExportInfo {
  backupDir: string;
  dbBackupPath: string;
  csvBackupPath: string;
  ordenesExportadas: number;
}

export async function setDesktopUiZoom(scale: number): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const clamped = Math.max(0.7, Math.min(1.4, Number(scale) || 1));
  const res = await invokeTauri('set_webview_zoom', { scale: clamped });
  return res.ok;
}

export async function setDesktopFullscreen(fullscreen: boolean): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const res = await invokeTauri('set_window_fullscreen', { fullscreen });
  return res.ok;
}

export async function toggleDesktopFullscreen(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const res = await invokeTauri<boolean>('toggle_window_fullscreen');
  return res.ok ? Boolean(res.data) : false;
}

export async function authorizeWindowsFirewallLan4545(): Promise<{ ok: boolean; message: string }> {
  if (!isTauriDesktop()) {
    return { ok: false, message: 'Disponible únicamente en la aplicación de escritorio Windows.' };
  }
  const res = await invokeTauri<string>('authorize_lan_firewall_port');
  return res.ok
    ? { ok: true, message: res.data || 'Puerto 4545 autorizado en Firewall.' }
    : { ok: false, message: res.error };
}

export async function getLocalDbStatus(): Promise<
  { ok: true; data: LocalDbStatusInfo } | { ok: false; error: string }
> {
  return invokeTauri<LocalDbStatusInfo>('get_local_db_status');
}

export async function exportLocalBackupNow(): Promise<
  { ok: true; data: LocalBackupExportInfo } | { ok: false; error: string }
> {
  return invokeTauri<LocalBackupExportInfo>('export_local_backup_now');
}

export interface ThermalPrintQueueStatus {
  pendingCount: number;
  activeLabel: string | null;
  lastError: string | null;
}

type PrintQueueJob = {
  id: string;
  label: string;
  run: () => Promise<{ ok: boolean; error?: string } | void>;
};

const printQueue: PrintQueueJob[] = [];
let printWorkerRunning = false;
let currentPrintStatus: ThermalPrintQueueStatus = {
  pendingCount: 0,
  activeLabel: null,
  lastError: null,
};
const printListeners = new Set<(status: ThermalPrintQueueStatus) => void>();

function emitPrintStatus() {
  const snapshot = { ...currentPrintStatus };
  printListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeThermalPrintQueue(
  cb: (status: ThermalPrintQueueStatus) => void
): () => void {
  printListeners.add(cb);
  cb({ ...currentPrintStatus });
  return () => {
    printListeners.delete(cb);
  };
}

async function drainThermalPrintQueue() {
  if (printWorkerRunning) return;
  printWorkerRunning = true;
  try {
    while (printQueue.length > 0) {
      const job = printQueue.shift()!;
      currentPrintStatus = {
        pendingCount: printQueue.length + 1,
        activeLabel: job.label,
        lastError: null,
      };
      emitPrintStatus();
      try {
        const res = await job.run();
        if (res && typeof res === 'object' && res.ok === false) {
          currentPrintStatus = {
            pendingCount: printQueue.length,
            activeLabel: null,
            lastError: res.error || `Error imprimiendo ${job.label}`,
          };
          emitPrintStatus();
        }
      } catch (err) {
        currentPrintStatus = {
          pendingCount: printQueue.length,
          activeLabel: null,
          lastError: err instanceof Error ? err.message : `Error imprimiendo ${job.label}`,
        };
        emitPrintStatus();
      }
    }
  } finally {
    printWorkerRunning = false;
    currentPrintStatus = {
      pendingCount: 0,
      activeLabel: null,
      lastError: currentPrintStatus.lastError,
    };
    emitPrintStatus();
  }
}

export function enqueueThermalPrintJob(
  label: string,
  run: () => Promise<{ ok: boolean; error?: string } | void>
): void {
  printQueue.push({
    id: `pq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    run,
  });
  currentPrintStatus = {
    ...currentPrintStatus,
    pendingCount: printQueue.length,
  };
  emitPrintStatus();
  void drainThermalPrintQueue();
}
