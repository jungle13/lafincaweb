import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POS_CLOUD_CIRCUIT_COOLDOWN_MS,
  PosCloudUnavailableError,
  getPosCloudCircuitState,
  isRetriableCloudOutageError,
  posFetch,
  recordPosCloudFailure,
  recordPosCloudSuccess,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import {
  mergePosSnapshotPreservingCatalogs,
  shouldSkipStaleCashPayload,
} from '@/lib/posOptimisticEngine';

const repoRoot = resolve(process.cwd());

describe('WP-RES-03 — Circuit breaker, fast-fail 5xx, snapshot y anti-race online', () => {
  beforeEach(() => {
    resetPosCloudCircuit();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('navigator', { onLine: true });
    const storageMock = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    vi.stubGlobal('localStorage', storageMock);
  });

  it('1. Clasifica correctamente caídas retriables (502/503/504/52x, 500 upstream, SyntaxError) vs errores de negocio (4xx / 500 tipado)', () => {
    // Retriables (conmutables a LanStore :4545)
    expect(isRetriableCloudOutageError(null, 502, '<html>502 Bad Gateway</html>')).toBe(true);
    expect(isRetriableCloudOutageError(null, 503, '<html>Service Unavailable</html>')).toBe(true);
    expect(isRetriableCloudOutageError(null, 504, '<html>Gateway Timeout</html>')).toBe(true);
    expect(isRetriableCloudOutageError(null, 522, 'Connection timed out')).toBe(true);
    expect(isRetriableCloudOutageError(null, 524, '')).toBe(true);
    expect(isRetriableCloudOutageError(new SyntaxError('Unexpected token <'), 502, '<html>')).toBe(
      true
    );
    expect(
      isRetriableCloudOutageError(null, 500, { error: 'TypeError: fetch failed upstream' })
    ).toBe(true);
    expect(isRetriableCloudOutageError(null, 500, 'ECONNRESET')).toBe(true);
    expect(isRetriableCloudOutageError(null, 500, '<!DOCTYPE html><html>err</html>')).toBe(true);
    expect(isRetriableCloudOutageError(null, 500, '')).toBe(true);
    expect(isRetriableCloudOutageError(new SyntaxError('Unexpected end of JSON input'))).toBe(true);
    expect(isRetriableCloudOutageError(new PosCloudUnavailableError())).toBe(true);

    // NO retriables (NUNCA conmutar a LAN)
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(isRetriableCloudOutageError(null, status, { error: 'Error de negocio' })).toBe(false);
    }
    expect(
      isRetriableCloudOutageError(null, 500, {
        code: 'INVALID_BUSINESS_STATE',
        error: 'Regla contable violada',
      })
    ).toBe(false);
    expect(isRetriableCloudOutageError(new Error('PIN de supervisor inválido'), 403)).toBe(false);
  });

  it('2. Máquina de estados del circuit breaker: apertura 1x mutación / 2x polling, fast-fail 0ms, HALF_OPEN tras 15s y cierre', async () => {
    const t0 = Date.now();
    expect(getPosCloudCircuitState(t0).status).toBe('CLOSED');

    // Polling: 1er fallo no abre todavía
    recordPosCloudFailure('timeout_poll_1', { kind: 'polling', nowMs: t0 });
    expect(getPosCloudCircuitState(t0).status).toBe('CLOSED');
    expect(getPosCloudCircuitState(t0).isOpen).toBe(false);

    // Polling: 2do fallo consecutivo abre OPEN por 15s
    recordPosCloudFailure('timeout_poll_2', { kind: 'polling', nowMs: t0 + 100 });
    expect(getPosCloudCircuitState(t0 + 100).status).toBe('OPEN');
    expect(getPosCloudCircuitState(t0 + 100).isOpen).toBe(true);

    // Reset y prueba de apertura en 1 solo fallo de mutación
    resetPosCloudCircuit();
    recordPosCloudFailure('http_502', { kind: 'mutation', nowMs: t0 });
    expect(getPosCloudCircuitState(t0).status).toBe('OPEN');

    // Fast-fail en 0ms con circuito OPEN cuando !bypassCircuit
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(posFetch('/api/pos?scope=live')).rejects.toBeInstanceOf(PosCloudUnavailableError);
    expect(fetchSpy).not.toHaveBeenCalled();

    // bypassCircuit: true sí atraviesa (sonda /api/health)
    const healthRes = await posFetch('/api/health', { bypassCircuit: true });
    expect(healthRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Transición a HALF_OPEN al vencer cooldown de 15s
    const afterCooldown = t0 + POS_CLOUD_CIRCUIT_COOLDOWN_MS + 1;
    expect(getPosCloudCircuitState(afterCooldown).status).toBe('HALF_OPEN');
    expect(getPosCloudCircuitState(afterCooldown).isOpen).toBe(false);

    // Cierre a CLOSED con recordPosCloudSuccess()
    recordPosCloudSuccess();
    const closed = getPosCloudCircuitState(afterCooldown + 50);
    expect(closed.status).toBe('CLOSED');
    expect(closed.failureCount).toBe(0);
    expect(closed.openedAtMs).toBeNull();
  });

  it('3. mergePosSnapshotPreservingCatalogs preserva catálogos maestros cuando llega scope=live', () => {
    const fullSnap: Record<string, unknown> = {
      productos: [{ id: 'p1', nombre: 'Carne Asada' }],
      clientes: [{ id: 'c1', nombre: 'Cliente Uno' }],
      operarios: [{ id: 'o1', nombre_cajero: 'Cajero Uno' }],
      categorias: [{ id: 'cat1', nombre: 'Carnes' }],
      zonas: [{ id: 'z1', nombre: 'Salón' }],
      creditosClientes: [{ cliente_nombre: 'Cliente Uno', saldo_total: 10000 }],
      insumos: [{ id: 'i1', nombre: 'Carne Res' }],
      subcategoriasPos: [{ id: 's1', nombre: 'Proteínas' }],
      categoriasContables: [{ id: 'cc1', nombre: 'Costo Directo' }],
      conceptosGastoRecientes: ['Hielo'],
      categoriasGastoRecientes: ['Servicios'],
      empresaConfig: { nombreComercial: 'La Finca' },
      salidasDiaCaja: 15000,
    };

    const livePayload: Record<string, unknown> = {
      salidasDiaCaja: 45000,
      ordenes: [{ id: 'ord-1' }],
      // scope=live omite catálogos
    };

    const merged = mergePosSnapshotPreservingCatalogs(fullSnap, livePayload);
    expect(merged.salidasDiaCaja).toBe(45000);
    expect(merged.ordenes).toEqual([{ id: 'ord-1' }]);
    expect(merged.productos).toEqual(fullSnap.productos);
    expect(merged.clientes).toEqual(fullSnap.clientes);
    expect(merged.operarios).toEqual(fullSnap.operarios);
    expect(merged.categorias).toEqual(fullSnap.categorias);
    expect(merged.zonas).toEqual(fullSnap.zonas);
    expect(merged.creditosClientes).toEqual(fullSnap.creditosClientes);
    expect(merged.insumos).toEqual(fullSnap.insumos);
    expect(merged.subcategoriasPos).toEqual(fullSnap.subcategoriasPos);
    expect(merged.categoriasContables).toEqual(fullSnap.categoriasContables);
    expect(merged.conceptosGastoRecientes).toEqual(fullSnap.conceptosGastoRecientes);
    expect(merged.categoriasGastoRecientes).toEqual(fullSnap.categoriasGastoRecientes);
    expect(merged.empresaConfig).toEqual(fullSnap.empresaConfig);
  });

  it('4. shouldSkipStaleCashPayload evita que un live antiguo pise un full o una mutación F8/apertura de turno', () => {
    // Un GET live iniciado antes de una salida F8 no debe pisar campos de caja
    const staleCash = shouldSkipStaleCashPayload({
      scope: 'live',
      fetchSeq: 5,
      latestAppliedSeq: 4,
      fetchStartedAtMs: 1000,
      lastMutationAtMs: 1500,
    });
    expect(staleCash.skipAll).toBe(false);
    expect(staleCash.skipCashFields).toBe(true);
    expect(staleCash.scheduleFollowUpRefresh).toBe(true);

    // Un GET live tardío con fetchSeq menor que un full ya aplicado se descarta completo
    const lateLive = shouldSkipStaleCashPayload({
      scope: 'live',
      fetchSeq: 3,
      latestAppliedSeq: 6,
      fetchStartedAtMs: 2000,
      lastMutationAtMs: 1000,
    });
    expect(lateLive.skipAll).toBe(true);
    expect(lateLive.skipCashFields).toBe(true);
    expect(lateLive.scheduleFollowUpRefresh).toBe(false);

    // Un GET fresco posterior a la mutación sí aplica todo
    const fresh = shouldSkipStaleCashPayload({
      scope: 'live',
      fetchSeq: 7,
      latestAppliedSeq: 6,
      fetchStartedAtMs: 3000,
      lastMutationAtMs: 1500,
    });
    expect(fresh.skipAll).toBe(false);
    expect(fresh.skipCashFields).toBe(false);
    expect(fresh.scheduleFollowUpRefresh).toBe(false);
  });

  it('5. Contratos estáticos en PosAppShell.tsx: mutexActions ampliado, fast-path offline en onOpenShift y espejo caliente LAN', () => {
    const appShell = readFileSync(resolve(repoRoot, 'components/pos/PosAppShell.tsx'), 'utf8');

    for (const act of [
      'FACTURAR_ORDEN',
      'ENVIAR_COMANDA',
      'DEVOLVER_ITEM_FACTURADO',
      'DEVOLVER_TICKET_COMPLETO',
      'ABRIR_TURNO_CAJA',
      'MOVIMIENTO_EFECTIVO_CAJA',
      'REGISTRAR_ABONO_CREDITO',
      'REGISTRAR_PAGO_PARCIAL',
      'ELIMINAR_PAGO_PARCIAL',
      'CIERRE_PARCIAL_TURNO',
      'CIERRE_TOTAL_CAJA',
      'CREAR_CLIENTE_POS',
      'CREAR_INSUMO_RAPIDO_POS',
    ]) {
      expect(appShell).toContain(`'${act}'`);
    }

    expect(appShell).toContain('getPosCloudCircuitState().isOpen');
    expect(appShell).toContain('mergePosSnapshotPreservingCatalogs');
    expect(appShell).toContain('shouldSkipStaleCashPayload');
    expect(appShell).toContain('pushHotCatalogMirrorToLan');
    expect(appShell).toContain('parseJsonSafe');
    expect(appShell).toContain('resolvePosCloudPollIntervalMs');
    expect(appShell).toContain('refreshTerminalCajas(payload.device_id, payload.ip_local, { timeoutMs: 3000 })');
  });
});
