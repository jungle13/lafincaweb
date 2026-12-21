'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Network, Plus, RefreshCw, RotateCcw, Settings, ShieldCheck, Store, Unlink, X } from 'lucide-react';
import {
  getPresetForGiro,
  normalizePoliticaAnulacion,
  type ElianaPosConfig,
  type GiroNegocio,
  type ModeloBascula,
  type ModeloCajon,
  type PoliticaAnulacionComandados,
} from '@/lib/posConfig';
import { DEFAULT_OPCIONES_PRINCIPIO_MENU, loadCachedEmpresaConfig, saveCachedEmpresaConfig } from '@/lib/empresaConfig';
import {
  authorizeWindowsFirewallLan4545,
  checkLanHealth,
  exportLocalBackupNow,
  getLocalDbStatus,
  getLocalLanIp,
  isTauriDesktop,
  openLocalFolder,
  syncLanNodeConfigToRust,
  type LocalDbStatusInfo,
} from '@/lib/posHardwareBridge';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import { posFetch } from '@/lib/posApiClient';
import { clearTerminalBinding, getOrCreateDeviceId, loadTerminalBindingSync } from '@/lib/terminalIdentity';
import { loadOfflinePeripheralsCache } from '@/lib/posPeripheralManager';
import { formatPrinterDisplayLabel } from '@/lib/posPrinterDeduplicator';
import AdminDispositivosCocinaTab from '@/components/admin-pos/AdminDispositivosCocinaTab';

interface PosTerminalSettingsModalProps {
  config: ElianaPosConfig;
  onSave: (next: ElianaPosConfig) => void;
  onClose: () => void;
  canAccessSupportDiagnostics?: boolean;
  onOpenSyncInspector?: () => void;
  pendingSyncCount?: number;
  quarantinedCount?: number;
}

