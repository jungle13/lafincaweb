'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChefHat, Download, Loader2, Lock, Moon, RefreshCw, Settings, Sun } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getComanderoTheme, getTransportBadgeInfo } from '@/components/comandero/comanderoTheme';
import {
  authenticateComanderoByFourDigitPin,
  type ComanderoCloudBridgeAuthConfig,
} from '@/lib/posApiClient';
import type { ConnectionTransportMode } from '@/lib/comanderoLanClient';
import type { OperarioPos } from '@/components/pos/types';

interface ComanderoPinScreenProps {
  operarios: OperarioPos[];
  hostLabel: string;
  boundCajaNombre?: string;
  transportMode: ConnectionTransportMode;
  themeMode: 'LIGHT' | 'DARK';
  lanHost?: string | null;
  lanPort?: number;
  lanKey?: string | null;
  cloudBridgeConfig?: ComanderoCloudBridgeAuthConfig | null;
  pauseKeyboardCapture?: boolean;
  updateAvailableVersion?: string | null;
  onTriggerUpdate?: () => void;
  onToggleTheme: () => void;
  onOpenLanSetup?: () => void;
  onOpenKitchenKanban?: () => void;
  onRefreshState: () => void;
  onSelectWaiter: (waiter: OperarioPos, rememberDevice?: boolean) => void;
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
      return fallback || 'No se pudo validar el PIN. Verifica tu conexión e intenta de nuevo.';
  }
}

