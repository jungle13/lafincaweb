import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './desktop.css';
import localManifestJson from '@/config/pos-release-manifest.json';
import PosAppShell from '@/components/pos/PosAppShell';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import ElianaDesktopHub from '@/components/pos/ElianaDesktopHub';
import ElianaLauncherSettingsModal from '@/components/pos/ElianaLauncherSettingsModal';
import PosTerminalSettingsModal from '@/components/pos/PosTerminalSettingsModal';
import PosFirstTimeTerminalWizard from '@/components/pos/PosFirstTimeTerminalWizard';
import {
  clearTerminalBinding,
  getLocalIpAddress,
  getOrCreateDeviceId,
  loadTerminalBinding,
  saveTerminalBinding,
  type TerminalBindingCache,
} from '@/lib/terminalIdentity';
import {
  authenticateOffline,
  buildDesktopSuiteSsoUrl,
  clearDesktopAuthSession,
  DESKTOP_SERVER_URL_KEY,
  DESKTOP_TOKEN_KEY,
  getApiBaseUrl,
  getCachedOfflineSession,
  getStoredDesktopToken,
  normalizePosCloudOrigin,
  POS_CLOUD_FORCE_SYNC_EVENT,
  posFetch,
  resetPosCloudCircuit,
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
  derivePosTerminalKind,
  resolveEffectivePosPermissions,
} from '@/lib/posTerminalCapabilities';
import {
  checkDesktopBinaryUpdate,
  closeDesktopApp,
  enqueueThermalPrintJob,
  getDesktopAppVersion,
  installAndRestartDesktopUpdate,
  lanGetState,
  lanSyncSnapshot,
  minimizeDesktopApp,
  openExternalBrowser,
  openSuiteModuleWindow,
  printRawEscPosRemote,
  syncLanNodeConfigToRust,
  type DesktopUpdateProgress,
} from '@/lib/posHardwareBridge';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { isTauriDesktop } from '@/lib/empresaConfig';
import {
  acknowledgeWebSuiteModulesUpdate,
  computeHubUpdateState,
  getSyncedWebModuleVersions,
  type ComputedModuleCardState,
  type PosReleaseManifest,
} from '@/lib/posUpdater';
import { canUserAccessHub } from '@/lib/rbacPermissions';

const LOCAL_MANIFEST = localManifestJson as PosReleaseManifest;

