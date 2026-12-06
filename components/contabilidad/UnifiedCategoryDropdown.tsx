'use client';

import React, { useMemo } from 'react';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';

interface UnifiedCategoryDropdownProps {
  valueId?: string | null;
  valueNombre?: string | null;
  options: HierarchyFlatOption[];
  mode?: 'FORM_ACTIVE' | 'REPORT_HISTORICAL';
  contextFilter?: 'FACTURA_PROVEEDOR' | 'POS' | 'ALL';
  placeholder?: string;
  includeAllOption?: boolean;
  allOptionLabel?: string;
  onChange: (opt: HierarchyFlatOption | null, rawValue: string) => void;
  className?: string;
}

export default function UnifiedCategoryDropdown({
  valueId,
  valueNombre,
  options,
  mode = 'FORM_ACTIVE',
  contextFilter = 'ALL',
  placeholder = 'Seleccionar subcategoría...',
  includeAllOption = false,
  allOptionLabel = 'Todas las Categorías / Subcategorías',
  onChange,
  className = '',
}: UnifiedCategoryDropdownProps) {
  const scoped = useMemo(() => {
    return options.filter((o) => {
      if (mode === 'FORM_ACTIVE' && !o.activa) return false;
      if (contextFilter === 'FACTURA_PROVEEDOR' && !o.aplica_factura_proveedor) return false;
      if (contextFilter === 'POS' && !o.visible_en_pos) return false;
      return true;
    });
  }, [options, mode, contextFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, { principalNombre: string; items: HierarchyFlatOption[] }>();
    for (const o of scoped) {
      const entry = map.get(o.categoria_principal_id) || {
        principalNombre: o.categoria_principal_nombre,
        items: [],
      };
      entry.items.push(o);
      map.set(o.categoria_principal_id, entry);
    }
    return Array.from(map.values());
  }, [scoped]);

  const currentVal = valueId || valueNombre || '';

  return (
    <select
      value={currentVal}
      onChange={(e) => {
        const val = e.target.value;
        if (!val || val === 'TODAS') {
          onChange(null, val);
          return;
        }
        const found =
          scoped.find((o) => o.subcategoria_id === val) ||
          scoped.find((o) => o.subcategoria_nombre === val) ||
          null;
        onChange(found, val);
      }}
      className={`h-9 px-2.5 border border-neutral-300 bg-white text-[12px] text-neutral-900 outline-none focus:border-neutral-900 ${className}`}
    >
      {includeAllOption ? (
        <option value="TODAS">{allOptionLabel}</option>
      ) : (
        <option value="">{placeholder}</option>
      )}
      {grouped.map((g) => (
        <optgroup key={g.principalNombre} label={g.principalNombre}>
          {g.items.map((o) => (
            <option
              key={o.subcategoria_id}
              value={valueId !== undefined ? o.subcategoria_id : o.subcategoria_nombre}
            >
              {mode === 'REPORT_HISTORICAL' ? o.display_label : o.subcategoria_nombre}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
