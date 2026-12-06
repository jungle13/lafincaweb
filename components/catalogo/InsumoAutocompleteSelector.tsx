'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import type { InsumoCatalogoNormalizado } from '@/types/categorias';
import { formatMoney } from '@/lib/formatters';
import { posFetch } from '@/lib/posApiClient';

interface InsumoAutocompleteSelectorProps {
  value: string;
  insumoId?: string | null;
  catalogo: InsumoCatalogoNormalizado[];
  onSelect: (item: {
    insumo_id: string | null;
    nombre_insumo: string;
    unidad: string;
    costo_unitario: number;
    subcategoria_id: string | null;
    subcategoria_nombre: string | null;
  }) => void;
  onCatalogUpdated?: (newItem: InsumoCatalogoNormalizado) => void;
  defaultSubcategoriaId?: string | null;
  defaultSubcategoriaNombre?: string | null;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement>;
}

export default function InsumoAutocompleteSelector({
  value,
  catalogo,
  onSelect,
  onCatalogUpdated,
  defaultSubcategoriaId = null,
  defaultSubcategoriaNombre = null,
  placeholder = 'Buscar o crear insumo / concepto...',
  inputRef: externalRef,
}: InsumoAutocompleteSelectorProps) {
  const [query, setQuery] = useState(value || '');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const internalRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef || internalRef;

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalogo.slice(0, 25);
    return catalogo
      .filter(
        (c) =>
          c.nombre.toLowerCase().includes(q) ||
          (c.subcategoria_concepto && c.subcategoria_concepto.toLowerCase().includes(q)) ||
          (c.codigo && c.codigo.toLowerCase().includes(q))
      )
      .slice(0, 25);
  }, [catalogo, query]);

  const exactMatch = useMemo(
    () => catalogo.some((c) => c.nombre.trim().toLowerCase() === query.trim().toLowerCase()),
    [catalogo, query]
  );

  const pickItem = (c: InsumoCatalogoNormalizado) => {
    setQuery(c.nombre);
    onSelect({
      insumo_id: c.id,
      nombre_insumo: c.nombre,
      unidad: c.unidad_medida || 'Und',
      costo_unitario: Number(c.ultimo_costo_compra || c.costo_unitario_kg || 0),
      subcategoria_id: c.subcategoria_id || null,
      subcategoria_nombre: c.subcategoria_concepto || c.categoria || null,
    });
    setOpen(false);
  };

  const createInCatalog = async () => {
    const clean = query.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const res = await posFetch('/api/catalogo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: clean,
          subcategoria_id: defaultSubcategoriaId,
          subcategoria_concepto: defaultSubcategoriaNombre || 'Otros Insumos',
          categoria: defaultSubcategoriaNombre || 'Otros Insumos',
          unidad_medida: 'Und',
          tipo_item: 'INSUMO',
        }),
      });
      const json = await res.json();
      if (json?.data) {
        const created = json.data as InsumoCatalogoNormalizado;
        onCatalogUpdated?.(created);
        pickItem(created);
        return;
      }
    } catch {
      // fallback local
    } finally {
      setCreating(false);
    }
    onSelect({
      insumo_id: null,
      nombre_insumo: clean,
      unidad: 'Und',
      costo_unitario: 0,
      subcategoria_id: defaultSubcategoriaId,
      subcategoria_nombre: defaultSubcategoriaNombre,
    });
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const showCreate = query.trim().length > 1 && !exactMatch;
    const total = filtered.length + (showCreate ? 1 : 0);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (total > 0 ? (i + 1) % total : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (total > 0 ? (i - 1 + total) % total : 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (activeIdx < filtered.length && filtered[activeIdx]) {
        pickItem(filtered[activeIdx]);
      } else if (showCreate) {
        createInCatalog();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            onSelect({
              insumo_id: null,
              nombre_insumo: val,
              unidad: 'Und',
              costo_unitario: 0,
              subcategoria_id: defaultSubcategoriaId,
              subcategoria_nombre: defaultSubcategoriaNombre,
            });
            setOpen(true);
            setActiveIdx(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full h-8 pl-7 pr-2 text-[12.5px] font-medium bg-white border border-neutral-300 focus:border-neutral-900 focus:outline-none text-neutral-900 placeholder:text-neutral-400"
        />
      </div>

      {open && (filtered.length > 0 || (query.trim().length > 1 && !exactMatch)) && (
        <div className="absolute z-50 left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white border border-neutral-300 shadow-lg divide-y divide-neutral-100 min-w-[260px]">
          {filtered.map((c, idx) => (
            <button
              key={c.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                pickItem(c);
              }}
              className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between text-[12px] ${
                idx === activeIdx ? 'bg-neutral-900 text-white' : 'hover:bg-neutral-100 text-neutral-800'
              }`}
            >
              <div className="min-w-0 pr-2">
                <div className="font-semibold truncate">{c.nombre}</div>
                <div className={`text-[10px] truncate ${idx === activeIdx ? 'text-neutral-300' : 'text-neutral-500'}`}>
                  {c.subcategoria_concepto || c.categoria} · {c.unidad_medida}
                </div>
              </div>
              {Number(c.ultimo_costo_compra || c.costo_unitario_kg || 0) > 0 && (
                <span className={`text-[11px] font-mono shrink-0 ${idx === activeIdx ? 'text-emerald-300' : 'text-emerald-700'}`}>
                  {formatMoney(Number(c.ultimo_costo_compra || c.costo_unitario_kg))}
                </span>
              )}
            </button>
          ))}

          {query.trim().length > 1 && !exactMatch && (
            <button
              type="button"
              disabled={creating}
              onMouseDown={(e) => {
                e.preventDefault();
                createInCatalog();
              }}
              className={`w-full px-2.5 py-2 text-left flex items-center gap-1.5 text-[12px] font-semibold ${
                activeIdx === filtered.length
                  ? 'bg-emerald-700 text-white'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {creating ? 'Guardando en catálogo...' : `Agregar "${query.trim()}" al catálogo`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
