'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { MenuDelDiaStep } from '@/lib/menuDelDiaClassifier';
import { posFetch } from '@/lib/posApiClient';
import { loadElianaPosConfig, type ElianaPosConfig } from '@/lib/posConfig';
import { lanSyncSnapshot } from '@/lib/posHardwareBridge';
import type {
  ModoPrecioGrupo,
  PosCategoria,
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  ProductoVenta,
} from './types';

export interface PosGroupsAndMenuManagerProps {
  mode?: 'modal' | 'embedded';
  isOpen?: boolean;
  productos: ProductoVenta[];
  busy?: boolean;
  onClose?: () => void;
  onUpdateStep?: (
    updates: Array<{ producto_id: string; paso_menu_dia: MenuDelDiaStep | null; orden_menu_dia?: number }>
  ) => Promise<void>;
  onOptionsSynced?: (config: ElianaPosConfig) => void;
  categorias?: PosCategoria[];
  initialProductoId?: string | null;
  onGroupsUpdated?: () => Promise<void> | void;
  onDataChanged?: () => Promise<void> | void;
}

interface EditableOpcion {
  tempId: string;
  id?: string;
  producto_ref_id?: string | null;
  insumo_ref_id?: string | null;
  nombre: string;
  codigo_rapido: string;
  precio_adicional: number;
  disponible: boolean;
  orden: number;
}

interface EditableGrupo {
  tempId: string;
  id?: string;
  nombre: string;
  orden: number;
  obligatorio: boolean;
  min_selecciones: number;
  max_selecciones: number;
  es_paso_precio_principal: boolean;
  opciones: EditableOpcion[];
}

function makeTempId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function toEditableGrupos(grupos?: PosProductoGrupo[]): EditableGrupo[] {
  if (!Array.isArray(grupos) || grupos.length === 0) return [];
  return [...grupos]
    .sort((a, b) => Number(a.orden ?? 0) - Number(b.orden ?? 0))
    .map((g, gIdx) => ({
      tempId: g.id || makeTempId(`grp-${gIdx}`),
      id: g.id,
      nombre: g.nombre,
      orden: Number(g.orden ?? gIdx + 1),
      obligatorio: g.obligatorio !== false,
      min_selecciones: Math.max(0, Number(g.min_selecciones ?? (g.obligatorio !== false ? 1 : 0))),
      max_selecciones: Math.max(1, Number(g.max_selecciones ?? 1)),
      es_paso_precio_principal: Boolean(g.es_paso_precio_principal),
      opciones: [...(g.opciones || [])]
        .sort((a, b) => Number(a.orden ?? 0) - Number(b.orden ?? 0))
        .map((o: PosProductoGrupoOpcion, oIdx) => ({
          tempId: o.id || makeTempId(`opt-${gIdx}-${oIdx}`),
          id: o.id,
          producto_ref_id: o.producto_ref_id ?? null,
          insumo_ref_id: o.insumo_ref_id ?? null,
          nombre: o.nombre,
          codigo_rapido: o.codigo_rapido || '',
          precio_adicional: Math.max(0, Math.round(Number(o.precio_adicional ?? 0))),
          disponible: o.disponible !== false,
          orden: Number(o.orden ?? oIdx + 1),
        })),
    }));
}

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

