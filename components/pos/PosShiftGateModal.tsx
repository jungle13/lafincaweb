'use client';

import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, Lock, LogOut, Minimize2, Monitor, Moon, Power, Printer, ShieldAlert, ShieldCheck, Sun, Unlock, X } from 'lucide-react';
import type { PosCaja, SesionCaja } from './types';
import type { DailyZGeneralStatus } from '@/lib/posCashCloseCore';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  extractOrphanOpenShiftInfo,
  formatOrphanShiftBannerMessage,
} from '@/lib/posShiftResolutionModel';

interface PosOpenShiftGateProps {
  cajaNombre: string;
  boundCaja: PosCaja | null;
  cajasLibres: PosCaja[];
  deviceId: string;
  ipLocal: string;
  jornadaCerradaTotal: boolean;
  isPrincipalCaja?: boolean;
  dailyZStatus?: DailyZGeneralStatus | null;
  printingDailyZ?: boolean;
  onPrintDailyZGeneral?: () => Promise<void> | void;
  onOpenDailyConsolidated?: () => void;
  orphanSesion?: SesionCaja | null;
  canDirectForceClose?: boolean;
  onResumeOrphanShiftForCut?: (sesion: SesionCaja) => Promise<void> | void;
  authenticatedUser?: { username: string; name: string; role: string } | null;
  canReturnToHub?: boolean;
  onLogoutUser?: () => void;
  defaultCashierUsername?: string;
  forceBlankCredentials?: boolean;
  errorMsg?: string | null;
  busyAction: boolean;
  isStandaloneDesktop?: boolean;
  themeMode?: 'LIGHT' | 'DARK';
  onToggleTheme?: () => void;
  onMinimizeDesktop?: () => void;
  onCloseDesktop?: () => void;
  onOpenShift: (payload: {
    caja_id: string;
    caja_nombre: string;
    password: string;
    cashier_username: string;
    cashier_password: string;
    efectivo_inicial: number;
    device_id: string;
    ip_local: string;
    forzar_cierre_previo?: boolean;
    supervisor_pin?: string;
    autorizado_por?: string;
  }) => Promise<void>;
  onExitWithoutOpen: () => void;
}

