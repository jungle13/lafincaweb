'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import KitchenKanbanBoard, {
  mergeKdsOrdenesWithPendingLocks,
  type PendingKdsMove,
} from '@/components/cocina/KitchenKanbanBoard';
import type { EstadoCocinaKds, PosOrden } from '@/components/pos/types';

export default function CocinaKanbanPage() {
  const [ordenes, setOrdenes] = useState<PosOrden[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const pendingKdsMovesRef = useRef<Record<string, PendingKdsMove>>({});

  const fetchKds = useCallback(async () => {
    try {
      const res = await fetch('/api/pos/kds', { cache: 'no-store' });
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
    const poll = setInterval(() => void fetchKds(), 2000);
    const clock = setInterval(() => setNowMs(Date.now()), 5000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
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
