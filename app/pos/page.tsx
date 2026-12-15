'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { canUserAccessHub } from '@/lib/rbacPermissions';
import PosAppShell from '@/components/pos/PosAppShell';

export default function ElianaPosWebPage() {
  const router = useRouter();
  const { user, logout } = useAuth();

  return (
    <PosAppShell
      user={user}
      onNavigateDashboard={() =>
        canUserAccessHub(user)
          ? router.push('/')
          : void logout().finally(() => router.replace('/?standby=1'))
      }
      onDesktopLogout={() => void logout().finally(() => router.replace('/?standby=1'))}
      isStandaloneDesktop={false}
    />
  );
}
