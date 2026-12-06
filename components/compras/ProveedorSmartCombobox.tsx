'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import { normalizeInsumoKey, normalizeProveedorKey } from '@/lib/categoryHierarchyEngine';

export interface ProveedorOption {
  id: string;
  codigo?: string | null;
  nombre: string;
  nit_cc?: string | null;
  saldoPendiente?: number;
  facturasPendientesCount?: number;
}

interface ProveedorSmartComboboxProps {
  value: string;
  onChange: (nombre: string, proveedor?: ProveedorOption | null) => void;
  proveedores?: ProveedorOption[];
  placeholder?: string;
  allowCreate?: boolean;
  autoFocus?: boolean;
  className?: string;
}

export default function ProveedorSmartCombobox({
  value,
  onChange,
  proveedores: externalProveedores,
  placeholder = 'Escribe proveedor o NIT...',
  allowCreate = true,
  autoFocus = false,
  className = '',
}: ProveedorSmartComboboxProps) {
  const [internalProvs, setInternalProvs] = useState<ProveedorOption[]>([]);
  const [query, setQuery] = useState(value || '');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    if (externalProveedores) return;
    let active = true;
    posFetch('/api/proveedores')
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const rows = Array.isArray(json?.proveedores)
          ? json.proveedores
          : Array.isArray(json?.data)
            ? json.data
            : [];
        setInternalProvs(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [externalProveedores]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const list = externalProveedores ?? internalProvs;

  const filtered = useMemo(() => {
    const q = normalizeInsumoKey(query);
    if (!q) return list.slice(0, 30);
    return list
      .filter(
        (p) =>
          normalizeInsumoKey(p.nombre).includes(q) ||
          (p.nit_cc && p.nit_cc.toLowerCase().includes(q)) ||
          (p.codigo && p.codigo.toLowerCase().includes(q))
      )
      .slice(0, 30);
  }, [list, query]);

  const exactMatch = useMemo(() => {
    const qExact = normalizeInsumoKey(query);
    const qCanon = normalizeProveedorKey(query);
    return list.some(
      (p) =>
        normalizeInsumoKey(p.nombre) === qExact ||
        (qCanon && normalizeProveedorKey(p.nombre) === qCanon)
    );
  }, [list, query]);

  const handleSelect = (prov: ProveedorOption) => {
    setQuery(prov.nombre);
    onChange(prov.nombre, prov);
    setOpen(false);
  };

  const handleCreateQuick = async () => {
    const clean = query.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const res = await posFetch('/api/proveedores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: clean }),
      });
      const json = await res.json();
      const created: ProveedorOption = json?.proveedor || json?.data || { id: '', nombre: clean };
      if (!externalProveedores) {
        setInternalProvs((prev) => [created, ...prev]);
      }
      setQuery(created.nombre || clean);
      onChange(created.nombre || clean, created);
      setOpen(false);
    } catch {
      onChange(clean, null);
      setOpen(false);
    } finally {
      setCreating(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const showCreateOption = allowCreate && query.trim().length > 1 && !exactMatch;
    const totalOptions = filtered.length + (showCreateOption ? 1 : 0);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (totalOptions > 0 ? (i + 1) % totalOptions : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (totalOptions > 0 ? (i - 1 + totalOptions) % totalOptions : 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (activeIdx < filtered.length && filtered[activeIdx]) {
        handleSelect(filtered[activeIdx]);
      } else if (showCreateOption) {
        handleCreateQuick();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          autoFocus={autoFocus}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            onChange(val, null);
            setOpen(true);
            setActiveIdx(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full h-9 pl-8 pr-7 text-[13px] font-medium bg-white border border-neutral-300 focus:border-neutral-900 focus:outline-none text-neutral-900 placeholder:text-neutral-400"
        />
        {query && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => {
              setQuery('');
              onChange('', null);
              inputRef.current?.focus();
            }}
            className="absolute right-2 text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (filtered.length > 0 || (allowCreate && query.trim().length > 1 && !exactMatch)) && (
        <div className="absolute z-50 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-neutral-300 shadow-lg divide-y divide-neutral-100">
          {filtered.map((p, idx) => (
            <button
              key={p.id || p.nombre}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(p);
              }}
              className={`w-full px-3 py-2 text-left flex items-center justify-between text-[12px] ${
                idx === activeIdx ? 'bg-neutral-900 text-white' : 'hover:bg-neutral-100 text-neutral-800'
              }`}
            >
              <div className="min-w-0">
                <div className="font-semibold truncate">{p.nombre}</div>
                {p.nit_cc && (
                  <div className={`text-[10px] ${idx === activeIdx ? 'text-neutral-300' : 'text-neutral-500'}`}>
                    NIT/CC: {p.nit_cc}
                  </div>
                )}
              </div>
              {value === p.nombre && <Check className="w-3.5 h-3.5 shrink-0 ml-2" />}
            </button>
          ))}

          {allowCreate && query.trim().length > 1 && !exactMatch && (
            <button
              type="button"
              disabled={creating}
              onMouseDown={(e) => {
                e.preventDefault();
                handleCreateQuick();
              }}
              className={`w-full px-3 py-2 text-left flex items-center gap-2 text-[12px] font-semibold ${
                activeIdx === filtered.length
                  ? 'bg-emerald-700 text-white'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              {creating ? 'Creando proveedor...' : `Crear proveedor "${query.trim()}"`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
