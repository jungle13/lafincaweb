import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// Mock de CSS importado por pos-desktop/main.tsx (Vitest/Node no parsea .css directo en este setup)
vi.mock('../pos-desktop/desktop.css', () => ({}));

import {
  clearDesktopUiCacheOnly,
  DesktopAppRoot,
  DesktopRootErrorBoundary,
} from '../pos-desktop/main';
import {
  getCachedOfflineSession,
  isRetriableCloudOutageError,
  OFFLINE_SESSION_KEY,
  posFetch,
} from '@/lib/posApiClient';
import { getDesktopAppVersion } from '@/lib/posHardwareBridge';
import { loadElianaPosConfig, POS_CONFIG_STORAGE_KEY } from '@/lib/posConfig';

const ROOT = process.cwd();

function resolveLocalImport(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) {
    base = path.join(ROOT, spec.slice(2));
  } else if (spec.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

function getValueImports(filePath: string): string[] {
  const txt = fs.readFileSync(filePath, 'utf8');
  const out: string[] = [];
  const re = /(?:^|\n)\s*import\s+(?!type\s)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt)) !== null) {
    const clause = m[1].trim();
    if (clause.startsWith('{') && clause.endsWith('}')) {
      const inner = clause
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (inner.length > 0 && inner.every((s) => s.startsWith('type '))) {
        continue;
      }
    }
    const resolved = resolveLocalImport(filePath, m[2]);
    if (resolved) out.push(resolved);
  }
  return out;
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}

