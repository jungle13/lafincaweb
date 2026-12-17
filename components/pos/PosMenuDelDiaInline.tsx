'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, RotateCcw, Search, Settings2, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import {
  EN_MESA_VIRTUAL_ID,
  getMenuDelDiaItems,
  MENU_DEL_DIA_STEPS,
  PARA_LLEVAR_VIRTUAL_ID,
  PRINCIPIO_TAG_PREFIX,
  SIN_PRINCIPIO_VIRTUAL_ID,
  SIN_SOPA_VIRTUAL_ID,
  SOPA_TAG_PREFIX,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import {
  getSortedGroups,
  resolveModoPrecio,
  type GroupSelectionEntry,
} from '@/lib/posGroupComposerEngine';
import type { OpcionRapidaMenu, OpcionSopaMenu } from '@/lib/empresaConfig';
import type {
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  ProductoVenta,
} from '@/components/pos/types';

interface PosMenuDelDiaInlineProps {
  productos: ProductoVenta[];
  isDark?: boolean;
  showSearchInput?: boolean;
  externalQuery?: string;
  step?: MenuDelDiaStep;
  onStepChange?: (nextStep: MenuDelDiaStep) => void;
  principioUnfolded?: boolean;
  onPrincipioUnfoldedChange?: (unfolded: boolean) => void;
  completedSteps?: Partial<Record<MenuDelDiaStep, string>>;
  completedBanner?: string | null;
  onReset?: () => void;
  isStepBarFocused?: boolean;
  isGridFocused?: boolean;
  focusedItemIndex?: number;
  focusedStepIndex?: number;
  itemBtnRefs?: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  stepBtnRefs?: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  onItemFocusChange?: (idx: number) => void;
  opcionesPrincipio?: string[];
  opcionesPrincipioDetalle?: OpcionRapidaMenu[];
  opcionesSopa?: OpcionSopaMenu[];
  onSelectProduct: (producto: ProductoVenta) => void;
  onSelectPrincipioTag?: (tag: string) => void;
  // Modo dinámico de 3 niveles (WP-06)
  groupProduct?: ProductoVenta | null;
  activeCategoryId?: string | null;
  onCategoryStepChange?: (grupoId: string) => void;
  selectionsByGroupId?: Record<string, GroupSelectionEntry>;
  activeGroupInstanceId?: string | null;
  activeInstanceLabel?: string | null;
  accumulatedPrice?: number;
  onSelectGroupOption?: (grupo: PosProductoGrupo, opcion: PosProductoGrupoOpcion) => void;
  onFinalizeGroup?: () => void;
  canFinalizeGroup?: boolean;
  showBackToGroups?: boolean;
  onBackToGroups?: () => void;
  canEditProducts?: boolean;
  onOpenGroupConfig?: () => void;
}

