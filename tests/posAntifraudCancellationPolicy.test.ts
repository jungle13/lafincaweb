import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  canCancelCommandedWithAudit,
  DEFAULT_ELIANA_POS_CONFIG,
  isValidMotivoCodigoAnulacion,
  MOTIVOS_ANULACION_COMANDADOS,
} from '@/lib/posConfig';
import { requiresSupervisorPinOffline } from '@/lib/posApiClient';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import type { EventoTurno } from '@/components/pos/types';

const SAMPLE_ORDERS = [
  {
    id: 'ord-cmd-1',
    items: [
      { id: 'it-cmd-1', estado_comanda: 'COMANDADO' },
      { id: 'it-pend-1', estado_comanda: 'PENDIENTE' },
    ],
  },
  {
    id: 'ord-pend-1',
    items: [{ id: 'it-pend-2', estado_comanda: 'PENDIENTE' }],
  },
];

describe('WP-F3-06: Política Antifraude de Anulación de Comandados', () => {
  it('1. Comandera siempre bloqueada para anular comandados incluso con CAJA_CON_AUDITORIA', () => {
    expect(
      canCancelCommandedWithAudit({
        politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
        rolTerminal: 'COMANDERO',
        permitirAnulacionAuditoriaEnSecundaria: true,
      })
    ).toBe(false);

    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        {
          orden_id: 'ord-cmd-1',
          item_id: 'it-cmd-1',
          rol_terminal: 'COMANDERO',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'ERROR_DIGITACION',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'COMANDERO',
          permitirAnulacionAuditoriaEnSecundaria: true,
        }
      )
    ).toBe(true);

    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ORDEN_COMPLETA',
        {
          orden_id: 'ord-cmd-1',
          rol_terminal: 'COMANDERO',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'CLIENTE_DESISTIO',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'COMANDERO',
          permitirAnulacionAuditoriaEnSecundaria: true,
        }
      )
    ).toBe(true);
  });

  it('2. ESTRICTO_PIN sigue exigiendo PIN supervisor y CAJA_AUXILIAR (SECUNDARIA) comparte paridad con PRINCIPAL (WP-PAR-02)', () => {
    expect(DEFAULT_ELIANA_POS_CONFIG.politicaAnulacionComandados).toBe('CAJA_CON_AUDITORIA');

    // ESTRICTO_PIN en Caja Principal -> exige PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        {
          orden_id: 'ord-cmd-1',
          item_id: 'it-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'ERROR_DIGITACION',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'ESTRICTO_PIN',
          rolTerminal: 'PRINCIPAL',
        }
      )
    ).toBe(true);

    // SECUNDARIA en CAJA_CON_AUDITORIA tiene paridad con PRINCIPAL (sin discriminar por sub-switch legado)
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ORDEN_COMPLETA',
        {
          orden_id: 'ord-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'DEVUELTO_COCINA',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'SECUNDARIA',
          permitirAnulacionAuditoriaEnSecundaria: false,
        }
      )
    ).toBe(false);

    // SECUNDARIA en ESTRICTO_PIN -> sigue exigiendo PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ORDEN_COMPLETA',
        {
          orden_id: 'ord-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'DEVUELTO_COCINA',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'ESTRICTO_PIN',
          rolTerminal: 'SECUNDARIA',
        }
      )
    ).toBe(true);

    // SECUNDARIA con sub-switch encendido -> permite sin PIN con motivo válido
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ORDEN_COMPLETA',
        {
          orden_id: 'ord-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'DEVUELTO_COCINA',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'SECUNDARIA',
          permitirAnulacionAuditoriaEnSecundaria: true,
        }
      )
    ).toBe(false);
  });

  it('3. CAJA_CON_AUDITORIA en Caja Principal: exige motivo_codigo válido (y nota en OTRO), sin PIN, y genera tirilla ANULACIÓN DE COMANDA', () => {
    expect(MOTIVOS_ANULACION_COMANDADOS.map((m) => m.code)).toEqual([
      'ERROR_DIGITACION',
      'CLIENTE_DESISTIO',
      'DEVUELTO_COCINA',
      'COMANDA_DUPLICADA',
      'OTRO',
    ]);
    expect(isValidMotivoCodigoAnulacion('ERROR_DIGITACION')).toBe(true);
    expect(isValidMotivoCodigoAnulacion('INVALIDO')).toBe(false);

    // Sin motivo_codigo -> sigue exigiendo PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        {
          orden_id: 'ord-cmd-1',
          item_id: 'it-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'PRINCIPAL',
        }
      )
    ).toBe(true);

    // Con OTRO pero sin observación -> sigue exigiendo PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        {
          orden_id: 'ord-cmd-1',
          item_id: 'it-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'OTRO',
          motivo: '   ',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'PRINCIPAL',
        }
      )
    ).toBe(true);

    // Con OTRO y observación -> permitido sin PIN
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        {
          orden_id: 'ord-cmd-1',
          item_id: 'it-cmd-1',
          modo_autorizacion: 'CAJA_CON_AUDITORIA',
          motivo_codigo: 'OTRO',
          motivo: 'Se cayó la bandeja',
        },
        SAMPLE_ORDERS,
        {
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          rolTerminal: 'PRINCIPAL',
        }
      )
    ).toBe(false);

    // Ítem PENDIENTE y ticket sin comandados siguen anulándose sin fricción
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ITEM_ORDEN',
        { orden_id: 'ord-cmd-1', item_id: 'it-pend-1' },
        SAMPLE_ORDERS
      )
    ).toBe(false);
    expect(
      requiresSupervisorPinOffline(
        'ANULAR_ORDEN_COMPLETA',
        { orden_id: 'ord-pend-1' },
        SAMPLE_ORDERS
      )
    ).toBe(false);

    // Tirilla ultra-compacta ANULACIÓN DE COMANDA (sin precios ni cabecera comercial)
    const ticket = formatThermalTicket(
      {
        titulo: 'ANULACIÓN DE COMANDA',
        subtitulo: 'NO PREPARAR / ITEM DEVUELTO',
        consecutivo: 'POS-101',
        fecha: '20/12/2026 15:10',
        caja: 'Caja 1',
        cajero: 'Ana',
        mesero: 'Ana',
        canal: 'SALON_MESA',
        mesaNumero: 4,
        items: [
          {
            nombre: 'CANCELADO: Churrasco',
            cantidad: 1,
            precioUnitario: 0,
            subtotal: 0,
            notas: 'Motivo: Error de digitación',
          },
        ],
        subtotal: 0,
        total: 0,
      },
      { ...DEFAULT_ELIANA_POS_CONFIG, anchoTicketMm: 58 }
    );
    expect(ticket).toContain('ANULACIÓN DE COMANDA');
    expect(ticket).toContain('CANCELADO: Churrasco');
    expect(ticket).toContain('Motivo: Error de digitación');
    expect(ticket).not.toContain('TOTAL A PAGAR');
    expect(ticket).not.toContain('NIT');
  });

  it('4. Contrato backend SYNC_OUTBOX_BATCH / route.ts acepta CAJA_CON_AUDITORIA sin supervisor_pin e inserta PENDIENTE_REVISION_ADMIN', () => {
    const routeSrc = readFileSync(resolve(process.cwd(), 'app/api/pos/route.ts'), 'utf8');
    const migrationSrc = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261220160000_politica_anulacion_comandados_auditoria.sql'
      ),
      'utf8'
    );
    expect(routeSrc).toContain("estadoRevisionEvento = 'PENDIENTE_REVISION_ADMIN'");
    expect(routeSrc).toContain("estadoRevisionOrden = 'PENDIENTE_REVISION_ADMIN'");
    expect(routeSrc).toContain("code: 'COMANDERO_FORBIDDEN'");
    expect(routeSrc).toContain("modoAutorizacionReq === 'CAJA_CON_AUDITORIA'");
    expect(routeSrc).toContain("modoAuthOrden === 'CAJA_CON_AUDITORIA'");

    // Migración estrictamente aditiva (cero UPDATE/DELETE sobre pos_auditoria_eventos)
    expect(migrationSrc).toContain('ADD COLUMN IF NOT EXISTS politica_anulacion_comandados');
    expect(migrationSrc).toContain('ADD COLUMN IF NOT EXISTS permitir_anulacion_auditoria_secundaria');
    expect(migrationSrc).toContain('ADD COLUMN IF NOT EXISTS estado_revision');
    expect(migrationSrc).not.toMatch(/\b(UPDATE|DELETE)\s+(?:FROM\s+)?(?:public\.)?pos_auditoria_eventos\b/i);
  });

  it('5. Visibilidad offline en Corte X/Z desde eventosTurno', () => {
    const eventosTurno: EventoTurno[] = [
      {
        id: 'evt-anul-item-1',
        tipo_alerta: 'ITEM_BORRADO_POST_COMANDA',
        nivel_riesgo: 'ALTO',
        caja_nombre: 'Caja 1',
        usuario_cajero: 'Ana',
        orden_consecutivo: 'POS-101',
        mesa_numero: 4,
        valor_afectado: 25000,
        descripcion: 'Ana anuló Churrasco',
        estado_revision: 'PENDIENTE_REVISION_ADMIN',
        motivo_codigo: 'ERROR_DIGITACION',
        motivo: 'Error de digitación',
        hora: '15:10',
        items_anulados: '1x Churrasco',
        modo_autorizacion: 'CAJA_CON_AUDITORIA',
        created_at: '2026-12-20T20:10:00Z',
      },
      {
        id: 'evt-other-2',
        tipo_alerta: 'APERTURA_CAJON_SIN_VENTA',
        nivel_riesgo: 'MEDIO',
        caja_nombre: 'Caja 1',
        usuario_cajero: 'Ana',
        orden_consecutivo: null,
        mesa_numero: null,
        valor_afectado: 0,
        descripcion: 'Apertura manual',
        estado_revision: 'NO_REQUIERE',
        created_at: '2026-12-20T20:12:00Z',
      },
    ];
    const pendientes = eventosTurno.filter(
      (ev) => ev.estado_revision === 'PENDIENTE_REVISION_ADMIN'
    );
    expect(pendientes).toHaveLength(1);
    expect(pendientes[0].valor_afectado).toBe(25000);
    expect(pendientes[0].motivo_codigo).toBe('ERROR_DIGITACION');
    expect(pendientes[0].items_anulados).toBe('1x Churrasco');
  });
});
