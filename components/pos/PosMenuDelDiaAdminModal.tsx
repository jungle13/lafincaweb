'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Plus, Search, Trash2, Utensils, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import {
  loadCachedEmpresaConfig,
  normalizeOpcionesPrincipioDetalle,
  normalizeOpcionesSopaMenu,
  saveCachedEmpresaConfig,
  type EmpresaConfig,
  type OpcionRapidaMenu,
  type OpcionSopaMenu,
} from '@/lib/empresaConfig';
import {
  isMenuProteina20k,
  isPorcPrincipioProduct,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import { posFetch } from '@/lib/posApiClient';
import { syncEmpresaToPosConfig, type ElianaPosConfig } from '@/lib/posConfig';
import type { ProductoVenta } from './types';

interface PosMenuDelDiaAdminModalProps {
  isOpen: boolean;
  productos: ProductoVenta[];
  busy?: boolean;
  onClose: () => void;
  onUpdateStep: (
    updates: Array<{ producto_id: string; paso_menu_dia: MenuDelDiaStep | null; orden_menu_dia?: number }>
  ) => Promise<void>;
  onOptionsSynced?: (config: ElianaPosConfig) => void;
}

const STEPS: Array<{ id: MenuDelDiaStep; title: string; subtitle: string }> = [
  { id: 'PROTEINA', title: '1. PROTEÍNA', subtitle: 'Porciones y ejecutivos' },
  { id: 'PRINCIPIO', title: '2. PRINCIPIO', subtitle: 'Porc principio (#1) y acompañamientos' },
  { id: 'SOPA', title: '3. SOPA', subtitle: 'Sopas disponibles (Sin Sopa es fija)' },
];

async function parseJsonSafe<T>(res: Response): Promise<{ ok: boolean; data: T | null; rawText: string }> {
  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.startsWith('<')) {
    return { ok: false, data: null, rawText };
  }
  try {
    return { ok: true, data: JSON.parse(trimmed) as T, rawText };
  } catch {
    return { ok: false, data: null, rawText };
  }
}