export default function PosGroupsAndMenuManager({
  mode = 'embedded',
  isOpen = true,
  productos,
  busy = false,
  onClose,
  categorias,
  initialProductoId,
  onGroupsUpdated,
  onDataChanged,
}: PosGroupsAndMenuManagerProps) {
  const [localProductos, setLocalProductos] = useState<ProductoVenta[]>(productos);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [draftModoPrecio, setDraftModoPrecio] = useState<ModoPrecioGrupo>('PRECIO_PLATO_BASE');
  const [draftGrupos, setDraftGrupos] = useState<EditableGrupo[]>([]);
  const [activeCatTempId, setActiveCatTempId] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(null);

  // Popovers Nivel 1: Convertir plato existente o Crear nuevo grupo
  const [showConvertPanel, setShowConvertPanel] = useState(false);
  const [convertSearch, setConvertSearch] = useState('');
  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const [newGroupNombre, setNewGroupNombre] = useState('');
  const [newGroupCodigo, setNewGroupCodigo] = useState('');
  const [newGroupPrecio, setNewGroupPrecio] = useState('0');
  const [newGroupCategoria, setNewGroupCategoria] = useState('PLATOS');
  const [newGroupTarifa, setNewGroupTarifa] = useState<number>(8);
  const [newGroupModoPrecio, setNewGroupModoPrecio] = useState<ModoPrecioGrupo>('PRECIO_PLATO_BASE');

  // Nivel 2: Nueva categoría
  const [showNewCatInput, setShowNewCatInput] = useState(false);
  const [newCatNombre, setNewCatNombre] = useState('');

  // Nivel 3 Columna Izquierda: Carga rápida y pegado múltiple
  const [quickOptNombre, setQuickOptNombre] = useState('');
  const [quickOptCodigo, setQuickOptCodigo] = useState('');
  const [quickOptRecargo, setQuickOptRecargo] = useState('0');

  // Nivel 3 Columna Derecha: Buscador catálogo
  const [catalogSearch, setCatalogSearch] = useState('');

  useEffect(() => {
    setLocalProductos(productos);
  }, [productos]);

  const groupProducts = useMemo(() => {
    return localProductos
      .filter((p) => Boolean(p.es_grupo_menu_dia) || Boolean(p.es_compuesto))
      .sort((a, b) => {
        if (a.es_grupo_menu_dia && !b.es_grupo_menu_dia) return -1;
        if (!a.es_grupo_menu_dia && b.es_grupo_menu_dia) return 1;
        return a.nombre.localeCompare(b.nombre, 'es');
      });
  }, [localProductos]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(['PLATOS']);
    if (Array.isArray(categorias)) {
      for (const c of categorias) {
        if (c?.nombre) set.add(c.nombre);
      }
    }
    for (const p of localProductos) {
      if (p.categoria) set.add(p.categoria);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [categorias, localProductos]);

  const loadProductIntoDraft = useCallback((prod: ProductoVenta | null) => {
    if (!prod) {
      setSelectedProductId(null);
      setDraftModoPrecio('PRECIO_PLATO_BASE');
      setDraftGrupos([]);
      setActiveCatTempId(null);
      setIsDirty(false);
      return;
    }
    const editable = toEditableGrupos(prod.grupos_compuesto);
    setSelectedProductId(prod.id);
    setDraftModoPrecio(
      prod.modo_precio || (prod.es_grupo_menu_dia ? 'PRECIO_OPCION_PRINCIPAL' : 'PRECIO_PLATO_BASE')
    );
    setDraftGrupos(editable);
    setActiveCatTempId(editable[0]?.tempId ?? null);
    setIsDirty(false);
    setShowNewCatInput(false);
    setNewCatNombre('');
    setQuickOptNombre('');
    setQuickOptCodigo('');
    setQuickOptRecargo('0');
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setShowConvertPanel(false);
    setShowCreatePanel(false);
    setConvertSearch('');
    setCatalogSearch('');

    const targetFromProp = initialProductoId
      ? localProductos.find((p) => p.id === initialProductoId) || null
      : null;

    if (targetFromProp && (targetFromProp.es_compuesto || targetFromProp.es_grupo_menu_dia)) {
      loadProductIntoDraft(targetFromProp);
      return;
    }

    if (targetFromProp && !targetFromProp.es_compuesto && !targetFromProp.es_grupo_menu_dia) {
      // Pre-abre el buscador de conversión apuntando al plato seleccionado
      setShowConvertPanel(true);
      setConvertSearch(targetFromProp.codigo || targetFromProp.nombre);
    }

    const firstGroup = groupProducts[0] ?? null;
    loadProductIntoDraft(firstGroup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialProductoId]);

  const activeProduct = useMemo(
    () => groupProducts.find((p) => p.id === selectedProductId) ?? null,
    [groupProducts, selectedProductId]
  );

  const activeGrupo = useMemo(
    () => draftGrupos.find((g) => g.tempId === activeCatTempId) ?? draftGrupos[0] ?? null,
    [draftGrupos, activeCatTempId]
  );

  const convertibleCandidates = useMemo(() => {
    const q = convertSearch.trim().toLowerCase();
    return localProductos
      .filter((p) => !p.es_compuesto && !p.es_grupo_menu_dia)
      .filter(
        (p) =>
          !q ||
          p.nombre.toLowerCase().includes(q) ||
          (p.codigo || '').toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [localProductos, convertSearch]);

  const catalogCandidates = useMemo(() => {
    if (!activeGrupo) return [];
    const q = catalogSearch.trim().toLowerCase();
    const existingRefIds = new Set(
      activeGrupo.opciones.map((o) => o.producto_ref_id).filter((id): id is string => Boolean(id))
    );
    const existingNames = new Set(activeGrupo.opciones.map((o) => o.nombre.toLowerCase()));

    return localProductos
      .filter((p) => !p.es_grupo_menu_dia && p.id !== activeProduct?.id)
      .filter((p) => !existingRefIds.has(p.id) && !existingNames.has(p.nombre.toLowerCase()))
      .filter(
        (p) =>
          !q ||
          p.nombre.toLowerCase().includes(q) ||
          (p.codigo || '').toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [localProductos, activeGrupo, activeProduct, catalogSearch]);

  async function refreshCatalogAndSync(selectIdAfter?: string): Promise<void> {
    try {
      const res = await posFetch('/api/pos?scope=full', { cache: 'no-store', timeoutMs: 8000 });
      const parsed = await parseJsonSafe<{
        success?: boolean;
        productos?: ProductoVenta[];
      }>(res);
      if (res.ok && parsed.ok && parsed.data?.success) {
        if (Array.isArray(parsed.data.productos)) {
          setLocalProductos(parsed.data.productos);
          if (selectIdAfter) {
            const refreshed = parsed.data.productos.find((p) => p.id === selectIdAfter) || null;
            if (refreshed) {
              loadProductIntoDraft(refreshed);
            }
          }
        }
        const cfg = loadElianaPosConfig();
        void lanSyncSnapshot(cfg.ipCajaPrincipal || '127.0.0.1:4545', parsed.data);
      }
    } catch {
      // Mantiene estado local si falla refresh secundario
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eliana-grupos-updated'));
      window.dispatchEvent(new Event('eliana-principios-updated'));
    }
    await onGroupsUpdated?.();
    await onDataChanged?.();
  }

  function handleSelectGroupChip(prod: ProductoVenta): void {
    if (prod.id === selectedProductId) return;
    if (isDirty && !window.confirm('Tienes cambios sin guardar en este grupo. ¿Descartarlos y cambiar?')) {
      return;
    }
    setFeedback(null);
    loadProductIntoDraft(prod);
  }

  async function handleConvertDishToGroup(dish: ProductoVenta): Promise<void> {
    if (isDirty && !window.confirm('Tienes cambios sin guardar en el grupo actual. ¿Continuar?')) {
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CONVERTIR_O_REVERTIR_GRUPO',
          producto_id: dish.id,
          es_compuesto: true,
          modo_precio: 'PRECIO_PLATO_BASE',
        }),
        timeoutMs: 4000,
      });
      const parsed = await parseJsonSafe<{ success?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.success) {
        throw new Error(parsed.data?.error || `Error convirtiendo "${dish.nombre}" en grupo.`);
      }
      setShowConvertPanel(false);
      setConvertSearch('');
      await refreshCatalogAndSync(dish.id);
      setFeedback({
        type: 'ok',
        text: `"${dish.nombre}" convertido a grupo conservando su código (${dish.codigo}) y precio (${formatMoney(dish.precio_total)}).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo convertir el plato en grupo.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRevertGroup(): Promise<void> {
    if (!activeProduct || activeProduct.es_grupo_menu_dia) return;
    if (
      !window.confirm(
        `¿Revertir "${activeProduct.nombre}" a plato sencillo? El plato permanecerá intacto en el catálogo.`
      )
    ) {
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CONVERTIR_O_REVERTIR_GRUPO',
          producto_id: activeProduct.id,
          es_compuesto: false,
        }),
        timeoutMs: 4000,
      });
      const parsed = await parseJsonSafe<{ success?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.success) {
        throw new Error(parsed.data?.error || 'No se pudo revertir el grupo.');
      }
      const fallback = groupProducts.find((g) => g.id !== activeProduct.id) ?? null;
      await refreshCatalogAndSync(fallback?.id);
      if (!fallback) {
        loadProductIntoDraft(null);
      }
      setFeedback({
        type: 'ok',
        text: `"${activeProduct.nombre}" revertido a plato sencillo sin alterar su precio ni código.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error revirtiendo grupo.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateNewGroup(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const nombre = normalizeText(newGroupNombre);
    const codigo = normalizeText(newGroupCodigo);
    const precio_total = Math.max(0, Math.round(Number(newGroupPrecio) || 0));
    if (!nombre || !codigo) {
      setFeedback({ type: 'err', text: 'Nombre y código son obligatorios para crear un grupo.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GUARDAR_GRUPO_CONFIGURABLE',
          crear_nuevo: {
            nombre,
            codigo,
            precio_total,
            categoria: newGroupCategoria || 'PLATOS',
            tarifa_impoconsumo: newGroupTarifa,
          },
          es_compuesto: true,
          es_grupo_menu_dia: false,
          modo_precio: newGroupModoPrecio,
          grupos: [],
        }),
        timeoutMs: 4000,
      });
      const parsed = await parseJsonSafe<{
        success?: boolean;
        producto_id?: string;
        error?: string;
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.success || !parsed.data.producto_id) {
        throw new Error(parsed.data?.error || 'Error creando el nuevo grupo.');
      }
      setShowCreatePanel(false);
      setNewGroupNombre('');
      setNewGroupCodigo('');
      setNewGroupPrecio('0');
      await refreshCatalogAndSync(parsed.data.producto_id);
      setFeedback({ type: 'ok', text: `Grupo "${nombre}" creado. Ahora agrega sus categorías y opciones.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error creando grupo.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveActiveGroup(): Promise<void> {
    if (!activeProduct) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payloadGrupos = draftGrupos
        .map((g, gIdx) => ({
          nombre: normalizeText(g.nombre),
          orden: gIdx + 1,
          obligatorio: g.obligatorio,
          min_selecciones: g.obligatorio ? Math.max(1, g.min_selecciones) : 0,
          max_selecciones: Math.max(1, g.max_selecciones),
          es_paso_precio_principal:
            draftModoPrecio === 'PRECIO_OPCION_PRINCIPAL' ? Boolean(g.es_paso_precio_principal) : false,
          opciones: g.opciones
            .map((o, oIdx) => ({
              producto_ref_id: o.producto_ref_id ?? null,
              insumo_ref_id: o.insumo_ref_id ?? null,
              nombre: normalizeText(o.nombre),
              codigo_rapido: normalizeText(o.codigo_rapido) || null,
              precio_adicional: Math.max(0, Math.round(Number(o.precio_adicional) || 0)),
              disponible: o.disponible,
              orden: oIdx + 1,
            }))
            .filter((o) => o.nombre.length > 0),
        }))
        .filter((g) => g.nombre.length > 0);

      const res = await posFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GUARDAR_GRUPO_CONFIGURABLE',
          producto_id: activeProduct.id,
          es_compuesto: true,
          es_grupo_menu_dia: Boolean(activeProduct.es_grupo_menu_dia),
          modo_precio: draftModoPrecio,
          grupos: payloadGrupos,
        }),
        timeoutMs: 4000,
      });
      const parsed = await parseJsonSafe<{
        success?: boolean;
        producto_id?: string;
        error?: string;
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.success) {
        throw new Error(parsed.data?.error || 'Error guardando configuración del grupo.');
      }

      setIsDirty(false);
      await refreshCatalogAndSync(activeProduct.id);
      setFeedback({
        type: 'ok',
        text: `Configuración de "${activeProduct.nombre}" guardada y sincronizada con Caja y Comandero.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando cambios del grupo.',
      });
    } finally {
      setSaving(false);
    }
  }

  // ---- Operaciones de Nivel 2 (Categorías) ----
  function handleAddCategory(): void {
    const clean = normalizeText(newCatNombre);
    if (!clean) return;
    if (draftGrupos.some((g) => g.nombre.toLowerCase() === clean.toLowerCase())) {
      setFeedback({ type: 'err', text: `La categoría "${clean}" ya existe en este grupo.` });
      return;
    }
    const created: EditableGrupo = {
      tempId: makeTempId('cat'),
      nombre: clean,
      orden: draftGrupos.length + 1,
      obligatorio: true,
      min_selecciones: 1,
      max_selecciones: 1,
      es_paso_precio_principal: draftModoPrecio === 'PRECIO_OPCION_PRINCIPAL' && draftGrupos.length === 0,
      opciones: [],
    };
    setDraftGrupos((prev) => [...prev, created]);
    setActiveCatTempId(created.tempId);
    setNewCatNombre('');
    setShowNewCatInput(false);
    setIsDirty(true);
    setFeedback(null);
  }

  function updateActiveGrupo(updater: (g: EditableGrupo) => EditableGrupo): void {
    if (!activeGrupo) return;
    setDraftGrupos((prev) =>
      prev.map((g) => (g.tempId === activeGrupo.tempId ? updater(g) : g))
    );
    setIsDirty(true);
  }

  function handleMoveCategory(dir: -1 | 1): void {
    if (!activeGrupo) return;
    const idx = draftGrupos.findIndex((g) => g.tempId === activeGrupo.tempId);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= draftGrupos.length) return;
    const copy = [...draftGrupos];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    setDraftGrupos(copy.map((g, i) => ({ ...g, orden: i + 1 })));
    setIsDirty(true);
  }

  function handleDeleteCategory(): void {
    if (!activeGrupo) return;
    if (
      activeGrupo.opciones.length > 0 &&
      !window.confirm(`¿Eliminar la categoría "${activeGrupo.nombre}" y sus ${activeGrupo.opciones.length} opciones?`)
    ) {
      return;
    }
    const remaining = draftGrupos
      .filter((g) => g.tempId !== activeGrupo.tempId)
      .map((g, i) => ({ ...g, orden: i + 1 }));
    setDraftGrupos(remaining);
    setActiveCatTempId(remaining[0]?.tempId ?? null);
    setIsDirty(true);
  }

  function handleSetPrincipalCategory(checked: boolean): void {
    if (!activeGrupo) return;
    setDraftGrupos((prev) =>
      prev.map((g) => ({
        ...g,
        es_paso_precio_principal: g.tempId === activeGrupo.tempId ? checked : checked ? false : g.es_paso_precio_principal,
      }))
    );
    setIsDirty(true);
  }

  // ---- Operaciones de Nivel 3 (Opciones) ----
  function appendOptionsToActiveCategory(
    items: Array<{
      nombre: string;
      codigo_rapido?: string | null;
      precio_adicional?: number;
      producto_ref_id?: string | null;
    }>
  ): { added: number; skippedDuplicates: number } {
    if (!activeGrupo) return { added: 0, skippedDuplicates: 0 };
    const existingKeys = new Set(activeGrupo.opciones.map((o) => normalizeText(o.nombre).toLowerCase()));
    const toAppend: EditableOpcion[] = [];
    let skippedDuplicates = 0;

    for (const raw of items) {
      const cleanName = normalizeText(raw.nombre);
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (existingKeys.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      existingKeys.add(key);
      toAppend.push({
        tempId: makeTempId('opt'),
        producto_ref_id: raw.producto_ref_id ?? null,
        insumo_ref_id: null,
        nombre: cleanName,
        codigo_rapido: normalizeText(raw.codigo_rapido || ''),
        precio_adicional: Math.max(0, Math.round(Number(raw.precio_adicional ?? 0) || 0)),
        disponible: true,
        orden: activeGrupo.opciones.length + toAppend.length + 1,
      });
    }

    if (toAppend.length > 0) {
      updateActiveGrupo((g) => ({
        ...g,
        opciones: [...g.opciones, ...toAppend],
      }));
    }
    return { added: toAppend.length, skippedDuplicates };
  }

  function handleQuickAddSingle(): void {
    const clean = normalizeText(quickOptNombre);
    if (!clean || !activeGrupo) return;
    const recargo = Math.max(0, Math.round(Number(quickOptRecargo) || 0));
    const { added, skippedDuplicates } = appendOptionsToActiveCategory([
      {
        nombre: clean,
        codigo_rapido: quickOptCodigo,
        precio_adicional: recargo,
      },
    ]);
    if (added === 0 && skippedDuplicates > 0) {
      setFeedback({ type: 'err', text: `"${clean}" ya existe en ${activeGrupo.nombre}.` });
      return;
    }
    setQuickOptNombre('');
    setQuickOptCodigo('');
    setQuickOptRecargo('0');
    setFeedback(null);
  }

  function handleQuickPaste(e: React.ClipboardEvent<HTMLInputElement>): void {
    if (!activeGrupo) return;
    const raw = e.clipboardData.getData('text');
    if (!/[\r\n,]/.test(raw)) return;

    e.preventDefault();
    const parts = raw
      .split(/[\r\n,]+/)
      .map((s) => normalizeText(s))
      .filter(Boolean);
    if (parts.length === 0) return;

    const recargo = Math.max(0, Math.round(Number(quickOptRecargo) || 0));
    const { added, skippedDuplicates } = appendOptionsToActiveCategory(
      parts.map((nombre) => ({ nombre, precio_adicional: recargo }))
    );

    if (added > 0) {
      setQuickOptNombre('');
      setFeedback({
        type: 'ok',
        text:
          skippedDuplicates > 0
            ? `Pegado múltiple: ${added} opciones agregadas (${skippedDuplicates} duplicadas omitidas).`
            : `Pegado múltiple: ${added} opciones agregadas a ${activeGrupo.nombre}.`,
      });
    } else {
      setFeedback({
        type: 'info',
        text: `Todas las opciones pegadas (${skippedDuplicates}) ya existían en ${activeGrupo.nombre}.`,
      });
    }
  }

  function handleMoveOption(optTempId: string, dir: -1 | 1): void {
    if (!activeGrupo) return;
    const idx = activeGrupo.opciones.findIndex((o) => o.tempId === optTempId);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= activeGrupo.opciones.length) return;
    const copy = [...activeGrupo.opciones];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    updateActiveGrupo((g) => ({
      ...g,
      opciones: copy.map((o, i) => ({ ...o, orden: i + 1 })),
    }));
  }

  if (mode === 'modal' && !isOpen) return null;

  const panelContent = (
    <div
      className={
        mode === 'modal'
          ? 'bg-white rounded-xl border border-zinc-300 shadow-2xl max-w-5xl w-full h-[90dvh] flex flex-col overflow-hidden'
          : 'bg-white rounded-xl border border-slate-200 shadow-2xs w-full min-h-[560px] max-h-[calc(100vh-220px)] flex flex-col overflow-hidden'
      }
    >
        {/* Header */}
        <div className="px-5 py-3 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base text-zinc-900 truncate">
                Configurador de Menús y Grupos (3 Niveles)
              </h3>
              <p className="text-[11px] text-zinc-500 truncate">
                Nivel 1: Plato / Grupo · Nivel 2: Categorías · Nivel 3: Opciones (sincronizado con Caja y Comandero).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeProduct && (
              <button
                type="button"
                disabled={busy || saving}
                onClick={() => void handleSaveActiveGroup()}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  isDirty
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-white'
                } disabled:opacity-50`}
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Guardando...' : isDirty ? 'Guardar Cambios *' : 'Guardar Cambios'}
              </button>
            )}
            {mode === 'modal' && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-zinc-500 hover:text-zinc-800 cursor-pointer"
                title="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Nivel 1: Selector de Grupo / Plato */}
        {typeof navigator !== 'undefined' && navigator.onLine === false && (
          <div className="px-4 py-2 border-b border-amber-300 bg-amber-50 text-xs font-semibold text-amber-950 shrink-0">
            Sin conexión al servidor: puedes seguir editando el borrador, pero guardar cambios de grupos requiere conexión.
          </div>
        )}
        <div className="px-4 py-2.5 border-b border-zinc-200 bg-white flex flex-col gap-2 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1 min-w-0">
              {groupProducts.length === 0 ? (
                <span className="text-xs text-zinc-400">No hay grupos configurados aún.</span>
              ) : (
                groupProducts.map((gp) => {
                  const selected = gp.id === activeProduct?.id;
                  return (
                    <button
                      key={gp.id}
                      type="button"
                      onClick={() => handleSelectGroupChip(gp)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border shrink-0 flex items-center gap-1.5 cursor-pointer transition ${
                        selected
                          ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                          : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-800 border-zinc-200'
                      }`}
                    >
                      {gp.es_grupo_menu_dia && <Utensils className="w-3.5 h-3.5 text-amber-400" />}
                      <span>{gp.nombre}</span>
                      {!gp.es_grupo_menu_dia && (
                        <span className={`text-[10px] font-mono ${selected ? 'text-zinc-300' : 'text-zinc-500'}`}>
                          {gp.codigo} · {formatMoney(gp.precio_total)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy || saving}
                onClick={() => {
                  setShowConvertPanel((v) => !v);
                  setShowCreatePanel(false);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Convertir plato en grupo
              </button>
              <button
                type="button"
                disabled={busy || saving}
                onClick={() => {
                  setShowCreatePanel((v) => !v);
                  setShowConvertPanel(false);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Crear nuevo grupo
              </button>
            </div>
          </div>

          {/* Barra modo de precio y revertir */}
          {activeProduct && (
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-zinc-100 text-[11px]">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-zinc-600">Modo de precio:</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftModoPrecio('PRECIO_PLATO_BASE');
                    setIsDirty(true);
                  }}
                  className={`px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                    draftModoPrecio === 'PRECIO_PLATO_BASE'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                  }`}
                >
                  Precio del plato base ({formatMoney(activeProduct.precio_total)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraftModoPrecio('PRECIO_OPCION_PRINCIPAL');
                    setDraftGrupos((prev) => {
                      if (prev.length > 0 && !prev.some((g) => g.es_paso_precio_principal)) {
                        return prev.map((g, i) => ({ ...g, es_paso_precio_principal: i === 0 }));
                      }
                      return prev;
                    });
                    setIsDirty(true);
                  }}
                  className={`px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                    draftModoPrecio === 'PRECIO_OPCION_PRINCIPAL'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                  }`}
                >
                  Precio según opción principal + recargos
                </button>
              </div>

              {!activeProduct.es_grupo_menu_dia && (
                <button
                  type="button"
                  disabled={busy || saving}
                  onClick={() => void handleRevertGroup()}
                  className="px-2.5 py-1 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Revertir / Desactivar grupo
                </button>
              )}
            </div>
          )}

          {/* Popover inline: Convertir plato existente en grupo */}
          {showConvertPanel && (
            <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-blue-950">
                  Convertir plato existente en grupo (conserva ID, código y precio base intactos)
                </div>
                <button
                  type="button"
                  onClick={() => setShowConvertPanel(false)}
                  className="text-blue-800 hover:text-blue-950 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={convertSearch}
                  onChange={(e) => setConvertSearch(e.target.value)}
                  placeholder="Buscar plato por código o nombre (ej. 104 o Bandeja sola)..."
                  className="w-full pl-8 pr-3 py-1.5 border border-blue-200 rounded-md text-xs bg-white outline-none focus:border-blue-600"
                />
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-blue-100 bg-white rounded-md border border-blue-100">
                {convertibleCandidates.length === 0 ? (
                  <div className="p-2.5 text-center text-[11px] text-zinc-400">
                    No se encontraron platos sencillos que coincidan.
                  </div>
                ) : (
                  convertibleCandidates.map((dish) => (
                    <div key={dish.id} className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-zinc-900">{dish.nombre}</span>{' '}
                        <span className="text-[10px] font-mono text-zinc-500">
                          Cód: {dish.codigo} · {formatMoney(dish.precio_total)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleConvertDishToGroup(dish)}
                        className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        Convertir
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Panel inline: Crear nuevo grupo */}
          {showCreatePanel && (
            <form
              onSubmit={(e) => void handleCreateNewGroup(e)}
              className="p-2.5 rounded-lg border border-amber-200 bg-amber-50/70 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-950">Crear nuevo plato/grupo compuesto</span>
                <button
                  type="button"
                  onClick={() => setShowCreatePanel(false)}
                  className="text-amber-800 hover:text-amber-950 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={newGroupNombre}
                  onChange={(e) => setNewGroupNombre(e.target.value)}
                  placeholder="Nombre (ej. Picada)"
                  className="col-span-2 px-2.5 py-1.5 border border-amber-200 rounded-md bg-white outline-none focus:border-amber-600"
                />
                <input
                  type="text"
                  required
                  value={newGroupCodigo}
                  onChange={(e) => setNewGroupCodigo(e.target.value)}
                  placeholder="Código (ej. 205)"
                  className="px-2.5 py-1.5 border border-amber-200 rounded-md bg-white font-mono outline-none focus:border-amber-600"
                />
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={newGroupPrecio}
                  onChange={(e) => setNewGroupPrecio(e.target.value)}
                  placeholder="Precio base"
                  className="px-2.5 py-1.5 border border-amber-200 rounded-md bg-white font-mono text-right outline-none focus:border-amber-600"
                />
                <select
                  value={newGroupCategoria}
                  onChange={(e) => setNewGroupCategoria(e.target.value)}
                  className="px-2 py-1.5 border border-amber-200 rounded-md bg-white outline-none"
                >
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  <select
                    value={newGroupTarifa}
                    onChange={(e) => setNewGroupTarifa(Number(e.target.value))}
                    className="flex-1 px-2 py-1.5 border border-amber-200 rounded-md bg-white outline-none"
                  >
                    <option value={8}>INC 8%</option>
                    <option value={0}>Excluido 0%</option>
                  </select>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-3 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white font-bold cursor-pointer shrink-0"
                  >
                    Crear
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-amber-900">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="radio"
                    checked={newGroupModoPrecio === 'PRECIO_PLATO_BASE'}
                    onChange={() => setNewGroupModoPrecio('PRECIO_PLATO_BASE')}
                  />
                  Precio del plato base
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="radio"
                    checked={newGroupModoPrecio === 'PRECIO_OPCION_PRINCIPAL'}
                    onChange={() => setNewGroupModoPrecio('PRECIO_OPCION_PRINCIPAL')}
                  />
                  Precio según opción principal
                </label>
              </div>
            </form>
          )}
        </div>

        {/* Feedback banner */}
        {feedback && (
          <div
            className={`px-4 py-1.5 border-b text-xs flex items-center justify-between gap-2 shrink-0 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'err'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Nivel 2: Tabs de Categorías */}
        {activeProduct && (
          <div className="border-b border-zinc-200 bg-zinc-50/70 shrink-0">
            <div className="px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
              {draftGrupos.map((g, idx) => {
                const isCatActive = activeGrupo?.tempId === g.tempId;
                return (
                  <button
                    key={g.tempId}
                    type="button"
                    onClick={() => setActiveCatTempId(g.tempId)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border shrink-0 flex items-center gap-1.5 cursor-pointer transition ${
                      isCatActive
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white hover:bg-zinc-100 text-zinc-800 border-zinc-200'
                    }`}
                  >
                    <span>
                      {idx + 1}. {g.nombre} ({g.opciones.length})
                    </span>
                    {g.es_paso_precio_principal && draftModoPrecio === 'PRECIO_OPCION_PRINCIPAL' && (
                      <span
                        className={`px-1 py-0.5 rounded text-[9px] font-extrabold ${
                          isCatActive ? 'bg-blue-800 text-blue-100' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        PRECIO BASE
                      </span>
                    )}
                  </button>
                );
              })}

              {showNewCatInput ? (
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    type="text"
                    autoFocus
                    value={newCatNombre}
                    onChange={(e) => setNewCatNombre(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCategory();
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setShowNewCatInput(false);
                      }
                    }}
                    placeholder="Nombre categoría..."
                    className="w-36 px-2 py-1 border border-blue-300 rounded-md text-xs bg-white outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddCategory}
                    className="px-2 py-1 rounded-md bg-blue-600 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Agregar
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewCatInput(false)}
                    className="p-1 text-zinc-500 hover:text-zinc-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowNewCatInput(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-dashed border-zinc-300 hover:border-blue-400 hover:bg-blue-50 text-zinc-700 text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Nueva categoría
                </button>
              )}
            </div>

            {activeGrupo && (
              <div className="px-4 py-1.5 border-t border-zinc-200/80 bg-white flex items-center justify-between gap-2 flex-wrap text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-zinc-500">Categoría:</span>
                  <input
                    type="text"
                    value={activeGrupo.nombre}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateActiveGrupo((g) => ({ ...g, nombre: val }));
                    }}
                    className="px-2 py-1 border border-zinc-300 rounded-md text-xs font-bold text-zinc-900 bg-white w-44 outline-none focus:border-blue-600"
                  />
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeGrupo.obligatorio}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateActiveGrupo((g) => ({
                          ...g,
                          obligatorio: checked,
                          min_selecciones: checked ? 1 : 0,
                        }));
                      }}
                    />
                    Obligatorio
                  </label>
                  {draftModoPrecio === 'PRECIO_OPCION_PRINCIPAL' && (
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeGrupo.es_paso_precio_principal}
                        onChange={(e) => handleSetPrincipalCategory(e.target.checked)}
                      />
                      Define precio principal
                    </label>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={draftGrupos.findIndex((g) => g.tempId === activeGrupo.tempId) <= 0}
                    onClick={() => handleMoveCategory(-1)}
                    title="Mover categoría a la izquierda"
                    className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={draftGrupos.findIndex((g) => g.tempId === activeGrupo.tempId) >= draftGrupos.length - 1}
                    onClick={() => handleMoveCategory(1)}
                    title="Mover categoría a la derecha"
                    className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteCategory}
                    title="Eliminar categoría"
                    className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Nivel 3: Cuerpo de 2 Columnas con scroll independiente */}
        {!activeProduct || !activeGrupo ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 text-center text-zinc-500 gap-2">
            <Layers className="w-8 h-8 text-zinc-300" />
            <div className="text-sm font-bold text-zinc-700">
              {!activeProduct
                ? 'Selecciona o crea un grupo arriba para comenzar.'
                : `El grupo "${activeProduct.nombre}" aún no tiene categorías.`}
            </div>
            {activeProduct && (
              <button
                type="button"
                onClick={() => setShowNewCatInput(true)}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Crear primera categoría (ej. PROTEÍNAS)
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 flex-1 min-h-0 overflow-hidden divide-y md:divide-y-0 md:divide-x divide-zinc-200">
            {/* Columna Izquierda: Carga rápida, pegado múltiple y lista de opciones */}
            <div className="flex flex-col min-h-0 overflow-hidden bg-zinc-50/40">
              <div className="px-4 py-2 bg-zinc-50 border-b border-zinc-200 shrink-0">
                <div className="text-xs font-bold text-zinc-800">
                  Opciones en {activeGrupo.nombre} ({activeGrupo.opciones.length})
                </div>
                <div className="text-[10px] text-zinc-500">
                  Tip: pega una lista separada por saltos de línea o comas para cargar múltiples opciones al instante.
                </div>
              </div>

              <div className="p-2.5 border-b border-zinc-200 bg-white flex items-center gap-1.5 shrink-0">
                <input
                  type="text"
                  value={quickOptNombre}
                  onChange={(e) => setQuickOptNombre(e.target.value)}
                  onPaste={handleQuickPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickAddSingle();
                    }
                  }}
                  placeholder="Nueva opción o pega lista..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 border border-zinc-300 rounded-md text-xs bg-white outline-none focus:border-blue-600"
                />
                <input
                  type="text"
                  value={quickOptCodigo}
                  onChange={(e) => setQuickOptCodigo(e.target.value)}
                  placeholder="Cód."
                  title="Código rápido opcional"
                  className="w-16 px-2 py-1.5 border border-zinc-300 rounded-md text-xs font-mono bg-white outline-none focus:border-blue-600"
                />
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={quickOptRecargo}
                  onChange={(e) => setQuickOptRecargo(e.target.value)}
                  title="Recargo adicional (COP)"
                  placeholder="+$"
                  className="w-20 px-2 py-1.5 border border-zinc-300 rounded-md text-xs font-mono text-right bg-white outline-none focus:border-blue-600"
                />
                <button
                  type="button"
                  disabled={!normalizeText(quickOptNombre)}
                  onClick={handleQuickAddSingle}
                  className="px-2.5 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" /> Agregar
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
                {activeGrupo.opciones.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-400">
                    Sin opciones aún. Agrega manualmente, pega una lista o vincula productos desde la derecha.
                  </div>
                ) : (
                  activeGrupo.opciones.map((opt, oIdx) => (
                    <div
                      key={opt.tempId}
                      className={`px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-zinc-50 ${
                        !opt.disponible ? 'opacity-60 bg-zinc-50/80' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-zinc-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{opt.nombre}</span>
                          {opt.producto_ref_id && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[9px] font-bold shrink-0">
                              CATÁLOGO
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-500 flex items-center gap-1.5 mt-0.5">
                          <span>#{oIdx + 1}</span>
                          {opt.precio_adicional > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-mono font-bold">
                              +{formatMoney(opt.precio_adicional)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={oIdx === 0}
                          title="Subir"
                          onClick={() => handleMoveOption(opt.tempId, -1)}
                          className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={oIdx === activeGrupo.opciones.length - 1}
                          title="Bajar"
                          onClick={() => handleMoveOption(opt.tempId, 1)}
                          className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <input
                          type="text"
                          value={opt.codigo_rapido}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateActiveGrupo((g) => ({
                              ...g,
                              opciones: g.opciones.map((item) =>
                                item.tempId === opt.tempId ? { ...item, codigo_rapido: val } : item
                              ),
                            }));
                          }}
                          placeholder="Cód."
                          title="Código rápido"
                          className="w-14 px-1.5 py-1 border border-zinc-200 rounded text-[11px] font-mono bg-white"
                        />
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={opt.precio_adicional}
                          onChange={(e) => {
                            const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                            updateActiveGrupo((g) => ({
                              ...g,
                              opciones: g.opciones.map((item) =>
                                item.tempId === opt.tempId ? { ...item, precio_adicional: val } : item
                              ),
                            }));
                          }}
                          title="Recargo adicional (COP)"
                          className="w-20 px-1.5 py-1 border border-zinc-200 rounded text-[11px] font-mono text-right bg-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveGrupo((g) => ({
                              ...g,
                              opciones: g.opciones.map((item) =>
                                item.tempId === opt.tempId ? { ...item, disponible: !item.disponible } : item
                              ),
                            }))
                          }
                          title={opt.disponible ? 'Ocultar opción' : 'Activar opción'}
                          className={`px-2 py-1 rounded text-[10px] font-bold border cursor-pointer ${
                            opt.disponible
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-zinc-100 border-zinc-300 text-zinc-500'
                          }`}
                        >
                          {opt.disponible ? 'Activo' : 'Oculto'}
                        </button>
                        <button
                          type="button"
                          title="Eliminar opción"
                          onClick={() =>
                            updateActiveGrupo((g) => ({
                              ...g,
                              opciones: g.opciones
                                .filter((item) => item.tempId !== opt.tempId)
                                .map((item, idx) => ({ ...item, orden: idx + 1 })),
                            }))
                          }
                          className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Columna Derecha: Buscador en vivo de productos_venta para vincular */}
            <div className="flex flex-col min-h-0 overflow-hidden bg-white">
              <div className="p-2.5 bg-zinc-50 border-b border-zinc-200 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder={`Vincular producto del catálogo a ${activeGrupo.nombre}...`}
                    className="w-full pl-8 pr-3 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-zinc-100">
                {catalogCandidates.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-400">
                    No hay productos disponibles para vincular con ese filtro.
                  </div>
                ) : (
                  catalogCandidates.map((p) => (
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
                        onClick={() => {
                          appendOptionsToActiveCategory([
                            {
                              nombre: p.nombre,
                              codigo_rapido: p.codigo || null,
                              producto_ref_id: p.id,
                              precio_adicional: 0,
                            },
                          ]);
                          setFeedback(null);
                        }}
                        className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Plus className="w-3 h-3" /> Agregar
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
  );

  if (mode === 'modal') {
    return (
      <div
        data-pos-modal="true"
        className="fixed inset-0 z-[10010] bg-zinc-950/55 flex items-center justify-center p-3 md:p-4"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onClose) {
            e.preventDefault();
            onClose();
          }
        }}
      >
        {panelContent}
      </div>
    );
  }

  return panelContent;
}
