'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Smartphone,
  Wifi,
} from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { PosUpdateActionButton } from '@/components/pos/PosGlobalUpdateBanner';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import {
  bindCloudTerminal,
  bindLanTerminal,
  DEFAULT_CLOUD_URL,
  discoverPrimaryServerOnSubnet,
  fetchCloudComanderos,
  fetchLanTerminals,
  getOrCreateComanderoDeviceId,
  normalizeHostIp,
  probeLanHost,
  type ComanderoLanConfig,
  type LanTerminalInfo,
} from '@/lib/comanderoLanClient';

interface ComanderoLanSetupScreenProps {
  initialConfig: ComanderoLanConfig;
  themeMode: 'LIGHT' | 'DARK';
  canCancel?: boolean;
  updateAvailableVersion?: string | null;
  onTriggerUpdate?: () => void;
  onCancel?: () => void;
  onConnected: (nextConfig: ComanderoLanConfig) => void;
}

const SUBNET_PRESETS = ['192.168.1', '192.168.80', '192.168.0', '192.168.10', '192.168.20', '192.168.100'];

export default function ComanderoLanSetupScreen({
  initialConfig,
  themeMode,
  canCancel = false,
  updateAvailableVersion = null,
  onTriggerUpdate,
  onCancel,
  onConnected,
}: ComanderoLanSetupScreenProps) {
  const t = getComanderoTheme(themeMode);
  const deviceId = initialConfig.deviceId || getOrCreateComanderoDeviceId();
  const [cloudUrl, setCloudUrl] = useState(() => {
    if (initialConfig.cloudUrl) return initialConfig.cloudUrl;
    if (typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin) && !window.location.origin.includes('localhost')) {
      return window.location.origin;
    }
    return DEFAULT_CLOUD_URL;
  });

  const [terminals, setTerminals] = useState<LanTerminalInfo[]>([]);
  const [principalIpLocal, setPrincipalIpLocal] = useState(initialConfig.hostIp || '');
  const [selectedCajaId, setSelectedCajaId] = useState(initialConfig.boundCajaId || '');
  const [terminalPassword, setTerminalPassword] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [binding, setBinding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cloudReady, setCloudReady] = useState(false);

  // Modo LAN de respaldo (oculto por defecto; solo si no hay internet al configurar)
  const [showEmergencyLan, setShowEmergencyLan] = useState(false);
  const [lanIp, setLanIp] = useState(initialConfig.hostIp || '');
  const [scanningLan, setScanningLan] = useState(false);
  const [lanDetectedLabel, setLanDetectedLabel] = useState<string | null>(null);

  const loadFromCloud = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    const res = await fetchCloudComanderos(cloudUrl, deviceId);
    if (res.ok) {
      setCloudReady(true);
      setTerminals(res.terminals);
      if (res.principalIpLocal) setPrincipalIpLocal(res.principalIpLocal);

      if (res.boundCaja && (initialConfig.deviceToken || res.issuedToken)) {
        onConnected({
          ...initialConfig,
          cloudUrl,
          hostIp: res.principalIpLocal || initialConfig.hostIp,
          deviceToken: res.issuedToken || initialConfig.deviceToken,
          deviceId,
          boundCajaId: res.boundCaja.id,
          boundCajaNombre: res.boundCaja.nombre,
          theme: themeMode,
        });
        return;
      }

      const mine = res.terminals.find((c) => c.device_id === deviceId);
      const firstFree = res.terminals.find((c) => !c.vinculada);
      setSelectedCajaId(mine?.id || firstFree?.id || res.terminals[0]?.id || '');
    } else {
      setCloudReady(false);
      setErrorMsg(res.error || 'Sin acceso a internet. Usa el modo Wi-Fi local abajo si estás en el restaurante.');
    }
    setLoadingList(false);
  }, [cloudUrl, deviceId, initialConfig, onConnected, themeMode]);

  useEffect(() => {
    void loadFromCloud();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEmergencyLanSearch = async () => {
    setScanningLan(true);
    setErrorMsg(null);
    setLanDetectedLabel(null);
    try {
      const candidateIp = lanIp || principalIpLocal;
      let found = candidateIp ? await probeLanHost(normalizeHostIp(candidateIp), 4545, 1400) : null;
      if (!found || !found.isPrimaryServer) {
        const dynPrefix =
          principalIpLocal && principalIpLocal.split('.').length === 4
            ? principalIpLocal.split('.').slice(0, 3).join('.')
            : '';
        const subnetsToScan = dynPrefix
          ? [dynPrefix, ...SUBNET_PRESETS.filter((p) => p !== dynPrefix)]
          : SUBNET_PRESETS;
        for (const prefix of subnetsToScan) {
          found = await discoverPrimaryServerOnSubnet(prefix, 4545);
          if (found) break;
        }
      }
      if (!found) {
        if (cloudReady) {
          setShowEmergencyLan(false);
          setErrorMsg(
            'Tu router Wi-Fi aísla los celulares del cable Ethernet (AP Isolation), pero tienes conexión activa: elige tu comandera arriba, pon su contraseña y toca "Vincular y Entrar".'
          );
        } else {
          setErrorMsg('No se encontró Caja Principal en el Wi-Fi local y no hay acceso a internet.');
        }
        return;
      }
      setLanIp(found.hostIp);
      setLanDetectedLabel(`${found.cajaNombre || 'CAJA PRINCIPAL'} (${found.hostIp})`);
      const listRes = await fetchLanTerminals(found.hostIp, 4545, '');
      if (listRes.ok) {
        const comanderos = listRes.terminals.filter((x) => x.tipo_terminal === 'COMANDERO_SALON');
        setTerminals(comanderos);
        const firstFree = comanderos.find((c) => !c.vinculada);
        setSelectedCajaId(firstFree?.id || comanderos[0]?.id || '');
      }
    } finally {
      setScanningLan(false);
    }
  };

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCajaId) {
      setErrorMsg('Selecciona una comandera de la lista.');
      return;
    }
    if (!terminalPassword.trim()) {
      setErrorMsg('Ingresa la contraseña de esta comandera.');
      return;
    }

    setBinding(true);
    setErrorMsg(null);
    try {
      if (cloudReady) {
        const res = await bindCloudTerminal(cloudUrl, {
          cajaId: selectedCajaId,
          password: terminalPassword.trim(),
          deviceId,
        });
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        onConnected({
          hostIp: res.principalIpLocal || principalIpLocal || '',
          port: 4545,
          cloudUrl,
          deviceToken: res.deviceToken,
          establishmentNodeId: initialConfig.establishmentNodeId || '',
          deviceId,
          boundCajaId: res.terminal.id,
          boundCajaNombre: res.terminal.nombre,
          lanKey: '',
          theme: themeMode,
        });
        return;
      }

      // Respaldo LAN si se vinculó sin internet
      const cleanIp = normalizeHostIp(lanIp);
      if (!cleanIp) {
        setErrorMsg('Conecta el celular a internet o busca la Caja Principal en Wi-Fi local.');
        return;
      }
      const res = await bindLanTerminal(cleanIp, 4545, '', {
        cajaId: selectedCajaId,
        password: terminalPassword.trim(),
        deviceId,
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      onConnected({
        hostIp: cleanIp,
        port: 4545,
        cloudUrl,
        deviceToken: '',
        establishmentNodeId: initialConfig.establishmentNodeId || '',
        deviceId,
        boundCajaId: res.terminal.id,
        boundCajaNombre: res.terminal.nombre,
        lanKey: '',
        theme: themeMode,
      });
    } finally {
      setBinding(false);
    }
  };

  return (
    <div
      data-pos-theme={themeMode}
      className={`eliana-pos-editorial fixed inset-0 w-full h-dvh-safe ${t.canvas} flex flex-col overflow-y-auto safe-area-pb`}
    >
      <header className={`px-4 py-3 ${t.surface} border-b ${t.border} flex items-center justify-between shrink-0`}>
        <div className="flex items-center gap-2.5">
          {canCancel && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className={`w-9 h-9 border ${t.secondaryBtn} flex items-center justify-center cursor-pointer`}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <ElianaBrandLogo variant="pos" theme={t.isDark ? 'dark' : 'light'} size="sm" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {updateAvailableVersion && onTriggerUpdate && (
            <PosUpdateActionButton
              available={true}
              targetVersion={updateAvailableVersion}
              onTriggerUpdate={onTriggerUpdate}
              compact
            />
          )}
          <span className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] px-2 py-1 border ${t.border} ${t.panel}`}>
            COMANDERO MÓVIL
          </span>
        </div>
      </header>

      <div className="flex-1 p-4 flex items-start sm:items-center justify-center">
        <div className={`w-full max-w-md ${t.surface} border ${t.border} p-4 sm:p-5 space-y-4`}>
          <div className={`space-y-1 border-b ${t.border} pb-3`}>
            <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${t.micro}`}>
              VINCULACIÓN RÁPIDA
            </div>
            <h1 className="text-base font-bold">Vincular este Celular a ELIANA POS</h1>
            <p className={`text-xs ${t.muted}`}>
              Funciona con datos móviles (4G/5G) o cualquier red Wi-Fi. Solo elige la comandera e ingresa su contraseña.
            </p>
          </div>

          {errorMsg && (
            <div className="p-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-600 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {loadingList ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className={t.muted}>Cargando comanderas disponibles...</span>
            </div>
          ) : (
            <form onSubmit={(e) => void handleBindSubmit(e)} className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className={`font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted}`}>
                    1. Elige esta Comandera
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadFromCloud()}
                    className={`font-mono text-[10px] font-semibold flex items-center gap-1 ${t.muted} hover:underline cursor-pointer`}
                  >
                    <RefreshCw className="w-3 h-3" />
                    Actualizar
                  </button>
                </div>
                <div className="relative">
                  <Smartphone className={`w-4 h-4 ${t.micro} absolute left-3 top-1/2 -translate-y-1/2`} />
                  <select
                    value={selectedCajaId}
                    onChange={(e) => setSelectedCajaId(e.target.value)}
                    disabled={terminals.length === 0}
                    className={`w-full h-11 pl-9 pr-3 border text-sm font-bold outline-none ${t.input}`}
                  >
                    {terminals.length === 0 ? (
                      <option value="">No hay comanderas creadas en Admin POS</option>
                    ) : (
                      terminals.map((term) => {
                        const mine = term.device_id === deviceId;
                        const taken = Boolean(term.vinculada && !mine);
                        return (
                          <option key={term.id} value={term.id} disabled={taken}>
                            {term.nombre}{' '}
                            {mine ? '(Este teléfono)' : taken ? '(En uso por otro celular)' : '(Disponible)'}
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                  2. Contraseña de la Comandera
                </label>
                <div className="relative">
                  <Lock className={`w-4 h-4 ${t.micro} absolute left-3 top-1/2 -translate-y-1/2`} />
                  <input
                    type="password"
                    value={terminalPassword}
                    onChange={(e) => setTerminalPassword(e.target.value)}
                    placeholder="Ej: 1234"
                    className={`w-full h-11 pl-9 pr-3 border font-mono text-sm outline-none ${t.input}`}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={binding || terminals.length === 0}
                className={`w-full h-11 ${t.primaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50`}
              >
                {binding ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{binding ? 'Vinculando...' : 'Vincular y Entrar'}</span>
              </button>
            </form>
          )}

          <div className={`pt-2 border-t ${t.border}`}>
            <button
              type="button"
              onClick={() => setShowEmergencyLan((v) => !v)}
              className={`w-full flex items-center justify-between text-[11px] font-mono ${t.micro} cursor-pointer py-1`}
            >
              <span className="flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5" />
                Modo sin internet (solo Wi-Fi local)
              </span>
              {showEmergencyLan ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showEmergencyLan && (
              <div className="mt-2 space-y-2">
                <div>
                  <label className={`block font-mono text-[10px] font-bold uppercase ${t.micro} mb-1`}>
                    Servidor Nube (opcional)
                  </label>
                  <input
                    type="text"
                    value={cloudUrl}
                    onChange={(e) => setCloudUrl(e.target.value)}
                    placeholder={DEFAULT_CLOUD_URL}
                    className={`w-full h-9 px-2.5 border font-mono text-xs outline-none ${t.input}`}
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={lanIp}
                    onChange={(e) => setLanIp(e.target.value)}
                    placeholder="IP Caja Principal (opcional)"
                    className={`flex-1 h-9 px-2.5 border font-mono text-xs outline-none ${t.input}`}
                  />
                  <button
                    type="button"
                    disabled={scanningLan}
                    onClick={() => void handleEmergencyLanSearch()}
                    className={`h-9 px-3 border ${t.secondaryBtn} font-mono text-[11px] font-bold flex items-center gap-1.5 cursor-pointer`}
                  >
                    {scanningLan ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    Buscar
                  </button>
                </div>
                {lanDetectedLabel && (
                  <div className="text-[11px] font-semibold text-emerald-600">
                    Detectada: {lanDetectedLabel}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
