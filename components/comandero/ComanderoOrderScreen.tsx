'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ChefHat,
  Merge,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import PosMenuDelDiaInline from '@/components/pos/PosMenuDelDiaInline';
import {
  getPrincipioOptionsList,
  isPorcPrincipioProduct,
  SIN_PRINCIPIO_VIRTUAL_ID,
  SIN_PRINCIPIO_VIRTUAL_PRODUCT,
  SIN_SOPA_VIRTUAL_ID,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import { formatMoney } from '@/lib/formatters';
import type { PosMesa, PosOrden, PosOrdenItem, ProductoVenta } from '@/components/pos/types';

interface ComanderoOrderScreenProps {
  orden: PosOrden;
  mesa?: PosMesa | null;
  mesasDisponibles: PosMesa[];
  productos: ProductoVenta[];
  busy: boolean;
  themeMode: 'LIGHT' | 'DARK';
  onBackToTables: () => void;
  onAddProduct: (
    producto: ProductoVenta,
    componentes?: import('@/components/pos/types').ComponenteCompuestoElegido[],
    extraUnitPrice?: number,
    notas?: string
  ) => void;
  onChangeQty: (item: PosOrdenItem, delta: number) => void;
  onUpdateNote: (item: PosOrdenItem, note: string) => void;
  onRemoveItem: (item: PosOrdenItem) => void;
  onSendComanda: () => void;
  onPrintPrecuenta: () => void;
  onTransferMesa: (targetMesaNumero: number) => void;
  onUnirMesa: (targetMesaNumero: number) => void;
  onCancelUncommandedOrder?: () => void;
  onCancelCommandedOrder?: (payload: { motivo: string; authorizer_pin: string }) => Promise<void>;
  isForeignOrder?: boolean;
  waiterName?: string;
  onSwitchWaiter?: () => void;
}

const QUICK_NOTE_CHIPS = [
  'Término 3/4',
  'Bien asado',
  'Término medio',
  'Sin ensalada',
  'Sin cebolla',
  'Salsa aparte',
  'Para llevar',
];

export default function ComanderoOrderScreen({
  orden,
  mesa,
  mesasDisponibles,
  productos,
  busy,
  themeMode,
  onBackToTables,
  onAddProduct,
  onChangeQty,
  onUpdateNote,
  onRemoveItem,
  onSendComanda,
  onPrintPrecuenta,
  onTransferMesa,
  onUnirMesa,
  onCancelUncommandedOrder,
  onCancelCommandedOrder,
  isForeignOrder = false,
  waiterName,
  onSwitchWaiter,
}: ComanderoOrderScreenProps) {
  const t = getComanderoTheme(themeMode);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('TODAS');
  const [showOrderSheet, setShowOrderSheet] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState(false);
  const [showCancelCommandedModal, setShowCancelCommandedModal] = useState(false);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [cancelPin, setCancelPin] = useState('');
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [cancellingCommanded, setCancellingCommanded] = useState(false);
  const [confirmResendComanda, setConfirmResendComanda] = useState(false);
  const lastActionTapRef = React.useRef<number>(0);
  const [tableActionMode, setTableActionMode] = useState<'MOVER' | 'UNIR' | null>(null);
  const [noteTarget, setNoteTarget] = useState<PosOrdenItem | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [menuDiaStep, setMenuDiaStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [principioUnfolded, setPrincipioUnfolded] = useState(false);
  const [showMobilePrincipioPicker, setShowMobilePrincipioPicker] = useState(false);
  const [menuDiaCompleted, setMenuDiaCompleted] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [menuDiaBanner, setMenuDiaBanner] = useState<string | null>(null);
  const [principioRev, setPrincipioRev] = useState(0);

  useEffect(() => {
    const onUpdated = () => setPrincipioRev((r) => r + 1);
    window.addEventListener('eliana-principios-updated', onUpdated);
    return () => window.removeEventListener('eliana-principios-updated', onUpdated);
  }, []);

  const principioOptions = useMemo(
    () => [...getPrincipioOptionsList(), 'Sin Principio'],
    [showMobilePrincipioPicker, principioRev]
  );

  const handleMobileMenuDiaProduct = (p: ProductoVenta) => {
    if (p.id === SIN_SOPA_VIRTUAL_ID || p.id === SIN_PRINCIPIO_VIRTUAL_ID) {
      const label = p.id === SIN_PRINCIPIO_VIRTUAL_ID ? 'Sin Principio' : 'SIN SOPA';
      const ultimo = itemsActivos[itemsActivos.length - 1];
      if (ultimo) {
        const prevN = (ultimo.notas_comanda || '').trim();
        const nextN = prevN.toUpperCase().includes(label.toUpperCase())
          ? prevN
          : prevN
            ? `${prevN} · ${label}`
            : label;
        onUpdateNote(ultimo, nextN);
      }
      if (p.id === SIN_PRINCIPIO_VIRTUAL_ID) {
        setMenuDiaCompleted((prev) => ({ ...prev, PRINCIPIO: 'Sin Principio' }));
        setMenuDiaStep('SOPA');
      } else {
        setMenuDiaBanner('Menú del Día armado (SIN SOPA · $0).');
        setTimeout(() => setMenuDiaBanner(null), 2800);
        setMenuDiaStep('PROTEINA');
        setMenuDiaCompleted({});
      }
      return;
    }
    onAddProduct(p, [{ grupo: 'ORIGEN', opcion: 'MENU_DIA' }]);
    setMenuDiaCompleted((prev) => ({ ...prev, [menuDiaStep]: p.nombre }));
    if (menuDiaStep === 'PROTEINA') {
      setPrincipioUnfolded(false);
      setMenuDiaStep('PRINCIPIO');
    } else if (menuDiaStep === 'PRINCIPIO') {
      setPrincipioUnfolded(true);
    } else {
      setPrincipioUnfolded(false);
      setMenuDiaBanner(`Menú del Día armado (+ ${p.nombre}).`);
      setTimeout(() => setMenuDiaBanner(null), 2800);
      setMenuDiaStep('PROTEINA');
      setMenuDiaCompleted({});
    }
  };

  const handleMobilePrincipioTag = (tag: string) => {
    if (tag === 'Sin Principio') {
      setPrincipioUnfolded(false);
      handleMobileMenuDiaProduct(SIN_PRINCIPIO_VIRTUAL_PRODUCT);
      return;
    }
    const ultimo =
      [...itemsActivos]
        .reverse()
        .find((it) => it.estado_comanda === 'PENDIENTE' && it.nombre_producto.toLowerCase().includes('principio')) ||
      itemsActivos[itemsActivos.length - 1];
    if (ultimo) {
      const prevN = (ultimo.notas_comanda || '').trim();
      const nextN = prevN ? `${prevN} · Principio: ${tag}` : `Principio: ${tag}`;
      onUpdateNote(ultimo, nextN);
    }
    setPrincipioUnfolded(false);
    setMenuDiaCompleted((prev) => ({ ...prev, PRINCIPIO: tag }));
    setMenuDiaStep('SOPA');
  };

  const itemsActivos = useMemo(
    () => (orden.items || []).filter((it) => it.estado_comanda !== 'ANULADO'),
    [orden.items]
  );

  const itemsPendientes = useMemo(
    () => itemsActivos.filter((it) => it.estado_comanda === 'PENDIENTE'),
    [itemsActivos]
  );

  const itemsComandados = useMemo(
    () => itemsActivos.filter((it) => it.estado_comanda !== 'PENDIENTE'),
    [itemsActivos]
  );

  const categorias = useMemo(() => {
    const set = new Set<string>(['TODAS', 'MENÚ DEL DÍA']);
    for (const p of productos) {
      const catUp = String(p.categoria || '').toUpperCase().trim();
      if (!catUp || catUp === 'DESECHABLES' || catUp === 'INSUMOS') continue;
      set.add(catUp);
    }
    return Array.from(set);
  }, [productos]);

  const productosFiltrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productos.filter((p) => {
      if (catFilter !== 'TODAS' && (p.categoria || '').toUpperCase() !== catFilter) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        (p.codigo || '').toLowerCase().includes(q)
      );
    });
  }, [productos, catFilter, search]);

  const pendingItemByProductId = useMemo(() => {
    const map = new Map<string, PosOrdenItem>();
    for (const it of itemsPendientes) {
      if (it.producto_id) map.set(it.producto_id, it);
    }
    return map;
  }, [itemsPendientes]);

  const totalPendingUnits = useMemo(
    () => itemsPendientes.reduce((acc, it) => acc + Number(it.cantidad || 0), 0),
    [itemsPendientes]
  );

  const titleLabel = orden.mesa_numero
    ? mesa?.nombre || `Mesa ${orden.mesa_numero}`
    : orden.consecutivo;

  return (
    <div
      data-pos-theme={themeMode}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-hidden safe-area-pb select-none`}
    >
      <header className={`px-3 py-2 ${t.surface} border-b ${t.border} flex items-center justify-between gap-2 shrink-0`}>
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToTables}
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-sm uppercase truncate">{titleLabel}</span>
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 bg-blue-500/15 border border-blue-500/40 text-blue-500">
                {formatMoney(orden.gran_total)}
              </span>
            </div>
            <div className={`font-mono text-[10px] ${t.muted} truncate`}>
              {orden.mesero_nombre || 'Mesero'} · {itemsActivos.length} ítems
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onSwitchWaiter && (
            <button
              type="button"
              onClick={onSwitchWaiter}
              title="Cambiar de Mesero"
              className="h-9 px-2.5 border border-sky-400/50 bg-sky-500/10 text-sky-600 font-mono text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[72px] truncate hidden sm:inline">{waiterName || 'Mesero'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {isForeignOrder && (
        <div className="px-3 py-2 bg-amber-500/15 border-b border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-between gap-2 shrink-0">
          <span>Solo consulta · Mesa atendida por {orden.mesero_nombre || 'otro mesero'}. Puedes imprimir precuenta.</span>
          <button
            type="button"
            disabled={itemsActivos.length === 0 || busy}
            onClick={() => {
              const now = Date.now();
              if (now - lastActionTapRef.current < 700) return;
              lastActionTapRef.current = now;
              onPrintPrecuenta();
            }}
            className="h-7 px-2.5 bg-blue-600 text-white font-mono text-[10px] font-bold uppercase shrink-0 cursor-pointer disabled:opacity-40"
          >
            Precuenta
          </button>
        </div>
      )}

      {showMoreMenu && (
        <div className={`${t.surface} border-b ${t.border} px-3 py-2 flex items-center gap-2 overflow-x-auto eliana-touch-scroll shrink-0`}>
          {orden.mesa_numero && !isForeignOrder && (
            <>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setTableActionMode('MOVER');
                }}
                className={`h-9 px-3 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1.5 whitespace-nowrap cursor-pointer`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-blue-500" />
                <span>Cambiar Mesa</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setTableActionMode('UNIR');
                }}
                className={`h-9 px-3 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1.5 whitespace-nowrap cursor-pointer`}
              >
                <Merge className="w-3.5 h-3.5 text-emerald-500" />
                <span>Unir Mesa</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={itemsActivos.length === 0 || busy}
            onClick={() => {
              const now = Date.now();
              if (now - lastActionTapRef.current < 700) return;
              lastActionTapRef.current = now;
              setShowMoreMenu(false);
              onPrintPrecuenta();
            }}
            className={`h-9 px-3 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 cursor-pointer`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir Precuenta</span>
          </button>
          {!isForeignOrder && (onCancelUncommandedOrder || onCancelCommandedOrder) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowMoreMenu(false);
                if (itemsComandados.length === 0) {
                  setConfirmCancelOrder(true);
                } else {
                  setCancelMotivo('');
                  setCancelPin('');
                  setCancelErr(null);
                  setShowCancelCommandedModal(true);
                }
              }}
              className="h-9 px-3 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Cancelar Ticket</span>
            </button>
          )}
        </div>
      )}

      {confirmCancelOrder && itemsComandados.length === 0 && onCancelUncommandedOrder && (
        <div className="px-3 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-medium text-rose-900">
            ¿Cancelar este ticket sin comandar y liberar la mesa?
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmCancelOrder(false)}
              className="h-8 px-2.5 border border-zinc-300 bg-white text-xs text-zinc-700 cursor-pointer"
            >
              No
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmCancelOrder(false);
                onCancelUncommandedOrder();
              }}
              className="h-8 px-3 bg-rose-600 text-white text-xs font-medium cursor-pointer"
            >
              Sí, cancelar
            </button>
          </div>
        </div>
      )}

      <div className={`${t.surface} border-b ${t.border} px-3 py-2 space-y-2 shrink-0`}>
        <div className="relative">
          <Search className={`w-4 h-4 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none`} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar plato o bebida..."
            className={`w-full h-9 pl-8 pr-8 border ${t.input} text-sm outline-none`}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 ${t.muted} cursor-pointer`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className={`flex items-center overflow-x-auto eliana-touch-scroll border ${t.border} divide-x ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'}`}>
          {categorias.map((c) => {
            const active = catFilter === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`px-3 h-8 font-mono text-[10px] font-bold uppercase tracking-[0.06em] whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? t.primaryBtn : `${t.panel} ${t.muted}`
                }`}
              >
                {c}
              </button>
            );
          })}
        </div>
      </div>

      {catFilter === 'MENÚ DEL DÍA' ? (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <PosMenuDelDiaInline
            productos={productos}
            isDark={t.isDark}
            step={menuDiaStep}
            onStepChange={(nextStep) => {
              if (nextStep !== 'PRINCIPIO') setPrincipioUnfolded(false);
              setMenuDiaStep(nextStep);
            }}
            principioUnfolded={principioUnfolded}
            onPrincipioUnfoldedChange={setPrincipioUnfolded}
            completedSteps={menuDiaCompleted}
            completedBanner={menuDiaBanner}
            onReset={() => {
              setMenuDiaStep('PROTEINA');
              setPrincipioUnfolded(false);
              setMenuDiaCompleted({});
              setMenuDiaBanner(null);
            }}
            onSelectProduct={(p) => {
              if (isForeignOrder) return;
              handleMobileMenuDiaProduct(p);
            }}
            onSelectPrincipioTag={(tag) => {
              if (isForeignOrder) return;
              handleMobilePrincipioTag(tag);
            }}
          />
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto p-2.5">
        <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 border-t border-l ${t.border}`}>
          {productosFiltrados.map((p) => {
            const pendingItem = pendingItemByProductId.get(p.id);
            return (
              <div
                key={p.id}
                className={`border-r border-b ${t.border} p-2.5 flex flex-col justify-between min-h-[104px] transition-colors ${
                  pendingItem ? `${t.surface} ${t.accentCardRing}` : t.surface
                }`}
              >
                <button
                  type="button"
                  disabled={isForeignOrder}
                  onClick={() => {
                    if (isForeignOrder) return;
                    onAddProduct(p);
                    if (isPorcPrincipioProduct(p)) {
                      setShowMobilePrincipioPicker(true);
                    }
                  }}
                  className="text-left flex-1 flex flex-col justify-between cursor-pointer disabled:opacity-60"
                >
                  <span className={`font-bold text-xs ${t.text} leading-snug line-clamp-2`}>
                    {p.nombre}
                  </span>
                  <div className="flex items-center justify-between gap-1 mt-2">
                    <span className={`font-mono text-[10px] ${t.micro} truncate`}>
                      {p.controla_inventario ? `Disp: ${p.existencia}` : p.codigo}
                    </span>
                    <span className={`font-mono text-xs font-extrabold tabular-nums ${t.text}`}>
                      {formatMoney(p.precio_total)}
                    </span>
                  </div>
                </button>

                {pendingItem && (
                  <div className={`mt-2 pt-2 border-t ${t.border} flex items-center justify-between gap-1`}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onChangeQty(pendingItem, -1)}
                        className={`w-7 h-7 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-xs font-extrabold min-w-[20px] text-center">
                        {pendingItem.cantidad}
                      </span>
                      <button
                        type="button"
                        onClick={() => onChangeQty(pendingItem, 1)}
                        className={`w-7 h-7 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNoteTarget(pendingItem);
                        setNoteDraft(pendingItem.notas_comanda || '');
                      }}
                      className="h-7 px-2 border border-amber-500/40 bg-amber-500/15 text-amber-500 font-mono text-[10px] font-bold uppercase cursor-pointer"
                    >
                      +Nota
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}

      <footer className={`${t.surface} border-t ${t.border} px-3 py-2 flex items-center gap-2 shrink-0`}>
        <button
          type="button"
          onClick={() => setShowOrderSheet(true)}
          className={`h-11 px-3 border ${t.secondaryBtn} font-mono text-[11px] font-bold uppercase flex items-center gap-2 shrink-0 cursor-pointer`}
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Pedido ({itemsActivos.length})</span>
        </button>

        <button
          type="button"
          disabled={busy || itemsActivos.length === 0 || isForeignOrder}
          onClick={() => {
            if (isForeignOrder) return;
            const now = Date.now();
            if (now - lastActionTapRef.current < 800) return;
            lastActionTapRef.current = now;
            if (totalPendingUnits === 0 && itemsComandados.length > 0) {
              setConfirmResendComanda(true);
            } else {
              onSendComanda();
            }
          }}
          className="flex-1 h-11 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 text-white font-mono text-xs font-bold uppercase tracking-[0.06em] flex items-center justify-center gap-2 cursor-pointer"
        >
          <ChefHat className="w-4 h-4" />
          <span>
            {isForeignOrder
              ? 'Solo Consulta'
              : totalPendingUnits > 0
                ? `Enviar Comanda (${totalPendingUnits})`
                : 'Reenviar Comanda'}
          </span>
        </button>
      </footer>

      {showOrderSheet && (
        <div
          onClick={() => setShowOrderSheet(false)}
          className="fixed inset-0 z-40 bg-black/60 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xl ${t.surface} border-t ${t.border} max-h-[84dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between shrink-0`}>
              <div>
                <div className={`font-mono text-[10px] uppercase tracking-[0.12em] ${t.micro}`}>
                  RESUMEN DE CUENTA
                </div>
                <h3 className="font-extrabold text-sm">
                  {titleLabel} · {formatMoney(orden.gran_total)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderSheet(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`flex-1 overflow-y-auto divide-y ${t.isDark ? 'divide-[#2E2E38]' : 'divide-[#E4E4E7]'}`}>
              {itemsActivos.length === 0 ? (
                <div className={`p-8 text-center text-xs ${t.muted}`}>
                  Aún no hay productos agregados a esta cuenta.
                </div>
              ) : (
                <>
                  {itemsPendientes.length > 0 && (
                    <div className="bg-amber-500/15 px-4 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-amber-500">
                      Por enviar a cocina ({itemsPendientes.length})
                    </div>
                  )}
                  {itemsPendientes.map((it) => (
                    <div key={it.id} className={`p-3.5 space-y-2 ${t.surface}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className={`font-bold text-sm ${t.text}`}>{it.nombre_producto}</div>
                          {it.notas_comanda && (
                            <div className="mt-1 inline-block px-2 py-0.5 bg-amber-500/15 border border-amber-500/40 text-[11px] font-semibold text-amber-500">
                              Cocina: {it.notas_comanda}
                            </div>
                          )}
                        </div>
                        <span className="font-mono font-extrabold text-sm tabular-nums shrink-0">
                          {formatMoney(it.subtotal)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onChangeQty(it, -1)}
                            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="font-mono font-extrabold text-sm min-w-[24px] text-center">
                            {it.cantidad}
                          </span>
                          <button
                            type="button"
                            onClick={() => onChangeQty(it, 1)}
                            className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setNoteTarget(it);
                              setNoteDraft(it.notas_comanda || '');
                            }}
                            className="h-9 px-2.5 border border-amber-500/40 bg-amber-500/15 text-amber-500 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Nota</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(it)}
                            className={`w-9 h-9 border ${t.border} text-rose-500 flex items-center justify-center cursor-pointer`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}

                  {itemsComandados.length > 0 && (
                    <div className={`${t.panel} px-4 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] ${t.muted}`}>
                      Ya comandados en cocina ({itemsComandados.length})
                    </div>
                  )}
                  {itemsComandados.map((it) => (
                    <div key={it.id} className={`px-4 py-2.5 flex items-center justify-between gap-2 ${t.panel}`}>
                      <div className="min-w-0">
                        <div className={`text-xs font-bold ${t.text} truncate`}>
                          {it.cantidad}x {it.nombre_producto}
                        </div>
                        {it.notas_comanda && (
                          <div className={`text-[11px] ${t.muted} truncate`}>Nota: {it.notas_comanda}</div>
                        )}
                      </div>
                      <span className={`font-mono text-xs font-bold tabular-nums ${t.muted} shrink-0`}>
                        {formatMoney(it.subtotal)}
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>

            <div className={`p-3 border-t ${t.border} ${t.surface} flex gap-2`}>
              <button
                type="button"
                disabled={busy || itemsActivos.length === 0}
                onClick={() => {
                  const now = Date.now();
                  if (now - lastActionTapRef.current < 700) return;
                  lastActionTapRef.current = now;
                  setShowOrderSheet(false);
                  onPrintPrecuenta();
                }}
                className={`h-11 px-3 border ${t.secondaryBtn} font-mono text-xs font-bold uppercase flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer`}
              >
                <Printer className="w-4 h-4" />
                <span>Precuenta</span>
              </button>
              {!isForeignOrder && (
                <button
                  type="button"
                  disabled={busy || itemsActivos.length === 0}
                  onClick={() => {
                    const now = Date.now();
                    if (now - lastActionTapRef.current < 800) return;
                    lastActionTapRef.current = now;
                    setShowOrderSheet(false);
                    if (totalPendingUnits === 0 && itemsComandados.length > 0) {
                      setConfirmResendComanda(true);
                    } else {
                      onSendComanda();
                    }
                  }}
                  className="flex-1 h-11 bg-[#1D4ED8] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  <ChefHat className="w-4 h-4" />
                  <span>{totalPendingUnits > 0 ? 'Enviar Comanda a Cocina' : 'Reenviar Comanda'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {noteTarget && (
        <div
          onClick={() => setNoteTarget(null)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} p-4 space-y-3 safe-area-pb`}
          >
            <div className={`flex items-center justify-between border-b ${t.border} pb-2`}>
              <span className="font-bold text-sm truncate">Nota: {noteTarget.nombre_producto}</span>
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setNoteDraft((prev) =>
                      prev.trim() ? `${prev.trim()}, ${chip}` : chip
                    )
                  }
                  className={`px-2.5 py-1.5 border ${t.secondaryBtn} text-xs font-semibold cursor-pointer`}
                >
                  + {chip}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Ej: Término 3/4, sin cebolla, salsa aparte..."
              className={`w-full p-2.5 border ${t.input} text-sm outline-none`}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNoteDraft('')}
                className={`px-3 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Limpiar
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateNote(noteTarget, noteDraft);
                  setNoteTarget(null);
                }}
                className={`flex-1 h-10 ${t.primaryBtn} font-mono text-xs font-bold uppercase cursor-pointer`}
              >
                Guardar Nota
              </button>
            </div>
          </div>
        </div>
      )}

      {showMobilePrincipioPicker && (
        <div
          onClick={() => setShowMobilePrincipioPicker(false)}
          className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} max-h-[80dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between`}>
              <div>
                <div className="font-bold text-sm">Seleccionar Principio</div>
                <div className={`text-[11px] ${t.muted}`}>Se guardará como nota debajo de Porc principio</div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobilePrincipioPicker(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto grid grid-cols-2 gap-2">
              {principioOptions.map((tag) => {
                const isSin = tag === 'Sin Principio';
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      handleMobilePrincipioTag(tag);
                      setShowMobilePrincipioPicker(false);
                    }}
                    className={`p-3 border text-left font-bold text-xs cursor-pointer ${
                      isSin
                        ? `${t.secondaryBtn}`
                        : t.isDark
                          ? 'bg-amber-950/40 border-amber-700/40 text-amber-100'
                          : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {confirmResendComanda && (
        <div
          onClick={() => setConfirmResendComanda(false)}
          className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm ${t.surface} border ${t.border} p-4 space-y-3`}
          >
            <div className="font-bold text-sm">Comanda ya enviada anteriormente</div>
            <p className={`text-xs ${t.muted} leading-relaxed`}>
              Todos los productos de este ticket ya fueron enviados a cocina. ¿Deseas imprimir y reenviar la comanda nuevamente?
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResendComanda(false)}
                className={`flex-1 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmResendComanda(false);
                  onSendComanda();
                }}
                className="flex-1 h-10 bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
              >
                Sí, Reenviar
              </button>
            </div>
          </div>
        </div>
      )}

      {showCancelCommandedModal && onCancelCommandedOrder && (
        <div
          onClick={() => !cancellingCommanded && setShowCancelCommandedModal(false)}
          className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm ${t.surface} border ${t.border} p-4 space-y-3`}
          >
            <div className="flex items-center justify-between border-b pb-2 border-rose-500/30">
              <span className="font-bold text-sm text-rose-500">Cancelar Ticket Comandado</span>
              <button
                type="button"
                disabled={cancellingCommanded}
                onClick={() => setShowCancelCommandedModal(false)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs ${t.muted}`}>
              Este ticket ya tiene ítems enviados a cocina. Requiere justificación y el PIN de 4 dígitos de <b>Eliana</b>, <b>Arturo</b> o <b>Jackeline</b>.
            </p>
            <div className="space-y-2">
              <input
                type="text"
                value={cancelMotivo}
                onChange={(e) => setCancelMotivo(e.target.value)}
                placeholder="Motivo de cancelación..."
                className={`w-full h-9 px-3 border ${t.input} text-xs outline-none`}
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={cancelPin}
                onChange={(e) => setCancelPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="PIN Admin (4 dígitos)"
                className={`w-full h-10 px-3 border ${t.input} font-mono text-sm tracking-[0.25em] text-center outline-none`}
              />
            </div>
            {cancelErr && (
              <div className="p-2 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold text-center">
                {cancelErr}
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={cancellingCommanded}
                onClick={() => setShowCancelCommandedModal(false)}
                className={`flex-1 h-10 border ${t.secondaryBtn} text-xs font-bold cursor-pointer`}
              >
                Volver
              </button>
              <button
                type="button"
                disabled={cancellingCommanded || !cancelMotivo.trim() || cancelPin.length !== 4}
                onClick={async () => {
                  setCancellingCommanded(true);
                  setCancelErr(null);
                  try {
                    await onCancelCommandedOrder({
                      motivo: cancelMotivo.trim(),
                      authorizer_pin: cancelPin,
                    });
                    setShowCancelCommandedModal(false);
                  } catch (err: unknown) {
                    setCancelErr(err instanceof Error ? err.message : 'PIN inválido o error cancelando.');
                  } finally {
                    setCancellingCommanded(false);
                  }
                }}
                className="flex-1 h-10 bg-rose-600 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                {cancellingCommanded ? 'Validando...' : 'Autorizar y Cancelar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tableActionMode && (
        <div
          onClick={() => setTableActionMode(null)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${t.surface} border ${t.border} max-h-[80dvh] flex flex-col safe-area-pb`}
          >
            <div className={`px-4 py-3 border-b ${t.border} flex items-center justify-between`}>
              <span className="font-bold text-sm">
                {tableActionMode === 'MOVER' ? 'Mover pedido a otra mesa libre' : 'Unir con mesa libre'}
              </span>
              <button
                type="button"
                onClick={() => setTableActionMode(null)}
                className={`w-8 h-8 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto grid grid-cols-2 gap-2">
              {mesasDisponibles
                .filter((m) => m.estado === 'LIBRE' && m.numero !== orden.mesa_numero)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      const mode = tableActionMode;
                      setTableActionMode(null);
                      if (mode === 'MOVER') onTransferMesa(m.numero);
                      else onUnirMesa(m.numero);
                    }}
                    className={`p-3 border ${t.secondaryBtn} text-left cursor-pointer`}
                  >
                    <div className="font-bold text-sm">{m.nombre}</div>
                    <div className={`font-mono text-[10px] ${t.muted}`}>{m.zona}</div>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
