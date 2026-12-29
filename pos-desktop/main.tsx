import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { Minus, X } from 'lucide-react';
import './desktop.css';
import localManifestJson from '@/config/pos-release-manifest.json';
import PosAppShell from '@/components/pos/PosAppShell';
import ElianaLoginSurface from '@/components/auth/ElianaLoginSurface';
import ElianaBrandStandbyScreen from '@/components/brand/ElianaBrandStandbyScreen';
import ElianaBootSplash from '@/components/brand/ElianaBootSplash';
import ElianaDesktopHub from '@/components/pos/ElianaDesktopHub';
import ElianaLauncherSettingsModal from '@/components/pos/ElianaLauncherSettingsModal';
import PosTerminalSettingsModal from '@/components/pos/PosTerminalSettingsModal';
import PosFirstTimeTerminalWizard from '@/components/pos/PosFirstTimeTerminalWizard';
import {
  computeUpdateProgressPercent,
  PosUpdateActionButton,
} from '@/components/pos/PosGlobalUpdateBanner';
import {
  clearTerminalBinding,
  getLocalIpAddress,
  getOrCreateDeviceId,
  loadTerminalBinding,
  saveTerminalBinding,
  type TerminalBindingCache,
} from '@/lib/terminalIdentity';
import { DEFAULT_CLOUD_ORIGIN } from '@/lib/cloudOrigin';
import {
  authenticateOffline,
  buildDesktopSuiteSsoUrl,
  clearDesktopAuthSession,
  DESKTOP_SERVER_URL_KEY,
  DESKTOP_TOKEN_KEY,
  formatNonJsonHttpError,
  getApiBaseUrl,
  getCachedOfflineSession,
  getStoredDesktopToken,
  normalizePosCloudOrigin,
  parseJsonSafe,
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
  classifyRemotePrintJob,
  executeClaimedRemotePrintJob,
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
import {
  resolvePrincipalKeepaliveIntervalMs,
  shouldRunFocusRefresh,
} from '@/lib/posCloudPollingPolicy';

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
  const [serverUrl, setServerUrl] = useState(DEFAULT_CLOUD_ORIGIN);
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

  const [showLauncherSettings, setShowLauncherSettings] = useState(false);
  const [showHardwareSettings, setShowHardwareSettings] = useState(false);
  const [syncedWebMap, setSyncedWebMap] = useState(() => getSyncedWebModuleVersions());
  const [isStandby, setIsStandby] = useState(false);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const keepaliveCatalogVersionRef = useRef<string | null>(null);
  const lastKeepaliveAtRef = useRef<number>(0);
  const lastUpdateOnlineCheckAtRef = useRef<number>(0);
  const [documentHidden, setDocumentHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const keepaliveFullSyncInFlightRef = useRef<boolean>(false);
  const installedVersionRef = useRef<string>(LOCAL_MANIFEST.appVersion);
  const updateRetryTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const [openShiftOwner, setOpenShiftOwner] = useState<{
    cajero_nombre: string;
    usuario_username?: string | null;
    numero_turno?: number;
  } | null>(null);

  const performUnifiedDesktopLogout = useCallback(() => {
    clearDesktopAuthSession();
    void posFetch('/api/auth/logout', { method: 'POST', timeoutMs: 3000 }).catch(() => {});
    setViewMode('HUB');
    setSession(null);
    setPassword('');
    setIsStandby(true);
  }, []);

  const checkUpdates = useCallback(async (versionOverride?: string): Promise<boolean> => {
    if (versionOverride && versionOverride.trim()) {
      installedVersionRef.current = versionOverride.trim();
      setInstalledVersion(versionOverride.trim());
    }
    setCheckingUpdates(true);
    setUpdateError(null);
    let ok = true;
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
        ok = false;
      }

      if (binaryRes.status === 'fulfilled' && binaryRes.value) {
        setBinaryUpdateAvailable(Boolean(binaryRes.value.available));
        setBinaryUpdateVersion(binaryRes.value.available ? binaryRes.value.latestVersion : null);
      } else {
        ok = false;
      }
      setLastCheckedAt(Date.now());
    } finally {
      setCheckingUpdates(false);
    }
    return ok;
  }, []);

  const markDesktopBootStage = useCallback((stage: string, mounted?: boolean) => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      __ELIANA_BOOT_STAGE__?: string;
      __ELIANA_BOOT_LOG__?: string[];
      __ELIANA_REACT_MOUNTED__?: boolean;
    };
    w.__ELIANA_BOOT_STAGE__ = stage;
    if (Array.isArray(w.__ELIANA_BOOT_LOG__)) {
      w.__ELIANA_BOOT_LOG__.push(`${new Date().toISOString()} ${stage}`);
    }
    if (mounted) {
      w.__ELIANA_REACT_MOUNTED__ = true;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const clearRetryTimers = () => {
      for (const id of updateRetryTimersRef.current) {
        clearTimeout(id);
      }
      updateRetryTimersRef.current = [];
    };

    const bootHardWatchdog = setTimeout(() => {
      if (active) {
        markDesktopBootStage('bootstrap-hard-watchdog', true);
        setChecking(false);
      }
    }, 2800);

    const bootstrap = async () => {
      let finalCfg = loadElianaPosConfig();
      try {
        // Fase A: hidratación local inmediata (< 50 ms) para operar offline/LAN sin esperar la nube
        markDesktopBootStage('bootstrap-phase-a-local');
        let binding = await loadTerminalBinding();
        if (!active) return;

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

        // Fase B: validación online de binding acotada (<= 2200 ms)
        markDesktopBootStage('bootstrap-phase-b-cloud-check');
        let onlineTimeoutId: ReturnType<typeof setTimeout> | null = null;
        try {
          const devId = binding?.deviceId || getOrCreateDeviceId();
          const ip = await getLocalIpAddress();
          const needsToken = !getStoredDesktopToken() && !binding?.deviceToken;
          const res = await Promise.race([
            posFetch(
              `/api/pos/cajas?device_id=${encodeURIComponent(devId)}&ip=${encodeURIComponent(ip)}${needsToken ? '&issue_token=1' : ''}`,
              { timeoutMs: 2000 }
            ),
            new Promise<never>((_, reject) => {
              onlineTimeoutId = setTimeout(
                () => reject(new Error('bootstrap-cloud-check-timeout')),
                2200
              );
            }),
          ]);
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data && typeof data === 'object') {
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
                  : finalCfg.ipCajaPrincipal;
                const nextCfg: ElianaPosConfig = {
                  ...finalCfg,
                  rolTerminal: derivedRole,
                  nombreCaja: b.nombre,
                  ipCajaPrincipal: derivedRole === 'PRINCIPAL' ? '127.0.0.1:4545' : pIp,
                };
                saveElianaPosConfig(nextCfg);
                finalCfg = nextCfg;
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
              if (active) {
                setTerminalBinding(binding);
                setPosConfig(finalCfg);
                void syncLanNodeConfigToRust(finalCfg);
              }
            }
          }
        } catch {
          // Sin internet, HTTP 402/5xx o timeout: conservar binding/sesión en caché para operación offline/LAN
        } finally {
          if (onlineTimeoutId !== null) clearTimeout(onlineTimeoutId);
        }
      } catch (bootErr) {
        console.error('[ELIANA bootstrap] Error inesperado en arranque:', bootErr);
      } finally {
        clearTimeout(bootHardWatchdog);
        if (active) {
          markDesktopBootStage('bootstrap-ready', true);
          setChecking(false);
        }
      }

      // Fase C: verificación de actualizaciones en background (nunca bloquea el splash ni la UI)
      if (!active) return;
      void (async () => {
        let ver: string | null = null;
        try {
          ver = await getDesktopAppVersion();
        } catch (verErr) {
          console.warn('[ELIANA bootstrap] getDesktopAppVersion falló:', verErr);
        }
        if (ver && active) {
          installedVersionRef.current = ver;
          setInstalledVersion(ver);
        }
        if (active && finalCfg.autoCheckUpdates !== false) {
          let ok = false;
          try {
            ok = await checkUpdates(ver || installedVersionRef.current);
          } catch (updErr) {
            console.warn('[ELIANA bootstrap] checkUpdates falló:', updErr);
            ok = false;
          }
          if (!ok && active) {
            clearRetryTimers();
            const t1 = setTimeout(() => {
              if (active) void checkUpdates().catch(() => {});
            }, 6000);
            const t2 = setTimeout(() => {
              if (active) void checkUpdates().catch(() => {});
            }, 20000);
            updateRetryTimersRef.current = [t1, t2];
          }
        }
      })();
    };
    void bootstrap();
    return () => {
      active = false;
      clearTimeout(bootHardWatchdog);
      clearRetryTimers();
    };
  }, [checkUpdates, markDesktopBootStage]);

  useEffect(() => {
    const onVisChange = () => {
      setDocumentHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  useEffect(() => {
    if (posConfig.autoCheckUpdates === false) return;
    const onOnline = () => {
      if (!shouldRunFocusRefresh(lastUpdateOnlineCheckAtRef.current, Date.now(), 30_000)) return;
      lastUpdateOnlineCheckAtRef.current = Date.now();
      void checkUpdates();
    };
    window.addEventListener('online', onOnline);
    const timer = setInterval(() => {
      if (isStandby || document.visibilityState === 'hidden') return;
      void checkUpdates();
    }, 2 * 60 * 60 * 1000);
    return () => {
      window.removeEventListener('online', onOnline);
      clearInterval(timer);
    };
  }, [checkUpdates, posConfig.autoCheckUpdates, isStandby]);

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
  // gobernado por resolvePrincipalKeepaliveIntervalMs (se detiene en Standby/hidden sin turno abierto).
  useEffect(() => {
    if (!terminalBinding || terminalBinding.rolTerminal !== 'PRINCIPAL') return;
    const isActivePosView = Boolean(session && viewMode === 'POS');
    const keepaliveIntervalMs = resolvePrincipalKeepaliveIntervalMs({
      isPrincipal: true,
      isActivePosView,
      isStandby,
      documentHidden,
      hasOpenShiftOwner: Boolean(openShiftOwner),
    });
    if (keepaliveIntervalMs === null) return;

    let active = true;
    const processedRemotePrintIds = new Set<string>();

    const pollPrincipalKeepalive = async () => {
      try {
        lastKeepaliveAtRef.current = Date.now();
        const fecha = getColombiaDateStr();
        const res = await posFetch(
          `/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(terminalBinding.cajaNombre)}&scope=live&claim_print=1&device_id=${encodeURIComponent(terminalBinding.deviceId)}`,
          { timeoutMs: 5000, useEtagCache: true }
        );
        if (!res.ok || !active) return;
        if (res.headers.get('X-Eliana-From-Etag-304') === '1') return;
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
          const content = String(job.contenido_escpos || '');
          const classified = classifyRemotePrintJob({
            id: job.id,
            orden_id: job.orden_id ?? null,
            estacion: job.estacion ?? null,
            printer_ip: job.printer_ip ?? null,
            contenido_escpos: content,
          });
          const jobPrefix = classified.kind === 'PRECUENTA' ? 'PRECUENTA' : classified.kind === 'PRUEBA_TERMINAL' ? 'PRUEBA' : 'COMANDA';
          if (content) {
            enqueueThermalPrintJob(`${jobPrefix}-${String(job.id).slice(0, 6)}`, () =>
              executeClaimedRemotePrintJob(
                {
                  id: job.id,
                  orden_id: job.orden_id ?? null,
                  estacion: job.estacion ?? null,
                  printer_ip: job.printer_ip ?? null,
                  contenido_escpos: content,
                },
                {
                  cajasCatalogo: Array.isArray(data?.cajasCatalogo) ? data.cajasCatalogo : undefined,
                  dispositivos: Array.isArray(data?.dispositivos) ? data.dispositivos : undefined,
                  fallbackConfig: posConfig,
                }
              )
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

    if (shouldRunFocusRefresh(lastKeepaliveAtRef.current, Date.now(), 15_000)) {
      void pollPrincipalKeepalive();
    }
    const timer = setInterval(() => void pollPrincipalKeepalive(), keepaliveIntervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [terminalBinding, session, viewMode, posConfig, isStandby, documentHidden, openShiftOwner]);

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
        const parsed = await parseJsonSafe<{
          success?: boolean;
          error?: string;
          user?: { username: string; name: string; role: string; cargo?: string };
          token?: string;
          offlineUsers?: OfflineUserRecord[];
        }>(res);
        if (!parsed.ok) {
          throw new Error(formatNonJsonHttpError(res.status, parsed.rawText));
        }
        const data = parsed.data;
        if (!res.ok || !data?.success || !data.user) {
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

  const hasPendingDesktopUpdate = binaryUpdateAvailable || hubState.hasAppUpdate;
  const targetDesktopVersion = binaryUpdateVersion || hubState.targetVersion;

  useEffect(() => {
    if (bootSplashDone) {
      markDesktopBootStage('splash-finished', true);
    }
  }, [bootSplashDone, markDesktopBootStage]);

  if (!bootSplashDone) {
    return (
      <ElianaBootSplash
        ready={!checking}
        minDurationMs={950}
        onFinished={() => {
          markDesktopBootStage('splash-on-finished', true);
          setBootSplashDone(true);
        }}
      />
    );
  }

  // 1. Primera vez en este PC (o terminal liberada en Admin POS) -> Asistente de 3 opciones
  if (!terminalBinding) {
    return (
      <PosFirstTimeTerminalWizard
        hasPendingUpdate={hasPendingDesktopUpdate}
        targetUpdateVersion={targetDesktopVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
        onInstallAndRestart={() => void handleInstallAndRestart()}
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
        hasPendingUpdate={hasPendingDesktopUpdate}
        targetUpdateVersion={targetDesktopVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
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
            onCheckUpdates={async () => {
              await checkUpdates();
            }}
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
              onCheckUpdatesNow={async () => {
                await checkUpdates();
              }}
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
        hasPendingUpdate={hasPendingDesktopUpdate}
        targetUpdateVersion={targetDesktopVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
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
        hasPendingUpdate={hasPendingDesktopUpdate}
        targetUpdateVersion={targetDesktopVersion}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
        onInstallAndRestart={() => void handleInstallAndRestart()}
        onWake={() => setIsStandby(false)}
      />
    );
  }

  return (
    <ElianaLoginSurface
      username={username}
      password={password}
      onUsernameChange={setUsername}
      onPasswordChange={setPassword}
      onSubmit={handleLogin}
      loading={submitting}
      error={errorMsg || undefined}
      terminalLabel={`${terminalBinding.cajaNombre} (${terminalBinding.esPrincipal ? 'Principal' : 'Auxiliar'})`}
      usernamePlaceholder="Ej: admin, eliana, arturo"
      passwordPlaceholder="••••"
      submitLabel="Ingresar"
      topLeftSlot={
        <PosUpdateActionButton
          available={hasPendingDesktopUpdate}
          targetVersion={targetDesktopVersion}
          installing={installingUpdate}
          progress={computeUpdateProgressPercent(updateProgress)}
          error={updateError}
          onTriggerUpdate={() => void handleInstallAndRestart()}
          compact
        />
      }
      windowControlsSlot={
        <>
          <button
            type="button"
            onClick={() => void minimizeDesktopApp()}
            title="Minimizar"
            aria-label="Minimizar"
            className="w-8 h-8 rounded-none bg-white border border-[#D4D4D8] hover:bg-[#FAFAFA] text-[#52525B] hover:text-[#18181B] flex items-center justify-center cursor-pointer transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void closeDesktopApp()}
            title="Cerrar"
            aria-label="Cerrar"
            className="w-8 h-8 rounded-none bg-white border border-[#D4D4D8] hover:bg-red-50 hover:border-red-300 hover:text-red-600 text-[#52525B] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </>
      }
      footerSlot={
        <div className="space-y-2 text-center">
          <button
            type="button"
            onClick={() => setShowServerCfg((v) => !v)}
            className="font-mono text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer transition"
          >
            Servidor nube: {serverUrl}
          </button>
          {showServerCfg && (
            <div className="flex gap-1.5 pt-1">
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="flex-1 h-8 px-2 rounded-none border border-[#D4D4D8] bg-white text-[11px] font-mono text-[#18181B] outline-none focus:border-[#2563EB]"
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
                className="h-8 px-3 rounded-none bg-[#18181B] hover:bg-[#27272A] text-white font-mono text-[10px] font-semibold uppercase cursor-pointer"
              >
                Guardar
              </button>
            </div>
          )}
        </div>
      }
    />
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

export function clearDesktopUiCacheOnly(): void {
  if (typeof window === 'undefined') return;
  clearDesktopAuthSession();
  const uiCacheKeys = [
    'eliana_pos_ticket_nav_mode',
    'eliana_comandero_operarios_cache_v1',
    'eliana_synced_web_modules_v1',
    'eliana_pos_cashier_ticket_filter_v1',
    'eliana_pos_ui_scale_v1',
  ];
  for (const key of uiCacheKeys) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
  }
}

export interface DesktopRootErrorBoundaryProps {
  children: React.ReactNode;
  onRetry?: () => void;
}

interface DesktopRootErrorBoundaryState {
  hasError: boolean;
  message: string;
  stack: string;
}

export class DesktopRootErrorBoundary extends React.Component<
  DesktopRootErrorBoundaryProps,
  DesktopRootErrorBoundaryState
> {
  constructor(props: DesktopRootErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '', stack: '' };
  }

  static getDerivedStateFromError(error: Error): DesktopRootErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || String(error || 'Error desconocido al iniciar ELIANA POS.'),
      stack: error?.stack || '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ELIANA DesktopRootErrorBoundary]', error, info?.componentStack);
    if (info?.componentStack && !this.state.stack.includes(info.componentStack)) {
      this.setState((prev) => ({
        ...prev,
        stack: `${prev.stack}\n${info.componentStack}`.trim(),
      }));
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '', stack: '' });
    this.props.onRetry?.();
  };

  private handleResetCacheAndReload = (): void => {
    clearDesktopUiCacheOnly();
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const stackPreview = this.state.stack
      ? this.state.stack.split('\n').slice(0, 8).join('\n')
      : '';
    return (
      <div
        data-eliana-error-boundary="true"
        className="min-h-screen w-full bg-[#F4F4F5] text-[#18181B] flex items-center justify-center p-4 font-sans"
      >
        <div
          role="alert"
          className="w-full max-w-xl bg-white border border-red-300 p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 pb-2">
            <h1 className="font-mono text-xs font-bold uppercase tracking-wider text-red-700">
              Error de arranque — ELIANA POS Desktop
            </h1>
            <button
              type="button"
              onClick={() => void closeDesktopApp()}
              className="px-2 py-1 border border-zinc-300 bg-white hover:bg-zinc-100 font-mono text-[10px] font-bold uppercase cursor-pointer"
            >
              Cerrar
            </button>
          </div>
          <p className="text-sm font-semibold text-zinc-900 break-words">
            {this.state.message}
          </p>
          {stackPreview && (
            <pre className="max-h-48 overflow-auto bg-zinc-50 border border-zinc-200 p-2.5 text-[10px] font-mono text-zinc-700 whitespace-pre-wrap break-all">
              {stackPreview}
            </pre>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3.5 py-2 bg-[#18181B] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase cursor-pointer"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={this.handleResetCacheAndReload}
              className="px-3.5 py-2 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 font-mono text-[11px] font-bold uppercase cursor-pointer"
            >
              Restablecer caché local y recargar
            </button>
          </div>
          <p className="text-[11px] text-zinc-500">
            Tus ventas locales y base de datos SQLite no se modifican con estas acciones.
          </p>
        </div>
      </div>
    );
  }
}

export function DesktopAppRoot({ forceLanComandero }: { forceLanComandero?: boolean } = {}) {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const w = window as unknown as {
        __ELIANA_REACT_MOUNTED__?: boolean;
        __ELIANA_BOOT_STAGE__?: string;
        __ELIANA_BOOT_LOG__?: string[];
      };
      w.__ELIANA_REACT_MOUNTED__ = true;
      w.__ELIANA_BOOT_STAGE__ = 'react-root-mounted';
      if (Array.isArray(w.__ELIANA_BOOT_LOG__)) {
        w.__ELIANA_BOOT_LOG__.push(`${new Date().toISOString()} react-root-mounted`);
      }
    }
  }, []);

  const isLanWebOrComanderoRoute =
    typeof forceLanComandero === 'boolean'
      ? forceLanComandero
      : typeof window !== 'undefined' &&
        (!isTauriDesktop() || window.location.pathname.startsWith('/comandero'));

  return (
    <DesktopRootErrorBoundary>
      {isLanWebOrComanderoRoute ? <WebLanComanderoBootstrap /> : <DesktopAuthGate />}
    </DesktopRootErrorBoundary>
  );
}

const BOOT_GUARD_WINDOW_MS = 10_000;
const bootStartedAtMs = Date.now();

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    const withinBoot = Date.now() - bootStartedAtMs <= BOOT_GUARD_WINDOW_MS;
    console.error(
      withinBoot ? '[ELIANA boot window.error]' : '[ELIANA window.error]',
      event.error || event.message
    );
  });
  window.addEventListener('unhandledrejection', (event) => {
    const withinBoot = Date.now() - bootStartedAtMs <= BOOT_GUARD_WINDOW_MS;
    console.error(
      withinBoot ? '[ELIANA boot unhandledrejection]' : '[ELIANA unhandledrejection]',
      event.reason
    );
  });
}

const rootElement = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <DesktopAppRoot />
    </React.StrictMode>
  );
}
