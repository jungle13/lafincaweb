'use client';

import React, { useEffect, useRef, useState } from 'react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  computeUpdateProgressPercent,
  PosUpdateActionButton,
} from '@/components/pos/PosGlobalUpdateBanner';

interface ElianaBrandStandbyScreenProps {
  /** Tema inicial al entrar en descanso (por defecto alterna desde 'LIGHT' cada 2 min). */
  initialMode?: 'LIGHT' | 'DARK';
  /** Intervalo de transición prender/apagar luz en ms (por defecto 120_000 = 2 minutos). */
  intervalMs?: number;
  /** Callback al presionar cualquier tecla, hacer clic o tocar la pantalla. */
  onWake: () => void;
  /** Etiqueta discreta opcional (ej. nombre de terminal). */
  terminalLabel?: string;
  /** Slot opcional superior (por defecto muestra PosUpdateActionButton si hay actualización). */
  topSlot?: React.ReactNode;
  hasPendingUpdate?: boolean;
  targetUpdateVersion?: string | null;
  installingUpdate?: boolean;
  updateProgress?: { downloaded: number; total: number | null; phase?: string } | number | null;
  updateError?: string | null;
  onInstallAndRestart?: () => void;
}

export default function ElianaBrandStandbyScreen({
  initialMode = 'LIGHT',
  intervalMs = 120_000,
  onWake,
  terminalLabel,
  topSlot,
  hasPendingUpdate = false,
  targetUpdateVersion = null,
  installingUpdate = false,
  updateProgress = null,
  updateError = null,
  onInstallAndRestart,
}: ElianaBrandStandbyScreenProps) {
  const [mode, setMode] = useState<'LIGHT' | 'DARK'>(initialMode);
  const [lampPulse, setLampPulse] = useState<'ON' | 'OFF' | null>(null);
  const mountedAtRef = useRef<number>(Date.now());
  const wokenRef = useRef(false);

  // Alternar cada 2 minutos entre claro (#FFFFFF) y oscuro (#0E244D) con efecto prender/apagar luz
  useEffect(() => {
    const timer = setInterval(() => {
      setMode((prev) => {
        const next = prev === 'LIGHT' ? 'DARK' : 'LIGHT';
        setLampPulse(next === 'LIGHT' ? 'ON' : 'OFF');
        return next;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);

  useEffect(() => {
    if (!lampPulse) return;
    const t = setTimeout(() => setLampPulse(null), 950);
    return () => clearTimeout(t);
  }, [lampPulse]);

  // Despertar con cualquier tecla, clic o toque (con grace period de 400ms y filtro anti-rebote)
  useEffect(() => {
    mountedAtRef.current = Date.now();
    wokenRef.current = false;

    const triggerWake = () => {
      if (wokenRef.current) return;
      if (Date.now() - mountedAtRef.current < 400) return;
      wokenRef.current = true;
      onWake();
    };

    const isNoWakeTarget = (target: EventTarget | null): boolean => {
      if (!target || typeof (target as Element).closest !== 'function') return false;
      return Boolean((target as Element).closest('[data-eliana-no-wake="true"]'));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'Alt' || e.key === 'Control' || e.key === 'Shift' || e.key === 'Meta') return;
      if (isNoWakeTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      triggerWake();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (isNoWakeTarget(e.target)) return;
      triggerWake();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onWake]);

  const isLight = mode === 'LIGHT';

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Pantalla de descanso ELIANA POS. Presiona cualquier tecla o toca para iniciar sesión."
      style={{
        backgroundColor: isLight ? '#FFFFFF' : '#0E244D',
        transition: 'background-color 850ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
      className="fixed inset-0 z-[25000] w-screen h-dvh-safe flex flex-col items-center justify-center overflow-hidden select-none cursor-pointer"
    >
      {(topSlot || hasPendingUpdate || installingUpdate || updateError) && (
        <div
          data-eliana-no-wake="true"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed top-3 right-3 z-[25010] flex items-center gap-2"
        >
          {topSlot || (
            <PosUpdateActionButton
              available={hasPendingUpdate}
              targetVersion={targetUpdateVersion}
              installing={installingUpdate}
              progress={
                typeof updateProgress === 'number'
                  ? updateProgress
                  : computeUpdateProgressPercent(updateProgress)
              }
              error={updateError}
              onTriggerUpdate={onInstallAndRestart}
              compact
            />
          )}
        </div>
      )}

      {/* Halo de transición al encender / apagar la luz */}
      <div
        aria-hidden="true"
        style={{
          background:
            lampPulse === 'ON'
              ? 'radial-gradient(circle at center, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0) 70%)'
              : lampPulse === 'OFF'
                ? 'radial-gradient(circle at center, rgba(14,36,77,0.92) 0%, rgba(14,36,77,0) 72%)'
                : 'none',
          opacity: lampPulse ? 1 : 0,
          transform: lampPulse ? 'scale(1.15)' : 'scale(0.85)',
          transition: 'opacity 850ms ease, transform 850ms ease',
        }}
        className="pointer-events-none absolute inset-0"
      />

      {/* Cross-fade sincronizado entre logo oscuro (sobre claro) y logo blanco (sobre oscuro) */}
      <div className="relative flex items-center justify-center px-8">
        <div
          style={{
            opacity: isLight ? 1 : 0,
            transform: isLight ? 'scale(1)' : 'scale(0.96)',
            transition: 'opacity 850ms cubic-bezier(0.4, 0, 0.2, 1), transform 850ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
          className="flex items-center justify-center"
        >
          <ElianaBrandLogo theme="light" size="xl" />
        </div>
        <div
          style={{
            opacity: isLight ? 0 : 1,
            transform: isLight ? 'scale(0.96)' : 'scale(1)',
            transition: 'opacity 850ms cubic-bezier(0.4, 0, 0.2, 1), transform 850ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
          className="absolute inset-0 flex items-center justify-center"
        >
          <ElianaBrandLogo theme="dark" size="xl" />
        </div>
      </div>

      {/* Indicación minimalista inferior */}
      <div
        style={{
          color: isLight ? 'rgba(14, 36, 77, 0.42)' : 'rgba(255, 255, 255, 0.48)',
          transition: 'color 850ms ease',
        }}
        className="fixed bottom-6 inset-x-0 text-center px-4 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.16em]"
      >
        {terminalLabel ? `${terminalLabel} · ` : ''}
        Presiona cualquier tecla o toca la pantalla para ingresar
      </div>
    </div>
  );
}
