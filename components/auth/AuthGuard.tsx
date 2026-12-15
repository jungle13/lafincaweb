'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { canUserAccessHub, canUserAccessPath } from '@/lib/rbacPermissions';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import LoginForm from './LoginForm';

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, isLoading } = useAuth();
  const [standbyWake, setStandbyWake] = useState(false);
  const [hasStandbyParam, setHasStandbyParam] = useState(false);
  const [bootDone, setBootDone] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('standby') === '1') {
      setHasStandbyParam(true);
      setStandbyWake(false);
    }
  }, [pathname, isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && user && !canUserAccessHub(user) && (pathname === '/' || !pathname)) {
      router.replace('/pos');
    }
  }, [isAuthenticated, user, pathname, router]);

  // El Portal Cajero (/libros-apoyo/acceso y /libros-apoyo/cajero) es una interfaz hermética
  // con autenticación propia de PIN para cajeros, no debe requerir login administrativo.
  const isCajeroRoute =
    pathname?.startsWith('/libros-apoyo/acceso') ||
    pathname?.startsWith('/libros-apoyo/cajero');

  if (isCajeroRoute) {
    return <>{children}</>;
  }

  if (isLoading || (!isAuthenticated && !hasStandbyParam && !bootDone)) {
    return (
      <ElianaBootSplash
        ready={!isLoading}
        minDurationMs={800}
        onFinished={() => setBootDone(true)}
      />
    );
  }

  if (!isAuthenticated) {
    if (hasStandbyParam && !standbyWake) {
      return (
        <ElianaBrandStandbyScreen
          onWake={() => {
            setStandbyWake(true);
            setHasStandbyParam(false);
            router.replace(pathname || '/');
          }}
        />
      );
    }
    return <LoginForm />;
  }

  const currentPath = pathname || '/';
  if (currentPath === '/' && !canUserAccessHub(user)) {
    return null;
  }
  if (!canUserAccessPath(user, currentPath)) {
    const canHub = canUserAccessHub(user);
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E4E4E7] p-6 text-center space-y-3">
          <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#BE123C]">
            ACCESO RESTRINGIDO POR CARGO
          </div>
          <h2 className="text-base font-bold text-[#111111]">
            No tienes permisos para acceder a este módulo
          </h2>
          <p className="text-xs text-[#52525B]">
            Tu usuario <span className="font-mono font-bold">@{user?.username}</span> ({user?.cargo || user?.role}) no tiene habilitada la ruta <span className="font-mono">{currentPath}</span>.
          </p>
          <div className="pt-2">
            <Link
              href={canHub ? '/' : '/pos'}
              className="inline-flex items-center justify-center px-4 h-10 bg-[#111111] text-white font-mono text-xs font-bold uppercase tracking-[0.08em]"
            >
              {canHub ? 'Volver al Hub Principal' : 'Ir a Caja POS'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
