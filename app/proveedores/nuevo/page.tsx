'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Building2, Save } from 'lucide-react';
import { computeNitCheckDigit } from '@/lib/colombianTaxEngine';

export default function NuevoProveedorPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
  const [condicionPago, setCondicionPago] = useState('CONTADO');
  const [pucPasivoDefault, setPucPasivoDefault] = useState('2205');
  const [banco, setBanco] = useState('');
  const [tipoCuenta, setTipoCuenta] = useState('AHORROS');
  const [numeroCuenta, setNumeroCuenta] = useState('');
  const [descripcion, setDescripcion] = useState('');

  const handleDocChange = (val: string) => {
    setNumeroDocumento(val);
    if (tipoDocumento === 'NIT') {
      setDigitoVerificacion(computeNitCheckDigit(val));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/proveedores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nombre.trim(),
          tipo_documento: tipoDocumento,
          numero_documento: numeroDocumento.trim(),
          digito_verificacion: digitoVerificacion.trim(),
          tipo_persona: tipoPersona,
          regimen_tributario: regimenTributario,
          declarante_renta: declaranteRenta,
          rut_nit: numeroDocumento.trim(),
          telefono: telefono.trim(),
          celular_contacto: celularContacto.trim(),
          persona_contacto: personaContacto.trim(),
          correo: correo.trim(),
          direccion: direccion.trim(),
          ciudad: ciudad.trim(),
          categoria_principal: categoriaPrincipal,
          condicion_pago: condicionPago,
          puc_pasivo_default: pucPasivoDefault,
          banco: banco.trim(),
          tipo_cuenta: tipoCuenta,
          numero_cuenta: numeroCuenta.trim(),
          descripcion: descripcion.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error guardando proveedor');
      router.push(`/proveedores/${data.proveedor.id}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error creando proveedor');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/proveedores"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver a Proveedores
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
        <div className="border-b border-zinc-200 pb-3">
          <h1 className="text-lg font-extrabold text-zinc-950 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-700" />
            Nuevo Proveedor (Tercero DIAN)
          </h1>
          <p className="text-xs text-zinc-500">
            Registra la información comercial, tributaria y bancaria del proveedor.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
            {errorMsg}
          </div>
        )}

        {/* 1. Identificación y Perfil Tributario */}
        <div className="space-y-3">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
            1. Identificación y Perfil Tributario (DIAN)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-zinc-700 mb-1">Razón Social / Nombre Completo *</label>
              <input
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Distribuidora de Carnes S.A.S."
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
                <option value="JURIDICA">Persona Jurídica (SAS / Ltda)</option>
                <option value="NATURAL">Persona Natural</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo Doc.</label>
              <select
                value={tipoDocumento}
                onChange={(e) => {
                  setTipoDocumento(e.target.value);
                  if (e.target.value === 'NIT') setDigitoVerificacion(computeNitCheckDigit(numeroDocumento));
                }}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
              >
                <option value="NIT">NIT</option>
                <option value="CC">Cédula (CC)</option>
                <option value="CE">Cédula Extranjería</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-zinc-700 mb-1">Número RUT / NIT / CC</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={numeroDocumento}
                  onChange={(e) => handleDocChange(e.target.value)}
                  placeholder="900123456"
                  className="flex-1 px-3 py-2 border border-zinc-300 rounded-lg text-sm"
                />
                {tipoDocumento === 'NIT' && (
                  <input
                    type="text"
                    value={digitoVerificacion}
                    onChange={(e) => setDigitoVerificacion(e.target.value)}
                    placeholder="DV"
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
                <option value="NO_RESPONSABLE_IVA">No Responsable IVA (Doc. Soporte)</option>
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
              className="rounded border-zinc-300"
            />
            Declarante de Renta (define tarifa de Retefuente: 2.5%/4% declarante vs 3.5%/6% no declarante)
          </label>
        </div>

        {/* 2. Contacto y Ubicación */}
        <div className="space-y-3 pt-3 border-t border-zinc-100">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
            2. Contacto, Dirección y Operación
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Teléfono Principal</label>
              <input
                type="text"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="3101234567"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Celular Asesor / WhatsApp</label>
              <input
                type="text"
                value={celularContacto}
                onChange={(e) => setCelularContacto(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Persona de Contacto</label>
              <input
                type="text"
                value={personaContacto}
                onChange={(e) => setPersonaContacto(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Correo Electrónico</label>
              <input
                type="email"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Dirección Física</label>
              <input
                type="text"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Ciudad</label>
              <input
                type="text"
                value={ciudad}
                onChange={(e) => setCiudad(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
          </div>
        </div>

        {/* 3. Datos Bancarios y Contables */}
        <div className="space-y-3 pt-3 border-t border-zinc-100">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
            3. Contabilidad (PUC) y Datos Bancarios
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Categoría Principal</label>
              <select
                value={categoriaPrincipal}
                onChange={(e) => setCategoriaPrincipal(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
              >
                <option value="Carnes y Proteínas">Carnes y Proteínas</option>
                <option value="Verduras y Frutas">Verduras y Frutas</option>
                <option value="Granos y Harinas">Granos y Harinas</option>
                <option value="Bebidas y Licores">Bebidas y Licores</option>
                <option value="Desechables y Empaques">Desechables y Empaques</option>
                <option value="Otros Insumos y Servicios">Otros Insumos y Servicios</option>
                <option value="Gastos Servicios Públicos">Gastos Servicios Públicos</option>
                <option value="Gastos GIT Organizacional">Gastos GIT Organizacional</option>
                <option value="Gastos Arrendamientos">Gastos Arrendamientos</option>
                <option value="Gastos Mantenimiento">Gastos Mantenimiento</option>
                <option value="Gastos Generales">Gastos Generales</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Cuenta Pasivo CxP (PUC)</label>
              <select
                value={pucPasivoDefault}
                onChange={(e) => setPucPasivoDefault(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
              >
                <option value="2205">2205 — Proveedores Nacionales</option>
                <option value="2335">2335 — Costos y Gastos por Pagar</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Condición de Pago</label>
              <select
                value={condicionPago}
                onChange={(e) => setCondicionPago(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
              >
                <option value="CONTADO">Contado</option>
                <option value="8_DIAS">Crédito 8 días</option>
                <option value="15_DIAS">Crédito 15 días</option>
                <option value="30_DIAS">Crédito 30 días</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Banco</label>
              <input
                type="text"
                value={banco}
                onChange={(e) => setBanco(e.target.value)}
                placeholder="Bancolombia / BBVA / Davivienda"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Tipo Cuenta</label>
              <select
                value={tipoCuenta}
                onChange={(e) => setTipoCuenta(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm bg-white"
              >
                <option value="AHORROS">Ahorros</option>
                <option value="CORRIENTE">Corriente</option>
                <option value="NEQUI">Nequi</option>
                <option value="DAVIPLATA">Daviplata</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700 mb-1">Número de Cuenta</label>
              <input
                type="text"
                value={numeroCuenta}
                onChange={(e) => setNumeroCuenta(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-700 mb-1">Descripción / Notas Comerciales</label>
            <textarea
              rows={2}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Productos suministrados, horarios de entrega o acuerdos comerciales..."
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-zinc-200">
          <Link
            href="/proveedores"
            className="px-4 py-2 rounded-lg border border-zinc-300 text-xs font-bold text-zinc-700"
          >
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar Proveedor'}
          </button>
        </div>
      </form>
    </main>
  );
}
