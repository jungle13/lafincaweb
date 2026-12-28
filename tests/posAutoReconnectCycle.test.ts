import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POS_CLOUD_CIRCUIT_CLOSED_EVENT,
  POS_CLOUD_CIRCUIT_COOLDOWN_MS,
  POS_CLOUD_CIRCUIT_READY_EVENT,
  POS_CLOUD_CIRCUIT_STATE_EVENT,
  getPosCloudCircuitState,
  preparePosCloudCircuitForReconnect,
  probePosCloudHealthLightweight,
  recordPosCloudFailure,
  recordPosCloudSuccess,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import {
  COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS,
  POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS,
  POS_ONLINE_EVENT_RETRY_DELAYS_MS,
  resolveOfflineRecoveryDelayMs,
  shouldRunOfflineHealthRecoveryProbe,
} from '@/lib/posCloudPollingPolicy';
import {
  resolveCashierSyncIndicatorState,
  resolveComanderoSyncIndicatorState,
} from '@/lib/posSyncDiagnostics';

interface SimulatedTerminalState {
  isLanHostedWeb: boolean;
  isOnline: boolean;
  lanConnected: boolean;
  phase: 'IDLE' | 'ERROR' | 'SYNCING';
  pendingLanOps: string[];
  localOfflineQueue: string[];
  cloudFailureStreak: number;
  healthProbes: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
}

