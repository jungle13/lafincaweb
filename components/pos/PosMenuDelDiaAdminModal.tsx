'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUp, Plus, Search, Trash2, Utensils, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { MenuDelDiaStep } from '@/lib/menuDelDiaClassifier';
import type { ProductoVenta } from './types';

interface PosMenuDelDiaAdminModalProps {
  isOpen: boolean;
  productos: ProductoVenta[];
  busy?: boolean;
  onClose: () => void;
  onUpdateStep: (
    updates: Array<{ producto_id: string; paso_menu_dia: MenuDelDiaStep | null; orden_menu_dia?: number }>
  ) => Promise<void>;
}

const STEPS: Array<{ id: MenuDelDiaStep; title: string; subtitle: string }> = [
  { id: 'PROTEINA', title: '1. PROTEÍNA', subtitle: 'Porciones y ejecutivos' },
  { id: 'PRINCIPIO', title: '2. PRINCIPIO', subtitle: 'Porc principio (#1) y acompañamientos' },
  { id: 'SOPA', title: '3. SOPA', subtitle: 'Sopas disponibles (Sin Sopa es fija)' },
];

export default function PosMenuDelDiaAdminModal({
  isOpen,
  productos,
  busy = false,
  onClose,
  onUpdateStep,
}: PosMenuDelDiaAdminModalProps) {
  const [activeStep, setActiveStep] = useState<MenuDelDiaStep>('PRINCIPIO');
  const [searchAdd, setSearchAdd] = useState('');

  const configuredByStep = useMemo(() => {
    const map: Record<MenuDelDiaStep, ProductoVenta[]> = {
      PROTEINA: [],
      PRINCIPIO: [],
      SOPA: [],
    };
    for (const p of productos) {
      if (p.paso_menu_dia && map[p.paso_menu_dia]) {
        map[p.paso_menu_dia].push(p);
      }
    }
    for (const k of Object.keys(map) as MenuDelDiaStep[]) {
      map[k].sort((a, b) => {
        const diff = Number(a.orden_menu_dia ?? 100) - Number(b.orden_menu_dia ?? 100);
        if (diff !== 0) return diff;
        return a.nombre.localeCompare(b.nombre, 'es');
      });
    }
    return map;
  }, [productos]);

  const candidatesToAdd = useMemo(() => {
    const q = searchAdd.trim().toLowerCase();
    return productos
      .filter((p) => p.paso_menu_dia !== activeStep)
      .filter(
        (p) => !q || p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [productos, activeStep, searchAdd]);

  if (!isOpen) return null;

  const activeList = configuredByStep[activeStep];

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[10010] bg-zinc-950/55 flex items-center justify-center p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-xl border border-zinc-300 shadow-2xl max-w-4xl w-full max-h-[88dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Utensils className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base text-zinc-900">
                Configurar Sugerencias del Menú del Día
              </h3>
              <p className="text-[11px] text-zinc-500">
                Define qué insumos aparecen en 1. Proteína, 2. Principio y 3. Sopa (sincronizado en BD para Caja y APK).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-500 hover:text-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 border-b border-zinc-200 bg-white shrink-0">
          {STEPS.map((s) => {
            const active = activeStep === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveStep(s.id)}
                className={`px-4 py-2.5 text-left border-r last:border-r-0 border-zinc-200 cursor-pointer transition ${
                  active ? 'bg-blue-600 text-white' : 'bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
              >
                <div className="text-xs font-extrabold">
                  {s.title} ({configuredByStep[s.id].length})
                </div>
                <div className={`text-[10px] ${active ? 'text-blue-100' : 'text-zinc-500'}`}>
                  {s.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 flex-1 min-h-0 overflow-hidden divide-y md:divide-y-0 md:divide-x divide-zinc-200">
          {/* Lista actual en este paso */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 text-xs font-bold text-zinc-700 shrink-0">
              Activos en {activeStep} ({activeList.length})
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
              {activeList.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-400">
                  No hay productos asignados a {activeStep}. Agrégalos desde el panel derecho.
                </div>
              ) : (
                activeList.map((p, idx) => (
                  <div
                    key={p.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-zinc-50"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-zinc-900 truncate">
                        {idx === 0 && (
                          <span className="mr-1.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[9px] font-bold">
                            #1 DEFECTO
                          </span>
                        )}
                        {p.nombre}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        Cód: {p.codigo} · {formatMoney(p.precio_total)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {idx > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          title="Poner de primero (#1)"
                          onClick={() => {
                            const updates = [
                              { producto_id: p.id, paso_menu_dia: activeStep, orden_menu_dia: 1 },
                              ...(activeList[0]
                                ? [
                                    {
                                      producto_id: activeList[0].id,
                                      paso_menu_dia: activeStep,
                                      orden_menu_dia: 20,
                                    },
                                  ]
                                : []),
                            ];
                            void onUpdateStep(updates);
                          }}
                          className="p-1.5 rounded border border-zinc-200 bg-white hover:bg-blue-50 text-blue-700 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        title="Quitar de este paso"
                        onClick={() =>
                          void onUpdateStep([{ producto_id: p.id, paso_menu_dia: null, orden_menu_dia: 100 }])
                        }
                        className="p-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Agregar productos del catálogo */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            <div className="p-3 bg-zinc-50 border-b border-zinc-200 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchAdd}
                  onChange={(e) => setSearchAdd(e.target.value)}
                  placeholder={`Buscar producto para agregar a ${activeStep}...`}
                  className="w-full pl-8 pr-3 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white outline-none focus:border-blue-600"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
              {candidatesToAdd.map((p) => (
                <div
                  key={p.id}
                  className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-zinc-50"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900 truncate">{p.nombre}</div>
                    <div className="text-[10px] font-mono text-zinc-400">
                      {p.codigo} · {p.categoria} · {formatMoney(p.precio_total)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void onUpdateStep([
                        {
                          producto_id: p.id,
                          paso_menu_dia: activeStep,
                          orden_menu_dia: activeList.length === 0 ? 1 : 20,
                        },
                      ])
                    }
                    className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" /> Agregar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
