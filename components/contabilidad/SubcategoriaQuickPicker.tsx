'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Tag } from 'lucide-react';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';

interface SubcategoriaQuickPickerProps {
  valueId: string | null;
  valueNombre?: string | null;
  options: HierarchyFlatOption[];
  contextFilter?: 'FACTURA_PROVEEDOR' | 'POS' | 'ALL';
  onChange: (opt: HierarchyFlatOption) => void;
  className?: string;
}

export default function SubcategoriaQuickPicker({
  valueId,
  valueNombre,
  options,
  contextFilter = 'FACTURA_PROVEEDOR',
  onChange,
  className = '',
}: SubcategoriaQuickPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const scopedOptions = useMemo(() => {
    const activeOnly = options.filter((o) => o.activa !== false);
    if (contextFilter === 'FACTURA_PROVEEDOR') {
      return activeOnly.filter((o) => o.aplica_factura_proveedor);
    }
    if (contextFilter === 'POS') {
      return activeOnly.filter((o) => o.visible_en_pos);
    }
    return activeOnly;
  }, [options, contextFilter]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scopedOptions;
    return scopedOptions.filter(
      (o) =>
        o.subcategoria_nombre.toLowerCase().includes(q) ||
        o.categoria_principal_nombre.toLowerCase().includes(q)
    );
  }, [scopedOptions, query]);

  const selected = useMemo(
    () =>
      scopedOptions.find((o) => o.subcategoria_id === valueId) ||
      options.find((o) => o.subcategoria_id === valueId) ||
      null,
    [scopedOptions, options, valueId]
  );

  const handleOpen = () => {
    setOpen(true);
    setQuery('');
    setActiveIdx(0);
    setTimeout(() => searchRef.current?.focus(), 20);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      onChange(filtered[activeIdx]);
      setOpen(false);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={handleOpen}
        className="w-full h-8 px-2 text-left bg-white border border-neutral-300 hover:border-neutral-600 focus:border-neutral-900 focus:outline-none flex items-center justify-between gap-1.5 text-[12px]"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Tag className="w-3 h-3 text-neutral-400 shrink-0" />
          <span className="truncate font-medium text-neutral-800">
            {selected?.subcategoria_nombre || valueNombre || 'Elegir subcategoría...'}
          </span>
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
      </button>

      {open && (
        <div
          className="absolute z-50 left-0 mt-1 w-72 bg-white border border-neutral-300 shadow-xl"
          onKeyDown={handleKeyDown}
        >
          <div className="p-1.5 border-b border-neutral-200 bg-neutral-50">
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
              placeholder="Filtrar subcategoría..."
              className="w-full h-7 px-2 text-[12px] bg-white border border-neutral-300 focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-neutral-100">
            {filtered.length === 0 ? (
              <div className="p-3 text-[11px] text-neutral-500 text-center">Sin coincidencias</div>
            ) : (
              filtered.map((opt, idx) => (
                <button
                  key={opt.subcategoria_id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(opt);
                    setOpen(false);
                  }}
                  className={`w-full px-2.5 py-1.5 text-left flex flex-col ${
                    idx === activeIdx
                      ? 'bg-neutral-900 text-white'
                      : opt.subcategoria_id === valueId
                        ? 'bg-neutral-100 text-neutral-900'
                        : 'hover:bg-neutral-50 text-neutral-800'
                  }`}
                >
                  <span className="text-[12px] font-semibold leading-tight">{opt.subcategoria_nombre}</span>
                  <span className={`text-[10px] truncate ${idx === activeIdx ? 'text-neutral-300' : 'text-neutral-500'}`}>
                    {opt.categoria_principal_nombre}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
