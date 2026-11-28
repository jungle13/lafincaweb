import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './desktop.css';
import localManifestJson from '@/config/pos-release-manifest.json';
import PosAppShell from '@/components/pos/PosAppShell';
import PosMonitoringDashboard from '@/components/pos/PosMonitoringDashboard';
import ElianaDesktopHub from '@/components/pos/ElianaDesktopHub';
import ElianaLauncherSettingsModal from '@/components/pos/ElianaLauncherSettingsModal';
import PosTerminalSettingsModal from '@/components/pos/PosTerminalSettingsModal';
import type { PosTab } from '@/components/pos/types';
import {
  authenticateOffline,
  clearDesktopAuthSession,
  DESKTOP_SERVER_URL_KEY,
  getApiBaseUrl,
  getCachedOfflineSession,
  getStoredDesktopToken,
  posFetch,
  saveDesktopAuthSession,
  type CachedSessionUser,
  type OfflineUserRecord,
} from '@/lib/posApiClient';
import {
  DEFAULT_ELIANA_POS_CONFIG,
  loadElianaPosConfig,
  saveElianaPosConfig,
  type ElianaPosConfig,
} from '@/lib/posConfig';
import {
  checkDesktopBinaryUpdate,
  closeDesktopApp,
  getDesktopAppVersion,
  installAndRestartDesktopUpdate,
  minimizeDesktopApp,
  type DesktopUpdateProgress,
} from '@/lib/posHardwareBridge';
import {
  computeHubUpdateState,
  type PosModuleKey,
  type PosReleaseManifest,
} from '@/lib/posUpdater';

const LOCAL_MANIFEST = localManifestJson as PosReleaseManifest;

