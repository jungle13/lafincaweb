import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOUD_RETRY_BASE_MS,
  CLOUD_RETRY_MAX_MS,
  COMANDERO_POLL_CLOUD_ACTIVE_MS,
  COMANDERO_POLL_CLOUD_PIN_MS,
  COMANDERO_POLL_LAN_MS,
  POS_CLOUD_POLL_ACTIVE_MS,
  POS_CLOUD_POLL_FALLBACK_ACTIVE_MS,
  POS_CLOUD_POLL_IDLE_MS,
  PRINCIPAL_KEEPALIVE_IDLE_MS,
  PRINCIPAL_KEEPALIVE_OPEN_SHIFT_MS,
  computeCloudRetryBackoffMs,
  getEarliestOutboxReadyAtMs,
  resolveComanderoPollIntervalMs,
  resolvePosCloudPollIntervalMs,
  resolvePrincipalKeepaliveIntervalMs,
  shouldRunFocusRefresh,
} from '@/lib/posCloudPollingPolicy';
import {
  clearPosEtagCache,
  isRetriableCloudOutageError,
  posFetch,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';

describe('WP-CLOUD-OPT-01/02 — posCloudPollingPolicy', () => {
  afterEach(() => {
    clearPosEtagCache();
    resetPosCloudCircuit();
    vi.restoreAllMocks();
  });

  it('detiene polling Cloud en terminales secundarias y web LAN cuando :4545 está vivo', () => {
    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: true,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'SECUNDARIA',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBeNull();

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: true,
        lanHostReachable: true,
        rolTerminal: 'SECUNDARIA',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBeNull();

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: true,
        lanHostReachable: true,
        rolTerminal: 'COMANDERO',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBeNull();
  });

  it('gobierna Caja Principal: 30s con turno visible, 180s sin turno, null en Standby/hidden sin turno', () => {
    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'PRINCIPAL',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBe(POS_CLOUD_POLL_ACTIVE_MS);

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'PRINCIPAL',
        hasOpenShift: false,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBe(POS_CLOUD_POLL_IDLE_MS);

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'PRINCIPAL',
        hasOpenShift: false,
        isStandby: true,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBeNull();

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'PRINCIPAL',
        hasOpenShift: false,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: true,
        isOnline: true,
      })
    ).toBeNull();

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: false,
        lanHostReachable: false,
        rolTerminal: 'PRINCIPAL',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: true,
        isOnline: true,
      })
    ).toBe(POS_CLOUD_POLL_IDLE_MS);
  });

  it('gobierna fallback Cloud en terminales secundarias cuando :4545 no responde', () => {
    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: true,
        lanHostReachable: false,
        rolTerminal: 'SECUNDARIA',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBe(POS_CLOUD_POLL_FALLBACK_ACTIVE_MS);

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: true,
        lanHostReachable: false,
        rolTerminal: 'COMANDERO',
        hasOpenShift: true,
        isStandby: false,
        isWaiterPinGate: true,
        documentHidden: false,
        isOnline: true,
      })
    ).toBe(POS_CLOUD_POLL_IDLE_MS);

    expect(
      resolvePosCloudPollIntervalMs({
        isLanHostedWeb: false,
        usesPrimaryLanBusFirst: true,
        lanHostReachable: false,
        rolTerminal: 'SECUNDARIA',
        hasOpenShift: true,
        isStandby: true,
        isWaiterPinGate: false,
        documentHidden: false,
        isOnline: true,
      })
    ).toBeNull();
  });

  it('detiene pollPrincipalKeepalive en Standby/hidden sin turno abierto y lo espacia en Hub', () => {
    expect(
      resolvePrincipalKeepaliveIntervalMs({
        isPrincipal: true,
        isActivePosView: false,
        isStandby: true,
        documentHidden: false,
        hasOpenShiftOwner: false,
      })
    ).toBeNull();

    expect(
      resolvePrincipalKeepaliveIntervalMs({
        isPrincipal: true,
        isActivePosView: false,
        isStandby: false,
        documentHidden: true,
        hasOpenShiftOwner: false,
      })
    ).toBeNull();

    expect(
      resolvePrincipalKeepaliveIntervalMs({
        isPrincipal: true,
        isActivePosView: true,
        isStandby: false,
        documentHidden: false,
        hasOpenShiftOwner: true,
      })
    ).toBeNull();

    expect(
      resolvePrincipalKeepaliveIntervalMs({
        isPrincipal: true,
        isActivePosView: false,
        isStandby: false,
        documentHidden: false,
        hasOpenShiftOwner: true,
      })
    ).toBe(PRINCIPAL_KEEPALIVE_OPEN_SHIFT_MS);

    expect(
      resolvePrincipalKeepaliveIntervalMs({
        isPrincipal: true,
        isActivePosView: false,
        isStandby: false,
        documentHidden: false,
        hasOpenShiftOwner: false,
      })
    ).toBe(PRINCIPAL_KEEPALIVE_IDLE_MS);
  });

  it('gobierna ComanderoMobileApp: pausa en Standby/hidden, 25s LAN, 20s/45s Cloud y backoff offline', () => {
    expect(COMANDERO_POLL_CLOUD_ACTIVE_MS).toBe(20_000);
    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'CLOUD_CONNECTED',
        hasActiveWaiter: true,
        isStandby: true,
        documentHidden: false,
        consecutiveMisses: 0,
      })
    ).toBeNull();

    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'LAN_CONNECTED',
        hasActiveWaiter: true,
        isStandby: false,
        documentHidden: true,
        consecutiveMisses: 0,
      })
    ).toBeNull();

    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'LAN_CONNECTED',
        hasActiveWaiter: true,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 0,
      })
    ).toBe(COMANDERO_POLL_LAN_MS);

    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'CLOUD_CONNECTED',
        hasActiveWaiter: true,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 0,
      })
    ).toBe(COMANDERO_POLL_CLOUD_ACTIVE_MS);

    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'CLOUD_CONNECTED',
        hasActiveWaiter: false,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 0,
      })
    ).toBe(COMANDERO_POLL_CLOUD_PIN_MS);

    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'RESTAURANT_OFFLINE',
        hasActiveWaiter: false,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 0,
      })
    ).toBe(15_000);
    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'RESTAURANT_OFFLINE',
        hasActiveWaiter: false,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 1,
      })
    ).toBe(30_000);
    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'WAITING_ESTABLISHMENT_WIFI',
        hasActiveWaiter: false,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 2,
      })
    ).toBe(60_000);
    expect(
      resolveComanderoPollIntervalMs({
        transportMode: 'RESTAURANT_OFFLINE',
        hasActiveWaiter: false,
        isStandby: false,
        documentHidden: false,
        consecutiveMisses: 5,
      })
    ).toBe(120_000);
  });

  it('calcula backoff exponencial, detección de WAITING_BACKOFF y cooldown de foco', () => {
    expect(computeCloudRetryBackoffMs(1)).toBe(CLOUD_RETRY_BASE_MS);
    expect(computeCloudRetryBackoffMs(2)).toBe(30_000);
    expect(computeCloudRetryBackoffMs(3)).toBe(60_000);
    expect(computeCloudRetryBackoffMs(10)).toBe(CLOUD_RETRY_MAX_MS);

    const retryMap = new Map<string, { count: number; nextRetryAt: number }>([
      ['op-1', { count: 2, nextRetryAt: 5000 }],
      ['op-2', { count: 3, nextRetryAt: 9000 }],
    ]);
    expect(getEarliestOutboxReadyAtMs([], retryMap)).toBeNull();
    expect(getEarliestOutboxReadyAtMs([{ op_id: 'op-1' }, { op_id: 'op-2' }], retryMap)).toBe(5000);
    expect(getEarliestOutboxReadyAtMs([{ op_id: 'op-1' }, { op_id: 'op-fresh' }], retryMap)).toBe(0);

    expect(shouldRunFocusRefresh(0, 1000, 15_000)).toBe(true);
    expect(shouldRunFocusRefresh(10_000, 20_000, 15_000)).toBe(false);
    expect(shouldRunFocusRefresh(10_000, 25_000, 15_000)).toBe(true);
  });

  it('clasifica HTTP 429 y 402 como caídas retriables del circuit breaker', () => {
    expect(isRetriableCloudOutageError(null, 429)).toBe(true);
    expect(isRetriableCloudOutageError(null, 402)).toBe(true);
    expect(isRetriableCloudOutageError(null, 400)).toBe(false);
  });

  it('posFetch envía If-None-Match y devuelve X-Eliana-From-Etag-304: 1 ante HTTP 304', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, marker: 'v1' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            ETag: '"abc123def4567890"',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 304,
          headers: {
            ETag: '"abc123def4567890"',
          },
        })
      );

    vi.stubGlobal('fetch', fetchMock);

    const r1 = await posFetch('/api/pos?scope=live&test_etag=1', { useEtagCache: true });
    expect(r1.ok).toBe(true);
    expect(r1.headers.get('X-Eliana-From-Etag-304')).toBeNull();
    expect(await r1.json()).toEqual({ success: true, marker: 'v1' });

    const r2 = await posFetch('/api/pos?scope=live&test_etag=1', { useEtagCache: true });
    expect(r2.ok).toBe(true);
    expect(r2.headers.get('X-Eliana-From-Etag-304')).toBe('1');
    expect(await r2.json()).toEqual({ success: true, marker: 'v1' });

    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    const secondHeaders = new Headers(secondInit?.headers);
    expect(secondHeaders.get('If-None-Match')).toBe('"abc123def4567890"');
  });
});