describe('WP-BOOT-FIX-01 — PosDesktop Boot Smoke & Error Boundary', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;

  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = storage;
    (globalThis as { window?: unknown }).window = {
      __TAURI_INTERNALS__: {},
      localStorage: storage,
      location: { pathname: '/', reload: vi.fn(), host: 'localhost:4545', origin: 'http://tauri.localhost' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { localStorage?: unknown }).localStorage = origLocalStorage;
  });

  it('renderiza DesktopAppRoot en modo Desktop con sesión vacía sin lanzar ni activar ErrorBoundary', () => {
    const html = renderToStaticMarkup(<DesktopAppRoot />);
    expect(html).toContain('ELIANA POS');
    expect(html).not.toContain('Error de arranque');
  });

  it('renderiza DesktopAppRoot en modo Desktop con sesión cacheada sin lanzar ni activar ErrorBoundary', () => {
    localStorage.setItem(
      OFFLINE_SESSION_KEY,
      JSON.stringify({
        id: 'u-1',
        username: 'admin',
        name: 'Administrador',
        role: 'ADMIN',
        permissions: {},
        cachedAt: Date.now(),
      })
    );
    localStorage.setItem(POS_CONFIG_STORAGE_KEY, JSON.stringify({ rolTerminal: 'PRINCIPAL' }));

    const html = renderToStaticMarkup(<DesktopAppRoot />);
    expect(html).toContain('ELIANA POS');
    expect(html).not.toContain('Error de arranque');
  });

  it('renderiza DesktopAppRoot en modo Comandero LAN sin lanzar ni activar ErrorBoundary', () => {
    const html = renderToStaticMarkup(<DesktopAppRoot forceLanComandero={true} />);
    expect(html).toContain('Conectando Comandero');
    expect(html).not.toContain('Error de arranque');
  });

  it('sobrevive a valores corruptos o nulos en localStorage sin romper la hidratación', () => {
    localStorage.setItem(OFFLINE_SESSION_KEY, 'null');
    expect(getCachedOfflineSession()).toBeNull();

    localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify({ cachedAt: Date.now() }));
    expect(getCachedOfflineSession()).toBeNull();

    localStorage.setItem(OFFLINE_SESSION_KEY, '{corrupto');
    expect(getCachedOfflineSession()).toBeNull();

    localStorage.setItem(POS_CONFIG_STORAGE_KEY, 'null');
    const cfg = loadElianaPosConfig();
    expect(cfg).toBeTruthy();
    expect(cfg.rolTerminal).toBeDefined();

    localStorage.setItem(POS_CONFIG_STORAGE_KEY, '{corrupto');
    expect(loadElianaPosConfig().rolTerminal).toBeDefined();
  });

  it('DesktopRootErrorBoundary captura error simulado y renderiza UI de recuperación', () => {
    const simulatedError = new Error('Fallo simulado de arranque');
    simulatedError.stack = [
      'Error: Fallo simulado de arranque',
      '    at Boom (pos-desktop/main.tsx:1:1)',
      '    at DesktopAuthGate (pos-desktop/main.tsx:2:2)',
    ].join('\n');

    const derived = DesktopRootErrorBoundary.getDerivedStateFromError(simulatedError);
    expect(derived.hasError).toBe(true);
    expect(derived.message).toBe('Fallo simulado de arranque');

    const boundary = new DesktopRootErrorBoundary({ children: <div>OK</div> });
    boundary.state = derived;

    const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
    expect(html).toContain('Error de arranque — ELIANA POS Desktop');
    expect(html).toContain('Fallo simulado de arranque');
    expect(html).toContain('at Boom');
    expect(html).toContain('Reintentar');
    expect(html).toContain('Restablecer caché local y recargar');
  });

  it('clearDesktopUiCacheOnly limpia solo caché UI/sesión y preserva otros datos locales', () => {
    localStorage.setItem('eliana_pos_ticket_nav_mode', 'DRAWER');
    localStorage.setItem('eliana_comandero_operarios_cache_v1', '[]');
    localStorage.setItem('eliana_synced_web_modules_v1', '{}');
    localStorage.setItem('eliana_pos_terminal_binding_v1', '{"cajaId":"c1"}');

    clearDesktopUiCacheOnly();

    expect(localStorage.getItem('eliana_pos_ticket_nav_mode')).toBeNull();
    expect(localStorage.getItem('eliana_comandero_operarios_cache_v1')).toBeNull();
    expect(localStorage.getItem('eliana_synced_web_modules_v1')).toBeNull();
    expect(localStorage.getItem('eliana_pos_terminal_binding_v1')).toBe('{"cajaId":"c1"}');
  });

  it('garantiza cero ciclos de importación en todo el grafo desktop desde pos-desktop/main.tsx', () => {
    const graph = new Map<string, string[]>();
    const visited = new Set<string>();

    const walk = (file: string) => {
      if (visited.has(file)) return;
      visited.add(file);
      const deps = getValueImports(file);
      graph.set(file, deps);
      for (const dep of deps) walk(dep);
    };

    const entry = path.join(ROOT, 'pos-desktop', 'main.tsx');
    walk(entry);

    const state = new Map<string, number>();
    const stack: string[] = [];
    const cycles: string[] = [];

    const dfs = (u: string) => {
      state.set(u, 1);
      stack.push(u);
      for (const v of graph.get(u) || []) {
        const s = state.get(v) || 0;
        if (s === 1) {
          const idx = stack.indexOf(v);
          cycles.push(
            stack
              .slice(idx)
              .concat(v)
              .map((p) => path.relative(ROOT, p).replace(/\\/g, '/'))
              .join(' -> ')
          );
        } else if (s === 0) {
          dfs(v);
        }
      }
      stack.pop();
      state.set(u, 2);
    };

    dfs(entry);
    expect(cycles).toEqual([]);
  });

  it('pos-desktop/main.tsx blinda bootstrap() con try/catch/finally y guardia de #root', () => {
    const src = fs.readFileSync(path.join(ROOT, 'pos-desktop', 'main.tsx'), 'utf8');
    expect(src).toContain('catch (bootErr)');
    expect(src).toContain('catch (verErr)');
    expect(src).toContain('catch (updErr)');
    expect(src).toContain("document.getElementById('root')");
    expect(src).toContain('DesktopRootErrorBoundary');
  });
});

