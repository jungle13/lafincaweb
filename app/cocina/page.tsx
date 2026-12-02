'use client';

import React, { useCallback, useEffect, useState } from 'react';
import KitchenKanbanBoard from '@/components/cocina/KitchenKanbanBoard';
import type { EstadoCocinaKds, PosOrden } from '@/components/pos/types';

export default function CocinaKanbanPage() {
  const [ordenes, setOrdenes] = useState<PosOrden[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const fetchKds = useCallback(async () => {
    try {
      const res = await fetch('/api/pos/kds', { cache: 'no-store' });
      const data = await res.json();
      if (data?.success) {
        setOrdenes(data.ordenes || []);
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
    setBusy(true);
    try {
      await fetch('/api/pos/kds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orden_id: ordenId, estado_cocina: nextEstado }),
      });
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