export default function PosTerminalSettingsModal({
  config,
  onSave,
  onClose,
  canAccessSupportDiagnostics = false,
  onOpenSyncInspector,
  pendingSyncCount = 0,
  quarantinedCount = 0,
}: PosTerminalSettingsModalProps) {
  const [tab, setTab] = useState<'NEGOCIO' | 'RED_LAN' | 'HARDWARE' | 'SOPORTE'>(() =>
    config.rolTerminal === 'COMANDERO' ? 'RED_LAN' : 'NEGOCIO'
  );
  const [draft, setDraft] = useState<ElianaPosConfig>(() => {
    const cachedEmp = loadCachedEmpresaConfig();
    const initialPrincipios =
      Array.isArray(config.opcionesPrincipioMenu) && config.opcionesPrincipioMenu.length > 0
        ? config.opcionesPrincipioMenu
        : Array.isArray(cachedEmp.opciones_principio_menu) && cachedEmp.opciones_principio_menu.length > 0
          ? cachedEmp.opciones_principio_menu
          : DEFAULT_OPCIONES_PRINCIPIO_MENU;
    return {
      ...config,
      nombreComercial:
        config.nombreComercial && config.nombreComercial.toUpperCase() !== 'ELIANA'
          ? config.nombreComercial
          : cachedEmp.nombre_comercial || config.nombreComercial,
      nit: config.nit || cachedEmp.nit || '',
      direccion: config.direccion || cachedEmp.direccion || '',
      telefono: config.telefono || cachedEmp.telefono || '',
      opcionesPrincipioMenu: initialPrincipios,
    };
  });
  const [nuevoPrincipioInput, setNuevoPrincipioInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [localIpDetected, setLocalIpDetected] = useState<string>('127.0.0.1');
  const [lanTestStatus, setLanTestStatus] = useState<string>('');
  const [copiedIp, setCopiedIp] = useState(false);
  const [unbinding, setUnbinding] = useState(false);
  const [hwStatusMsg, setHwStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAdvancedHw, setShowAdvancedHw] = useState(false);
  const [localDbInfo, setLocalDbInfo] = useState<LocalDbStatusInfo | null>(null);
  const [backupStatusMsg, setBackupStatusMsg] = useState<string>('');
  const [exportingBackup, setExportingBackup] = useState(false);
  const [printerSummary, setPrinterSummary] = useState<{
    comandasLabel: string;
    precuentasLabel: string;
  }>({
    comandasLabel: 'Sin asignar (automática)',
    precuentasLabel: 'Sin asignar (automática)',
  });
  const currentBinding = loadTerminalBindingSync();

  useEffect(() => {
    const refreshSummary = () => {
      const cached = loadOfflinePeripheralsCache();
      const cajaId = currentBinding?.cajaId || null;
      const caja =
        (cajaId ? cached.cajas.find((c) => c.id === cajaId) : null) ||
        cached.cajas.find((c) => c.es_principal) ||
        null;
      const comDev = caja?.impresora_comandas_id
        ? cached.dispositivos.find((d) => d.id === caja.impresora_comandas_id)
        : null;
      const recDev = caja?.impresora_recibos_id
        ? cached.dispositivos.find((d) => d.id === caja.impresora_recibos_id)
        : null;
      setPrinterSummary({
        comandasLabel: comDev
          ? formatPrinterDisplayLabel(comDev, cached.cajas, cajaId)
          : 'Sin asignar (automática)',
        precuentasLabel: recDev
          ? formatPrinterDisplayLabel(recDev, cached.cajas, cajaId)
          : 'Sin asignar (automática)',
      });
    };
    refreshSummary();
    if (typeof window === 'undefined') return;
    window.addEventListener('eliana-peripherals-updated', refreshSummary);
    return () => window.removeEventListener('eliana-peripherals-updated', refreshSummary);
  }, [currentBinding?.cajaId, tab]);

  useEffect(() => {
    getLocalLanIp().then((ip) => setLocalIpDetected(ip));
    if (isTauriDesktop()) {
      void getLocalDbStatus().then((r) => {
        if (r.ok) setLocalDbInfo(r.data);
      });
    }
    let active = true;
    posFetch('/api/empresa', { cache: 'no-store', timeoutMs: 4000 })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d?.empresa) return;
        const emp = saveCachedEmpresaConfig(d.empresa);
        setDraft((prev) => ({
          ...prev,
          nombreComercial: String(emp.nombre_comercial || '').trim() || prev.nombreComercial,
          subtituloComercial: String(emp.lema_fiscal || emp.subtitulo || '').trim() || prev.subtituloComercial,
          nit: String(emp.nit || '').trim() || prev.nit,
          direccion: String(emp.direccion || '').trim() || prev.direccion,
          telefono: String(emp.telefono || '').trim() || prev.telefono,
          mensajePieTicket: String(emp.mensaje_pie_ticket || '').trim() || prev.mensajePieTicket,
          politicaAnulacionComandados:
            emp.politica_anulacion_comandados !== undefined
              ? normalizePoliticaAnulacion(emp.politica_anulacion_comandados)
              : prev.politicaAnulacionComandados,
          permitirAnulacionAuditoriaEnSecundaria:
            typeof emp.permitir_anulacion_auditoria_secundaria === 'boolean'
              ? emp.permitir_anulacion_auditoria_secundaria
              : prev.permitirAnulacionAuditoriaEnSecundaria,
          opcionesPrincipioMenu:
            Array.isArray(emp.opciones_principio_menu) && emp.opciones_principio_menu.length > 0
              ? emp.opciones_principio_menu
              : prev.opcionesPrincipioMenu,
        }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const mergePrincipioTags = (currentList: string[], raw: string): string[] => {
    const incoming = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (incoming.length === 0) return currentList;
    const seen = new Set(currentList.map((s) => s.toLowerCase()));
    const next = [...currentList];
    for (const item of incoming) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        next.push(item);
      }
    }
    return next;
  };

  const handleAddPrincipioInput = () => {
    if (!nuevoPrincipioInput.trim()) return;
    setDraft((prev) => ({
      ...prev,
      opcionesPrincipioMenu: mergePrincipioTags(prev.opcionesPrincipioMenu || [], nuevoPrincipioInput),
    }));
    setNuevoPrincipioInput('');
  };

  const handleChangeGiro = (giro: GiroNegocio) => {
    const preset = getPresetForGiro(giro);
    setDraft((prev) => ({ ...prev, ...preset }));
  };

  const handleAutoRedetectPrincipal = async () => {
    setLanTestStatus('Buscando Caja Principal automáticamente...');
    try {
      const res = await posFetch('/api/pos/cajas', { timeoutMs: 4000 });
      const data = await res.json();
      const pIp = data?.principalInfo?.ip_local ? String(data.principalInfo.ip_local) : '';
      if (pIp) {
        const normalized = pIp.includes(':') ? pIp : `${pIp}:4545`;
        setDraft((prev) => ({ ...prev, ipCajaPrincipal: normalized }));
        const h = await checkLanHealth(normalized);
        setLanTestStatus(
          h.ok
            ? `Conectado automáticamente con ${h.cajaNombre || 'Caja Principal'} (${normalized}).`
            : `Caja Principal detectada en ${normalized}. Se conectará al guardar.`
        );
        return;
      }
    } catch {
      // fallback LAN check
    }
    if (draft.ipCajaPrincipal) {
      const h = await checkLanHealth(draft.ipCajaPrincipal);
      if (h.ok && h.isPrimaryServer) {
        setLanTestStatus(`Conexión local activa con ${h.cajaNombre || 'Caja Principal'}.`);
        return;
      }
    }
    setLanTestStatus('No se detectó Caja Principal en este momento. Verifica que esté abierta.');
  };

  const handleCopyIp = async () => {
    try {
      await navigator.clipboard.writeText(localIpDetected || '127.0.0.1');
      setCopiedIp(true);
      setTimeout(() => setCopiedIp(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleUnbindThisPc = async () => {
    setUnbinding(true);
    try {
      const binding = loadTerminalBindingSync();
      const devId = binding?.deviceId || getOrCreateDeviceId();
      if (binding?.cajaId) {
        await posFetch('/api/pos/cajas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'DESVINCULAR_PROPIO_EQUIPO',
            device_id: devId,
            caja_id: binding.cajaId,
          }),
          timeoutMs: 4000,
        }).catch(() => {});
      }
      await clearTerminalBinding();
      if (typeof window !== 'undefined') window.location.reload();
    } finally {
      setUnbinding(false);
    }
  };

  return (
    <ElianaModalScope
      open
      onClose={onClose}
      className="fixed inset-0 z-50 bg-white flex flex-col w-screen h-screen overflow-hidden"
    >
      <div className="bg-white w-full h-full flex flex-col overflow-hidden">
        <div className="px-6 py-3.5 border-b border-zinc-200 flex items-center justify-between gap-4 shrink-0 bg-white">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 border border-zinc-300 bg-zinc-50 flex items-center justify-center text-zinc-800">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base text-zinc-950 leading-tight">
                Configuración de Eliana POS
              </h3>
              <p className="text-[11px] text-zinc-500">
                Identidad comercial, conexión en red local y configuración paso a paso de impresoras, cajones y gramera
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 border border-zinc-300 hover:bg-zinc-100 text-xs font-semibold text-zinc-700 flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
            <span>Cerrar (Esc)</span>
          </button>
        </div>

        {/* Pestañas internas */}
        <div className="px-6 py-2.5 bg-zinc-50 border-b border-zinc-200 shrink-0">
          <div className="flex gap-2 max-w-5xl flex-wrap">
            {[
              ...(draft.rolTerminal === 'COMANDERO'
                ? []
                : [{ id: 'NEGOCIO' as const, label: '1. Giro e Identidad', icon: Store }]),
              { id: 'RED_LAN' as const, label: '2. Esta Terminal y Red', icon: Network },
              { id: 'HARDWARE' as const, label: '3. Impresoras, Cajones y Gramera', icon: Cpu },
              ...(canAccessSupportDiagnostics
                ? [{ id: 'SOPORTE' as const, label: '4. Soporte y Diagnóstico', icon: ShieldCheck }]
                : []),
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`flex-1 py-2.5 px-4 border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                    active
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5 text-xs">
          <div className="max-w-7xl mx-auto space-y-5">
          {tab === 'NEGOCIO' && (
            <>
              <div>
                <label className="font-bold text-zinc-800 block mb-1.5">
                  Perfil / Giro del Negocio (adapta los módulos automáticamente)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'RESTAURANTE' as GiroNegocio, title: 'Restaurante / Bar', desc: 'Mesas, Comandas, Domicilios y Propinas' },
                    { id: 'COMERCIO_RETAIL' as GiroNegocio, title: 'Comercio / Tienda', desc: 'Minimercado, Ferretería, Código de barras y Peso' },
                    { id: 'HIBRIDO' as GiroNegocio, title: 'Híbrido / Café', desc: 'Mostrador rápido + Mesas y Gramera' },
                  ].map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleChangeGiro(g.id)}
                      className={`p-3 rounded-lg border text-left cursor-pointer ${
                        draft.giro === g.id
                          ? 'bg-blue-50 border-blue-600 text-zinc-950'
                          : 'bg-white border-zinc-200 hover:border-zinc-400'
                      }`}
                    >
                      <div className="font-bold">{g.title}</div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">{g.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { key: 'habilitaMesas' as const, label: 'Mapa de Mesas (F2)' },
                  { key: 'habilitaDomicilios' as const, label: 'Domicilios (F3)' },
                  { key: 'habilitaComandasCocina' as const, label: 'Comandas Cocina' },
                  { key: 'habilitaPropinas' as const, label: 'Propinas' },
                ].map((sw) => (
                  <label
                    key={sw.key}
                    className="flex items-center gap-2 p-2.5 rounded-md border border-zinc-200 bg-zinc-50 cursor-pointer font-semibold text-zinc-800"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(draft[sw.key])}
                      onChange={(e) => setDraft({ ...draft, [sw.key]: e.target.checked })}
                    />
                    {sw.label}
                  </label>
                ))}
              </div>

              {/* Política Antifraude de Anulación de Comandados (WP-F3-06) */}
              <div className="p-3 border border-amber-200 bg-amber-50/60 space-y-2.5">
                <div>
                  <label className="font-bold text-zinc-900 block">
                    Política de Anulación de Ítems y Tickets Comandados
                  </label>
                  <p className="text-[11px] text-zinc-600 mt-0.5">
                    Define si Caja Principal puede anular comandas con motivo tipificado e impresión obligatoria sin pedir PIN de supervisor. Las Comanderas siempre permanecen bloqueadas.
                  </p>
                </div>
                <select
                  value={normalizePoliticaAnulacion(draft.politicaAnulacionComandados)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      politicaAnulacionComandados: e.target.value as PoliticaAnulacionComandados,
                    })
                  }
                  className="w-full px-2.5 py-2 border border-zinc-300 bg-white font-semibold text-xs text-zinc-900"
                >
                  <option value="CAJA_CON_AUDITORIA">
                    Caja Principal con Auditoría sin PIN (Recomendado — motivo tipificado + tirilla + revisión admin)
                  </option>
                  <option value="ESTRICTO_PIN">
                    Estricto con PIN Supervisor (Exige clave administrativa en toda anulación comandada)
                  </option>
                </select>
                {normalizePoliticaAnulacion(draft.politicaAnulacionComandados) === 'CAJA_CON_AUDITORIA' && (
                  <label className="flex items-center gap-2 p-2 bg-white border border-amber-200 cursor-pointer text-[11px] font-semibold text-zinc-800">
                    <input
                      type="checkbox"
                      checked={draft.permitirAnulacionAuditoriaEnSecundaria === true}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          permitirAnulacionAuditoriaEnSecundaria: e.target.checked,
                        })
                      }
                    />
                    <span>Permitir también en Cajas Secundarias de Facturación</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-200">
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Nombre Comercial (Ticket)</label>
                  <input
                    type="text"
                    value={draft.nombreComercial}
                    onChange={(e) => setDraft({ ...draft, nombreComercial: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">NIT / RUT</label>
                  <input
                    type="text"
                    value={draft.nit}
                    onChange={(e) => setDraft({ ...draft, nit: e.target.value })}
                    placeholder="Opcional"
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Dirección</label>
                  <input
                    type="text"
                    value={draft.direccion}
                    onChange={(e) => setDraft({ ...draft, direccion: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={draft.telefono}
                    onChange={(e) => setDraft({ ...draft, telefono: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">Nombre Impuesto</label>
                  <input
                    type="text"
                    value={draft.nombreImpuesto}
                    onChange={(e) => setDraft({ ...draft, nombreImpuesto: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700 block mb-1">% Impuesto (0, 8, 19)</label>
                  <input
                    type="number"
                    value={draft.porcentajeImpuesto}
                    onChange={(e) => setDraft({ ...draft, porcentajeImpuesto: Number(e.target.value || 0) })}
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="font-semibold text-zinc-700 block mb-1">
                    Régimen / Lema Fiscal en Ticket (ej. RESPONSABLE IMPUESTO AL CONSUMO)
                  </label>
                  <input
                    type="text"
                    value={draft.subtituloComercial}
                    onChange={(e) => setDraft({ ...draft, subtituloComercial: e.target.value })}
                    placeholder="Opcional"
                    className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                  />
                </div>
                {(draft.giro === 'RESTAURANTE' || draft.giro === 'HIBRIDO') && (
                  <div className="col-span-2 p-3 border border-zinc-200 bg-zinc-50/70 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-semibold text-zinc-800 text-xs">
                        Opciones Rápidas de Principio / Acompañamientos ({(draft.opcionesPrincipioMenu || []).length})
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({
                            ...prev,
                            opcionesPrincipioMenu: [...DEFAULT_OPCIONES_PRINCIPIO_MENU],
                          }));
                          setNuevoPrincipioInput('');
                        }}
                        className="px-2 py-1 border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Restaurar 13 base</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5 min-h-[34px]">
                      {(draft.opcionesPrincipioMenu || []).map((tag, idx) => (
                        <span
                          key={`${tag}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold"
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            title={`Quitar ${tag}`}
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                opcionesPrincipioMenu: (prev.opcionesPrincipioMenu || []).filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-amber-700 hover:text-red-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}
                      {(draft.opcionesPrincipioMenu || []).length === 0 && (
                        <span className="text-xs text-zinc-500 italic">
                          Sin opciones configuradas. Agrega al menos una o restaura las 13 base.
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={nuevoPrincipioInput}
                        onChange={(e) => setNuevoPrincipioInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleAddPrincipioInput();
                          }
                        }}
                        placeholder="Escribe un principio (ej. Habichuelas guisadas) o pega varios separados por coma..."
                        className="flex-1 px-2.5 py-1.5 border border-zinc-300 bg-white text-xs text-zinc-900 outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={handleAddPrincipioInput}
                        className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'RED_LAN' && (
            <div className="space-y-3">
              <div className="p-3.5 border border-zinc-200 bg-zinc-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    TERMINAL VINCULADA EN ESTE EQUIPO
                  </div>
                  <div className="text-sm font-bold text-zinc-950">
                    {draft.nombreCaja || 'CAJA PRINCIPAL'}{' '}
                    <span className="text-xs font-semibold text-blue-700">
                      ({draft.rolTerminal === 'PRINCIPAL'
                        ? 'Caja Principal'
                        : draft.rolTerminal === 'SECUNDARIA'
                          ? 'Caja Auxiliar'
                          : 'Comandero de Salón'})
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-600">
                    {draft.rolTerminal === 'PRINCIPAL'
                      ? `Servidor local activo en ${localIpDetected}:4545 para operar con cajas y comanderos incluso sin internet.`
                      : `Emparejado automáticamente con Caja Principal (${draft.ipCajaPrincipal || 'Detección automática'}).`}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyIp()}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 font-mono text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedIp ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedIp ? 'Copiada' : `IP: ${localIpDetected}`}
                  </button>
                </div>
              </div>

              {draft.rolTerminal === 'PRINCIPAL' && (
                <div className="p-3 border border-emerald-200 bg-emerald-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="font-bold text-emerald-950">App Móvil Android — ELIANA Comandero (.apk)</div>
                    <div className="text-[11px] text-emerald-800">
                      Instala el APK en los teléfonos de los meseros: funciona con datos móviles (4G/5G) o Wi-Fi eligiendo su comandera y contraseña, sin configurar IPs.
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                    {isTauriDesktop() && (
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await authorizeWindowsFirewallLan4545();
                          setLanTestStatus(r.message);
                        }}
                        className="px-3 py-1.5 bg-white hover:bg-emerald-100 border border-emerald-400 text-emerald-900 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                      >
                        Autorizar Firewall 4545
                      </button>
                    )}
                    <a
                      href="https://github.com/jungle13/lafincaweb/releases/download/comandero-apk-latest/ELIANA-Comandero.apk"
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold whitespace-nowrap text-center"
                    >
                      Descargar APK Android
                    </a>
                  </div>
                </div>
              )}

              {draft.rolTerminal !== 'PRINCIPAL' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAutoRedetectPrincipal()}
                    className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Re-detectar Caja Principal automáticamente
                  </button>
                </div>
              )}

              {draft.rolTerminal === 'COMANDERO' && (
                <div className="p-3 bg-sky-50 border border-sky-200 space-y-2">
                  <div className="font-bold text-sky-950">Opciones de Comandero de Salón</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-zinc-800">
                      <input
                        type="checkbox"
                        checked={draft.requierePinMeseroComandero !== false}
                        onChange={(e) => setDraft({ ...draft, requierePinMeseroComandero: e.target.checked })}
                        className="w-4 h-4"
                      />
                      <span>Solicitar PIN de 4 dígitos al mesero</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-zinc-800">
                      <input
                        type="checkbox"
                        checked={draft.imprimirComandasPorPrincipal !== false}
                        onChange={(e) => setDraft({ ...draft, imprimirComandasPorPrincipal: e.target.checked })}
                        className="w-4 h-4"
                      />
                      <span>Imprimir comandas vía Caja Principal</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="font-semibold text-zinc-700">Auto-bloqueo por inactividad (seg):</label>
                    <input
                      type="number"
                      min={10}
                      max={600}
                      value={draft.autoBloqueoMeseroSegundos ?? 45}
                      onChange={(e) => setDraft({ ...draft, autoBloqueoMeseroSegundos: Number(e.target.value || 45) })}
                      className="w-20 px-2 py-1 border border-zinc-300 font-bold bg-white"
                    />
                  </div>
                </div>
              )}

              {lanTestStatus && <div className="text-xs font-semibold text-blue-700">{lanTestStatus}</div>}

              {/* Resumen de solo lectura de impresoras asignadas + enlace directo a Impresoras */}
              <div className="p-3.5 border border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    Impresoras asignadas actualmente (solo lectura)
                  </div>
                  <div className="text-zinc-800">
                    <span className="font-semibold">Comandas:</span>{' '}
                    <span>{printerSummary.comandasLabel}</span>
                  </div>
                  <div className="text-zinc-800">
                    <span className="font-semibold">Precuentas y Recibos:</span>{' '}
                    <span>{printerSummary.precuentasLabel}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('HARDWARE')}
                  className="px-3.5 py-2 border border-zinc-900 bg-white hover:bg-zinc-100 text-zinc-900 font-semibold text-xs cursor-pointer shrink-0"
                >
                  Ir a Impresoras
                </button>
              </div>

              <div className="pt-2 border-t border-zinc-200 flex items-center justify-between">
                <span className="text-[11px] text-zinc-500">
                  ¿Necesitas cambiar este computador a otro rol o caja?
                </span>
                <button
                  type="button"
                  disabled={unbinding}
                  onClick={() => void handleUnbindThisPc()}
                  className="px-3 py-1.5 border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  {unbinding ? 'Liberando...' : 'Cambiar / Liberar Terminal'}
                </button>
              </div>
            </div>
          )}

          {tab === 'HARDWARE' && (
            <div className="space-y-4">
              {hwStatusMsg && (
                <div
                  className={`px-3 py-2 border text-xs font-medium ${
                    hwStatusMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {hwStatusMsg.text}
                </div>
              )}

              <AdminDispositivosCocinaTab
                rolTerminal={draft.rolTerminal}
                currentCajaId={currentBinding?.cajaId || null}
                notify={(type, text) => setHwStatusMsg({ type, text })}
              />

              <div className="border border-zinc-200 bg-zinc-50">
                <button
                  type="button"
                  onClick={() => setShowAdvancedHw((v) => !v)}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium text-zinc-700 flex items-center justify-between cursor-pointer"
                >
                  <span>Ajustes técnicos avanzados (Gramera serial / Pulso de cajón)</span>
                  <span>{showAdvancedHw ? 'Ocultar' : 'Mostrar'}</span>
                </button>

                {showAdvancedHw && (
                  <div className="p-4 border-t border-zinc-200 bg-white grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-semibold text-zinc-700 block mb-1">Protocolo de Gramera / Báscula</label>
                      <select
                        value={draft.modeloBascula}
                        onChange={(e) => setDraft({ ...draft, modeloBascula: e.target.value as ModeloBascula })}
                        className="w-full px-2.5 py-1.5 border border-zinc-300 font-semibold"
                      >
                        <option value="SERIAL_TIPO_A">Protocolo Serial Tipo A (Estándar Peso)</option>
                        <option value="SERIAL_TIPO_B">Protocolo Serial Tipo B</option>
                        <option value="SERIAL_TIPO_C">Protocolo Serial Tipo C (ENQ)</option>
                        <option value="SERIAL_TIPO_D">Protocolo Serial Tipo D</option>
                        <option value="GENERICA">Genérica Serial RS-232 / USB</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-semibold text-zinc-700 block mb-1">Puerto Serial Báscula</label>
                      <input
                        type="text"
                        value={draft.puertoBascula}
                        onChange={(e) => setDraft({ ...draft, puertoBascula: e.target.value })}
                        placeholder="COM3"
                        className="w-full px-2.5 py-1.5 border border-zinc-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-zinc-700 block mb-1">Pulso de Cajón Monedero</label>
                      <select
                        value={draft.modeloCajon}
                        onChange={(e) => setDraft({ ...draft, modeloCajon: e.target.value as ModeloCajon })}
                        className="w-full px-2.5 py-1.5 border border-zinc-300 font-semibold"
                      >
                        <option value="UNIVERSAL_RJ11">Pulso Universal RJ11 (Pin 2 + Pin 5 — Recomendado)</option>
                        <option value="PIN_2_STD">Pulso Estándar RJ11 (Pin 2)</option>
                        <option value="PIN_5_ALT">Pulso Alterno RJ11 (Pin 5)</option>
                        <option value="PULSO_RAPIDO">Pulso Rápido RJ11</option>
                        <option value="PULSO_CAMPANA">Pulso Corto (7ms)</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-semibold text-zinc-700 block mb-1">Ancho de Papel por Defecto</label>
                      <select
                        value={draft.anchoTicketMm}
                        onChange={(e) => setDraft({ ...draft, anchoTicketMm: Number(e.target.value) as 80 | 58 })}
                        className="w-full px-2.5 py-1.5 border border-zinc-300 font-semibold"
                      >
                        <option value={58}>58 mm (32 columnas — Rollo pequeño)</option>
                        <option value={80}>80 mm (42 columnas)</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {canAccessSupportDiagnostics && tab === 'SOPORTE' && (
            <div className="space-y-4">
              <div className="p-4 border border-zinc-200 bg-zinc-50 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      ESTADO DE BASE LOCAL Y COLA DE SINCRONIZACIÓN
                    </div>
                    <div className="text-sm font-bold text-zinc-950 mt-0.5">
                      eliana_pos_local.db (SQLite WAL)
                    </div>
                    <div className="text-[11px] text-zinc-700 mt-1">
                      {localDbInfo
                        ? `${localDbInfo.totalOrdenesLocales} órdenes guardadas en equipo · Cola Outbox: ${localDbInfo.pendingOutboxCount} · ${(localDbInfo.sizeBytes / 1024).toFixed(0)} KB`
                        : isTauriDesktop()
                          ? 'Motor local SQLite activo para operación 100% autónoma.'
                          : 'Modo navegador web (sin archivo SQLite nativo en este entorno).'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <span className="px-2.5 py-1 border border-zinc-300 bg-white text-zinc-800 font-semibold">
                      Pendientes: {pendingSyncCount}
                    </span>
                    <span
                      className={`px-2.5 py-1 border font-semibold ${
                        quarantinedCount > 0
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      En revisión: {quarantinedCount}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200">
                  {isTauriDesktop() && (
                    <button
                      type="button"
                      disabled={exportingBackup}
                      onClick={async () => {
                        setExportingBackup(true);
                        setBackupStatusMsg('');
                        const res = await exportLocalBackupNow();
                        setExportingBackup(false);
                        if (res.ok) {
                          setBackupStatusMsg(
                            `Copia local exportada (${res.data.ordenesExportadas} órdenes) en ${res.data.backupDir}`
                          );
                        } else {
                          setBackupStatusMsg(res.error);
                        }
                      }}
                      className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {exportingBackup ? 'Exportando...' : 'Exportar Respaldo Local (.DB / .CSV)'}
                    </button>
                  )}
                  {backupStatusMsg && backupStatusMsg.includes('en ') && (
                    <button
                      type="button"
                      onClick={() => {
                        const dir = backupStatusMsg.split('en ').pop() || '';
                        if (dir) void openLocalFolder(dir);
                      }}
                      className="px-3 py-2 border border-zinc-300 bg-white text-[11px] font-semibold text-zinc-800 cursor-pointer"
                    >
                      Abrir Carpeta
                    </button>
                  )}
                </div>

                {backupStatusMsg && (
                  <div className="text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5">
                    {backupStatusMsg}
                  </div>
                )}
              </div>

              <div className="p-4 border border-zinc-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="font-bold text-xs text-zinc-950">
                    Inspector Avanzado de Sincronización
                  </div>
                  <p className="text-[11px] text-zinc-600 mt-0.5">
                    Herramienta exclusiva de soporte para auditar el circuito cloud, cola local, reintentos y registros en revisión. Atajo rápido: <span className="font-mono font-semibold">Ctrl + Shift + Alt + D</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSyncInspector?.();
                  }}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
                >
                  Abrir Inspector Avanzado de Sincronización
                </button>
              </div>
            </div>
          )}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-zinc-50 flex justify-between items-center gap-3 border-t border-zinc-200 shrink-0">
          <span className="text-[11px] text-zinc-500">
            {saveErrorMsg ? (
              <span className="text-red-600 font-semibold">{saveErrorMsg}</span>
            ) : (
              'Los cambios de impresoras, cajones y principios se guardan en este equipo y en la nube.'
            )}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={savingSettings}
              onClick={onClose}
              className="px-4 py-2 border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={savingSettings}
              onClick={async () => {
                setSaveErrorMsg(null);
                setSavingSettings(true);
                try {
                  const isComanderoTerminal = draft.rolTerminal === 'COMANDERO';
                  const finalPrincipios = isComanderoTerminal
                    ? draft.opcionesPrincipioMenu || DEFAULT_OPCIONES_PRINCIPIO_MENU
                    : mergePrincipioTags(
                        draft.opcionesPrincipioMenu || [],
                        nuevoPrincipioInput
                      );
                  const nextDraft: ElianaPosConfig = {
                    ...draft,
                    opcionesPrincipioMenu:
                      finalPrincipios.length > 0 ? finalPrincipios : DEFAULT_OPCIONES_PRINCIPIO_MENU,
                  };
                  void syncLanNodeConfigToRust(nextDraft);
                  if (!isComanderoTerminal) {
                    const cachedEmp = loadCachedEmpresaConfig();
                    const mergedEmp = saveCachedEmpresaConfig({
                      ...cachedEmp,
                      nombre_comercial: nextDraft.nombreComercial,
                      nit: nextDraft.nit,
                      direccion: nextDraft.direccion,
                      telefono: nextDraft.telefono,
                      lema_fiscal: nextDraft.subtituloComercial,
                      mensaje_pie_ticket: nextDraft.mensajePieTicket,
                      impuesto_nombre: nextDraft.nombreImpuesto,
                      impuesto_pct: nextDraft.porcentajeImpuesto,
                      giro_negocio: nextDraft.giro,
                      opciones_principio_menu: nextDraft.opcionesPrincipioMenu,
                      politica_anulacion_comandados: normalizePoliticaAnulacion(
                        nextDraft.politicaAnulacionComandados
                      ),
                      permitir_anulacion_auditoria_secundaria:
                        nextDraft.permitirAnulacionAuditoriaEnSecundaria === true,
                    });
                    let empresaSyncFailed = false;
                    try {
                      const res = await posFetch('/api/empresa', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(mergedEmp),
                        timeoutMs: 5000,
                      });
                      if (res.ok) {
                        const json = await res.json();
                        if (json?.empresa) {
                          saveCachedEmpresaConfig(json.empresa);
                        }
                      } else {
                        empresaSyncFailed = true;
                      }
                    } catch {
                      // Fallback offline: se conserva en localStorage
                      empresaSyncFailed = true;
                    }
                    if (empresaSyncFailed && typeof window !== 'undefined') {
                      window.alert(
                        'Configuración guardada en este equipo (pendiente sincronizar datos de empresa al volver internet)'
                      );
                    }
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new Event('eliana-principios-updated'));
                    }
                  }
                  onSave(nextDraft);
                  onClose();
                } finally {
                  setSavingSettings(false);
                }
              }}
              className="px-5 py-2 bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold uppercase font-mono tracking-wider cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? 'Guardando...' : 'Guardar Configuración'}
            </button>
          </div>
        </div>
      </div>
    </ElianaModalScope>
  );
}
