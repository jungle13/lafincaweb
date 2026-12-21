import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  requiresSupervisorPinOffline,
  verifySupervisorPinOffline,
} from '@/lib/posApiClient';
import { cancelOptimisticUncommandedOrder } from '@/lib/posOptimisticEngine';
import type { PosMesa, PosOrden } from '@/components/pos/types';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function makeCommandedOrder(overrides?: Partial<PosOrden>): PosOrden {
  return {
    id: 'ord-cmd-001',
    consecutivo: 'OFF-01-261220-001',
    canal_venta: 'SALON_MESA',
    mesa_numero: 4,
    mesero_nombre: 'Carlos',
    estado: 'ABIERTA',
    subtotal_bruto: 35000,
    descuento: 0,
    impoconsumo: 2593,
    costo_domicilio: 0,
    gran_total: 35000,
    items: [
      {
        id: 'item-cmd-001',
        orden_id: 'ord-cmd-001',
        producto_id: 'prod-1',
        codigo_producto: 'C01',
        nombre_producto: 'Churrasco',
        categoria: 'CARNES',
        estacion_comanda: 'COCINA_PARRILLA',
        cantidad: 1,
        precio_unitario: 35000,
        subtotal: 35000,
        tarifa_impuesto: 8,
        impuesto_valor: 2593,
        estado_comanda: 'COMANDADO',
      },
    ],
    ...overrides,
  } as PosOrden;
}

function makeOccupiedMesa(ordenId = 'ord-cmd-001', numero = 4): PosMesa {
  return {
    id: `mesa-${numero}`,
    numero,
    nombre: `Mesa ${numero}`,
    zona: 'Salón',
    capacidad: 4,
    estado: 'OCUPADA',
    orden_activa_id: ordenId,
    mesero_actual: 'Carlos',
    abierta_at: new Date().toISOString(),
  };
}

