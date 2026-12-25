'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  Minimize2,
  Monitor,
  Power,
  RefreshCw,
  Server,
  UtensilsCrossed,
} from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  computeUpdateProgressPercent,
  PosUpdateActionButton,
} from '@/components/pos/PosGlobalUpdateBanner';
import {
  BOUND_CAJA_CACHE_KEY,
  DESKTOP_SERVER_URL_KEY,
  getApiBaseUrl,
  parseJsonSafe,
  posFetch,
} from '@/lib/posApiClient';
import { loadElianaPosConfig, saveElianaPosConfig, type ElianaPosConfig } from '@/lib/posConfig';
import {
  closeDesktopApp,
  minimizeDesktopApp,
  syncLanNodeConfigToRust,
} from '@/lib/posHardwareBridge';
import {
  getLocalIpAddress,
  getOrCreateDeviceId,
  saveTerminalBinding,
  type TerminalBindingCache,
  type TerminalRoleKind,
} from '@/lib/terminalIdentity';
import type { PosCaja } from '@/components/pos/types';

interface PosFirstTimeTerminalWizardProps {
  onCompleted: (binding: TerminalBindingCache, config: ElianaPosConfig) => void;
  hasPendingUpdate?: boolean;
  targetUpdateVersion?: string | null;
  installingUpdate?: boolean;
  updateProgress?: { downloaded: number; total: number | null; phase?: string } | number | null;
  updateError?: string | null;
  onInstallAndRestart?: () => void;
}

interface PrincipalInfo {
  id: string;
  nombre: string;
  ip_local: string;
  vinculada?: boolean;
}

