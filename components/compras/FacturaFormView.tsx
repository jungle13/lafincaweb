'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Edit2, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { posFetch } from '@/lib/posApiClient';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';
import type {
  InsumoCatalogoNormalizado,
  PresentacionCompra,
  TipoControlInventario,
} from '@/types/categorias';
import {
  PRESENTACION_COMPRA_OPTIONS,
  computePurchaseConversion,
} from '@/lib/inventoryConversionEngine';
import ProveedorSmartCombobox from '@/components/compras/ProveedorSmartCombobox';
import InsumoAutocompleteSelector from '@/components/catalogo/InsumoAutocompleteSelector';
import SubcategoriaQuickPicker from '@/components/contabilidad/SubcategoriaQuickPicker';
import ImportadorMasivoFacturasIAModal from '@/components/compras/ImportadorMasivoFacturasIAModal';

interface LineDraft {
  insumo_id: string | null;
  nombre_insumo: string;
  subcategoria_id: string | null;
  subcategoria_nombre: string | null;
  categoria_principal_nombre: string | null;
  cantidad: number;
  unidad: string;
  costo_unitario: number;
  valor_compra: number;
  presentacion_compra: PresentacionCompra;
  unidades_por_presentacion: number;
  tipo_control_inventario?: TipoControlInventario;
}

interface FacturaFormViewProps {
  mode: 'create' | 'edit';
  compraId?: string;
}

const UNIDADES = ['Kg', 'Und', 'Lt', 'Caja', 'Paquete', 'Bulto', 'Servicio'];

const emptyLine = (defaultSub?: HierarchyFlatOption | null): LineDraft => ({
  insumo_id: null,
  nombre_insumo: '',
  subcategoria_id: defaultSub?.subcategoria_id || null,
  subcategoria_nombre: defaultSub?.subcategoria_nombre || 'Otros Insumos',
  categoria_principal_nombre: defaultSub?.categoria_principal_nombre || null,
  cantidad: 1,
  unidad: 'Und',
  costo_unitario: 0,
  valor_compra: 0,
  presentacion_compra: 'UNIDAD',
  unidades_por_presentacion: 1,
  tipo_control_inventario: 'SOLO_COSTO',
});

