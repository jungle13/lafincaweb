'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Columns2,
  Delete,
  Layers,
  Loader2,
  Moon,
  Pencil,
  Plus,
  Search,
  Sun,
  Trash2,
  X,
  FileDown,
} from 'lucide-react';
import {
  applyOptimisticBatchInsert,
  applyOptimisticDeleteRegistro,
  applyOptimisticUpdateRegistro,
  reconcileOptimisticBatch,
} from '@/lib/costeoOptimisticEngine';
import { generateContadosHoyMultiColPdf } from '@/lib/exportCosteoContadosHoyPdf';
import {
  PosCatalogItem,
  PosEquivalenceOption,
  PosMacroCategory,
  applyPortionWeightKgToItem,
  evaluatePosExpression,
  getInsumoVisualMeta,
  getPortionWeightKgForPos,
  getPosEquivalenceOptions,
  parsePortionGramsInput,
  resolveOfficialBaseUnit,
} from '@/lib/posInsumosHelper';
import {
  buildCountedTodayBoard,
  buildDraftPartialFromInput,
  computeGridNavigation,
  computeParallelListNavigation,
  formatSpanishWeekday,
  isPrintableSearchKey,
  removeLastDraftPartial,
  summarizeDraftPartials,
  type CosteoFocusZone,
  type DraftPartialCount,
  type ParallelListAction,
} from '@/lib/costeoPosKeyboardEngine';
import { usePersistedState, hasPersistedValue } from '@/lib/usePersistedState';
import { getCachedData, setCachedData } from '@/lib/dataCache';
import { loadElianaPosConfig } from '@/lib/posConfig';
import CosteoVoiceAssistantBar from '@/components/costeo-diario/CosteoVoiceAssistantBar';
import {
  type CosteoVoiceTabKey,
  type ResolvedVoiceCorrection,
  type ResolvedVoiceItem,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';

type OperationalViewKey =
  | 'TRASLADOS'
  | 'COCINA_APERTURA'
  | 'COCINA_CIERRE'
  | 'BODEGA'
  | 'DEVOLUCIONES'
  | 'CONSUMOS'
  | 'MERMAS';

interface VistaOption {
  key: OperationalViewKey;
  label: string;
  shortLabel: string;
  dbTipo: string;
  uiTipo: string;
  matchUiTipos: string[];
}

const VISTAS_OPERATIVAS: VistaOption[] = [
  { key: 'TRASLADOS', label: 'Traslados a Cocina', shortLabel: 'Traslados', dbTipo: 'TRASLADO', uiTipo: 'BODEGA_A_COCINA', matchUiTipos: ['BODEGA_A_COCINA'] },
  { key: 'COCINA_APERTURA', label: 'Cocina Apertura', shortLabel: 'Cocina Ap.', dbTipo: 'APERTURA', uiTipo: 'INVENTARIO_INICIAL_COCINA', matchUiTipos: ['INVENTARIO_INICIAL_COCINA'] },
  { key: 'COCINA_CIERRE', label: 'Cocina Cierre', shortLabel: 'Cocina Cie.', dbTipo: 'CIERRE', uiTipo: 'COCINA_CIERRE', matchUiTipos: ['COCINA_CIERRE'] },
  { key: 'BODEGA', label: 'Bodega General', shortLabel: 'Bodega', dbTipo: 'BODEGA_CIERRE', uiTipo: 'BODEGA_CIERRE', matchUiTipos: ['BODEGA_CIERRE', 'BODEGA_APERTURA'] },
  { key: 'DEVOLUCIONES', label: 'Devoluciones', shortLabel: 'Devoluc.', dbTipo: 'DEVOLUCION', uiTipo: 'DEVOLUCION_COCINA', matchUiTipos: ['DEVOLUCION_COCINA'] },
  { key: 'CONSUMOS', label: 'Consumos (Insumos y Platos)', shortLabel: 'Consumos', dbTipo: 'CONSUMO', uiTipo: 'CONSUMO', matchUiTipos: ['CONSUMO'] },
  { key: 'MERMAS', label: 'Mermas (Dañado / Vencido)', shortLabel: 'Mermas', dbTipo: 'MERMA', uiTipo: 'MERMA', matchUiTipos: ['MERMA'] },
];

const CATEGORIAS_BASE: Array<{ key: PosMacroCategory; label: string; emoji: string }> = [
  { key: 'CARNES', label: 'Carnes', emoji: '🥩' },
  { key: 'VERDURAS', label: 'Verduras', emoji: '🥬' },
  { key: 'GRANOS', label: 'Granos', emoji: '🌾' },
  { key: 'BEBIDAS', label: 'Bebidas', emoji: '🍺' },
  { key: 'DESECHABLES', label: 'Desechables', emoji: '🥡' },
];

interface SheetRegistro {
  id: string;
  hora?: string;
  tipo: string;
  cantidad: number;
  unidad?: string;
  costoUnitario?: number;
  total: number;
  observaciones?: string;
}

interface SheetSummary {
  id: string;
  dateStr: string;
  title: string;
  posSales: number;
  preciosVigentes?: Record<string, {
    unitPrice: number;
    sourceInvoice?: {
      numeroFactura: string;
      fecha: string;
      proveedor: string;
      costoUnitario: number;
      unidad: string;
    } | null;
  }>;
  categories: Array<{
    id: string;
    name: string;
    items: Array<{
      id: string;
      name: string;
      qty: number;
      unit: string;
      unitPrice: number;
      total: number;
      registros?: SheetRegistro[];
    }>;
  }>;
}

interface SavedRegistroView {
  id: string;
  itemName: string;
  categoria: string;
  cantidad: number;
  unidad: string;
  unitPrice: number;
  total: number;
  hora: string;
  observaciones?: string;
}

const COSTEO_THEME_KEY = 'eliana_costeo_pos_theme_v1';

export default function CosteoDiarioPosPage() {
  const cachedCat = getCachedData<PosCatalogItem[]>('catalogo_insumos_list');
  const cachedSheets = getCachedData<SheetSummary[]>('costeo_diario_sheets_v1');
  const cachedPlatos = getCachedData<PosCatalogItem[]>('productos_venta_list_v1');
  const [catalog, setCatalog] = useState<PosCatalogItem[]>(() => cachedCat || []);
  const [platosVenta, setPlatosVenta] = useState<PosCatalogItem[]>(() => cachedPlatos || []);
  const [sheets, setSheets] = useState<SheetSummary[]>(() => cachedSheets || []);
  const [loading, setLoading] = useState(() => !(cachedCat && cachedSheets));

  const [themeMode, setThemeMode] = useState<'LIGHT' | 'DARK'>('LIGHT');
  const [showParallelPanel, setShowParallelPanel] = useState(true);

  const [selectedDate, setSelectedDate] = usePersistedState<string>('pos_selected_date', new Date().toISOString().slice(0, 10));
  const [activeView, setActiveView] = usePersistedState<OperationalViewKey>('pos_active_view', 'TRASLADOS');
  const [activeCategory, setActiveCategory] = useState<PosMacroCategory | null>('CARNES');
  const [searchText, setSearchText] = useState<string>('');
  const [onlyCounted, setOnlyCounted] = useState<boolean>(false);
  const [consumoResponsable, setConsumoResponsable] = useState<string>('');
  const [mermaMotivo, setMermaMotivo] = useState<string>('Dañado');

  const [selectedItem, setSelectedItem] = useState<PosCatalogItem | null>(null);
  const [selectedEq, setSelectedEq] = useState<PosEquivalenceOption | null>(null);
  const [expr, setExpr] = useState<string>('');
  const [customUnitPrice, setCustomUnitPrice] = useState<string>('');
  const [editingPrice, setEditingPrice] = useState(false);
  const [editingPortionGrams, setEditingPortionGrams] = useState(false);
  const [customPortionGrams, setCustomPortionGrams] = useState<string>('');
  const [savingPortionGrams, setSavingPortionGrams] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Lotes parciales multi-medida por insumo (ej. 10 Porc + 2.5 Kg entero)
  const [draftsByInsumoId, setDraftsByInsumoId] = useState<Record<string, DraftPartialCount[]>>({});
  const [editingSavedId, setEditingSavedId] = useState<string | null>(null);
  const [editingSavedQty, setEditingSavedQty] = useState<string>('');
  const [pdfColumnsCount, setPdfColumnsCount] = useState<3 | 4>(4);

  // Máquina de foco espacial por teclado
  const [focusZone, setFocusZone] = useState<CosteoFocusZone>('GRID');
  const [topBarIdx, setTopBarIdx] = useState<number>(2);
  const [catIdx, setCatIdx] = useState<number>(0);
  const [gridIdx, setGridIdx] = useState<number>(0);
  const [gridCols, setGridCols] = useState<number>(4);
  const [parallelIdx, setParallelIdx] = useState<number>(0);
  const [parallelAction, setParallelAction] = useState<ParallelListAction>('EDIT');

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const backLinkRef = useRef<HTMLAnchorElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const addPartialBtnRef = useRef<HTMLButtonElement | null>(null);
  const commitBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(COSTEO_THEME_KEY);
      if (saved === 'DARK' || saved === 'LIGHT') {
        setThemeMode(saved);
      } else {
        const hubCfg = loadElianaPosConfig();
        if (hubCfg.themeDesktop === 'DARK') setThemeMode('DARK');
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = () => {
    setThemeMode((prev) => {
      const next = prev === 'DARK' ? 'LIGHT' : 'DARK';
      try {
        localStorage.setItem(COSTEO_THEME_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if ((activeView as string) === 'BODEGA_APERTURA' || (activeView as string) === 'BODEGA_CIERRE') {
      setActiveView('BODEGA');
    }
  }, [activeView, setActiveView]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const f = sp.get('fecha');
    const rawV = sp.get('vista')?.toUpperCase();
    const normalizedV = (rawV === 'BODEGA_APERTURA' || rawV === 'BODEGA_CIERRE' ? 'BODEGA' : rawV) as OperationalViewKey | undefined;
    if (f && /^\d{4}-\d{2}-\d{2}$/.test(f)) {
      setSelectedDate(f);
    }
    if (normalizedV && VISTAS_OPERATIVAS.some((opt) => opt.key === normalizedV)) {
      setActiveView(normalizedV);
      const idx = VISTAS_OPERATIVAS.findIndex((opt) => opt.key === normalizedV);
      if (idx >= 0) setTopBarIdx(idx + 2);
    }
  }, [setActiveView, setSelectedDate]);

  useEffect(() => {
    const el = gridContainerRef.current;
    if (!el) return;
    const updateCols = () => {
      const w = el.clientWidth;
      if (w >= 960) setGridCols(4);
      else if (w >= 640) setGridCols(3);
      else setGridCols(2);
    };
    updateCols();
    const ro = new ResizeObserver(updateCols);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showParallelPanel]);

  const loadData = useCallback(async () => {
    const dayCacheKey = `costeo_diario_day_${selectedDate}_v1`;
    const cachedDay = getCachedData<SheetSummary[]>(dayCacheKey);
    if (cachedDay && cachedDay.length > 0) {
      setSheets(cachedDay);
      setLoading(false);
    } else if (!getCachedData('catalogo_insumos_list')) {
      setLoading(true);
    }
    try {
      const hasCat = Boolean(getCachedData('catalogo_insumos_list'));
      const hasPlatos = Boolean(getCachedData('productos_venta_list_v1'));
      const [catRes, sheetsRes, platosRes] = await Promise.all([
        hasCat ? Promise.resolve(null) : fetch('/api/catalogo', { cache: 'no-store' }),
        fetch(`/api/costeo-diario?fecha=${encodeURIComponent(selectedDate)}`, { cache: 'no-store' }),
        hasPlatos ? Promise.resolve(null) : fetch('/api/productos-venta', { cache: 'no-store' }),
      ]);
      const [catJson, sheetsJson, platosJson] = await Promise.all([
        catRes ? catRes.json() : Promise.resolve(null),
        sheetsRes.json(),
        platosRes ? platosRes.json() : Promise.resolve(null),
      ]);

      if (Array.isArray(catJson?.data)) {
        setCatalog(catJson.data);
        setCachedData('catalogo_insumos_list', catJson.data);
      }
      if (Array.isArray(platosJson?.data)) {
        const mappedPlatos: PosCatalogItem[] = platosJson.data.map((p: any) => ({
          id: `plato-${p.id}`,
          codigo: p.codigo,
          nombre: p.nombre,
          categoria: 'Consumido de Productos para la Venta',
          unidad_medida: p.unidad || 'Und',
          costo_unitario_kg: Number(p.precio_total || p.precio_neto || p.precio_venta || p.costo_estimado || 0),
          esPlatoVenta: true,
        }));
        setPlatosVenta(mappedPlatos);
        setCachedData('productos_venta_list_v1', mappedPlatos);
      }
      if (Array.isArray(sheetsJson?.sheets)) {
        setSheets(sheetsJson.sheets);
        setCachedData(dayCacheKey, sheetsJson.sheets);
      }
    } catch (err) {
      console.error('Error cargando datos de ingreso rápido:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeSheet = useMemo(
    () => sheets.find((s) => s.dateStr === selectedDate) || null,
    [sheets, selectedDate]
  );

  const activeVistaMeta = useMemo(
    () => VISTAS_OPERATIVAS.find((v) => v.key === activeView) || VISTAS_OPERATIVAS[0],
    [activeView]
  );

  const currentQtyByInsumoName = useMemo(() => {
    const map: Record<string, { qty: number; unit: string }> = {};
    if (!activeSheet) return map;
    for (const cat of activeSheet.categories || []) {
      for (const it of cat.items || []) {
        const regs = (it.registros || []).filter((r) => activeVistaMeta.matchUiTipos.includes(r.tipo));
        if (regs.length > 0) {
          const sum = regs.reduce((acc, r) => acc + Number(r.cantidad || 0), 0);
          map[it.name.toLowerCase().trim()] = { qty: Number(sum.toFixed(2)), unit: it.unit };
        }
      }
    }
    return map;
  }, [activeSheet, activeVistaMeta.matchUiTipos]);

  const savedRegistrosActiveView = useMemo<SavedRegistroView[]>(() => {
    if (!activeSheet) return [];
    const list: SavedRegistroView[] = [];
    for (const cat of activeSheet.categories || []) {
      for (const it of cat.items || []) {
        for (const reg of it.registros || []) {
          if (activeVistaMeta.matchUiTipos.includes(reg.tipo)) {
            list.push({
              id: reg.id,
              itemName: it.name,
              categoria: cat.name,
              cantidad: Number(reg.cantidad || 0),
              unidad: reg.unidad || it.unit,
              unitPrice: Number(reg.costoUnitario || it.unitPrice || 0),
              total: Number(reg.total || 0),
              hora: reg.hora || '',
              observaciones: reg.observaciones,
            });
          }
        }
      }
    }
    const selName = selectedItem?.nombre?.toLowerCase().trim();
    if (!selName) return list;
    return [...list].sort((a, b) => {
      const aMatch = a.itemName.toLowerCase().trim() === selName ? 0 : 1;
      const bMatch = b.itemName.toLowerCase().trim() === selName ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [activeSheet, activeVistaMeta.matchUiTipos, selectedItem?.nombre]);

  const combinedCatalogPool = useMemo(() => [...catalog, ...platosVenta], [catalog, platosVenta]);

  const voiceRecentEntries = useMemo<VoiceRecentEntry[]>(
    () =>
      savedRegistrosActiveView.slice(0, 10).map((r) => ({
        id: r.id,
        nombre: r.itemName,
        cantidad: r.cantidad,
        unidad: r.unidad,
        total: r.total,
        hora: r.hora,
        tab: activeView as CosteoVoiceTabKey,
        observaciones: r.observaciones,
      })),
    [activeView, savedRegistrosActiveView]
  );

  const voiceTabTotal = useMemo(
    () => savedRegistrosActiveView.reduce((acc, r) => acc + Number(r.total || 0), 0),
    [savedRegistrosActiveView]
  );

  const f5Board = useMemo(
    () => buildCountedTodayBoard(activeSheet, combinedCatalogPool),
    [activeSheet, combinedCatalogPool]
  );

  const getEffectivePriceInfo = useCallback(
    (item: PosCatalogItem) => {
      const hist = activeSheet?.preciosVigentes?.[item.id];
      if (hist && hist.unitPrice > 0) {
        return {
          price: hist.unitPrice,
          invoice: hist.sourceInvoice || null,
        };
      }
      return {
        price: Number(item.costo_unitario_kg || 0),
        invoice: null,
      };
    },
    [activeSheet]
  );

  const handleSelectInsumo = useCallback(
    (item: PosCatalogItem, enterCalculator = false) => {
      setSelectedItem(item);
      const eqOptions = getPosEquivalenceOptions(item);
      setSelectedEq(eqOptions[0] || null);
      setExpr('');
      setEditingPrice(false);
      setEditingPortionGrams(false);
      const { price } = getEffectivePriceInfo(item);
      setCustomUnitPrice(String(price));
      if (enterCalculator) {
        setFocusZone('CALC_UNITS');
      }
    },
    [getEffectivePriceInfo]
  );

  useEffect(() => {
    if (!selectedItem || editingPrice) return;
    const { price } = getEffectivePriceInfo(selectedItem);
    setCustomUnitPrice(String(price));
  }, [selectedDate, selectedItem, editingPrice, getEffectivePriceInfo]);

  useEffect(() => {
    if (activeView !== 'CONSUMOS' && activeCategory === 'PLATOS_VENTA') {
      setActiveCategory('CARNES');
      setCatIdx(0);
    }
  }, [activeView, activeCategory]);

  const categoriasVisibles = useMemo(() => {
    if (activeView === 'CONSUMOS') {
      return [
        ...CATEGORIAS_BASE,
        { key: 'PLATOS_VENTA' as PosMacroCategory, label: 'Platos para la Venta', emoji: '🍽️' },
      ];
    }
    return CATEGORIAS_BASE;
  }, [activeView]);

  const effectiveCatalogPool = useMemo(() => {
    if (activeView === 'CONSUMOS') {
      return [...platosVenta, ...catalog];
    }
    return catalog;
  }, [activeView, platosVenta, catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return effectiveCatalogPool.filter((item) => {
      const meta = getInsumoVisualMeta(item);
      if (!q && !onlyCounted && activeCategory && meta.macroCategory !== activeCategory) {
        return false;
      }
      if (onlyCounted) {
        const counted = currentQtyByInsumoName[item.nombre.toLowerCase().trim()];
        if (!counted || counted.qty <= 0) return false;
      }
      if (q) {
        const n = (item.nombre || '').toLowerCase();
        const c = (item.categoria || '').toLowerCase();
        if (!n.includes(q) && !c.includes(q)) return false;
      }
      return true;
    });
  }, [effectiveCatalogPool, activeCategory, onlyCounted, searchText, currentQtyByInsumoName]);

  useEffect(() => {
    if (filteredCatalog.length === 0) {
      setGridIdx(0);
    } else if (gridIdx >= filteredCatalog.length) {
      setGridIdx(filteredCatalog.length - 1);
    }
  }, [filteredCatalog.length, gridIdx]);

  useEffect(() => {
    if (focusZone === 'GRID' && cardRefs.current[gridIdx]) {
      cardRefs.current[gridIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }, [focusZone, gridIdx]);

  const evalResult = useMemo(() => evaluatePosExpression(expr), [expr]);

  const calculatedPreview = useMemo(() => {
    if (!selectedItem || !selectedEq) {
      return { baseQty: 0, baseUnit: 'Kg', unitPrice: 0, total: 0 };
    }
    const baseUnit = selectedEq.baseUnit || resolveOfficialBaseUnit(selectedItem);
    const baseQty = evalResult.valid
      ? Number((evalResult.sum * selectedEq.factorToBase).toFixed(2))
      : 0;
    const unitPrice = Number(customUnitPrice) || 0;
    const total = Math.round(baseQty * unitPrice);
    return { baseQty, baseUnit, unitPrice, total };
  }, [selectedItem, selectedEq, evalResult, customUnitPrice]);

  const activeDraftPartials = useMemo(() => {
    if (!selectedItem) return [];
    return draftsByInsumoId[selectedItem.id] || [];
  }, [draftsByInsumoId, selectedItem]);

  const activeDraftSummary = useMemo(
    () => summarizeDraftPartials(activeDraftPartials),
    [activeDraftPartials]
  );

  const parallelNavEntries = useMemo(
    () => [
      ...activeDraftPartials.map((draft) => ({ kind: 'DRAFT' as const, draft })),
      ...savedRegistrosActiveView.map((reg) => ({ kind: 'SAVED' as const, reg })),
    ],
    [activeDraftPartials, savedRegistrosActiveView]
  );

  const showToastMsg = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 2800);
  }, []);

  const handleVoiceAddItems = useCallback(
    async (items: ResolvedVoiceItem[]): Promise<string[]> => {
      if (items.length === 0) return [];
      const tempIds = items.map(
        (_, i) => `opt-voz-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
      );
      const idempKeys = items.map(
        (_, i) => `costeo-voz-${selectedDate}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`
      );
      const entries = items.map((it, idx) => ({
        draftId: tempIds[idx],
        insumoId: it.insumoId,
        insumoNombre: it.nombre,
        esPlatoVenta: it.esPlatoVenta,
        categoria: it.categoria,
        eqId: it.eqId,
        eqShortLabel: it.eqShortLabel,
        qtyInput: it.qtyInput,
        baseQty: it.baseQty,
        baseUnit: it.baseUnit,
        unitPrice: it.unitPrice,
        total: it.total,
        observaciones: it.observaciones,
        horaExacta: it.horaExacta,
      }));

      setSheets((prev) =>
        applyOptimisticBatchInsert(prev, {
          dateStr: selectedDate,
          uiTipo: activeVistaMeta.uiTipo,
          entries,
          tempIds,
        })
      );

      showToastMsg(
        'ok',
        items.length === 1
          ? `Voz: ${items[0].nombre} +${items[0].baseQty} ${items[0].baseUnit}`
          : `Voz: ${items.length} ítems agregados`
      );

      try {
        const res = await fetch('/api/costeo-diario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'BATCH_INSERT_POS',
            fecha: selectedDate,
            titulo: activeSheet?.title || `${selectedDate} - Hoja Costeo Cocina`,
            pos_sales: activeSheet?.posSales || 0,
            targetView: activeView,
            movimientos: items.map((it, idx) => ({
              tipo: activeVistaMeta.uiTipo,
              insumo_id: it.esPlatoVenta ? null : it.insumoId,
              nombre_insumo: it.nombre,
              categoria: it.categoria,
              cantidad: it.baseQty,
              unidad: it.baseUnit,
              costo_unitario: it.unitPrice,
              total: it.total,
              observaciones: it.observaciones,
              idempotency_key: idempKeys[idx],
            })),
          }),
        });
        const data = await res.json();
        if (res.ok && data.success && Array.isArray(data.movimientos) && data.movimientos.length > 0) {
          setSheets((prev) => reconcileOptimisticBatch(prev, selectedDate, tempIds, data.movimientos));
          return data.movimientos.map((m: { id: string }) => m.id);
        }
      } catch {
        showToastMsg('err', 'Error al sincronizar ingreso por voz.');
      }
      return tempIds;
    },
    [activeSheet?.posSales, activeSheet?.title, activeView, activeVistaMeta.uiTipo, selectedDate, showToastMsg]
  );

  const handleVoiceUndo = useCallback(
    async (registroIds: string[]) => {
      if (registroIds.length === 0) return;
      const snapshot = sheets;
      setSheets((prev) =>
        registroIds.reduce((acc, id) => applyOptimisticDeleteRegistro(acc, selectedDate, id), prev)
      );
      showToastMsg('ok', registroIds.length === 1 ? 'Último registro deshecho' : `${registroIds.length} registros deshechos`);
      try {
        const res = await fetch('/api/costeo-diario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'DELETE_ITEM',
            fecha: selectedDate,
            registroIds,
          }),
        });
        if (!res.ok) throw new Error('Error al deshacer');
      } catch {
        setSheets(snapshot);
        showToastMsg('err', 'No se pudo deshacer en servidor; revertido.');
      }
    },
    [selectedDate, sheets, showToastMsg]
  );

  const handleVoiceCorrectItem = useCallback(
    async (correction: ResolvedVoiceCorrection) => {
      const snapshot = sheets;
      setSheets((prev) =>
        applyOptimisticUpdateRegistro(
          prev,
          selectedDate,
          correction.targetRegistroId,
          correction.newBaseQty,
          correction.newTotal
        )
      );
      showToastMsg('ok', `Corregido: ${correction.nombre} → ${correction.newBaseQty} ${correction.newBaseUnit}`);
      try {
        const res = await fetch('/api/costeo-diario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'UPDATE_REGISTRO',
            fecha: selectedDate,
            registroId: correction.targetRegistroId,
            cantidad: correction.newBaseQty,
            total: correction.newTotal,
          }),
        });
        if (!res.ok) {
          throw new Error('Error actualizando');
        }
      } catch {
        setSheets(snapshot);
        showToastMsg('err', 'No se pudo corregir el registro en servidor.');
      }
    },
    [selectedDate, sheets, showToastMsg]
  );

  const appendKey = useCallback((key: string) => {
    setExpr((prev) => {
      if (key === 'C') return '';
      if (key === 'BACK') return prev.slice(0, -1);
      if (key === '+0.5') {
        if (!prev) return '0.5';
        return prev.endsWith('+') ? `${prev}0.5` : `${prev}+0.5`;
      }
      if (key === '+') {
        if (!prev || prev.endsWith('+')) return prev;
        return `${prev}+`;
      }
      if (key === '.') {
        const lastTerm = prev.split('+').pop() || '';
        if (lastTerm.includes('.')) return prev;
        return lastTerm === '' ? `${prev}0.` : `${prev}.`;
      }
      if (key === '00') {
        const lastTerm = prev.split('+').pop() || '';
        if (lastTerm === '' || lastTerm === '0') return prev || '0';
        return `${prev}00`;
      }
      return `${prev}${key}`;
    });
  }, []);

  const handleAppendPartialToDraft = useCallback(() => {
    if (!selectedItem || !selectedEq) return;
    if (!evalResult.valid || calculatedPreview.baseQty <= 0) {
      showToastMsg('err', 'Ingresa una cantidad mayor a 0 para anexar al listado.');
      return;
    }
    const partial = buildDraftPartialFromInput({
      item: selectedItem,
      eq: selectedEq,
      qtyInput: evalResult.sum,
      unitPrice: Number(customUnitPrice) || 0,
      isConsumosView: activeView === 'CONSUMOS',
      consumoResponsable,
      isMermasView: activeView === 'MERMAS',
      mermaMotivo,
    });
    setDraftsByInsumoId((prev) => ({
      ...prev,
      [selectedItem.id]: [...(prev[selectedItem.id] || []), partial],
    }));
    setExpr('');
    setShowParallelPanel(true);
    setFocusZone('CALC_UNITS');
    showToastMsg('ok', `+ Anexado al lote: ${partial.qtyInput} ${partial.eqShortLabel} (${partial.baseQty} ${partial.baseUnit})`);
  }, [
    activeView,
    calculatedPreview.baseQty,
    consumoResponsable,
    customUnitPrice,
    evalResult.sum,
    evalResult.valid,
    mermaMotivo,
    selectedEq,
    selectedItem,
    showToastMsg,
  ]);

  const handleEditDraftPartial = useCallback(
    (partial: DraftPartialCount) => {
      if (!selectedItem) return;
      const eqOptions = getPosEquivalenceOptions(selectedItem);
      const matchEq = eqOptions.find((e) => e.id === partial.eqId) || eqOptions[0] || null;
      setSelectedEq(matchEq);
      setExpr(String(partial.qtyInput));
      setCustomUnitPrice(String(partial.unitPrice));
      setDraftsByInsumoId((prev) => ({
        ...prev,
        [selectedItem.id]: (prev[selectedItem.id] || []).filter((d) => d.draftId !== partial.draftId),
      }));
      setFocusZone('CALC_UNITS');
    },
    [selectedItem]
  );

  const handleRemoveDraftPartial = useCallback(
    (partial: DraftPartialCount) => {
      if (!selectedItem) return;
      setDraftsByInsumoId((prev) => ({
        ...prev,
        [selectedItem.id]: (prev[selectedItem.id] || []).filter((d) => d.draftId !== partial.draftId),
      }));
    },
    [selectedItem]
  );

  const handleCommitPosEntry = useCallback(async () => {
    if (!selectedItem || !selectedEq) return;

    const entriesToSave: DraftPartialCount[] = [...activeDraftPartials];
    if (evalResult.valid && calculatedPreview.baseQty > 0) {
      entriesToSave.push(
        buildDraftPartialFromInput({
          item: selectedItem,
          eq: selectedEq,
          qtyInput: evalResult.sum,
          unitPrice: Number(customUnitPrice) || 0,
          isConsumosView: activeView === 'CONSUMOS',
          consumoResponsable,
          isMermasView: activeView === 'MERMAS',
          mermaMotivo,
        })
      );
    }

    if (entriesToSave.length === 0) {
      showToastMsg('err', 'Ingresa una cantidad mayor a 0 o anexa medidas al listado.');
      return;
    }

    const tempIds = entriesToSave.map((_, i) => `opt-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`);
    const idempKeys = entriesToSave.map((_, i) => `costeo-${selectedDate}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`);
    const sumTotal = summarizeDraftPartials(entriesToSave);

    // UI Optimista instantánea (<5ms)
    setSheets((prev) =>
      applyOptimisticBatchInsert(prev, {
        dateStr: selectedDate,
        uiTipo: activeVistaMeta.uiTipo,
        entries: entriesToSave,
        tempIds,
      })
    );
    setDraftsByInsumoId((prev) => {
      const next = { ...prev };
      delete next[selectedItem.id];
      return next;
    });
    setExpr('');
    setFocusZone('GRID');
    showToastMsg(
      'ok',
      `✓ ${selectedItem.nombre}: +${sumTotal.totalBaseQty} ${sumTotal.baseUnit} (${entriesToSave.length} reg.)`
    );

    // Sincronización en background (1 roundtrip, sin bloquear captura siguiente)
    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BATCH_INSERT_POS',
          fecha: selectedDate,
          titulo: activeSheet?.title || `${selectedDate} - Hoja Costeo Cocina`,
          pos_sales: activeSheet?.posSales || 0,
          targetView: activeView,
          movimientos: entriesToSave.map((entry, idx) => ({
            tipo: activeVistaMeta.uiTipo,
            insumo_id: entry.esPlatoVenta ? null : entry.insumoId,
            nombre_insumo: entry.insumoNombre,
            categoria: entry.categoria,
            cantidad: entry.baseQty,
            unidad: entry.baseUnit,
            costo_unitario: entry.unitPrice,
            total: entry.total,
            observaciones: entry.observaciones || undefined,
            idempotency_key: idempKeys[idx],
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error guardando el lote de conteos.');
      }
      if (Array.isArray(data.movimientos) && data.movimientos.length > 0) {
        setSheets((prev) => reconcileOptimisticBatch(prev, selectedDate, tempIds, data.movimientos));
      }
    } catch (err: any) {
      showToastMsg('err', err?.message || 'Error al sincronizar conteo.');
    }
  }, [
    activeDraftPartials,
    activeSheet?.posSales,
    activeSheet?.title,
    activeView,
    activeVistaMeta.uiTipo,
    calculatedPreview.baseQty,
    consumoResponsable,
    customUnitPrice,
    evalResult.sum,
    evalResult.valid,
    selectedDate,
    selectedEq,
    selectedItem,
    showToastMsg,
  ]);

  const handleDeleteSavedRegistro = useCallback(
    async (reg: SavedRegistroView) => {
      // Optimista inmediato (<5ms)
      const snapshot = sheets;
      setSheets((prev) => applyOptimisticDeleteRegistro(prev, selectedDate, reg.id));
      showToastMsg('ok', `Eliminado: ${reg.itemName}`);
      try {
        const res = await fetch('/api/costeo-diario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'DELETE_ITEM',
            fecha: selectedDate,
            registroIds: [reg.id],
          }),
        });
        if (!res.ok) throw new Error('Error eliminando registro');
      } catch (err) {
        setSheets(snapshot);
        showToastMsg('err', 'No se pudo eliminar en servidor; revertido.');
      }
    },
    [selectedDate, sheets, showToastMsg]
  );

  const handleSaveEditedRegistro = useCallback(
    async (reg: SavedRegistroView) => {
      const nextQty = Number(editingSavedQty);
      if (!Number.isFinite(nextQty) || nextQty <= 0) {
        showToastMsg('err', 'La cantidad debe ser mayor a 0.');
        return;
      }
      const nextTotal = Math.round(nextQty * reg.unitPrice);
      const snapshot = sheets;
      setEditingSavedId(null);
      setSheets((prev) => applyOptimisticUpdateRegistro(prev, selectedDate, reg.id, nextQty, nextTotal));
      showToastMsg('ok', `Actualizado ${reg.itemName}: ${nextQty} ${reg.unidad}`);
      try {
        const res = await fetch('/api/costeo-diario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fecha: selectedDate,
            movimiento: {
              id: reg.id,
              tipo: activeVistaMeta.uiTipo,
              nombre_insumo: reg.itemName,
              categoria: reg.categoria,
              cantidad: nextQty,
              unidad: reg.unidad,
              costo_unitario: reg.unitPrice,
              total: nextTotal,
              observaciones: reg.observaciones || '',
            },
          }),
        });
        if (!res.ok) throw new Error('Error actualizando');
      } catch {
        setSheets(snapshot);
        showToastMsg('err', 'Error actualizando registro; revertido.');
      }
    },
    [activeVistaMeta.uiTipo, editingSavedQty, selectedDate, sheets, showToastMsg]
  );

  const eqOptionsForSelected = useMemo(
    () => (selectedItem ? getPosEquivalenceOptions(selectedItem) : []),
    [selectedItem]
  );

  const toggleCountedMode = useCallback(() => {
    const nextOnlyCounted = !onlyCounted;
    setOnlyCounted(nextOnlyCounted);
    if (nextOnlyCounted) {
      setShowParallelPanel(false);
    }
    setFocusZone('GRID');
    setGridIdx(0);
  }, [onlyCounted]);

  const handleSavePortionGrams = useCallback(async () => {
    if (!selectedItem || savingPortionGrams) return;
    const parsed = parsePortionGramsInput(customPortionGrams);
    if (!parsed.valid) {
      showToastMsg('err', 'Gramaje inválido (10g a 5000g).');
      return;
    }

    const prevItem = selectedItem;
    const prevCatalog = catalog;
    const prevEq = selectedEq;
    const prevDrafts = draftsByInsumoId[prevItem.id];

    const updatedItem = applyPortionWeightKgToItem(prevItem, parsed.weightKg);
    const nextCatalog = prevCatalog.map((c) => (c.id === updatedItem.id ? updatedItem : c));
    const nextEqOptions = getPosEquivalenceOptions(updatedItem);
    const nextPortionEq = nextEqOptions.find((o) => o.isPortion) || null;

    // 1. Actualización optimista instantánea (0ms)
    setSelectedItem(updatedItem);
    setCatalog(nextCatalog);
    setCachedData('catalogo_insumos_list', nextCatalog);
    if (prevEq?.isPortion && nextPortionEq) {
      setSelectedEq(nextPortionEq);
    }
    if (prevDrafts && prevDrafts.length > 0 && nextPortionEq) {
      const recalculatedDrafts = prevDrafts.map((p) => {
        if (p.eqId !== 'porcion') return p;
        const rebuilt = buildDraftPartialFromInput({
          item: updatedItem,
          eq: nextPortionEq,
          qtyInput: p.qtyInput,
          unitPrice: p.unitPrice,
          isConsumosView: activeView === 'CONSUMOS',
          consumoResponsable: '',
          draftId: p.draftId,
        });
        return {
          ...rebuilt,
          observaciones: activeView === 'CONSUMOS' ? p.observaciones : rebuilt.observaciones,
        };
      });
      setDraftsByInsumoId((prev) => ({
        ...prev,
        [updatedItem.id]: recalculatedDrafts,
      }));
    }

    setEditingPortionGrams(false);
    setFocusZone('CALC_UNITS');
    setSavingPortionGrams(true);

    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_INSUMO_PORTION_WEIGHT',
          fecha: selectedDate,
          insumo_id: updatedItem.id,
          peso_estandar_porcion_kg: parsed.weightKg,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Error guardando gramaje');
      }
      try {
        localStorage.setItem('catalogo_sync_timestamp', String(Date.now()));
        const ch = new BroadcastChannel('catalogo_sync_channel');
        ch.postMessage({ type: 'CATALOG_UPDATED', insumoId: updatedItem.id });
        ch.close();
      } catch {
        // Ignorar si BroadcastChannel no está disponible
      }
      showToastMsg('ok', `✓ Porción actualizada a ${Math.round(parsed.grams)}g`);
    } catch (err: unknown) {
      // Rollback limpio si falla la persistencia
      setSelectedItem(prevItem);
      setCatalog(prevCatalog);
      setCachedData('catalogo_insumos_list', prevCatalog);
      if (prevEq) setSelectedEq(prevEq);
      setDraftsByInsumoId((prev) => {
        const next = { ...prev };
        if (prevDrafts && prevDrafts.length > 0) {
          next[prevItem.id] = prevDrafts;
        } else {
          delete next[prevItem.id];
        }
        return next;
      });
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el gramaje; revertido.';
      showToastMsg('err', msg);
    } finally {
      setSavingPortionGrams(false);
    }
  }, [
    activeView,
    catalog,
    customPortionGrams,
    draftsByInsumoId,
    savingPortionGrams,
    selectedDate,
    selectedEq,
    selectedItem,
    showToastMsg,
  ]);

  // Máquina global de teclado (Capture Phase)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isSearchInput = target === searchInputRef.current;
      const isOtherInput =
        (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT') &&
        !isSearchInput;

      // F5: Contados hoy (siempre activo, evita recarga del navegador)
      if (e.key === 'F5') {
        e.preventDefault();
        e.stopPropagation();
        toggleCountedMode();
        return;
      }

      // F4: Mostrar / ocultar Panel Paralelo izquierdo (bloqueado en modo F5)
      if (e.key === 'F4') {
        e.preventDefault();
        e.stopPropagation();
        if (onlyCounted) return;
        setShowParallelPanel((v) => !v);
        return;
      }

      if (isOtherInput) {
        if (e.key === 'Escape') {
          (target as HTMLElement).blur();
          setEditingPrice(false);
          setEditingPortionGrams(false);
          setEditingSavedId(null);
          setFocusZone('GRID');
        }
        return;
      }

      // Estando dentro del buscador
      if (isSearchInput) {
        if (e.key === 'Escape') {
          e.preventDefault();
          searchInputRef.current?.blur();
          if (selectedItem) {
            setSelectedItem(null);
            setExpr('');
            setEditingPrice(false);
            setEditingPortionGrams(false);
          } else {
            setSearchText('');
          }
          setFocusZone('GRID');
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          searchInputRef.current?.blur();
          if (filteredCatalog.length > 0) {
            setFocusZone('GRID');
            setGridIdx(0);
          } else {
            setFocusZone('CATEGORIES');
          }
          return;
        }
        return;
      }

      const inCalculator =
        focusZone === 'CALC_UNITS' ||
        focusZone === 'CALC_ADD_PARTIAL' ||
        focusZone === 'CALC_COMMIT';

      // Tecla Supr (Delete): si hay un lote activo con medidas anexadas para el insumo seleccionado, elimina la última medida del lote
      if (
        e.key === 'Delete' &&
        focusZone !== 'PARALLEL_LIST' &&
        selectedItem &&
        activeDraftPartials.length > 0
      ) {
        e.preventDefault();
        const { nextMap, removed } = removeLastDraftPartial(draftsByInsumoId, selectedItem.id);
        setDraftsByInsumoId(nextMap);
        if (removed) {
          showToastMsg('ok', `Eliminado del lote: ${removed.qtyInput} ${removed.eqShortLabel}`);
        }
        return;
      }

      // Borrar texto del buscador con Backspace / Delete cuando no estamos editando dígitos en calculadora
      if (!inCalculator && focusZone !== 'PARALLEL_LIST' && (e.key === 'Backspace' || e.key === 'Delete')) {
        if (searchText.length > 0) {
          e.preventDefault();
          setSearchText((prev) => prev.slice(0, -1));
          setGridIdx(0);
          setFocusZone('GRID');
          searchInputRef.current?.focus();
          return;
        }
      }

      // Escape en 2 pasos: 1) deselecciona insumo (oculta teclado), 2) limpia el buscador por completo
      if (e.key === 'Escape') {
        e.preventDefault();
        if (selectedItem) {
          setSelectedItem(null);
          setExpr('');
          setEditingPrice(false);
          setFocusZone('GRID');
          return;
        }
        if (searchText.length > 0) {
          setSearchText('');
          setGridIdx(0);
          setFocusZone('GRID');
          return;
        }
        setFocusZone('GRID');
        return;
      }

      // Auto-escritura inmediata en el buscador cuando se teclea cualquier letra
      if (isPrintableSearchKey(e)) {
        e.preventDefault();
        setSearchText((prev) => `${prev}${e.key}`);
        setGridIdx(0);
        setFocusZone('GRID');
        searchInputRef.current?.focus();
        return;
      }

      // ZONA 1: TOP_BAR (Hoja Normal, Fecha, Vistas Operativas)
      if (focusZone === 'TOP_BAR') {
        const maxTopIdx = 1 + VISTAS_OPERATIVAS.length;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = Math.min(maxTopIdx, topBarIdx + 1);
          setTopBarIdx(next);
          if (next >= 2) {
            setActiveView(VISTAS_OPERATIVAS[next - 2].key);
          }
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = Math.max(0, topBarIdx - 1);
          setTopBarIdx(prev);
          if (prev >= 2) {
            setActiveView(VISTAS_OPERATIVAS[prev - 2].key);
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setFocusZone('CATEGORIES');
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (topBarIdx === 0) {
            backLinkRef.current?.click();
          } else if (topBarIdx === 1) {
            dateInputRef.current?.focus();
          } else {
            setActiveView(VISTAS_OPERATIVAS[topBarIdx - 2].key);
          }
          return;
        }
      }

      // ZONA 2: CATEGORIES
      if (focusZone === 'CATEGORIES') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = Math.min(categoriasVisibles.length - 1, catIdx + 1);
          setCatIdx(next);
          setActiveCategory(categoriasVisibles[next].key);
          setGridIdx(0);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = Math.max(0, catIdx - 1);
          setCatIdx(prev);
          setActiveCategory(categoriasVisibles[prev].key);
          setGridIdx(0);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setFocusZone('TOP_BAR');
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          if (filteredCatalog.length > 0) {
            setFocusZone('GRID');
            setGridIdx(0);
          }
          return;
        }
      }

      // ZONA 3: GRID DE INSUMOS
      if (focusZone === 'GRID') {
        if (
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown'
        ) {
          e.preventDefault();
          const nav = computeGridNavigation({
            currentIndex: gridIdx,
            totalItems: filteredCatalog.length,
            columns: gridCols,
            key: e.key,
            hasParallelItems: parallelNavEntries.length > 0,
          });
          if (nav.zone === 'CATEGORIES') {
            setFocusZone('CATEGORIES');
          } else if (nav.zone === 'PARALLEL_LIST') {
            setShowParallelPanel(true);
            setParallelIdx(0);
            setParallelAction('EDIT');
            setFocusZone('PARALLEL_LIST');
          } else {
            setFocusZone('GRID');
            setGridIdx(nav.index);
          }
          return;
        }

        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          const item = filteredCatalog[gridIdx];
          if (item) {
            handleSelectInsumo(item, true);
          }
          return;
        }
      }

      // ZONA 3B: PANEL PARALELO IZQUIERDO (LOTE + CONTADOS)
      if (focusZone === 'PARALLEL_LIST') {
        if (e.key === 'Escape') {
          e.preventDefault();
          setFocusZone('GRID');
          return;
        }
        if (
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        ) {
          e.preventDefault();
          const nav = computeParallelListNavigation({
            currentIndex: parallelIdx,
            totalItems: parallelNavEntries.length,
            currentAction: parallelAction,
            key: e.key,
          });
          if (nav.zone === 'GRID') {
            setFocusZone('GRID');
          } else {
            setFocusZone('PARALLEL_LIST');
            setParallelIdx(nav.index);
            setParallelAction(nav.action);
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const entry = parallelNavEntries[parallelIdx];
          if (!entry) return;
          if (entry.kind === 'DRAFT') {
            if (parallelAction === 'EDIT') {
              handleEditDraftPartial(entry.draft);
            } else {
              handleRemoveDraftPartial(entry.draft);
              setParallelIdx((p) => Math.max(0, Math.min(p, parallelNavEntries.length - 2)));
            }
          } else {
            if (parallelAction === 'EDIT') {
              setEditingSavedId(entry.reg.id);
              setEditingSavedQty(String(entry.reg.cantidad));
            } else {
              void handleDeleteSavedRegistro(entry.reg);
              setParallelIdx((p) => Math.max(0, Math.min(p, parallelNavEntries.length - 2)));
            }
          }
          return;
        }
        if (e.key === 'Delete') {
          e.preventDefault();
          const entry = parallelNavEntries[parallelIdx];
          if (!entry) return;
          if (entry.kind === 'DRAFT') {
            handleRemoveDraftPartial(entry.draft);
          } else {
            void handleDeleteSavedRegistro(entry.reg);
          }
          setParallelIdx((p) => Math.max(0, Math.min(p, parallelNavEntries.length - 2)));
          return;
        }
      }

      // ZONA 4: CALCULADORA (CALC_UNITS, CALC_ADD_PARTIAL, CALC_COMMIT)
      if (
        focusZone === 'CALC_UNITS' ||
        focusZone === 'CALC_ADD_PARTIAL' ||
        focusZone === 'CALC_COMMIT'
      ) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setFocusZone('GRID');
          return;
        }

        // Atajos directos numéricos y operadores en cualquier parte de la calculadora
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          appendKey(e.key);
          return;
        }
        if (e.key === '.' || e.key === ',') {
          e.preventDefault();
          appendKey('.');
          return;
        }
        if (e.key === '+') {
          e.preventDefault();
          appendKey('+');
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          appendKey('BACK');
          return;
        }
        if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          void handleCommitPosEntry();
          return;
        }
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          handleAppendPartialToDraft();
          return;
        }

        if (focusZone === 'CALC_UNITS') {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            if (eqOptionsForSelected.length > 0) {
              const cur = Math.max(
                0,
                eqOptionsForSelected.findIndex((o) => o.id === selectedEq?.id)
              );
              const delta = e.key === 'ArrowRight' ? 1 : -1;
              const nextIdx = (cur + delta + eqOptionsForSelected.length) % eqOptionsForSelected.length;
              setSelectedEq(eqOptionsForSelected[nextIdx]);
            }
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setFocusZone('CALC_ADD_PARTIAL');
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            void handleCommitPosEntry();
            return;
          }
        }

        if (focusZone === 'CALC_ADD_PARTIAL') {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setFocusZone('CALC_UNITS');
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setFocusZone('CALC_COMMIT');
            return;
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleAppendPartialToDraft();
            return;
          }
        }

        if (focusZone === 'CALC_COMMIT') {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setFocusZone('CALC_ADD_PARTIAL');
            return;
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void handleCommitPosEntry();
            return;
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    activeDraftPartials.length,
    appendKey,
    catIdx,
    categoriasVisibles,
    draftsByInsumoId,
    eqOptionsForSelected,
    filteredCatalog,
    focusZone,
    gridCols,
    gridIdx,
    handleAppendPartialToDraft,
    handleCommitPosEntry,
    handleDeleteSavedRegistro,
    handleEditDraftPartial,
    handleRemoveDraftPartial,
    handleSelectInsumo,
    onlyCounted,
    parallelAction,
    parallelIdx,
    parallelNavEntries,
    searchText,
    selectedEq?.id,
    selectedItem,
    setActiveView,
    showToastMsg,
    toggleCountedMode,
    topBarIdx,
  ]);

  const isDark = themeMode === 'DARK';
  const baseBg = isDark ? 'bg-[#0D0D0F] text-[#F4F4F6]' : 'bg-[#FFFFFF] text-[#111111]';
  const borderCol = isDark ? 'border-[#242429]' : 'border-[#E4E4E7]';
  const panelBg = isDark ? 'bg-[#121216]' : 'bg-[#FAFAFA]';
  const cardBg = isDark ? 'bg-[#121216] hover:bg-[#17171C]' : 'bg-[#FAFAFA] hover:bg-[#FFFFFF]';
  const mutedTxt = isDark ? 'text-[#9E9EA8]' : 'text-[#52525B]';
  const microTxt = isDark ? 'text-[#71717A]' : 'text-[#71717A]';
  const keyFocusRing = 'shadow-[inset_0_0_0_2px_#2563EB]';

  const selectedVisual = selectedItem ? getInsumoVisualMeta(selectedItem) : null;
  const selectedPriceInfo = selectedItem ? getEffectivePriceInfo(selectedItem) : null;

  const canCommitNow =
    Boolean(selectedItem && selectedEq) &&
    (activeDraftPartials.length > 0 || (evalResult.valid && calculatedPreview.baseQty > 0));

  return (
    <div className={`flex flex-col h-full w-full overflow-hidden select-none transition-colors ${baseBg}`}>
      {/* Barra Superior Editorial (2 niveles en móvil/tablet, 1 fila en lg+) */}
      <header className={`border-b px-2.5 lg:px-3 py-1.5 lg:py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5 lg:gap-2 shrink-0 ${borderCol} ${isDark ? 'bg-[#0D0D0F]' : 'bg-[#FFFFFF]'}`}>
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Link
              ref={backLinkRef}
              href="/costeo-diario"
              className={`h-8 px-2.5 lg:px-3 border font-mono text-[10px] font-bold tracking-[0.12em] uppercase inline-flex items-center gap-1.5 transition-colors ${borderCol} ${
                focusZone === 'TOP_BAR' && topBarIdx === 0 ? keyFocusRing : ''
              } ${isDark ? 'bg-[#121216] hover:bg-[#1C1C22] text-zinc-200' : 'bg-white hover:bg-[#F4F4F5] text-[#111111]'}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Hoja Normal</span>
            </Link>

            <div className={`flex items-center border h-8 ${borderCol} ${focusZone === 'TOP_BAR' && topBarIdx === 1 ? keyFocusRing : ''}`}>
              <span className={`px-2 font-mono text-[9.5px] tracking-[0.14em] uppercase hidden md:inline ${microTxt}`}>
                FECHA
              </span>
              <span
                data-testid="costeo-pos-weekday"
                className={`px-2 h-full flex items-center border-r font-mono text-[10px] font-bold tracking-[0.1em] uppercase ${borderCol} ${
                  isDark ? 'bg-[#18181D] text-zinc-200' : 'bg-[#F4F4F5] text-[#111111]'
                }`}
              >
                {formatSpanishWeekday(selectedDate, 'short')}
              </span>
              <input
                ref={dateInputRef}
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className={`h-full px-1.5 sm:px-2 text-xs font-mono font-bold outline-none ${
                  isDark ? 'bg-[#121216] text-zinc-100' : 'bg-white text-[#111111]'
                }`}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? 'Modo Claro' : 'Modo Oscuro'}
            className={`lg:hidden w-8 h-8 border flex items-center justify-center shrink-0 cursor-pointer ${borderCol} ${
              isDark ? 'bg-[#121216] hover:bg-[#1C1C22] text-zinc-200' : 'bg-white hover:bg-[#F4F4F5] text-[#111111]'
            }`}
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Tira Segmentada de Secciones Operativas (scroll horizontal táctil) */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full">
          <div className={`flex items-center border shrink-0 ${borderCol}`}>
            {VISTAS_OPERATIVAS.map((v, idx) => {
              const active = activeView === v.key;
              const focused = focusZone === 'TOP_BAR' && topBarIdx === idx + 2;
              return (
                <button
                  key={v.key}
                  type="button"
                  data-testid={`costeo-vista-${v.key}`}
                  onClick={() => {
                    setActiveView(v.key);
                    setTopBarIdx(idx + 2);
                    setFocusZone('TOP_BAR');
                  }}
                  className={`h-8 px-2.5 font-mono text-[10px] font-bold tracking-[0.1em] uppercase whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    idx > 0 ? `border-l ${borderCol}` : ''
                  } ${focused ? keyFocusRing : ''} ${
                    active
                      ? isDark
                        ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                        : 'bg-[#111111] text-white'
                      : isDark
                        ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                        : 'bg-[#FAFAFA] text-[#52525B] hover:bg-white hover:text-[#111111]'
                  }`}
                >
                  {v.shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="costeo-theme-toggle"
            onClick={toggleTheme}
            title={isDark ? 'Modo Claro' : 'Modo Oscuro'}
            className={`hidden lg:flex w-8 h-8 border items-center justify-center shrink-0 cursor-pointer ${borderCol} ${
              isDark ? 'bg-[#121216] hover:bg-[#1C1C22] text-zinc-200' : 'bg-white hover:bg-[#F4F4F5] text-[#111111]'
            }`}
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      <CosteoVoiceAssistantBar
        activeTab={activeView as CosteoVoiceTabKey}
        fecha={selectedDate}
        catalog={combinedCatalogPool}
        preciosVigentes={activeSheet?.preciosVigentes}
        recentEntries={voiceRecentEntries}
        tabCount={savedRegistrosActiveView.length}
        tabTotal={voiceTabTotal}
        theme={themeMode}
        onVoiceAddItems={handleVoiceAddItems}
        onVoiceSwitchTab={(tab) => setActiveView(tab as OperationalViewKey)}
        onVoiceUndo={handleVoiceUndo}
        onVoiceCorrectItem={handleVoiceCorrectItem}
        onToast={showToastMsg}
      />

      {/* Toast flotante */}
      {toast && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 border font-mono text-xs font-bold flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-700 border-emerald-500 text-white'
              : 'bg-red-700 border-red-500 text-white'
          }`}
        >
          {toast.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Cuerpo 3 Columnas: [Izquierda: Paralelo Colapsable / Drawer en <lg] | [Centro: Catálogo] | [Derecha: Calculadora / Bottom-Sheet en <lg] */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden relative">
        {/* COLUMNA IZQUIERDA: PANEL PARALELO (Lote en Curso + Ya Contados Hoy) */}
        {!onlyCounted && showParallelPanel && (
          <aside
            data-testid="costeo-parallel-panel"
            className={`fixed inset-0 top-[140px] z-40 lg:static lg:inset-auto lg:z-auto w-full lg:w-[300px] xl:w-[330px] border-t lg:border-t-0 lg:border-r flex flex-col min-h-0 shrink-0 ${borderCol} ${panelBg}`}
          >
            <div className={`lg:hidden px-3 py-2 border-b flex items-center justify-between shrink-0 ${borderCol} ${isDark ? 'bg-[#0D0D0F]' : 'bg-[#FFFFFF]'}`}>
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em]">
                Panel Paralelo (Lote y Contados)
              </span>
              <button
                type="button"
                onClick={() => setShowParallelPanel(false)}
                className={`px-2.5 py-1 border font-mono text-[10px] font-bold uppercase cursor-pointer ${borderCol}`}
              >
                Cerrar ×
              </button>
            </div>
            {/* Bloque 1: Lote Multi-Medida en Curso */}
            <div className={`border-b flex flex-col max-h-[45%] ${borderCol}`}>
              <div className={`px-3 py-2 border-b flex items-center justify-between ${borderCol} ${isDark ? 'bg-[#16161B]' : 'bg-[#F4F4F5]'}`}>
                <span className="font-mono text-[10px] font-bold tracking-[0.12em] uppercase truncate">
                  {selectedItem ? `LOTE: ${selectedItem.nombre}` : 'LOTE EN CURSO'}
                </span>
                {activeDraftPartials.length > 0 && (
                  <span className="px-1.5 py-0.5 bg-blue-600 text-white font-mono text-[9.5px] font-bold">
                    {activeDraftSummary.totalBaseQty} {activeDraftSummary.baseUnit}
                  </span>
                )}
              </div>

              <div className="overflow-y-auto flex-1 divide-y divide-current/10">
                {!selectedItem ? (
                  <div className={`p-3 text-[11px] font-mono ${microTxt}`}>
                    Selecciona un insumo (Espacio) para ir sumando porciones, Kg o gramos aquí.
                  </div>
                ) : activeDraftPartials.length === 0 ? (
                  <div className={`p-3 text-[11px] ${mutedTxt}`}>
                    Sin medidas anexadas aún. Digita una cantidad y usa <b>Anexar Medida</b> para combinar unidades (ej. porciones + Kg entero).
                  </div>
                ) : (
                  activeDraftPartials.map((part, dIdx) => {
                    const rowFocused = focusZone === 'PARALLEL_LIST' && parallelIdx === dIdx;
                    return (
                    <div
                      key={part.draftId}
                      data-testid={`draft-partial-${part.eqId}`}
                      className={`px-3 py-2 flex items-center justify-between gap-2 border-b ${borderCol} ${
                        rowFocused ? (isDark ? 'bg-blue-950/35' : 'bg-blue-50') : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-bold truncate">
                          {part.qtyInput} {part.eqShortLabel} → {part.baseQty} {part.baseUnit}
                        </div>
                        <div className={`font-mono text-[10px] ${microTxt}`}>
                          ${part.total.toLocaleString('es-CO')} COP
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-testid={`parallel-edit-${dIdx}`}
                          onClick={() => handleEditDraftPartial(part)}
                          title="Editar esta medida"
                          className={`w-7 h-7 border flex items-center justify-center cursor-pointer ${borderCol} ${
                            rowFocused && parallelAction === 'EDIT' ? keyFocusRing : ''
                          } ${isDark ? 'hover:bg-[#222229]' : 'hover:bg-white'}`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          data-testid={`parallel-delete-${dIdx}`}
                          onClick={() => handleRemoveDraftPartial(part)}
                          title="Quitar del lote"
                          className={`w-7 h-7 border flex items-center justify-center text-red-500 cursor-pointer ${borderCol} ${
                            rowFocused && parallelAction === 'DELETE' ? keyFocusRing : ''
                          } ${isDark ? 'hover:bg-red-950/50' : 'hover:bg-red-50'}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                  })
                )}
              </div>
            </div>

            {/* Bloque 2: Contados Hoy en la Sección Activa */}
            <div className="flex-1 flex flex-col min-h-0">
              <div className={`px-3 py-2 border-b flex items-center justify-between shrink-0 ${borderCol} ${isDark ? 'bg-[#16161B]' : 'bg-[#F4F4F5]'}`}>
                <span className="font-mono text-[10px] font-bold tracking-[0.12em] uppercase truncate">
                  CONTADOS: {activeVistaMeta.shortLabel} ({savedRegistrosActiveView.length})
                </span>
              </div>

              <div className="flex-1 overflow-y-auto">
                {savedRegistrosActiveView.length === 0 ? (
                  <div className={`p-3 text-[11px] font-mono ${microTxt}`}>
                    Aún no hay conteos guardados hoy en {activeVistaMeta.shortLabel}.
                  </div>
                ) : (
                  savedRegistrosActiveView.map((reg, sIdx) => {
                    const globalIdx = activeDraftPartials.length + sIdx;
                    const rowFocused = focusZone === 'PARALLEL_LIST' && parallelIdx === globalIdx;
                    const isEditing = editingSavedId === reg.id;
                    const isCurrentItem =
                      selectedItem &&
                      reg.itemName.toLowerCase().trim() === selectedItem.nombre.toLowerCase().trim();
                    return (
                      <div
                        key={reg.id}
                        data-testid={`parallel-saved-row-${sIdx}`}
                        className={`px-3 py-2 border-b flex items-center justify-between gap-2 ${borderCol} ${
                          rowFocused
                            ? isDark
                              ? 'bg-blue-950/35'
                              : 'bg-blue-50'
                            : isCurrentItem
                              ? isDark
                                ? 'bg-emerald-950/25'
                                : 'bg-emerald-50/70'
                              : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate">{reg.itemName}</div>
                          {isEditing ? (
                            <div className="flex items-center gap-1 mt-1">
                              <input
                                autoFocus
                                type="number"
                                step="0.01"
                                value={editingSavedQty}
                                onChange={(e) => setEditingSavedQty(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveEditedRegistro(reg);
                                  }
                                }}
                                className={`w-20 px-1.5 py-0.5 border font-mono text-xs font-bold outline-none ${borderCol} ${
                                  isDark ? 'bg-[#0D0D0F] text-white' : 'bg-white text-black'
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveEditedRegistro(reg)}
                                className="px-2 py-0.5 bg-emerald-600 text-white font-mono text-[10px] font-bold cursor-pointer"
                              >
                                OK
                              </button>
                            </div>
                          ) : (
                            <div className={`font-mono text-[10.5px] ${mutedTxt}`}>
                              <b>{reg.cantidad} {reg.unidad}</b> · ${reg.total.toLocaleString('es-CO')}
                              {reg.hora ? ` · ${reg.hora}` : ''}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            data-testid={`parallel-saved-edit-${sIdx}`}
                            onClick={() => {
                              setEditingSavedId(reg.id);
                              setEditingSavedQty(String(reg.cantidad));
                            }}
                            title="Editar cantidad"
                            className={`w-7 h-7 border flex items-center justify-center cursor-pointer ${borderCol} ${
                              rowFocused && parallelAction === 'EDIT' ? keyFocusRing : ''
                            } ${isDark ? 'hover:bg-[#222229]' : 'hover:bg-white'}`}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            data-testid={`parallel-saved-delete-${sIdx}`}
                            onClick={() => void handleDeleteSavedRegistro(reg)}
                            title="Eliminar registro"
                            className={`w-7 h-7 border flex items-center justify-center text-red-500 cursor-pointer ${borderCol} ${
                              rowFocused && parallelAction === 'DELETE' ? keyFocusRing : ''
                            } ${isDark ? 'hover:bg-red-950/50' : 'hover:bg-red-50'}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        )}

        {/* COLUMNA CENTRAL: BUSCADOR + CATEGORÍAS + RETÍCULA 1PX DE INSUMOS */}
        <section className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden p-3 gap-3">
          {/* Buscador + Botones Rápidos (Paralelo F4 & Contados Hoy F5) */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
            <div className="relative flex-1 min-w-[200px]">
              <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${microTxt}`} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setGridIdx(0);
                }}
                placeholder="Empieza a escribir para buscar insumo (sin clic)..."
                className={`w-full h-9 border pl-9 pr-8 text-xs font-medium outline-none ${borderCol} ${
                  isDark
                    ? 'bg-[#121216] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400'
                    : 'bg-white text-[#111111] placeholder:text-[#71717A] focus:border-[#111111]'
                }`}
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${microTxt}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!onlyCounted && (
            <button
              type="button"
              data-testid="costeo-toggle-parallel"
              onClick={() => setShowParallelPanel((v) => !v)}
              className={`h-9 px-3 border font-mono text-[10px] font-bold tracking-[0.12em] uppercase inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${borderCol} ${
                showParallelPanel
                  ? isDark
                    ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                    : 'bg-[#111111] text-white'
                  : isDark
                    ? 'bg-[#121216] text-zinc-200 hover:bg-[#1C1C22]'
                    : 'bg-white text-[#111111] hover:bg-[#F4F4F5]'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Paralelo</span>
              <span className="eliana-kbd opacity-65">F4</span>
            </button>
            )}

            <button
              type="button"
              data-testid="costeo-toggle-counted"
              onClick={toggleCountedMode}
              className={`h-9 px-3 border font-mono text-[10px] font-bold tracking-[0.12em] uppercase inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${borderCol} ${
                onlyCounted
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : isDark
                    ? 'bg-[#121216] text-zinc-200 hover:bg-[#1C1C22]'
                    : 'bg-white text-[#111111] hover:bg-[#F4F4F5]'
              }`}
            >
              <span>✓ Contados hoy</span>
              <span className="eliana-kbd opacity-65">F5</span>
            </button>
          </div>

          {onlyCounted ? (
            /* TABLERO MULTICOLUMNA F5: CONTADOS HOY EN TODAS LAS CATEGORÍAS */
            <div data-testid="costeo-f5-board" className="flex-1 flex flex-col min-h-0 gap-3 overflow-hidden">
              {/* Resumen Global del Día */}
              <div className={`border p-3 shrink-0 flex flex-wrap items-center justify-between gap-3 ${borderCol} ${isDark ? 'bg-[#121216]' : 'bg-white'}`}>
                <div className="flex items-center gap-3 flex-wrap">
                  <div>
                    <div className={`font-mono text-[9.5px] tracking-[0.14em] uppercase ${microTxt}`}>
                      RESUMEN CONTADOS HOY · {formatSpanishWeekday(selectedDate, 'long').toUpperCase()} {selectedDate}
                    </div>
                    <div className="font-mono text-lg font-black tabular-nums">
                      ${f5Board.totalMovedCost.toLocaleString('es-CO')} COP
                      <span className={`ml-2 text-xs font-normal ${mutedTxt}`}>
                        ({f5Board.totalMovements} {f5Board.totalMovements === 1 ? 'registro' : 'registros'})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap font-mono text-[10.5px]">
                  <div className={`px-2.5 py-1 border ${borderCol} ${panelBg}`}>
                    <span className={microTxt}>TRASLADOS: </span>
                    <b className="tabular-nums">${f5Board.costoTraslados.toLocaleString('es-CO')}</b>
                  </div>
                  <div className={`px-2.5 py-1 border ${borderCol} ${panelBg}`}>
                    <span className={microTxt}>BODEGA: </span>
                    <b className="tabular-nums">${f5Board.costoBodega.toLocaleString('es-CO')}</b>
                  </div>
                  <div className={`px-2.5 py-1 border ${borderCol} ${panelBg}`}>
                    <span className={microTxt}>CONSUMOS: </span>
                    <b className="tabular-nums text-purple-600 dark:text-purple-400">${f5Board.costoConsumos.toLocaleString('es-CO')}</b>
                  </div>
                  <div className={`px-2.5 py-1 border ${borderCol} ${panelBg}`}>
                    <span className={microTxt}>MERMAS: </span>
                    <b className="tabular-nums text-rose-600 dark:text-rose-400">${f5Board.costoMermas.toLocaleString('es-CO')}</b>
                  </div>
                  <div className="flex items-center border border-current/20">
                    <button
                      type="button"
                      onClick={() => setPdfColumnsCount(3)}
                      className={`px-2 py-1 text-[10px] font-bold cursor-pointer ${
                        pdfColumnsCount === 3 ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-700'
                      }`}
                    >
                      3 Col
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdfColumnsCount(4)}
                      className={`px-2 py-1 text-[10px] font-bold cursor-pointer ${
                        pdfColumnsCount === 4 ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-700'
                      }`}
                    >
                      4 Col
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const pdf = generateContadosHoyMultiColPdf({
                        board: f5Board,
                        dateStr: selectedDate,
                        columnsCount: pdfColumnsCount,
                      });
                      pdf.save(`Contados_Hoy_${selectedDate}_${pdfColumnsCount}col.pdf`);
                    }}
                    className="px-3 py-1 bg-zinc-900 hover:bg-zinc-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    Exportar PDF
                  </button>
                </div>
              </div>

              {/* Columnas por Categoría Operativa */}
              <div
                data-testid="costeo-f5-columns-scroll"
                className={`flex-1 min-h-0 w-full overflow-x-auto overflow-y-hidden border-t border-l ${borderCol}`}
              >
                <div className="flex flex-row items-stretch min-w-max h-full">
                  {f5Board.columns
                    .filter((col) => {
                      const q = searchText.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        col.title.toLowerCase().includes(q) ||
                        col.items.some((it) => it.itemName.toLowerCase().includes(q))
                      );
                    })
                    .map((col) => {
                      const q = searchText.trim().toLowerCase();
                      const visibleItems = q
                        ? col.items.filter(
                            (it) =>
                              it.itemName.toLowerCase().includes(q) ||
                              col.title.toLowerCase().includes(q)
                          )
                        : col.items;
                      return (
                        <div
                          key={col.key}
                          data-testid={`f5-col-${col.key}`}
                          className={`min-w-[260px] w-[260px] shrink-0 flex flex-col h-full border-r border-b ${borderCol} ${
                            isDark ? 'bg-[#121216]' : 'bg-white'
                          }`}
                        >
                          {/* Cabecera de Columna */}
                          <div className={`p-2.5 border-b sticky top-0 z-10 ${borderCol} ${isDark ? 'bg-[#18181D]' : 'bg-[#FAFAFA]'}`}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-black tracking-[0.1em] uppercase truncate">
                                {col.title}
                              </span>
                              <span className={`px-1.5 py-0.5 border font-mono text-[9.5px] font-bold ${borderCol}`}>
                                {visibleItems.length}
                              </span>
                            </div>
                            <div className="font-mono text-sm font-black tabular-nums mt-1">
                              ${col.subtotalCost.toLocaleString('es-CO')}
                            </div>
                          </div>

                          {/* Movimientos de la Columna */}
                          <div className="flex-1 divide-y divide-current/10 overflow-y-auto">
                            {visibleItems.length === 0 ? (
                              <div className={`p-3 font-mono text-[10.5px] ${microTxt}`}>
                                Sin registros hoy.
                              </div>
                            ) : (
                              visibleItems.map((it) => (
                                <div
                                  key={it.id}
                                  className={`p-2.5 border-b transition-colors ${borderCol} ${
                                    isDark ? 'hover:bg-[#191920]' : 'hover:bg-zinc-50'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-1.5">
                                    <span className="text-xs font-bold leading-snug line-clamp-2">
                                      {it.itemName}
                                    </span>
                                    <span className="font-mono text-xs font-extrabold tabular-nums shrink-0">
                                      ${it.total.toLocaleString('es-CO')}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono text-[10px]">
                                    {it.unitsLabel && (
                                      <span className={`px-1.5 py-0.2 border font-bold ${borderCol} ${
                                        isDark ? 'bg-[#1D2432] text-blue-300' : 'bg-blue-50 text-blue-800 border-blue-200'
                                      }`}>
                                        {it.unitsLabel}
                                      </span>
                                    )}
                                    <span className={`font-bold ${mutedTxt}`}>{it.baseLabel}</span>
                                    <span className={microTxt}>· ${Math.round(it.unitPrice).toLocaleString('es-CO')}/{it.baseUnit}</span>
                                    {it.hora && (
                                      <span
                                        data-testid="f5-item-hora"
                                        className={`ml-auto px-1 border font-mono text-[9.5px] font-bold tabular-nums ${borderCol} ${microTxt}`}
                                      >
                                        {it.hora}
                                      </span>
                                    )}
                                  </div>
                                  {it.observaciones && (
                                    <div className={`text-[10px] mt-1 truncate ${microTxt}`} title={it.observaciones}>
                                      {it.observaciones}
                                    </div>
                                  )}
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          ) : (
            <>
          {/* Tira de Categorías estilo ELIANA Hub */}
          <div className="flex items-center overflow-x-auto shrink-0">
            <div className={`flex items-center border ${borderCol}`}>
              {categoriasVisibles.map((cat, idx) => {
                const active = activeCategory === cat.key && !searchText.trim();
                const focused = focusZone === 'CATEGORIES' && catIdx === idx;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    data-testid={`costeo-cat-${cat.key}`}
                    onClick={() => {
                      setActiveCategory(cat.key);
                      setCatIdx(idx);
                      setSearchText('');
                      setGridIdx(0);
                      setFocusZone('CATEGORIES');
                    }}
                    className={`h-8 px-3 font-mono text-[10px] font-bold tracking-[0.1em] uppercase whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      idx > 0 ? `border-l ${borderCol}` : ''
                    } ${focused ? keyFocusRing : ''} ${
                      active
                        ? isDark
                          ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                          : 'bg-[#111111] text-white'
                        : isDark
                          ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                          : 'bg-[#FAFAFA] text-[#52525B] hover:bg-white hover:text-[#111111]'
                    }`}
                  >
                    <span>{cat.emoji}</span>
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Retícula Continua 1px de Insumos */}
          <div ref={gridContainerRef} className="flex-1 overflow-y-auto pr-0.5 pb-2">
            {loading ? (
              <div className={`h-full flex items-center justify-center font-mono text-xs gap-2 ${mutedTxt}`}>
                <Loader2 className="w-4 h-4 animate-spin" />
                CARGANDO CATÁLOGO DE INSUMOS...
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className={`h-48 flex flex-col items-center justify-center border ${borderCol} ${panelBg} ${microTxt} text-xs gap-2`}>
                <Layers className="w-5 h-5" />
                <span>No se encontraron insumos con ese filtro.</span>
              </div>
            ) : (
              <div className={`border-t border-l grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 ${borderCol}`}>
                {filteredCatalog.map((item, idx) => {
                  const visual = getInsumoVisualMeta(item);
                  const baseUnit = resolveOfficialBaseUnit(item);
                  const { price } = getEffectivePriceInfo(item);
                  const isSelected = selectedItem?.id === item.id;
                  const isFocused = focusZone === 'GRID' && gridIdx === idx;
                  const counted = currentQtyByInsumoName[item.nombre.toLowerCase().trim()];
                  const draftCount = (draftsByInsumoId[item.id] || []).length;

                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        cardRefs.current[idx] = el;
                      }}
                      type="button"
                      data-testid={`costeo-item-${idx}`}
                      onClick={() => {
                        setGridIdx(idx);
                        handleSelectInsumo(item, true);
                      }}
                      className={`relative text-left p-3 border-r border-b transition-colors cursor-pointer flex flex-col justify-between min-h-[116px] ${borderCol} ${
                        isFocused ? keyFocusRing : ''
                      } ${
                        isSelected
                          ? isDark
                            ? 'bg-[#1D2432] text-white'
                            : 'bg-[#111111] text-white'
                          : `${cardBg}`
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`w-9 h-9 border flex items-center justify-center text-lg shrink-0 ${
                            isSelected
                              ? 'bg-white/10 border-white/20'
                              : isDark
                                ? 'bg-[#18181D] border-[#2C2C34]'
                                : `${visual.accentBg} ${visual.accentBorder}`
                          }`}
                        >
                          {visual.emoji}
                        </span>

                        <div className="flex flex-col items-end gap-1">
                          {counted && counted.qty > 0 && (
                            <span
                              className={`px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isSelected
                                  ? 'bg-emerald-400 text-black'
                                  : isDark
                                    ? 'bg-emerald-950/70 border border-emerald-700 text-emerald-300'
                                    : 'bg-emerald-100 border border-emerald-300 text-emerald-900'
                              }`}
                            >
                              ✓ {counted.qty} {counted.unit}
                            </span>
                          )}
                          {draftCount > 0 && (
                            <span className="px-1.5 py-0.5 bg-blue-600 text-white font-mono text-[9.5px] font-bold">
                              +{draftCount} LOTE
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1">
                        <div className="text-xs font-bold leading-snug line-clamp-2">
                          {item.nombre}
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className={`font-mono text-[10px] truncate ${isSelected ? 'text-zinc-300' : microTxt}`}>
                            {item.peso_estandar_porcion_kg && visual.macroCategory === 'CARNES'
                              ? `Porc: ${Math.round(Number(item.peso_estandar_porcion_kg) * 1000)}g`
                              : item.categoria || baseUnit}
                          </span>
                          <span className={`font-mono text-[11px] font-extrabold tabular-nums ${isSelected ? 'text-emerald-300' : ''}`}>
                            ${Math.round(price).toLocaleString('es-CO')}
                            <span className="text-[9.5px] font-normal opacity-70">/{baseUnit}</span>
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
            </>
          )}
        </section>

        {/* Backdrop móvil cuando la calculadora Bottom-Sheet está abierta */}
        {selectedItem && (
          <div
            onClick={() => setSelectedItem(null)}
            className="fixed inset-0 bg-black/45 z-30 lg:hidden"
          />
        )}

        {/* COLUMNA DERECHA: CALCULADORA OPERABLE POR TECLADO (Bottom-Sheet en <lg) */}
        {(!onlyCounted || selectedItem) && (
        <aside
          className={`w-full lg:w-[360px] xl:w-[390px] border-t lg:border-t-0 lg:border-l shrink-0 flex flex-col justify-between ${borderCol} ${panelBg} ${
            selectedItem
              ? 'fixed inset-x-0 bottom-0 z-40 max-h-[86dvh] safe-area-pb lg:static lg:inset-auto lg:z-auto lg:max-h-none'
              : 'hidden lg:flex'
          }`}
        >
          {!selectedItem ? (
            <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 ${microTxt}`}>
              <div className="font-mono text-xs font-bold uppercase tracking-wider">
                Calculadora de Conteo
              </div>
              <p className="text-xs max-w-xs leading-relaxed">
                Muévete con las flechas hasta un insumo y presiona <b>Barra Espaciadora</b> para ingresar cantidades en Porciones, Kg, Libras o Gramos.
              </p>
            </div>
          ) : (
            <div className="flex flex-col h-full overflow-y-auto p-3 sm:p-3.5 gap-2.5">
              {/* Cabecera del Insumo */}
              <div className={`flex items-start justify-between gap-2 pb-2.5 border-b ${borderCol}`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`w-9 h-9 sm:w-10 sm:h-10 border flex items-center justify-center text-lg sm:text-xl shrink-0 ${borderCol} ${isDark ? 'bg-[#18181D]' : 'bg-white'}`}>
                    {selectedVisual?.emoji}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-black truncate">{selectedItem.nombre}</h2>
                    <div className={`flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] ${mutedTxt}`}>
                      <span>{activeVistaMeta.label}</span>
                      <span>·</span>
                      {!editingPrice ? (
                        <button
                          type="button"
                          onClick={() => setEditingPrice(true)}
                          className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          ${Math.round(Number(customUnitPrice || 0)).toLocaleString('es-CO')}/{calculatedPreview.baseUnit} [Editar $]
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <input
                            autoFocus
                            type="number"
                            value={customUnitPrice}
                            onChange={(e) => setCustomUnitPrice(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                setEditingPrice(false);
                                setFocusZone('CALC_UNITS');
                              }
                            }}
                            className={`w-24 border px-1.5 py-0.5 text-xs font-mono font-bold ${borderCol} ${isDark ? 'bg-[#0D0D0F] text-white' : 'bg-white text-black'}`}
                          />
                          <button
                            type="button"
                            onClick={() => setEditingPrice(false)}
                            className="px-2 py-0.5 bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                          >
                            OK
                          </button>
                        </div>
                      )}
                      {!selectedItem.esPlatoVenta && eqOptionsForSelected.some((o) => o.isPortion) && (
                        <>
                          <span>·</span>
                          {!editingPortionGrams ? (
                            <button
                              type="button"
                              data-testid="costeo-edit-portion-grams-btn"
                              onClick={() => {
                                setCustomPortionGrams(
                                  String(Math.round(getPortionWeightKgForPos(selectedItem) * 1000))
                                );
                                setEditingPortionGrams(true);
                              }}
                              className="font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              title="Editar peso estándar por porción (guarda en catálogo y recalcula al instante)"
                            >
                              Porc: {Math.round(getPortionWeightKgForPos(selectedItem) * 1000)}g [Editar g]
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <input
                                autoFocus
                                data-testid="costeo-portion-grams-input"
                                type="number"
                                min={10}
                                max={5000}
                                step={1}
                                value={customPortionGrams}
                                onChange={(e) => setCustomPortionGrams(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSavePortionGrams();
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setEditingPortionGrams(false);
                                    setFocusZone('CALC_UNITS');
                                  }
                                }}
                                className={`w-16 border px-1.5 py-0.5 text-xs font-mono font-bold ${borderCol} ${isDark ? 'bg-[#0D0D0F] text-white' : 'bg-white text-black'}`}
                              />
                              <span className="text-[10px] font-bold">g</span>
                              <button
                                type="button"
                                data-testid="costeo-portion-grams-save-btn"
                                disabled={savingPortionGrams}
                                onClick={() => void handleSavePortionGrams()}
                                className="px-2 py-0.5 bg-emerald-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                OK
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    {selectedPriceInfo?.invoice && (
                      <div className="font-mono text-[9.5px] text-emerald-600 dark:text-emerald-400 truncate">
                        Factura #{selectedPriceInfo.invoice.numeroFactura} ({selectedPriceInfo.invoice.fecha})
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedItem(null);
                    setFocusZone('GRID');
                  }}
                  className={`w-7 h-7 border flex items-center justify-center cursor-pointer lg:hidden ${borderCol}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Tira de Tags de Unidad (←/→ en CALC_UNITS) */}
              <div className="space-y-1 shrink-0">
                <div className={`font-mono text-[9px] tracking-[0.14em] uppercase ${microTxt}`}>
                  UNIDAD DE MEDIDA (←/→)
                </div>
                <div className={`flex items-center border overflow-x-auto ${borderCol} ${focusZone === 'CALC_UNITS' ? keyFocusRing : ''}`}>
                  {eqOptionsForSelected.map((opt, idx) => {
                    const active = selectedEq?.id === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`costeo-unit-${opt.id}`}
                        onClick={() => {
                          setSelectedEq(opt);
                          setFocusZone('CALC_UNITS');
                        }}
                        className={`flex-1 h-8 px-2.5 font-mono text-[10px] font-bold uppercase whitespace-nowrap cursor-pointer transition-colors ${
                          idx > 0 ? `border-l ${borderCol}` : ''
                        } ${
                          active
                            ? isDark
                              ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                              : 'bg-[#111111] text-white'
                            : isDark
                              ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                              : 'bg-white text-[#52525B] hover:bg-[#F4F4F5]'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeView === 'CONSUMOS' && (
                <input
                  type="text"
                  value={consumoResponsable}
                  onChange={(e) => setConsumoResponsable(e.target.value)}
                  placeholder="Responsable del consumo (opcional)..."
                  className={`w-full border px-3 py-1.5 text-xs outline-none shrink-0 ${borderCol} ${
                    isDark ? 'bg-[#0D0D0F] text-white' : 'bg-white text-black'
                  }`}
                />
              )}

              {activeView === 'MERMAS' && (
                <div className="space-y-1 shrink-0">
                  <div className={`font-mono text-[9px] tracking-[0.14em] uppercase ${microTxt}`}>
                    MOTIVO DE MERMA (BAJA)
                  </div>
                  <div className={`flex items-center border ${borderCol}`}>
                    {['Dañado', 'Vencido', 'Deteriorado'].map((mot, idx) => {
                      const active = mermaMotivo === mot;
                      return (
                        <button
                          key={mot}
                          type="button"
                          onClick={() => setMermaMotivo(mot)}
                          className={`flex-1 h-7 font-mono text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                            idx > 0 ? `border-l ${borderCol}` : ''
                          } ${
                            active
                              ? 'bg-rose-700 text-white'
                              : isDark
                                ? 'bg-[#121216] text-zinc-300 hover:bg-[#1C1C22]'
                                : 'bg-white text-[#52525B] hover:bg-[#F4F4F5]'
                          }`}
                        >
                          {mot}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Display Digital */}
              <div className={`border p-3 space-y-1 shrink-0 ${isDark ? 'bg-[#09090B] border-[#2E2E36]' : 'bg-[#111111] border-[#111111] text-white'}`}>
                <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                  <span>Ingreso en {selectedEq?.label}</span>
                  <span>{evalResult.partsCount > 1 ? `${evalResult.partsCount} sumandos` : 'Listo'}</span>
                </div>
                <div className="text-2xl font-mono font-extrabold tracking-tight text-right min-h-[32px] truncate text-white">
                  {expr || '0'}
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-zinc-800 font-mono text-xs">
                  <span className="text-emerald-400 font-bold">
                    = {calculatedPreview.baseQty} {calculatedPreview.baseUnit}
                  </span>
                  <span className="text-amber-300 font-extrabold">
                    ${calculatedPreview.total.toLocaleString('es-CO')} COP
                  </span>
                </div>
              </div>

              {/* Teclado 4x4 Retícula 1px */}
              <div className={`border-t border-l grid grid-cols-4 shrink-0 ${borderCol}`}>
                {[
                  { label: '7', val: '7', tone: 'NUM' },
                  { label: '8', val: '8', tone: 'NUM' },
                  { label: '9', val: '9', tone: 'NUM' },
                  { label: '⌫', val: 'BACK', tone: 'WARN' },
                  { label: '4', val: '4', tone: 'NUM' },
                  { label: '5', val: '5', tone: 'NUM' },
                  { label: '6', val: '6', tone: 'NUM' },
                  { label: '+', val: '+', tone: 'OP' },
                  { label: '1', val: '1', tone: 'NUM' },
                  { label: '2', val: '2', tone: 'NUM' },
                  { label: '3', val: '3', tone: 'NUM' },
                  { label: 'C', val: 'C', tone: 'CLR' },
                  { label: '0', val: '0', tone: 'NUM' },
                  { label: '00', val: '00', tone: 'NUM' },
                  { label: '.', val: '.', tone: 'NUM' },
                  { label: '+0.5', val: '+0.5', tone: 'OP' },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => appendKey(btn.val)}
                    className={`h-11 border-r border-b font-mono font-extrabold text-sm cursor-pointer active:opacity-75 flex items-center justify-center transition-colors ${borderCol} ${
                      btn.tone === 'WARN'
                        ? isDark
                          ? 'bg-amber-950/50 text-amber-300 hover:bg-amber-900/60'
                          : 'bg-[#F5EFE0] text-[#5E4A1E] hover:bg-[#EDE2C6]'
                        : btn.tone === 'CLR'
                          ? isDark
                            ? 'bg-rose-950/50 text-rose-300 hover:bg-rose-900/60'
                            : 'bg-[#FBECEE] text-[#9F1239] hover:bg-[#F5D6DC]'
                          : btn.tone === 'OP'
                            ? isDark
                              ? 'bg-blue-950/50 text-blue-300 hover:bg-blue-900/60'
                              : 'bg-[#EBF1FA] text-[#1D4ED8] hover:bg-[#DCE7F7]'
                            : isDark
                              ? 'bg-[#121216] text-zinc-100 hover:bg-[#1E1E24]'
                              : 'bg-white text-[#111111] hover:bg-[#F4F4F5]'
                    }`}
                  >
                    {btn.val === 'BACK' ? <Delete className="w-4 h-4" /> : btn.label}
                  </button>
                ))}
              </div>

              {/* Botón Anexar Medida al Lote */}
              <button
                ref={addPartialBtnRef}
                type="button"
                data-testid="costeo-add-partial-btn"
                onClick={handleAppendPartialToDraft}
                disabled={!evalResult.valid || calculatedPreview.baseQty <= 0}
                className={`w-full h-10 border font-mono text-[10.5px] font-bold tracking-[0.12em] uppercase flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0 transition-colors ${borderCol} ${
                  focusZone === 'CALC_ADD_PARTIAL' ? keyFocusRing : ''
                } ${
                  isDark
                    ? 'bg-[#18181D] hover:bg-[#23232A] text-zinc-100'
                    : 'bg-white hover:bg-[#F4F4F5] text-[#111111]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ANEXAR MEDIDA AL LISTADO</span>
              </button>

              {/* Botón Final: Agregar y Seguir */}
              <button
                ref={commitBtnRef}
                type="button"
                data-testid="costeo-commit-btn"
                disabled={saving || !canCommitNow}
                onClick={() => void handleCommitPosEntry()}
                className={`w-full h-12 font-mono font-black text-xs tracking-[0.14em] uppercase flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 shrink-0 transition-colors ${
                  focusZone === 'CALC_COMMIT' ? keyFocusRing : ''
                } bg-emerald-600 hover:bg-emerald-700 text-white`}
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    GUARDANDO LOTE...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>
                      {activeDraftPartials.length > 0
                        ? `AGREGAR Y SEGUIR (${activeDraftPartials.length + (calculatedPreview.baseQty > 0 ? 1 : 0)})`
                        : 'AGREGAR Y SEGUIR'}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </aside>
        )}
      </div>

      {/* Pie de Atajos Rápidos */}
      <footer className={`h-7 px-3 border-t font-mono text-[9.5px] tracking-[0.12em] uppercase flex items-center justify-between shrink-0 ${borderCol} ${microTxt}`}>
        <span className="truncate">
          ↑↓←→ NAVEGAR · ← BORDE IZQ PARALELO · SUPR QUITAR LOTE · ESPACIO CONTAR · F4 PARALELO · F5 TABLERO HOY · ESC VOLVER
        </span>
        <span className="hidden md:inline shrink-0">ZONA: {focusZone}</span>
      </footer>
    </div>
  );
}