export default function PosFirstTimeTerminalWizard({
  onCompleted,
  hasPendingUpdate = false,
  targetUpdateVersion = null,
  installingUpdate = false,
  updateProgress = null,
  updateError = null,
  onInstallAndRestart,
}: PosFirstTimeTerminalWizardProps) {
  const [selectedRole, setSelectedRole] = useState<TerminalRoleKind | null>(null);
  const [cajasCatalogo, setCajasCatalogo] = useState<PosCaja[]>([]);
  const [principalInfo, setPrincipalInfo] = useState<PrincipalInfo | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [localIp, setLocalIp] = useState('');
  const [deviceId] = useState(() => getOrCreateDeviceId());

  const [selectedCajaId, setSelectedCajaId] = useState('');
  const [terminalPassword, setTerminalPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [completedStep, setCompletedStep] = useState<{
    binding: TerminalBindingCache;
    config: ElianaPosConfig;
  } | null>(null);
  const [copiedIp, setCopiedIp] = useState(false);

  const [showServerCfg, setShowServerCfg] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [usingLanFallback, setUsingLanFallback] = useState(false);
  const [lanHostInput, setLanHostInput] = useState(() => {
    const cfg = loadElianaPosConfig();
    return cfg.ipCajaPrincipal || '127.0.0.1:4545';
  });

  const loadTerminals = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const ip = await getLocalIpAddress();
      if (ip) setLocalIp(ip);
      const res = await posFetch(
        `/api/pos/cajas?device_id=${encodeURIComponent(deviceId)}&ip=${encodeURIComponent(ip)}&include_comanderos=1&issue_token=1`,
        { timeoutMs: 8000 }
      );
      const parsed = await parseJsonSafe<{
        success?: boolean;
        error?: string;
        bound?: boolean;
        boundCaja?: PosCaja;
        principalInfo?: PrincipalInfo | null;
        cajas?: PosCaja[];
        cajasCatalogo?: PosCaja[];
        device_token?: string;
      }>(res);
      const data = parsed.data;
      if (!res.ok || !parsed.ok || !data?.success) {
        throw new Error(
          data?.error ||
            (!parsed.ok
              ? `Servidor ELIANA no disponible temporalmente (HTTP ${res.status}). Verifica la conexión o usa el respaldo en red local.`
              : 'No se pudo consultar el listado de terminales.')
        );
      }

      // Si este device_id ya estaba vinculado en la nube (por ejemplo tras reinstalar), restaurar al instante
      if (data.bound && data.boundCaja) {
        const b = data.boundCaja as PosCaja;
        const pInfo = (data.principalInfo as PrincipalInfo | null) || null;
        const derivedRole: TerminalRoleKind =
          b.tipo_terminal === 'COMANDERO_SALON'
            ? 'COMANDERO'
            : b.es_principal
              ? 'PRINCIPAL'
              : 'SECUNDARIA';
        const ipPrincipal =
          derivedRole === 'PRINCIPAL'
            ? '127.0.0.1:4545'
            : pInfo?.ip_local
              ? pInfo.ip_local.includes(':')
                ? pInfo.ip_local
                : `${pInfo.ip_local}:4545`
              : '';
        const prevCfg = loadElianaPosConfig();
        const nextCfg: ElianaPosConfig = {
          ...prevCfg,
          rolTerminal: derivedRole,
          nombreCaja: b.nombre,
          ipCajaPrincipal: ipPrincipal || prevCfg.ipCajaPrincipal,
        };
        saveElianaPosConfig(nextCfg);
        try {
          localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(b));
        } catch {
          // ignore
        }
        void syncLanNodeConfigToRust(nextCfg, deviceId);
        const restoredBinding: TerminalBindingCache = {
          deviceId,
          cajaId: b.id,
          cajaNombre: b.nombre,
          rolTerminal: derivedRole,
          esPrincipal: Boolean(b.es_principal),
          ipCajaPrincipal: nextCfg.ipCajaPrincipal,
          deviceToken: data.device_token ? String(data.device_token) : undefined,
          pairedAt: new Date().toISOString(),
        };
        await saveTerminalBinding(restoredBinding);
        onCompleted(restoredBinding, nextCfg);
        return;
      }

      setCajasCatalogo((data.cajasCatalogo as PosCaja[]) || []);
      setPrincipalInfo((data.principalInfo as PrincipalInfo | null) || null);
      setUsingLanFallback(false);
    } catch (err: unknown) {
      // Fallback local contra Caja Principal LAN (/lan/terminals)
      try {
        const cleanHost = (lanHostInput || '127.0.0.1:4545').trim().replace(/^https?:\/\//i, '');
        const hostWithPort = cleanHost.includes(':') ? cleanHost : `${cleanHost}:4545`;
        const lanRes = await fetch(`http://${hostWithPort}/lan/terminals`, { cache: 'no-store' });
        const lanData = await lanRes.json();
        if (lanRes.ok && lanData?.success && Array.isArray(lanData.cajasCatalogo)) {
          setCajasCatalogo(lanData.cajasCatalogo as PosCaja[]);
          setPrincipalInfo((lanData.principalInfo as PrincipalInfo | null) || null);
          setUsingLanFallback(true);
          setCatalogError(null);
          return;
        }
      } catch {
        // continuar al error estándar si tampoco responde LAN
      }
      setUsingLanFallback(false);
      setCatalogError(
        err instanceof Error
          ? err.message
          : 'Sin conexión con el servidor ELIANA. Verifica tu acceso a internet para el seteo inicial.'
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, [deviceId, onCompleted, lanHostInput]);

  useEffect(() => {
    void loadTerminals();
  }, [loadTerminals]);

  const matchingTerminals = useMemo(() => {
    if (!selectedRole) return [];
    return cajasCatalogo.filter((c) => {
      if (selectedRole === 'PRINCIPAL') return Boolean(c.es_principal);
      if (selectedRole === 'COMANDERO') return c.tipo_terminal === 'COMANDERO_SALON';
      return !c.es_principal && c.tipo_terminal !== 'COMANDERO_SALON';
    });
  }, [cajasCatalogo, selectedRole]);

  useEffect(() => {
    if (!selectedRole) {
      setSelectedCajaId('');
      return;
    }
    const firstFree = matchingTerminals.find((c) => !c.vinculada) || matchingTerminals[0];
    setSelectedCajaId(firstFree?.id || '');
    setTerminalPassword('');
    setSubmitError(null);
  }, [selectedRole, matchingTerminals]);

  const handleBindTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRole || !selectedCajaId) {
      setSubmitError('Selecciona la terminal a configurar.');
      return;
    }
    if (!terminalPassword.trim()) {
      setSubmitError('Ingresa la contraseña de esta terminal.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const ip = localIp || (await getLocalIpAddress());
      let res: Response;
      if (usingLanFallback) {
        const cleanHost = (lanHostInput || '127.0.0.1:4545').trim().replace(/^https?:\/\//i, '');
        const hostWithPort = cleanHost.includes(':') ? cleanHost : `${cleanHost}:4545`;
        res = await fetch(`http://${hostWithPort}/lan/bind-terminal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            caja_id: selectedCajaId,
            password_caja: terminalPassword.trim(),
            device_id: deviceId,
            ip_local: ip && ip !== 'WEB' ? ip : '',
          }),
        });
      } else {
        res = await posFetch('/api/pos/cajas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'VINCULAR_Y_VALIDAR_CAJA',
            caja_id: selectedCajaId,
            password_caja: terminalPassword.trim(),
            device_id: deviceId,
            ip_local: ip && ip !== 'WEB' ? ip : '',
          }),
          timeoutMs: 8000,
        });
      }
      const parsed = await parseJsonSafe<{
        success?: boolean;
        error?: string;
        caja?: PosCaja;
        principalInfo?: PrincipalInfo | null;
        device_token?: string;
      }>(res);
      const data = parsed.data;
      if (!res.ok || !parsed.ok || !data?.success || !data?.caja) {
        throw new Error(
          data?.error ||
            (!parsed.ok
              ? `Servidor ELIANA no disponible temporalmente (HTTP ${res.status}). Verifica la conexión o usa el respaldo en red local.`
              : 'No se pudo vincular la terminal.')
        );
      }

      const bound = data.caja as PosCaja;
      const pInfo = (data.principalInfo as PrincipalInfo | null) || principalInfo;
      const principalHost =
        selectedRole === 'PRINCIPAL'
          ? '127.0.0.1:4545'
          : pInfo?.ip_local
            ? pInfo.ip_local.includes(':')
              ? pInfo.ip_local
              : `${pInfo.ip_local}:4545`
            : '';

      const prevCfg = loadElianaPosConfig();
      const nextCfg: ElianaPosConfig = {
        ...prevCfg,
        rolTerminal: selectedRole,
        nombreCaja: bound.nombre,
        ipCajaPrincipal: principalHost || prevCfg.ipCajaPrincipal,
        startupScreen: selectedRole === 'COMANDERO' ? 'POS_VENTAS' : prevCfg.startupScreen,
      };
      saveElianaPosConfig(nextCfg);
      try {
        localStorage.setItem(BOUND_CAJA_CACHE_KEY, JSON.stringify(bound));
      } catch {
        // ignore
      }
      void syncLanNodeConfigToRust(nextCfg, deviceId);

      const binding: TerminalBindingCache = {
        deviceId,
        cajaId: bound.id,
        cajaNombre: bound.nombre,
        rolTerminal: selectedRole,
        esPrincipal: Boolean(bound.es_principal),
        ipCajaPrincipal: nextCfg.ipCajaPrincipal,
        deviceToken: data.device_token ? String(data.device_token) : undefined,
        pairedAt: new Date().toISOString(),
      };
      await saveTerminalBinding(binding);

      if (selectedRole === 'PRINCIPAL') {
        setCompletedStep({ binding, config: nextCfg });
      } else {
        onCompleted(binding, nextCfg);
      }
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Error vinculando terminal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyIp = async () => {
    const clean = localIp && localIp !== 'WEB' ? localIp : '127.0.0.1';
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedIp(true);
      setTimeout(() => setCopiedIp(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#111111] flex items-center justify-center p-4 relative select-none">
      <div className="fixed top-3 right-3 flex items-center gap-1.5 z-20">
        <PosUpdateActionButton
          available={hasPendingUpdate}
          targetVersion={targetUpdateVersion}
          installing={installingUpdate}
          progress={
            typeof updateProgress === 'number'
              ? updateProgress
              : computeUpdateProgressPercent(updateProgress)
          }
          error={updateError}
          onTriggerUpdate={onInstallAndRestart}
          compact
        />
        <button
          type="button"
          onClick={() => void minimizeDesktopApp()}
          className="px-2.5 py-1.5 bg-white border border-zinc-200 hover:bg-zinc-100 text-[#111111] font-mono text-[10px] uppercase tracking-wider cursor-pointer flex items-center gap-1"
        >
          <Minimize2 className="w-3 h-3" />
          Minimizar
        </button>
        <button
          type="button"
          onClick={() => void closeDesktopApp()}
          className="px-2.5 py-1.5 bg-white border border-red-300 hover:bg-red-50 text-red-700 font-mono text-[10px] uppercase tracking-wider cursor-pointer flex items-center gap-1"
        >
          <Power className="w-3 h-3" />
          Cerrar
        </button>
      </div>

      <div className="w-full max-w-2xl bg-white border border-zinc-200 p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 pb-4">
          <div className="space-y-1">
            <ElianaBrandLogo variant="pos" theme="light" size="sm" />
            <h1 className="text-lg font-bold text-zinc-950">
              {completedStep
                ? 'Caja Principal lista para operar'
                : 'Configuración Inicial de este Equipo'}
            </h1>
            <p className="text-xs text-zinc-600">
              {completedStep
                ? 'Este equipo quedó guardado como la Caja Principal del establecimiento.'
                : 'Selecciona qué función cumplirá este computador. Solo se configura una vez.'}
            </p>
          </div>
          {localIp && localIp !== 'WEB' && (
            <span className="px-2.5 py-1 bg-zinc-50 border border-zinc-200 font-mono text-[11px] font-semibold text-zinc-700 shrink-0">
              IP: {localIp}
            </span>
          )}
        </div>

        {completedStep ? (
          <div className="space-y-5">
            <div className="p-4 border border-emerald-300 bg-emerald-50 space-y-2">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>{completedStep.binding.cajaNombre} activada correctamente</span>
              </div>
              <p className="text-xs text-emerald-800 leading-relaxed">
                Los demás computadores (Caja Auxiliar y Comanderos) se conectarán automáticamente a este equipo, incluso si se llega a caer el internet.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-2">
                <div className="px-3 py-1.5 bg-white border border-emerald-300 font-mono text-xs font-bold text-zinc-900">
                  IP Local: {localIp && localIp !== 'WEB' ? localIp : '127.0.0.1'}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyIp()}
                  className="px-3 py-1.5 bg-white hover:bg-zinc-50 border border-emerald-300 text-emerald-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedIp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedIp ? 'IP Copiada' : 'Copiar IP'}
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => onCompleted(completedStep.binding, completedStep.config)}
                className="px-5 py-3 bg-[#111111] hover:bg-zinc-800 text-white font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
              >
                <span>Ir a Iniciar Sesión</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : loadingCatalog ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 className="w-6 h-6 animate-spin text-zinc-700" />
            <span>Conectando con ELIANA para cargar las terminales...</span>
          </div>
        ) : catalogError ? (
          <div className="space-y-4">
            <div className="p-4 border border-red-200 bg-red-50 text-xs text-red-800 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <div>
                <div className="font-bold">No se pudo conectar con el servidor</div>
                <p className="mt-0.5">{catalogError}</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowServerCfg((v) => !v)}
                className="text-xs font-mono text-zinc-600 hover:text-zinc-950 underline underline-offset-2 cursor-pointer"
              >
                Servidor: {serverUrl} (Cambiar)
              </button>
              <button
                type="button"
                onClick={() => void loadTerminals()}
                className="px-4 py-2.5 bg-[#111111] text-white text-xs font-bold uppercase font-mono flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reintentar
              </button>
            </div>
          </div>
        ) : !selectedRole ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setSelectedRole('PRINCIPAL')}
                className="p-4 border border-zinc-200 hover:border-[#111111] hover:bg-zinc-50 text-left space-y-2 cursor-pointer transition-colors"
              >
                <div className="w-9 h-9 bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
                  <Server className="w-5 h-5" />
                </div>
                <div className="font-bold text-sm text-zinc-950">1. Caja Principal</div>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Cobra cuentas, abre cajón, imprime comandas de cocina y coordina las demás terminales.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSelectedRole('SECUNDARIA')}
                className="p-4 border border-zinc-200 hover:border-[#111111] hover:bg-zinc-50 text-left space-y-2 cursor-pointer transition-colors"
              >
                <div className="w-9 h-9 bg-zinc-100 border border-zinc-300 flex items-center justify-center text-zinc-800">
                  <Monitor className="w-5 h-5" />
                </div>
                <div className="font-bold text-sm text-zinc-950">2. Caja Auxiliar</div>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Segundo punto de cobro con cajón independiente. Se conecta sola a la Caja Principal.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSelectedRole('COMANDERO')}
                className="p-4 border border-zinc-200 hover:border-[#111111] hover:bg-zinc-50 text-left space-y-2 cursor-pointer transition-colors"
              >
                <div className="w-9 h-9 bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <UtensilsCrossed className="w-5 h-5" />
                </div>
                <div className="font-bold text-sm text-zinc-950">3. Comandero</div>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Para meseros en salón. Entra directo con PIN de 4 dígitos, sin pedir usuario ni clave personal.
                </p>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleBindTerminal(e)} className="space-y-4">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelectedRole(null)}
                className="text-xs font-semibold text-zinc-600 hover:text-zinc-950 flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Cambiar tipo de terminal
              </button>
              <span className="px-2.5 py-0.5 bg-zinc-100 border border-zinc-200 font-mono text-[11px] font-bold text-zinc-800">
                {selectedRole === 'PRINCIPAL'
                  ? 'CAJA PRINCIPAL'
                  : selectedRole === 'SECUNDARIA'
                    ? 'CAJA AUXILIAR'
                    : 'COMANDERO DE SALÓN'}
              </span>
            </div>

            {submitError && (
              <div className="p-3 border border-red-200 bg-red-50 text-xs text-red-800 font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{submitError}</span>
              </div>
            )}

            {matchingTerminals.length === 0 ? (
              <div className="p-4 border border-amber-200 bg-amber-50 text-xs text-amber-900">
                No hay terminales de este tipo creadas en <b>Administración POS → Cajas</b>. Créala desde el panel web y haz clic en Reintentar.
              </div>
            ) : (
              <>
                <div>
                  <label className="block font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1.5">
                    Selecciona la terminal para este PC
                  </label>
                  <select
                    value={selectedCajaId}
                    onChange={(e) => setSelectedCajaId(e.target.value)}
                    className="w-full px-3 py-2.5 border border-zinc-300 bg-white text-sm font-bold outline-none focus:border-[#111111]"
                  >
                    {matchingTerminals.map((c) => (
                      <option key={c.id} value={c.id} disabled={Boolean(c.vinculada)}>
                        {c.nombre} {c.vinculada ? '(Ya vinculada en otro equipo)' : '(Disponible)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1.5">
                    Contraseña de esta terminal
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      autoFocus
                      type="password"
                      required
                      value={terminalPassword}
                      onChange={(e) => setTerminalPassword(e.target.value)}
                      placeholder="Ej: 1234"
                      className="w-full pl-9 pr-3 py-2.5 border border-zinc-300 bg-white text-sm font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                </div>

                {selectedRole !== 'PRINCIPAL' && (
                  <div className="p-3 bg-zinc-50 border border-zinc-200 text-xs text-zinc-600">
                    {principalInfo?.ip_local ? (
                      <>
                        Se emparejará automáticamente con <b>{principalInfo.nombre}</b> ({principalInfo.ip_local}).
                      </>
                    ) : (
                      'Se emparejará automáticamente con la Caja Principal apenas esté activa.'
                    )}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200">
                  <button
                    type="button"
                    onClick={() => void loadTerminals()}
                    className="px-3.5 py-2.5 border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
                  >
                    Actualizar lista
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !selectedCajaId}
                    className="px-5 py-2.5 bg-[#111111] hover:bg-zinc-800 disabled:opacity-50 text-white font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>{submitting ? 'Vinculando...' : 'Vincular y Continuar'}</span>
                  </button>
                </div>
              </>
            )}
          </form>
        )}

        {showServerCfg && (
          <div className="pt-3 border-t border-zinc-200 flex gap-2">
            <input
              type="text"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              className="flex-1 px-2.5 py-1.5 border border-zinc-300 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => {
                localStorage.setItem(DESKTOP_SERVER_URL_KEY, serverUrl.trim());
                setShowServerCfg(false);
                void loadTerminals();
              }}
              className="px-3 py-1.5 bg-[#111111] text-white font-mono text-[10px] font-bold uppercase cursor-pointer"
            >
              Guardar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
