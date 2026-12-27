'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { getTerminalCajaNombre, isTauriDesktop } from '@/lib/empresaConfig';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';
import { getOrCreateDeviceId } from '@/lib/terminalIdentity';

const GESTOR_ALLOWED_PREFIXES = [
  '/',
  '/pos',
  '/libros-apoyo',
  '/compras',
  '/ventas',
  '/proveedores',
  '/catalogo',
  '/productos-venta',
  '/recetas',
  '/costeo-diario',
  '/inventario-consolidado',
  '/auditoria-cocina',
  '/operarios',
];

const OPERATIVO_ALLOWED_PREFIXES = ['/', '/pos', '/libros-apoyo'];

function isPathAllowed(pathname: string, prefixes: string[]): boolean {
  if (pathname === '/') return true;
  return prefixes.some((prefix) => prefix !== '/' && (pathname === prefix || pathname.startsWith(`${prefix}/`)));
}

async function syncTauriShiftFlag(isOpen: boolean) {
  if (!isTauriDesktop()) return;
  try {
    const tauri = (window as unknown as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } } }).__TAURI__;
    if (tauri?.core?.invoke) {
      await tauri.core.invoke('set_open_shift_state', { isOpen });
    }
  } catch {
    // Silencioso en caso de entorno sin Tauri
  }
}

export default function DesktopCloseGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated } = useAuth();

  // 1. Guardia de rutas por rol (OPERATIVO_POS y GESTOR)
  useEffect(() => {
    if (!isAuthenticated || !user || !pathname) return;
    if (hasFullSuiteAccess(user)) return;

    const allowed = user.role === 'OPERATIVO_POS' ? OPERATIVO_ALLOWED_PREFIXES : GESTOR_ALLOWED_PREFIXES;
    if (!isPathAllowed(pathname, allowed)) {
      router.replace('/');
    }
  }, [isAuthenticated, user, pathname, router]);

  // 2. Sincronizar estado de turno abierto del equipo actual con Tauri Rust + beforeunload
  useEffect(() => {
    if (!isAuthenticated) {
      void syncTauriShiftFlag(false);
      return;
    }

    let shiftOpenRef = false;
    let active = true;
    const isPosOrComanderoRoute = Boolean(
      pathname?.startsWith('/pos') || pathname?.startsWith('/comandero')
    );

    const getTauriWindowLabel = (): string => {
      if (typeof window === 'undefined') return 'main';
      const w = window as unknown as {
        __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
        __TAURI__?: { window?: { getCurrentWindow?: () => { label?: string } } };
      };
      return (
        w.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ||
        w.__TAURI__?.window?.getCurrentWindow?.()?.label ||
        'main'
      );
    };

    const shouldPollShiftHttp =
      isTauriDesktop() &&
      !isPosOrComanderoRoute &&
      !getTauriWindowLabel().startsWith('suite_');

    const checkShift = async () => {
      if (!shouldPollShiftHttp) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const caja = getTerminalCajaNombre();
      // 1. Intentar primero LanStore local :4545 ($0 invocaciones Cloud)
      try {
        const lanCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const lanTimer = lanCtrl ? setTimeout(() => lanCtrl.abort(), 1200) : null;
        const lanRes = await fetch(
          `http://127.0.0.1:4545/lan/state?caja=${encodeURIComponent(caja)}`,
          { cache: 'no-store', signal: lanCtrl?.signal }
        ).finally(() => {
          if (lanTimer) clearTimeout(lanTimer);
        });
        if (lanRes.ok && active) {
          const lanData = await lanRes.json();
          const open = Boolean(lanData?.sesionActiva && lanData.sesionActiva.estado === 'ABIERTA');
          shiftOpenRef = open;
          await syncTauriShiftFlag(open);
          return;
        }
      } catch {
        // Fallback a Cloud si :4545 no responde
      }

      try {
        const fecha = getColombiaDateStr();
        const deviceId = getOrCreateDeviceId();
        const res = await fetch(
          `/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(caja)}&scope=live&device_id=${encodeURIComponent(deviceId)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || !active) return;
        const data = await res.json();
        const open = Boolean(data?.sesionActiva && data.sesionActiva.estado === 'ABIERTA');
        shiftOpenRef = open;
        await syncTauriShiftFlag(open);
      } catch {
        // Ignorar error de red transitorio
      }
    };

    let interval: ReturnType<typeof setInterval> | null = null;
    if (shouldPollShiftHttp) {
      void checkShift();
      interval = setInterval(checkShift, 120_000);
    }

    const handleShiftEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ isOpen: boolean }>;
      const open = Boolean(custom?.detail?.isOpen);
      shiftOpenRef = open;
      void syncTauriShiftFlag(open);
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (shiftOpenRef) {
        e.preventDefault();
        e.returnValue = 'Tienes un turno de caja abierto en este equipo. Debes realizar cierre parcial o total antes de salir.';
      }
    };

    window.addEventListener('eliana-shift-state-changed', handleShiftEvent);
    window.addEventListener('beforeunload', handleBeforeUnload);

    // 3. Escuchar evento nativo de cierre de ventana Tauri ("eliana-close-requested")
    let unlistenFn: (() => void) | null = null;
    if (isTauriDesktop()) {
      const tauri = (window as unknown as {
        __TAURI__?: {
          event?: {
            listen?: (event: string, cb: () => void) => Promise<() => void>;
          };
        };
      }).__TAURI__;
      if (tauri?.event?.listen) {
        tauri.event
          .listen('eliana-close-requested', () => {
            router.push('/pos?tab=CORTE&forceClose=1');
          })
          .then((unlisten) => {
            unlistenFn = unlisten;
          })
          .catch(() => {});
      }
    }

    return () => {
      active = false;
      if (interval) clearInterval(interval);
      window.removeEventListener('eliana-shift-state-changed', handleShiftEvent);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (unlistenFn) unlistenFn();
    };
  }, [isAuthenticated, pathname, router]);

  return null;
}
