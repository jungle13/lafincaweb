'use client';

import React, { useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Lock, Printer, ShieldAlert, X } from 'lucide-react';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import {
  canCancelCommandedWithAudit,
  MOTIVOS_ANULACION_COMANDADOS,
  type MotivoCodigoAnulacion,
  type PoliticaAnulacionComandados,
  type RolTerminal,
} from '@/lib/posConfig';
import type { PosOrden, PosOrdenItem } from './types';

export interface CancelCommandedConfirmParams {
  motivoCodigo: MotivoCodigoAnulacion;
  motivo: string;
  supervisorPin: string;
  reenviarComanda: boolean;
  modoAutorizacion: 'CAJA_CON_AUDITORIA' | 'PIN_SUPERVISOR';
}

interface PosCancelCommandedItemModalProps {
  mode?: 'ITEM' | 'ORDER';
  item?: PosOrdenItem | null;
  orden?: PosOrden | null;
  busyAction: boolean;
  errorMsg?: string | null;
  isComanderoMode?: boolean;
  politicaAnulacionComandados?: PoliticaAnulacionComandados;
  rolTerminal?: RolTerminal;
  permitirAnulacionAuditoriaEnSecundaria?: boolean;
  onConfirmCancel: (params: CancelCommandedConfirmParams) => Promise<void>;
  onClose: () => void;
}

