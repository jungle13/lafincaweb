'use client';

import React, { useMemo, useState } from 'react';
import { Lock, Moon, RefreshCw, Settings, Sun, UserCheck, X } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { hashWaiterPin } from '@/lib/posMultiTerminal';
import type { OperarioPos } from '@/components/pos/types';

interface ComanderoPinScreenProps {
  operarios: OperarioPos[];
  hostLabel: string;
  lanConnected: boolean;
  themeMode: 'LIGHT' | 'DARK';
  onToggleTheme: () => void;
  onOpenLanSetup: () => void;
  onRefreshState: () => void;
  onSelectWaiter: (waiter: OperarioPos) => void;
}

export default function ComanderoPinScreen({
  operarios,
  hostLabel,
  lanConnected,
  themeMode,
  onToggleTheme,
  onOpenLanSetup,
  onRefreshState,
  onSelectWaiter,
}: ComanderoPinScreenProps) {
  const meseros = useMemo(() => {
    const servicio = operarios.filter((o) => {
      const cargo = String(o.cargo_area || '').toLowerCase();
      return (
        cargo.includes('servicio') ||
        cargo.includes('caja') ||
        cargo.includes('gerencia') ||
        cargo.includes('admin')
      );
    });
    return servicio.length > 0 ? servicio : operarios;
  }, [operarios]);

  const [selectedWaiter, setSelectedWaiter] = useState<OperarioPos | null>(null);
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const verifyPinValue = async (waiter: OperarioPos, candidate: string) => {
    if (!waiter.pin_hash) {
      onSelectWaiter(waiter);
      return;
    }
    setVerifying(true);
    try {
      const computed = await hashWaiterPin(waiter.id, candidate);
      if (computed === waiter.pin_hash) {
        setErrorMsg(null);
        setPin('');
        onSelectWaiter(waiter);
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
      onSelectWaiter(w);
      return;
    }
    setSelectedWaiter(w);
    setPin('');
    setErrorMsg(null);
  };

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
      className="eliana-pos-editorial fixed inset-0 w-full h-dvh-safe bg-[#F4F3EF] text-[#111111] flex flex-col overflow-hidden safe-area-pb select-none"
    >
      <header className="px-3.5 py-2.5 bg-[#FFFFFF] border-b border-[#DAD8D0] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
          <div className="flex items-center gap-1.5 mt-0.5">
            <span
              className={`eliana-status-dot w-2 h-2 ${lanConnected ? 'bg-[#15803D]' : 'bg-[#BE123C]'}`}
            />
            <span className="font-mono text-[10px] text-[#57554F] truncate">
              {lanConnected ? `LAN ${hostLabel}` : `Sin conexión (${hostLabel})`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRefreshState}
            title="Actualizar lista"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenLanSetup}
            title="Configurar Red LAN"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            title="Tema Claro / Oscuro"
            className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
          >
            {themeMode === 'DARK' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-3.5 flex flex-col">
        {selectedWaiter ? (
          <div className="my-auto mx-auto w-full max-w-sm bg-[#FFFFFF] border border-[#DAD8D0] p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-[#DAD8D0] pb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-[#111111] shrink-0" />
                <span className="font-bold text-sm truncate">{selectedWaiter.nombre_cajero}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedWaiter(null);
                  setPin('');
                  setErrorMsg(null);
                }}
                className="w-8 h-8 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Indicador visual de PIN de 4+ dígitos */}
            <div className="py-2 flex items-center justify-center gap-3">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-11 h-12 border flex items-center justify-center font-mono text-xl font-black ${
                    pin.length > idx
                      ? 'border-[#111111] bg-[#111111] text-white'
                      : 'border-[#DAD8D0] bg-[#F8F7F3] text-[#85827A]'
                  }`}
                >
                  {pin.length > idx ? '•' : ''}
                </div>
              ))}
            </div>

            {errorMsg && (
              <div className="p-2.5 border border-[#E7BDC5] bg-[#FBECEE] text-[#BE123C] text-xs font-semibold text-center">
                {errorMsg}
              </div>
            )}

            {/* Teclado numérico fijo en pantalla (no abre teclado Android) */}
            <div className="grid grid-cols-3 border-t border-l border-[#DAD8D0]">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LIMPIAR', '0', 'BORRAR'].map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={verifying}
                  onClick={() => handleDigitPress(key)}
                  className="h-14 border-r border-b border-[#DAD8D0] bg-[#F8F7F3] active:bg-[#EFECE6] font-mono text-base font-bold text-[#111111] cursor-pointer"
                >
                  {key === 'LIMPIAR' || key === 'BORRAR' ? (
                    <span className="text-[11px] uppercase tracking-wider">{key}</span>
                  ) : (
                    key
                  )}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={verifying || pin.length < 4}
              onClick={() => void verifyPinValue(selectedWaiter, pin)}
              className="w-full h-11 bg-[#111111] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] disabled:opacity-40 cursor-pointer"
            >
              {verifying ? 'Validando...' : 'Entrar al Salón'}
            </button>
          </div>
        ) : (
          <div className="max-w-xl w-full mx-auto space-y-3">
            <div className="bg-[#FFFFFF] border border-[#DAD8D0] p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#1D4ED8]" />
                <span className="font-mono text-xs font-bold uppercase tracking-[0.08em]">
                  Selecciona tu Usuario
                </span>
              </div>
              <span className="font-mono text-[10px] text-[#85827A]">{meseros.length} activos</span>
            </div>

            {meseros.length === 0 ? (
              <div className="bg-[#FFFFFF] border border-[#DAD8D0] p-8 text-center space-y-3">
                <p className="text-xs text-[#57554F]">
                  No se han recibido meseros desde Caja Principal ({hostLabel}).
                </p>
                <button
                  type="button"
                  onClick={onRefreshState}
                  className="px-4 h-10 bg-[#111111] text-white font-mono text-xs font-bold uppercase cursor-pointer"
                >
                  Reintentar Sincronización
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 border-t border-l border-[#DAD8D0]">
                {meseros.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleChooseWaiter(m)}
                    className="p-4 border-r border-b border-[#DAD8D0] bg-[#FFFFFF] hover:bg-[#F8F7F3] active:bg-[#EFECE6] text-left flex flex-col justify-between min-h-[86px] cursor-pointer"
                  >
                    <span className="font-bold text-sm text-[#111111] leading-snug line-clamp-2">
                      {m.nombre_cajero}
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#85827A] mt-2">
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
