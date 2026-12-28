import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POS_CLOUD_CIRCUIT_CLOSED_EVENT,
  POS_CLOUD_CIRCUIT_STATE_EVENT,
  getPosCloudCircuitState,
  posFetch,
  recordPosCloudFailure,
  recordPosCloudSuccess,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import {
  resolveSessionUsernameCascade,
  sanitizeUsernameSlug,
} from '@/lib/posShiftResolutionModel';

const repoRoot = resolve(process.cwd());

describe('WP-SYNC-STATE-FIX-01 — 304 ETag, estado sync PosAppShell y usuario_username no nulo', () => {
  beforeEach(() => {
    resetPosCloudCircuit();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
  });

  it('1. posFetch 304 con caché caliente devuelve 200 + X-Eliana-From-Etag-304: 1 y recordPosCloudSuccess emite POS_CLOUD_CIRCUIT_CLOSED_EVENT', async () => {
    const path = '/api/pos?scope=live&wp=sync-state-hot-304';
    const payload = { ok: true, serverVersion: 'v1' };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            ETag: '"etag-hot-1"',
          },
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchSpy);

    const dispatched: string[] = [];
    vi.stubGlobal('window', {
      location: { origin: 'http://localhost:3000', protocol: 'http:' },
      dispatchEvent: (ev: Event) => {
        dispatched.push(ev.type);
        return true;
      },
    });

    const first = await posFetch(path, { useEtagCache: true });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual(payload);

    // Simula circuito degradado antes del 304 en caché caliente
    recordPosCloudFailure('http_502', { kind: 'mutation' });
    expect(getPosCloudCircuitState().status).toBe('OPEN');
    resetPosCloudCircuit();
    recordPosCloudFailure('poll_1', { kind: 'polling' });
    expect(getPosCloudCircuitState().failureCount).toBe(1);

    const second = await posFetch(path, { useEtagCache: true });
    expect(second.status).toBe(200);
    expect(second.headers.get('X-Eliana-From-Etag-304')).toBe('1');
    expect(await second.json()).toEqual(payload);
    expect(dispatched).toContain(POS_CLOUD_CIRCUIT_CLOSED_EVENT);
    expect(getPosCloudCircuitState().status).toBe('CLOSED');

    // También emite al cerrar explícitamente desde OPEN vía recordPosCloudSuccess()
    dispatched.length = 0;
    recordPosCloudFailure('mutation_503', { kind: 'mutation' });
    expect(getPosCloudCircuitState().status).toBe('OPEN');
    recordPosCloudSuccess();
    expect(getPosCloudCircuitState().status).toBe('CLOSED');
    expect(dispatched).toContain(POS_CLOUD_CIRCUIT_CLOSED_EVENT);
    expect(dispatched).toEqual([
      POS_CLOUD_CIRCUIT_STATE_EVENT,
      POS_CLOUD_CIRCUIT_STATE_EVENT,
      POS_CLOUD_CIRCUIT_CLOSED_EVENT,
    ]);
  });

  it('2. posFetch 304 huérfano sin caché reintenta 1 vez sin If-None-Match (cache: no-store) y devuelve 200', async () => {
    const path = '/api/pos?scope=live&wp=sync-state-orphan-304';
    const payload = { ok: true, recovered: true };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            ETag: '"etag-recovered-1"',
          },
        })
      );
    vi.stubGlobal('fetch', fetchSpy);

    const res = await posFetch(path, {
      useEtagCache: true,
      headers: { 'If-None-Match': '"stale-etag"' },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const secondInit = fetchSpy.mock.calls[1]?.[1] as RequestInit | undefined;
    expect(secondInit?.cache).toBe('no-store');
    const secondHeaders = new Headers(secondInit?.headers);
    expect(secondHeaders.get('If-None-Match')).toBeNull();
  });

  it('3. Invariantes PosAppShell: 304 limpia lanConnected/phase; 4xx no baja isOnline; PRINCIPAL sano con colas 0 no entra a runLanFallback', () => {
    const shell = readFileSync(resolve(repoRoot, 'components/pos/PosAppShell.tsx'), 'utf8');

    // Rama 304 con colas vacías limpia lanConnected y phase
    expect(shell).toContain('if (!mustBlockCloud304)');
    expect(shell).toContain('setLanConnected(false);');
    expect(shell).toContain("syncDiagnosticsRef.current.phase = 'IDLE';");

    // 4xx (isOutage === false) no incrementa cloudFailureStreakRef ni baja isOnline
    const catchBlockIdx = shell.indexOf("isRetriableCloudOutageError(err, errWithMeta?.status, errWithMeta?.body);");
    expect(catchBlockIdx).toBeGreaterThan(-1);
    const catchSnippet = shell.slice(catchBlockIdx, catchBlockIdx + 700);
    expect(catchSnippet).toContain('if (isOutage) {');
    expect(catchSnippet).toContain('cloudFailureStreakRef.current += 1;');
    expect(catchSnippet).toContain('!isOutage ||');

    // PRINCIPAL sano con colas 0 no cae a runLanFallback
    expect(shell).toContain('!usesPrimaryLanBusFirst &&');
    expect(shell).toContain('(!isCloudReachableNow ||');
    expect(shell).toContain('pendingLanCountRef.current > 0 ||');
    expect(shell).toContain('offlineQueueRef.current.length > 0)');

    // Escucha de recuperación pasiva del circuito
    expect(shell).toContain('POS_CLOUD_CIRCUIT_CLOSED_EVENT');
  });

  it('4. resolveSessionUsernameCascade: payload, multi-caja JENIFER con token PRINCIPAL -> jenifer, vacío -> sistema_pos, jamás null/""/"null"', () => {
    expect(sanitizeUsernameSlug(null)).toBeNull();
    expect(sanitizeUsernameSlug('')).toBeNull();
    expect(sanitizeUsernameSlug('null')).toBeNull();
    expect(sanitizeUsernameSlug('undefined')).toBeNull();

    // Payload explícito tiene máxima prioridad
    expect(
      resolveSessionUsernameCascade({
        payloadUsername: '  María José ',
        authSessionUsername: 'principal',
        dbMatchedUsername: 'otra',
        cajeroNombre: 'JENIFER',
      })
    ).toBe('maria_jose');

    // Replay multi-caja: CAJA AUXILIAR 1 / JENIFER con token de CAJA PRINCIPAL -> dbMatchedUsername o 'jenifer'
    expect(
      resolveSessionUsernameCascade({
        payloadUsername: null,
        authSessionUsername: 'principal',
        authSessionName: 'CAJA PRINCIPAL',
        dbMatchedUsername: 'jenifer_caja',
        cajeroNombre: 'JENIFER',
        cajaNombre: 'CAJA AUXILIAR 1',
      })
    ).toBe('jenifer_caja');

    expect(
      resolveSessionUsernameCascade({
        payloadUsername: 'null',
        authSessionUsername: 'principal',
        authSessionName: 'CAJA PRINCIPAL',
        dbMatchedUsername: '',
        cajeroNombre: 'JENIFER',
        cajaNombre: 'CAJA AUXILIAR 1',
      })
    ).toBe('jenifer');

    // Todo vacío -> 'sistema_pos'
    const emptyResolved = resolveSessionUsernameCascade({
      payloadUsername: '',
      authSessionUsername: 'null',
      authSessionName: undefined,
      dbMatchedUsername: null,
      cajeroNombre: '   ',
      cajaNombre: 'undefined',
    });
    expect(emptyResolved).toBe('sistema_pos');
    expect(emptyResolved).not.toBe('');
    expect(emptyResolved).not.toBe('null');
  });

  it('5. Contrato app/api/pos/route.ts: ensureOutboxSessionReconciled envía usuario_username en libro_caja_sesiones', () => {
    const routeSource = readFileSync(resolve(repoRoot, 'app/api/pos/route.ts'), 'utf8');
    const fnStart = routeSource.indexOf('async function ensureOutboxSessionReconciled(');
    expect(fnStart).toBeGreaterThan(-1);
    const fnSnippet = routeSource.slice(fnStart, fnStart + 4500);

    expect(fnSnippet).toContain('resolveSessionUsernameCascade(');
    expect(fnSnippet).toContain(".from('libro_caja_sesiones')");
    expect(fnSnippet).toContain('usuario_username: resolvedUsuarioUsername,');
  });
});