export default function PosMenuDelDiaInline({
  productos,
  isDark = false,
  showSearchInput = true,
  externalQuery,
  step: controlledStep,
  onStepChange,
  principioUnfolded: controlledPrincipioUnfolded,
  onPrincipioUnfoldedChange,
  completedSteps: controlledCompleted,
  completedBanner: controlledBanner,
  onReset,
  isStepBarFocused = false,
  isGridFocused = false,
  focusedItemIndex = 0,
  focusedStepIndex,
  itemBtnRefs,
  stepBtnRefs,
  onItemFocusChange,
  opcionesPrincipio,
  opcionesPrincipioDetalle,
  opcionesSopa,
  onSelectProduct,
  onSelectPrincipioTag,
  groupProduct,
  activeCategoryId,
  onCategoryStepChange,
  selectionsByGroupId,
  activeGroupInstanceId,
  activeInstanceLabel,
  accumulatedPrice,
  onSelectGroupOption,
  onFinalizeGroup,
  canFinalizeGroup = false,
  showBackToGroups = false,
  onBackToGroups,
  canEditProducts = false,
  onOpenGroupConfig,
}: PosMenuDelDiaInlineProps) {
  const [internalStep, setInternalStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [internalPrincipioUnfolded, setInternalPrincipioUnfolded] = useState(false);
  const [internalCompleted, setInternalCompleted] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [internalQuery, setInternalQuery] = useState('');
  const [internalBanner, setInternalBanner] = useState<string | null>(null);
  const [principioRev, setPrincipioRev] = useState(0);

  useEffect(() => {
    const onUpdated = () => setPrincipioRev((r) => r + 1);
    window.addEventListener('eliana-principios-updated', onUpdated);
    return () => window.removeEventListener('eliana-principios-updated', onUpdated);
  }, []);

  const step = controlledStep ?? internalStep;
  const principioUnfolded = controlledPrincipioUnfolded ?? internalPrincipioUnfolded;
  const setPrincipioUnfolded = (next: boolean) => {
    if (onPrincipioUnfoldedChange) onPrincipioUnfoldedChange(next);
    else setInternalPrincipioUnfolded(next);
  };
  const completedSteps = controlledCompleted ?? internalCompleted;
  const completedBanner = controlledBanner !== undefined ? controlledBanner : internalBanner;
  const effectiveQuery = externalQuery !== undefined ? externalQuery : internalQuery;

  const setStep = (next: MenuDelDiaStep) => {
    if (next !== 'PRINCIPIO') setPrincipioUnfolded(false);
    if (onStepChange) onStepChange(next);
    else setInternalStep(next);
  };

  const currentMeta = useMemo(
    () => MENU_DEL_DIA_STEPS.find((s) => s.id === step) || MENU_DEL_DIA_STEPS[0],
    [step]
  );

  const { suggestions, extraMatches } = useMemo(
    () =>
      getMenuDelDiaItems(productos, step, effectiveQuery, {
        includePrincipioTags: principioUnfolded,
        customPrincipioTags: opcionesPrincipio,
        customPrincipioOptions: opcionesPrincipioDetalle,
        customSopaOptions: opcionesSopa,
      }),
    [
      productos,
      step,
      effectiveQuery,
      principioUnfolded,
      opcionesPrincipio,
      opcionesPrincipioDetalle,
      opcionesSopa,
      principioRev,
    ]
  );

  const handlePick = (prod: ProductoVenta) => {
    if (prod.id === SIN_PRINCIPIO_VIRTUAL_ID) {
      if (onSelectPrincipioTag) {
        onSelectPrincipioTag('Sin Principio');
      } else {
        onSelectProduct(prod);
      }
      if (externalQuery === undefined) setInternalQuery('');
      if (!controlledStep && !onStepChange) {
        setInternalCompleted((prev) => ({ ...prev, PRINCIPIO: 'Sin Principio' }));
        setInternalBanner(null);
        setInternalStep('SOPA');
      }
      return;
    }

    if (prod.id.startsWith(PRINCIPIO_TAG_PREFIX)) {
      if (onSelectPrincipioTag) {
        onSelectPrincipioTag(prod.nombre);
      } else {
        onSelectProduct(prod);
      }
      if (externalQuery === undefined) setInternalQuery('');
      if (!controlledStep && !onStepChange) {
        setInternalCompleted((prev) => ({ ...prev, PRINCIPIO: prod.nombre }));
        setInternalBanner(null);
        setInternalStep('SOPA');
      }
      return;
    }

    onSelectProduct(prod);
    if (externalQuery === undefined) setInternalQuery('');

    if (!controlledStep && !onStepChange) {
      setInternalCompleted((prev) => ({ ...prev, [step]: prod.nombre }));
      if (step === 'PROTEINA') {
        setInternalBanner(null);
        setInternalPrincipioUnfolded(false);
        setInternalStep('PRINCIPIO');
      } else if (step === 'PRINCIPIO') {
        setInternalBanner(null);
        setInternalPrincipioUnfolded(false);
        setInternalStep('SOPA');
      } else if (step === 'SOPA') {
        setInternalBanner(null);
        setInternalPrincipioUnfolded(false);
        setInternalStep('LLEVAR');
      } else {
        setInternalBanner(
          prod.id === PARA_LLEVAR_VIRTUAL_ID
            ? 'Menú del Día agregado (Para llevar +$1.000).'
            : 'Menú del Día agregado (En mesa · $0).'
        );
        setInternalCompleted({});
        setInternalStep('PROTEINA');
        setTimeout(() => setInternalBanner(null), 3200);
      }
    }
  };

  const handleReset = () => {
    if (onReset) {
      onReset();
      return;
    }
    setInternalStep('PROTEINA');
    setInternalPrincipioUnfolded(false);
    setInternalCompleted({});
    setInternalQuery('');
    setInternalBanner(null);
  };

  const borderCls = isDark ? 'border-[#2E2E38]' : 'border-zinc-300';
  const surfaceCls = isDark ? 'bg-[#141419] text-[#F4F4F6]' : 'bg-white text-zinc-900';
  const panelCls = isDark ? 'bg-[#1B1B22] text-[#A1A1AA]' : 'bg-zinc-50 text-zinc-600';
  const inputCls = isDark
    ? 'bg-[#09090B] border-[#2E2E38] text-[#F4F4F6] placeholder:text-[#71717A]'
    : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400';

  const catalogById = useMemo(() => {
    const map = new Map<string, ProductoVenta>();
    for (const p of productos) map.set(p.id, p);
    return map;
  }, [productos]);

  const dynamicGroups = useMemo(
    () => (groupProduct ? getSortedGroups(groupProduct) : []),
    [groupProduct]
  );

  const activeDynamicGroup = useMemo(() => {
    if (dynamicGroups.length === 0) return null;
    if (activeCategoryId) {
      const found = dynamicGroups.find((g) => g.id === activeCategoryId);
      if (found) return found;
    }
    return dynamicGroups[0];
  }, [dynamicGroups, activeCategoryId]);

  const dynamicOptions = useMemo(() => {
    if (!activeDynamicGroup) return [];
    const q = effectiveQuery.trim().toLowerCase();
    const normQ = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return [...(activeDynamicGroup.opciones || [])]
      .filter((op) => op.disponible !== false)
      .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
      .filter((op) => {
        if (!normQ) return true;
        const nom = String(op.nombre || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        const cod = String(op.codigo_rapido || '').toLowerCase();
        const refProd = op.producto_ref_id ? catalogById.get(op.producto_ref_id) : undefined;
        const refCod = String(refProd?.codigo || '').toLowerCase();
        return nom.includes(normQ) || cod.includes(normQ) || refCod.includes(normQ);
      });
  }, [activeDynamicGroup, effectiveQuery, catalogById]);

  if (groupProduct && dynamicGroups.length > 0 && activeDynamicGroup) {
    const modoPrecio = resolveModoPrecio(groupProduct);
    const displayPrice =
      accumulatedPrice !== undefined ? accumulatedPrice : Number(groupProduct.precio_total || 0);
    const isSingleStep = dynamicGroups.length === 1;

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className={`p-2 border-b ${borderCls} ${surfaceCls} space-y-2 shrink-0`}>
          {showBackToGroups && (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onBackToGroups}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 border ${borderCls} ${panelCls} hover:opacity-90 font-mono text-[10px] font-bold uppercase tracking-[0.06em] cursor-pointer truncate`}
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">GRUPOS / {groupProduct.nombre}</span>
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeInstanceLabel && (
                  <span className="px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-bold uppercase">
                    {activeInstanceLabel}
                  </span>
                )}
                <span className="px-2 py-0.5 bg-emerald-50 border border-emerald-300 text-emerald-900 font-mono text-xs font-extrabold tabular-nums">
                  {formatMoney(displayPrice)}
                </span>
                {canEditProducts && onOpenGroupConfig && (
                  <button
                    type="button"
                    onClick={onOpenGroupConfig}
                    title="Configurar grupo"
                    className={`w-7 h-7 border ${borderCls} ${panelCls} flex items-center justify-center cursor-pointer`}
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {!isSingleStep ? (
            <div className="flex items-center gap-1.5">
              <div
                className={`flex-1 grid border ${
                  isStepBarFocused ? 'border-blue-600 shadow-[0_0_0_2px_rgba(37,99,235,0.25)]' : borderCls
                } divide-x ${isDark ? 'divide-[#2E2E38]' : 'divide-zinc-300'}`}
                style={{ gridTemplateColumns: `repeat(${dynamicGroups.length}, minmax(0, 1fr))` }}
              >
                {dynamicGroups.map((g, gIdx) => {
                  const active = activeDynamicGroup.id === g.id;
                  const picked = selectionsByGroupId?.[g.id];
                  const isStepBtnFocused =
                    isStepBarFocused &&
                    (focusedStepIndex !== undefined ? focusedStepIndex === gIdx : active);
                  return (
                    <button
                      key={g.id}
                      ref={(el) => {
                        if (stepBtnRefs) stepBtnRefs.current[gIdx] = el;
                      }}
                      type="button"
                      onClick={() => onCategoryStepChange?.(g.id)}
                      className={`px-2 py-1.5 text-left transition-colors cursor-pointer min-w-0 ${
                        active
                          ? isStepBtnFocused
                            ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#1E40AF]'
                            : 'bg-[#1D4ED8] text-white'
                          : picked
                            ? isDark
                              ? 'bg-emerald-950/50 text-emerald-300'
                              : 'bg-emerald-50 text-emerald-900'
                            : panelCls
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.06em]">
                        <span className="truncate">
                          {gIdx + 1}. {g.nombre}
                        </span>
                        {picked && <Check className="w-3 h-3 shrink-0" />}
                      </div>
                      {picked && (
                        <div className={`text-[10px] truncate mt-0.5 ${active ? 'text-blue-100' : 'opacity-80'}`}>
                          {picked.opcion_nombre}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleReset}
                title="Reiniciar paso a paso"
                className={`w-9 h-9 border ${borderCls} ${panelCls} flex items-center justify-center shrink-0 cursor-pointer`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-700 truncate">
                  {activeDynamicGroup.nombre} · Elige 1
                </span>
                {!showBackToGroups && activeInstanceLabel && (
                  <span className="px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-bold uppercase">
                    {activeInstanceLabel}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleReset}
                title="Reiniciar selección"
                className={`h-7 px-2 border ${borderCls} ${panelCls} flex items-center gap-1 font-mono text-[10px] font-bold cursor-pointer`}
              >
                <RotateCcw className="w-3 h-3" />
                <span>Limpiar</span>
              </button>
            </div>
          )}

          {!isSingleStep && (activeInstanceLabel || (activeGroupInstanceId && canFinalizeGroup && onFinalizeGroup)) && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                {activeInstanceLabel && (
                  <span className="px-2 py-0.5 bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-bold uppercase truncate">
                    Editando: {activeInstanceLabel}
                  </span>
                )}
                <span className="font-mono text-[11px] font-extrabold tabular-nums text-zinc-800">
                  {formatMoney(displayPrice)}
                </span>
              </div>
              {activeGroupInstanceId && canFinalizeGroup && onFinalizeGroup && (
                <button
                  type="button"
                  onClick={onFinalizeGroup}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-mono text-[10px] font-bold uppercase tracking-[0.05em] cursor-pointer shrink-0"
                >
                  Finalizar menú
                </button>
              )}
            </div>
          )}

          {!showSearchInput && effectiveQuery.trim() && (
            <div className="px-2.5 py-1 border border-blue-200 bg-blue-50 text-blue-800 font-mono text-[10px] font-bold flex items-center justify-between">
              <span>Filtrando: &ldquo;{effectiveQuery}&rdquo;</span>
              <span className="text-[9px] text-blue-600">Enter: elegir · Esc: volver</span>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-zinc-400 px-1 pb-1 flex items-center justify-between gap-2">
            <span>
              {activeDynamicGroup.nombre} ({dynamicOptions.length})
            </span>
            {!showSearchInput && (
              <span className="text-[9px] font-normal text-zinc-400">
                ↑↓←→ navegar · Escribe para buscar · Esc volver
              </span>
            )}
          </div>

          {dynamicOptions.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-400">
              No se encontraron opciones para &ldquo;{effectiveQuery}&rdquo;.
            </div>
          ) : (
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {dynamicOptions.map((op, idx) => {
                const isFocused = isGridFocused && focusedItemIndex === idx;
                const isPicked = selectionsByGroupId?.[activeDynamicGroup.id]?.opcion_id === op.id;
                const refProd = op.producto_ref_id ? catalogById.get(op.producto_ref_id) : undefined;
                const recargo = Math.max(0, Math.round(Number(op.precio_adicional ?? 0)));
                const isPrincipalStep =
                  modoPrecio === 'PRECIO_OPCION_PRINCIPAL' &&
                  Boolean(activeDynamicGroup.es_paso_precio_principal);
                const principalPrice = refProd
                  ? Number(refProd.precio_total || 0)
                  : Number(groupProduct.precio_total || 0);
                const secondaryLabel = op.codigo_rapido || refProd?.codigo || (recargo > 0 ? 'Recargo' : 'Incluido');

                return (
                  <button
                    key={op.id}
                    ref={(el) => {
                      if (itemBtnRefs) itemBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      onItemFocusChange?.(idx);
                      onSelectGroupOption?.(activeDynamicGroup, op);
                    }}
                    className={`p-2.5 border-r border-b ${borderCls} text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition ${
                      isFocused
                        ? isDark
                          ? 'bg-blue-950/60 shadow-[inset_0_0_0_2px_#3B82F6] text-white'
                          : 'bg-blue-50/80 shadow-[inset_0_0_0_2px_#2563EB] text-zinc-900'
                        : isPicked
                          ? isDark
                            ? 'bg-emerald-950/40 text-emerald-200 border-emerald-500'
                            : 'bg-emerald-50 text-emerald-950'
                          : `${surfaceCls} hover:opacity-90 active:scale-[0.99]`
                    }`}
                  >
                    <span className="font-semibold text-xs leading-snug line-clamp-2">{op.nombre}</span>
                    <div className="flex items-center justify-between mt-2 gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 truncate">
                        {secondaryLabel}
                      </span>
                      {isPrincipalStep ? (
                        <span
                          className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                            isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                          }`}
                        >
                          {formatMoney(principalPrice)}
                        </span>
                      ) : recargo > 0 ? (
                        <span className="text-[11px] font-mono font-bold tabular-nums px-1.5 py-0.5 border border-amber-400 bg-amber-100 text-amber-900">
                          +{formatMoney(recargo)}
                        </span>
                      ) : (
                        <span
                          className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                            isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                          }`}
                        >
                          $0
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Cabecera de 3 pasos dentro del mismo contenedor */}
      <div className={`p-2 border-b ${borderCls} ${surfaceCls} space-y-2 shrink-0`}>
        <div className="flex items-center gap-1.5">
          <div
            className={`flex-1 grid grid-cols-4 border ${
              isStepBarFocused ? 'border-blue-600 shadow-[0_0_0_2px_rgba(37,99,235,0.25)]' : borderCls
            } divide-x ${isDark ? 'divide-[#2E2E38]' : 'divide-zinc-300'}`}
          >
            {MENU_DEL_DIA_STEPS.map((s, sIdx) => {
              const active = step === s.id;
              const pickedName = completedSteps[s.id];
              const isStepBtnFocused = isStepBarFocused && (focusedStepIndex !== undefined ? focusedStepIndex === sIdx : active);
              return (
                <button
                  key={s.id}
                  ref={(el) => {
                    if (stepBtnRefs) stepBtnRefs.current[sIdx] = el;
                  }}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={`px-2 py-1.5 text-left transition-colors cursor-pointer min-w-0 ${
                    active
                      ? isStepBtnFocused
                        ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#1E40AF]'
                        : 'bg-[#1D4ED8] text-white'
                      : pickedName
                        ? isDark
                          ? 'bg-emerald-950/50 text-emerald-300'
                          : 'bg-emerald-50 text-emerald-900'
                        : panelCls
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.06em]">
                    <span className="truncate">
                      {s.stepNum}. {s.label}
                    </span>
                    {pickedName && <Check className="w-3 h-3 shrink-0" />}
                  </div>
                  {pickedName && (
                    <div className={`text-[10px] truncate mt-0.5 ${active ? 'text-blue-100' : 'opacity-80'}`}>
                      {pickedName}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleReset}
            title="Reiniciar paso a paso"
            className={`w-9 h-9 border ${borderCls} ${panelCls} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* En APK táctil mostramos buscador; en POS Escritorio basta con escribir directo en el teclado */}
        {showSearchInput && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={internalQuery}
              onChange={(e) => setInternalQuery(e.target.value)}
              placeholder={currentMeta.placeholder}
              className={`w-full h-8 pl-8 pr-7 border text-xs outline-none ${inputCls}`}
            />
            {internalQuery && (
              <button
                type="button"
                onClick={() => setInternalQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {!showSearchInput && effectiveQuery.trim() && (
          <div className="px-2.5 py-1 border border-blue-200 bg-blue-50 text-blue-800 font-mono text-[10px] font-bold flex items-center justify-between">
            <span>Filtrando: &ldquo;{effectiveQuery}&rdquo;</span>
            <span className="text-[9px] text-blue-600">Enter: agregar · Esc: Todas</span>
          </div>
        )}

        {completedBanner && (
          <div className="px-2.5 py-1.5 border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 font-mono text-[10px] font-bold">
            ✓ {completedBanner}
          </div>
        )}
      </div>

      {/* Cuadrícula de sugerencias + resultados libres */}
      <div className="flex-1 overflow-y-auto p-2">
        {suggestions.length > 0 && (
          <>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-zinc-400 px-1 pb-1 flex items-center justify-between gap-2">
              <span className={step === 'PRINCIPIO' && principioUnfolded ? 'text-amber-600' : ''}>
                {step === 'PRINCIPIO' && principioUnfolded
                  ? `Elige el principio para Porc principio (${suggestions.length})`
                  : `Sugerencias · ${currentMeta.label} (${suggestions.length})`}
              </span>
              {step === 'PRINCIPIO' && principioUnfolded ? (
                <button
                  type="button"
                  onClick={() => {
                    setPrincipioUnfolded(false);
                    onItemFocusChange?.(0);
                  }}
                  className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                >
                  ← Volver
                </button>
              ) : (
                !showSearchInput && (
                  <span className="text-[9px] font-normal text-zinc-400">
                    ↑↓←→ navegar · Escribe para buscar · Esc volver
                  </span>
                )
              )}
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {suggestions.map((p, idx) => {
                const isFocused = isGridFocused && focusedItemIndex === idx;
                const isSinOpcion =
                  p.id === SIN_SOPA_VIRTUAL_ID ||
                  p.id === SIN_PRINCIPIO_VIRTUAL_ID ||
                  p.id === EN_MESA_VIRTUAL_ID;
                const isPrincipioTag = p.id.startsWith(PRINCIPIO_TAG_PREFIX);
                const isSopaTag = p.id.startsWith(SOPA_TAG_PREFIX);
                const isParaLlevar = p.id === PARA_LLEVAR_VIRTUAL_ID;
                const recargo = Math.max(0, Math.round(Number(p.recargo_menu_dia || 0)));
                const isPrincipioPicked = isPrincipioTag && completedSteps.PRINCIPIO === p.nombre;
                const secondaryLabel = isSinOpcion
                  ? p.id === EN_MESA_VIRTUAL_ID
                    ? 'En salón'
                    : 'Sin costo'
                  : isParaLlevar
                    ? 'Desechable'
                    : isPrincipioTag || isSopaTag
                      ? 'Incluido'
                      : p.codigo || 'Incluido';
                return (
                  <button
                    key={p.id}
                    ref={(el) => {
                      if (itemBtnRefs) itemBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      onItemFocusChange?.(idx);
                      handlePick(p);
                    }}
                    className={`p-2.5 border-r border-b ${borderCls} text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition ${
                      isFocused
                        ? isPrincipioTag
                          ? 'bg-amber-100 shadow-[inset_0_0_0_2px_#2563EB] text-amber-950'
                          : isDark
                            ? 'bg-blue-950/60 shadow-[inset_0_0_0_2px_#3B82F6] text-white'
                            : 'bg-blue-50/80 shadow-[inset_0_0_0_2px_#2563EB] text-zinc-900'
                        : isPrincipioTag
                          ? isPrincipioPicked
                            ? 'bg-amber-200/80 text-amber-950 border-amber-400'
                            : isDark
                              ? 'bg-amber-950/35 text-amber-100 hover:bg-amber-950/55'
                              : 'bg-amber-50/90 text-amber-950 hover:bg-amber-100/80'
                          : isSinOpcion
                            ? isDark
                              ? 'bg-amber-950/30 text-amber-200 hover:bg-amber-950/50'
                              : 'bg-amber-50/70 text-amber-950 hover:bg-amber-100/70'
                            : `${surfaceCls} hover:opacity-90 active:scale-[0.99]`
                    }`}
                  >
                    <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                    <div className="flex items-center justify-between mt-2 gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 truncate">
                        {secondaryLabel}
                      </span>
                      {recargo > 0 ? (
                        <span className="text-[11px] font-mono font-bold tabular-nums px-1.5 py-0.5 border border-amber-400 bg-amber-100 text-amber-900">
                          +{formatMoney(recargo)}
                        </span>
                      ) : (
                        <span
                          className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                            isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                          }`}
                        >
                          {formatMoney(p.precio_total)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {extraMatches.length > 0 && (
          <div className={suggestions.length > 0 ? 'mt-3' : ''}>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-blue-500 px-1 pb-1">
              Otros insumos del catálogo ({extraMatches.length})
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {extraMatches.map((p, eIdx) => {
                const flatIdx = suggestions.length + eIdx;
                const isFocused = isGridFocused && focusedItemIndex === flatIdx;
                return (
                  <button
                    key={p.id}
                    ref={(el) => {
                      if (itemBtnRefs) itemBtnRefs.current[flatIdx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      onItemFocusChange?.(flatIdx);
                      handlePick(p);
                    }}
                    className={`p-2.5 border-r border-b ${borderCls} text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition ${
                      isFocused
                        ? isDark
                          ? 'bg-blue-950/60 shadow-[inset_0_0_0_2px_#3B82F6] text-white'
                          : 'bg-blue-50/80 shadow-[inset_0_0_0_2px_#2563EB] text-zinc-900'
                        : `${surfaceCls} hover:opacity-90`
                    }`}
                  >
                    <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                    <div className="flex items-center justify-between mt-2 gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 truncate">{p.categoria}</span>
                      <span
                        className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                          isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                        }`}
                      >
                        {formatMoney(p.precio_total)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {suggestions.length === 0 && extraMatches.length === 0 && (
          <div className="py-10 text-center text-xs text-zinc-400">
            No se encontraron productos para &ldquo;{effectiveQuery}&rdquo;.
          </div>
        )}
      </div>
    </div>
  );
}
