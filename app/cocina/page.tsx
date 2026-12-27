'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import KitchenKanbanBoard, {
  mergeKdsOrdenesWithPendingLocks,
  type PendingKdsMove,
} from '@/components/cocina/KitchenKanbanBoard';
import type { EstadoCocinaKds, PosOrden } from '@/components/pos/types';
import { posFetch } from '@/lib/posApiClient';
import { loadElianaPosConfig } from '@/lib/posConfig';
import { lanGetState } from '@/lib/posHardwareBridge';
import { shouldRunFocusRefresh } from '@/lib/posCloudPollingPolicy';

function filterKdsOrdenesFromSnapshot(rawOrdenes: unknown[]): PosOrden[] {
  return (rawOrdenes as PosOrden[])
    .filter((o) => {
      const estado = String(o?.estado || '').toUpperCase();
      const kds = String(o?.estado_cocina || '').toUpperCase();
      return estado !== 'ANULADA' && ['NUEVO', 'PREPARANDO', 'LISTO', 'ENTREGADO'].includes(kds);
    })
    .map((o) => ({
      ...o,
      items: (o.items || []).filter(
        (it) =>
          it.estado_comanda === 'COMANDADO' ||
          it.estado_kds === 'CANCELADO' ||
          (it.estado_comanda === 'ANULADO' && Boolean(it.comandado_at))
      ),
    }))
    .filter((o) => Array.isArray(o.items) && o.items.length > 0);
}

function resolveCocinaLanHost(): string {
  if (typeof window !== 'undefined' && window.location.port === '4545') {
    return window.location.host;
  }
  const cfg = loadElianaPosConfig();
  const configured = String(cfg.ipCajaPrincipal || '').trim();
  if (!configured) return '';
  return configured.includes(':') ? configured : `${configured}:4545`;
}

export default function CocinaKanbanPage() {
  const [ordenes, setOrdenes] = useState<PosOrden[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const pendingKdsMovesRef = useRef<Record<string, PendingKdsMove>>({});
  const lastFetchAtRef = useRef<number>(0);

  const fetchKds = useCallback(async () => {
    lastFetchAtRef.current = Date.now();
    // 1. Intentar primero LAN :4545 ($0 invocaciones Cloud)
    const lanHost = resolveCocinaLanHost();
    if (lanHost) {
      try {
        const lanState = await lanGetState(lanHost, 'KDS');
        if (lanState && Array.isArray(lanState.ordenes)) {
          const filtered = filterKdsOrdenesFromSnapshot(lanState.ordenes);
          setOrdenes(mergeKdsOrdenesWithPendingLocks(filtered, pendingKdsMovesRef.current));
          return;
        }
      } catch {
        // fallback a Cloud
      }
    }

    // 2. Fallback Cloud con ETag 304
    try {
      const res = await posFetch('/api/pos/kds', { useEtagCache: true, timeoutMs: 5000 });
      if (!res.ok) return;
      if (res.headers.get('X-Eliana-From-Etag-304') === '1') return;
      const data = await res.json();
      if (data?.success) {
        setOrdenes(mergeKdsOrdenesWithPendingLocks(data.ordenes || [], pendingKdsMovesRef.current));
      }
    } catch {
      // keep existing
    }
  }, []);

  useEffect(() => {
    void fetchKds();
    const poll = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void fetchKds();
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!shouldRunFocusRefresh(lastFetchAtRef.current, Date.now(), 5_000)) return;
      void fetchKds();
    };
    document.addEventListener('visibilitychange', onVisible);
    const clock = setInterval(() => setNowMs(Date.now()), 5000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchKds]);

  const handleMoveEstado = async (ordenId: string, nextEstado: EstadoCocinaKds) => {
    // 1. Actualización optimista instantánea + bloqueo anti-rebote frente al polling
    pendingKdsMovesRef.current[ordenId] = {
      estado: nextEstado,
      expiresAt: Date.now() + 8000,
    };
    setOrdenes((prev) =>
      prev.map((o) =>
        o.id === ordenId
          ? { ...o, estado_cocina: nextEstado, cocina_updated_at: new Date().toISOString() }
          : o
      )
    );
    setBusy(true);
    try {
      const res = await fetch('/api/pos/kds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orden_id: ordenId, estado_cocina: nextEstado }),
      });
      if (!res.ok) {
        delete pendingKdsMovesRef.current[ordenId];
      }
      await fetchKds();
    } catch {
      delete pendingKdsMovesRef.current[ordenId];
      await fetchKds();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-white">
      <KitchenKanbanBoard
        ordenes={ordenes}
        nowMs={nowMs}
        busy={busy}
        onMoveEstado={handleMoveEstado}
        onRefresh={() => void fetchKds()}
      />
    </div>
  );
}