export default function PosCancelCommandedItemModal({
  mode = 'ITEM',
  item,
  orden,
  busyAction,
  errorMsg,
  isComanderoMode = false,
  politicaAnulacionComandados = 'CAJA_CON_AUDITORIA',
  rolTerminal = 'PRINCIPAL',
  permitirAnulacionAuditoriaEnSecundaria = false,
  onConfirmCancel,
  onClose,
}: PosCancelCommandedItemModalProps) {
  const [motivoCodigo, setMotivoCodigo] = useState<MotivoCodigoAnulacion | ''>('');
  const [observacion, setObservacion] = useState('');
  const [supervisorPin, setSupervisorPin] = useState('');
  const [reenviarComanda, setReenviarComanda] = useState(true);

  const effectiveRol: RolTerminal = isComanderoMode ? 'COMANDERO' : rolTerminal;
  const isBlockedComandero = effectiveRol === 'COMANDERO';
  const useAuditWithoutPin =
    !isBlockedComandero &&
    canCancelCommandedWithAudit({
      politicaAnulacionComandados,
      rolTerminal: effectiveRol,
      permitirAnulacionAuditoriaEnSecundaria,
    });

  const selectedOption = MOTIVOS_ANULACION_COMANDADOS.find((m) => m.code === motivoCodigo);
  const noteRequired = motivoCodigo === 'OTRO';
  const hasValidReason = Boolean(motivoCodigo) && (!noteRequired || Boolean(observacion.trim()));
  const hasValidPin = useAuditWithoutPin || Boolean(supervisorPin.trim());
  const canSubmit = !isBlockedComandero && !busyAction && hasValidReason && hasValidPin;

  const isOrderMode = mode === 'ORDER';
  const commandedItems = isOrderMode
    ? (orden?.items || []).filter(
        (i) => i.estado_comanda === 'COMANDADO' || i.estado_comanda === 'ENTREGADO' || Boolean(i.comandado_at)
      )
    : [];

  const titleText = isOrderMode
    ? 'Anular Ticket Completo Comandado'
    : 'Anular Producto Ya Comandado';
  const subtitleText = isOrderMode
    ? `${orden?.consecutivo || 'Ticket'}${orden?.mesa_numero ? ` • Mesa ${orden.mesa_numero}` : ''} (${commandedItems.length} ítem(s) comandados)`
    : `${item?.cantidad || 0}x ${item?.nombre_producto || 'Producto'}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !motivoCodigo) return;
    const baseLabel = selectedOption?.label || motivoCodigo;
    const cleanObs = observacion.trim();
    const composedMotivo = cleanObs
      ? noteRequired
        ? cleanObs
        : `${baseLabel}: ${cleanObs}`
      : baseLabel;

    await onConfirmCancel({
      motivoCodigo,
      motivo: composedMotivo,
      supervisorPin: useAuditWithoutPin ? '' : supervisorPin.trim(),
      reenviarComanda: useAuditWithoutPin ? true : reenviarComanda,
      modoAutorizacion: useAuditWithoutPin ? 'CAJA_CON_AUDITORIA' : 'PIN_SUPERVISOR',
    });
  };

  return (
    <ElianaModalScope
      open
      priority={55}
      onClose={onClose}
      className="fixed inset-0 z-[10060] bg-zinc-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 pb-3">
          <div className="flex items-center gap-2 text-rose-700">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <div>
              <h3 className="font-extrabold text-sm text-zinc-950">{titleText}</h3>
              <p className="text-[11px] text-zinc-500">{subtitleText}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isBlockedComandero ? (
          <div className="p-3 bg-rose-50 border border-rose-300 text-xs font-semibold text-rose-900 flex items-start gap-2">
            <Ban className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <span>
              Las Comanderas no están autorizadas para anular ítems ni tickets ya comandados. Solicita la anulación directamente en Caja Principal.
            </span>
          </div>
        ) : (
          <div className="p-2.5 bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              {useAuditWithoutPin ? (
                <>
                  Política <b>Caja con Auditoría</b> activa: no se solicita PIN, pero la anulación imprimirá automáticamente la tirilla <b>ANULACIÓN DE COMANDA</b> y quedará marcada como <b>PENDIENTE_REVISION_ADMIN</b> en Corte X y Z.
                </>
              ) : (
                <>
                  Este {isOrderMode ? 'ticket tiene productos ya enviados' : 'producto ya fue enviado'} a cocina. Requiere motivo tipificado y autorización con PIN de supervisor.
                </>
              )}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
            {errorMsg}
          </div>
        )}

        {!isBlockedComandero && (
          <>
            <div className="space-y-2">
              <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-600">
                1. Motivo tipificado obligatorio
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                {MOTIVOS_ANULACION_COMANDADOS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setMotivoCodigo(opt.code)}
                    className={`px-2.5 py-2 border text-left text-xs font-semibold cursor-pointer flex items-center justify-between ${
                      motivoCodigo === opt.code
                        ? 'bg-[#111111] text-white border-[#111111]'
                        : 'bg-zinc-50 text-zinc-800 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="font-mono text-[9px] opacity-70">{opt.code}</span>
                  </button>
                ))}
              </div>
              <input
                type="text"
                required={noteRequired}
                value={observacion}
                onChange={(e) => setObservacion(e.target.value)}
                placeholder={
                  noteRequired
                    ? 'Observación obligatoria para "Otro"...'
                    : 'Observación adicional (opcional)...'
                }
                className="w-full px-3 py-2 border border-zinc-300 text-xs font-semibold outline-none focus:border-[#111111]"
              />
            </div>

            {!useAuditWithoutPin && (
              <div className="space-y-1.5">
                <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-600">
                  2. Contraseña / PIN Administrativo (Autorización)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={supervisorPin}
                    onChange={(e) => setSupervisorPin(e.target.value)}
                    placeholder="Contraseña de usuario Administrativo"
                    className="w-full pl-9 pr-3 py-2 border border-zinc-300 text-xs font-bold outline-none focus:border-[#111111]"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 p-2.5 bg-zinc-50 border border-zinc-200 cursor-pointer text-xs font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={useAuditWithoutPin ? true : reenviarComanda}
                disabled={useAuditWithoutPin}
                onChange={(e) => setReenviarComanda(e.target.checked)}
              />
              <Printer className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
              <span>
                {useAuditWithoutPin
                  ? 'Impresión automática obligatoria: ANULACIÓN DE COMANDA'
                  : 'Enviar aviso de cancelación / comanda actualizada a cocina'}
              </span>
            </label>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
          >
            Cancelar
          </button>
          {!isBlockedComandero && (
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {busyAction
                  ? 'Procesando...'
                  : useAuditWithoutPin
                    ? 'Anular con Auditoría'
                    : 'Autorizar y Anular'}
              </span>
            </button>
          )}
        </div>
      </form>
    </ElianaModalScope>
  );
}
