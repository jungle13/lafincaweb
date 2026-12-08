'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Network, RefreshCw, Settings, Store, Unlink, X } from 'lucide-react';
import {
  getPresetForGiro,
  type ElianaPosConfig,
  type GiroNegocio,
  type ModeloBascula,
  type ModeloCajon,
} from '@/lib/posConfig';
import { loadCachedEmpresaConfig, saveCachedEmpresaConfig } from '@/lib/empresaConfig';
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
import AdminDispositivosCocinaTab from '@/components/admin-pos/AdminDispositivosCocinaTab';

interface PosTerminalSettingsModalProps {
  config: ElianaPosConfig;
  onSave: (next: ElianaPosConfig) => void;
  onClose: () => void;
}

export default function PosTerminalSettingsModal({
  config,
  onSave,
  onClose,
}: PosTerminalSettingsModalProps) {
  const [tab, setTab] = useState<'NEGOCIO' | 'RED_LAN' | 'HARDWARE'>('NEGOCIO');
  const [draft, setDraft] = useState<ElianaPosConfig>(config);
  const [localIpDetected, setLocalIpDetected] = useState<string>('127.0.0.1');
  const [lanTestStatus, setLanTestStatus] = useState<string>('');
  const [copiedIp, setCopiedIp] = useState(false);
  const [unbinding, setUnbinding] = useState(false);
  const [hwStatusMsg, setHwStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAdvancedHw, setShowAdvancedHw] = useState(false);
  const [localDbInfo, setLocalDbInfo] = useState<LocalDbStatusInfo | null>(null);
  const [backupStatusMsg, setBackupStatusMsg] = useState<string>('');
  const [exportingBackup, setExportingBackup] = useState(false);
  const currentBinding = loadTerminalBindingSync();

  useEffect(() => {
    getLocalLanIp().then((ip) => setLocalIpDetected(ip));
    if (isTauriDesktop()) {
      void getLocalDbStatus().then((r) => {
        if (r.ok) setLocalDbInfo(r.data);
      });
    }
  }, []);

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
          <div className="flex gap-2 max-w-4xl">
            {[
              { id: 'NEGOCIO' as const, label: '1. Giro e Identidad', icon: Store },
              { id: 'RED_LAN' as const, label: '2. Esta Terminal y Red', icon: Network },
              { id: 'HARDWARE' as const, label: '3. Impresoras, Cajones y Gramera', icon: Cpu },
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

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs">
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
                  <div className="col-span-2">
                    <label className="font-semibold text-zinc-700 block mb-1">
                      Opciones Rápidas de Principio / Acompañamientos (separadas por coma, editables por empresa)
                    </label>
                    <input
                      type="text"
                      value={(draft.opcionesPrincipioMenu || []).join(', ')}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          opcionesPrincipioMenu: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="Ej. Frijoles, Lentejas, Garbanzos, Arveja..."
                      className="w-full px-2.5 py-1.5 border border-zinc-300 rounded-md"
                    />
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

              {isTauriDesktop() && (
                <div className="p-3.5 border border-zinc-200 bg-zinc-50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                        BASE DE DATOS LOCAL SQLITE (WAL) Y RESPALDOS SIN INTERNET
                      </div>
                      <div className="text-[11px] text-zinc-700 mt-0.5">
                        {localDbInfo
                          ? `${localDbInfo.totalOrdenesLocales} órdenes guardadas en equipo · Cola Outbox: ${localDbInfo.pendingOutboxCount} · ${(localDbInfo.sizeBytes / 1024).toFixed(0)} KB`
                          : 'Motor local SQLite activo para operación 100% autónoma sin internet.'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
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
                        className="px-3 py-1.5 bg-zinc-900 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {exportingBackup ? 'Exportando...' : 'Exportar Copia Local (.DB + Excel CSV)'}
                      </button>
                      {backupStatusMsg && backupStatusMsg.includes('en ') && (
                        <button
                          type="button"
                          onClick={() => {
                            const dir = backupStatusMsg.split('en ').pop() || '';
                            if (dir) void openLocalFolder(dir);
                          }}
                          className="px-2.5 py-1.5 border border-zinc-300 bg-white text-[11px] font-semibold text-zinc-800 cursor-pointer"
                        >
                          Abrir Carpeta
                        </button>
                      )}
                    </div>
                  </div>
                  {backupStatusMsg && (
                    <div className="text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5">
                      {backupStatusMsg}
                    </div>
                  )}
                </div>
              )}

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
                  <span>Ajustes técnicos avanzados (Gramera serial / IP manual de respaldo)</span>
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
                      <label className="font-semibold text-zinc-700 block mb-1">Cola USB o IP Respaldo</label>
                      <input
                        type="text"
                        value={draft.ipImpresora}
                        onChange={(e) => setDraft({ ...draft, ipImpresora: e.target.value })}
                        placeholder="usb:default"
                        className="w-full px-2.5 py-1.5 border border-zinc-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-zinc-700 block mb-1">Ancho de Papel</label>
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
          </div>
        </div>

        <div className="px-6 py-3.5 bg-zinc-50 flex justify-between items-center gap-3 border-t border-zinc-200 shrink-0">
          <span className="text-[11px] text-zinc-500">
            Los cambios de impresoras y cajones por terminal se aplican en caliente; pulsa Guardar para confirmar ajustes locales.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              onClick={() => {
                void syncLanNodeConfigToRust(draft);
                const cachedEmp = loadCachedEmpresaConfig();
                const mergedEmp = saveCachedEmpresaConfig({
                  ...cachedEmp,
                  nombre_comercial: draft.nombreComercial,
                  nit: draft.nit,
                  direccion: draft.direccion,
                  telefono: draft.telefono,
                  lema_fiscal: draft.subtituloComercial,
                  mensaje_pie_ticket: draft.mensajePieTicket,
                  impuesto_nombre: draft.nombreImpuesto,
                  impuesto_pct: draft.porcentajeImpuesto,
                  giro_negocio: draft.giro,
                  opciones_principio_menu: draft.opcionesPrincipioMenu || [],
                });
                void posFetch('/api/empresa', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(mergedEmp),
                  timeoutMs: 4000,
                }).catch(() => {});
                onSave(draft);
                onClose();
              }}
              className="px-5 py-2 bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold uppercase font-mono tracking-wider cursor-pointer"
            >
              Guardar Configuración
            </button>
          </div>
        </div>
      </div>
    </ElianaModalScope>
  );
}