export default function FacturaFormView({ mode, compraId }: FacturaFormViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const periodoQuery = searchParams.get('periodo');
  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [iaModalOpen, setIaModalOpen] = useState(false);

  const [catalogo, setCatalogo] = useState<InsumoCatalogoNormalizado[]>([]);
  const [flatOptions, setFlatOptions] = useState<HierarchyFlatOption[]>([]);
  const [nextDs, setNextDs] = useState<string>('Auto DS');

  const [fecha, setFecha] = useState(() => getColombiaDateStr());
  const [numeroFactura, setNumeroFactura] = useState('');
  const [proveedor, setProveedor] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);

  const lastInsumoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([
      posFetch('/api/catalogo', { cache: 'no-store' }).then((r) => r.json()),
      posFetch('/api/contabilidad/categorias', { cache: 'no-store' }).then((r) => r.json()),
      mode === 'create'
        ? posFetch('/api/compras?view=NEXT_CONSECUTIVO', { cache: 'no-store' }).then((r) => r.json())
        : Promise.resolve(null),
    ])
      .then(([cJson, catJson, dsJson]) => {
        if (Array.isArray(cJson?.data)) setCatalogo(cJson.data);
        if (Array.isArray(catJson?.flatOptions)) setFlatOptions(catJson.flatOptions);
        if (dsJson?.consecutivo) setNextDs(dsJson.consecutivo);
      })
      .catch(() => {});
  }, [mode]);

  useEffect(() => {
    if (mode !== 'edit' || !compraId) return;
    setLoading(true);
    posFetch(`/api/compras/${compraId}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (!json?.success || !json?.factura) {
          setErrorMsg(json?.error || 'No se pudo cargar la factura');
          return;
        }
        const f = json.factura;
        setFecha(String(f.fecha || '').slice(0, 10));
        setNumeroFactura(f.numero_factura || '');
        if (f.consecutivo_causacion) setNextDs(f.consecutivo_causacion);
        setProveedor(f.proveedor || '');
        setObservaciones(f.observaciones || '');
        const loaded: LineDraft[] = (json.items || []).map((it: Record<string, unknown>) => ({
          insumo_id: (it.insumo_id as string) || null,
          nombre_insumo: String(it.nombre_insumo || ''),
          subcategoria_id: (it.subcategoria_id as string) || null,
          subcategoria_nombre: String(it.subcategoria_nombre || it.categoria || 'Otros Insumos'),
          categoria_principal_nombre: (it.categoria_principal_nombre as string) || null,
          cantidad: Number(it.cantidad || 1),
          unidad: String(it.unidad || 'Und'),
          costo_unitario: Number(it.costo_unitario || 0),
          valor_compra: Number(it.valor_compra || 0),
        }));
        setLines(loaded.length > 0 ? loaded : [emptyLine()]);
      })
      .catch(() => setErrorMsg('Error cargando factura'))
      .finally(() => setLoading(false));
  }, [mode, compraId]);

  const totalFactura = useMemo(
    () => lines.reduce((acc, l) => acc + Number(l.valor_compra || 0), 0),
    [lines]
  );

  const desgloseCategorias = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      if (!l.nombre_insumo.trim() && l.valor_compra <= 0) continue;
      const label = l.subcategoria_nombre || 'Otros Insumos';
      map.set(label, (map.get(label) || 0) + Number(l.valor_compra || 0));
    }
    return Array.from(map.entries());
  }, [lines]);

  const updateLine = (idx: number, patch: Partial<LineDraft>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.cantidad !== undefined || patch.costo_unitario !== undefined) {
          next.valor_compra = Math.round(Number(next.cantidad || 0) * Number(next.costo_unitario || 0));
        } else if (patch.valor_compra !== undefined) {
          const cant = Number(next.cantidad || 0);
          next.costo_unitario = cant > 0 ? Math.round(Number(patch.valor_compra || 0) / cant) : 0;
        }
        return next;
      })
    );
  };

  const addLineAndFocus = () => {
    const lastSub = lines[lines.length - 1];
    const matchOpt = lastSub?.subcategoria_id
      ? flatOptions.find((o) => o.subcategoria_id === lastSub.subcategoria_id)
      : null;
    setLines((prev) => [...prev, emptyLine(matchOpt)]);
    setTimeout(() => lastInsumoInputRef.current?.focus(), 30);
  };

  const submitFactura = async (createAnother: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const validLines = lines.filter((l) => l.nombre_insumo.trim().length > 0);
    if (!proveedor.trim()) {
      setErrorMsg('Selecciona o escribe el proveedor.');
      return;
    }
    if (validLines.length === 0) {
      setErrorMsg('Agrega al menos un insumo o concepto.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        fecha,
        numero_factura: numeroFactura.trim() || null,
        proveedor: proveedor.trim(),
        observaciones: observaciones.trim() || null,
        items: validLines.map((l) => ({
          insumo_id: l.insumo_id,
          nombre_insumo: l.nombre_insumo.trim(),
          subcategoria_id: l.subcategoria_id,
          subcategoria_nombre: l.subcategoria_nombre,
          cantidad: Number(l.cantidad || 1),
          cantidad_presentacion: Number(l.cantidad || 1),
          presentacion_compra: l.presentacion_compra || 'UNIDAD',
          unidades_por_presentacion: Math.max(0.0001, Number(l.unidades_por_presentacion || 1)),
          unidad: l.unidad || 'Und',
          costo_unitario: Number(l.costo_unitario || 0),
          valor_compra: Number(l.valor_compra || 0),
        })),
      };

      const url = mode === 'edit' && compraId ? `/api/compras/${compraId}` : '/api/compras';
      const method = mode === 'edit' ? 'PUT' : 'POST';

      const res = await posFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error guardando factura');

      const targetPeriodo = `per-${fecha.slice(0, 7)}`;
      if (createAnother && mode === 'create') {
        setNumeroFactura('');
        setObservaciones('');
        setLines([emptyLine()]);
        setSuccessMsg('Factura guardada correctamente.');
        posFetch('/api/compras?view=NEXT_CONSECUTIVO', { cache: 'no-store' })
          .then((r) => r.json())
          .then((d) => {
            if (d?.consecutivo) setNextDs(d.consecutivo);
          })
          .catch(() => {});
      } else {
        router.push(`/compras?periodo=${targetPeriodo}`);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#fafafa] flex items-center justify-center text-[13px] text-neutral-500">
        Cargando factura...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fafafa] text-neutral-900 py-5 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-4">
        {/* Barra superior */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={
                mode === 'edit' && compraId
                  ? `/compras/${compraId}?periodo=${encodeURIComponent(periodoQuery || `per-${fecha.slice(0, 7)}`)}`
                  : `/compras?periodo=${encodeURIComponent(periodoQuery || `per-${fecha.slice(0, 7)}`)}`
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-[12px] font-semibold text-neutral-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {mode === 'edit' ? 'Volver al Detalle' : 'Volver'}
            </Link>
            <h1 className="text-[18px] font-bold tracking-tight">
              {mode === 'edit' ? `Editar Factura ${numeroFactura || ''}`.trim() : 'Causar Factura'}
            </h1>
            {mode === 'edit' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider bg-amber-50 border border-amber-300 text-amber-900">
                <Edit2 className="w-3 h-3" />
                Modo Edición
              </span>
            )}
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-neutral-100 border border-neutral-300 text-neutral-700">
              Doc. Soporte: {nextDs}
            </span>
          </div>

          {mode === 'create' && (
            <button
              type="button"
              onClick={() => setIaModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-50 border border-amber-300 text-amber-900 text-[12px] font-semibold hover:bg-amber-100"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              Importar con IA (PDFs / Lote)
            </button>
          )}
        </div>

        {/* Tarjeta Principal */}
        <div className="bg-white border border-neutral-200 p-4 sm:p-5 space-y-5">
          {/* Cabecera compacta */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Fecha *</label>
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Proveedor *</label>
              <ProveedorSmartCombobox
                value={proveedor}
                onChange={(nombre) => setProveedor(nombre)}
                autoFocus={mode === 'create'}
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                N° Factura (Auto si vacío)
              </label>
              <input
                type="text"
                value={numeroFactura}
                onChange={(e) => setNumeroFactura(e.target.value)}
                placeholder={`Auto: ${nextDs}`}
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Observaciones</label>
              <input
                type="text"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Opcional..."
                className="w-full h-9 px-2.5 text-[13px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
              />
            </div>
          </div>

          {/* Grilla de Insumos / Conceptos */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-bold uppercase tracking-wider text-neutral-600">
                Detalle de Insumos / Conceptos
              </span>
              <button
                type="button"
                onClick={addLineAndFocus}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50"
              >
                <Plus className="w-3.5 h-3.5" /> Agregar Línea
              </button>
            </div>

            <div className="border border-neutral-200">
              <div className="hidden md:grid grid-cols-12 gap-2 px-2.5 py-1.5 bg-neutral-50 border-b border-neutral-200 text-[11px] font-semibold text-neutral-600">
                <div className="col-span-4">Insumo / Concepto *</div>
                <div className="col-span-3">Subcategoría *</div>
                <div className="col-span-1 text-right">Cant.</div>
                <div className="col-span-1">Unidad</div>
                <div className="col-span-1 text-right">V. Unitario</div>
                <div className="col-span-2 text-right pr-7">Total Línea</div>
              </div>

              <div className="divide-y divide-neutral-100">
                {lines.map((line, idx) => {
                  const isLast = idx === lines.length - 1;
                  const convPreview = computePurchaseConversion({
                    cantidadPresentacion: line.cantidad,
                    unidadesPorPresentacion: line.unidades_por_presentacion || 1,
                    valorTotalLinea: line.valor_compra,
                  });
                  const hasConversion = (line.unidades_por_presentacion || 1) > 1 || line.presentacion_compra !== 'UNIDAD';
                  return (
                    <div key={idx} className="p-2 bg-white space-y-1.5">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                      <div className="md:col-span-4">
                        <InsumoAutocompleteSelector
                          value={line.nombre_insumo}
                          insumoId={line.insumo_id}
                          catalogo={catalogo}
                          defaultSubcategoriaId={line.subcategoria_id}
                          defaultSubcategoriaNombre={line.subcategoria_nombre}
                          inputRef={isLast ? lastInsumoInputRef : undefined}
                          onCatalogUpdated={(newItem) => setCatalogo((prev) => [newItem, ...prev])}
                          onSelect={(sel) => {
                            const opt = sel.subcategoria_id
                              ? flatOptions.find((o) => o.subcategoria_id === sel.subcategoria_id)
                              : null;
                            const catMatch = sel.insumo_id
                              ? catalogo.find((c) => c.id === sel.insumo_id)
                              : null;
                            const pres = (catMatch?.presentacion_compra || 'UNIDAD') as PresentacionCompra;
                            const factor = Math.max(1, Number(catMatch?.unidades_por_presentacion || 1));
                            const unitCostBase = sel.costo_unitario > 0 ? sel.costo_unitario : line.costo_unitario;
                            updateLine(idx, {
                              insumo_id: sel.insumo_id,
                              nombre_insumo: sel.nombre_insumo,
                              unidad: sel.unidad || line.unidad,
                              presentacion_compra: pres,
                              unidades_por_presentacion: factor,
                              tipo_control_inventario: catMatch?.tipo_control_inventario || 'SOLO_COSTO',
                              costo_unitario: factor > 1 ? Math.round(unitCostBase * factor) : unitCostBase,
                              subcategoria_id: sel.subcategoria_id || line.subcategoria_id,
                              subcategoria_nombre: sel.subcategoria_nombre || line.subcategoria_nombre,
                              categoria_principal_nombre:
                                opt?.categoria_principal_nombre || line.categoria_principal_nombre,
                            });
                          }}
                        />
                      </div>

                      <div className="md:col-span-3">
                        <SubcategoriaQuickPicker
                          valueId={line.subcategoria_id}
                          valueNombre={line.subcategoria_nombre}
                          options={flatOptions}
                          contextFilter="FACTURA_PROVEEDOR"
                          onChange={(opt) =>
                            updateLine(idx, {
                              subcategoria_id: opt.subcategoria_id,
                              subcategoria_nombre: opt.subcategoria_nombre,
                              categoria_principal_nombre: opt.categoria_principal_nombre,
                            })
                          }
                        />
                      </div>

                      <div className="md:col-span-1">
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={line.cantidad}
                          onChange={(e) => updateLine(idx, { cantidad: Number(e.target.value) || 0 })}
                          className="w-full h-8 px-2 text-right font-mono text-[12.5px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-1">
                        <select
                          value={line.unidad}
                          onChange={(e) => updateLine(idx, { unidad: e.target.value })}
                          className="w-full h-8 px-1 text-[12px] border border-neutral-300 bg-white focus:border-neutral-900 focus:outline-none"
                        >
                          {UNIDADES.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-1">
                        <input
                          type="number"
                          min={0}
                          value={line.costo_unitario || ''}
                          placeholder="0"
                          onChange={(e) => updateLine(idx, { costo_unitario: Number(e.target.value) || 0 })}
                          className="w-full h-8 px-2 text-right font-mono text-[12.5px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-2 flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={line.valor_compra || ''}
                          placeholder="0"
                          onChange={(e) => updateLine(idx, { valor_compra: Number(e.target.value) || 0 })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && isLast) {
                              e.preventDefault();
                              addLineAndFocus();
                            }
                          }}
                          className="w-full h-8 px-2 text-right font-mono font-semibold text-[12.5px] border border-neutral-300 focus:border-neutral-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={lines.length === 1}
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-neutral-400 hover:text-rose-600 disabled:opacity-25"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pl-1 text-[11px] text-neutral-500">
                        <div className="flex items-center gap-2">
                          <span>Presentación:</span>
                          <select
                            value={line.presentacion_compra || 'UNIDAD'}
                            onChange={(e) => {
                              const p = e.target.value as PresentacionCompra;
                              updateLine(idx, {
                                presentacion_compra: p,
                                unidades_por_presentacion: p === 'UNIDAD' ? 1 : Math.max(1, line.unidades_por_presentacion || 1),
                              });
                            }}
                            className="h-6 px-1.5 border border-neutral-200 bg-neutral-50 text-[11px] text-neutral-800"
                          >
                            {PRESENTACION_COMPRA_OPTIONS.map((p) => (
                              <option key={p.value} value={p.value}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                          {line.presentacion_compra !== 'UNIDAD' && (
                            <label className="inline-flex items-center gap-1">
                              <span>×</span>
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={line.unidades_por_presentacion || 1}
                                onChange={(e) =>
                                  updateLine(idx, {
                                    unidades_por_presentacion: Math.max(0.01, Number(e.target.value) || 1),
                                  })
                                }
                                className="w-14 h-6 px-1.5 text-right font-mono border border-neutral-200 bg-white text-[11px]"
                              />
                              <span>{line.unidad}</span>
                            </label>
                          )}
                        </div>
                        <div className="flex items-center gap-2 font-mono">
                          {hasConversion && (
                            <span className="text-sky-700 font-semibold">
                              → Ingresa +{convPreview.cantidadBase} {line.unidad} a ${formatMoney(convPreview.costoUnitarioBase)}/{line.unidad}
                            </span>
                          )}
                          {line.tipo_control_inventario && line.tipo_control_inventario !== 'SOLO_COSTO' && (
                            <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-sans font-semibold">
                              Suma a Kardex ({line.tipo_control_inventario === 'KARDEX_POS' ? 'POS 1:1' : 'Bodega'})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-[12px] font-medium">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-[12px] font-medium">
              {successMsg}
            </div>
          )}

          {/* Pie con Desglose y Totales */}
          <div className="pt-3 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {desgloseCategorias.map(([sub, val]) => (
                <span
                  key={sub}
                  className="px-2 py-0.5 text-[11px] bg-neutral-100 border border-neutral-200 text-neutral-700"
                >
                  {sub}: <b className="font-mono">${formatMoney(val)}</b>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 ml-auto">
              <div className="text-right pr-2">
                <div className="text-[11px] text-neutral-500 uppercase font-semibold">Total Factura</div>
                <div className="text-[20px] font-bold font-mono text-neutral-950">
                  ${formatMoney(totalFactura)}
                </div>
              </div>

              <Link
                href={
                  mode === 'edit' && compraId
                    ? `/compras/${compraId}?periodo=${encodeURIComponent(periodoQuery || `per-${fecha.slice(0, 7)}`)}`
                    : `/compras?periodo=${encodeURIComponent(periodoQuery || `per-${fecha.slice(0, 7)}`)}`
                }
                className="px-3.5 py-2 text-[12.5px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-50"
              >
                Cancelar
              </Link>

              {mode === 'create' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => submitFactura(true)}
                  className="px-3.5 py-2 text-[12.5px] font-semibold border border-neutral-800 bg-white text-neutral-900 hover:bg-neutral-100 disabled:opacity-50"
                >
                  Guardar y Crear Otra
                </button>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => submitFactura(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando...' : mode === 'edit' ? 'Actualizar Factura' : 'Guardar Factura'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <ImportadorMasivoFacturasIAModal
        isOpen={iaModalOpen}
        onClose={() => setIaModalOpen(false)}
        onSuccess={() => {
          setIaModalOpen(false);
          router.push(`/compras?periodo=per-${fecha.slice(0, 7)}`);
        }}
      />
    </div>
  );
}