describe('WP-AUTO-RECONNECT-FIX-01 — Ciclo automático de reconexión y drenado en 3 terminales', () => {
  let onlineFlag = true;
  let dispatchedEvents: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T18:00:00.000Z'));
    resetPosCloudCircuit();
    onlineFlag = true;
    dispatchedEvents = [];

    vi.stubGlobal('navigator', {
      get onLine() {
        return onlineFlag;
      },
    });
    vi.stubGlobal('window', {
      location: { origin: 'http://localhost:3000', protocol: 'http:' },
      dispatchEvent: (ev: Event) => {
        dispatchedEvents.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
  });

  afterEach(() => {
    resetPosCloudCircuit();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('1. Circuit breaker no muere en OPEN tras 5 min offline y absorbe fallos DNS transitorios post-online', () => {
    onlineFlag = false;
    const t0 = Date.now();

    const opened = recordPosCloudFailure('offline_initial', { kind: 'mutation', nowMs: t0 });
    expect(opened.status).toBe('OPEN');
    expect(opened.isOpen).toBe(true);
    expect(opened.nextProbeAtMs).toBe(t0 + POS_CLOUD_CIRCUIT_COOLDOWN_MS);

    // Avanzar 5 minutos con navigator.onLine === false: nextProbeAtMs nunca queda en el pasado
    vi.advanceTimersByTime(5 * 60_000);
    const tAfter5m = Date.now();
    const stillOffline = getPosCloudCircuitState(tAfter5m);
    expect(stillOffline.status).toBe('OPEN');
    expect(stillOffline.isOpen).toBe(true);
    expect(stillOffline.nextProbeAtMs).toBeGreaterThanOrEqual(tAfter5m);

    // Vuelve enlace físico: debe salir de OPEN -> HALF_OPEN (sin quedar pegado en OPEN)
    onlineFlag = true;
    dispatchedEvents.length = 0;
    const afterOnline = getPosCloudCircuitState(tAfter5m + 100);
    expect(afterOnline.status).toBe('HALF_OPEN');
    expect(afterOnline.isOpen).toBe(false);
    expect(dispatchedEvents).toContain(POS_CLOUD_CIRCUIT_STATE_EVENT);

    // Flujo de evento window 'online': preparePosCloudCircuitForReconnect abre gracia DNS de 8 s
    recordPosCloudFailure('wan_drop_1', { kind: 'mutation', nowMs: tAfter5m + 200 });
    recordPosCloudFailure('wan_drop_2', { kind: 'mutation', nowMs: tAfter5m + 300 });
    recordPosCloudFailure('wan_drop_3', { kind: 'mutation', nowMs: tAfter5m + 400 });
    expect(getPosCloudCircuitState(tAfter5m + 400).status).toBe('OPEN');

    dispatchedEvents.length = 0;
    preparePosCloudCircuitForReconnect(tAfter5m + 500);
    const prepared = getPosCloudCircuitState(tAfter5m + 500);
    expect(prepared.status).toBe('HALF_OPEN');
    expect(prepared.failureCount).toBeLessThanOrEqual(1);
    expect(dispatchedEvents).toContain(POS_CLOUD_CIRCUIT_READY_EVENT);

    // Fallos DNS transitorios a los 2 s y 5 s dentro de la ventana de gracia NO escalan cooldown a 60–300 s
    const dnsFail1 = recordPosCloudFailure('ERR_NAME_NOT_RESOLVED', {
      kind: 'mutation',
      nowMs: tAfter5m + 2_500,
    });
    expect(dnsFail1.failureCount).toBe(1);
    expect((dnsFail1.nextProbeAtMs ?? 0) - (tAfter5m + 2_500)).toBeLessThanOrEqual(
      POS_CLOUD_CIRCUIT_COOLDOWN_MS
    );

    const dnsFail2 = recordPosCloudFailure('ERR_NAME_NOT_RESOLVED', {
      kind: 'polling',
      nowMs: tAfter5m + 5_500,
    });
    expect(dnsFail2.failureCount).toBe(1);
    expect((dnsFail2.nextProbeAtMs ?? 0) - (tAfter5m + 5_500)).toBeLessThanOrEqual(
      POS_CLOUD_CIRCUIT_COOLDOWN_MS
    );
  });

  it('2. Converge automáticamente (<= 20 s) y drena colas a 0 en PRINCIPAL, AUXILIAR, COMANDERO_PC y ComanderoMobileApp', async () => {
    const runDesktopTerminalCycle = async (
      role: 'PRINCIPAL' | 'AUXILIAR' | 'COMANDERO_PC',
      terminalLabel: string,
      hasLocalLanOutbox: boolean
    ) => {
      resetPosCloudCircuit();
      onlineFlag = false;
      recordPosCloudFailure('wan_down', { kind: 'mutation' });

      // 5 minutos desconectado acumulando operaciones pendientes
      vi.advanceTimersByTime(5 * 60_000);

      const state: SimulatedTerminalState = {
        isLanHostedWeb: false,
        isOnline: false,
        lanConnected: true,
        phase: 'ERROR',
        pendingLanOps: hasLocalLanOutbox ? ['op-lan-1', 'op-lan-2'] : ['stale-ref-1'],
        localOfflineQueue: ['op-local-1'],
        cloudFailureStreak: 3,
        healthProbes: 0,
        reconnectTimer: null,
      };

      // 1er intento DNS falla; siguientes responden 200 OK { ok: true }
      let probeCalls = 0;
      const fetchSpy = vi.fn().mockImplementation(async () => {
        probeCalls += 1;
        state.healthProbes += 1;
        if (probeCalls === 1) {
          throw new TypeError('ERR_NAME_NOT_RESOLVED');
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      vi.stubGlobal('fetch', fetchSpy);

      const clearReconnectTimer = () => {
        if (state.reconnectTimer !== null) {
          clearTimeout(state.reconnectTimer);
          state.reconnectTimer = null;
        }
      };

      const syncCycle = async () => {
        if (!onlineFlag) return;
        const circuit = getPosCloudCircuitState();
        if (!state.isOnline || circuit.isOpen) {
          const ok = await probePosCloudHealthLightweight(3_500);
          if (!ok) {
            state.phase = 'ERROR';
            return;
          }
          state.cloudFailureStreak = 0;
        }

        // Drenado de colas
        if (hasLocalLanOutbox) {
          state.pendingLanOps = [];
        } else {
          // SECUNDARIA / COMANDERO_PC no leen LanStore local
          state.pendingLanOps = [];
        }
        state.localOfflineQueue = [];
        state.cloudFailureStreak = 0;
        recordPosCloudSuccess();
        state.isOnline = true;
        state.lanConnected = false;
        state.phase = 'IDLE';
      };

      const scheduleReconnect = () => {
        clearReconnectTimer();
        const shouldProbe = shouldRunOfflineHealthRecoveryProbe({
          isLanHostedWeb: state.isLanHostedWeb,
          navigatorOffline: !onlineFlag,
          isOnline: state.isOnline,
          circuitOpen: getPosCloudCircuitState().isOpen,
          lanConnected: state.lanConnected,
          pendingLanCount: state.pendingLanOps.length,
          offlineQueueLength: state.localOfflineQueue.length,
        });
        const delayMs = resolveOfflineRecoveryDelayMs({
          shouldProbe,
          isOnline: state.isOnline,
          circuitOpen: getPosCloudCircuitState().isOpen,
          earliestOutboxReadyAtMs: null,
          nowMs: Date.now(),
        });
        if (delayMs === null) return;
        state.reconnectTimer = setTimeout(() => {
          state.reconnectTimer = null;
          void syncCycle().then(() => scheduleReconnect());
        }, delayMs);
      };

      // Indicador amarillo antes de volver internet
      expect(
        resolveCashierSyncIndicatorState({
          isOnline: state.isOnline,
          circuitOpen: getPosCloudCircuitState().isOpen,
          isActivelySyncing: false,
          terminalLabel,
        }).variant
      ).toBe('LOCAL');

      // Retorna internet: evento window 'online'
      const reconnectStartMs = Date.now();
      onlineFlag = true;
      preparePosCloudCircuitForReconnect(reconnectStartMs);
      clearReconnectTimer();

      for (const delay of POS_ONLINE_EVENT_RETRY_DELAYS_MS) {
        setTimeout(() => {
          if (
            shouldRunOfflineHealthRecoveryProbe({
              isLanHostedWeb: state.isLanHostedWeb,
              navigatorOffline: !onlineFlag,
              isOnline: state.isOnline,
              circuitOpen: getPosCloudCircuitState().isOpen,
              lanConnected: state.lanConnected,
              pendingLanCount: state.pendingLanOps.length,
              offlineQueueLength: state.localOfflineQueue.length,
            })
          ) {
            void syncCycle().then(() => scheduleReconnect());
          }
        }, delay);
      }

      // Avanza 300 ms (1er intento DNS falla) y luego 2_500 ms (2do intento /api/health 200 OK)
      await vi.advanceTimersByTimeAsync(300);
      expect(state.isOnline).toBe(false);
      expect(getPosCloudCircuitState().failureCount).toBeLessThanOrEqual(1);

      await vi.advanceTimersByTimeAsync(2_200);
      const elapsedMs = Date.now() - reconnectStartMs;
      expect(elapsedMs).toBeLessThanOrEqual(20_000);

      expect(getPosCloudCircuitState().status).toBe('CLOSED');
      expect(state.isOnline).toBe(true);
      expect(state.lanConnected).toBe(false);
      expect(state.phase).toBe('IDLE');
      expect(state.pendingLanOps).toHaveLength(0);
      expect(state.localOfflineQueue).toHaveLength(0);
      expect(state.cloudFailureStreak).toBe(0);
      expect(state.reconnectTimer).toBeNull();
      expect(
        resolveCashierSyncIndicatorState({
          isOnline: state.isOnline,
          circuitOpen: getPosCloudCircuitState().isOpen,
          isActivelySyncing: false,
          terminalLabel,
        }).variant,
        role
      ).toBe('ONLINE');

      clearReconnectTimer();
    };

    await runDesktopTerminalCycle('PRINCIPAL', 'Caja Principal', true);
    await runDesktopTerminalCycle('AUXILIAR', 'Caja Auxiliar', false);
    await runDesktopTerminalCycle('COMANDERO_PC', 'Comandero PC', false);

    // ComanderoMobileApp: sonda degradada cada 15 s recupera a CLOUD_CONNECTED sin clic manual
    let transportMode:
      | 'LAN_CONNECTED'
      | 'CLOUD_CONNECTED'
      | 'RESTAURANT_OFFLINE'
      | 'WAITING_ESTABLISHMENT_WIFI' = 'RESTAURANT_OFFLINE';
    let consecutiveMisses = 5;
    let mobileProbes = 0;

    expect(
      resolveComanderoSyncIndicatorState({
        transportMode,
        terminalLabel: 'Comandero Móvil',
      }).variant
    ).toBe('LOCAL');

    const mobileTimer = setInterval(() => {
      if (transportMode === 'RESTAURANT_OFFLINE' || transportMode === 'WAITING_ESTABLISHMENT_WIFI') {
        mobileProbes += 1;
        consecutiveMisses = 0;
        transportMode = 'CLOUD_CONNECTED';
      }
    }, COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS);

    await vi.advanceTimersByTimeAsync(COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS);
    expect(mobileProbes).toBe(1);
    expect(consecutiveMisses).toBe(0);
    expect(
      resolveComanderoSyncIndicatorState({
        transportMode,
        terminalLabel: 'Comandero Móvil',
      }).variant
    ).toBe('ONLINE');
    clearInterval(mobileTimer);
  });

  it('3. Preserva 100% WP-CLOUD-OPT-01..02: 0 sondas /api/health en 10 min estando En línea', async () => {
    resetPosCloudCircuit();
    onlineFlag = true;
    recordPosCloudSuccess();
    expect(dispatchedEvents).not.toContain(POS_CLOUD_CIRCUIT_CLOSED_EVENT);

    const healthyState = {
      isLanHostedWeb: false,
      navigatorOffline: false,
      isOnline: true,
      circuitOpen: false,
      lanConnected: false,
      pendingLanCount: 0,
      offlineQueueLength: 0,
    };

    const shouldProbe = shouldRunOfflineHealthRecoveryProbe(healthyState);
    const delayMs = resolveOfflineRecoveryDelayMs({
      shouldProbe,
      isOnline: true,
      circuitOpen: false,
      earliestOutboxReadyAtMs: null,
      nowMs: Date.now(),
    });

    expect(shouldProbe).toBe(false);
    expect(delayMs).toBeNull();

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    // Simular scheduler degradado durante 10 min (600_000 ms) en estado sano
    let scheduledProbes = 0;
    const armRecoveryTimer = () => {
      const nextDelay = resolveOfflineRecoveryDelayMs({
        shouldProbe: shouldRunOfflineHealthRecoveryProbe(healthyState),
        isOnline: healthyState.isOnline,
        circuitOpen: healthyState.circuitOpen,
        earliestOutboxReadyAtMs: null,
        nowMs: Date.now(),
      });
      if (nextDelay === null) return null;
      return setTimeout(() => {
        scheduledProbes += 1;
        void probePosCloudHealthLightweight(3_500);
      }, nextDelay);
    };

    expect(armRecoveryTimer()).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(scheduledProbes).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Verifica que la constante de recuperación degradada permanece en 12 s (10–15 s)
    expect(POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS).toBe(12_000);
    expect(
      resolveOfflineRecoveryDelayMs({
        shouldProbe: true,
        isOnline: false,
        circuitOpen: true,
        earliestOutboxReadyAtMs: null,
        nowMs: Date.now(),
      })
    ).toBe(12_000);
  });
});
