'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  Undo2,
  Loader2,
  Radio,
  AlertCircle,
  Headphones,
  CloudOff,
  RefreshCw,
  Keyboard,
} from 'lucide-react';
import {
  COSTEO_VOICE_TAB_META,
  tryResolveLocalFastVoiceCommand,
  type CosteoVoiceTabKey,
  type ResolvedVoiceCommandResult,
  type ResolvedVoiceCorrection,
  type ResolvedVoiceItem,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';
import {
  CosteoVoiceAudioController,
  isSpeechRecognitionSupported,
  type VoiceAudioCapturePayload,
  type VoiceControllerState,
} from '@/lib/costeoVoiceAudioController';
import {
  ALLOWED_DESKTOP_VOICE_SHORTCUTS,
  configureDesktopCosteoShortcut,
  getDesktopCosteoShortcutState,
  getNativeAudioRouteState,
  isNativeAndroidHandsFreeRuntime,
  subscribeCosteoHandsFreeEvents,
  syncNativeActiveCosteoTab,
  type CosteoAudioRouteKind,
  type DesktopCosteoShortcutKey,
} from '@/lib/costeoHandsFreeNativeBridge';
import {
  COLD_ROOM_FETCH_TIMEOUT_MS,
  COSTEO_VOICE_OUTBOX_CHANGED_EVENT,
  drainCosteoVoiceOutboxSingleFlight,
  enqueueOfflineColdRoomTurn,
  fetchWithColdRoomTimeout,
  getVoiceOutboxPendingCount,
  isColdRoomNetworkFailure,
  saveOfflineCosteoSnapshot,
  undoOfflineVoiceRegistros,
} from '@/lib/costeoOfflineVoiceQueue';
import {
  shouldInterceptSpaceForVoice,
  type CosteoVoiceMode,
} from '@/lib/costeoPosKeyboardEngine';

export interface VoiceLiveFeedEntry {
  id: string;
  nombre: string;
  qtyLabel: string;
  unitPrice: number;
  baseUnit: string;
  total: number;
  tabLabel: string;
  horaExacta: string;
  registroIds: string[];
}

export interface CosteoVoiceAssistantBarProps {
  activeTab: CosteoVoiceTabKey;
  fecha: string;
  catalog: VoiceCatalogCandidate[];
  preciosVigentes?: Record<string, { unitPrice?: number } | number>;
  recentEntries: VoiceRecentEntry[];
  tabCount: number;
  tabTotal: number;
  theme?: 'LIGHT' | 'DARK';
  hasBlockingModal?: boolean;
  onVoiceModeChange?: (mode: CosteoVoiceMode) => void;
  onVoiceAddItems: (items: ResolvedVoiceItem[]) => Promise<string[]> | string[];
  onVoiceSwitchTab: (tab: CosteoVoiceTabKey) => void;
  onVoiceUndo: (registroIds: string[]) => Promise<void> | void;
  onVoiceCorrectItem: (correction: ResolvedVoiceCorrection) => Promise<void> | void;
  onToast?: (type: 'ok' | 'err', message: string) => void;
}

const MODE_LABELS: Record<CosteoVoiceMode, string> = {
  OFF: 'OFF',
  PTT_HOLD: 'ESPACIO · SOSTENIDA',
  PTT_TAP: 'ESPACIO · AL TOQUE',
  HANDS_FREE: 'MANOS LIBRES',
};

export default function CosteoVoiceAssistantBar({
  activeTab,
  fecha,
  catalog,
  preciosVigentes,
  recentEntries,
  tabCount,
  tabTotal,
  theme = 'LIGHT',
  hasBlockingModal = false,
  onVoiceModeChange,
  onVoiceAddItems,
  onVoiceSwitchTab,
  onVoiceUndo,
  onVoiceCorrectItem,
  onToast,
}: CosteoVoiceAssistantBarProps) {
  const [voiceMode, setVoiceMode] = useState<CosteoVoiceMode>('OFF');
  const [controllerState, setControllerState] = useState<VoiceControllerState>('IDLE');
  const [interimText, setInterimText] = useState('');
  const [lastFeed, setLastFeed] = useState<VoiceLiveFeedEntry | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [audioRoute, setAudioRoute] = useState<CosteoAudioRouteKind>('WEB_DEFAULT');
  const [headsetName, setHeadsetName] = useState<string | null>(null);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [hwShortcutEnabled, setHwShortcutEnabled] = useState(false);
  const [hwShortcutKey, setHwShortcutKey] = useState<DesktopCosteoShortcutKey>('F9');
  const [hwNativeRegistered, setHwNativeRegistered] = useState(false);
  const [isAndroidNative, setIsAndroidNative] = useState(false);

  const controllerRef = useRef<CosteoVoiceAudioController | null>(null);
  const spaceHoldActiveRef = useRef(false);
  const handsFreeSessionRef = useRef(false);
  const latestPropsRef = useRef({
    activeTab,
    fecha,
    catalog,
    preciosVigentes,
    recentEntries,
    tabCount,
    tabTotal,
    voiceMode,
    hasBlockingModal,
    onVoiceModeChange,
    onVoiceAddItems,
    onVoiceSwitchTab,
    onVoiceUndo,
    onVoiceCorrectItem,
    onToast,
  });

  useEffect(() => {
    latestPropsRef.current = {
      activeTab,
      fecha,
      catalog,
      preciosVigentes,
      recentEntries,
      tabCount,
      tabTotal,
      voiceMode,
      hasBlockingModal,
      onVoiceModeChange,
      onVoiceAddItems,
      onVoiceSwitchTab,
      onVoiceUndo,
      onVoiceCorrectItem,
      onToast,
    };
  });

  useEffect(() => {
    setSpeechSupported(isSpeechRecognitionSupported());
    setIsAndroidNative(isNativeAndroidHandsFreeRuntime());
    void getVoiceOutboxPendingCount().then((cnt) => setOfflineQueueCount(cnt));
    void getDesktopCosteoShortcutState().then((st) => {
      setHwShortcutEnabled(st.enabled);
      setHwShortcutKey(st.shortcut);
      setHwNativeRegistered(st.nativeRegistered);
    });
  }, []);

  // Persistir snapshot offline de catálogo + precios vigentes para cuarto frío (IndexedDB)
  useEffect(() => {
    if (catalog.length === 0) return;
    void saveOfflineCosteoSnapshot({
      fecha,
      catalog,
      preciosVigentes,
    });
  }, [catalog, fecha, preciosVigentes]);

  // Sincronizar pestaña activa con el servicio nativo Android si existe
  useEffect(() => {
    void syncNativeActiveCosteoTab({
      activeTab,
      activeTabLabel: COSTEO_VOICE_TAB_META[activeTab].label,
    });
  }, [activeTab]);

  const triggerOfflineOutboxDrain = useCallback(async () => {
    setSyncingOutbox(true);
    try {
      const report = await drainCosteoVoiceOutboxSingleFlight();
      setOfflineQueueCount(report.remainingCount);
      if (report.processedCount > 0) {
        latestPropsRef.current.onToast?.(
          'ok',
          `✓ ${report.processedCount} comando(s) de voz sincronizados desde cola offline.`
        );
      }
    } finally {
      setSyncingOutbox(false);
    }
  }, []);

  // Escuchar cambios en voice_outbox y reconexión Wi-Fi para auto-sync single-flight
  useEffect(() => {
    const onOutboxChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ pendingCount?: number }>;
      if (typeof custom.detail?.pendingCount === 'number') {
        setOfflineQueueCount(custom.detail.pendingCount);
      } else {
        void getVoiceOutboxPendingCount().then((cnt) => setOfflineQueueCount(cnt));
      }
    };
    const onOnline = () => {
      void triggerOfflineOutboxDrain();
    };
    window.addEventListener(COSTEO_VOICE_OUTBOX_CHANGED_EVENT, onOutboxChanged);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener(COSTEO_VOICE_OUTBOX_CHANGED_EVENT, onOutboxChanged);
      window.removeEventListener('online', onOnline);
    };
  }, [triggerOfflineOutboxDrain]);

  useEffect(() => {
    if (offlineQueueCount <= 0) return undefined;
    const timer = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void triggerOfflineOutboxDrain();
      }
    }, 12_000);
    return () => clearInterval(timer);
  }, [offlineQueueCount, triggerOfflineOutboxDrain]);

  // Estado de ruta de audio / diadema Bluetooth
  useEffect(() => {
    let cancelled = false;
    let unsubscribeNative: (() => void) | null = null;

    const refreshAudioRoute = async () => {
      const nativeState = await getNativeAudioRouteState();
      if (cancelled) return;
      if (nativeState.audioRoute !== 'WEB_DEFAULT') {
        setAudioRoute(nativeState.audioRoute);
        setHeadsetName(nativeState.deviceName || null);
        controllerRef.current?.setAudioRoute(nativeState.audioRoute);
        return;
      }
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.enumerateDevices === 'function'
      ) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (cancelled) return;
          const btMic = devices.find(
            (d) =>
              d.kind === 'audioinput' &&
              /(?:bluetooth|headset|hands-free|airpods|buds|diadema|jabra|plantronics|sony)/i.test(
                d.label || ''
              )
          );
          if (btMic) {
            setAudioRoute('BLUETOOTH_SCO');
            setHeadsetName(btMic.label || 'Diadema BT');
            controllerRef.current?.setAudioRoute('BLUETOOTH_SCO');
          } else {
            setAudioRoute('WEB_DEFAULT');
            setHeadsetName(null);
            controllerRef.current?.setAudioRoute('WEB_DEFAULT');
          }
        } catch {
          // Sin permisos aún para listar etiquetas de dispositivos
        }
      }
    };

    void refreshAudioRoute();
    void subscribeCosteoHandsFreeEvents({
      onHeadsetConnected: (ev) => {
        if (cancelled) return;
        setAudioRoute(ev.audioRoute || 'BLUETOOTH_SCO');
        setHeadsetName(ev.deviceName || 'Diadema BT');
        controllerRef.current?.setAudioRoute(ev.audioRoute || 'BLUETOOTH_SCO');
      },
      onHeadsetDisconnected: (ev) => {
        if (cancelled) return;
        setAudioRoute(ev.audioRoute || 'DEVICE_SPEAKER');
        setHeadsetName(null);
        controllerRef.current?.setAudioRoute(ev.audioRoute || 'DEVICE_SPEAKER');
      },
    }).then((unsub) => {
      if (cancelled) unsub();
      else unsubscribeNative = unsub;
    });

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void refreshAudioRoute();
    };
    mediaDevices?.addEventListener?.('devicechange', onDeviceChange);

    return () => {
      cancelled = true;
      unsubscribeNative?.();
      mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, []);

  const executeResolvedResult = useCallback(
    async (result: ResolvedVoiceCommandResult, isHandsFreeTurn: boolean) => {
      const controller = controllerRef.current;
      const props = latestPropsRef.current;

      if (result.intent === 'IGNORE_CHATTER') {
        // Silencio operativo sin ensuciar la hoja ni resetear watchdog
        if (isHandsFreeTurn && handsFreeSessionRef.current) {
          void controller?.startListening({
            useVadSilence: true,
            handsFreeTurn: true,
            playBeep: false,
          });
        }
        return;
      }

      if (isHandsFreeTurn && handsFreeSessionRef.current) {
        controller?.resetHandsFreeWatchdog();
      }

      let nextResume: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' = 'NONE';

      if (result.intent === 'PAUSE') {
        handsFreeSessionRef.current = false;
        controller?.beepPause();
        nextResume = props.voiceMode === 'HANDS_FREE' ? 'STANDBY' : 'NONE';
      } else {
        if (result.intent === 'SWITCH_TAB' && result.targetTab) {
          props.onVoiceSwitchTab(result.targetTab);
          controller?.beepSuccess();
        } else if (result.intent === 'ADD_ITEMS') {
          if (result.items.length > 0) {
            const savedIds = await props.onVoiceAddItems(result.items);
            const first = result.items[0];
            const total = result.items.reduce((acc, it) => acc + it.total, 0);
            setLastFeed({
              id: `feed-${Date.now()}`,
              nombre:
                result.items.length === 1
                  ? first.nombre
                  : `${result.items.length} ítems (${first.nombre}…)`,
              qtyLabel:
                result.items.length === 1
                  ? `${first.baseQty} ${first.baseUnit}${
                      first.factorToBase !== 1 ? ` · ${first.qtyInput} ${first.eqShortLabel}` : ''
                    }`
                  : `${result.items.reduce((acc, it) => acc + it.baseQty, 0).toFixed(2)} base`,
              unitPrice: first.unitPrice,
              baseUnit: first.baseUnit,
              total,
              tabLabel: COSTEO_VOICE_TAB_META[props.activeTab].label,
              horaExacta: result.horaExacta,
              registroIds: Array.isArray(savedIds) ? savedIds : [],
            });
            controller?.beepSuccess();
          } else {
            controller?.beepError();
          }
        } else if (result.intent === 'UNDO_LAST') {
          if (result.undoRegistroIds.length > 0) {
            await props.onVoiceUndo(result.undoRegistroIds);
            setLastFeed(null);
            controller?.beepSuccess();
          } else {
            controller?.beepError();
          }
        } else if (result.intent === 'CORRECT_ITEM') {
          if (result.correction) {
            await props.onVoiceCorrectItem(result.correction);
            setLastFeed({
              id: `feed-corr-${Date.now()}`,
              nombre: `${result.correction.nombre} (corr.)`,
              qtyLabel: `${result.correction.newBaseQty} ${result.correction.newBaseUnit}`,
              unitPrice: result.correction.newUnitPrice,
              baseUnit: result.correction.newBaseUnit,
              total: result.correction.newTotal,
              tabLabel: COSTEO_VOICE_TAB_META[props.activeTab].label,
              horaExacta: result.horaExacta,
              registroIds: [result.correction.targetRegistroId],
            });
            controller?.beepSuccess();
          } else {
            controller?.beepError();
          }
        } else if (result.intent === 'WHERE_AM_I' || result.intent === 'READ_LAST') {
          controller?.beepSuccess();
        }

        if (isHandsFreeTurn && handsFreeSessionRef.current) {
          nextResume = 'ACTIVE_TURN';
        } else if (props.voiceMode === 'HANDS_FREE' && !handsFreeSessionRef.current) {
          nextResume = 'STANDBY';
        }
      }

      if (result.ttsMessage && controller) {
        await controller.speak(result.ttsMessage, nextResume);
      } else if (nextResume === 'ACTIVE_TURN') {
        void controller?.startListening({
          useVadSilence: true,
          handsFreeTurn: true,
          playBeep: false,
        });
      } else if (nextResume === 'STANDBY') {
        controller?.startWakeWordStandby();
      }
    },
    []
  );

  const handleColdRoomOfflineFallback = useCallback(
    async (payload: VoiceAudioCapturePayload, isHandsFreeTurn: boolean) => {
      const controller = controllerRef.current;
      const props = latestPropsRef.current;
      const transcript = String(payload.transcript || '').trim();

      const offlineOutcome = await enqueueOfflineColdRoomTurn({
        transcript: transcript || undefined,
        audioBase64: payload.audioBase64 || undefined,
        mimeType: payload.mimeType || undefined,
        activeTab: props.activeTab,
        fecha: props.fecha,
        catalog: props.catalog,
        preciosVigentes: props.preciosVigentes,
        recentEntries: props.recentEntries,
      });

      const cnt = await getVoiceOutboxPendingCount();
      setOfflineQueueCount(cnt);

      if (
        offlineOutcome.route === 'OFFLINE_FAST_CATALOG' &&
        offlineOutcome.result &&
        offlineOutcome.result.items.length > 0
      ) {
        const res = offlineOutcome.result;
        if (res.targetTab && res.targetTab !== props.activeTab) {
          props.onVoiceSwitchTab(res.targetTab);
        }
        const first = res.items[0];
        const total = res.items.reduce((acc, it) => acc + it.total, 0);
        const effTab = res.targetTab || props.activeTab;
        setLastFeed({
          id: `feed-off-${Date.now()}`,
          nombre:
            res.items.length === 1
              ? first.nombre
              : `${res.items.length} ítems (${first.nombre}…)`,
          qtyLabel:
            res.items.length === 1
              ? `${first.baseQty} ${first.baseUnit} · cola`
              : `${res.items.reduce((acc, it) => acc + it.baseQty, 0).toFixed(2)} base · cola`,
          unitPrice: first.unitPrice,
          baseUnit: first.baseUnit,
          total,
          tabLabel: COSTEO_VOICE_TAB_META[effTab].label,
          horaExacta: offlineOutcome.horaExacta,
          registroIds: offlineOutcome.localRegistroIds,
        });
        controller?.beepSuccess();
      } else if (
        offlineOutcome.route === 'OFFLINE_LOCAL_COMMAND' &&
        offlineOutcome.result?.intent === 'SWITCH_TAB' &&
        offlineOutcome.result.targetTab
      ) {
        props.onVoiceSwitchTab(offlineOutcome.result.targetTab);
        controller?.beepSuccess();
      } else if (offlineOutcome.route === 'OFFLINE_UNDO') {
        setLastFeed(null);
        controller?.beepSuccess();
      } else {
        controller?.beepListenStart();
      }

      const nextResume: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' =
        isHandsFreeTurn && handsFreeSessionRef.current
          ? 'ACTIVE_TURN'
          : props.voiceMode === 'HANDS_FREE'
            ? 'STANDBY'
            : 'NONE';

      if (offlineOutcome.ttsMessage && controller) {
        await controller.speak(offlineOutcome.ttsMessage, nextResume);
      } else if (nextResume === 'ACTIVE_TURN') {
        void controller?.startListening({
          useVadSilence: true,
          handsFreeTurn: true,
          playBeep: false,
        });
      } else if (nextResume === 'STANDBY') {
        controller?.startWakeWordStandby();
      } else {
        setControllerState('IDLE');
      }
    },
    []
  );

  const processCapturedPayload = useCallback(
    async (payload: VoiceAudioCapturePayload) => {
      const controller = controllerRef.current;
      const props = latestPropsRef.current;
      const isHandsFreeTurn = props.voiceMode === 'HANDS_FREE' && handsFreeSessionRef.current;
      setErrorBanner(null);

      try {
        const transcript = String(payload.transcript || '').trim();

        // Fast-path local 0-tokens cuando tenemos transcripción en vivo
        if (transcript && !payload.audioBase64) {
          const fast = tryResolveLocalFastVoiceCommand(transcript, {
            activeTab: props.activeTab,
            fecha: props.fecha,
            catalog: props.catalog,
            preciosVigentes: props.preciosVigentes,
            recentEntries: props.recentEntries,
            tabCount: props.tabCount,
            tabTotal: props.tabTotal,
          });
          if (fast) {
            await executeResolvedResult(fast, isHandsFreeTurn);
            return;
          }
        }

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await handleColdRoomOfflineFallback(payload, isHandsFreeTurn);
          return;
        }

        const res = await fetchWithColdRoomTimeout(
          '/api/costeo-diario/voz',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              transcript: transcript || undefined,
              audioBase64: payload.audioBase64 || undefined,
              mimeType: payload.mimeType || undefined,
              activeTab: props.activeTab,
              fecha: props.fecha,
              recentEntries: props.recentEntries.slice(0, 8),
              preciosVigentes: props.preciosVigentes,
              tabCount: props.tabCount,
              tabTotal: props.tabTotal,
            }),
          },
          COLD_ROOM_FETCH_TIMEOUT_MS
        );

        if (isColdRoomNetworkFailure(res.status)) {
          await handleColdRoomOfflineFallback(payload, isHandsFreeTurn);
          return;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = String(data?.ttsMessage || 'No pude procesar el comando de voz.');
          setErrorBanner(msg);
          controller?.beepError();
          props.onToast?.('err', msg);
          if (controller) {
            await controller.speak(
              msg,
              isHandsFreeTurn ? 'ACTIVE_TURN' : props.voiceMode === 'HANDS_FREE' ? 'STANDBY' : 'NONE'
            );
          }
          return;
        }

        if (data?.rawTranscript) {
          setInterimText(String(data.rawTranscript));
        }

        const result = data?.result as ResolvedVoiceCommandResult | undefined;
        if (result) {
          await executeResolvedResult(result, isHandsFreeTurn);
        }
      } catch (err) {
        if (isColdRoomNetworkFailure(err)) {
          await handleColdRoomOfflineFallback(payload, isHandsFreeTurn);
          return;
        }
        const msg = 'Sin conexión con el servicio de voz.';
        setErrorBanner(msg);
        controller?.beepError();
        if (isHandsFreeTurn && handsFreeSessionRef.current) {
          void controller?.startListening({
            useVadSilence: true,
            handsFreeTurn: true,
            playBeep: false,
          });
        } else {
          setControllerState('IDLE');
        }
      }
    },
    [executeResolvedResult, handleColdRoomOfflineFallback]
  );

  // Inicialización única del controlador de audio
  useEffect(() => {
    const ctrl = new CosteoVoiceAudioController({
      onStateChange: (st) => setControllerState(st),
      onInterimTranscript: (txt) => setInterimText(txt),
      onCaptureComplete: (payload) => {
        void processCapturedPayload(payload);
      },
      onWakeWordDetected: (remainder) => {
        handsFreeSessionRef.current = true;
        setErrorBanner(null);
        if (remainder.trim().length > 1) {
          setInterimText(remainder);
          void processCapturedPayload({ transcript: remainder, hadWakeWord: true });
        } else {
          const tabLabel = COSTEO_VOICE_TAB_META[latestPropsRef.current.activeTab].label;
          void controllerRef.current?.speak(`Te escucho en ${tabLabel}.`, 'ACTIVE_TURN');
        }
      },
      onInactivityTimeout: () => {
        handsFreeSessionRef.current = false;
        controllerRef.current?.beepPause();
        void controllerRef.current?.speak(
          'Sesión en pausa. Di Oye Eliana para continuar.',
          'STANDBY'
        );
      },
      onHardwareTrigger: (notice) => {
        setErrorBanner(null);
        if (notice.action === 'OPEN_TURN' || notice.action === 'INTERRUPT_TTS') {
          handsFreeSessionRef.current = true;
          if (latestPropsRef.current.voiceMode === 'OFF') {
            setVoiceMode('PTT_TAP');
            latestPropsRef.current.onVoiceModeChange?.('PTT_TAP');
          }
        }
      },
      onError: (msg) => {
        setErrorBanner(msg);
      },
    });
    controllerRef.current = ctrl;
    return () => {
      ctrl.dispose();
      controllerRef.current = null;
    };
  }, [processCapturedPayload]);

  // Toggle opcional de disparador hardware Desktop (F9 pedal USB / MediaPlayPause diadema)
  const handleToggleHardwareShortcut = useCallback(
    async (nextEnabled: boolean, nextKey: DesktopCosteoShortcutKey = hwShortcutKey) => {
      setHwShortcutEnabled(nextEnabled);
      setHwShortcutKey(nextKey);
      controllerRef.current?.setHardwareTriggerEnabled(nextEnabled);
      const res = await configureDesktopCosteoShortcut({
        enabled: nextEnabled,
        shortcut: nextKey,
      });
      setHwNativeRegistered(res.nativeRegistered);
      if (res.error) {
        latestPropsRef.current.onToast?.('err', res.error);
      }
    },
    [hwShortcutKey]
  );

  // Desregistro limpio al desmontar y respaldo local de F9 puro / MediaPlayPause cuando la ventana tiene foco
  useEffect(() => {
    controllerRef.current?.setHardwareTriggerEnabled(hwShortcutEnabled);
    if (!hwShortcutEnabled || hwNativeRegistered) {
      return undefined;
    }

    const onLocalHwKey = (e: KeyboardEvent) => {
      if (e.repeat || latestPropsRef.current.hasBlockingModal) return;
      const isPureF9 =
        hwShortcutKey === 'F9' &&
        e.key === 'F9' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey;
      const isMediaPlayPause =
        hwShortcutKey === 'MediaPlayPause' && e.key === 'MediaPlayPause';
      if (!isPureF9 && !isMediaPlayPause) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      controllerRef.current?.triggerHardwareTurnToggle('TAURI_SHORTCUT', hwShortcutKey);
    };

    window.addEventListener('keydown', onLocalHwKey, true);
    return () => {
      window.removeEventListener('keydown', onLocalHwKey, true);
    };
  }, [hwNativeRegistered, hwShortcutEnabled, hwShortcutKey]);

  useEffect(() => {
    return () => {
      void configureDesktopCosteoShortcut({ enabled: false, shortcut: 'F9' });
    };
  }, []);

  // Transiciones al cambiar el modo de voz
  const handleSelectMode = useCallback(
    (nextMode: CosteoVoiceMode) => {
      const ctrl = controllerRef.current;
      setVoiceMode(nextMode);
      onVoiceModeChange?.(nextMode);
      setErrorBanner(null);
      setInterimText('');
      spaceHoldActiveRef.current = false;

      if (!ctrl) return;
      ctrl.stopAll();
      handsFreeSessionRef.current = false;

      if (nextMode === 'HANDS_FREE') {
        ctrl.startWakeWordStandby();
      }
    },
    [onVoiceModeChange]
  );

  // Arbitraje de Barra Espaciadora en fase de captura (solo en PTT_HOLD / PTT_TAP)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const props = latestPropsRef.current;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (
        !shouldInterceptSpaceForVoice({
          voiceMode: props.voiceMode,
          isInputFocused: isEditable,
          hasBlockingModal: props.hasBlockingModal,
        })
      ) {
        return;
      }

      if (e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }

      e.preventDefault();
      e.stopImmediatePropagation();

      const ctrl = controllerRef.current;
      if (!ctrl) return;

      if (props.voiceMode === 'PTT_HOLD') {
        spaceHoldActiveRef.current = true;
        setErrorBanner(null);
        void ctrl.startListening({ useVadSilence: false, handsFreeTurn: false, playBeep: true });
      } else if (props.voiceMode === 'PTT_TAP') {
        if (ctrl.getState() === 'LISTENING') {
          ctrl.commitAndStopTurn(true);
        } else {
          setErrorBanner(null);
          void ctrl.startListening({ useVadSilence: true, handsFreeTurn: false, playBeep: true });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (latestPropsRef.current.voiceMode !== 'PTT_HOLD') return;
      if (!spaceHoldActiveRef.current) return;
      spaceHoldActiveRef.current = false;
      e.preventDefault();
      e.stopImmediatePropagation();
      controllerRef.current?.commitAndStopTurn(true);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);

  const handleTouchMicClick = () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setErrorBanner(null);

    if (voiceMode === 'OFF') {
      handleSelectMode('PTT_TAP');
      void ctrl.startListening({ useVadSilence: true, handsFreeTurn: false, playBeep: true });
      return;
    }

    if (ctrl.getState() === 'LISTENING') {
      ctrl.commitAndStopTurn(true);
      return;
    }

    if (voiceMode === 'HANDS_FREE') {
      handsFreeSessionRef.current = true;
      void ctrl.startListening({ useVadSilence: true, handsFreeTurn: true, playBeep: true });
      return;
    }

    void ctrl.startListening({ useVadSilence: true, handsFreeTurn: false, playBeep: true });
  };

  const handleUndoFeed = async () => {
    if (!lastFeed || lastFeed.registroIds.length === 0) return;
    const localOfflineIds = lastFeed.registroIds.filter((id) => id.startsWith('voz-off-'));
    const remoteIds = lastFeed.registroIds.filter((id) => !id.startsWith('voz-off-'));

    if (localOfflineIds.length > 0) {
      await undoOfflineVoiceRegistros({
        registroIds: localOfflineIds,
        fecha,
        activeTab,
      });
      const cnt = await getVoiceOutboxPendingCount();
      setOfflineQueueCount(cnt);
    }
    if (remoteIds.length > 0) {
      await onVoiceUndo(remoteIds);
    }
    setLastFeed(null);
    controllerRef.current?.beepSuccess();
  };

  const isDark = theme === 'DARK';
  const borderCol = isDark ? 'border-[#242429]' : 'border-[#E4E4E7]';
  const bgCol = isDark ? 'bg-[#121216] text-[#F4F4F6]' : 'bg-[#FAFAFA] text-[#111111]';
  const mutedTxt = isDark ? 'text-[#9E9EA8]' : 'text-[#52525B]';

  const statusLabel =
    controllerState === 'LISTENING'
      ? 'Escuchando…'
      : controllerState === 'PROCESSING'
        ? 'Procesando…'
        : controllerState === 'SPEAKING'
          ? 'Hablando…'
          : controllerState === 'STANDBY_WAKE_WORD'
            ? 'Esperando "Oye Eliana"'
            : controllerState === 'ERROR'
              ? 'Error voz'
              : 'Voz inactiva';

  return (
    <div
      data-testid="costeo-voice-bar"
      className={`shrink-0 border-b px-2.5 lg:px-3 py-1 flex flex-wrap items-center justify-between gap-2 relative z-30 ${borderCol} ${bgCol}`}
    >
      {/* Selector de modo + Botón táctil micrófono */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          data-testid="costeo-voice-mic-btn"
          onClick={handleTouchMicClick}
          title="Hablar comando de costeo"
          className={`h-7 px-2 border font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer transition-colors ${borderCol} ${
            controllerState === 'LISTENING'
              ? 'bg-emerald-600 border-emerald-500 text-white'
              : controllerState === 'SPEAKING'
                ? 'bg-blue-600 border-blue-500 text-white'
                : controllerState === 'STANDBY_WAKE_WORD'
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                  : isDark
                    ? 'bg-[#18181D] text-zinc-200 hover:bg-[#222228]'
                    : 'bg-white text-[#111111] hover:bg-zinc-100'
          }`}
        >
          {controllerState === 'PROCESSING' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : controllerState === 'SPEAKING' ? (
            <Volume2 className="w-3 h-3" />
          ) : controllerState === 'STANDBY_WAKE_WORD' ? (
            <Radio className="w-3 h-3" />
          ) : voiceMode === 'OFF' ? (
            <MicOff className="w-3 h-3" />
          ) : (
            <Mic className="w-3 h-3" />
          )}
          <span className="hidden sm:inline">{statusLabel}</span>
        </button>

        <div className={`flex items-center border ${borderCol}`} role="group" aria-label="Modo de voz">
          {(['OFF', 'PTT_HOLD', 'PTT_TAP', 'HANDS_FREE'] as CosteoVoiceMode[]).map((m, idx) => {
            const disabled = m === 'HANDS_FREE' && !speechSupported;
            const active = voiceMode === m;
            return (
              <button
                key={m}
                type="button"
                data-testid={`costeo-voice-mode-${m}`}
                disabled={disabled}
                onClick={() => handleSelectMode(m)}
                title={
                  disabled
                    ? 'Tu navegador no soporta palabra gatillo local'
                    : MODE_LABELS[m]
                }
                className={`h-7 px-2 font-mono text-[9.5px] font-bold uppercase tracking-[0.06em] whitespace-nowrap transition-colors ${
                  idx > 0 ? `border-l ${borderCol}` : ''
                } ${
                  disabled
                    ? 'opacity-40 cursor-not-allowed'
                    : 'cursor-pointer'
                } ${
                  active
                    ? isDark
                      ? 'bg-[#F4F4F6] text-[#0D0D0F]'
                      : 'bg-[#111111] text-white'
                    : isDark
                      ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                      : 'bg-white text-[#52525B] hover:bg-zinc-100 hover:text-[#111111]'
                }`}
              >
                {m === 'OFF'
                  ? 'OFF'
                  : m === 'PTT_HOLD'
                    ? 'Sostenida'
                    : m === 'PTT_TAP'
                      ? 'Al toque'
                      : 'Oye Eliana'}
              </button>
            );
          })}
        </div>

        {/* Indicador compacto de ruta de audio / diadema */}
        <span
          data-testid="costeo-voice-audio-route"
          title={
            audioRoute === 'BLUETOOTH_SCO' || audioRoute === 'BLE_HEADSET'
              ? `Diadema Bluetooth activa (${headsetName || 'SCO CVC'})`
              : 'Micrófono local activo'
          }
          className={`h-7 px-2 border font-mono text-[9.5px] font-bold uppercase inline-flex items-center gap-1 ${borderCol} ${
            audioRoute === 'BLUETOOTH_SCO' || audioRoute === 'BLE_HEADSET'
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
              : mutedTxt
          }`}
        >
          <Headphones className="w-3 h-3 shrink-0" />
          <span className="hidden lg:inline truncate max-w-[110px]">
            {audioRoute === 'BLUETOOTH_SCO' || audioRoute === 'BLE_HEADSET'
              ? headsetName || 'BT SCO'
              : 'Mic local'}
          </span>
        </span>

        {/* Toggle opcional de disparador hardware F9 (pedal USB) / MediaPlayPause en Desktop */}
        {!isAndroidNative && (
          <div className={`hidden sm:inline-flex items-center border ${borderCol}`}>
            <button
              type="button"
              data-testid="costeo-voice-hw-shortcut-toggle"
              onClick={() => void handleToggleHardwareShortcut(!hwShortcutEnabled, hwShortcutKey)}
              title="Activar disparador físico opcional (Pedal USB F9 o botón Play/Pause de diadema)"
              className={`h-7 px-2 font-mono text-[9.5px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer transition-colors ${
                hwShortcutEnabled
                  ? 'bg-blue-600 text-white'
                  : isDark
                    ? 'bg-[#121216] text-[#9E9EA8] hover:text-white'
                    : 'bg-white text-[#52525B] hover:bg-zinc-100'
              }`}
            >
              <Keyboard className="w-3 h-3 shrink-0" />
              <span>{hwShortcutEnabled ? `${hwShortcutKey} ON` : 'Disparador'}</span>
            </button>
            {hwShortcutEnabled && (
              <select
                aria-label="Tecla de disparador hardware"
                data-testid="costeo-voice-hw-shortcut-select"
                value={hwShortcutKey}
                onChange={(e) =>
                  void handleToggleHardwareShortcut(
                    true,
                    e.target.value as DesktopCosteoShortcutKey
                  )
                }
                className={`h-7 px-1.5 border-l font-mono text-[9.5px] font-bold uppercase outline-none cursor-pointer ${borderCol} ${
                  isDark ? 'bg-[#18181D] text-zinc-100' : 'bg-white text-[#111111]'
                }`}
              >
                {ALLOWED_DESKTOP_VOICE_SHORTCUTS.map((k) => (
                  <option key={k} value={k}>
                    {k === 'F9' ? 'Pedal F9' : 'Play/Pause'}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Contador de cola offline IndexedDB con sincronización al reconectar */}
        {offlineQueueCount > 0 && (
          <button
            type="button"
            data-testid="costeo-voice-offline-queue-badge"
            onClick={() => void triggerOfflineOutboxDrain()}
            disabled={syncingOutbox}
            title="Registros guardados en cuarto frío pendientes de sincronizar"
            className="h-7 px-2 border border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono text-[9.5px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            {syncingOutbox ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <CloudOff className="w-3 h-3" />
            )}
            <span>Cola: {offlineQueueCount}</span>
          </button>
        )}
      </div>

      {/* Transcripción en vivo / error */}
      <div className="flex-1 min-w-[120px] flex items-center gap-2 overflow-hidden">
        {errorBanner ? (
          <span
            data-testid="costeo-voice-error"
            className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-rose-600 truncate"
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span className="truncate">{errorBanner}</span>
          </span>
        ) : interimText ? (
          <span
            data-testid="costeo-voice-transcript"
            className={`font-mono text-[10.5px] truncate ${mutedTxt}`}
          >
            “{interimText}”
          </span>
        ) : (
          <span className={`font-mono text-[10px] truncate hidden md:inline ${mutedTxt}`}>
            {voiceMode === 'OFF'
              ? 'Modo voz apagado (Espacio conserva acción clásica)'
              : voiceMode === 'PTT_HOLD'
                ? 'Mantén Espacio para dictar'
                : voiceMode === 'PTT_TAP'
                  ? 'Pulsa Espacio para iniciar / cortar'
                  : 'Di "Oye Eliana" para dictar manos libres'}
          </span>
        )}
      </div>

      {/* Feed compacto del último ingreso en vivo */}
      {lastFeed && (
        <div
          data-testid="costeo-voice-last-feed"
          className={`flex items-center gap-2 border px-2 py-0.5 font-mono text-[10px] shrink-0 ${borderCol} ${
            isDark ? 'bg-[#18181D] text-zinc-100' : 'bg-white text-[#111111]'
          }`}
        >
          <span className="font-bold truncate max-w-[130px]">{lastFeed.nombre}</span>
          <span className={mutedTxt}>{lastFeed.qtyLabel}</span>
          <span className="hidden xl:inline text-emerald-700 dark:text-emerald-400">
            ${lastFeed.unitPrice.toLocaleString('es-CO')}/{lastFeed.baseUnit}
          </span>
          <span className="font-black tabular-nums">
            ${lastFeed.total.toLocaleString('es-CO')}
          </span>
          <span className={`px-1 border ${borderCol} ${mutedTxt}`}>{lastFeed.tabLabel}</span>
          <span
            data-testid="costeo-voice-last-hora"
            className="font-bold tabular-nums text-blue-700 dark:text-blue-400"
          >
            {lastFeed.horaExacta}
          </span>
          {lastFeed.registroIds.length > 0 && (
            <button
              type="button"
              data-testid="costeo-voice-undo-btn"
              onClick={() => void handleUndoFeed()}
              title="Deshacer último ingreso por voz"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-rose-300 text-rose-700 hover:bg-rose-50 cursor-pointer font-bold"
            >
              <Undo2 className="w-3 h-3" />
              <span className="hidden sm:inline">Deshacer</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
