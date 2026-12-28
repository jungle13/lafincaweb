import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PosMesa, PosOrden } from '@/components/pos/types';
import {
  POS_MUTE_PRINTER_ALERTS_KEY,
  readMutePrinterAlertsPreference,
  resolveInitialHydratedPosConfig,
} from '@/hooks/pos/usePosShiftAndHardware';
import {
  getPosCloudCircuitState,
  POS_CLOUD_CIRCUIT_READY_EVENT,
  posFetch,
  recordPosCloudFailure,
  resetPosCloudCircuit,
} from '@/lib/posApiClient';
import { POS_CONFIG_STORAGE_KEY } from '@/lib/posConfig';
import { resolveEffectiveLanHostForRole } from '@/lib/posLanRouting';
import { buildSafeCloudCatalogAndTablesPayload } from '@/lib/posOptimisticEngine';
import {
  appendLocalQuarantinedOps,
  isDefinitiveBusinessRule4xxStatus,
  loadLocalQuarantinedOps,
  LOCAL_QUARANTINED_OPS_STORAGE_KEY,
  removeLocalQuarantinedOp,
  type LocalQuarantinedOutboxOp,
} from '@/lib/posOutboxSyncEngine';

const ROOT = process.cwd();
const APP_SHELL_PATH = path.join(ROOT, 'components/pos/PosAppShell.tsx');
const PRINT_TOAST_PATH = path.join(ROOT, 'components/pos/PosPrintErrorToast.tsx');
const WAITER_PIN_GATE_PATH = path.join(ROOT, 'components/pos/PosWaiterPinGate.tsx');

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeOrder(overrides: Partial<PosOrden> = {}): PosOrden {
  return {
    id: 'ord-local-1',
    mesa_id: 'mesa-7',
    mesa_numero: 7,
    mesero_nombre: 'Ana',
    estado: 'ABIERTA',
    subtotal: 25000,
    total: 25000,
    items: [],
    created_at: '2026-12-27T12:00:00.000Z',
    ...overrides,
  } as PosOrden;
}

