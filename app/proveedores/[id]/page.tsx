'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Building2,
  CreditCard,
  ExternalLink,
  FileText,
  Save,
  Trash2,
} from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';

export default function ProveedorDetallePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [prov, setProv] = useState<any>(null);

  // Form fields
  const [nombre, setNombre] = useState('');
  const [tipoDocumento, setTipoDocumento] = useState('NIT');
  const [numeroDocumento, setNumeroDocumento] = useState('');
  const [digitoVerificacion, setDigitoVerificacion] = useState('');
  const [tipoPersona, setTipoPersona] = useState('JURIDICA');
  const [regimenTributario, setRegimenTributario] = useState('RESPONSABLE_IVA');
  const [declaranteRenta, setDeclaranteRenta] = useState(true);
  const [telefono, setTelefono] = useState('');
  const [celularContacto, setCelularContacto] = useState('');
  const [personaContacto, setPersonaContacto] = useState('');
  const [correo, setCorreo] = useState('');
  const [direccion, setDireccion] = useState('');
  const [ciudad, setCiudad] = useState('Cali');
  const [categoriaPrincipal, setCategoriaPrincipal] = useState('Carnes y Proteínas');
  const [pucPasivoDefault, setPucPasivoDefault] = useState('2205');
  const [condicionPago, setCondicionPago] = useState('CONTADO');
  const [banco, setBanco] = useState('');
  const [tipoCuenta, setTipoCuenta] = useState('AHORROS');
  const [numeroCuenta, setNumeroCuenta] = useState('');
  const [descripcion, setDescripcion] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/proveedores/${params.id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Proveedor no encontrado');
      const p = data.proveedor;
      setProv(p);
      setNombre(p.nombre || '');
      setTipoDocumento(p.tipo_documento || 'NIT');
      setNumeroDocumento(p.numero_documento || p.rut_nit || '');
      setDigitoVerificacion(p.digito_verificacion || '');
      setTipoPersona(p.tipo_persona || 'JURIDICA');
      setRegimenTributario(p.regimen_tributario || 'RESPONSABLE_IVA');
      setDeclaranteRenta(p.declarante_renta !== false);
      setTelefono(p.telefono || '');
      setCelularContacto(p.celular_contacto || '');
      setPersonaContacto(p.persona_contacto || '');
      setCorreo(p.correo || '');
      setDireccion(p.direccion || '');
      setCiudad(p.ciudad || 'Cali');
      setCategoriaPrincipal(p.categoria_principal || 'Otros Insumos y Servicios');
      setPucPasivoDefault(p.puc_pasivo_default || '2205');
      setCondicionPago(p.condicion_pago || 'CONTADO');
      setBanco(p.banco || '');
      setTipoCuenta(p.tipo_cuenta || 'AHORROS');
      setNumeroCuenta(p.numero_cuenta || '');
      setDescripcion(p.descripcion || p.observaciones || '');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error cargando proveedor');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/proveedores/${params.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre,
          tipo_documento: tipoDocumento,
          numero_documento: numeroDocumento,
          digito_verificacion: digitoVerificacion,
          tipo_persona: tipoPersona,
          regimen_tributario: regimenTributario,
          declarante_renta: declaranteRenta,
          rut_nit: numeroDocumento,
          telefono,
          celular_contacto: celularContacto,
          persona_contacto: personaContacto,
          correo,
          direccion,
          ciudad,
          categoria_principal: categoriaPrincipal,
          puc_pasivo_default: pucPasivoDefault,
          condicion_pago: condicionPago,
          banco,
          tipo_cuenta: tipoCuenta,
          numero_cuenta: numeroCuenta,
          descripcion,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error guardando cambios');
      setStatusMsg('Ficha del proveedor actualizada correctamente.');
      await loadDetail();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error guardando cambios');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      const res = await fetch(`/api/proveedores/${params.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error eliminando proveedor');
      router.push('/proveedores');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error eliminando');
    }
  };

  if (loading) {
    return <main className="p-6 max-w-5xl mx-auto text-sm text-zinc-500">Cargando ficha del proveedor...</main>;
  }
  if (!prov) {
    return (
      <main className="p-6 max-w-5xl mx-auto space-y-3">
        <Link href="/proveedores" className="text-xs font-bold text-zinc-600 underline">
          ← Volver a Proveedores
        </Link>
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold text-rose-800">
          {errorMsg || 'Proveedor no encontrado'}
        </div>
      </main>
    );
  }

  return (
    <main className="p-4 sm:p-6 max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/proveedores"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a Proveedores
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/compras?proveedor=${encodeURIComponent(prov.nombre)}&periodo=TODOS`}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <FileText className="w-4 h-4" />
            Ver Facturas de este Proveedor ({prov.cantidad_facturas})
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
          {prov.saldo_pendiente > 0 && (
            <Link
              href={`/compras/egresos/nuevo?proveedor_id=${prov.id}`}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <CreditCard className="w-4 h-4" />
              Emitir Comprobante de Egreso
            </Link>
          )}
        </div>
      </div>

      {/* Resumen Financiero */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[10.5px] font-bold text-zinc-500 uppercase">Código / PUC Pasivo</div>
          <div className="text-base font-extrabold text-zinc-950 mt-0.5">
            {prov.codigo} · PUC {prov.puc_pasivo_default || '2205'}
          </div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[10.5px] font-bold text-zinc-500 uppercase">Total Facturado</div>
          <div className="text-lg font-extrabold text-zinc-950 mt-0.5">${formatMoney(prov.total_comprado)}</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[10.5px] font-bold text-zinc-500 uppercase">Total Pagado (CE)</div>
          <div className="text-lg font-extrabold text-emerald-700 mt-0.5">${formatMoney(prov.total_pagado)}</div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3.5">
          <div className="text-[10.5px] font-bold text-zinc-500 uppercase">Saldo CxP Pendiente</div>
          <div className={`text-lg font-extrabold mt-0.5 ${prov.saldo_pendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            ${formatMoney(prov.saldo_pendiente)}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errorMsg}</div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
          {statusMsg}
        </div>
      )}

      {/* Formulario de Edición Inline (Sin Modal) */}
      <form onSubmit={handleSave} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
          <h1 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-700" />
            Ficha del Proveedor — {prov.nombre}
          </h1>
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-3 py-1.5 rounded-lg border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Desactivar / Eliminar
            </button>
          ) : (
            <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg">
              <span className="text-xs font-bold text-rose-800">¿Confirmar?</span>
              <button
                type="button"
                onClick={handleDelete}
                className="px-2.5 py-1 rounded bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Sí, desactivar
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-xs font-bold text-zinc-600 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-zinc-700 mb-1">Razón Social / Nombre *</label>
            <input
              type="text"
              required
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo de Persona</label>
            <select
              value={tipoPersona}
              onChange={(e) => setTipoPersona(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
            >
              <option value="JURIDICA">Persona Jurídica</option>
              <option value="NATURAL">Persona Natural</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo Doc.</label>
            <select
              value={tipoDocumento}
              onChange={(e) => setTipoDocumento(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
            >
              <option value="NIT">NIT</option>
              <option value="CC">CC</option>
              <option value="CE">CE</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-zinc-700 mb-1">RUT / NIT / Documento</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={numeroDocumento}
                onChange={(e) => {
                  setNumeroDocumento(e.target.value);
                  if (tipoDocumento === 'NIT') setDigitoVerificacion(computeNitCheckDigit(e.target.value));
                }}
                className="flex-1 px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
              {tipoDocumento === 'NIT' && (
                <input
                  type="text"
                  value={digitoVerificacion}
                  onChange={(e) => setDigitoVerificacion(e.target.value)}
                  className="w-14 px-2 py-2 border border-zinc-300 rounded-lg text-sm text-center font-bold bg-zinc-50"
                />
              )}
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Régimen Tributario</label>
            <select
              value={regimenTributario}
              onChange={(e) => setRegimenTributario(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
            >
              <option value="RESPONSABLE_IVA">Responsable de IVA</option>
              <option value="NO_RESPONSABLE_IVA">No Responsable IVA (DS)</option>
              <option value="REGIMEN_SIMPLE">Régimen Simple (RST)</option>
              <option value="AUTORRETENEDOR">Autorretenedor</option>
              <option value="GRAN_CONTRIBUYENTE">Gran Contribuyente</option>
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700 cursor-pointer">
          <input
            type="checkbox"
            checked={declaranteRenta}
            onChange={(e) => setDeclaranteRenta(e.target.checked)}
          />
          Declarante de Renta
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-zinc-100">
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Teléfono</label>
            <input type="text" value={telefono} onChange={(e) => setTelefono(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Celular Asesor</label>
            <input type="text" value={celularContacto} onChange={(e) => setCelularContacto(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Contacto Comercial</label>
            <input type="text" value={personaContacto} onChange={(e) => setPersonaContacto(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Correo</label>
            <input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Dirección</label>
            <input type="text" value={direccion} onChange={(e) => setDireccion(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Ciudad</label>
            <input type="text" value={ciudad} onChange={(e) => setCiudad(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Categoría Principal</label>
            <input type="text" value={categoriaPrincipal} onChange={(e) => setCategoriaPrincipal(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Cuenta Pasivo CxP (PUC)</label>
            <select value={pucPasivoDefault} onChange={(e) => setPucPasivoDefault(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white">
              <option value="2205">2205 — Proveedores Nacionales</option>
              <option value="2335">2335 — Costos y Gastos por Pagar</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Condición de Pago</label>
            <select value={condicionPago} onChange={(e) => setCondicionPago(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white">
              <option value="CONTADO">Contado</option>
              <option value="8_DIAS">8 días</option>
              <option value="15_DIAS">15 días</option>
              <option value="30_DIAS">30 días</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Banco</label>
            <input type="text" value={banco} onChange={(e) => setBanco(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo Cuenta</label>
            <select value={tipoCuenta} onChange={(e) => setTipoCuenta(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white">
              <option value="AHORROS">Ahorros</option>
              <option value="CORRIENTE">Corriente</option>
              <option value="NEQUI">Nequi</option>
              <option value="DAVIPLATA">Daviplata</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Número de Cuenta</label>
            <input type="text" value={numeroCuenta} onChange={(e) => setNumeroCuenta(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-zinc-700 mb-1">Descripción / Notas</label>
          <textarea rows={2} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm" />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar Cambios'}
          </button>
        </div>
      </form>

      {/* Últimos Comprobantes de Egreso */}
      {(prov.egresos || []).length > 0 && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200 text-xs font-extrabold text-zinc-800">
            Comprobantes de Egreso Emitidos a este Proveedor ({prov.egresos.length})
          </div>
          <div className="divide-y divide-zinc-100">
            {prov.egresos.map((ce: any) => (
              <Link
                key={ce.id}
                href={`/compras/egresos/${ce.id}`}
                className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-zinc-50"
              >
                <div>
                  <span className="font-bold text-zinc-900">{ce.consecutivo}</span>
                  <span className="text-zinc-500 ml-2">
                    {ce.fecha_pago} · {ce.medio_pago}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ce.estado === 'ANULADO' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {ce.estado}
                  </span>
                  <span className="font-extrabold text-zinc-900">${formatMoney(ce.valor_total)}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
