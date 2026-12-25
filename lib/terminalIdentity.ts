import { isTauriDesktop } from './empresaConfig';

const DEVICE_ID_KEY = 'eliana_pos_device_id';
const TERMINAL_CAJA_KEY = 'eliana_pos_terminal_caja';
const TERMINAL_BINDING_CACHE_KEY = 'eliana_pos_terminal_binding_v1';

export type TerminalRoleKind = 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';

export interface TerminalBindingCache {
  deviceId: string;
  cajaId: string;
  cajaNombre: string;
  rolTerminal: TerminalRoleKind;
  esPrincipal: boolean;
  ipCajaPrincipal: string;
  deviceToken?: string;
  pairedAt: string;
}

function getTauriInvoke():
  | (<T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>)
  | null {
  if (typeof window === 'undefined' || !isTauriDesktop()) return null;
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
    __TAURI_INTERNALS__?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  };
  return w.__TAURI__?.core?.invoke || w.__TAURI_INTERNALS__?.invoke || null;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `pc-${Date.now()}`;
  }
}

async function withInvokeTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => reject(new Error(`Timeout IPC ${label} (${ms}ms)`)), ms);
      }),
    ]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export async function getLocalIpAddress(): Promise<string> {
  if (typeof window === 'undefined') return '';
  const invokeFn = getTauriInvoke();
  if (invokeFn) {
    try {
      const ip = await withInvokeTimeout(invokeFn<string>('get_local_ip'), 1500, 'get_local_ip');
      if (ip) return String(ip).trim();
    } catch {
      // Silencioso
    }
  }
  return 'WEB';
}

export function setBoundTerminalCajaNombre(nombre: string) {
  if (typeof window === 'undefined' || !nombre) return;
  try {
    localStorage.setItem(TERMINAL_CAJA_KEY, nombre);
  } catch {
    // ignore
  }
}

export function loadTerminalBindingSync(): TerminalBindingCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TERMINAL_BINDING_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TerminalBindingCache>;
    if (!parsed?.cajaId || !parsed?.cajaNombre || !parsed?.rolTerminal) return null;
    return {
      deviceId: String(parsed.deviceId || getOrCreateDeviceId()),
      cajaId: String(parsed.cajaId),
      cajaNombre: String(parsed.cajaNombre),
      rolTerminal: parsed.rolTerminal,
      esPrincipal: Boolean(parsed.esPrincipal),
      ipCajaPrincipal: String(parsed.ipCajaPrincipal || '127.0.0.1:4545'),
      deviceToken: parsed.deviceToken ? String(parsed.deviceToken) : undefined,
      pairedAt: String(parsed.pairedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export async function loadTerminalBinding(): Promise<TerminalBindingCache | null> {
  const fromLs = loadTerminalBindingSync();
  if (fromLs) return fromLs;
  const invokeFn = getTauriInvoke();
  if (!invokeFn) return null;
  try {
    const raw = await withInvokeTimeout(
      invokeFn<string>('load_terminal_binding_disk'),
      2000,
      'load_terminal_binding_disk'
    );
    if (!raw || !raw.trim()) return null;
    const parsed = JSON.parse(raw) as TerminalBindingCache;
    if (!parsed?.cajaId || !parsed?.cajaNombre) return null;
    try {
      localStorage.setItem(TERMINAL_BINDING_CACHE_KEY, JSON.stringify(parsed));
      if (parsed.deviceId) localStorage.setItem(DEVICE_ID_KEY, parsed.deviceId);
      localStorage.setItem(TERMINAL_CAJA_KEY, parsed.cajaNombre);
    } catch {
      // ignore
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveTerminalBinding(binding: TerminalBindingCache): Promise<void> {
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify(binding);
  try {
    localStorage.setItem(TERMINAL_BINDING_CACHE_KEY, payload);
    localStorage.setItem(DEVICE_ID_KEY, binding.deviceId);
    localStorage.setItem(TERMINAL_CAJA_KEY, binding.cajaNombre);
  } catch {
    // ignore
  }
  const invokeFn = getTauriInvoke();
  if (invokeFn) {
    try {
      await invokeFn('save_terminal_binding_disk', { bindingJson: payload });
    } catch {
      // ignore
    }
  }
}

export async function clearTerminalBinding(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(TERMINAL_BINDING_CACHE_KEY);
    localStorage.removeItem(TERMINAL_CAJA_KEY);
    localStorage.removeItem('eliana_pos_bound_caja_v1');
  } catch {
    // ignore
  }
  const invokeFn = getTauriInvoke();
  if (invokeFn) {
    try {
      await invokeFn('clear_terminal_binding_disk');
    } catch {
      // ignore
    }
  }
}
