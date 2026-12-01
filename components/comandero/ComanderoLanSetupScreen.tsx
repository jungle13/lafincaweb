'use client';

import React, { useState } from 'react';
import {
  Wifi,
  Search,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Server,
  Loader2,
  ArrowLeft,
  Cloud,
} from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import {
  DEFAULT_CLOUD_URL,
  discoverPrimaryServerOnSubnet,
  loginCloudBackup,
  normalizeHostIp,
  probeLanHost,
  type ComanderoLanConfig,
} from '@/lib/comanderoLanClient';

interface ComanderoLanSetupScreenProps {
  initialConfig: ComanderoLanConfig;
  themeMode: 'LIGHT' | 'DARK';
  canCancel?: boolean;
  onCancel?: () => void;
  onConnected: (nextConfig: ComanderoLanConfig) => void;
}

const SUBNET_PRESETS = ['192.168.80', '192.168.1', '192.168.0', '10.0.0'];

export default function ComanderoLanSetupScreen({
  initialConfig,
  themeMode,
  canCancel = false,
  onCancel,
  onConnected,
}: ComanderoLanSetupScreenProps) {
  const t = getComanderoTheme(themeMode);

  const [hostIp, setHostIp] = useState(initialConfig.hostIp || '');
  const [port, setPort] = useState(String(initialConfig.port || 4545));
  const [lanKey, setLanKey] = useState(initialConfig.lanKey || '');
  const [terminalAlias, setTerminalAlias] = useState(initialConfig.terminalAlias || 'Comandero Móvil');
  const [subnetPrefix, setSubnetPrefix] = useState(() => {
    const parts = normalizeHostIp(initialConfig.hostIp).split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '192.168.80';
  });

  const [cloudUrl] = useState(initialConfig.cloudUrl || DEFAULT_CLOUD_URL);
  const [cloudToken, setCloudToken] = useState(initialConfig.cloudToken || '');
  const [cloudUserLabel, setCloudUserLabel] = useState(initialConfig.cloudUserLabel || '');
  const [cloudUser, setCloudUser] = useState('');
  const [cloudPass, setCloudPass] = useState('');
  const [cloudLoading, setCloudLoading] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [testing, setTesting] = useState(false);
  const [requiresKeyHint, setRequiresKeyHint] = useState(false);
  const [detectedServerName, setDetectedServerName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildNextCfg = (ipVal: string, tokenVal = cloudToken, labelVal = cloudUserLabel): ComanderoLanConfig => ({
    hostIp: ipVal,
    port: Number(port) || 4545,
    lanKey: lanKey.trim(),
    terminalAlias: terminalAlias.trim() || 'Comandero Móvil',
    theme: themeMode,
    cloudUrl,
    cloudToken: tokenVal,
    cloudUserLabel: labelVal,
  });

  const handleAutoDiscover = async () => {
    setScanning(true);
    setScanProgress(0);
    setErrorMsg(null);
    setDetectedServerName(null);
    const parsedPort = Number(port) || 4545;

    try {
      let found = await discoverPrimaryServerOnSubnet(subnetPrefix, parsedPort, (checked, total) => {
        setScanProgress(Math.round((checked / total) * 100));
      });

      if (!found) {
        for (const preset of SUBNET_PRESETS) {
          if (preset === subnetPrefix) continue;
          found = await discoverPrimaryServerOnSubnet(preset, parsedPort);
          if (found) break;
        }
      }

      if (!found) {
        setErrorMsg(
          `No se detectó Caja Principal en ${subnetPrefix}.x:${parsedPort}. Si estás con datos móviles 4G, activa el Respaldo 4G abajo.`
        );
        return;
      }

      setHostIp(found.hostIp);
      setDetectedServerName(`${found.cajaNombre || 'CAJA PRINCIPAL'} (${found.hostIp})`);
      setRequiresKeyHint(Boolean(found.requiresLanKey));

      if (!found.requiresLanKey || lanKey.trim()) {
        onConnected(buildNextCfg(found.hostIp));
      }
    } finally {
      setScanning(false);
    }
  };

  const handleConnectManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIp = normalizeHostIp(hostIp);
    const parsedPort = Number(port) || 4545;

    if (!cleanIp && cloudToken) {
      onConnected(buildNextCfg(''));
      return;
    }

    if (!cleanIp) {
      setErrorMsg('Ingresa la IP de la Caja Principal (ej: 192.168.80.18) o activa Respaldo 4G.');
      return;
    }

    setTesting(true);
    setErrorMsg(null);
    try {
      const health = await probeLanHost(cleanIp, parsedPort, 2000);
      if (!health) {
        if (cloudToken) {
          onConnected(buildNextCfg(cleanIp));
          return;
        }
        setErrorMsg(
          `No hay respuesta en ${cleanIp}:${parsedPort}. Verifica que el Wi-Fi sea el mismo o activa Respaldo 4G.`
        );
        return;
      }
      if (!health.isPrimaryServer) {
        setErrorMsg(
          `El equipo ${cleanIp} es "${health.cajaNombre || 'Auxiliar'}", pero debes conectarte a la IP de la Caja Principal.`
        );
        return;
      }
      if (health.requiresLanKey && !lanKey.trim()) {
        setRequiresKeyHint(true);
        setDetectedServerName(`${health.cajaNombre || 'CAJA PRINCIPAL'} (${cleanIp})`);
        setErrorMsg('La Caja Principal solicita Llave LAN. Ingrésala abajo para continuar.');
        return;
      }

      onConnected(buildNextCfg(cleanIp));
    } finally {
      setTesting(false);
    }
  };

  const handleActivateCloud = async () => {
    if (!cloudUser.trim() || !cloudPass.trim()) {
      setErrorMsg('Ingresa usuario y contraseña del sistema para activar Respaldo 4G / Nube.');
      return;
    }
    setCloudLoading(true);
    setErrorMsg(null);
    try {
      const res = await loginCloudBackup(cloudUrl, cloudUser, cloudPass);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setCloudToken(res.token);
      setCloudUserLabel(res.userLabel);
      setCloudPass('');
      onConnected(buildNextCfg(normalizeHostIp(hostIp), res.token, res.userLabel));
    } finally {
      setCloudLoading(false);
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
        <span className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] px-2 py-1 border ${t.border} ${t.panel}`}>
          RED HÍBRIDA LAN + 4G
        </span>
      </header>

      <div className="flex-1 p-4 flex items-start sm:items-center justify-center">
        <div className={`w-full max-w-md ${t.surface} border ${t.border} p-4 sm:p-5 space-y-4`}>
          <div className={`space-y-1 border-b ${t.border} pb-3`}>
            <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${t.micro}`}>
              CONEXIÓN PRINCIPAL WI-FI (:4545)
            </div>
            <h1 className="text-base font-bold">Conectar con Caja Principal</h1>
            <p className={`text-xs ${t.muted}`}>
              Prioriza Wi-Fi local (0ms, sin internet) y conmuta solo a 4G si sales de cobertura Wi-Fi.
            </p>
          </div>

          <div className={`p-3 border ${t.border} ${t.panel} space-y-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`font-mono text-[10px] font-bold uppercase tracking-[0.1em] ${t.muted}`}>
                Subred Wi-Fi
              </span>
              <input
                type="text"
                value={subnetPrefix}
                onChange={(e) => setSubnetPrefix(e.target.value)}
                placeholder="192.168.80"
                className={`w-28 h-8 px-2 border font-mono text-xs text-center outline-none ${t.input}`}
              />
            </div>

            <button
              type="button"
              disabled={scanning || testing}
              onClick={() => void handleAutoDiscover()}
              className={`w-full h-11 ${t.primaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60`}
            >
              {scanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Buscando Caja Principal ({scanProgress}%)...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Buscar Caja en Wi-Fi</span>
                </>
              )}
            </button>
          </div>

          {detectedServerName && (
            <div className="p-2.5 border border-emerald-600/40 bg-emerald-500/10 text-emerald-500 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Detectada: {detectedServerName}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleConnectManual} className="space-y-3 pt-1">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                  IP Caja Principal
                </label>
                <div className="relative">
                  <Server className={`w-3.5 h-3.5 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2`} />
                  <input
                    type="text"
                    value={hostIp}
                    onChange={(e) => setHostIp(e.target.value)}
                    placeholder="192.168.80.18"
                    className={`w-full h-10 pl-8 pr-2.5 border font-mono text-sm outline-none ${t.input}`}
                  />
                </div>
              </div>
              <div>
                <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                  Puerto
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className={`w-full h-10 px-2.5 border font-mono text-sm text-center outline-none ${t.input}`}
                />
              </div>
            </div>

            <div>
              <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                Llave LAN {requiresKeyHint ? '(Requerida)' : '(Opcional)'}
              </label>
              <div className="relative">
                <KeyRound className={`w-3.5 h-3.5 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2`} />
                <input
                  type="password"
                  value={lanKey}
                  onChange={(e) => setLanKey(e.target.value)}
                  placeholder="Solo si configuraste llave en Caja Principal"
                  className={`w-full h-10 pl-8 pr-3 border text-sm outline-none ${t.input}`}
                />
              </div>
            </div>

            <div>
              <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                Nombre de este Teléfono
              </label>
              <input
                type="text"
                value={terminalAlias}
                onChange={(e) => setTerminalAlias(e.target.value)}
                placeholder="Ej: Comandero Salón 1"
                className={`w-full h-10 px-3 border text-sm outline-none ${t.input}`}
              />
            </div>

            <button
              type="submit"
              disabled={testing || scanning}
              className="w-full h-11 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
              <span>{testing ? 'Conectando...' : 'Guardar y Conectar'}</span>
            </button>
          </form>

          {/* Respaldo Automático por Datos Móviles 4G / Nube */}
          <div className={`p-3 border ${t.border} ${t.panel} space-y-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Cloud className="w-4 h-4 text-blue-500" />
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em]">
                  Respaldo Datos Móviles 4G (Opcional)
                </span>
              </div>
              {cloudToken && (
                <span className="font-mono text-[10px] font-bold text-emerald-500">
                  ACTIVO ({cloudUserLabel || 'OK'})
                </span>
              )}
            </div>
            <p className={`text-[11px] ${t.muted}`}>
              Permite seguir comandando por 4G si se pierde el Wi-Fi o en zonas alejadas.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={cloudUser}
                onChange={(e) => setCloudUser(e.target.value)}
                placeholder="Usuario (ej: admin)"
                className={`h-9 px-2.5 border text-xs outline-none ${t.input}`}
              />
              <input
                type="password"
                value={cloudPass}
                onChange={(e) => setCloudPass(e.target.value)}
                placeholder="Contraseña"
                className={`h-9 px-2.5 border text-xs outline-none ${t.input}`}
              />
            </div>
            <button
              type="button"
              disabled={cloudLoading}
              onClick={() => void handleActivateCloud()}
              className={`w-full h-9 border ${t.secondaryBtn} font-mono text-[10px] font-bold uppercase tracking-[0.08em] cursor-pointer disabled:opacity-50`}
            >
              {cloudLoading ? 'Validando en Nube...' : cloudToken ? 'Renovar Token 4G / Nube' : 'Activar Respaldo 4G'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
