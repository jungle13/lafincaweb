'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Lock, Maximize2, Minimize2, Moon, Power, Settings, Sun } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  authenticateComanderoByFourDigitPin,
  type ComanderoCloudBridgeAuthConfig,
} from '@/lib/posApiClient';
import type { DesktopUpdateProgress } from '@/lib/posHardwareBridge';
import type { OperarioPos } from './types';

interface PosWaiterPinGateProps {
  terminalNombre: string;
  operarios: OperarioPos[];
  requierePin?: boolean;
  isOnline: boolean;
  lanConnected: boolean;
  lanHost?: string | null;
  lanPort?: number;
  lanKey?: string | null;
  cloudBridgeConfig?: ComanderoCloudBridgeAuthConfig | null;
  pauseKeyboardCapture?: boolean;
  isStandaloneDesktop?: boolean;
  themeMode?: 'LIGHT' | 'DARK';
  scalePct?: number;
  isAutoScale?: boolean;
  hasPendingUpdate?: boolean;
  targetUpdateVersion?: string | null;
  installingUpdate?: boolean;
  updateProgress?: DesktopUpdateProgress | null;
  onInstallAndRestart?: () => void;
  onAdjustScale?: (deltaSteps: number | 'AUTO') => void;
  onToggleFullscreen?: () => void;
  onToggleTheme?: () => void;
  onMinimizeDesktop?: () => void;
  onCloseDesktop?: () => void;
  onOpenSettingsAdmin: () => void;
  onAuthenticated?: (waiter: OperarioPos) => void;
  onSelectWaiter?: (waiter: OperarioPos) => void;
}

const PIN_LENGTH = 4;

function formatPinAuthError(code: string, fallback?: string): string {
  switch (code) {
    case 'AMBIGUOUS_PIN':
      return 'PIN duplicado en el sistema. Pide al Administrador asignar un PIN único.';
    case 'INSUFFICIENT_PERMISSIONS':
      return 'Este usuario no tiene permiso para Comanderas.';
    case 'INVALID_PIN':
      return 'PIN incorrecto';
    default:
      return fallback || 'No se pudo validar el PIN. Intenta de nuevo.';
  }
}

