'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Maximize2, Minimize2, Moon, Power, Settings, Sun, UserCheck, UtensilsCrossed, X } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { hashWaiterPin } from '@/lib/posMultiTerminal';
import type { DesktopUpdateProgress } from '@/lib/posHardwareBridge';
import type { OperarioPos } from './types';

interface PosWaiterPinGateProps {
  terminalNombre: string;
  operarios: OperarioPos[];
  requierePin: boolean;
  isOnline: boolean;
  lanConnected: boolean;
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
  onSelectWaiter: (waiter: OperarioPos) => void;
}

export default function PosWaiterPinGate({
  terminalNombre,
  operarios,
  requierePin,
  isOnline,
  lanConnected,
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
  onSelectWaiter,
}: PosWaiterPinGateProps) {
  const meserosList = useMemo(() => {
    const allowed = operarios.filter((o) => {
      if (o.acceso_comandas !== undefined || o.acceso_pos_caja !== undefined || o.acceso_admin_total !== undefined) {
        return Boolean(o.acceso_comandas || o.acceso_pos_caja || o.acceso_admin_total);
      }
      const c = String(o.cargo_area || '').toLowerCase();
      return c.includes('servicio') || c.includes('bodega') || c.includes('admin');
    });
    return allowed.length > 0 ? allowed : operarios;
  }, [operarios]);

  const [focusedIdx, setFocusedIdx] = useState(0);
  const [pendingWaiter, setPendingWaiter] = useState<OperarioPos | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pendingWaiter) {
      setTimeout(() => pinInputRef.current?.focus(), 20);
    }
  }, [pendingWaiter]);

  const handleChooseWaiter = (op: OperarioPos) => {
    if (!requierePin || !op.pin_hash) {
      onSelectWaiter(op);
      return;
    }
    setPendingWaiter(op);
    setPinInput('');
    setPinError(null);
  };

  const handleVerifyPin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pendingWaiter) return;
    const cleanPin = pinInput.trim();
    if (!cleanPin) {
      setPinError('Ingresa tu PIN de mesero.');
      return;
    }
    if (!pendingWaiter.pin_hash) {
      onSelectWaiter(pendingWaiter);
      return;
    }
    try {
      const computed = await hashWaiterPin(pendingWaiter.id, cleanPin);
      if (computed === pendingWaiter.pin_hash) {
        setPinError(null);
        onSelectWaiter(pendingWaiter);
      } else {
        setPinError('PIN incorrecto. Intenta de nuevo.');
        setPinInput('');
        pinInputRef.current?.focus();
      }
    } catch {
      setPinError('No se pudo verificar el PIN en este navegador.');
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pendingWaiter) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPendingWaiter(null);
          setPinInput('');
          setPinError(null);
        }
        return;
      }
      if (meserosList.length === 0) return;
      const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 4 : 2;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(meserosList.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(meserosList.length - 1, i + cols));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - cols));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const op = meserosList[focusedIdx];
        if (op) handleChooseWaiter(op);
      } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const idx = Number(e.key) - 1;
        const op = meserosList[idx];
        if (op) {
          e.preventDefault();
          setFocusedIdx(idx);
          handleChooseWaiter(op);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingWaiter, meserosList, focusedIdx, requierePin]);

  return (
    <div
      data-pos-theme={themeMode}
      className="eliana-pos-editorial fixed inset-0 z-[10000] w-full h-dvh-safe bg-zinc-100 flex items-center justify-center p-3 sm:p-4 overflow-y-auto safe-area-pb select-none"
    >
      <div className="bg-white border border-zinc-300 max-w-2xl w-full p-4 sm:p-6 space-y-4 sm:space-y-5 my-auto">
        {/* Cabecera */}
        <div className="flex items-start sm:items-center justify-between gap-2 border-b border-zinc-200 pb-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
              <span className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase bg-sky-100 text-sky-900 border border-sky-300">
                Comandero · $0 Caja
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 flex items-center gap-1.5 flex-wrap">
              <span>Terminal: <b>{terminalNombre}</b></span>
              <span>·</span>
              <span className={isOnline || lanConnected ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                {isOnline ? 'En línea (Nube)' : lanConnected ? 'Conectado a Principal (LAN)' : 'Modo Local'}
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
                    : `Descargando...`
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

        {pendingWaiter ? (
          <form onSubmit={handleVerifyPin} className="space-y-3.5 max-w-sm mx-auto py-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-zinc-700 shrink-0" />
                <span className="font-bold text-sm text-zinc-900 truncate">
                  PIN: {pendingWaiter.nombre_cajero}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingWaiter(null);
                  setPinInput('');
                  setPinError(null);
                }}
                className="p-1.5 border border-zinc-200 text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              ref={pinInputRef}
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => {
                const nextVal = e.target.value;
                setPinInput(nextVal);
                setPinError(null);
                const clean = nextVal.trim();
                if (clean.length >= 4 && pendingWaiter?.pin_hash) {
                  void hashWaiterPin(pendingWaiter.id, clean).then((computed) => {
                    if (computed === pendingWaiter.pin_hash) {
                      onSelectWaiter(pendingWaiter);
                    }
                  });
                }
              }}
              placeholder="PIN de 4 dígitos"
              className="w-full px-4 py-2.5 border border-zinc-300 text-center text-lg font-mono tracking-[0.35em] bg-white focus:outline-none focus:border-zinc-900"
            />

            {/* Teclado numérico táctil rápido para celular y tablet */}
            <div className="grid grid-cols-3 border-t border-l border-zinc-300 sm:hidden">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LIMPIAR', '0', 'BORRAR'].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setPinError(null);
                    if (k === 'LIMPIAR') {
                      setPinInput('');
                    } else if (k === 'BORRAR') {
                      setPinInput((p) => p.slice(0, -1));
                    } else {
                      setPinInput((p) => (p.length < 8 ? p + k : p));
                    }
                  }}
                  className="h-11 border-r border-b border-zinc-300 bg-zinc-50 active:bg-zinc-200 font-mono text-xs font-bold text-zinc-900 cursor-pointer"
                >
                  {k}
                </button>
              ))}
            </div>

            {pinError && (
              <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-3 py-2">
                {pinError}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingWaiter(null);
                  setPinInput('');
                  setPinError(null);
                }}
                className="px-4 py-2.5 border border-zinc-300 bg-white text-zinc-700 font-bold text-xs cursor-pointer"
              >
                Volver <span className="eliana-kbd">(Esc)</span>
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 bg-zinc-900 text-white font-bold text-xs cursor-pointer"
              >
                Entrar a Tomar Pedidos <span className="eliana-kbd">(Enter)</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-zinc-800 uppercase tracking-wider">
                <UtensilsCrossed className="w-4 h-4 text-zinc-600" />
                <span>Selecciona tu usuario para tomar pedidos y comandar</span>
              </div>
              <span className="eliana-kbd text-[11px] font-mono text-zinc-500">1–9 · ↑↓←→ + Enter</span>
            </div>

            {meserosList.length === 0 ? (
              <div className="p-6 border border-dashed border-zinc-300 text-center text-xs text-zinc-500">
                Cargando lista de meseros desde Caja Principal...
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-72 overflow-y-auto">
                {meserosList.map((op, idx) => (
                  <button
                    key={op.id}
                    type="button"
                    data-testid={`waiter-card-${idx}`}
                    onClick={() => handleChooseWaiter(op)}
                    className={`p-3 border text-left transition cursor-pointer flex flex-col gap-1 ${
                      focusedIdx === idx
                        ? 'bg-zinc-900 text-white border-zinc-900 ring-2 ring-blue-500'
                        : 'bg-zinc-50 text-zinc-900 border-zinc-300 hover:bg-zinc-100'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        {idx < 9 && (
                          <span
                            className={`eliana-kbd px-1 py-0.5 text-[9.5px] font-mono font-bold border ${
                              focusedIdx === idx
                                ? 'border-white/30 bg-white/15 text-white'
                                : 'border-zinc-300 bg-white text-zinc-600'
                            }`}
                          >
                            {idx + 1}
                          </span>
                        )}
                        <UserCheck className="w-4 h-4 opacity-75" />
                      </div>
                      {requierePin && op.pin_hash && <Lock className="w-3 h-3 opacity-60" />}
                    </div>
                    <div className="font-bold text-xs truncate">{op.nombre_cajero}</div>
                    <div className={`text-[10px] truncate ${focusedIdx === idx ? 'text-zinc-300' : 'text-zinc-500'}`}>
                      {op.cargo_area}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
