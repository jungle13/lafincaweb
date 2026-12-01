'use client';

import React, { useEffect, useState } from 'react';
import {
  Wifi,
  Search,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Server,
  Loader2,
  ArrowLeft,
  Smartphone,
  Lock,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getComanderoTheme } from '@/components/comandero/comanderoTheme';
import {
  bindLanTerminal,
  discoverPrimaryServerOnSubnet,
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
  onCancel?: () => void;
  onConnected: (nextConfig: ComanderoLanConfig) => void;
}

const SUBNET_PRESETS = ['192.168.80', '192.168.1', '192.168.0', '192.168.10', '192.168.20', '192.168.100', '10.0.0'];

export default function ComanderoLanSetupScreen({
  initialConfig,
  themeMode,
  canCancel = false,
  onCancel,
  onConnected,
}: ComanderoLanSetupScreenProps) {
  const t = getComanderoTheme(themeMode);
  const deviceId = initialConfig.deviceId || getOrCreateComanderoDeviceId();

  const [hostIp, setHostIp] = useState(initialConfig.hostIp || '');
  const [port, setPort] = useState(String(initialConfig.port || 4545));
  const [lanKey, setLanKey] = useState(initialConfig.lanKey || '');
  const [showAdvancedKey, setShowAdvancedKey] = useState(Boolean(initialConfig.lanKey));
  const [establishmentNodeId, setEstablishmentNodeId] = useState(initialConfig.establishmentNodeId || '');
  const [subnetPrefix, setSubnetPrefix] = useState(() => {
    const parts = normalizeHostIp(initialConfig.hostIp).split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '192.168.80';
  });

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [testing, setTesting] = useState(false);
  const [binding, setBinding] = useState(false);
  const [requiresKeyHint, setRequiresKeyHint] = useState(false);
  const [detectedServerName, setDetectedServerName] = useState<string | null>(null);
  const [terminals, setTerminals] = useState<LanTerminalInfo[]>([]);
  const [selectedCajaId, setSelectedCajaId] = useState(initialConfig.boundCajaId || '');
  const [terminalPassword, setTerminalPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTerminalsFromHost = async (ipVal: string, portVal: number, keyVal: string) => {
    const res = await fetchLanTerminals(ipVal, portVal, keyVal);
    if (!res.ok) {
      setErrorMsg(res.error || 'No se pudo cargar la lista de terminales desde Caja Principal.');
      return;
    }
    const comanderos = res.terminals.filter((item) => item.tipo_terminal === 'COMANDERO_SALON');
    setTerminals(comanderos);

    const alreadyMine = comanderos.find((c) => c.device_id === deviceId);
    if (alreadyMine) {
      setSelectedCajaId(alreadyMine.id);
    } else if (!comanderos.some((c) => c.id === selectedCajaId)) {
      const firstFree = comanderos.find((c) => !c.vinculada);
      setSelectedCajaId(firstFree?.id || '');
    }
  };

  useEffect(() => {
    if (!initialConfig.hostIp) return;
    const parsedPort = Number(initialConfig.port) || 4545;
    void probeLanHost(initialConfig.hostIp, parsedPort, 1500).then((health) => {
      if (health && health.isPrimaryServer) {
        setDetectedServerName(`${health.cajaNombre || 'CAJA PRINCIPAL'} (${health.hostIp})`);
        if (health.establishmentNodeId) setEstablishmentNodeId(health.establishmentNodeId);
        if (health.requiresLanKey) {
          setRequiresKeyHint(true);
          setShowAdvancedKey(true);
        }
        void loadTerminalsFromHost(health.hostIp, parsedPort, initialConfig.lanKey);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          `No se detectó Caja Principal en la red Wi-Fi (${subnetPrefix}.x:${parsedPort}). Verifica que este teléfono esté conectado al Wi-Fi del restaurante.`
        );
        return;
      }

      setHostIp(found.hostIp);
      setDetectedServerName(`${found.cajaNombre || 'CAJA PRINCIPAL'} (${found.hostIp})`);
      if (found.establishmentNodeId) setEstablishmentNodeId(found.establishmentNodeId);
      if (found.requiresLanKey) {
        setRequiresKeyHint(true);
        setShowAdvancedKey(true);
        if (!lanKey.trim()) {
          setErrorMsg('Caja Principal solicita Llave LAN adicional. Ingrésala abajo para ver los terminales.');
          return;
        }
      }

      await loadTerminalsFromHost(found.hostIp, parsedPort, lanKey);
    } finally {
      setScanning(false);
    }
  };

  const handleVerifyHostManual = async () => {
    const cleanIp = normalizeHostIp(hostIp);
    const parsedPort = Number(port) || 4545;
    if (!cleanIp) {
      setErrorMsg('Ingresa la IP de la Caja Principal (ej: 192.168.80.18).');
      return;
    }

    setTesting(true);
    setErrorMsg(null);
    try {
      const health = await probeLanHost(cleanIp, parsedPort, 2000);
      if (!health) {
        setErrorMsg(`No hay respuesta en ${cleanIp}:${parsedPort}. Asegúrate de estar conectado al Wi-Fi del establecimiento.`);
        return;
      }
      if (!health.isPrimaryServer) {
        setErrorMsg(
          `El equipo ${cleanIp} es "${health.cajaNombre || 'Auxiliar'}", pero debes conectarte a la IP de la Caja Principal.`
        );
        return;
      }
      setDetectedServerName(`${health.cajaNombre || 'CAJA PRINCIPAL'} (${cleanIp})`);
      if (health.establishmentNodeId) setEstablishmentNodeId(health.establishmentNodeId);
      if (health.requiresLanKey) {
        setRequiresKeyHint(true);
        setShowAdvancedKey(true);
        if (!lanKey.trim()) {
          setErrorMsg('La Caja Principal solicita Llave LAN adicional. Ingrésala abajo.');
          return;
        }
      }
      await loadTerminalsFromHost(cleanIp, parsedPort, lanKey);
    } finally {
      setTesting(false);
    }
  };

  const selectedTerminal = terminals.find((x) => x.id === selectedCajaId) || null;
  const isAlreadyMine = Boolean(selectedTerminal && selectedTerminal.device_id === deviceId);

  const handleBindAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIp = normalizeHostIp(hostIp);
    const parsedPort = Number(port) || 4545;

    if (!cleanIp) {
      setErrorMsg('Primero busca o ingresa la IP de la Caja Principal.');
      return;
    }

    if (terminals.length === 0) {
      await handleVerifyHostManual();
      return;
    }

    if (!selectedTerminal) {
      setErrorMsg('Selecciona una terminal Comandero de Administración POS (ej: COMANDERO CELULAR 1).');
      return;
    }

    if (isAlreadyMine) {
      onConnected({
        hostIp: cleanIp,
        port: parsedPort,
        establishmentNodeId,
        deviceId,
        boundCajaId: selectedTerminal.id,
        boundCajaNombre: selectedTerminal.nombre,
        lanKey: lanKey.trim(),
        theme: themeMode,
      });
      return;
    }

    setBinding(true);
    setErrorMsg(null);
    try {
      const res = await bindLanTerminal(cleanIp, parsedPort, lanKey.trim(), {
        cajaId: selectedTerminal.id,
        password: terminalPassword,
        deviceId,
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      onConnected({
        hostIp: cleanIp,
        port: parsedPort,
        establishmentNodeId,
        deviceId,
        boundCajaId: res.terminal.id,
        boundCajaNombre: res.terminal.nombre,
        lanKey: lanKey.trim(),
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
        <span className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] px-2 py-1 border ${t.border} ${t.panel}`}>
          SOLO WI-FI ESTABLECIMIENTO
        </span>
      </header>

      <div className="flex-1 p-4 flex items-start sm:items-center justify-center">
        <div className={`w-full max-w-md ${t.surface} border ${t.border} p-4 sm:p-5 space-y-4`}>
          <div className={`space-y-1 border-b ${t.border} pb-3`}>
            <div className={`font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${t.micro}`}>
              VINCULACIÓN DE COMANDERA (:4545)
            </div>
            <h1 className="text-base font-bold">Conectar a Red Local del Restaurante</h1>
            <p className={`text-xs ${t.muted}`}>
              Este dispositivo opera exclusivamente dentro de la red Wi-Fi del establecimiento y se vincula a una terminal de Administración POS.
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
              disabled={scanning || testing || binding}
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

          <form onSubmit={(e) => void handleBindAndConnect(e)} className="space-y-3 pt-1">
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

            {terminals.length === 0 ? (
              <button
                type="button"
                disabled={testing || scanning}
                onClick={() => void handleVerifyHostManual()}
                className={`w-full h-10 border ${t.secondaryBtn} font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60`}
              >
                {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
                <span>{testing ? 'Verificando...' : 'Cargar Comanderos de Admin POS'}</span>
              </button>
            ) : (
              <div className={`p-3 border ${t.border} ${t.panel} space-y-2.5`}>
                <div className="flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-blue-500" />
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em]">
                    Selecciona Terminal de Administración POS
                  </span>
                </div>

                <div className="space-y-1.5">
                  {terminals.map((term) => {
                    const mine = term.device_id === deviceId;
                    const takenByOther = term.vinculada && !mine;
                    const active = selectedCajaId === term.id;
                    return (
                      <button
                        key={term.id}
                        type="button"
                        disabled={takenByOther}
                        onClick={() => {
                          setSelectedCajaId(term.id);
                          setErrorMsg(null);
                        }}
                        className={`w-full px-3 py-2.5 border text-left flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'border-[#1D4ED8] bg-[#1D4ED8]/10'
                            : `${t.border} ${t.surface}`
                        } ${takenByOther ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{term.nombre}</div>
                          <div className={`font-mono text-[10px] ${t.muted}`}>
                            {mine
                              ? 'Vinculado a este dispositivo'
                              : takenByOther
                                ? `En uso (${term.ip_local || 'Otro equipo'})`
                                : 'Disponible para vincular'}
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[10px] font-bold px-2 py-0.5 border shrink-0 ${
                            mine
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                              : takenByOther
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                                : 'border-blue-500/40 bg-blue-500/10 text-blue-500'
                          }`}
                        >
                          {mine ? 'TUYO' : takenByOther ? 'OCUPADO' : 'LIBRE'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedTerminal && !isAlreadyMine && (
                  <div>
                    <label className={`block font-mono text-[10px] font-bold uppercase tracking-[0.08em] ${t.muted} mb-1`}>
                      Contraseña de {selectedTerminal.nombre}
                    </label>
                    <div className="relative">
                      <Lock className={`w-3.5 h-3.5 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2`} />
                      <input
                        type="password"
                        value={terminalPassword}
                        onChange={(e) => setTerminalPassword(e.target.value)}
                        placeholder="Contraseña configurada en Admin POS"
                        className={`w-full h-10 pl-8 pr-3 border text-sm outline-none ${t.input}`}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <button
                type="button"
                onClick={() => setShowAdvancedKey((v) => !v)}
                className={`w-full flex items-center justify-between text-[11px] font-mono ${t.muted} py-1 cursor-pointer`}
              >
                <span>¿Usas Llave LAN adicional? (Avanzado)</span>
                {showAdvancedKey ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showAdvancedKey && (
                <div className="relative mt-1.5">
                  <KeyRound className={`w-3.5 h-3.5 ${t.micro} absolute left-2.5 top-1/2 -translate-y-1/2`} />
                  <input
                    type="password"
                    value={lanKey}
                    onChange={(e) => setLanKey(e.target.value)}
                    placeholder={requiresKeyHint ? 'Llave LAN requerida por Caja Principal' : 'Solo si configuraste llave en Caja Principal'}
                    className={`w-full h-10 pl-8 pr-3 border text-sm outline-none ${t.input}`}
                  />
                </div>
              )}
            </div>

            {terminals.length > 0 && (
              <button
                type="submit"
                disabled={binding || scanning || !selectedCajaId}
                className="w-full h-11 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {binding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
                <span>
                  {binding
                    ? 'Vinculando dispositivo...'
                    : isAlreadyMine
                      ? `Reconectar como ${selectedTerminal?.nombre}`
                      : 'Vincular y Conectar'}
                </span>
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