export default function PosWaiterPinGate({
  terminalNombre,
  operarios,
  isOnline,
  lanConnected,
  lanHost = null,
  lanPort = 4545,
  lanKey = null,
  cloudBridgeConfig = null,
  pauseKeyboardCapture = false,
  isStandaloneDesktop = false,
  themeMode = 'LIGHT',
  scalePct = 100,
  isAutoScale = true,
  hasPendingUpdate = false,
  targetUpdateVersion = null,
  installingUpdate = false,
  updateProgress = null,
  onInstallAndRestart,
  onAdjustScale,
  onToggleFullscreen,
  onToggleTheme,
  onMinimizeDesktop,
  onCloseDesktop,
  onOpenSettingsAdmin,
  onAuthenticated,
  onSelectWaiter,
}: PosWaiterPinGateProps) {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const verifyingRef = useRef(false);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emitAuthenticated = useCallback(
    (waiter: OperarioPos) => {
      if (onAuthenticated) {
        onAuthenticated(waiter);
      } else {
        onSelectWaiter?.(waiter);
      }
    },
    [onAuthenticated, onSelectWaiter]
  );

  const focusPinInput = useCallback(() => {
    if (pauseKeyboardCapture) return;
    pinInputRef.current?.focus();
  }, [pauseKeyboardCapture]);

  useEffect(() => {
    if (!pauseKeyboardCapture) {
      const id = setTimeout(() => pinInputRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [pauseKeyboardCapture]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) {
        clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
    };
  }, []);

  const runPinVerification = useCallback(
    async (rawPin: string) => {
      const cleanPin = rawPin.replace(/\D/g, '').slice(0, PIN_LENGTH);
      if (cleanPin.length !== PIN_LENGTH || verifyingRef.current) return;

      if (clearTimerRef.current) {
        clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }

      verifyingRef.current = true;
      setVerifying(true);
      setPinError(null);
      try {
        const res = await authenticateComanderoByFourDigitPin<OperarioPos>({
          pin: cleanPin,
          operarios,
          lanHost,
          lanPort,
          lanKey,
          cloudBridgeConfig,
        });
        if (res.ok) {
          setPinError(null);
          setPinInput('');
          emitAuthenticated(res.waiter);
          return;
        }
        setPinError(formatPinAuthError(res.code, res.error));
        setPinInput('');
        clearTimerRef.current = setTimeout(() => {
          clearTimerRef.current = null;
          focusPinInput();
        }, 40);
      } catch {
        setPinError('No se pudo verificar el PIN. Intenta de nuevo.');
        setPinInput('');
        focusPinInput();
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [operarios, lanHost, lanPort, lanKey, cloudBridgeConfig, emitAuthenticated, focusPinInput]
  );

  const handleDigitAction = useCallback(
    (key: string) => {
      if (verifyingRef.current || pauseKeyboardCapture) return;
      setPinError(null);
      if (key === 'LIMPIAR') {
        setPinInput('');
        focusPinInput();
        return;
      }
      if (key === 'BORRAR') {
        setPinInput((p) => p.slice(0, -1));
        focusPinInput();
        return;
      }
      if (!/^\d$/.test(key)) return;
      setPinInput((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + key;
        if (next.length === PIN_LENGTH) {
          void runPinVerification(next);
        }
        return next;
      });
      focusPinInput();
    },
    [pauseKeyboardCapture, focusPinInput, runPinVerification]
  );

  useEffect(() => {
    if (pauseKeyboardCapture) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const isPinInput = target === pinInputRef.current;
      const isOtherEditable =
        target &&
        !isPinInput &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isOtherEditable) return;

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigitAction(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleDigitAction('BORRAR');
      } else if (e.key === 'Delete' || e.key === 'Escape') {
        e.preventDefault();
        handleDigitAction('LIMPIAR');
      } else if (e.key === 'Enter') {
        if (pinInput.length === PIN_LENGTH) {
          e.preventDefault();
          void runPinVerification(pinInput);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pauseKeyboardCapture, handleDigitAction, pinInput, runPinVerification]);

  return (
    <div
      data-pos-theme={themeMode}
      onClick={focusPinInput}
      className="eliana-pos-editorial fixed inset-0 z-[10000] w-full h-dvh-safe bg-zinc-100 flex items-center justify-center p-3 sm:p-4 overflow-y-auto safe-area-pb select-none"
    >
      <div className="bg-white border border-zinc-300 max-w-xl w-full p-4 sm:p-6 space-y-5 my-auto">
        {/* Cabecera */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-start sm:items-center justify-between gap-2 border-b border-zinc-200 pb-3"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
              <span className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase bg-sky-100 text-sky-900 border border-sky-300">
                Comandero de Salón · Pedidos
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 flex items-center gap-1.5 flex-wrap">
              <span>
                Terminal: <b>{terminalNombre}</b>
              </span>
              <span>·</span>
              <span
                className={
                  isOnline || lanConnected
                    ? 'text-emerald-700 font-semibold'
                    : 'text-amber-700 font-semibold'
                }
              >
                {isOnline
                  ? 'En línea (Nube)'
                  : lanConnected
                    ? 'Conectado a Principal (LAN)'
                    : 'Modo Local'}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {hasPendingUpdate && onInstallAndRestart && (
              <button
                type="button"
                disabled={installingUpdate}
                onClick={onInstallAndRestart}
                title={`Actualizar a versión ${targetUpdateVersion || 'nueva'}`}
                className="px-2.5 h-7 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
              >
                {installingUpdate
                  ? updateProgress?.phase === 'INSTALLING'
                    ? 'Instalando...'
                    : 'Descargando...'
                  : `Actualizar${targetUpdateVersion ? ` v${targetUpdateVersion}` : ''}`}
              </button>
            )}
            {onAdjustScale && (
              <div className="flex items-center border border-zinc-300 bg-white divide-x divide-zinc-300">
                <button
                  type="button"
                  onClick={() => onAdjustScale(-1)}
                  title="Reducir tamaño (Ctrl + -)"
                  className="w-7 h-7 flex items-center justify-center text-xs font-bold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => onAdjustScale('AUTO')}
                  title="Tamaño automático (Ctrl + 0)"
                  className="px-2 h-7 flex items-center justify-center font-mono text-[10px] font-bold text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                >
                  {isAutoScale ? `Auto ${scalePct}%` : `${scalePct}%`}
                </button>
                <button
                  type="button"
                  onClick={() => onAdjustScale(1)}
                  title="Aumentar tamaño (Ctrl + +)"
                  className="w-7 h-7 flex items-center justify-center text-xs font-bold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                >
                  +
                </button>
              </div>
            )}
            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                title="Pantalla Completa"
                className="p-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettingsAdmin}
              title="Configurar Terminal (Solo Admin)"
              className="p-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                title={themeMode === 'DARK' ? 'Modo Claro' : 'Modo Oscuro'}
                className="p-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 cursor-pointer"
              >
                {themeMode === 'DARK' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            {isStandaloneDesktop && onMinimizeDesktop && (
              <button
                type="button"
                onClick={onMinimizeDesktop}
                title="Minimizar ventana"
                className="p-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-600 cursor-pointer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            )}
            {isStandaloneDesktop && onCloseDesktop && (
              <button
                type="button"
                onClick={onCloseDesktop}
                title="Cerrar aplicación"
                className="p-1.5 border border-red-200 bg-white hover:bg-red-50 text-red-600 cursor-pointer"
              >
                <Power className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Panel minimalista de PIN de 4 dígitos */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pinInput.length === PIN_LENGTH) {
              void runPinVerification(pinInput);
            }
          }}
          className="space-y-4 max-w-sm mx-auto py-1"
        >
          <div className="text-center space-y-1">
            <div className="inline-flex items-center justify-center gap-2 text-xs font-mono font-bold text-zinc-800 uppercase tracking-[0.08em]">
              <Lock className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Ingreso por PIN</span>
            </div>
            <p className="text-[11px] text-zinc-500">
              Digita tu PIN de 4 dígitos para identificarte automáticamente
            </p>
          </div>

          <input
            ref={pinInputRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus={!pauseKeyboardCapture}
            aria-label="PIN de 4 dígitos"
            value={pinInput}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
              setPinError(null);
              setPinInput(digits);
              if (digits.length === PIN_LENGTH && !verifyingRef.current) {
                void runPinVerification(digits);
              }
            }}
            className="sr-only"
          />

          <div
            onClick={focusPinInput}
            className="py-1.5 flex items-center justify-center gap-3 cursor-text"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                data-testid={`waiter-pin-slot-${idx}`}
                className={`w-12 h-14 border flex items-center justify-center font-mono text-2xl font-black transition-colors ${
                  pinInput.length > idx
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-zinc-50 text-zinc-400 border-zinc-300'
                }`}
              >
                {pinInput.length > idx ? '•' : ''}
              </div>
            ))}
          </div>

          {verifying && (
            <div className="flex items-center justify-center gap-2 text-xs font-mono font-bold text-zinc-600">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              <span>Validando PIN...</span>
            </div>
          )}

          {pinError && (
            <div
              role="alert"
              className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-3 py-2 text-center"
            >
              {pinError}
            </div>
          )}

          {/* Teclado numérico táctil siempre visible (PC táctil, tablet y móvil) */}
          <div className="grid grid-cols-3 border-t border-l border-zinc-300">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LIMPIAR', '0', 'BORRAR'].map((k) => (
              <button
                key={k}
                type="button"
                disabled={verifying}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDigitAction(k);
                }}
                className="h-12 border-r border-b border-zinc-300 bg-zinc-50 hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-50 font-mono text-sm font-bold text-zinc-900 cursor-pointer"
              >
                {k === 'LIMPIAR' || k === 'BORRAR' ? (
                  <span className="text-[11px] uppercase tracking-wider">{k}</span>
                ) : (
                  k
                )}
              </button>
            ))}
          </div>
        </form>
      </div>
    </div>
  );
}