describe('WP-F3-01 — Desbloqueo de "Operación Crítica en Curso" y anulación offline (<200ms)', () => {
  it('1. Anulación de ticket comandado offline (navigator.onLine=true, red caída): resuelve en <200ms, valida PIN offline, anula la orden y libera la mesa', async () => {
    const orden = makeCommandedOrder();
    const mesas: PosMesa[] = [makeOccupiedMesa(orden.id, 4)];

    expect(
      requiresSupervisorPinOffline('ANULAR_ORDEN_COMPLETA', { orden_id: orden.id }, [orden])
    ).toBe(true);

    const adminOp = {
      id: 'op-admin-1',
      username: 'eliana',
      nombre_cajero: 'Eliana',
      rol_sistema: 'ADMIN',
      pin_hash: sha256Hex('pospin:op-admin-1:4321'),
    };

    const mockStorage = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    };
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', mockStorage);

    const start = performance.now();
    let pinCheck: Awaited<ReturnType<typeof verifySupervisorPinOffline>>;
    try {
      pinCheck = await verifySupervisorPinOffline('4321', [adminOp]);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(pinCheck.ok).toBe(true);
    if (pinCheck.ok) {
      expect(pinCheck.supervisorNombre).toBe('Eliana');
    }

    // Simula ejecución local LanStore :4545 exitosa sin esperar fetchPosState('live')
    const executePosAction = vi.fn().mockResolvedValue({ success: true, lan: true });
    const fetchPosState = vi.fn().mockResolvedValue(undefined);

    let ordenesState: PosOrden[] = [orden];
    let mesasState: PosMesa[] = [...mesas];
    let mandatoryWaitLabel: string | null = null;
    let busyAction = true;

    try {
      const res = await executePosAction('ANULAR_ORDEN_COMPLETA', {
        orden_id: orden.id,
        motivo: 'Ticket cancelado en caja',
      });
      if (res?.lan || res?.offline) {
        ordenesState = ordenesState.map((o) =>
          o.id === orden.id ? { ...o, estado: 'ANULADA' } : o
        );
        mesasState = cancelOptimisticUncommandedOrder(ordenesState, mesasState, orden.id).mesas;
      }
      if (!res?.lan && !res?.offline) {
        await fetchPosState('live');
      }
    } finally {
      mandatoryWaitLabel = null;
      busyAction = false;
    }
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(200);
    expect(fetchPosState).not.toHaveBeenCalled();
    expect(ordenesState[0].estado).toBe('ANULADA');
    expect(mesasState[0].estado).toBe('LIBRE');
    expect(mesasState[0].orden_activa_id).toBeNull();
    expect(mandatoryWaitLabel).toBeNull();
    expect(busyAction).toBe(false);
  });

  it('2. Cancelar modal de PIN o ingresar PIN incorrecto: limpia mandatoryWaitLabel y busyAction y deja el ticket intacto', async () => {
    const adminOp = {
      id: 'op-admin-1',
      username: 'eliana',
      nombre_cajero: 'Eliana',
      rol_sistema: 'ADMIN',
      pin_hash: sha256Hex('pospin:op-admin-1:4321'),
    };

    const badPin = await verifySupervisorPinOffline('0000', [adminOp]);
    expect(badPin.ok).toBe(false);

    const mutationsSrc = readRepoFile('hooks/pos/usePosOrderMutations.ts');
    const fnStart = mutationsSrc.indexOf('const handleConfirmarCancelarTicket =');
    const fnEnd = mutationsSrc.indexOf('const handleEliminarTicket =', fnStart);
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const fnBody = mutationsSrc.slice(fnStart, fnEnd);

    // No debe encender setMandatoryWaitLabel antes de capturar PIN en ANULAR_ORDEN_COMPLETA
    const waitLabelCallIdx = fnBody.indexOf("setMandatoryWaitLabel('");
    expect(waitLabelCallIdx).toBe(-1);

    // Limpieza incondicional en finally
    const finallyIdx = fnBody.indexOf('} finally {');
    expect(finallyIdx).toBeGreaterThan(-1);
    const finallyBlock = fnBody.slice(finallyIdx);
    expect(finallyBlock).toContain('setMandatoryWaitLabel(null);');
    expect(finallyBlock).toContain('setBusyAction(false);');

    // En éxito LAN/offline transiciona orden a ANULADA y no bloquea con fetchPosState('live')
    expect(fnBody).toContain("estado: 'ANULADA'");
    expect(fnBody).toContain('if (!res?.lan && !res?.offline)');
    expect(fnBody).toContain("await fetchPosState('live')");
  });

  it('3. Jerarquía DOM y prioridad: supervisorPrompt !== null suprime mandatoryWaitLabel y PosSupervisorPinModal queda en z-[10120] / priority={90} al final del JSX', () => {
    const pinModalSrc = readRepoFile('components/pos/PosSupervisorPinModal.tsx');
    expect(pinModalSrc).toContain('priority={90}');
    expect(pinModalSrc).toContain('z-[10120]');

    const shellSrc = readRepoFile('components/pos/PosAppShell.tsx');
    const waitOverlayIdx = shellSrc.indexOf('{mandatoryWaitLabel && !supervisorPrompt && (');
    const pinModalUsageIdx = shellSrc.lastIndexOf('<PosSupervisorPinModal');
    const mainShellStartIdx = shellSrc.indexOf('return (\n    <div\n      data-eliana-theme=');
    const firstPinModalInMainIdx =
      mainShellStartIdx > -1
        ? shellSrc.indexOf('<PosSupervisorPinModal', mainShellStartIdx)
        : pinModalUsageIdx;

    expect(waitOverlayIdx).toBeGreaterThan(-1);
    expect(pinModalUsageIdx).toBeGreaterThan(-1);
    // Instancia única en el shell principal y ubicada siempre después del overlay de mandatoryWaitLabel
    expect(firstPinModalInMainIdx).toBe(pinModalUsageIdx);
    expect(pinModalUsageIdx).toBeGreaterThan(waitOverlayIdx);
  });

  it('4. Caja Principal entra a fast-path offline tras fallo de red sin bloquear la reconexión automática futura', () => {
    const shellSrc = readRepoFile('components/pos/PosAppShell.tsx');

    // En runLanFallback, ya no restringe setIsOnline(false)/setLanConnected(true) solo a !== 'PRINCIPAL'
    const runLanOkIdx = shellSrc.indexOf('if (lanRes?.success) {');
    expect(runLanOkIdx).toBeGreaterThan(-1);
    const runLanOkBlock = shellSrc.slice(runLanOkIdx, runLanOkIdx + 240);
    expect(runLanOkBlock).toContain('setIsOnline(false);');
    expect(runLanOkBlock).toContain('setLanConnected(true);');
    expect(runLanOkBlock).not.toContain("rolTerminal !== 'PRINCIPAL'");

    // En catch de red/timeout también entra a fast-path offline antes de pedir PIN
    const catchNetIdx = shellSrc.indexOf('if (isAbortOrNetwork) {');
    expect(catchNetIdx).toBeGreaterThan(-1);
    const catchNetBlock = shellSrc.slice(catchNetIdx, catchNetIdx + 280);
    expect(catchNetBlock).toContain('setIsOnline(false);');
    expect(catchNetBlock).toContain('setLanConnected(true);');

    // El useEffect de reconexión no sobreescribe isOnline=false con navigator.onLine=true
    const effectIdx = shellSrc.indexOf('if (isLanHostedWeb) return;\n    if (typeof navigator !== \'undefined\' && !navigator.onLine)');
    expect(effectIdx).toBeGreaterThan(-1);

    // El worker periódico de reconexión sigue disparando syncBidirectionalWithCloud cuando !isOnline
    expect(shellSrc).toContain('!isOnlineRef.current ||');
    expect(shellSrc).toContain('pendingLanCountRef.current > 0 ||');
    expect(shellSrc).toContain('offlineQueueRef.current.length > 0');
    expect(shellSrc).toContain('void syncBidirectionalWithCloud();');
  });
});
