'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, Plus, Settings2, X } from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';

export interface CategoriaContableItem {
  id: string;
  codigo_slug: string;
  nombre: string;
  grupo_contable: 'COSTO_DIRECTO' | 'GASTO_OPERATIVO' | 'GASTO_ADMINISTRATIVO' | 'CUENTA_POR_COBRAR';
  cuenta_puc_codigo: string;
  es_gasto_fijo: boolean;
  aplica_facturas_proveedor: boolean;
  aplica_pos_caja_menor: boolean;
  activa: boolean;
}

interface CategoriaContableSelectorProps {
  value: string;
  onChange: (nombre: string, cat?: CategoriaContableItem) => void;
  filterContext?: 'FACTURAS' | 'POS' | 'ALL';
  gruposPermitidos?: Array<CategoriaContableItem['grupo_contable']>;
  className?: string;
  allowQuickCreate?: boolean;
  showManageLink?: boolean;
}

const GRUPO_LABELS: Record<CategoriaContableItem['grupo_contable'], string> = {
  COSTO_DIRECTO: 'Costos Directos',
  GASTO_OPERATIVO: 'Gastos Operativos',
  GASTO_ADMINISTRATIVO: 'Gastos Administrativos y Fijos',
  CUENTA_POR_COBRAR: 'Cuentas por Cobrar / Préstamos',
};

function mapNaturalezaToGrupo(nat?: string): CategoriaContableItem['grupo_contable'] {
  if (nat === 'COSTO_DIRECTO' || nat === 'MANO_DE_OBRA') return 'COSTO_DIRECTO';
  if (nat === 'GASTO_OPERATIVO') return 'GASTO_OPERATIVO';
  if (nat === 'CUENTA_POR_COBRAR') return 'CUENTA_POR_COBRAR';
  return 'GASTO_ADMINISTRATIVO';
}

export default function CategoriaContableSelector({
  value,
  onChange,
  filterContext = 'ALL',
  gruposPermitidos,
  className = '',
  allowQuickCreate = true,
  showManageLink = true,
}: CategoriaContableSelectorProps) {
  const [categorias, setCategorias] = useState<CategoriaContableItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGrupo, setNewGrupo] = useState<CategoriaContableItem['grupo_contable']>('GASTO_OPERATIVO');
  const [saving, setSaving] = useState(false);

  const loadCategorias = useCallback(async () => {
    try {
      const res = await posFetch('/api/contabilidad/categorias', { cache: 'no-store' });
      const json = await res.json();
      if (json.success && Array.isArray(json.flatOptions)) {
        const mapped: CategoriaContableItem[] = (json.flatOptions as HierarchyFlatOption[])
          .filter((o) => o.activa !== false)
          .map((o) => ({
            id: o.subcategoria_id,
            codigo_slug: o.categoria_principal_slug,
            nombre: o.subcategoria_nombre,
            grupo_contable: mapNaturalezaToGrupo(o.naturaleza_gerencial),
            cuenta_puc_codigo: o.codigo_puc || '',
            es_gasto_fijo: o.naturaleza_gerencial === 'GASTO_FIJO',
            aplica_facturas_proveedor: o.aplica_factura_proveedor,
            aplica_pos_caja_menor: o.visible_en_pos,
            activa: o.activa !== false,
          }));
        setCategorias(mapped);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadCategorias();
  }, [loadCategorias]);

  const filtered = useMemo(() => {
    return categorias.filter((c) => {
      if (!c.activa) return false;
      if (gruposPermitidos && !gruposPermitidos.includes(c.grupo_contable)) return false;
      if (filterContext === 'FACTURAS' && !c.aplica_facturas_proveedor) return false;
      if (filterContext === 'POS' && !c.aplica_pos_caja_menor) return false;
      return true;
    });
  }, [categorias, filterContext, gruposPermitidos]);

  const grouped = useMemo(() => {
    const order: CategoriaContableItem['grupo_contable'][] = [
      'COSTO_DIRECTO',
      'GASTO_OPERATIVO',
      'GASTO_ADMINISTRATIVO',
      'CUENTA_POR_COBRAR',
    ];
    return order
      .map((g) => ({
        grupo: g,
        label: GRUPO_LABELS[g],
        items: filtered.filter((c) => c.grupo_contable === g),
      }))
      .filter((g) => g.items.length > 0);
  }, [filtered]);

  const handleQuickCreate = async () => {
    const clean = newName.trim();
    if (!clean) return;
    setSaving(true);
    try {
      const res = await posFetch('/api/contabilidad/categorias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: clean,
          grupo_contable: newGrupo,
          aplica_facturas_proveedor: true,
          aplica_pos_caja_menor: true,
        }),
      });
      const json = await res.json();
      if (json.success && json.categoria) {
        const created = json.categoria as CategoriaContableItem;
        setCategorias((prev) => [...prev, created]);
        onChange(created.nombre, created);
        setNewName('');
        setCreating(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center gap-1.5">
        <select
          value={value}
          onChange={(e) => {
            const val = e.target.value;
            const found = categorias.find((c) => c.nombre === val);
            onChange(val, found);
          }}
          className="h-9 flex-1 min-w-0 px-2.5 border border-[#D4D4D8] bg-white text-[13px] text-[#18181B] outline-none focus:border-[#18181B]"
        >
          {!filtered.some((c) => c.nombre === value) && value && (
            <option value={value}>{value}</option>
          )}
          {grouped.map((g) => (
            <optgroup key={g.grupo} label={g.label}>
              {g.items.map((c) => (
                <option key={c.id} value={c.nombre}>
                  {c.nombre}{c.es_gasto_fijo ? ' · Fijo' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        {allowQuickCreate && (
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            title="Crear nueva categoría contable"
            className="h-9 px-2.5 border border-[#D4D4D8] bg-[#FAFAFA] hover:bg-[#F4F4F5] text-[12px] font-medium text-[#18181B] flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Nueva</span>
          </button>
        )}

        {showManageLink && (
          <Link
            href="/compras/categorias"
            title="Administrar todas las categorías"
            className="h-9 w-9 border border-[#D4D4D8] bg-[#FAFAFA] hover:bg-[#F4F4F5] text-[#52525B] flex items-center justify-center shrink-0"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      {creating && (
        <div className="p-2.5 border border-[#D4D4D8] bg-[#FAFAFA] flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nombre de nueva categoría..."
            className="h-8 flex-1 min-w-[160px] px-2.5 border border-[#D4D4D8] bg-white text-[13px] outline-none focus:border-[#18181B]"
          />
          <select
            value={newGrupo}
            onChange={(e) => setNewGrupo(e.target.value as CategoriaContableItem['grupo_contable'])}
            className="h-8 px-2 border border-[#D4D4D8] bg-white text-[12px] outline-none"
          >
            <option value="COSTO_DIRECTO">Costo Directo (6140)</option>
            <option value="GASTO_OPERATIVO">Gasto Operativo (52xx)</option>
            <option value="GASTO_ADMINISTRATIVO">Gasto Administrativo (51xx)</option>
            <option value="CUENTA_POR_COBRAR">Cuenta por Cobrar (13xx)</option>
          </select>
          <button
            type="button"
            disabled={saving || !newName.trim()}
            onClick={() => void handleQuickCreate()}
            className="h-8 px-3 bg-[#18181B] text-white text-[12px] font-medium flex items-center gap-1 disabled:opacity-50 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            Guardar
          </button>
          <button
            type="button"
            onClick={() => setCreating(false)}
            className="h-8 w-8 border border-[#D4D4D8] bg-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