export function PosOpenShiftGate({
  cajaNombre,
  boundCaja,
  cajasLibres,
  deviceId,
  ipLocal,
  jornadaCerradaTotal,
  isPrincipalCaja = false,
  dailyZStatus = null,
  printingDailyZ = false,
  onPrintDailyZGeneral,
  onOpenDailyConsolidated,
  orphanSesion = null,
  canDirectForceClose = false,
  onResumeOrphanShiftForCut,
  authenticatedUser = null,
  canReturnToHub = true,
  onLogoutUser,
  defaultCashierUsername = '',
  forceBlankCredentials = false,
  errorMsg,
  busyAction,
  isStandaloneDesktop = false,
  themeMode = 'LIGHT',
  onToggleTheme,
  onMinimizeDesktop,
  onCloseDesktop,
  onOpenShift,
  onExitWithoutOpen,
}: PosOpenShiftGateProps) {
  const [selectedCajaId, setSelectedCajaId] = useState<string>(boundCaja?.id || cajasLibres[0]?.id || '');
  const [password, setPassword] = useState('');
  const [cashierUsername, setCashierUsername] = useState(
    forceBlankCredentials ? '' : defaultCashierUsername
  );
  const [cashierPassword, setCashierPassword] = useState('');
  const [baseInicial, setBaseInicial] = useState('200000');
  const [confirmForceCloseOpen, setConfirmForceCloseOpen] = useState(false);

  const orphanInfo = orphanSesion
    ? extractOrphanOpenShiftInfo(orphanSesion as unknown as Record<string, unknown>)
    : null;

  useEffect(() => {
    if (!orphanSesion) {
      setConfirmForceCloseOpen(false);
    }
  }, [orphanSesion]);

  useEffect(() => {
    if (forceBlankCredentials) {
      setCashierUsername('');
      setCashierPassword('');
    }
  }, [forceBlankCredentials]);

  useEffect(() => {
    if (boundCaja?.id) {
      setSelectedCajaId(boundCaja.id);
    } else if (cajasLibres.length > 0 && !cajasLibres.some((c) => c.id === selectedCajaId)) {
      setSelectedCajaId(cajasLibres[0].id);
    }
  }, [boundCaja, cajasLibres, selectedCajaId]);

  const activeCajaObj = boundCaja || cajasLibres.find((c) => c.id === selectedCajaId) || null;

  const hasInheritedUser = Boolean(authenticatedUser?.username);

  const buildCurrentOpenPayload = (forceClose?: boolean) => {
    if (!activeCajaObj) return null;
    if (!boundCaja && !password.trim()) return null;
    if (hasInheritedUser) {
      return {
        caja_id: activeCajaObj.id,
        caja_nombre: activeCajaObj.nombre,
        password: password.trim(),
        cashier_username: authenticatedUser!.username.trim(),
        cashier_password: '',
        efectivo_inicial: Number(baseInicial || 0),
        device_id: deviceId,
        ip_local: ipLocal,
        ...(forceClose ? { forzar_cierre_previo: true } : {}),
      };
    }
    if (!cashierUsername.trim() || !cashierPassword.trim()) return null;
    return {
      caja_id: activeCajaObj.id,
      caja_nombre: activeCajaObj.nombre,
      password: password.trim(),
      cashier_username: cashierUsername.trim(),
      cashier_password: cashierPassword.trim(),
      efectivo_inicial: Number(baseInicial || 0),
      device_id: deviceId,
      ip_local: ipLocal,
      ...(forceClose ? { forzar_cierre_previo: true } : {}),
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (jornadaCerradaTotal) return;
    const payload = buildCurrentOpenPayload(false);
    if (!payload) return;
    await onOpenShift(payload);
  };

  const handleConfirmForceClose = async () => {
    const payload = buildCurrentOpenPayload(true);
    if (!payload) return;
    await onOpenShift(payload);
  };

  return (
    <div
      data-pos-theme={themeMode}
      className="eliana-pos-editorial fixed inset-0 z-[10000] w-full h-dvh-safe bg-zinc-100 flex items-center justify-center p-3 sm:p-4 overflow-y-auto safe-area-pb select-none"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-zinc-300 max-w-md w-full p-4 sm:p-6 space-y-4 my-auto"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
          <div className="space-y-1">
            <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
            <p className="text-[11px] text-zinc-500">
              {boundCaja ? (
                <>
                  Terminal vinculada: <b>{boundCaja.nombre}</b>
                  {ipLocal ? ` · IP ${ipLocal}` : ''}
                </>
              ) : (
                <>Configuración Inicial de Caja en este PC {ipLocal ? `(${ipLocal})` : ''}</>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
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
                className="p-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-100 text-zinc-600 cursor-pointer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            )}
            {isStandaloneDesktop && onCloseDesktop && (
              <button
                type="button"
                onClick={onCloseDesktop}
                title="Cerrar aplicación"
                className="p-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-600 cursor-pointer"
              >
                <Power className="w-4 h-4" />
              </button>
            )}
            <Lock className="w-5 h-5 text-zinc-400" />
          </div>
        </div>

        {jornadaCerradaTotal ? (
          <div className="space-y-3">
            <div className="p-3.5 rounded-lg bg-zinc-50 border border-zinc-300 text-xs space-y-1.5 text-zinc-700">
              <div className="flex items-center gap-1.5 font-bold text-zinc-950">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                Jornada del día cerrada totalmente (Corte Z)
              </div>
              <p className="leading-relaxed">
                La caja <b>{cajaNombre}</b> ya realizó su arqueo y cierre total del día. Para abrir un nuevo turno hoy, un Administrador debe autorizar <b>Reabrir (Admin)</b> desde <b>Libro de Caja</b>.
              </p>
            </div>

            {isPrincipalCaja && dailyZStatus?.isZGeneralReady && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-300 space-y-2.5 text-xs">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-extrabold text-emerald-950 text-sm">
                      Jornada Lista — Todas las cajas cerraron Z
                    </div>
                    <p className="text-emerald-900/90 mt-0.5 leading-snug">
                      Consulta o imprime el Cierre Z General consolidado de hoy sin abrir un turno nuevo ni pedir PIN.
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  {onPrintDailyZGeneral && (
                    <button
                      type="button"
                      disabled={printingDailyZ}
                      onClick={() => void onPrintDailyZGeneral()}
                      className="w-full py-2.5 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      {printingDailyZ ? 'Imprimiendo...' : 'Imprimir Cierre Z General de Hoy'}
                    </button>
                  )}
                  {onOpenDailyConsolidated && (
                    <button
                      type="button"
                      onClick={onOpenDailyConsolidated}
                      className="w-full py-2.5 px-3 rounded-lg bg-white hover:bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      Ver Consolidado / Exportar (.xlsx)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            {errorMsg && (
              <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-red-800 font-semibold">
                {errorMsg}
              </div>
            )}

            {orphanSesion && orphanInfo && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-amber-950">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-extrabold text-xs text-amber-950">
                      Turno pendiente de cierre del {orphanInfo.fecha}
                    </div>
                    <p className="text-[11px] leading-relaxed text-amber-900">
                      {formatOrphanShiftBannerMessage(orphanInfo)}
                    </p>
                  </div>
                </div>

                {!confirmForceCloseOpen ? (
                  <div className="flex flex-col gap-2 pt-1">
                    {onResumeOrphanShiftForCut && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void onResumeOrphanShiftForCut(orphanSesion)}
                        className="w-full py-2.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer text-center"
                      >
                        Retomar turno del {orphanInfo.fecha} para cerrarlo (Corte Z)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmForceCloseOpen(true)}
                      className="w-full py-2 px-3 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 disabled:opacity-50 text-amber-950 text-[11px] font-bold cursor-pointer text-center"
                    >
                      Forzar cierre del turno anterior y abrir hoy
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-white border border-red-200 space-y-2.5">
                    <p className="text-[11px] text-zinc-800 leading-relaxed">
                      Se cerrará administrativamente el <b>Turno #{orphanInfo.numero_turno}</b> del <b>{orphanInfo.fecha}</b> dejando constancia en la <b>bitácora de auditoría</b> para revisión, y se abrirá inmediatamente el turno de hoy con el monto inicial indicado.
                      {!canDirectForceClose && (
                        <> Se solicitará <b>PIN de Supervisor o Administrador</b> para autorizarlo.</>
                      )}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleConfirmForceClose()}
                        className="flex-1 py-2 px-3 rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Confirmar cierre administrativo y abrir hoy
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setConfirmForceCloseOpen(false)}
                        className="py-2 px-3 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {boundCaja ? (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-sky-700" />
                  <div>
                    <div className="font-extrabold text-sm text-sky-950">{boundCaja.nombre}</div>
                    <div className="text-[11px] text-sky-700">
                      {boundCaja.es_principal ? 'Caja Principal del Negocio' : 'Caja Auxiliar'}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-white border border-sky-200 text-[10px] font-bold text-sky-800">
                  PC Vinculado
                </span>
              </div>
            ) : cajasLibres.length === 0 ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                No hay cajas libres disponibles. Pide al Administrador crear o liberar una caja desde el módulo web <b>Administración POS</b>.
              </div>
            ) : (
              <div>
                <label className="font-semibold text-zinc-700 block mb-1">
                  Selecciona la Caja para este PC (única vez)
                </label>
                <select
                  value={selectedCajaId}
                  onChange={(e) => setSelectedCajaId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-bold bg-white outline-none focus:border-blue-600"
                >
                  {cajasLibres.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre} {c.es_principal ? '(Principal)' : '(Auxiliar)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!boundCaja && (
              <div>
                <label className="font-semibold text-zinc-700 block mb-1">
                  Contraseña de la Caja (Vinculación inicial)
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Contraseña de la terminal..."
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-medium outline-none focus:border-blue-600"
                />
              </div>
            )}

            {hasInheritedUser ? (
              <div className="px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-500 block">
                    Cajero autenticado
                  </span>
                  <div className="text-sm font-bold text-zinc-900">
                    {authenticatedUser?.name || authenticatedUser?.username}
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-zinc-600">
                  @{authenticatedUser?.username}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Usuario del Cajero *</label>
                  <input
                    autoFocus={Boolean(boundCaja)}
                    type="text"
                    required
                    value={cashierUsername}
                    onChange={(e) => setCashierUsername(e.target.value)}
                    placeholder="Ej. eliana / cajero"
                    className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-medium outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Contraseña del Cajero *</label>
                  <input
                    type="password"
                    required
                    value={cashierPassword}
                    onChange={(e) => setCashierPassword(e.target.value)}
                    placeholder="••••"
                    className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-medium outline-none focus:border-blue-600"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="font-semibold text-zinc-700 block mb-1">Monto Inicial en Caja ($)</label>
              <input
                autoFocus={hasInheritedUser && Boolean(boundCaja)}
                type="number"
                min={0}
                required
                value={baseInicial}
                onChange={(e) => setBaseInicial(e.target.value)}
                className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-bold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200">
          <div className="flex items-center gap-2">
            {canReturnToHub === false ? (
              <button
                type="button"
                onClick={onLogoutUser || onExitWithoutOpen}
                className="px-3.5 py-2.5 rounded-xl border border-zinc-300 hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Cambiar de Usuario / Cerrar Sesión
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onExitWithoutOpen}
                  className="px-3.5 py-2.5 rounded-xl border border-zinc-300 hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
                >
                  Volver al Hub
                </button>
                {onLogoutUser && (
                  <button
                    type="button"
                    onClick={onLogoutUser}
                    className="px-2.5 py-2.5 rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    Cambiar usuario
                  </button>
                )}
              </>
            )}
          </div>

          {!jornadaCerradaTotal && activeCajaObj && (
            <button
              type="submit"
              disabled={busyAction}
              className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              {busyAction ? 'Validando...' : boundCaja ? 'Abrir Turno en Caja' : 'Vincular PC y Abrir Turno'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

interface PosExitConfirmModalProps {
  sesionActiva: SesionCaja | null;
  canReturnToHub?: boolean;
  onClose: () => void;
  onGoToCutAndClose: () => void;
  onLeaveOpenAndExit: () => void;
  onLogoutUserWithoutClosingShift?: () => void;
}

export function PosExitConfirmModal({
  sesionActiva,
  canReturnToHub = true,
  onClose,
  onGoToCutAndClose,
  onLeaveOpenAndExit,
  onLogoutUserWithoutClosingShift,
}: PosExitConfirmModalProps) {
  return (
    <div className="fixed inset-0 z-[10000] bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
          <h3 className="font-bold text-base text-zinc-950">Salir de ELIANA POS</h3>
          <button onClick={onClose} className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-700 leading-relaxed">
          {sesionActiva ? (
            <>
              Actualmente tienes el <b>Turno #{sesionActiva.numero_turno}</b> abierto en <b>{sesionActiva.caja_nombre}</b>. ¿Qué deseas hacer antes de volver al panel administrativo?
            </>
          ) : (
            'No hay turno abierto en este momento. ¿Deseas salir al panel administrativo?'
          )}
        </p>

        <div className="space-y-2">
          {sesionActiva && (
            <button
              onClick={onGoToCutAndClose}
              className="w-full py-2.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Ir a Corte de Caja y Cerrar Turno (X / Z)
            </button>
          )}

          {canReturnToHub !== false && (
            <button
              onClick={onLeaveOpenAndExit}
              className="w-full py-2.5 px-3 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              {sesionActiva ? 'Dejar Turno Abierto y Salir al Panel' : 'Salir al Panel'}
            </button>
          )}

          {onLogoutUserWithoutClosingShift && (
            <button
              type="button"
              onClick={onLogoutUserWithoutClosingShift}
              className="w-full py-2.5 px-3 rounded-lg bg-[#0E244D] hover:bg-[#16346B] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              Cerrar Sesión de Usuario (Dejar Caja Abierta)
            </button>
          )}

          <button
            onClick={onClose}
            className="w-full py-2 rounded-lg text-xs font-semibold text-zinc-500 hover:text-zinc-800 cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
