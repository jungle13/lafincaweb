'use client';

import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, RotateCcw, User, X, Check } from 'lucide-react';
import {
  CASHIER_FILTER_CHANNELS,
  DEFAULT_CASHIER_TICKET_FILTER,
  normalizeCashierFilterKey,
  sanitizeCashierTicketFilter,
  type CashierFilterChannelKey,
  type CashierTicketVisibilityFilter,
} from '@/lib/posCashierTicketFilter';
import type { OperarioPos, PosCaja } from '@/components/pos/types';

export interface PosTicketVisibilityModalProps {
  open: boolean;
  onClose: () => void;
  effectiveFilter: CashierTicketVisibilityFilter;
  filterSource: 'MANUAL_SESSION' | 'CAJA_WEB_PRESET' | 'ALL_DEFAULT';
  hasCajaWebPreset: boolean;
  cajaNombre: string;
  currentUsername: string;
  cajasCatalogo: PosCaja[];
  operarios: OperarioPos[];
  totalOpenCount: number;
  visibleCount: number;
  onApplyManualFilter: (nextFilter: CashierTicketVisibilityFilter) => void;
  onRestoreCajaDefault: () => void;
}

export default function PosTicketVisibilityModal({
  open,
  onClose,
  effectiveFilter,
  filterSource,
  hasCajaWebPreset,
  cajaNombre,
  currentUsername,
  cajasCatalogo,
  operarios,
  totalOpenCount,
  visibleCount,
  onApplyManualFilter,
  onRestoreCajaDefault,
}: PosTicketVisibilityModalProps) {
  const [draft, setDraft] = useState<CashierTicketVisibilityFilter>(() =>
    sanitizeCashierTicketFilter(effectiveFilter)
  );

  useEffect(() => {
    if (open) {
      setDraft(sanitizeCashierTicketFilter(effectiveFilter));
    }
  }, [open, effectiveFilter]);

  if (!open) return null;

  const toggleChannel = (ch: CashierFilterChannelKey) => {
    setDraft((prev) => {
      const exists = prev.channels.includes(ch);
      return {
        ...prev,
        channels: exists ? prev.channels.filter((c) => c !== ch) : [...prev.channels, ch],
      };
    });
  };

  const toggleTerminal = (key: string) => {
    const norm = normalizeCashierFilterKey(key);
    if (!norm) return;
    setDraft((prev) => {
      const exists = prev.terminalKeys.includes(norm);
      return {
        ...prev,
        terminalKeys: exists
          ? prev.terminalKeys.filter((k) => k !== norm)
          : [...prev.terminalKeys, norm],
      };
    });
  };

  const toggleUser = (key: string) => {
    const norm = normalizeCashierFilterKey(key);
    if (!norm) return;
    setDraft((prev) => {
      const exists = prev.userKeys.includes(norm);
      return {
        ...prev,
        userKeys: exists
          ? prev.userKeys.filter((k) => k !== norm)
          : [...prev.userKeys, norm],
      };
    });
  };

  const handleSave = () => {
    onApplyManualFilter(sanitizeCashierTicketFilter(draft));
    onClose();
  };

  const handleShowAll = () => {
    onApplyManualFilter({
      ...DEFAULT_CASHIER_TICKET_FILTER,
      alwaysShowNewLocalTickets: draft.alwaysShowNewLocalTickets,
    });
    onClose();
  };

  const handleOnlyMine = () => {
    const me = normalizeCashierFilterKey(currentUsername);
    onApplyManualFilter({
      terminalKeys: [],
      userKeys: me ? [me] : [],
      channels: [],
      alwaysShowNewLocalTickets: draft.alwaysShowNewLocalTickets,
    });
    onClose();
  };

  const handleRestore = () => {
    onRestoreCajaDefault();
    onClose();
  };

  const sourceLabel =
    filterSource === 'MANUAL_SESSION'
      ? 'Personalizado en esta sesión'
      : filterSource === 'CAJA_WEB_PRESET'
        ? `Preset configurado para ${cajaNombre}`
        : 'Predeterminado (todos visibles)';

  return (
    <div
      className="fixed inset-0 z-[10080] bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Filtro visual de tickets abiertos"
    >
      <div className="bg-white border border-zinc-300 rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-zinc-900">
        {/* Header fijo */}
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between gap-3 shrink-0 bg-zinc-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <Eye className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-zinc-900 truncate">
                Filtro visual de tickets abiertos ({visibleCount} de {totalOpenCount})
              </h2>
              <p className="text-[11px] text-zinc-500 truncate">
                Origen activo: <span className="font-semibold text-zinc-700">{sourceLabel}</span> · No afecta Corte X/Z ni comanderas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar filtro visual"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cuerpo con scroll controlado */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Atajos de 1 clic */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleShowAll}
              className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 font-semibold text-zinc-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-emerald-600" />
              Ver todos los tickets
            </button>
            {currentUsername && (
              <button
                type="button"
                onClick={handleOnlyMine}
                className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 font-semibold text-blue-800 flex items-center gap-1.5 cursor-pointer"
              >
                <User className="w-3.5 h-3.5" />
                Solo mis tickets ({currentUsername})
              </button>
            )}
            <button
              type="button"
              onClick={handleRestore}
              className="px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 font-semibold text-amber-900 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {hasCajaWebPreset ? 'Restaurar configuración de la caja' : 'Limpiar filtro de sesión'}
            </button>
          </div>

          {/* Eje 1: Canales / CRM */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                1. Canales y CRM {draft.channels.length === 0 ? '(Todos)' : `(${draft.channels.length})`}
              </span>
              {draft.channels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, channels: [] }))}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Seleccionar todos
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CASHIER_FILTER_CHANNELS.map((ch) => {
                const active = draft.channels.includes(ch.key);
                return (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => toggleChannel(ch.key)}
                    className={`px-3 py-2 rounded-lg border text-left font-semibold transition cursor-pointer flex items-center justify-between gap-1.5 ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                    }`}
                  >
                    <span className="truncate">{ch.label}</span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Eje 2: Terminales origen */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                2. Terminal / Comandera de origen {draft.terminalKeys.length === 0 ? '(Todas)' : `(${draft.terminalKeys.length})`}
              </span>
              {draft.terminalKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, terminalKeys: [] }))}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Seleccionar todas
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {cajasCatalogo.length === 0 ? (
                <span className="text-zinc-400 italic">No hay terminales registradas.</span>
              ) : (
                cajasCatalogo.map((c) => {
                  const keyNorm = normalizeCashierFilterKey(c.id || c.nombre);
                  const nameNorm = normalizeCashierFilterKey(c.nombre);
                  const active =
                    draft.terminalKeys.includes(keyNorm) || draft.terminalKeys.includes(nameNorm);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleTerminal(c.id || c.nombre)}
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                      }`}
                    >
                      <span>{c.nombre}</span>
                      <span className={`text-[10px] ${active ? 'text-zinc-300' : 'text-zinc-400'}`}>
                        {c.tipo_terminal === 'COMANDERO_SALON' ? 'Comandero' : c.es_principal ? 'Principal' : 'Caja'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Eje 3: Usuarios / Meseros / Creadores */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                3. Mesero / Creador del ticket {draft.userKeys.length === 0 ? '(Todos)' : `(${draft.userKeys.length})`}
              </span>
              {draft.userKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, userKeys: [] }))}
                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Seleccionar todos
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {operarios.length === 0 ? (
                <span className="text-zinc-400 italic">No hay operarios activos cargados.</span>
              ) : (
                operarios.map((op) => {
                  const uNorm = normalizeCashierFilterKey(op.username || op.nombre_cajero);
                  const nNorm = normalizeCashierFilterKey(op.nombre_cajero);
                  const active =
                    draft.userKeys.includes(uNorm) || (nNorm ? draft.userKeys.includes(nNorm) : false);
                  return (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => toggleUser(op.username || op.nombre_cajero)}
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                      }`}
                    >
                      <span>{op.nombre_cajero}</span>
                      <span className={`text-[10px] font-mono ${active ? 'text-emerald-100' : 'text-zinc-400'}`}>
                        @{op.username}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Checkbox auto-visibilidad local */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-zinc-200 bg-zinc-50 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draft.alwaysShowNewLocalTickets}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  alwaysShowNewLocalTickets: e.target.checked,
                }))
              }
              className="mt-0.5 w-4 h-4 accent-blue-600 cursor-pointer"
            />
            <div>
              <span className="font-bold text-zinc-900 block">
                Mostrar siempre tickets nuevos creados en esta caja
              </span>
              <span className="text-[11px] text-zinc-500">
                Evita que un ticket recién abierto por ti desaparezca de pantalla aunque el filtro excluya su canal o usuario.
              </span>
            </div>
          </label>
        </div>

        {/* Footer fijo */}
        <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-zinc-500 flex items-center gap-1.5">
            {draft.channels.length === 0 &&
            draft.terminalKeys.length === 0 &&
            draft.userKeys.length === 0 ? (
              <>
                <Eye className="w-3.5 h-3.5 text-emerald-600" />
                <span>Sin restricciones: se mostrarán todos los tickets abiertos</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5 text-blue-600" />
                <span>Filtro multi-eje activo (solo visual)</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" /> Aplicar filtro visual
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
