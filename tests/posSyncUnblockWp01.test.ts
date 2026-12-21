import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getPosCloudCircuitState,
  POS_CLOUD_FORCE_SYNC_EVENT,
  probePosCloudHealthAndResetCircuit,
  recordPosCloudFailure,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import {
  prepareDeterministicOutboxChunk,
  type OutboxOperation,
  type OutboxRetryMeta,
} from '@/lib/posOutboxSyncEngine';

describe('WP-SYNC-01 — Desbloqueo Sync, Circuit Breaker y Anti-Tormenta GET', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetPosCloudCircuit();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    resetPosCloudCircuit();
  });

  it('probePosCloudHealthAndResetCircuit hace bypass con circuito OPEN, cierra a CLOSED ante 200 OK y emite POS_CLOUD_FORCE_SYNC_EVENT', async () => {
    recordPosCloudFailure('simulated_outage', { kind: 'mutation', nowMs: Date.now() });
    expect(getPosCloudCircuitState().status).toBe('OPEN');
    expect(getPosCloudCircuitState().isOpen).toBe(true);

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const store = new Map<string, string>();
    const fakeLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    };
    const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeLocalStorage,
      configurable: true,
      writable: true,
    });
    const fakeWindow = Object.assign(new EventTarget(), {
      location: { origin: 'http://localhost:3000' },
      localStorage: fakeLocalStorage,
    }) as unknown as Window & typeof globalThis;
    const origWindow = (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true,
    });

    const events: Event[] = [];
    const onForce = (ev: Event) => events.push(ev);
    fakeWindow.addEventListener(POS_CLOUD_FORCE_SYNC_EVENT, onForce);
    try {
      const result = await probePosCloudHealthAndResetCircuit('http://localhost:3000');
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(result.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(getPosCloudCircuitState().status).toBe('CLOSED');
      expect(getPosCloudCircuitState().isOpen).toBe(false);
      expect(events.length).toBe(1);
      expect((events[0] as CustomEvent<{ forceNow: boolean }>).detail?.forceNow).toBe(true);
    } finally {
      fakeWindow.removeEventListener(POS_CLOUD_FORCE_SYNC_EVENT, onForce);
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: origWindow,
          configurable: true,
          writable: true,
        });
      }
      if (origLocalStorage === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: origLocalStorage,
          configurable: true,
          writable: true,
        });
      }
    }
  });

  it('prepareDeterministicOutboxChunk ordena por sufijo legado off-op-<ts>-<seq>, reporta blockedDetails y desbloquea con ignoreBackoff', () => {
    const nowMs = 1_700_000_000_000;
    const ops: OutboxOperation[] = [
      {
        op_id: 'off-op-1700000000000-12',
        action: 'FACTURAR_ORDEN',
        orden_id: 'ord-temp-1',
      },
      {
        op_id: 'off-op-1700000000000-10',
        action: 'ABRIR_O_AGREGAR_ORDEN',
        orden_id: 'ord-temp-1',
      },
      {
        op_id: 'off-op-1700000000000-11',
        action: 'CREAR_CLIENTE_POS',
        id: 'cli-1',
      },
    ];

    const retryMap = new Map<string, OutboxRetryMeta>([
      ['off-op-1700000000000-10', { count: 2, nextRetryAt: nowMs + 30_000 }],
    ]);

    const blockedRes = prepareDeterministicOutboxChunk(ops, retryMap, {}, nowMs, 25);
    expect(blockedRes.preparedOps.map((o) => o.op_id)).toEqual(['off-op-1700000000000-11']);
    expect(blockedRes.blockedDetails['off-op-1700000000000-10']).toMatchObject({
      reason: 'BACKOFF',
      nextRetryAt: nowMs + 30_000,
    });
    expect(blockedRes.blockedDetails['off-op-1700000000000-12']).toMatchObject({
      reason: 'PARENT_ENTITY',
      parentEntity: 'orden:ord-temp-1',
    });

    const forcedRes = prepareDeterministicOutboxChunk(
      ops,
      retryMap,
      {},
      nowMs,
      25,
      undefined,
      { ignoreBackoff: true }
    );
    expect(forcedRes.preparedOps.map((o) => o.op_id)).toEqual([
      'off-op-1700000000000-10',
      'off-op-1700000000000-11',
      'off-op-1700000000000-12',
    ]);
    expect(Object.keys(forcedRes.blockedDetails)).toHaveLength(0);
  });

  it('cumple contratos estáticos en PosAppShell.tsx, usePosShiftAndHardware.ts y DesktopCloseGuard.tsx', () => {
    const root = process.cwd();
    const posAppShellSrc = fs.readFileSync(
      path.join(root, 'components/pos/PosAppShell.tsx'),
      'utf8'
    );
    const hookSrc = fs.readFileSync(
      path.join(root, 'hooks/pos/usePosShiftAndHardware.ts'),
      'utf8'
    );
    const guardSrc = fs.readFileSync(
      path.join(root, 'components/desktop/DesktopCloseGuard.tsx'),
      'utf8'
    );

    // 1. setSyncingProgress(null) dentro del bloque finally junto con syncPromiseRef.current = null
    const finallyBlockMatch = /finally\s*\{\s*setSyncingProgress\(null\);\s*syncBidirectionalInFlightRef\.current\s*=\s*false;\s*syncPromiseRef\.current\s*=\s*null;/m;
    expect(finallyBlockMatch.test(posAppShellSrc)).toBe(true);

    // 2. Desbloqueo explícito setLanConnected(false) en syncBidirectionalWithCloud
    expect(posAppShellSrc).toContain('if (afterAckOpsLength === 0 && remainingLocalLength === 0)');
    const syncSection = posAppShellSrc.slice(
      posAppShellSrc.indexOf('const syncBidirectionalWithCloud'),
      posAppShellSrc.indexOf('syncBidirectionalFnRef.current = syncBidirectionalWithCloud')
    );
    expect(syncSection).toContain('setLanConnected(false);');

    // 3. Ausencia de cajasCatalogo en dependencias de refreshTerminalCajas
    const refreshMatch = hookSrc.match(
      /const refreshTerminalCajas = useCallback\([\s\S]*?\[([^\]]*)\]\s*\);/
    );
    expect(refreshMatch).not.toBeNull();
    expect(refreshMatch![1]).not.toContain('cajasCatalogo');

    // 4. DesktopCloseGuard siempre usa scope=live y no hace polling en /pos ni /comandero
    expect(guardSrc).toContain('scope=live');
    expect(guardSrc).toContain("pathname?.startsWith('/pos')");
    expect(guardSrc).toContain("pathname?.startsWith('/comandero')");
  });
});
