'use client';

import React, { useState } from 'react';
import { Wifi, Search, CheckCircle2, AlertCircle, KeyRound, Server, Loader2, ArrowLeft } from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  discoverPrimaryServerOnSubnet,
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
  const [hostIp, setHostIp] = useState(initialConfig.hostIp || '');
  const [port, setPort] = useState(String(initialConfig.port || 4545));
  const [lanKey, setLanKey] = useState(initialConfig.lanKey || '');
  const [terminalAlias, setTerminalAlias] = useState(initialConfig.terminalAlias || 'Comandero Móvil');
  const [subnetPrefix, setSubnetPrefix] = useState(() => {
    const parts = normalizeHostIp(initialConfig.hostIp).split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '192.168.80';
  });

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [testing, setTesting] = useState(false);
  const [requiresKeyHint, setRequiresKeyHint] = useState(false);
  const [detectedServerName, setDetectedServerName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
          `No se detectó Caja Principal en la subred ${subnetPrefix}.x:${parsedPort}. Verifica que el celular esté en el mismo Wi-Fi y que ELIANA POS esté abierto en el PC.`
        );
        return;
      }

      setHostIp(found.hostIp);
      setDetectedServerName(`${found.cajaNombre || 'CAJA PRINCIPAL'} (${found.hostIp})`);
      setRequiresKeyHint(Boolean(found.requiresLanKey));

      if (!found.requiresLanKey || lanKey.trim()) {
        onConnected({
          hostIp: found.hostIp,
          port: parsedPort,
          lanKey: lanKey.trim(),
          terminalAlias: terminalAlias.trim() || 'Comandero Móvil',
          theme: themeMode,
        });
      }
    } finally {
      setScanning(false);
    }
  };

  const handleConnectManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIp = normalizeHostIp(hostIp);
    const parsedPort = Number(port) || 4545;
    if (!cleanIp) {
      setErrorMsg('Ingresa la dirección IP de la Caja Principal (ej: 192.168.80.18).');
      return;
    }

    setTesting(true);
    setErrorMsg(null);
    try {
      const health = await probeLanHost(cleanIp, parsedPort, 2000);
      if (!health) {
        setErrorMsg(
          `No hay respuesta en ${cleanIp}:${parsedPort}. Verifica la IP en Caja Principal → Configuración Terminal y que el Wi-Fi sea el mismo.`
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

      onConnected({
        hostIp: cleanIp,
        port: parsedPort,
        lanKey: lanKey.trim(),
        terminalAlias: terminalAlias.trim() || 'Comandero Móvil',
        theme: themeMode,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      data-pos-theme={themeMode}
      className="eliana-pos-editorial fixed inset-0 w-full h-dvh-safe bg-[#F4F3EF] text-[#111111] flex flex-col overflow-y-auto safe-area-pb"
    >
      <header className="px-4 py-3 bg-[#FFFFFF] border-b border-[#DAD8D0] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          {canCancel && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-9 h-9 border border-[#DAD8D0] bg-[#F8F7F3] flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <ElianaBrandLogo variant="pos" theme={themeMode === 'DARK' ? 'dark' : 'light'} size="sm" />
        </div>
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] px-2 py-1 border border-[#DAD8D0] bg-[#F8F7F3]">
          COMANDERO APK
        </span>
      </header>

      <div className="flex-1 p-4 flex items-start sm:items-center justify-center">
        <div className="w-full max-w-md bg-[#FFFFFF] border border-[#DAD8D0] p-4 sm:p-5 space-y-4">
          <div className="space-y-1 border-b border-[#DAD8D0] pb-3">
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#85827A]">
              RED LOCAL WI-FI (:4545)
            </div>
            <h1 className="text-base font-bold">Conectar con Caja Principal</h1>
            <p className="text-xs text-[#57554F]">
              Funciona 100% en tu red Wi-Fi local sin depender de internet.
            </p>
          </div>

          {/* Escaneo Automático */}
          <div className="p-3 border border-[#DAD8D0] bg-[#F8F7F3] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#57554F]">
                Subred Wi-Fi
              </span>
              <input
                type="text"
                value={subnetPrefix}
                onChange={(e) => setSubnetPrefix(e.target.value)}
                placeholder="192.168.80"
                className="w-28 h-8 px-2 border border-[#DAD8D0] bg-white font-mono text-xs text-center outline-none"
              />
            </div>

            <button
              type="button"
              disabled={scanning || testing}
              onClick={() => void handleAutoDiscover()}
              className="w-full h-11 bg-[#111111] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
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
            <div className="p-2.5 border border-[#B9DEC8] bg-[#EAF6EF] text-[#15803D] text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Detectada: {detectedServerName}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 border border-[#E7BDC5] bg-[#FBECEE] text-[#BE123C] text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Conexión Manual */}
          <form onSubmit={handleConnectManual} className="space-y-3 pt-1">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#57554F] mb-1">
                  IP Caja Principal
                </label>
                <div className="relative">
                  <Server className="w-3.5 h-3.5 text-[#85827A] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={hostIp}
                    onChange={(e) => setHostIp(e.target.value)}
                    placeholder="192.168.80.18"
                    className="w-full h-10 pl-8 pr-2.5 border border-[#DAD8D0] bg-white font-mono text-sm outline-none focus:border-[#111111]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#57554F] mb-1">
                  Puerto
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#DAD8D0] bg-white font-mono text-sm text-center outline-none focus:border-[#111111]"
                />
              </div>
            </div>

            <div>
              <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#57554F] mb-1">
                Llave LAN {requiresKeyHint ? '(Requerida)' : '(Opcional)'}
              </label>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-[#85827A] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={lanKey}
                  onChange={(e) => setLanKey(e.target.value)}
                  placeholder="Solo si configuraste llave en Caja Principal"
                  className="w-full h-10 pl-8 pr-3 border border-[#DAD8D0] bg-white text-sm outline-none focus:border-[#111111]"
                />
              </div>
            </div>

            <div>
              <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#57554F] mb-1">
                Nombre de este Teléfono
              </label>
              <input
                type="text"
                value={terminalAlias}
                onChange={(e) => setTerminalAlias(e.target.value)}
                placeholder="Ej: Comandero Salón 1"
                className="w-full h-10 px-3 border border-[#DAD8D0] bg-white text-sm outline-none focus:border-[#111111]"
              />
            </div>

            <button
              type="submit"
              disabled={testing || scanning}
              className="w-full h-11 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-xs font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
              <span>{testing ? 'Conectando...' : 'Conectar y Guardar'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
