'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildMasterAIPrompt,
  createAITemplateWorkbookBuffer,
  parseAIInvoiceBatchBuffer,
  parseAIInvoiceBatchText,
} from '@/lib/aiInvoiceBatchEngine';
import { formatMoney } from '@/lib/formatters';
import { posFetch } from '@/lib/posApiClient';
import type { HierarchyFlatOption } from '@/lib/categoryHierarchyEngine';
import type {
  CategoriaPrincipal,
  FacturaIAExtraida,
  InsumoCatalogoNormalizado,
} from '@/types/categorias';
import ProveedorSmartCombobox from '@/components/compras/ProveedorSmartCombobox';
import SubcategoriaQuickPicker from '@/components/contabilidad/SubcategoriaQuickPicker';

interface ImportadorMasivoFacturasIAModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function ImportadorMasivoFacturasIAModal({
  isOpen,
  onClose,
  onSuccess,
}: ImportadorMasivoFacturasIAModalProps) {
  const [principales, setPrincipales] = useState<CategoriaPrincipal[]>([]);
  const [flatOptions, setFlatOptions] = useState<HierarchyFlatOption[]>([]);
  const [catalogo, setCatalogo] = useState<InsumoCatalogoNormalizado[]>([]);

  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [rawPaste, setRawPaste] = useState('');
  const [facturas, setFacturas] = useState<FacturaIAExtraida[]>([]);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<{
    creadas: number;
    insumosNuevos: number;
    proveedoresNuevos: number;
    omitidasDuplicadas: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setResultSummary(null);
    Promise.all([
      posFetch('/api/contabilidad/categorias', { cache: 'no-store' }).then((r) => r.json()),
      posFetch('/api/catalogo', { cache: 'no-store' }).then((r) => r.json()),
    ])
      .then(([catJson, insJson]) => {
        if (catJson?.principales) setPrincipales(catJson.principales);
        if (catJson?.flatOptions) setFlatOptions(catJson.flatOptions);
        if (insJson?.data) setCatalogo(insJson.data);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    const prompt = buildMasterAIPrompt(principales, catalogo);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setRawPaste(prompt);
    }
  };

  const handleDownloadTemplate = () => {
    const buffer = createAITemplateWorkbookBuffer(principales);
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Plantilla_Facturas_IA.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const hydrateParsedFacturas = (parsed: FacturaIAExtraida[]) => {
    const hydrated = parsed.map((f) => ({
      ...f,
      items: f.items.map((it) => {
        const matchSub = flatOptions.find(
          (o) =>
            o.aplica_factura_proveedor &&
            it.subcategoria_nombre &&
            o.subcategoria_nombre.toLowerCase() === it.subcategoria_nombre.toLowerCase()
        );
        const matchCat = catalogo.find(
          (c) => c.nombre.toLowerCase() === it.nombre_insumo.toLowerCase()
        );
        return {
          ...it,
          insumo_id: matchCat?.id || null,
          subcategoria_id: matchSub?.subcategoria_id || matchCat?.subcategoria_id || null,
          subcategoria_nombre:
            matchSub?.subcategoria_nombre ||
            matchCat?.subcategoria_concepto ||
            it.subcategoria_nombre ||
            'Otros Insumos',
        };
      }),
    }));
    setFacturas(hydrated);
    if (hydrated.length === 0) {
      setErrorMsg('No se detectaron facturas válidas en el texto o archivo cargado.');
    } else {
      setErrorMsg(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'xlsx' || ext === 'xls') {
      const buf = await file.arrayBuffer();
      hydrateParsedFacturas(parseAIInvoiceBatchBuffer(buf));
    } else {
      const txt = await file.text();
      setRawPaste(txt);
      hydrateParsedFacturas(parseAIInvoiceBatchText(txt));
    }
  };

  const handleProcessText = () => {
    hydrateParsedFacturas(parseAIInvoiceBatchText(rawPaste));
  };

  const handleImportSubmit = async () => {
    if (facturas.length === 0 || importing) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await posFetch('/api/compras/import-lote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facturas }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Error importando facturas');
      setResultSummary({
        creadas: json.creadas || 0,
        insumosNuevos: json.insumosNuevos || 0,
        proveedoresNuevos: json.proveedoresNuevos || 0,
        omitidasDuplicadas: json.omitidasDuplicadas || 0,
      });
      onSuccess();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al importar lote');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-neutral-300 w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-600" />
            <h2 className="text-[15px] font-bold text-neutral-900">
              Carga Masiva de Facturas con IA (PDFs / Excel / JSON / TXT)
            </h2>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-neutral-500 hover:text-neutral-900">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Paso 1: Obtener Prompt o Plantilla */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-neutral-50 border border-neutral-200 p-3.5">
            <div className="space-y-2">
              <div className="text-[12px] font-bold text-neutral-800">
                1. Extrae tus facturas con tu chat de IA favorito
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-neutral-900 text-white text-[12px] font-semibold hover:bg-neutral-800"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPrompt ? 'Prompt Copiado' : 'Copiar Prompt Maestro IA'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 bg-white text-neutral-800 text-[12px] font-semibold hover:bg-neutral-100"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  Plantilla Excel (.xlsx)
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[12px] font-bold text-neutral-800">
                2. Importa el archivo generado (.json, .txt, .xlsx, .csv)
              </div>
              <label className="flex items-center justify-center gap-2 h-9 px-3 border border-dashed border-neutral-400 bg-white hover:bg-neutral-100 cursor-pointer text-[12px] font-semibold text-neutral-700">
                <Upload className="w-3.5 h-3.5" />
                Seleccionar archivo...
                <input
                  type="file"
                  accept=".json,.txt,.xlsx,.xls,.csv"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Pegado rápido */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11.5px] font-semibold text-neutral-600">
                O pega aquí directamente el JSON / tabla devuelta por la IA:
              </label>
              <button
                type="button"
                onClick={handleProcessText}
                disabled={!rawPaste.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-neutral-800 text-white text-[11.5px] font-semibold disabled:opacity-40"
              >
                <Download className="w-3 h-3" /> Leer Texto Pegado
              </button>
            </div>
            <textarea
              rows={3}
              value={rawPaste}
              onChange={(e) => setRawPaste(e.target.value)}
              placeholder='Pega aquí el bloque ```json ... ``` o texto separado por tabulaciones...'
              className="w-full p-2.5 text-[12px] font-mono border border-neutral-300 focus:border-neutral-900 focus:outline-none"
            />
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-[12px] font-medium">
              {errorMsg}
            </div>
          )}

          {resultSummary && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 text-[12.5px] space-y-1">
              <div className="font-bold">Importación completada</div>
              <div>
                Facturas causadas: <b>{resultSummary.creadas}</b> · Insumos nuevos creados:{' '}
                <b>{resultSummary.insumosNuevos}</b> · Proveedores nuevos:{' '}
                <b>{resultSummary.proveedoresNuevos}</b> · Omitidas por duplicidad:{' '}
                <b>{resultSummary.omitidasDuplicadas}</b>
              </div>
            </div>
          )}

          {/* Previsualización editable */}
          {facturas.length > 0 && (
            <div className="space-y-3">
              <div className="text-[12.5px] font-bold text-neutral-800">
                Vista previa editable ({facturas.length} facturas listas para causar)
              </div>

              {facturas.map((fac, fIdx) => {
                const totalFac = fac.items.reduce((acc, it) => acc + Number(it.valor_compra || 0), 0);
                return (
                  <div key={`${fIdx}-${fac.numero_factura}`} className="border border-neutral-300 bg-white">
                    <div className="px-3 py-2 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                        <input
                          type="date"
                          value={fac.fecha}
                          onChange={(e) => {
                            const copy = [...facturas];
                            copy[fIdx].fecha = e.target.value;
                            setFacturas(copy);
                          }}
                          className="h-8 px-2 text-[12px] border border-neutral-300 bg-white"
                        />
                        <input
                          type="text"
                          value={fac.numero_factura || ''}
                          placeholder="Auto DS"
                          onChange={(e) => {
                            const copy = [...facturas];
                            copy[fIdx].numero_factura = e.target.value;
                            setFacturas(copy);
                          }}
                          className="h-8 w-28 px-2 text-[12px] border border-neutral-300 bg-white"
                        />
                        <div className="w-64">
                          <ProveedorSmartCombobox
                            value={fac.proveedor}
                            onChange={(nombre) => {
                              const copy = [...facturas];
                              copy[fIdx].proveedor = nombre;
                              setFacturas(copy);
                            }}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[13px] font-bold font-mono text-neutral-900">
                          ${formatMoney(totalFac)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setFacturas((prev) => prev.filter((_, i) => i !== fIdx))}
                          className="p-1 text-neutral-400 hover:text-rose-600"
                          title="Quitar factura"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-neutral-100">
                      {fac.items.map((it, iIdx) => (
                        <div
                          key={iIdx}
                          className="px-3 py-1.5 grid grid-cols-12 gap-2 items-center text-[12px]"
                        >
                          <div className="col-span-4 font-medium text-neutral-800 truncate">
                            {it.nombre_insumo}
                          </div>
                          <div className="col-span-4">
                            <SubcategoriaQuickPicker
                              valueId={it.subcategoria_id || null}
                              valueNombre={it.subcategoria_nombre}
                              options={flatOptions}
                              onChange={(opt) => {
                                const copy = [...facturas];
                                copy[fIdx].items[iIdx].subcategoria_id = opt.subcategoria_id;
                                copy[fIdx].items[iIdx].subcategoria_nombre = opt.subcategoria_nombre;
                                setFacturas(copy);
                              }}
                            />
                          </div>
                          <div className="col-span-2 text-right font-mono text-neutral-600">
                            {it.cantidad} {it.unidad}
                          </div>
                          <div className="col-span-2 text-right font-mono font-semibold text-neutral-900">
                            ${formatMoney(Number(it.valor_compra || 0))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-neutral-200 bg-neutral-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-[12.5px] font-semibold border border-neutral-300 bg-white hover:bg-neutral-100"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={facturas.length === 0 || importing}
            onClick={handleImportSubmit}
            className="px-4 py-1.5 text-[12.5px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-40"
          >
            {importing ? 'Causando facturas...' : `Causar ${facturas.length} Facturas Ahora`}
          </button>
        </div>
      </div>
    </div>
  );
}
