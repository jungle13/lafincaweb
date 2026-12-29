import type { PluginListenerHandle } from '@capacitor/core';
import type { TextToSpeechPlugin } from '@capacitor-community/text-to-speech';
import type { CosteoVoiceTabKey } from '@/lib/costeoVoiceEngine';

export type CosteoAudioRouteKind =
  | 'BLUETOOTH_SCO'
  | 'BLE_HEADSET'
  | 'WIRED_HEADSET'
  | 'DEVICE_SPEAKER'
  | 'WEB_DEFAULT';

export const NATIVE_SCO_ANTI_ECHO_MS = 120;
export const NATIVE_SPEAKER_ANTI_ECHO_MS = 260;
export const WEB_DEFAULT_ANTI_ECHO_MS = 220;

export const ALLOWED_DESKTOP_VOICE_SHORTCUTS = ['F9', 'MediaPlayPause'] as const;
export type DesktopCosteoShortcutKey = (typeof ALLOWED_DESKTOP_VOICE_SHORTCUTS)[number];

export const COSTEO_HARDWARE_TRIGGER_EVENT = 'eliana:costeo-hardware-trigger';

export interface CosteoAudioRouteState {
  audioRoute: CosteoAudioRouteKind;
  scoActive: boolean;
  headsetConnected: boolean;
  deviceName?: string;
  pocketSessionRunning?: boolean;
}

export interface CosteoPocketSessionState {
  running: boolean;
  pocketMode: boolean;
  activeTab: CosteoVoiceTabKey;
  audioRoute: CosteoAudioRouteKind;
  scoActive: boolean;
  deviceName?: string;
}

export interface VoiceTurnCapturedEvent {
  transcript: string;
  hadWakeWord?: boolean;
  source?: 'WAKE_WORD' | 'MEDIA_BUTTON' | 'MANUAL';
  activeTab?: string;
  capturedAtIso?: string;
}

export interface WakeWordTriggeredEvent {
  remainder?: string;
  phrase?: string;
}

export interface HeadsetConnectionEvent {
  deviceName?: string;
  audioRoute: CosteoAudioRouteKind;
  scoActive: boolean;
}

export interface MediaButtonPressedEvent {
  keyCode?: number;
  action?: 'TOGGLE_TURN' | 'COMMIT_TURN' | 'INTERRUPT_TTS';
  previousState?: string;
}

export interface ServiceStateChangedEvent {
  running: boolean;
  pocketMode: boolean;
  recognizerState?: 'IDLE' | 'STANDBY_WAKE_WORD' | 'LISTENING' | 'SPEAKING';
  audioRoute?: CosteoAudioRouteKind;
  scoActive?: boolean;
  error?: string;
}