function DesktopAuthGate() {
  const [session, setSession] = useState<CachedSessionUser | null>(null);
  const [posConfig, setPosConfig] = useState<ElianaPosConfig>(DEFAULT_ELIANA_POS_CONFIG);
  const [viewMode, setViewMode] = useState<'HUB' | 'POS' | 'MONITOREO'>('HUB');
  const [initialPosTab, setInitialPosTab] = useState<PosTab>('VENTAS');
  const [checking, setChecking] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [serverUrl, setServerUrl] = useState('https://lafincaweb.vercel.app');
  const [showServerCfg, setShowServerCfg] = useState(false);

  // Estado de actualizaciones y modales del Hub
  const [installedVersion, setInstalledVersion] = useState<string>(LOCAL_MANIFEST.appVersion);
  const [remoteManifest, setRemoteManifest] = useState<PosReleaseManifest | null>(null);
  const [binaryUpdateVersion, setBinaryUpdateVersion] = useState<string | null>(null);
  const [binaryUpdateAvailable, setBinaryUpdateAvailable] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [showLauncherSettings, setShowLauncherSettings] = useState(false);
  const [showHardwareSettings, setShowHardwareSettings] = useState(false);

  useEffect(() => {
    const loadedCfg = loadElianaPosConfig();
    setPosConfig(loadedCfg);
    setServerUrl(getApiBaseUrl());
    const cached = getCachedOfflineSession();
    const token = getStoredDesktopToken();
    if (cached && token) {
      setSession(cached);
      setViewMode(loadedCfg.startupScreen === 'POS_VENTAS' ? 'POS' : 'HUB');
    }
    setChecking(false);
    void getDesktopAppVersion().then((v) => {
      if (v) setInstalledVersion(v);
    });
  }, []);

  const checkUpdates = useCallback(async () => {
    setCheckingUpdates(true);
    setUpdateError(null);
    try {
      const [manifestRes, binaryRes] = await Promise.allSettled([
        posFetch('/api/pos/version', { cache: 'no-store', timeoutMs: 5000 }).then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as PosReleaseManifest;
        }),
        checkDesktopBinaryUpdate(),
      ]);

      if (manifestRes.status === 'fulfilled' && manifestRes.value?.appVersion) {
        setRemoteManifest(manifestRes.value);
        setIsOnline(true);
      } else {
        setIsOnline(false);
      }

      if (binaryRes.status === 'fulfilled' && binaryRes.value) {
        setBinaryUpdateAvailable(Boolean(binaryRes.value.available));
        setBinaryUpdateVersion(binaryRes.value.available ? binaryRes.value.latestVersion : null);
      }
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    if (posConfig.autoCheckUpdates === false) return;
    void checkUpdates();
    const timer = setInterval(() => {
      void checkUpdates();
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [checkUpdates, posConfig.autoCheckUpdates, session]);

  const hubState = useMemo(
    () =>
      computeHubUpdateState(
        LOCAL_MANIFEST,
        remoteManifest,
        binaryUpdateVersion,
        installedVersion
      ),
    [binaryUpdateVersion, installedVersion, remoteManifest]
  );

  const handleInstallAndRestart = useCallback(async () => {
    setInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgress({ downloaded: 0, total: null, phase: 'DOWNLOADING' });
    const res = await installAndRestartDesktopUpdate((prog) => {
      setUpdateProgress(prog);
    });
    if (!res.ok) {
      setInstallingUpdate(false);
      setUpdateProgress(null);
      setUpdateError(
        res.error ||
          'El paquete instalador aún se está compilando en GitHub Releases. Reintenta en unos minutos.'
      );
    }
  }, []);

  const handleOpenModule = useCallback((moduleKey: PosModuleKey) => {
    if (moduleKey === 'MONITOREO') {
      setViewMode('MONITOREO');
      return;
    }
    setInitialPosTab(moduleKey as PosTab);
    setViewMode('POS');
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanUser = username.trim();
    const cleanPass = password.trim();
    if (!cleanUser || !cleanPass) {
      setErrorMsg('Ingresa usuario y contraseña.');
      return;
    }

    setSubmitting(true);
    try {
      try {
        const res = await posFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanUser, password: cleanPass }),
          timeoutMs: 6000,
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Credenciales incorrectas.');
        }
        saveDesktopAuthSession(
          data.user,
          data.token,
          data.offlineUsers as OfflineUserRecord[] | undefined
        );
        const loadedCfg = loadElianaPosConfig();
        setPosConfig(loadedCfg);
        setViewMode(loadedCfg.startupScreen === 'POS_VENTAS' ? 'POS' : 'HUB');
        setSession(getCachedOfflineSession());
        return;
      } catch (netErr: unknown) {
        const isNet =
          netErr instanceof TypeError ||
          (netErr instanceof DOMException && netErr.name === 'TimeoutError') ||
          (netErr instanceof Error && /network|fetch|timeout|failed to fetch/i.test(netErr.message));
        if (!isNet) throw netErr;

        const offlineUser = await authenticateOffline(cleanUser, cleanPass);
        if (!offlineUser) {
          throw new Error(
            'Sin internet: usuario/contraseña inválidos o este equipo aún no ha iniciado sesión con internet al menos una vez.'
          );
        }
        const loadedCfg = loadElianaPosConfig();
        setPosConfig(loadedCfg);
        setViewMode(loadedCfg.startupScreen === 'POS_VENTAS' ? 'POS' : 'HUB');
        setSession(offlineUser);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error iniciando sesión');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-100 text-xs text-zinc-500">
        Iniciando ELIANA POS...
      </div>
    );
  }

  if (session) {
    const canAdminPanel = session.role === 'ADMIN' || session.role === 'GESTOR';

    if (viewMode === 'MONITOREO' && canAdminPanel) {
      return (
        <div className="min-h-screen bg-zinc-100 flex flex-col">
          <header className="bg-white text-zinc-900 px-4 py-2.5 flex items-center justify-between border-b border-zinc-200 shadow-xs shrink-0">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center gap-2">
                <span className="text-base font-black tracking-tight text-zinc-950">ELIANA</span>
                <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold">
                  ADMIN
                </span>
              </div>
              <span className="text-xs font-semibold text-zinc-500">
                {session.name} ({session.role})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode('HUB')}
                className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer"
              >
                ← Volver al Hub
              </button>
              <button
                type="button"
                onClick={() => handleOpenModule('VENTAS')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Abrir Caja F1
              </button>
              <button
                type="button"
                onClick={() => void minimizeDesktopApp()}
                className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 text-xs font-semibold cursor-pointer"
              >
                Minimizar
              </button>
              <button
                type="button"
                onClick={() => void closeDesktopApp()}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                Cerrar App
              </button>
            </div>
          </header>
          <main className="flex-1 overflow-y-auto p-4 max-w-7xl w-full mx-auto">
            <PosMonitoringDashboard />
          </main>
        </div>
      );
    }

    if (viewMode === 'HUB') {
      return (
        <>
          <ElianaDesktopHub
            user={session}
            posConfig={posConfig}
            hubState={hubState}
            binaryUpdateAvailable={binaryUpdateAvailable}
            checkingUpdates={checkingUpdates}
            installingUpdate={installingUpdate}
            updateProgress={updateProgress}
            updateError={updateError}
            isOnline={isOnline}
            onCheckUpdates={checkUpdates}
            onInstallAndRestart={handleInstallAndRestart}
            onOpenModule={handleOpenModule}
            onOpenSettings={() => setShowLauncherSettings(true)}
            onMinimize={() => void minimizeDesktopApp()}
            onLogout={() => {
              clearDesktopAuthSession();
              setViewMode('HUB');
              setSession(null);
            }}
            onCloseApp={() => void closeDesktopApp()}
          />

          {showLauncherSettings && (
            <ElianaLauncherSettingsModal
              config={posConfig}
              installedVersion={installedVersion}
              checkingUpdates={checkingUpdates}
              onCheckUpdatesNow={checkUpdates}
              onSaveConfig={(next) => {
                setPosConfig(next);
                saveElianaPosConfig(next);
              }}
              onOpenHardwareSettings={() => setShowHardwareSettings(true)}
              onClose={() => setShowLauncherSettings(false)}
            />
          )}

          {showHardwareSettings && (
            <PosTerminalSettingsModal
              config={posConfig}
              onSave={(next) => {
                setPosConfig(next);
                saveElianaPosConfig(next);
                setShowHardwareSettings(false);
              }}
              onClose={() => setShowHardwareSettings(false)}
            />
          )}
        </>
      );
    }

    return (
      <PosAppShell
        user={session}
        initialTab={initialPosTab}
        hasPendingUpdate={hubState.hasAppUpdate || binaryUpdateAvailable}
        isStandaloneDesktop={true}
        onOpenAdminPanel={() => setViewMode('HUB')}
        onDesktopLogout={() => {
          clearDesktopAuthSession();
          setViewMode('HUB');
          setSession(null);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-zinc-100 flex items-center justify-center p-4 relative">
      <div className="fixed top-3 right-3 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void minimizeDesktopApp()}
          className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-700 text-[11px] font-semibold shadow-sm cursor-pointer"
        >
          Minimizar
        </button>
        <button
          type="button"
          onClick={() => void closeDesktopApp()}
          className="px-2.5 py-1.5 rounded-lg bg-white border border-red-200 hover:bg-red-50 text-red-600 text-[11px] font-semibold shadow-sm cursor-pointer"
        >
          Cerrar App
        </button>
      </div>
      <div className="bg-white border border-zinc-300 rounded-2xl shadow-xl max-w-sm w-full p-6 space-y-4">
        <div className="text-center space-y-1">
          <div className="inline-flex items-center gap-2">
            <span className="text-xl font-black tracking-tight text-zinc-900">ELIANA</span>
            <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-bold">
              POS
            </span>
          </div>
          <p className="text-xs text-zinc-500">
            Terminal de Escritorio Autónoma (Online &amp; Red Local LAN)
          </p>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-zinc-600 mb-1">Usuario</label>
            <input
              autoFocus
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej: admin, maria"
              className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-zinc-600 mb-1">Contraseña</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••"
              className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
          >
            {submitting ? 'Verificando...' : 'Ingresar al POS'}
          </button>
        </form>

        <div className="pt-2 border-t border-zinc-200 text-center">
          <button
            type="button"
            onClick={() => setShowServerCfg((v) => !v)}
            className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-800 cursor-pointer"
          >
            Configurar servidor nube ({serverUrl})
          </button>
          {showServerCfg && (
            <div className="mt-2 flex gap-1.5">
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="flex-1 px-2.5 py-1.5 border border-zinc-300 rounded-lg text-[11px]"
              />
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem(DESKTOP_SERVER_URL_KEY, serverUrl.trim());
                  setShowServerCfg(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-bold cursor-pointer"
              >
                Guardar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DesktopAuthGate />
  </React.StrictMode>
);
