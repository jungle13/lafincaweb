'use client';

import React, { useEffect, useRef, useState } from 'react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';

interface ElianaBootSplashProps {
  /** Cuando true y haya pasado minDurationMs, se desvanece suavemente para mostrar el login. */
  ready?: boolean;
  /** Tiempo mínimo visible en ms para garantizar percepción clara de la marca al abrir el sistema. */
  minDurationMs?: number;
  /** Tiempo máximo de resguardo (fail-safe) tras el cual siempre finaliza aunque ready tarde. */
  maxWaitMs?: number;
  /** Evita retornar null si el padre aún mantiene montado el splash con ready=false. */
  keepAliveWhileNotReady?: boolean;
  /** Callback opcional cuando finaliza la transición de salida. */
  onFinished?: () => void;
}

export default function ElianaBootSplash({
  ready = true,
  minDurationMs = 950,
  maxWaitMs = 3200,
  keepAliveWhileNotReady = false,
  onFinished,
}: ElianaBootSplashProps) {
  const [minElapsed, setMinElapsed] = useState(false);
  const [forceReady, setForceReady] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [gone, setGone] = useState(false);

  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const fadeStartedRef = useRef(false);
  const finishedFiredRef = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => setMinElapsed(true), minDurationMs);
    return () => clearTimeout(t);
  }, [minDurationMs]);

  useEffect(() => {
    const watchdog = setTimeout(() => setForceReady(true), maxWaitMs);
    return () => clearTimeout(watchdog);
  }, [maxWaitMs]);

  useEffect(() => {
    if ((!ready && !forceReady) || !minElapsed) return;
    if (fadeStartedRef.current) return;
    fadeStartedRef.current = true;
    setFadingOut(true);

    const t = setTimeout(() => {
      setGone(true);
      if (!finishedFiredRef.current) {
        finishedFiredRef.current = true;
        onFinishedRef.current?.();
      }
    }, 320);

    return () => clearTimeout(t);
  }, [ready, forceReady, minElapsed]);

  if (gone) {
    if (keepAliveWhileNotReady && !ready) {
      return (
        <div
          data-eliana-boot-fallback="true"
          className="fixed inset-0 z-[26000] w-screen h-dvh-safe bg-[#FFFFFF] flex flex-col items-center justify-center gap-4 px-8 select-none"
        >
          <ElianaBrandLogo theme="light" size="xl" />
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
            Iniciando interfaz local...
          </p>
        </div>
      );
    }
    return null;
  }

  return (
    <div
      style={{
        opacity: fadingOut ? 0 : 1,
        transition: 'opacity 320ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
      className={`fixed inset-0 z-[26000] w-screen h-dvh-safe bg-[#FFFFFF] flex flex-col items-center justify-center px-8 select-none ${
        fadingOut ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      <ElianaBrandLogo theme="light" size="xl" />
    </div>
  );
}