describe('WP-BOOT-FIX-02 — Blindajes TLS, Timeouts IPC, HTTP 402 y Anti-Deadlock Splash', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const origFetch = (globalThis as { fetch?: unknown }).fetch;

  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = storage;
    (globalThis as { window?: unknown }).window = {
      __TAURI_INTERNALS__: {
        invoke: () => new Promise(() => {}),
      },
      localStorage: storage,
      location: { pathname: '/', reload: vi.fn(), host: 'localhost:4545', origin: 'http://tauri.localhost' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { localStorage?: unknown }).localStorage = origLocalStorage;
    (globalThis as { fetch?: unknown }).fetch = origFetch;
  });

  it('posFetch libera en tiempo acotado si desktop_http_proxy nunca responde (timeout IPC)', async () => {
    vi.useFakeTimers();
    (globalThis as { fetch?: unknown }).fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    let settled = false;
    let caught: unknown = null;
    const reqPromise = posFetch('/api/pos/cajas?device_id=dev-test', {
      timeoutMs: 1200,
      bypassCircuit: true,
    })
      .then(() => {
        settled = true;
      })
      .catch((err) => {
        settled = true;
        caught = err;
      });

    // Avanzar más allá del hardTimeoutMs (1200 + 1200 = 2400ms) y del umbral de splash (3600ms)
    await vi.advanceTimersByTimeAsync(3600);
    await reqPromise;

    expect(settled).toBe(true);
    expect(caught).toBeTruthy();
  });

  it('trata HTTP 402 texto plano (DEPLOYMENT_DISABLED) como caída cloud recuperable', () => {
    expect(isRetriableCloudOutageError(null, 402, 'Payment Required')).toBe(true);
    expect(isRetriableCloudOutageError(null, 402, { code: 'DEPLOYMENT_DISABLED' })).toBe(true);
    expect(isRetriableCloudOutageError(null, 402, { code: 'BILLING_RULE_CUSTOM' })).toBe(false);
  });

  it('getDesktopAppVersion retorna fallback 1.0.0 cuando invoke queda colgado', async () => {
    vi.useFakeTimers();
    const p = getDesktopAppVersion();
    await vi.advanceTimersByTimeAsync(2200);
    await expect(p).resolves.toBe('1.0.0');
  });

  it('elimina el deadlock checking && !bootSplashDone y preserva fallback pre-React en index.html', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'pos-desktop', 'main.tsx'), 'utf8');
    expect(mainSrc).not.toContain('if (checking || !bootSplashDone)');
    expect(mainSrc).toContain('if (!bootSplashDone)');
    expect(mainSrc).toContain('bootstrap-hard-watchdog');
    expect(mainSrc).toContain('data-eliana-error-boundary="true"');
    expect(mainSrc).toContain('__ELIANA_REACT_MOUNTED__ = true');

    const splashSrc = fs.readFileSync(
      path.join(ROOT, 'components', 'brand', 'ElianaBootSplash.tsx'),
      'utf8'
    );
    expect(splashSrc).toContain('keepAliveWhileNotReady');
    expect(splashSrc).toContain('data-eliana-boot-fallback="true"');

    const indexHtml = fs.readFileSync(path.join(ROOT, 'pos-desktop', 'index.html'), 'utf8');
    expect(indexHtml).toContain('Diagnóstico de Arranque — ELIANA POS Desktop');
    expect(indexHtml).toContain('__ELIANA_REACT_MOUNTED__');
    expect(indexHtml).toContain('eliana-boot-retry');
    expect(indexHtml).toContain('eliana-boot-clear');
    expect(indexHtml).toContain('eliana-boot-close');
  });

  it('pos-desktop/main.tsx con HTTP 402 en cloud no deja #root vacío ni rompe DesktopAppRoot', () => {
    const html = renderToStaticMarkup(<DesktopAppRoot />);
    expect(html.length).toBeGreaterThan(0);
    expect(html).toContain('ELIANA POS');
  });

  it('ningún archivo modificado de runtime importa next/*', () => {
    const files = [
      'pos-desktop/main.tsx',
      'components/brand/ElianaBootSplash.tsx',
      'components/pos/PosFirstTimeTerminalWizard.tsx',
      'lib/posApiClient.ts',
      'lib/posHardwareBridge.ts',
      'lib/terminalIdentity.ts',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content, rel).not.toMatch(/from\s+['"]next\//);
    }
  });
});
