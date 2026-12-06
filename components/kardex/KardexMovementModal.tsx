'use client';

import React, { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { posFetch } from '@/lib/posApiClient';
import type { KardexTipoMovimiento } from '@/types/categorias';

export interface KardexInsumoRow {
  id: string;
  codigo?: string | null;
  nombre: string;
  subcategoria_concepto?: string | null;
  categoria?: string | null;
  unidad_medida: string;
  medida_sistema?: string | null;
  tipo_control_inventario: 'KARDEX_POS' | 'CONTROL_BODEGA' | 'SOLO_COSTO';
  costo_unitario_base: number;
  stock_actual_base: number;
  stock_minimo_base: number;
}

interface KardexMovementModalProps {
  insumo: KardexInsumoRow;
  initialTipo?: KardexTipoMovimiento;
  onSuccess: () => void;
  onClose: () => void;
}

const TIPOS_MOVIMIENTO: Array<{ value: KardexTipoMovimiento; label: string }> = [
  { value: 'TRASLADO_COCINA', label: 'Traslado a Cocina (-)' },
  { value: 'MERMA', label: 'Merma / Vencimiento (-)' },
  { value: 'DANO_PERDIDA', label: 'Daño / Pérdida (-)' },
  { value: 'AJUSTE_FISICO', label: 'Ajuste por Conteo Físico (=)' },
  { value: 'DEVOLUCION', label: 'Devolución / Reintegro (+)' },
];

export default function KardexMovementModal({
  insumo,
  initialTipo = 'TRASLADO_COCINA',
  onSuccess,
  onClose,
}: KardexMovementModalProps) {
  const [tipo, setTipo] = useState<KardexTipoMovimiento>(initialTipo);
  const [cantidad, setCantidad] = useState<string>(
    initialTipo === 'AJUSTE_FISICO' ? String(insumo.stock_actual_base || 0) : '1'
  );
  const [observacion, setObservacion] = useState('');
  const [syncCosteo, setSyncCosteo] = useState(
    initialTipo === 'TRASLADO_COCINA' || initialTipo === 'MERMA'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(cantidad);
    if (tipo !== 'AJUSTE_FISICO' && (!Number.isFinite(num) || num <= 0)) {
      setError('Ingresa una cantidad válida mayor a 0.');
      return;
    }
    if (tipo === 'AJUSTE_FISICO' && (!Number.isFinite(num) || num < 0)) {
      setError('El conteo físico debe ser mayor o igual a 0.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await posFetch('/api/kardex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          insumo_id: insumo.id,
          tipo_movimiento: tipo,
          cantidad_base: num,
          observacion: observacion.trim() || `${tipo} registrado desde Kardex`,
          sincronizar_costeo: syncCosteo,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Error registrando movimiento');
      }
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error registrando movimiento');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-neutral-300 max-w-md w-full p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-start justify-between border-b border-neutral-200 pb-3">
          <div>
            <h3 className="text-sm font-bold text-neutral-900">Registrar Movimiento Kardex</h3>
            <p className="text-xs text-neutral-500">
              {insumo.nombre} · Stock actual: <b>{insumo.stock_actual_base} {insumo.unidad_medida}</b>
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-neutral-400 hover:text-neutral-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
            {error}
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 uppercase mb-1">
            Tipo de Movimiento
          </label>
          <select
            value={tipo}
            onChange={(e) => {
              const next = e.target.value as KardexTipoMovimiento;
              setTipo(next);
              setSyncCosteo(next === 'TRASLADO_COCINA' || next === 'MERMA');
              if (next === 'AJUSTE_FISICO') {
                setCantidad(String(insumo.stock_actual_base || 0));
              }
            }}
            className="w-full h-9 px-2.5 border border-neutral-300 bg-white text-xs font-semibold text-neutral-900"
          >
            {TIPOS_MOVIMIENTO.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 uppercase mb-1">
            {tipo === 'AJUSTE_FISICO'
              ? `Nuevo Stock Físico Contado (${insumo.unidad_medida})`
              : `Cantidad (${insumo.unidad_medida})`}
          </label>
          <input
            type="number"
            step="any"
            min={tipo === 'AJUSTE_FISICO' ? 0 : 0.01}
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value)}
            className="w-full h-9 px-2.5 border border-neutral-300 font-mono text-sm font-bold text-neutral-900"
            autoFocus
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 uppercase mb-1">
            Observación / Motivo
          </label>
          <input
            type="text"
            value={observacion}
            onChange={(e) => setObservacion(e.target.value)}
            placeholder="Ej. Despacho a cocina turno almuerzo / botella rota"
            className="w-full h-9 px-2.5 border border-neutral-300 text-xs text-neutral-900"
          />
        </div>

        {(tipo === 'TRASLADO_COCINA' || tipo === 'MERMA') && (
          <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
            <input
              type="checkbox"
              checked={syncCosteo}
              onChange={(e) => setSyncCosteo(e.target.checked)}
            />
            <span>Reflejar también en la Hoja de Costeo Diario de hoy</span>
          </label>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold border border-neutral-300 text-neutral-700 hover:bg-neutral-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-bold bg-neutral-900 text-white hover:bg-neutral-800 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Registrar Movimiento
          </button>
        </div>
      </form>
    </div>
  );
}