export default function PosMenuDelDiaAdminModal({
  isOpen,
  productos,
  busy = false,
  onClose,
  onUpdateStep,
  onOptionsSynced,
}: PosMenuDelDiaAdminModalProps) {
  const [activeStep, setActiveStep] = useState<MenuDelDiaStep>('PRINCIPIO');
  const [searchAdd, setSearchAdd] = useState('');
  const [opcionesPrincipio, setOpcionesPrincipio] = useState<OpcionRapidaMenu[]>([]);
  const [opcionesSopa, setOpcionesSopa] = useState<OpcionSopaMenu[]>([]);
  const [nuevoPrincipioNombre, setNuevoPrincipioNombre] = useState('');
  const [nuevoPrincipioRecargo, setNuevoPrincipioRecargo] = useState('0');
  const [nuevaSopaNombre, setNuevaSopaNombre] = useState('');
  const [nuevoSopaRecargo, setNuevoSopaRecargo] = useState('0');
  const [savingQuick, setSavingQuick] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuickError(null);
    const cached = loadCachedEmpresaConfig();
    setOpcionesPrincipio(
      normalizeOpcionesPrincipioDetalle(cached.opciones_principio_detalles, cached.opciones_principio_menu)
    );
    setOpcionesSopa(normalizeOpcionesSopaMenu(cached.opciones_sopa_menu));

    let cancelled = false;
    void posFetch('/api/empresa', { cache: 'no-store', timeoutMs: 6000 })
      .then(async (res) => {
        if (!res.ok) return null;
        const parsed = await parseJsonSafe<{ success?: boolean; empresa?: Partial<EmpresaConfig> }>(res);
        return parsed.ok ? parsed.data : null;
      })
      .then((json) => {
        if (cancelled || !json?.success || !json.empresa) return;
        const normalized = saveCachedEmpresaConfig(json.empresa);
        const synced = syncEmpresaToPosConfig(normalized);
        onOptionsSynced?.(synced);
        setOpcionesPrincipio(
          normalizeOpcionesPrincipioDetalle(
            normalized.opciones_principio_detalles,
            normalized.opciones_principio_menu
          )
        );
        setOpcionesSopa(normalizeOpcionesSopaMenu(normalized.opciones_sopa_menu));
      })
      .catch(() => {
        // Mantiene datos cacheados si falla la red
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, onOptionsSynced]);

  async function savePartialOptions(payload: {
    opciones_principio_detalles?: OpcionRapidaMenu[];
    opciones_sopa_menu?: OpcionSopaMenu[];
  }): Promise<void> {
    setSavingQuick(true);
    setQuickError(null);
    const bodyPayload: Record<string, unknown> = {
      ...(payload.opciones_principio_detalles !== undefined
        ? {
            opciones_principio_detalles: payload.opciones_principio_detalles,
            opciones_principio_menu: payload.opciones_principio_detalles.map((d) => d.nombre),
          }
        : {}),
      ...(payload.opciones_sopa_menu !== undefined
        ? { opciones_sopa_menu: payload.opciones_sopa_menu }
        : {}),
    };

    try {
      let savedEmpresa: Partial<EmpresaConfig> | null = null;
      let lastErrorMsg = 'No se pudo guardar la configuración.';

      const posRes = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GUARDAR_OPCIONES_MENU_DIA',
          ...bodyPayload,
        }),
      });
      const posParsed = await parseJsonSafe<{
        success?: boolean;
        empresa?: Partial<EmpresaConfig>;
        error?: string;
      }>(posRes);

      if (posRes.ok && posParsed.ok && posParsed.data?.success && posParsed.data.empresa) {
        savedEmpresa = posParsed.data.empresa;
      } else {
        if (posParsed.ok && posParsed.data?.error) {
          lastErrorMsg = posParsed.data.error;
        }
        const empRes = await posFetch('/api/empresa', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        const empParsed = await parseJsonSafe<{
          success?: boolean;
          empresa?: Partial<EmpresaConfig>;
          error?: string;
        }>(empRes);
        if (empRes.ok && empParsed.ok && empParsed.data?.success && empParsed.data.empresa) {
          savedEmpresa = empParsed.data.empresa;
        } else if (empParsed.ok && empParsed.data?.error) {
          lastErrorMsg = empParsed.data.error;
        } else if (!empParsed.ok) {
          lastErrorMsg =
            'El servidor API respondió HTML en lugar de JSON. Verifica la conexión o despliega la última versión del servidor.';
        }
      }

      if (!savedEmpresa) {
        throw new Error(lastErrorMsg);
      }

      const normalized = saveCachedEmpresaConfig(savedEmpresa);
      const synced = syncEmpresaToPosConfig(normalized);
      onOptionsSynced?.(synced);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('eliana-principios-updated'));
      }
      setOpcionesPrincipio(
        normalizeOpcionesPrincipioDetalle(
          normalized.opciones_principio_detalles,
          normalized.opciones_principio_menu
        )
      );
      setOpcionesSopa(normalizeOpcionesSopaMenu(normalized.opciones_sopa_menu));
    } catch (err: unknown) {
      setQuickError(err instanceof Error ? err.message : 'Error guardando opciones rápidas');
    } finally {
      setSavingQuick(false);
    }
  }

  function handleAddPrincipio(custom?: { nombre: string; recargo?: number; producto_id?: string | null }): void {
    const clean = (custom?.nombre ?? nuevoPrincipioNombre).trim();
    if (!clean) return;
    if (opcionesPrincipio.some((p) => p.nombre.toLowerCase() === clean.toLowerCase())) {
      setQuickError('Ese principio ya está en la lista.');
      return;
    }
    const parsedRecargo = Math.max(
      0,
      Math.round(Number(custom?.recargo ?? nuevoPrincipioRecargo) || 0)
    );
    const next: OpcionRapidaMenu[] = [
      ...opcionesPrincipio,
      { nombre: clean, recargo: parsedRecargo, producto_id: custom?.producto_id ?? null },
    ];
    if (!custom) {
      setNuevoPrincipioNombre('');
      setNuevoPrincipioRecargo('0');
    }
    setOpcionesPrincipio(next);
    void savePartialOptions({ opciones_principio_detalles: next });
  }

  function handleUpdatePrincipioRecargo(nombre: string, rawVal: string): void {
    const parsedRecargo = Math.max(0, Math.round(Number(rawVal) || 0));
    const current = opcionesPrincipio.find((p) => p.nombre === nombre);
    if (!current || current.recargo === parsedRecargo) return;
    const next = opcionesPrincipio.map((p) =>
      p.nombre === nombre ? { ...p, recargo: parsedRecargo } : p
    );
    setOpcionesPrincipio(next);
    void savePartialOptions({ opciones_principio_detalles: next });
  }

  function handleMovePrincipioFirst(nombre: string): void {
    const target = opcionesPrincipio.find((p) => p.nombre === nombre);
    if (!target) return;
    const next = [target, ...opcionesPrincipio.filter((p) => p.nombre !== nombre)];
    setOpcionesPrincipio(next);
    void savePartialOptions({ opciones_principio_detalles: next });
  }

  function handleRemovePrincipio(nombre: string): void {
    const next = opcionesPrincipio.filter((p) => p.nombre !== nombre);
    setOpcionesPrincipio(next);
    void savePartialOptions({ opciones_principio_detalles: next });
  }

  function handleAddSopa(custom?: { nombre: string; recargo?: number; producto_id?: string | null }): void {
    const clean = (custom?.nombre ?? nuevaSopaNombre).trim();
    if (!clean) return;
    if (opcionesSopa.some((s) => s.nombre.toLowerCase() === clean.toLowerCase())) {
      setQuickError('Esa sopa ya está en la lista.');
      return;
    }
    const parsedRecargo = Math.max(
      0,
      Math.round(Number(custom?.recargo ?? nuevoSopaRecargo) || 0)
    );
    const next = [
      ...opcionesSopa,
      { nombre: clean, recargo: parsedRecargo, producto_id: custom?.producto_id ?? null },
    ];
    if (!custom) {
      setNuevaSopaNombre('');
      setNuevoSopaRecargo('0');
    }
    setOpcionesSopa(next);
    void savePartialOptions({ opciones_sopa_menu: next });
  }

  function handleUpdateSopaRecargo(nombre: string, rawVal: string): void {
    const parsedRecargo = Math.max(0, Math.round(Number(rawVal) || 0));
    const current = opcionesSopa.find((s) => s.nombre === nombre);
    if (!current || current.recargo === parsedRecargo) return;
    const next = opcionesSopa.map((s) =>
      s.nombre === nombre ? { ...s, recargo: parsedRecargo } : s
    );
    setOpcionesSopa(next);
    void savePartialOptions({ opciones_sopa_menu: next });
  }

  function handleMoveSopaFirst(nombre: string): void {
    const target = opcionesSopa.find((s) => s.nombre === nombre);
    if (!target) return;
    const next = [target, ...opcionesSopa.filter((s) => s.nombre !== nombre)];
    setOpcionesSopa(next);
    void savePartialOptions({ opciones_sopa_menu: next });
  }

  function handleRemoveSopa(nombre: string): void {
    const next = opcionesSopa.filter((s) => s.nombre !== nombre);
    setOpcionesSopa(next);
    void savePartialOptions({ opciones_sopa_menu: next });
  }

  const configuredByStep = useMemo(() => {
    const map: Record<MenuDelDiaStep, ProductoVenta[]> = {
      PROTEINA: [],
      PRINCIPIO: [],
      SOPA: [],
      LLEVAR: [],
    };
    for (const p of productos) {
      if (p.paso_menu_dia === 'PROTEINA') {
        if (isMenuProteina20k(p)) {
          map.PROTEINA.push(p);
        }
      } else if (p.paso_menu_dia && map[p.paso_menu_dia]) {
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
      .filter((p) => {
        if (activeStep === 'PROTEINA') {
          return p.paso_menu_dia !== 'PROTEINA' && isMenuProteina20k(p);
        }
        if (activeStep === 'PRINCIPIO') {
          if (isPorcPrincipioProduct(p)) return false;
          return !opcionesPrincipio.some((o) => o.nombre.toLowerCase() === p.nombre.toLowerCase());
        }
        return !opcionesSopa.some((o) => o.nombre.toLowerCase() === p.nombre.toLowerCase());
      })
      .filter(
        (p) => !q || p.nombre.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [productos, activeStep, searchAdd, opcionesPrincipio, opcionesSopa]);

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
                  {s.title} (
                  {s.id === 'PRINCIPIO'
                    ? opcionesPrincipio.length
                    : s.id === 'SOPA'
                      ? opcionesSopa.length
                      : configuredByStep[s.id].length}
                  )
                </div>
                <div className={`text-[10px] ${active ? 'text-blue-100' : 'text-zinc-500'}`}>
                  {s.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 flex-1 min-h-0 overflow-hidden divide-y md:divide-y-0 md:divide-x divide-zinc-200">
          {/* Lista actual en este paso / Opciones rápidas */}
          <div className="flex flex-col min-h-0 overflow-hidden">
            {activeStep === 'SOPA' && (
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-amber-50/40">
                <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 shrink-0">
                  <div>
                    <div className="text-xs font-bold text-amber-950">
                      Opciones rápidas de sopa ({opcionesSopa.length})
                    </div>
                    <div className="text-[10px] text-amber-800">
                      Precio visible $0 al armar el menú; el mayor valor se suma automáticamente a la proteína (ej. Sancocho domingo +$1.000).
                    </div>
                  </div>
                </div>
                {quickError && (
                  <div className="px-4 py-1.5 bg-red-50 border-b border-red-200 text-[11px] text-red-700 shrink-0">
                    {quickError}
                  </div>
                )}
                <div className="p-2.5 border-b border-amber-100 flex items-center gap-1.5 shrink-0">
                  <input
                    type="text"
                    value={nuevaSopaNombre}
                    onChange={(e) => setNuevaSopaNombre(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddSopa();
                      }
                    }}
                    placeholder="Nueva sopa (ej. Sancocho domingo)"
                    className="flex-1 min-w-0 px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs bg-white outline-none focus:border-blue-600"
                  />
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={nuevoSopaRecargo}
                    onChange={(e) => setNuevoSopaRecargo(e.target.value)}
                    title="Mayor valor a sumar a la proteína (COP)"
                    placeholder="+$"
                    className="w-24 px-2 py-1.5 border border-zinc-300 rounded-md text-xs bg-white outline-none focus:border-blue-600 font-mono text-right"
                  />
                  <button
                    type="button"
                    disabled={busy || savingQuick || !nuevaSopaNombre.trim()}
                    onClick={() => handleAddSopa()}
                    className="px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" /> Agregar
                  </button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-amber-100/80">
                  {opcionesSopa.length === 0 ? (
                    <div className="p-4 text-center text-[11px] text-zinc-400">
                      Sin sopas rápidas configuradas (solo se mostrará Sin Sopa).
                    </div>
                  ) : (
                    opcionesSopa.map((s, sIdx) => (
                      <div
                        key={s.nombre}
                        className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-amber-50/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-zinc-900 truncate">{s.nombre}</div>
                          <div className="text-[10px] text-zinc-500 flex items-center gap-1.5">
                            <span>$0 en línea</span>
                            {s.recargo > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-mono font-bold">
                                +{formatMoney(s.recargo)} a proteína
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {sIdx > 0 && (
                            <button
                              type="button"
                              disabled={busy || savingQuick}
                              title="Subir al inicio"
                              onClick={() => handleMoveSopaFirst(s.nombre)}
                              className="p-1.5 rounded border border-zinc-200 bg-white hover:bg-blue-50 text-blue-700 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <input
                            type="number"
                            min={0}
                            step={500}
                            defaultValue={s.recargo}
                            key={`${s.nombre}-${s.recargo}`}
                            disabled={busy || savingQuick}
                            onBlur={(e) => handleUpdateSopaRecargo(s.nombre, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleUpdateSopaRecargo(s.nombre, e.currentTarget.value);
                              }
                            }}
                            title="Editar mayor valor a proteína (COP)"
                            className="w-20 px-2 py-1 border border-zinc-200 rounded text-[11px] font-mono bg-white text-right"
                          />
                          <button
                            type="button"
                            disabled={busy || savingQuick}
                            title="Eliminar sopa rápida"
                            onClick={() => handleRemoveSopa(s.nombre)}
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
            )}

            {activeStep === 'PRINCIPIO' && (
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-blue-50/35">
                <div className="px-4 py-2 bg-blue-50 border-b border-blue-200 flex items-center justify-between gap-2 shrink-0">
                  <div>
                    <div className="text-xs font-bold text-blue-950">
                      Opciones rápidas de principio ({opcionesPrincipio.length})
                    </div>
                    <div className="text-[10px] text-blue-800">
                      Se muestran a $0 en el menú; puedes configurar un mayor valor opcional que se suma a la proteína.
                    </div>
                  </div>
                </div>
                {quickError && (
                  <div className="px-4 py-1.5 bg-red-50 border-b border-red-200 text-[11px] text-red-700 shrink-0">
                    {quickError}
                  </div>
                )}
                <div className="p-2.5 border-b border-blue-100 flex items-center gap-1.5 shrink-0">
                  <input
                    type="text"
                    value={nuevoPrincipioNombre}
                    onChange={(e) => setNuevoPrincipioNombre(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddPrincipio();
                      }
                    }}
                    placeholder="Nuevo principio (ej. Frijoles)"
                    className="flex-1 min-w-0 px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs bg-white outline-none focus:border-blue-600"
                  />
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={nuevoPrincipioRecargo}
                    onChange={(e) => setNuevoPrincipioRecargo(e.target.value)}
                    title="Mayor valor a sumar a la proteína (COP)"
                    placeholder="+$"
                    className="w-24 px-2 py-1.5 border border-zinc-300 rounded-md text-xs bg-white outline-none focus:border-blue-600 font-mono text-right"
                  />
                  <button
                    type="button"
                    disabled={busy || savingQuick || !nuevoPrincipioNombre.trim()}
                    onClick={() => handleAddPrincipio()}
                    className="px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" /> Agregar
                  </button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-blue-100/80">
                  {opcionesPrincipio.length === 0 ? (
                    <div className="p-4 text-center text-[11px] text-zinc-400">
                      Sin principios rápidos configurados (solo se mostrará Sin Principio).
                    </div>
                  ) : (
                    opcionesPrincipio.map((p, pIdx) => (
                      <div
                        key={p.nombre}
                        className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-blue-50/60"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-zinc-900 truncate">{p.nombre}</div>
                          <div className="text-[10px] text-zinc-500 flex items-center gap-1.5">
                            <span>$0 en línea</span>
                            {p.recargo > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-mono font-bold">
                                +{formatMoney(p.recargo)} a proteína
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {pIdx > 0 && (
                            <button
                              type="button"
                              disabled={busy || savingQuick}
                              title="Subir al inicio"
                              onClick={() => handleMovePrincipioFirst(p.nombre)}
                              className="p-1.5 rounded border border-zinc-200 bg-white hover:bg-blue-50 text-blue-700 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <input
                            type="number"
                            min={0}
                            step={500}
                            defaultValue={p.recargo}
                            key={`${p.nombre}-${p.recargo}`}
                            disabled={busy || savingQuick}
                            onBlur={(e) => handleUpdatePrincipioRecargo(p.nombre, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleUpdatePrincipioRecargo(p.nombre, e.currentTarget.value);
                              }
                            }}
                            title="Editar mayor valor a proteína (COP)"
                            className="w-20 px-2 py-1 border border-zinc-200 rounded text-[11px] font-mono bg-white text-right"
                          />
                          <button
                            type="button"
                            disabled={busy || savingQuick}
                            title="Eliminar principio rápido"
                            onClick={() => handleRemovePrincipio(p.nombre)}
                            className="p-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeStep === 'PROTEINA' && (
              <>
                <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 text-xs font-bold text-zinc-700 shrink-0">
                  Activos en PROTEÍNA ({activeList.length})
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
                  {activeList.length === 0 ? (
                    <div className="p-8 text-center text-xs text-zinc-400">
                      No hay proteínas de $20.000 asignadas explícitamente (se mostrarán todas las de $20.000 del catálogo).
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
              </>
            )}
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
                    disabled={busy || savingQuick}
                    onClick={() => {
                      if (activeStep === 'PRINCIPIO') {
                        handleAddPrincipio({ nombre: p.nombre, recargo: 0, producto_id: p.id });
                        return;
                      }
                      if (activeStep === 'SOPA') {
                        handleAddSopa({ nombre: p.nombre, recargo: 0, producto_id: p.id });
                        return;
                      }
                      void onUpdateStep([
                        {
                          producto_id: p.id,
                          paso_menu_dia: activeStep,
                          orden_menu_dia: activeList.length === 0 ? 1 : 20,
                        },
                      ]);
                    }}
                    className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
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