export interface CosteoHandsFreePluginContract {
  startPocketSession(options: {
    activeTab: CosteoVoiceTabKey;
    activeTabLabel: string;
    preferBluetoothSco?: boolean;
  }): Promise<CosteoPocketSessionState>;
  stopPocketSession(): Promise<{ stopped: boolean }>;
  triggerManualTurn(options?: {
    activeTab?: CosteoVoiceTabKey;
    activeTabLabel?: string;
  }): Promise<{ started: boolean; state?: string }>;
  speakScoSafe(options: {
    text: string;
    lang?: string;
    rate?: number;
    pitch?: number;
    resumeAfter?: 'NONE' | 'STANDBY' | 'ACTIVE_TURN';
  }): Promise<{ spoken: boolean; audioRoute?: CosteoAudioRouteKind }>;
  getAudioRouteState(): Promise<CosteoAudioRouteState>;
  setActiveCosteoTab(options: {
    activeTab: CosteoVoiceTabKey;
    activeTabLabel: string;
  }): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'voiceTurnCaptured',
    listenerFunc: (event: VoiceTurnCapturedEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wakeWordTriggered',
    listenerFunc: (event: WakeWordTriggeredEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'headsetConnected',
    listenerFunc: (event: HeadsetConnectionEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'headsetDisconnected',
    listenerFunc: (event: HeadsetConnectionEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'mediaButtonPressed',
    listenerFunc: (event: MediaButtonPressedEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'serviceStateChanged',
    listenerFunc: (event: ServiceStateChangedEvent) => void
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

let cachedHandsFreePlugin: CosteoHandsFreePluginContract | null = null;
let cachedTextToSpeech: TextToSpeechPlugin | null = null;

async function getCosteoHandsFreePlugin(): Promise<CosteoHandsFreePluginContract | null> {
  if (typeof window === 'undefined') return null;
  if (!cachedHandsFreePlugin) {
    const { registerPlugin } = await import('@capacitor/core');
    cachedHandsFreePlugin = registerPlugin<CosteoHandsFreePluginContract>('CosteoHandsFree');
  }
  return cachedHandsFreePlugin;
}

async function getCapacitorTextToSpeech(): Promise<TextToSpeechPlugin | null> {
  if (typeof window === 'undefined') return null;
  if (!cachedTextToSpeech) {
    const mod = await import('@capacitor-community/text-to-speech');
    cachedTextToSpeech = mod.TextToSpeech;
  }
  return cachedTextToSpeech;
}

interface WindowWithCapacitorBridge {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
}

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as WindowWithCapacitorBridge).Capacitor;
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform() === true;
  } catch {
    return false;
  }
}

export function isNativeAndroidHandsFreeRuntime(): boolean {
  if (!isNativeCapacitorRuntime() || typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as WindowWithCapacitorBridge).Capacitor;
    return typeof cap?.getPlatform === 'function' && cap.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isTauriDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

export function getAntiEchoTailMsForRoute(route?: CosteoAudioRouteKind): number {
  if (route === 'BLUETOOTH_SCO' || route === 'BLE_HEADSET') {
    return NATIVE_SCO_ANTI_ECHO_MS;
  }
  if (
    route === 'DEVICE_SPEAKER' ||
    route === 'WIRED_HEADSET' ||
    isNativeCapacitorRuntime()
  ) {
    return NATIVE_SPEAKER_ANTI_ECHO_MS;
  }
  return WEB_DEFAULT_ANTI_ECHO_MS;
}

export async function getNativeAudioRouteState(): Promise<CosteoAudioRouteState> {
  if (!isNativeAndroidHandsFreeRuntime()) {
    return {
      audioRoute: 'WEB_DEFAULT',
      scoActive: false,
      headsetConnected: false,
      pocketSessionRunning: false,
    };
  }
  try {
    const plugin = await getCosteoHandsFreePlugin();
    if (!plugin) throw new Error('PLUGIN_UNAVAILABLE');
    return await plugin.getAudioRouteState();
  } catch {
    return {
      audioRoute: 'DEVICE_SPEAKER',
      scoActive: false,
      headsetConnected: false,
      pocketSessionRunning: false,
    };
  }
}

export async function startNativePocketSession(options: {
  activeTab: CosteoVoiceTabKey;
  activeTabLabel: string;
  preferBluetoothSco?: boolean;
}): Promise<CosteoPocketSessionState> {
  if (!isNativeAndroidHandsFreeRuntime()) {
    return {
      running: false,
      pocketMode: false,
      activeTab: options.activeTab,
      audioRoute: 'WEB_DEFAULT',
      scoActive: false,
    };
  }
  try {
    const plugin = await getCosteoHandsFreePlugin();
    if (!plugin) throw new Error('PLUGIN_UNAVAILABLE');
    return await plugin.startPocketSession({
      activeTab: options.activeTab,
      activeTabLabel: options.activeTabLabel,
      preferBluetoothSco: options.preferBluetoothSco !== false,
    });
  } catch {
    return {
      running: false,
      pocketMode: false,
      activeTab: options.activeTab,
      audioRoute: 'DEVICE_SPEAKER',
      scoActive: false,
    };
  }
}

export async function stopNativePocketSession(): Promise<boolean> {
  if (!isNativeAndroidHandsFreeRuntime()) return false;
  try {
    const plugin = await getCosteoHandsFreePlugin();
    if (!plugin) return false;
    const res = await plugin.stopPocketSession();
    return Boolean(res?.stopped);
  } catch {
    return false;
  }
}

export async function triggerNativeManualTurn(options?: {
  activeTab?: CosteoVoiceTabKey;
  activeTabLabel?: string;
}): Promise<boolean> {
  if (!isNativeAndroidHandsFreeRuntime()) return false;
  try {
    const plugin = await getCosteoHandsFreePlugin();
    if (!plugin) return false;
    const res = await plugin.triggerManualTurn(options);
    return Boolean(res?.started);
  } catch {
    return false;
  }
}

export async function syncNativeActiveCosteoTab(options: {
  activeTab: CosteoVoiceTabKey;
  activeTabLabel: string;
}): Promise<void> {
  if (!isNativeAndroidHandsFreeRuntime()) return;
  try {
    const plugin = await getCosteoHandsFreePlugin();
    await plugin?.setActiveCosteoTab(options);
  } catch {
    // Degradación limpia cuando el plugin nativo aún no está registrado
  }
}

export async function speakNativeCosteoTts(options: {
  text: string;
  lang?: string;
  rate?: number;
  pitch?: number;
  pocketServiceRunning?: boolean;
  audioRoute?: CosteoAudioRouteKind;
  resumeAfter?: 'NONE' | 'STANDBY' | 'ACTIVE_TURN';
}): Promise<{ handled: boolean; tailMs: number }> {
  const clean = String(options.text || '').trim();
  const defaultTail = getAntiEchoTailMsForRoute(options.audioRoute);
  if (!clean || !isNativeCapacitorRuntime()) {
    return { handled: false, tailMs: defaultTail };
  }

  const lang = options.lang || 'es-CO';
  const rate = options.rate ?? 1.08;
  const pitch = options.pitch ?? 1.0;
  const isHiddenOrPocket =
    Boolean(options.pocketServiceRunning) ||
    (typeof document !== 'undefined' && document.visibilityState === 'hidden');

  // En bolsillo / pantalla bloqueada o canal SCO activo: priorizar motor nativo USAGE_VOICE_COMMUNICATION
  if (
    isNativeAndroidHandsFreeRuntime() &&
    (isHiddenOrPocket || options.audioRoute === 'BLUETOOTH_SCO')
  ) {
    try {
      const plugin = await getCosteoHandsFreePlugin();
      const scoRes = await plugin?.speakScoSafe({
        text: clean,
        lang,
        rate,
        pitch,
        resumeAfter: options.resumeAfter || 'NONE',
      });
      if (scoRes?.spoken) {
        return {
          handled: true,
          tailMs: getAntiEchoTailMsForRoute(scoRes.audioRoute || options.audioRoute),
        };
      }
    } catch {
      // Fallback inmediato a @capacitor-community/text-to-speech
    }
  }

  try {
    const tts = await getCapacitorTextToSpeech();
    if (!tts) throw new Error('TTS_UNAVAILABLE');
    await tts.speak({
      text: clean,
      lang,
      rate,
      pitch,
      volume: 1.0,
      category: 'ambient',
    });
    return { handled: true, tailMs: defaultTail };
  } catch {
    if (isNativeAndroidHandsFreeRuntime()) {
      try {
        const plugin = await getCosteoHandsFreePlugin();
        const fallbackSco = await plugin?.speakScoSafe({
          text: clean,
          lang,
          rate,
          pitch,
          resumeAfter: options.resumeAfter || 'NONE',
        });
        if (fallbackSco?.spoken) {
          return {
            handled: true,
            tailMs: getAntiEchoTailMsForRoute(fallbackSco.audioRoute || options.audioRoute),
          };
        }
      } catch {
        // Degradar a Web speechSynthesis
      }
    }
    return { handled: false, tailMs: defaultTail };
  }
}

export async function stopNativeCosteoTts(): Promise<void> {
  if (!isNativeCapacitorRuntime()) return;
  try {
    const tts = await getCapacitorTextToSpeech();
    await tts?.stop();
  } catch {
    // Ignorar si no estaba hablando
  }
}

export interface CosteoHandsFreeEventHandlers {
  onVoiceTurnCaptured?: (ev: VoiceTurnCapturedEvent) => void;
  onWakeWordTriggered?: (ev: WakeWordTriggeredEvent) => void;
  onHeadsetConnected?: (ev: HeadsetConnectionEvent) => void;
  onHeadsetDisconnected?: (ev: HeadsetConnectionEvent) => void;
  onMediaButtonPressed?: (ev: MediaButtonPressedEvent) => void;
  onServiceStateChanged?: (ev: ServiceStateChangedEvent) => void;
}

export async function subscribeCosteoHandsFreeEvents(
  handlers: CosteoHandsFreeEventHandlers
): Promise<() => void> {
  if (!isNativeAndroidHandsFreeRuntime()) {
    return () => undefined;
  }

  const plugin = await getCosteoHandsFreePlugin();
  if (!plugin) {
    return () => undefined;
  }

  const handles: PluginListenerHandle[] = [];
  const tryListen = async <T>(
    name:
      | 'voiceTurnCaptured'
      | 'wakeWordTriggered'
      | 'headsetConnected'
      | 'headsetDisconnected'
      | 'mediaButtonPressed'
      | 'serviceStateChanged',
    cb?: (ev: T) => void
  ) => {
    if (!cb) return;
    try {
      const h = await (
        plugin.addListener as unknown as (
          eventName: string,
          listenerFunc: (event: T) => void
        ) => Promise<PluginListenerHandle>
      )(name, cb);
      handles.push(h);
    } catch {
      // Plugin nativo aún no disponible en este build
    }
  };

  await Promise.all([
    tryListen('voiceTurnCaptured', handlers.onVoiceTurnCaptured),
    tryListen('wakeWordTriggered', handlers.onWakeWordTriggered),
    tryListen('headsetConnected', handlers.onHeadsetConnected),
    tryListen('headsetDisconnected', handlers.onHeadsetDisconnected),
    tryListen('mediaButtonPressed', handlers.onMediaButtonPressed),
    tryListen('serviceStateChanged', handlers.onServiceStateChanged),
  ]);

  return () => {
    for (const h of handles) {
      void Promise.resolve(h.remove()).catch(() => undefined);
    }
  };
}

async function invokeTauriCommandSafe<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T | null> {
  if (!isTauriDesktopRuntime() || typeof window === 'undefined') return null;
  const w = window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke?: (command: string, payload?: Record<string, unknown>) => Promise<T>;
    };
    __TAURI__?: {
      core?: {
        invoke?: (command: string, payload?: Record<string, unknown>) => Promise<T>;
      };
    };
  };
  const fn = w.__TAURI_INTERNALS__?.invoke || w.__TAURI__?.core?.invoke;
  if (typeof fn !== 'function') return null;
  return fn(cmd, args);
}

export function isAllowedDesktopVoiceShortcut(
  key: string
): key is DesktopCosteoShortcutKey {
  return (ALLOWED_DESKTOP_VOICE_SHORTCUTS as readonly string[]).includes(key);
}

export async function configureDesktopCosteoShortcut(options: {
  enabled: boolean;
  shortcut: DesktopCosteoShortcutKey;
}): Promise<{
  enabled: boolean;
  shortcut: DesktopCosteoShortcutKey;
  nativeRegistered: boolean;
  error?: string;
}> {
  if (!isAllowedDesktopVoiceShortcut(options.shortcut)) {
    return {
      enabled: false,
      shortcut: 'F9',
      nativeRegistered: false,
      error: 'Atajo reservado por POS.',
    };
  }

  if (!isTauriDesktopRuntime()) {
    return {
      enabled: options.enabled,
      shortcut: options.shortcut,
      nativeRegistered: false,
    };
  }

  try {
    const res = await invokeTauriCommandSafe<{
      enabled?: boolean;
      shortcut?: DesktopCosteoShortcutKey;
    }>('configure_costeo_voice_shortcut', {
      enabled: options.enabled,
      shortcut: options.shortcut,
    });
    if (res) {
      return {
        enabled: Boolean(res.enabled ?? options.enabled),
        shortcut: isAllowedDesktopVoiceShortcut(String(res.shortcut || ''))
          ? (res.shortcut as DesktopCosteoShortcutKey)
          : options.shortcut,
        nativeRegistered: true,
      };
    }
  } catch (err) {
    return {
      enabled: options.enabled,
      shortcut: options.shortcut,
      nativeRegistered: false,
      error: err instanceof Error ? err.message : undefined,
    };
  }

  return {
    enabled: options.enabled,
    shortcut: options.shortcut,
    nativeRegistered: false,
  };
}

export async function getDesktopCosteoShortcutState(): Promise<{
  enabled: boolean;
  shortcut: DesktopCosteoShortcutKey;
  nativeRegistered: boolean;
}> {
  if (!isTauriDesktopRuntime()) {
    return { enabled: false, shortcut: 'F9', nativeRegistered: false };
  }
  try {
    const res = await invokeTauriCommandSafe<{
      enabled?: boolean;
      shortcut?: string;
    }>('get_costeo_voice_shortcut_state');
    if (res) {
      return {
        enabled: Boolean(res.enabled),
        shortcut: isAllowedDesktopVoiceShortcut(String(res.shortcut || ''))
          ? (res.shortcut as DesktopCosteoShortcutKey)
          : 'F9',
        nativeRegistered: true,
      };
    }
  } catch {
    // Comando nativo opcional aún no compilado en Rust
  }
  return { enabled: false, shortcut: 'F9', nativeRegistered: false };
}
