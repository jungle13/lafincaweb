'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChefHat, Download, Lock, Moon, RefreshCw, Settings, Sun, UserCheck, X } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getComanderoTheme, getTransportBadgeInfo } from '@/components/comandero/comanderoTheme';
import { hashWaiterPin } from '@/lib/posMultiTerminal';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';
import type { ConnectionTransportMode } from '@/lib/comanderoLanClient';
import type { OperarioPos } from '@/components/pos/types';

interface ComanderoPinScreenProps {
  operarios: OperarioPos[];
  hostLabel: string;
  boundCajaNombre?: string;
  transportMode: ConnectionTransportMode;
  themeMode: 'LIGHT' | 'DARK';
  updateAvailableVersion?: string | null;
  onTriggerUpdate?: () => void;
  onToggleTheme: () => void;
  onOpenLanSetup?: () => void;
  onOpenKitchenKanban?: () => void;
  onRefreshState: () => void;
  onSelectWaiter: (waiter: OperarioPos, rememberDevice?: boolean) => void;
}

export default function ComanderoPinScreen({
  operarios,
  hostLabel,
  boundCajaNombre,
  transportMode,
  themeMode,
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

  const meseros = useMemo(() => {
    return operarios.filter(
      (o) => (o.acceso_comandas === true || o.acceso_admin_total === true) && !o.es_domiciliario
    );
  }, [operarios]);

  const [selectedWaiter, setSelectedWaiter] = useState<OperarioPos | null>(null);
  const [focusedIdx, setFocusedIdx] = useState(0);
  const waiterCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [pin, setPin] = useState('');
  const [rememberDevice, setRememberDevice] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const verifyPinValue = async (waiter: OperarioPos, candidate: string) => {
    if (!waiter.pin_hash) {
      onSelectWaiter(waiter, rememberDevice);
      return;
    }
    setVerifying(true);
    try {
      const computed = await hashWaiterPin(waiter.id, candidate);
      if (computed === waiter.pin_hash) {
        setErrorMsg(null);
        setPin('');
        onSelectWaiter(waiter, rememberDevice);
      } else {
        setErrorMsg('PIN incorrecto. Intenta de nuevo.');
        setPin('');
      }
    } catch {
      setErrorMsg('No se pudo validar el PIN.');
      setPin('');
    } finally {
      setVerifying(false);
    }
  };

  const handleChooseWaiter = (w: OperarioPos) => {
    if (!w.pin_hash) {
      onSelectWaiter(w, rememberDevice);
      return;
    }
    setSelectedWaiter(w);
    setPin('');
    setErrorMsg(null);
  };

  useEffect(() => {
    if (selectedWaiter || meseros.length === 0) return;
    ensureElementVisibleInScrollContainer(waiterCardRefs.current[focusedIdx], {
      behavior: 'smooth',
      marginPx: 10,
    });
  }, [focusedIdx, selectedWaiter, meseros.length]);

  useEffect(() => {
    if (selectedWaiter || meseros.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(meseros.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(meseros.length - 1, i + cols));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - cols));
      } else if (e.key === 'Enter') {
        const w = meseros[focusedIdx];
        if (w) {
          e.preventDefault();
          handleChooseWaiter(w);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWaiter, meseros, focusedIdx, rememberDevice]);

  const handleDigitPress = (d: string) => {
    if (!selectedWaiter || verifying) return;
    setErrorMsg(null);
    if (d === 'LIMPIAR') {
      setPin('');
      return;
    }
    if (d === 'BORRAR') {
      setPin((p) => p.slice(0, -1));
      return;
    }
    const next = pin.length < 6 ? pin + d : pin;
    setPin(next);
    if (next.length === 4) {
      void verifyPinValue(selectedWaiter, next);
    }
  };

  return (
    <div
      data-pos-theme={themeMode}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-hidden safe-area-pb select-none`}
    >
      <header className={`px-3.5 py-2.5 ${t.surface} border-b ${t.border} flex items-center justify-between gap-2 shrink-0`}>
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
              onClick={onTriggerUpdate}
              title={`Actualizar APK a v${updateAvailableVersion}`}
              className="h-9 px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>v{updateAvailableVersion}</span>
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

      <div className="flex-1 overflow-y-auto p-3.5 flex flex-col">
        {selectedWaiter ? (
          <div className={`my-auto mx-auto w-full max-w-sm ${t.surface} border ${t.border} p-4 space-y-4`}>
            <div className={`flex items-center justify-between border-b ${t.border} pb-2.5`}>
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 shrink-0" />
                <span className="font-bold text-sm truncate">{selectedWaiter.nombre_cajero}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedWaiter(null);
                  setPin('');
                  setErrorMsg(null);
                }}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-2 flex items-center justify-center gap-3">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-11 h-12 border flex items-center justify-center font-mono text-xl font-black ${
                    pin.length > idx
                      ? `${t.primaryBtn} ${t.border}`
                      : `${t.border} ${t.panel} ${t.micro}`
                  }`}
                >
                  {pin.length > idx ? '•' : ''}
                </div>
              ))}
            </div>

            {errorMsg && (
              <div className="p-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold text-center">
                {errorMsg}
              </div>
            )}

            <div className={`grid grid-cols-3 border-t border-l ${t.border}`}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LIMPIAR', '0', 'BORRAR'].map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={verifying}
                  onClick={() => handleDigitPress(key)}
                  className={`h-14 border-r border-b ${t.border} ${t.panel} active:opacity-80 font-mono text-base font-bold ${t.text} cursor-pointer`}
                >
                  {key === 'LIMPIAR' || key === 'BORRAR' ? (
                    <span className="text-[11px] uppercase tracking-wider">{key}</span>
                  ) : (
                    key
                  )}
                </button>
              ))}
            </div>

            <label className={`flex items-center gap-2 text-xs font-medium cursor-pointer select-none ${t.text}`}>
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
                className="w-4 h-4 accent-[#1D4ED8]"
              />
              <span>Guardar sesión en este dispositivo</span>
            </label>

            <button
              type="button"
              disabled={verifying || pin.length < 4}
              onClick={() => void verifyPinValue(selectedWaiter, pin)}
              className={`w-full h-11 ${t.primaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] disabled:opacity-40 cursor-pointer`}
            >
              {verifying ? 'Validando...' : 'Entrar al Salón'}
            </button>
          </div>
        ) : (
          <div className="max-w-xl w-full mx-auto space-y-3">
            <div className={`${t.surface} border ${t.border} p-3 flex items-center justify-between`}>
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-blue-500" />
                <span className="font-mono text-xs font-bold uppercase tracking-[0.08em]">
                  Selecciona tu Usuario
                </span>
              </div>
              <span className={`font-mono text-[10px] ${t.micro}`}>{meseros.length} activos</span>
            </div>

            {meseros.length === 0 ? (
              <div className={`${t.surface} border ${t.border} p-8 text-center space-y-3`}>
                <p className={`text-xs ${t.muted}`}>
                  Sin operarios cargados ({badge.label}).
                </p>
                <button
                  type="button"
                  onClick={onRefreshState}
                  className={`px-4 h-10 ${t.primaryBtn} font-mono text-xs font-bold uppercase cursor-pointer`}
                >
                  Reintentar Sincronización
                </button>
              </div>
            ) : (
              <div className={`grid grid-cols-2 sm:grid-cols-3 border-t border-l ${t.border}`}>
                {meseros.map((m, idx) => (
                  <button
                    key={m.id}
                    ref={(el) => {
                      waiterCardRefs.current[idx] = el;
                    }}
                    type="button"
                    data-scroll-item-index={idx}
                    onMouseEnter={(e) => {
                      setFocusedIdx(idx);
                      ensureElementVisibleInScrollContainer(e.currentTarget, {
                        behavior: 'smooth',
                        marginPx: 10,
                      });
                    }}
                    onClick={() => handleChooseWaiter(m)}
                    className={`p-4 border-r border-b ${t.border} ${
                      focusedIdx === idx ? `${t.panel} ring-2 ring-inset ring-blue-500` : t.surface
                    } active:opacity-80 text-left flex flex-col justify-between min-h-[86px] cursor-pointer`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={`font-bold text-sm ${t.text} leading-snug line-clamp-2`}>
                        {m.nombre_cajero}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 border font-mono text-[10px] font-bold shrink-0 ${t.border} ${t.panel} ${t.muted}`}
                      >
                        {idx + 1}
                      </span>
                    </div>
                    <span className={`font-mono text-[10px] uppercase tracking-[0.08em] ${t.micro} mt-2`}>
                      {m.pin_hash ? 'PIN requerido' : 'Acceso directo'}
                    </span>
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