export default function ComanderoPinScreen({
  operarios,
  boundCajaNombre,
  transportMode,
  themeMode,
  lanHost = null,
  lanPort = 4545,
  lanKey = null,
  cloudBridgeConfig = null,
  pauseKeyboardCapture = false,
  updateAvailableVersion = null,
  onTriggerUpdate,
  onToggleTheme,
  onOpenLanSetup,
  onOpenKitchenKanban,
  onRefreshState,
  onSelectWaiter,
}: ComanderoPinScreenProps) {
  const t = getComanderoTheme(themeMode);
  const badge = getTransportBadgeInfo(transportMode, boundCajaNombre || 'Comandero');

  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const verifyingRef = useRef(false);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const focusPinInput = useCallback(() => {
    if (pauseKeyboardCapture) return;
    pinInputRef.current?.focus();
  }, [pauseKeyboardCapture]);

  useEffect(() => {
    if (!pauseKeyboardCapture) {
      const id = setTimeout(() => pinInputRef.current?.focus(), 30);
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

  const verifyPinValue = useCallback(
    async (candidate: string) => {
      const cleanPin = candidate.replace(/\D/g, '').slice(0, PIN_LENGTH);
      if (cleanPin.length !== PIN_LENGTH || verifyingRef.current) return;

      if (clearTimerRef.current) {
        clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }

      verifyingRef.current = true;
      setVerifying(true);
      setErrorMsg(null);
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
          setPin('');
          setErrorMsg(null);
          onSelectWaiter(res.waiter, false);
          return;
        }
        setErrorMsg(formatPinAuthError(res.code, res.error));
        setPin('');
        clearTimerRef.current = setTimeout(() => {
          clearTimerRef.current = null;
          focusPinInput();
        }, 50);
      } catch {
        setErrorMsg('No se pudo validar el PIN. Intenta de nuevo.');
        setPin('');
        focusPinInput();
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [operarios, lanHost, lanPort, lanKey, cloudBridgeConfig, onSelectWaiter, focusPinInput]
  );

  const handleDigitInput = useCallback(
    (key: string) => {
      if (verifyingRef.current || pauseKeyboardCapture) return;
      setErrorMsg(null);
      if (key === 'LIMPIAR') {
        setPin('');
        focusPinInput();
        return;
      }
      if (key === 'BORRAR') {
        setPin((prev) => prev.slice(0, -1));
        focusPinInput();
        return;
      }
      if (!/^\d$/.test(key)) return;
      setPin((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + key;
        if (next.length === PIN_LENGTH) {
          void verifyPinValue(next);
        }
        return next;
      });
      focusPinInput();
    },
    [pauseKeyboardCapture, focusPinInput, verifyPinValue]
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
        handleDigitInput(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleDigitInput('BORRAR');
      } else if (e.key === 'Delete' || e.key === 'Escape') {
        e.preventDefault();
        handleDigitInput('LIMPIAR');
      } else if (e.key === 'Enter') {
        if (pin.length === PIN_LENGTH) {
          e.preventDefault();
          void verifyPinValue(pin);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pauseKeyboardCapture, handleDigitInput, pin, verifyPinValue]);

  return (
    <div
      data-pos-theme={themeMode}
      onClick={focusPinInput}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-hidden safe-area-pb select-none`}
    >
      <header
        onClick={(e) => e.stopPropagation()}
        className={`px-3.5 py-2.5 ${t.surface} border-b ${t.border} flex items-center justify-between gap-2 shrink-0`}
      >
        <div className="min-w-0">
          <ElianaBrandLogo variant="pos" theme={t.isDark ? 'dark' : 'light'} size="sm" />
          <div className="flex items-center gap-1.5 mt-0.5" title={badge.title}>
            <span className={`eliana-status-dot w-2 h-2 ${badge.dotClass}`} />
            <span className={`font-mono text-[10px] ${t.muted} truncate`}>
              {boundCajaNombre ? `${boundCajaNombre} · ${badge.label}` : badge.label}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {updateAvailableVersion && onTriggerUpdate && (
            <button
              type="button"
              data-eliana-no-wake="true"
              onClick={onTriggerUpdate}
              title={`Actualizar APK a v${updateAvailableVersion}`}
              className="h-9 px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Actualizar v{updateAvailableVersion}</span>
            </button>
          )}
          {onOpenKitchenKanban && (
            <button
              type="button"
              onClick={onOpenKitchenKanban}
              title="Pantalla de Cocina (Kanban)"
              className={`h-9 px-2.5 border ${t.secondaryBtn} flex items-center justify-center gap-1 font-mono text-[10px] font-bold uppercase cursor-pointer`}
            >
              <ChefHat className="w-4 h-4 text-blue-600" />
              <span>Cocina</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefreshState}
            title="Actualizar lista"
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {onOpenLanSetup && (
            <button
              type="button"
              onClick={onOpenLanSetup}
              title="Ajustes / Impresoras (Requiere Admin)"
              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            title="Tema Claro / Oscuro"
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
          >
            {t.isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col">
        <div
          className={`my-auto mx-auto w-full max-w-sm ${t.surface} border ${t.border} p-5 space-y-4`}
        >
          <div className={`text-center border-b ${t.border} pb-3 space-y-1`}>
            <div className="inline-flex items-center justify-center gap-2">
              <Lock className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="font-mono text-xs font-bold uppercase tracking-[0.08em]">
                Ingreso por PIN
              </span>
            </div>
            <p className={`text-[11px] ${t.muted}`}>
              Digita tu PIN de 4 dígitos para entrar al salón
            </p>
          </div>

          <input
            ref={pinInputRef}
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            autoFocus={!pauseKeyboardCapture}
            aria-label="PIN de 4 dígitos"
            value={pin}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
              setErrorMsg(null);
              setPin(digits);
              if (digits.length === PIN_LENGTH && !verifyingRef.current) {
                void verifyPinValue(digits);
              }
            }}
            className="sr-only"
          />

          <div
            className="py-2 flex items-center justify-center gap-3 cursor-text"
            onClick={focusPinInput}
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                data-testid={`comandero-pin-slot-${idx}`}
                className={`w-12 h-14 border flex items-center justify-center font-mono text-2xl font-black transition-colors ${
                  pin.length > idx
                    ? `${t.primaryBtn} ${t.border}`
                    : `${t.border} ${t.panel} ${t.micro}`
                }`}
              >
                {pin.length > idx ? '•' : ''}
              </div>
            ))}
          </div>

          {verifying && (
            <div
              className={`flex items-center justify-center gap-2 text-xs font-mono font-bold ${t.muted}`}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              <span>Validando PIN...</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold text-center"
            >
              {errorMsg}
            </div>
          )}

          <div className={`grid grid-cols-3 border-t border-l ${t.border}`}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LIMPIAR', '0', 'BORRAR'].map((key) => (
              <button
                key={key}
                type="button"
                disabled={verifying}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDigitInput(key);
                }}
                className={`h-14 border-r border-b ${t.border} ${t.panel} active:opacity-75 disabled:opacity-50 font-mono text-base font-bold ${t.text} cursor-pointer`}
              >
                {key === 'LIMPIAR' || key === 'BORRAR' ? (
                  <span className="text-[11px] uppercase tracking-wider">{key}</span>
                ) : (
                  key
                )}
              </button>
            ))}
          </div>

          {operarios.length === 0 && (
            <div className={`pt-2 border-t ${t.border} flex items-center justify-between gap-2`}>
              <span className={`text-[10.5px] ${t.muted}`}>
                Sin caché local ({badge.label})
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRefreshState();
                }}
                className={`px-2.5 h-7 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase cursor-pointer`}
              >
                Sincronizar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
