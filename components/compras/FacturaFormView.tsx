'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Calculator, Plus, Save, Trash2 } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { getColombiaDateStr } from '@/lib/dateUtils';
import {
  inferPucFromCategory,
  suggestPurchaseTaxesAndWithholdings,
  type ConceptoRetencionCompra,
} from '@/lib/colombianTaxEngine';

interface LineDraft {
  insumo_id: string | null;
  nombre_insumo: string;
  detalle: string;
  categoria: string;
  cantidad: number;
  unidad: string;
  costo_unitario: number;
}

interface FacturaFormViewProps {
  mode: 'create' | 'edit';
  compraId?: string;
}

const CATEGORIAS_OFICIALES = [
  'Carnes y Proteínas',
  'Verduras y Frutas',
  'Granos y Harinas',
  'Bebidas y Licores',
  'Desechables y Empaques',
  'Otros Insumos y Servicios',
  'Gastos Servicios Públicos',
  'Gastos GIT Organizacional',
  'Gastos Arrendamientos',
  'Gastos Mantenimiento',
  'Gastos Nómina',
  'Gastos Generales',
];

export default function FacturaFormView({ mode, compraId }: FacturaFormViewProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [proveedores, setProveedores] = useState<any[]>([]);
  const [catalogo, setCatalogo] = useState<any[]>([]);
  const [empresaTax, setEmpresaTax] = useState<any>(null);

  const [fecha, setFecha] = useState(getColombiaDateStr());
  const [numeroFactura, setNumeroFactura] = useState('');
  const [proveedorNombre, setProveedorNombre] = useState('');
  const [categoria, setCategoria] = useState('Carnes y Proteínas');
  const [tipoDocumento, setTipoDocumento] = useState('FACTURA_ELECTRONICA');
  const [conceptoRet, setConceptoRet] = useState<ConceptoRetencionCompra>('COMPRAS_GENERAL');
  const [valorIva, setValorIva] = useState(0);
  const [valorInc, setValorInc] = useState(0);
  const [descuentoNc, setDescuentoNc] = useState(0);
  const [retefuentePct, setRetefuentePct] = useState(0);
  const [valorRetefuente, setValorRetefuente] = useState(0);
  const [reteicaPct, setReteicaPct] = useState(0);
  const [valorReteica, setValorReteica] = useState(0);
  const [observaciones, setObservaciones] = useState('');

  const [items, setItems] = useState<LineDraft[]>([
    { insumo_id: null, nombre_insumo: '', detalle: '', categoria: 'Carnes y Proteínas', cantidad: 1, unidad: 'Kg', costo_unitario: 0 },
  ]);

  useEffect(() => {
    Promise.all([
      fetch('/api/proveedores', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/catalogo', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/empresa', { cache: 'no-store' }).then((r) => r.json()),
    ])
      .then(([pJson, cJson, eJson]) => {
        if (pJson?.proveedores) setProveedores(pJson.proveedores);
        if (cJson?.insumos) setCatalogo(cJson.insumos);
        if (eJson?.empresa) setEmpresaTax(eJson.empresa);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (mode !== 'edit' || !compraId) return;
    fetch(`/api/compras/${compraId}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (!json.success || !json.factura) throw new Error(json.error || 'No se encontró la factura');
        const f = json.factura;
        setFecha(f.fecha);
        setNumeroFactura(f.numero_factura || '');
        setProveedorNombre(f.proveedor || '');
        setCategoria(f.categoria || 'Otros Insumos y Servicios');
        setTipoDocumento(f.tipo_documento || 'FACTURA_ELECTRONICA');
        setValorIva(Number(f.valor_iva || 0));
        setValorInc(Number(f.valor_inc || 0));
        setDescuentoNc(Number(f.descuento_nc || 0));
        setRetefuentePct(Number(f.retefuente_pct || 0));
        setValorRetefuente(Number(f.valor_retefuente || 0));
        setReteicaPct(Number(f.reteica_pct || 0));
        setValorReteica(Number(f.valor_reteica || 0));
        setObservaciones(f.observaciones || '');
        if (Array.isArray(json.items) && json.items.length > 0) {
          setItems(
            json.items.map((it: any) => ({
              insumo_id: it.insumo_id || null,
              nombre_insumo: it.nombre_insumo || '',
              detalle: it.detalle || '',
              categoria: it.categoria || f.categoria || 'Otros Insumos y Servicios',
              cantidad: Number(it.cantidad || 1),
              unidad: it.unidad || 'Und',
              costo_unitario: Number(it.costo_unitario || 0),
            }))
          );
        }
      })
      .catch((err) => setErrorMsg(err?.message || 'Error cargando factura'))
      .finally(() => setLoading(false));
  }, [mode, compraId]);

  const subtotalItems = useMemo(
    () => items.reduce((a, it) => a + Number(it.cantidad || 0) * Number(it.costo_unitario || 0), 0),
    [items]
  );

  const selectedProv = useMemo(
    () => proveedores.find((p) => p.nombre.toLowerCase() === proveedorNombre.trim().toLowerCase()) || null,
    [proveedores, proveedorNombre]
  );

  const netoPagar = Math.max(
    0,
    subtotalItems + valorIva + valorInc - descuentoNc - valorRetefuente - valorReteica
  );

  const handleCalcularSugerenciaTributaria = () => {
    const sug = suggestPurchaseTaxesAndWithholdings({
      subtotalBase: subtotalItems,
      valorIva,
      valorInc,
      descuentoNc,
      concepto: conceptoRet,
      empresa: empresaTax || undefined,
      proveedor: selectedProv || undefined,
    });
    setTipoDocumento(sug.tipoDocumento);
    setRetefuentePct(sug.retefuentePct);
    setValorRetefuente(sug.valorRetefuente);
    setReteicaPct(sug.reteicaPct);
    setValorReteica(sug.valorReteica);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = items.filter((it) => it.nombre_insumo.trim() && it.cantidad > 0);
    if (!numeroFactura.trim() || !proveedorNombre.trim() || validItems.length === 0) {
      setErrorMsg('Completa el número de factura, proveedor y al menos un insumo.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const { pucCausacion, pucPasivo } = inferPucFromCategory(categoria);
      const bodyPayload = {
        fecha,
        numero_factura: numeroFactura.trim(),
        proveedor: proveedorNombre.trim(),
        categoria,
        tipo_documento: tipoDocumento,
        valor_iva: valorIva,
        valor_inc: valorInc,
        descuento_nc: descuentoNc,
        retefuente_pct: retefuentePct,
        valor_retefuente: valorRetefuente,
        reteica_pct: reteicaPct,
        valor_reteica: valorReteica,
        puc_causacion: pucCausacion,
        puc_pasivo: selectedProv?.puc_pasivo_default || pucPasivo,
        observaciones: observaciones.trim(),
        items: validItems.map((it) => ({
          ...it,
          valor_compra: Number((it.cantidad * it.costo_unitario).toFixed(2)),
        })),
      };

      const res = await fetch(mode === 'edit' ? `/api/compras/${compraId}` : '/api/compras', {
        method: mode === 'edit' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Error guardando factura');
      const targetId = mode === 'edit' ? compraId : json.compra?.id;
      router.push(targetId ? `/compras/${targetId}` : '/compras');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error guardando factura');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <main className="p-6 text-sm text-zinc-500">Cargando factura...</main>;

  return (
    <main className="p-4 sm:p-6 max-w-5xl mx-auto space-y-4">
      <Link
        href={mode === 'edit' && compraId ? `/compras/${compraId}` : '/compras'}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950"
      >
        <ArrowLeft className="w-4 h-4" />
        Volver
      </Link>

      <form onSubmit={handleSubmit} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
        <div className="border-b border-zinc-200 pb-3">
          <h1 className="text-lg font-extrabold text-zinc-950">
            {mode === 'edit' ? `Editar Factura ${numeroFactura}` : 'Causar Factura / Documento Soporte'}
          </h1>
          <p className="text-xs text-zinc-500">
            Registra la factura del proveedor con sus insumos, impuestos y retenciones DIAN.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Fecha *</label>
            <input type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">N° Factura / DS *</label>
            <input type="text" required value={numeroFactura} onChange={(e) => setNumeroFactura(e.target.value)} placeholder="FE-1234" className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-zinc-700 mb-1">Proveedor *</label>
            <input
              list="proveedores-list"
              required
              value={proveedorNombre}
              onChange={(e) => setProveedorNombre(e.target.value)}
              placeholder="Selecciona o escribe proveedor..."
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
            />
            <datalist id="proveedores-list">
              {proveedores.map((p) => (
                <option key={p.id} value={p.nombre} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Categoría Contable</label>
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white">
              {CATEGORIAS_OFICIALES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo Documento</label>
            <select value={tipoDocumento} onChange={(e) => setTipoDocumento(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white">
              <option value="FACTURA_ELECTRONICA">Factura Electrónica (FE)</option>
              <option value="DOCUMENTO_SOPORTE">Documento Soporte (DS)</option>
              <option value="CUENTA_COBRO">Cuenta de Cobro</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-zinc-700 mb-1">Observaciones</label>
            <input type="text" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
        </div>

        {/* Líneas de Insumos */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-600">Detalle de Insumos</h2>
            <button
              type="button"
              onClick={() =>
                setItems((prev) => [
                  ...prev,
                  { insumo_id: null, nombre_insumo: '', detalle: '', categoria, cantidad: 1, unidad: 'Und', costo_unitario: 0 },
                ])
              }
              className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-zinc-800 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Agregar Línea
            </button>
          </div>

          <datalist id="catalogo-insumos-list">
            {catalogo.map((c) => (
              <option key={c.id} value={c.nombre} />
            ))}
          </datalist>

          <div className="space-y-2">
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-zinc-50 border border-zinc-200 rounded-lg p-2">
                <div className="col-span-12 sm:col-span-4">
                  <input
                    list="catalogo-insumos-list"
                    value={it.nombre_insumo}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = catalogo.find((c) => c.nombre.toLowerCase() === val.toLowerCase());
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                nombre_insumo: val,
                                insumo_id: match?.id || row.insumo_id,
                                costo_unitario: match && row.costo_unitario === 0 ? Number(match.costo_unitario_kg || 0) : row.costo_unitario,
                              }
                            : row
                        )
                      );
                    }}
                    placeholder="Insumo / Concepto *"
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded text-xs bg-white"
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <input
                    type="number"
                    step="0.001"
                    value={it.cantidad}
                    onChange={(e) => setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, cantidad: Number(e.target.value || 0) } : r)))}
                    placeholder="Cant."
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded text-xs bg-white text-right"
                  />
                </div>
                <div className="col-span-4 sm:col-span-1">
                  <input
                    type="text"
                    value={it.unidad}
                    onChange={(e) => setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, unidad: e.target.value } : r)))}
                    className="w-full px-2 py-1.5 border border-zinc-300 rounded text-xs bg-white text-center"
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <input
                    type="number"
                    step="0.01"
                    value={it.costo_unitario}
                    onChange={(e) => setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, costo_unitario: Number(e.target.value || 0) } : r)))}
                    placeholder="V. Unit."
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded text-xs bg-white text-right"
                  />
                </div>
                <div className="col-span-10 sm:col-span-2 text-right font-extrabold text-xs text-zinc-900">
                  ${formatMoney(it.cantidad * it.costo_unitario)}
                </div>
                <div className="col-span-2 sm:col-span-1 text-right">
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Impuestos y Retenciones */}
        <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-zinc-800">Impuestos y Retenciones (DIAN)</span>
            <div className="flex items-center gap-2">
              <select
                value={conceptoRet}
                onChange={(e) => setConceptoRet(e.target.value as ConceptoRetencionCompra)}
                className="px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="COMPRAS_GENERAL">Compras Generales (≥27 UVT)</option>
                <option value="SERVICIOS">Servicios (≥4 UVT)</option>
                <option value="ARRENDAMIENTO">Arrendamiento (3.5%)</option>
                <option value="HONORARIOS">Honorarios (10%/11%)</option>
                <option value="NINGUNA">Sin Retención</option>
              </select>
              <button
                type="button"
                onClick={handleCalcularSugerenciaTributaria}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                Sugerir Retenciones
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">IVA ($)</label>
              <input type="number" step="0.01" value={valorIva} onChange={(e) => setValorIva(Number(e.target.value || 0))} className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">INC / Otros ($)</label>
              <input type="number" step="0.01" value={valorInc} onChange={(e) => setValorInc(Number(e.target.value || 0))} className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Descuento / NC ($)</label>
              <input type="number" step="0.01" value={descuentoNc} onChange={(e) => setDescuentoNc(Number(e.target.value || 0))} className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">Retefuente ($)</label>
              <input type="number" step="0.01" value={valorRetefuente} onChange={(e) => setValorRetefuente(Number(e.target.value || 0))} className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">ReteICA ($)</label>
              <input type="number" step="0.01" value={valorReteica} onChange={(e) => setValorReteica(Number(e.target.value || 0))} className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs bg-white" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between pt-2 border-t border-zinc-200 text-xs">
            <span className="text-zinc-600">
              Subtotal Ítems: <strong>${formatMoney(subtotalItems)}</strong>
            </span>
            <span className="text-base font-extrabold text-zinc-950">
              Neto a Pagar (CxP): ${formatMoney(netoPagar)}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Link href="/compras" className="px-4 py-2 rounded-lg border border-zinc-300 text-xs font-bold text-zinc-700">
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Guardando...' : mode === 'edit' ? 'Actualizar Factura' : 'Causar Factura'}
          </button>
        </div>
      </form>
    </main>
  );
}