describe('WP-COMANDERO-POISON-AND-UX-01', () => {
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalNavigator = globalThis.navigator;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    resetPosCloudCircuit();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetPosCloudCircuit();
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
    if (originalLocalStorage === undefined) {
      Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
    }
    if (originalNavigator === undefined) {
      Reflect.deleteProperty(globalThis, 'navigator');
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
        writable: true,
      });
    }
    Object.defineProperty(globalThis, 'fetch', { value: originalFetch, configurable: true, writable: true });
  });

  describe('Bug 1 — Hidratación síncrona de Comandero y orden de gates en PosAppShell', () => {
    it('resolveInitialHydratedPosConfig hidrata rolTerminal COMANDERO y effectiveLanHost vacío desde Render 1', () => {
      const storage = createMemoryStorage();
      storage.setItem(
        POS_CONFIG_STORAGE_KEY,
        JSON.stringify({
          rolTerminal: 'COMANDERO',
          ipCajaPrincipal: '',
          nombreCaja: 'CMD-01',
        })
      );
      storage.setItem(
        'eliana_bound_caja_v1',
        JSON.stringify({
          id: 'caja-cmd-1',
          nombre: 'CMD-01',
          tipo_terminal: 'COMANDERO_SALON',
          es_principal: false,
        })
      );

      Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: {
            pathname: '/comandero',
            port: '',
            host: 'tauri.localhost',
            hostname: 'tauri.localhost',
            protocol: 'https:',
            origin: 'https://tauri.localhost',
          },
        },
        configurable: true,
        writable: true,
      });

      const hydrated = resolveInitialHydratedPosConfig();
      expect(hydrated.rolTerminal).toBe('COMANDERO');
      expect(hydrated.ipCajaPrincipal).toBe('');
      expect(hydrated.nombreCaja).toBe('CMD-01');
      expect(
        resolveEffectiveLanHostForRole({
          rolTerminal: hydrated.rolTerminal,
          ipCajaPrincipal: hydrated.ipCajaPrincipal,
          ipLocal: '',
        })
      ).toBe('');
    });

    it('PosAppShell prioriza PosWaiterPinGate sobre el spinner de turno y evita lanGetState con host vacío', () => {
      const src = fs.readFileSync(APP_SHELL_PATH, 'utf8');
      expect(src).toContain('if (loading && !isComanderoMode)');
      expect(src).toContain('if (isComanderoMode && !activeWaiter)');
      expect(src).toContain('<PosWaiterPinGate');
      expect(src).toContain('Verificando estado del turno...');
      expect(src).toMatch(/cur\.effectiveLanHost\s*\?\s*await lanGetState\(cur\.effectiveLanHost,\s*cur\.cajaNombre\)\s*:\s*null/);
    });
  });

  describe('Bug 2 — Cuarentena 4xx local e hidratación segura con mustBlockCloud', () => {
    it('isDefinitiveBusinessRule4xxStatus clasifica exactamente los estados definitivos de negocio', () => {
      for (const status of [400, 403, 404, 409, 422]) {
        expect(isDefinitiveBusinessRule4xxStatus(status)).toBe(true);
      }
      for (const status of [401, 402, 408, 429, 500, 503, null]) {
        expect(isDefinitiveBusinessRule4xxStatus(status)).toBe(false);
      }
    });

    it('appendLocalQuarantinedOps y removeLocalQuarantinedOp persisten y eliminan 403 sin perder payload', () => {
      const storage = createMemoryStorage();
      const op: LocalQuarantinedOutboxOp = {
        op_id: 'op-poison-403',
        action: 'UPDATE_ORDER_ITEM_OPTIONS',
        payload: {
          op_id: 'op-poison-403',
          action: 'UPDATE_ORDER_ITEM_OPTIONS',
          orden_id: 'ord-99',
          item_id: 'item-12',
          opciones_grupo: [{ grupo_id: 'g1', opcion_id: 'o2' }],
        } as LocalQuarantinedOutboxOp['payload'],
        reason: 'Solo se pueden editar opciones de grupo en ítems PENDIENTE.',
        http_status: 403,
        quarantined_at: '2026-12-27T17:00:00.000Z',
        retries: 3,
      };

      const afterAppend = appendLocalQuarantinedOps([op], storage);
      expect(afterAppend).toHaveLength(1);

      const raw = storage.getItem(LOCAL_QUARANTINED_OPS_STORAGE_KEY);
      expect(raw).toBeTruthy();
      const stored = JSON.parse(raw!) as LocalQuarantinedOutboxOp[];
      expect(stored[0].op_id).toBe('op-poison-403');
      expect(stored[0].http_status).toBe(403);
      expect(stored[0].reason).toBe('Solo se pueden editar opciones de grupo en ítems PENDIENTE.');
      expect(stored[0].payload).toEqual(op.payload);

      const afterRemove = removeLocalQuarantinedOp('op-poison-403', storage);
      expect(afterRemove).toHaveLength(0);
      expect(loadLocalQuarantinedOps(storage)).toHaveLength(0);
    });

    it('buildSafeCloudCatalogAndTablesPayload conserva productos/menú/mesas ocupadas y mantiene ordenes undefined', () => {
      const localOrder = makeOrder({
        id: 'ord-local-7',
        mesa_numero: 7,
        mesero_nombre: 'Carlos',
        estado: 'PRECUENTA',
      });
      const cloudMesas = [
        { id: 'm7', numero: 7, estado: 'LIBRE', orden_activa_id: null, mesero_actual: null },
        { id: 'm8', numero: 8, estado: 'LIBRE', orden_activa_id: null, mesero_actual: null },
      ] as unknown as PosMesa[];

      const payload = buildSafeCloudCatalogAndTablesPayload({
        cloudData: {
          productos: [
            {
              id: 'p1',
              nombre: 'Almuerzo Ejecutivo',
              grupos_opciones: [{ id: 'g1', nombre: 'Sopa', opciones: [{ id: 'md1', nombre: 'Sopa de guineo' }] }],
            },
          ],
          categorias: [{ id: 'cat-1', nombre: 'Almuerzos' }],
          mesas: cloudMesas,
          ordenes: [{ id: 'ord-cloud-stale' }],
          sesion_activa: { id: 'ses-cloud-stale' },
        },
        currentOrders: [localOrder],
        preserveLocalCashSession: true,
      });

      expect(payload.productos).toEqual([
        {
          id: 'p1',
          nombre: 'Almuerzo Ejecutivo',
          grupos_opciones: [{ id: 'g1', nombre: 'Sopa', opciones: [{ id: 'md1', nombre: 'Sopa de guineo' }] }],
        },
      ]);
      expect(payload.categorias).toEqual([{ id: 'cat-1', nombre: 'Almuerzos' }]);
      expect(payload.ordenes).toBeUndefined();
      expect('sesion_activa' in payload).toBe(false);

      const mesas = payload.mesas as PosMesa[];
      expect(mesas).toHaveLength(2);
      expect(mesas[0].estado).toBe('PRECUENTA_IMPRESA');
      expect(mesas[0].orden_activa_id).toBe('ord-local-7');
      expect(mesas[0].mesero_actual).toBe('Carlos');
      expect(mesas[1].estado).toBe('LIBRE');
    });
  });

  describe('Bug 5 — Circuit breaker HALF_OPEN automático, fallback WebView2 y polling /api/health', () => {
    it('al expirar el cooldown OPEN transiciona a HALF_OPEN y emite POS_CLOUD_CIRCUIT_READY_EVENT', () => {
      vi.useFakeTimers();
      const events: string[] = [];
      const target = new EventTarget();
      Object.defineProperty(globalThis, 'window', {
        value: {
          dispatchEvent: (ev: Event) => {
            events.push(ev.type);
            return target.dispatchEvent(ev);
          },
          addEventListener: target.addEventListener.bind(target),
          removeEventListener: target.removeEventListener.bind(target),
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });

      recordPosCloudFailure('polling');
      recordPosCloudFailure('polling');
      const opened = getPosCloudCircuitState();
      expect(opened.status).toBe('OPEN');
      expect(opened.isOpen).toBe(true);

      vi.advanceTimersByTime(60_000);
      expect(getPosCloudCircuitState().status).toBe('HALF_OPEN');
      expect(events).toContain(POS_CLOUD_CIRCUIT_READY_EVENT);
    });

    it('en standalone Tauri posFetch usa credentials omit y cae a invokeDesktopHttpProxy tras >1500ms limpiando If-None-Match', async () => {
      vi.useFakeTimers();
      const storage = createMemoryStorage();
      const invokeMock = vi.fn().mockResolvedValue({
        status: 200,
        body: JSON.stringify({ ok: true, source: 'rust-proxy' }),
        content_type: 'application/json',
      });
      const fetchMock = vi.fn().mockImplementation(
        () =>
          new Promise<Response>((_, reject) => {
            setTimeout(() => reject(new TypeError('Failed to fetch')), 1800);
          })
      );

      Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          location: {
            protocol: 'https:',
            hostname: 'tauri.localhost',
            port: '',
            host: 'tauri.localhost',
            origin: 'https://tauri.localhost',
            pathname: '/pos',
          },
          __TAURI_INTERNALS__: { invoke: invokeMock },
        },
        configurable: true,
        writable: true,
      });

      const promise = posFetch('/api/health', {
        headers: { 'If-None-Match': '"etag-stale"' },
        bypassCircuit: true,
        timeoutMs: 6000,
      });
      await vi.advanceTimersByTimeAsync(2000);
      const res = await promise;

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const fetchInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(fetchInit.credentials).toBe('omit');

      expect(invokeMock).toHaveBeenCalledTimes(1);
      const [cmdName, args] = invokeMock.mock.calls[0] as [string, { req?: { headers?: Record<string, string> } }];
      expect(cmdName).toBe('desktop_http_proxy');
      const headerKeys = Object.keys(args?.req?.headers ?? {}).map((k) => k.toLowerCase());
      expect(headerKeys).not.toContain('if-none-match');
      expect(res.ok).toBe(true);
      expect(await res.json()).toEqual({ ok: true, source: 'rust-proxy' });
    });

    it('PosAppShell no omite /api/health cuando !isOnline o WAITING_BACKOFF y no reinicia el efecto periódico por isOnline/lanConnected', () => {
      const src = fs.readFileSync(APP_SHELL_PATH, 'utf8');
      expect(src).toMatch(
        /const recentlyHealthy =\s*!opts\?\.forceNow &&\s*isOnlineRef\.current &&\s*syncDiagnosticsRef\.current\.lastHealthCheck !== null &&\s*syncDiagnosticsRef\.current\.phase !== 'WAITING_BACKOFF'/
      );
      expect(src).toContain('window.addEventListener(POS_CLOUD_CIRCUIT_READY_EVENT, onCircuitClosed);');
      expect(src).toContain('}, [isLanHostedWeb, posConfig.rolTerminal, syncBidirectionalWithCloud]);');
    });
  });

  describe('UX 3 y UX 4 — Toast auto-ocultable de impresora y cabecera limpia de PIN Comandero', () => {
    it('PosPrintErrorToast cumple contrato de clases, auto-hide 6000ms, pausa hover, badge y persistencia de silencio', () => {
      const toastSrc = fs.readFileSync(PRINT_TOAST_PATH, 'utf8');
      const appShellSrc = fs.readFileSync(APP_SHELL_PATH, 'utf8');

      expect(toastSrc).toContain('fixed bottom-4 right-4 z-50 max-w-md');
      expect(toastSrc).toContain('POS_PRINT_TOAST_AUTO_HIDE_MS = 6000');
      expect(toastSrc).toContain('onMouseEnter={() => setPaused(true)}');
      expect(toastSrc).toContain('onMouseLeave={() => setPaused(false)}');
      expect(toastSrc).toContain('export function PosPrintPendingBadge');
      expect(POS_MUTE_PRINTER_ALERTS_KEY).toBe('eliana_pos_mute_printer_alerts_v1');

      const storage = createMemoryStorage();
      expect(readMutePrinterAlertsPreference(storage)).toBe(false);
      storage.setItem(POS_MUTE_PRINTER_ALERTS_KEY, '1');
      expect(readMutePrinterAlertsPreference(storage)).toBe(true);

      expect(appShellSrc).not.toContain('bg-red-600 text-white px-4 py-2');
      expect(appShellSrc).toContain('<PosPrintErrorToast');
      expect(appShellSrc).toContain('<PosPrintPendingBadge');
    });

    it('PosWaiterPinGate mantiene Terminal e Ingreso por PIN sin subtítulos ni badge de nube redundantes', () => {
      const gateSrc = fs.readFileSync(WAITER_PIN_GATE_PATH, 'utf8');
      expect(gateSrc).not.toContain('Comandero de Salón · Pedidos');
      expect(gateSrc).not.toContain('En línea (Nube)');
      expect(gateSrc).toContain('Terminal:');
      expect(gateSrc).toContain('Ingreso por PIN');
    });
  });
});