function DesktopAuthGate() {
  const [session, setSession] = useState<CachedSessionUser | null>(null);
  const [terminalBinding, setTerminalBinding] = useState<TerminalBindingCache | null>(null);
  const [posConfig, setPosConfig] = useState<ElianaPosConfig>(DEFAULT_ELIANA_POS_CONFIG);
  const [viewMode, setViewMode] = useState<'HUB' | 'POS'>('HUB');
  const [checking, setChecking] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [serverUrl, setServerUrl] = useState('https://lafincaweb.vercel.app');
  const [showServerCfg, setShowServerCfg] = useState(false);

  const [installedVersion, setInstalledVersion] = useState<string>(LOCAL_MANIFEST.appVersion);
  const [remoteManifest, setRemoteManifest] = useState<PosReleaseManifest | null>(null);
  const [binaryUpdateVersion, setBinaryUpdateVersion] = useState<string | null>(null);
  const [binaryUpdateAvailable, setBinaryUpdateAvailable] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(true);

  const performUnifiedDesktopLogout = useCallback(() => {
    clearDesktopAuthSession();
    void posFetch('/api/auth/logout', { method: 'POST', timeoutMs: 3000 }).catch(() => {});
    setViewMode('HUB');
    setSession(null);
    setPassword('');
    setIsStandby(true);
  }, []);
  const [showLauncherSettings, setShowLauncherSettings] = useState(false);
  const [showHardwareSettings, setShowHardwareSettings] = useState(false);
  const [syncedWebMap, setSyncedWebMap] = useState(() => getSyncedWebModuleVersions());
  const [isStandby, setIsStandby] = useState(false);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const keepaliveCatalogVersionRef = useRef<string | null>(null);
  const keepaliveFullSyncInFlightRef = useRef<boolean>(false);

  const [openShiftOwner, setOpenShiftOwner] = useState<{
    cajero_nombre: string;
    usuario_username?: string | null;
    numero_turno?: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const loadedCfg = loadElianaPosConfig();
        let binding = await loadTerminalBinding();

      // Si hay internet, verificar que la terminal no haya sido liberada en Admin POS
      // y refrescar automáticamente la IP de Caja Principal si somos Auxiliar/Comandero.
      try {
        const devId = binding?.deviceId || getOrCreateDeviceId();
        const ip = await getLocalIpAddress();
        const needsToken = !getStoredDesktopToken() && !binding?.deviceToken;
        const res = await posFetch(
          `/api/pos/cajas?device_id=${encodeURIComponent(devId)}&ip=${encodeURIComponent(ip)}${needsToken ? '&issue_token=1' : ''}`,
          { timeoutMs: 3500 }
        );
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.device_token === 'string' && data.device_token.trim()) {
            try {
              localStorage.setItem(DESKTOP_TOKEN_KEY, data.device_token.trim());
            } catch {
              // ignore storage errors
            }
          }
          if (data?.success && data.bound === false && binding) {
            await clearTerminalBinding();
            binding = null;
          } else if (data?.success && data.bound && data.boundCaja) {
            const b = data.boundCaja;
            const derivedRole =
              b.tipo_terminal === 'COMANDERO_SALON'
                ? 'COMANDERO'
                : b.es_principal
                  ? 'PRINCIPAL'
                  : 'SECUNDARIA';
            const pIp = data.principalInfo?.ip_local
              ? String(data.principalInfo.ip_local).includes(':')
                ? String(data.principalInfo.ip_local)
                : `${data.principalInfo.ip_local}:4545`
              : loadedCfg.ipCajaPrincipal;
            const nextCfg: ElianaPosConfig = {
              ...loadedCfg,
              rolTerminal: derivedRole,
              nombreCaja: b.nombre,
              ipCajaPrincipal: derivedRole === 'PRINCIPAL' ? '127.0.0.1:4545' : pIp,
            };
            saveElianaPosConfig(nextCfg);
            const emittedToken =
              typeof data?.device_token === 'string' && data.device_token.trim()
                ? data.device_token.trim()
                : undefined;
            if (!binding) {
              binding = {
                deviceId: devId,
                cajaId: b.id,
                cajaNombre: b.nombre,
                rolTerminal: derivedRole,
                esPrincipal: Boolean(b.es_principal),
                ipCajaPrincipal: nextCfg.ipCajaPrincipal,
                ...(emittedToken ? { deviceToken: emittedToken } : {}),
                pairedAt: new Date().toISOString(),
              };
            } else {
              binding = {
                ...binding,
                cajaNombre: b.nombre,
                rolTerminal: derivedRole,
                esPrincipal: Boolean(b.es_principal),
                ipCajaPrincipal: nextCfg.ipCajaPrincipal,
                ...(emittedToken ? { deviceToken: emittedToken } : {}),
              };
            }
            if (emittedToken) {
              void saveTerminalBinding(binding);
            }
          }
        }
      } catch {
        // Sin internet: conservar binding en caché para operación offline/LAN
      }

      if (!active) return;
      const finalCfg = loadElianaPosConfig();
      setTerminalBinding(binding);
      setPosConfig(finalCfg);
      void syncLanNodeConfigToRust(finalCfg);
      setServerUrl(getApiBaseUrl());
      const cached = getCachedOfflineSession();
      const token = getStoredDesktopToken();
        if (cached && token) {
          setSession(cached);
          setViewMode(
            !canUserAccessHub(cached)
              ? 'POS'
              : finalCfg.startupScreen === 'POS_VENTAS'
                ? 'POS'
                : 'HUB'
          );
        }
        void getDesktopAppVersion().then((v) => {
          if (v) setInstalledVersion(v);
        });
      } finally {
        if (active) setChecking(false);
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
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
      setLastCheckedAt(Date.now());
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  useEffect(() => {
    if (posConfig.autoCheckUpdates === false) return;
    void checkUpdates();
    const timer = setInterval(() => {
      void checkUpdates();
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [checkUpdates, posConfig.autoCheckUpdates]);

  const hubState = useMemo(
    () =>
      computeHubUpdateState(
        LOCAL_MANIFEST,
        remoteManifest,
        binaryUpdateVersion,
        installedVersion,
        syncedWebMap
      ),
    [binaryUpdateVersion, installedVersion, remoteManifest, syncedWebMap]
  );

  const handleSyncWebModules = useCallback((mods: ComputedModuleCardState[]) => {
    const next = acknowledgeWebSuiteModulesUpdate(mods);
    setSyncedWebMap({ ...next });
    setUpdateError(null);
  }, []);

  // Worker persistente de Caja Principal: mantiene heartbeat vivo e imprime comandas de la nube
  // incluso cuando el cajero cerró sesión (Pantalla de Descanso) o está en el Hub.
  useEffect(() => {
    if (!terminalBinding || terminalBinding.rolTerminal !== 'PRINCIPAL') return;
    if (session && viewMode === 'POS') return; // PosAppShell ya gestiona el ciclo activo

    let active = true;
    const processedRemotePrintIds = new Set<string>();

    const pollPrincipalKeepalive = async () => {
      try {
        const fecha = getColombiaDateStr();
        const res = await posFetch(
          `/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(terminalBinding.cajaNombre)}&scope=live&device_id=${encodeURIComponent(terminalBinding.deviceId)}`,
          { cache: 'no-store', timeoutMs: 5000 }
        );
        if (!res.ok || !active) return;
        const data = await res.json();
        if (data?.sesionActiva && data.sesionActiva.estado === 'ABIERTA') {
          setOpenShiftOwner({
            cajero_nombre: String(data.sesionActiva.cajero_nombre || ''),
            usuario_username: data.sesionActiva.usuario_username
              ? String(data.sesionActiva.usuario_username)
              : null,
            numero_turno: Number(data.sesionActiva.numero_turno || 1),
          });
        } else {
          setOpenShiftOwner(null);
        }

        const incomingCatalogVer =
          typeof data?.catalogVersion === 'string' && data.catalogVersion
            ? data.catalogVersion
            : null;
        if (
          incomingCatalogVer &&
          incomingCatalogVer !== keepaliveCatalogVersionRef.current &&
          !keepaliveFullSyncInFlightRef.current
        ) {
          keepaliveFullSyncInFlightRef.current = true;
          void (async () => {
            try {
              const fullFetchStartedAtMs = Date.now();
              const preLanState = await lanGetState('127.0.0.1:4545', terminalBinding.cajaNombre);
              const preLanVersion =
                typeof preLanState?.lanVersion === 'number' ? preLanState.lanVersion : 0;
              const fullRes = await posFetch(
                `/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(terminalBinding.cajaNombre)}&scope=full&device_id=${encodeURIComponent(terminalBinding.deviceId)}`,
                { cache: 'no-store', timeoutMs: 8000 }
              );
              if (!fullRes.ok || !active) return;
              const fullData = await fullRes.json();
              if (fullData?.success && Array.isArray(fullData.productos)) {
                const postLanState = await lanGetState('127.0.0.1:4545', terminalBinding.cajaNombre);
                const postLanVersion =
                  typeof postLanState?.lanVersion === 'number' ? postLanState.lanVersion : 0;
                const lanChangedDuringFetch =
                  preLanVersion > 0 && postLanVersion > 0 && postLanVersion !== preLanVersion;
                if (!lanChangedDuringFetch) {
                  await lanSyncSnapshot('127.0.0.1:4545', {
                    ...fullData,
                    snapshot_fetched_at_ms: fullFetchStartedAtMs,
                  });
                }
                keepaliveCatalogVersionRef.current = incomingCatalogVer;
              }
            } catch {
              // Se reintentará en el siguiente ciclo de keepalive
            } finally {
              keepaliveFullSyncInFlightRef.current = false;
            }
          })();
        }

        const pendingPrints = Array.isArray(data?.impresionesRemotasPendientes)
          ? data.impresionesRemotasPendientes
          : [];
        for (const job of pendingPrints) {
          if (!job?.id || processedRemotePrintIds.has(job.id)) continue;
          processedRemotePrintIds.add(job.id);
          const printerTarget = String(job.printer_ip || posConfig.ipImpresora || '').trim();
          const content = String(job.contenido_escpos || '');
          if (printerTarget && content) {
            enqueueThermalPrintJob(`COMANDA-${String(job.id).slice(0, 6)}`, () =>
              printRawEscPosRemote(content, printerTarget)
            );
          }
          void posFetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'CONFIRMAR_IMPRESION_REMOTA', ids: [job.id] }),
            timeoutMs: 3500,
          }).catch(() => {});
        }
      } catch {
        // Ignorar si no hay internet temporalmente
      }
    };

    void pollPrincipalKeepalive();
    const timer = setInterval(() => void pollPrincipalKeepalive(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [terminalBinding, session, viewMode, posConfig]);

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

  const handleOpenModule = useCallback(
    async (mod: ComputedModuleCardState, mode: 'WINDOW' | 'BROWSER' = 'WINDOW') => {
      if (mod.executionMode === 'LOCAL_POS') {
        setViewMode('POS');
        return;
      }

      const ssoUrl = buildDesktopSuiteSsoUrl(mod.href, getStoredDesktopToken());

      if (mode === 'BROWSER') {
        await openExternalBrowser(ssoUrl);
        return;
      }

      const res = await openSuiteModuleWindow({
        moduleKey: mod.key,
        title: mod.title,
        url: ssoUrl,
      });
      if (!res.ok && res.error) {
        setUpdateError(res.error);
      }
    },
    []
  );

  const handleToggleTheme = useCallback(() => {
    setPosConfig((prev) => {
      const next: ElianaPosConfig = {
        ...prev,
        themeDesktop: prev.themeDesktop === 'DARK' ? 'LIGHT' : 'DARK',
      };
      saveElianaPosConfig(next);
      return next;
    });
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
        const loggedUser = getCachedOfflineSession();
        const loginTerminalKind = derivePosTerminalKind({
          rolTerminal: terminalBinding?.rolTerminal || loadedCfg.rolTerminal,
          isAndroidApk: false,
        });
        const loginPerms = resolveEffectivePosPermissions({
          terminalKind: loginTerminalKind,
          actor: loggedUser
            ? {
                username: loggedUser.username,
                name: loggedUser.name,
                role: loggedUser.role,
                permissions: loggedUser.permissions,
              }
            : null,
        });
        if (!loginPerms.canOperateThisTerminal) {
          clearDesktopAuthSession();
          throw new Error(
            'Tu perfil es exclusivo de Comandera de Salón o no tiene permisos para operar esta Caja de facturación.'
          );
        }
        const isSameShiftOwner =
          !openShiftOwner ||
          !loggedUser ||
          (openShiftOwner.usuario_username &&
            openShiftOwner.usuario_username.toLowerCase() === loggedUser.username.toLowerCase()) ||
          openShiftOwner.cajero_nombre.toLowerCase() === loggedUser.name.toLowerCase();
        setViewMode(
          !canUserAccessHub(loggedUser)
            ? 'POS'
            : loadedCfg.startupScreen === 'POS_VENTAS' && isSameShiftOwner
              ? 'POS'
              : 'HUB'
        );
        setIsStandby(false);
        setSession(loggedUser);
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
        const offlineTerminalKind = derivePosTerminalKind({
          rolTerminal: terminalBinding?.rolTerminal || loadedCfg.rolTerminal,
          isAndroidApk: false,
        });
        const offlinePerms = resolveEffectivePosPermissions({
          terminalKind: offlineTerminalKind,
          actor: {
            username: offlineUser.username,
            name: offlineUser.name,
            role: offlineUser.role,
            permissions: offlineUser.permissions,
          },
        });
        if (!offlinePerms.canOperateThisTerminal) {
          clearDesktopAuthSession();
          throw new Error(
            'Tu perfil es exclusivo de Comandera de Salón o no tiene permisos para operar esta Caja de facturación.'
          );
        }
        const isSameShiftOwner =
          !openShiftOwner ||
          (openShiftOwner.usuario_username &&
            openShiftOwner.usuario_username.toLowerCase() === offlineUser.username.toLowerCase()) ||
          openShiftOwner.cajero_nombre.toLowerCase() === offlineUser.name.toLowerCase();
        setViewMode(
          !canUserAccessHub(offlineUser)
            ? 'POS'
            : loadedCfg.startupScreen === 'POS_VENTAS' && isSameShiftOwner
              ? 'POS'
              : 'HUB'
        );
        setIsStandby(false);
        setSession(offlineUser);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error iniciando sesión');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking || !bootSplashDone) {
    return (
      <ElianaBootSplash
        ready={!checking}
        minDurationMs={950}
        onFinished={() => setBootSplashDone(true)}
      />
    );
  }

  // 1. Primera vez en este PC (o terminal liberada en Admin POS) -> Asistente de 3 opciones
  if (!terminalBinding) {
    return (
      <PosFirstTimeTerminalWizard
        onCompleted={(binding, nextCfg) => {
          setTerminalBinding(binding);
          setPosConfig(nextCfg);
        }}
      />
    );
  }

  // 2. Si este PC es COMANDERO, entra directo al selector de Mesero + PIN 4 dígitos (cero login personal)
  if (terminalBinding.rolTerminal === 'COMANDERO') {
    return (
      <PosAppShell
        user={null}
        initialTab="MESAS"
        hasPendingUpdate={binaryUpdateAvailable}
        targetUpdateVersion={binaryUpdateVersion || hubState.targetVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        onInstallAndRestart={handleInstallAndRestart}
        isStandaloneDesktop={true}
        onDesktopLogout={() => {
          // Cierre de sesión operativo en Comandera: nunca desvincula el terminal (clearTerminalBinding).
          clearDesktopAuthSession();
        }}
      />
    );
  }

  if (session) {
    const effectiveViewMode = !canUserAccessHub(session) ? 'POS' : viewMode;
    if (effectiveViewMode === 'HUB') {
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
            lastCheckedAt={lastCheckedAt}
            isOnline={isOnline}
            onCheckUpdates={checkUpdates}
            onInstallAndRestart={handleInstallAndRestart}
            onSyncWebModules={handleSyncWebModules}
            onOpenModule={(mod, mode) => void handleOpenModule(mod, mode)}
            onToggleTheme={handleToggleTheme}
            onOpenSettings={() => setShowLauncherSettings(true)}
            onMinimize={() => void minimizeDesktopApp()}
            onLogout={performUnifiedDesktopLogout}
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
        initialTab="VENTAS"
        hasPendingUpdate={binaryUpdateAvailable || hubState.hasAppUpdate}
        targetUpdateVersion={binaryUpdateVersion || hubState.targetVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        onInstallAndRestart={handleInstallAndRestart}
        isStandaloneDesktop={true}
        onOpenAdminPanel={() =>
          canUserAccessHub(session) ? setViewMode('HUB') : performUnifiedDesktopLogout()
        }
        onSwitchDesktopSession={(newUser, newToken) => {
          saveDesktopAuthSession(newUser, newToken);
          setSession(getCachedOfflineSession());
        }}
        onDesktopLogout={performUnifiedDesktopLogout}
      />
    );
  }

  if (isStandby) {
    return (
      <ElianaBrandStandbyScreen
        terminalLabel={terminalBinding.cajaNombre}
        onWake={() => setIsStandby(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-white flex items-center justify-center p-4 relative">
      <div className="fixed top-3 left-3 flex items-center gap-2">
        <span className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-800">
          {terminalBinding.cajaNombre} ({terminalBinding.esPrincipal ? 'Principal' : 'Auxiliar'})
        </span>
        {binaryUpdateAvailable && (
          <button
            type="button"
            disabled={installingUpdate}
            onClick={() => void handleInstallAndRestart()}
            className="px-2.5 py-1.5 bg-[#1D4ED8] hover:bg-blue-700 disabled:opacity-70 text-white font-mono text-[10px] font-bold uppercase tracking-wider cursor-pointer"
          >
            {installingUpdate
              ? 'Actualizando...'
              : `Actualizar a v${binaryUpdateVersion || hubState.targetVersion}`}
          </button>
        )}
      </div>
      <div className="fixed top-3 right-3 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void minimizeDesktopApp()}
          className="px-2.5 py-1.5 bg-white border border-[#E4E4E7] hover:bg-zinc-100 text-[#111111] font-mono text-[10px] uppercase tracking-wider cursor-pointer"
        >
          Minimizar
        </button>
        <button
          type="button"
          onClick={() => void closeDesktopApp()}
          className="px-2.5 py-1.5 bg-white border border-red-300 hover:bg-red-50 text-red-700 font-mono text-[10px] uppercase tracking-wider cursor-pointer"
        >
          Cerrar App
        </button>
      </div>
      <div className="bg-white border border-[#E4E4E7] max-w-sm w-full p-6 space-y-4">
        <div className="text-center space-y-2">
          <div className="flex items-center justify-center">
            <ElianaBrandLogo theme="light" size="md" />
          </div>
          <p className="text-xs text-[#52525B]">
            Terminal de Escritorio Autónoma (Online &amp; Red Local LAN)
          </p>
        </div>

        {errorMsg && (
          <div className="p-2.5 bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-3">
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider font-bold text-[#52525B] mb-1">
              Usuario
            </label>
            <input
              autoFocus
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej: admin, eliana, arturo"
              className="w-full px-3 py-2.5 border border-[#E4E4E7] text-sm outline-none focus:border-[#111111]"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider font-bold text-[#52525B] mb-1">
              Contraseña
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••"
              className="w-full px-3 py-2.5 border border-[#E4E4E7] text-sm outline-none focus:border-[#111111]"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 bg-[#111111] hover:bg-[#27272A] disabled:opacity-60 text-white font-mono font-bold text-xs uppercase tracking-wider cursor-pointer"
          >
            {submitting ? 'Verificando...' : 'Ingresar a ELIANA'}
          </button>
        </form>

        <div className="pt-2 border-t border-[#E4E4E7] text-center">
          <button
            type="button"
            onClick={() => setShowServerCfg((v) => !v)}
            className="font-mono text-[10px] text-[#52525B] hover:text-[#111111] cursor-pointer"
          >
            Servidor nube: {serverUrl}
          </button>
          {showServerCfg && (
            <div className="mt-2 flex gap-1.5">
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="flex-1 px-2.5 py-1.5 border border-[#E4E4E7] text-[11px] font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  const normalizedUrl = normalizePosCloudOrigin(serverUrl);
                  setServerUrl(normalizedUrl);
                  localStorage.setItem(DESKTOP_SERVER_URL_KEY, normalizedUrl);
                  resetPosCloudCircuit();
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                      new CustomEvent(POS_CLOUD_FORCE_SYNC_EVENT, { detail: { forceNow: true } })
                    );
                  }
                  setShowServerCfg(false);
                }}
                className="px-3 py-1.5 bg-[#1D4ED8] text-white font-mono text-[10px] font-bold uppercase cursor-pointer"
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

function WebLanComanderoBootstrap() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const cfg = loadElianaPosConfig();
    const host =
      typeof window !== 'undefined' && window.location.host
        ? window.location.host
        : cfg.ipCajaPrincipal;
    const nextCfg: ElianaPosConfig = {
      ...cfg,
      rolTerminal: 'COMANDERO',
      ipCajaPrincipal: host,
      imprimirComandasPorPrincipal: true,
    };
    saveElianaPosConfig(nextCfg);
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] font-mono text-xs text-[#52525B]">
        Conectando Comandero a Caja Principal...
      </div>
    );
  }

  return (
    <PosAppShell
      user={null}
      initialTab="MESAS"
      isStandaloneDesktop={false}
    />
  );
}

const isLanWebOrComanderoRoute =
  typeof window !== 'undefined' &&
  (!isTauriDesktop() || window.location.pathname.startsWith('/comandero'));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isLanWebOrComanderoRoute ? <WebLanComanderoBootstrap /> : <DesktopAuthGate />}
  </React.StrictMode>
);
