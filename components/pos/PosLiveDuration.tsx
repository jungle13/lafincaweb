'use client';

import React, { useEffect, useState } from 'react';
import { formatDurationHMS } from '@/lib/empresaConfig';

interface PosLiveDurationProps {
  sinceIso: string | number | null | undefined;
  className?: string;
}

/**
 * Componente aislado para cronómetros en vivo (turno y mesas).
 * Evita re-renderizar todo PosAppShell cada 1 segundo.
 */
const PosLiveDuration = React.memo(function PosLiveDuration({
  sinceIso,
  className = '',
}: PosLiveDurationProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!sinceIso) return;
    const t = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(t);
  }, [sinceIso]);

  if (!sinceIso) return <span className={className}>00:00:00</span>;
  const isoStr = typeof sinceIso === 'number' ? new Date(sinceIso).toISOString() : sinceIso;
  return <span className={className}>{formatDurationHMS(isoStr, nowMs)}</span>;
});

export default PosLiveDuration;
