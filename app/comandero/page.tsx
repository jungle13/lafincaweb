'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import PosAppShell from '@/components/pos/PosAppShell';
import { loadElianaPosConfig, saveElianaPosConfig } from '@/lib/posConfig';

export default function ComanderoMovilPage() {
  const router = useRouter();
  const { user } = useAuth();

  useEffect(() => {
    const cfg = loadElianaPosConfig();
    if (cfg.rolTerminal !== 'COMANDERO') {
      saveElianaPosConfig({ ...cfg, rolTerminal: 'COMANDERO' });
    }
  }, []);

  return (
    <PosAppShell
      user={user}
      onNavigateDashboard={() => router.push('/')}
      isStandaloneDesktop={false}
      initialTab="MESAS"
    />
  );
}
