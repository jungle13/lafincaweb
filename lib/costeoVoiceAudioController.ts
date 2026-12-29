import { normalizeVoiceText } from '@/lib/costeoVoiceEngine';
import {
  COSTEO_HARDWARE_TRIGGER_EVENT,
  NATIVE_SCO_ANTI_ECHO_MS,
  NATIVE_SPEAKER_ANTI_ECHO_MS,
  getAntiEchoTailMsForRoute,
  isNativeCapacitorRuntime,
  speakNativeCosteoTts,
  stopNativeCosteoTts,
  type CosteoAudioRouteKind,
} from '@/lib/costeoHandsFreeNativeBridge';

export type VoiceControllerState =
  | 'IDLE'
  | 'STANDBY_WAKE_WORD'
  | 'LISTENING'
  | 'PROCESSING'
  | 'SPEAKING'
  | 'ERROR';

export interface VoiceAudioCapturePayload {
  transcript?: string;
  audioBase64?: string;
  mimeType?: string;
  hadWakeWord?: boolean;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string; confidence?: number };
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface HardwareTriggerNotice {
  source: 'TAURI_SHORTCUT' | 'MEDIA_SESSION' | 'NATIVE_MEDIA_BUTTON';
  shortcut?: string;
  action: 'OPEN_TURN' | 'COMMIT_TURN' | 'INTERRUPT_TTS';
}

export interface VoiceControllerCallbacks {
  onStateChange?: (state: VoiceControllerState) => void;
  onInterimTranscript?: (text: string) => void;
  onCaptureComplete?: (payload: VoiceAudioCapturePayload) => void;
  onWakeWordDetected?: (remainder: string) => void;
  onInactivityTimeout?: () => void;
  onHardwareTrigger?: (notice: HardwareTriggerNotice) => void;
  onError?: (message: string) => void;
}

export const VOICE_VAD_SILENCE_MS = 2250;
export const VOICE_HANDS_FREE_WATCHDOG_MS = 45_000;
export const VOICE_ANTI_ECHO_TAIL_MS = 220;
export const VOICE_ANTI_ECHO_SCO_MS = NATIVE_SCO_ANTI_ECHO_MS;
export const VOICE_ANTI_ECHO_SPEAKER_MS = NATIVE_SPEAKER_ANTI_ECHO_MS;

const WAKE_WORD_REGEX = /\b(?:oye|hola|hey|ei)\s+eliana\b[\s,.:;-]*/i;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function detectWakeWordInText(text: string): { detected: boolean; remainder: string } {
  const raw = String(text || '').trim();
  const norm = normalizeVoiceText(raw);
  const normMatch = norm.match(/\b(?:oye|hola|hey|ei)\s+eliana\b/);
  if (!normMatch) return { detected: false, remainder: '' };

  const directMatch = raw.match(WAKE_WORD_REGEX);
  if (directMatch && directMatch.index !== undefined) {
    const after = raw.slice(directMatch.index + directMatch[0].length).trim();
    return { detected: true, remainder: after };
  }
  const idx = (normMatch.index || 0) + normMatch[0].length;
  return { detected: true, remainder: norm.slice(idx).trim() };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class CosteoVoiceAudioController {
  private callbacks: VoiceControllerCallbacks;
  private audioCtx: AudioContext | null = null;
  private recognition: SpeechRecognitionLike | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioChunks: BlobPart[] = [];
  private activeMimeType = 'audio/webm';

  private state: VoiceControllerState = 'IDLE';
  private engine: 'SPEECH' | 'MEDIA_RECORDER' | 'NONE' = 'NONE';
  private isSpeakingMutex = false;
  private pendingResumeMode: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' = 'NONE';
  private useVadSilence = false;
  private handsFreeActive = false;

  private finalTranscriptBuffer = '';
  private interimTranscriptBuffer = '';
  private vadTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private antiEchoTimer: ReturnType<typeof setTimeout> | null = null;
  private ttsSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private audioRoute: CosteoAudioRouteKind = 'WEB_DEFAULT';
  private pocketServiceRunning = false;
  private hardwareTriggerEnabled = false;
  private mediaSessionBound = false;
  private domHardwareListener: ((ev: Event) => void) | null = null;
  private disposed = false;

  constructor(callbacks: VoiceControllerCallbacks = {}) {
    this.callbacks = callbacks;
    this.engine = isSpeechRecognitionSupported()
      ? 'SPEECH'
      : isMediaRecorderSupported()
        ? 'MEDIA_RECORDER'
        : 'NONE';
    this.attachDomHardwareListener();
  }

  public setAudioRoute(route: CosteoAudioRouteKind): void {
    this.audioRoute = route;
  }

  public getAudioRoute(): CosteoAudioRouteKind {
    return this.audioRoute;
  }

  public setPocketServiceRunning(running: boolean): void {
    this.pocketServiceRunning = running;
  }

  public getEffectiveAntiEchoTailMs(): number {
    if (this.audioRoute === 'BLUETOOTH_SCO' || this.audioRoute === 'BLE_HEADSET') {
      return VOICE_ANTI_ECHO_SCO_MS;
    }
    if (
      this.audioRoute === 'DEVICE_SPEAKER' ||
      this.audioRoute === 'WIRED_HEADSET' ||
      isNativeCapacitorRuntime()
    ) {
      return VOICE_ANTI_ECHO_SPEAKER_MS;
    }
    return getAntiEchoTailMsForRoute(this.audioRoute);
  }

  public setHardwareTriggerEnabled(enabled: boolean): void {
    this.hardwareTriggerEnabled = enabled;
    this.syncNavigatorMediaSession(enabled);
  }

  public isHardwareTriggerEnabled(): boolean {
    return this.hardwareTriggerEnabled;
  }

  private attachDomHardwareListener(): void {
    if (typeof window === 'undefined' || this.domHardwareListener) return;
    this.domHardwareListener = (ev: Event) => {
      if (this.disposed || !this.hardwareTriggerEnabled) return;
      const custom = ev as CustomEvent<{ shortcut?: string; state?: string }>;
      const pressState = String(custom.detail?.state || 'Pressed');
      if (pressState.toLowerCase() === 'released') return;
      this.triggerHardwareTurnToggle('TAURI_SHORTCUT', custom.detail?.shortcut);
    };
    window.addEventListener(COSTEO_HARDWARE_TRIGGER_EVENT, this.domHardwareListener);
  }

  private detachDomHardwareListener(): void {
    if (typeof window !== 'undefined' && this.domHardwareListener) {
      window.removeEventListener(COSTEO_HARDWARE_TRIGGER_EVENT, this.domHardwareListener);
    }
    this.domHardwareListener = null;
  }

  public syncNavigatorMediaSession(active: boolean): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!ms || typeof ms.setActionHandler !== 'function') return;

    const actions: MediaSessionAction[] = ['play', 'pause'];
    if (active && !this.disposed) {
      for (const act of actions) {
        try {
          ms.setActionHandler(act, () => {
            if (!this.disposed) {
              this.triggerHardwareTurnToggle('MEDIA_SESSION', act);
            }
          });
        } catch {
          // Acción no soportada por este navegador
        }
      }
      this.mediaSessionBound = true;
    } else if (this.mediaSessionBound) {
      for (const act of actions) {
        try {
          ms.setActionHandler(act, null);
        } catch {
          // Ignorar
        }
      }
      this.mediaSessionBound = false;
    }
  }

  public triggerHardwareTurnToggle(
    source: 'TAURI_SHORTCUT' | 'MEDIA_SESSION' | 'NATIVE_MEDIA_BUTTON' = 'TAURI_SHORTCUT',
    shortcut?: string
  ): void {
    if (this.disposed) return;

    // 1 toque en SPEAKING -> corta TTS y abre escucha inmediata
    if (this.state === 'SPEAKING' || this.isSpeakingMutex) {
      this.clearAntiEchoTimer();
      this.clearTtsSafetyTimer();
      void stopNativeCosteoTts();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignorar
        }
      }
      this.isSpeakingMutex = false;
      this.pendingResumeMode = 'NONE';
      this.callbacks.onHardwareTrigger?.({
        source,
        shortcut,
        action: 'INTERRUPT_TTS',
      });
      void this.startListening({
        useVadSilence: true,
        handsFreeTurn: true,
        playBeep: true,
      });
      return;
    }

    // 1 toque en LISTENING -> cierra y procesa el turno de inmediato
    if (this.state === 'LISTENING') {
      this.callbacks.onHardwareTrigger?.({
        source,
        shortcut,
        action: 'COMMIT_TURN',
      });
      this.commitAndStopTurn(true);
      return;
    }

    // 1 toque en STANDBY / IDLE / ERROR -> abre turno inmediato con beep
    this.callbacks.onHardwareTrigger?.({
      source,
      shortcut,
      action: 'OPEN_TURN',
    });
    void this.startListening({
      useVadSilence: true,
      handsFreeTurn: true,
      playBeep: true,
    });
  }

  public getEngineKind(): 'SPEECH' | 'MEDIA_RECORDER' | 'NONE' {
    return this.engine;
  }

  public getState(): VoiceControllerState {
    return this.state;
  }

  public isEchoMutexLocked(): boolean {
    return this.isSpeakingMutex;
  }

  public updateCallbacks(callbacks: VoiceControllerCallbacks): void {
    this.callbacks = callbacks;
  }

  private setState(next: VoiceControllerState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    return this.audioCtx;
  }

  private playTonePair(
    freqA: number,
    freqB: number,
    durationMs: number,
    gainLevel = 0.08
  ): void {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const seg = Math.max(0.03, durationMs / 1000 / 2);

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqA, now);
      osc.frequency.setValueAtTime(freqB, now + seg);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainLevel, now + 0.012);
      gain.gain.setValueAtTime(gainLevel, now + seg * 2 - 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + seg * 2);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + seg * 2 + 0.01);
    } catch {
      // Silencio seguro si el navegador bloquea AudioContext antes de gesto
    }
  }

  public beepListenStart(): void {
    this.playTonePair(520, 780, 90, 0.08);
  }

  public beepSuccess(): void {
    this.playTonePair(660, 990, 110, 0.08);
  }

  public beepError(): void {
    this.playTonePair(280, 210, 160, 0.09);
  }

  public beepPause(): void {
    this.playTonePair(540, 390, 120, 0.06);
  }

  private clearVadTimer(): void {
    if (this.vadTimer) {
      clearTimeout(this.vadTimer);
      this.vadTimer = null;
    }
  }

  private clearWatchdogTimer(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private clearAntiEchoTimer(): void {
    if (this.antiEchoTimer) {
      clearTimeout(this.antiEchoTimer);
      this.antiEchoTimer = null;
    }
  }

  private clearTtsSafetyTimer(): void {
    if (this.ttsSafetyTimer) {
      clearTimeout(this.ttsSafetyTimer);
      this.ttsSafetyTimer = null;
    }
  }

  public resetHandsFreeWatchdog(): void {
    this.clearWatchdogTimer();
    if (!this.handsFreeActive || this.disposed) return;
    this.watchdogTimer = setTimeout(() => {
      if (!this.handsFreeActive || this.disposed) return;
      this.callbacks.onInactivityTimeout?.();
    }, VOICE_HANDS_FREE_WATCHDOG_MS);
  }

  private scheduleVadCommit(): void {
    this.clearVadTimer();
    if (!this.useVadSilence) return;
    this.vadTimer = setTimeout(() => {
      if (this.disposed) return;
      const combined = `${this.finalTranscriptBuffer} ${this.interimTranscriptBuffer}`.trim();
      if (combined) {
        this.commitAndStopTurn(true);
      }
    }, VOICE_VAD_SILENCE_MS);
  }

  private teardownRecognition(): void {
    if (!this.recognition) return;
    const rec = this.recognition;
    this.recognition = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    rec.onstart = null;
    try {
      rec.abort();
    } catch {
      // Ignorar si ya estaba detenido
    }
  }

  private teardownMediaRecorder(): void {
    if (this.mediaRecorder) {
      const mr = this.mediaRecorder;
      this.mediaRecorder = null;
      mr.ondataavailable = null;
      mr.onstop = null;
      mr.onerror = null;
      if (mr.state !== 'inactive') {
        try {
          mr.stop();
        } catch {
          // Ignorar
        }
      }
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignorar
        }
      }
      this.mediaStream = null;
    }
    this.audioChunks = [];
  }

  public async startListening(options?: {
    useVadSilence?: boolean;
    handsFreeTurn?: boolean;
    playBeep?: boolean;
  }): Promise<boolean> {
    if (this.disposed) return false;
    if (this.isSpeakingMutex) {
      this.pendingResumeMode = options?.handsFreeTurn ? 'ACTIVE_TURN' : 'NONE';
      return false;
    }

    this.clearVadTimer();
    this.finalTranscriptBuffer = '';
    this.interimTranscriptBuffer = '';
    this.useVadSilence = Boolean(options?.useVadSilence);
    this.handsFreeActive = Boolean(options?.handsFreeTurn);

    if (options?.playBeep !== false) {
      this.beepListenStart();
    }

    if (this.handsFreeActive) {
      this.resetHandsFreeWatchdog();
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      this.engine = 'SPEECH';
      this.teardownMediaRecorder();
      this.teardownRecognition();
      try {
        const rec = new SpeechCtor();
        rec.lang = 'es-CO';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onstart = () => {
          if (!this.disposed && !this.isSpeakingMutex) {
            this.setState('LISTENING');
          }
        };
        rec.onresult = (ev) => {
          if (this.disposed || this.isSpeakingMutex) return;
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i];
            const piece = String(res?.[0]?.transcript || '').trim();
            if (!piece) continue;
            if (res.isFinal) {
              this.finalTranscriptBuffer = `${this.finalTranscriptBuffer} ${piece}`.trim();
            } else {
              interim = `${interim} ${piece}`.trim();
            }
          }
          this.interimTranscriptBuffer = interim;
          const display = `${this.finalTranscriptBuffer} ${this.interimTranscriptBuffer}`.trim();
          this.callbacks.onInterimTranscript?.(display);
          if (display && this.useVadSilence) {
            this.scheduleVadCommit();
          }
        };
        rec.onerror = (ev) => {
          if (this.disposed || this.isSpeakingMutex) return;
          if (ev.error === 'aborted' || ev.error === 'no-speech') return;
          this.callbacks.onError?.(ev.message || `Error de micrófono (${ev.error})`);
          this.setState('ERROR');
        };
        rec.onend = () => {
          if (this.disposed || this.isSpeakingMutex) return;
          if (this.state === 'LISTENING') {
            const combined = `${this.finalTranscriptBuffer} ${this.interimTranscriptBuffer}`.trim();
            if (combined) {
              this.commitAndStopTurn(true);
            } else if (this.handsFreeActive) {
              this.pendingResumeMode = 'ACTIVE_TURN';
              void this.startListening({
                useVadSilence: true,
                handsFreeTurn: true,
                playBeep: false,
              });
            } else {
              this.setState('IDLE');
            }
          }
        };
        this.recognition = rec;
        this.setState('LISTENING');
        rec.start();
        return true;
      } catch (err) {
        this.callbacks.onError?.(
          err instanceof Error ? err.message : 'No se pudo iniciar SpeechRecognition.'
        );
        this.setState('ERROR');
        return false;
      }
    }

    // Fallback automático a MediaRecorder -> audioBase64 hacia /api/costeo-diario/voz
    if (!isMediaRecorderSupported()) {
      this.engine = 'NONE';
      this.callbacks.onError?.('Tu navegador no soporta micrófono ni reconocimiento de voz.');
      this.setState('ERROR');
      return false;
    }

    this.engine = 'MEDIA_RECORDER';
    this.teardownRecognition();
    this.teardownMediaRecorder();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.mediaStream = stream;
      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      this.activeMimeType = recorder.mimeType || chosenMime || 'audio/webm';
      this.audioChunks = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.audioChunks.push(ev.data);
        }
      };
      recorder.onerror = () => {
        if (this.disposed) return;
        this.callbacks.onError?.('Error grabando audio.');
        this.setState('ERROR');
      };
      this.mediaRecorder = recorder;
      recorder.start();
      this.setState('LISTENING');
      if (this.useVadSilence) {
        this.clearVadTimer();
        this.vadTimer = setTimeout(() => {
          if (!this.disposed && this.state === 'LISTENING') {
            this.commitAndStopTurn(true);
          }
        }, 6500);
      }
      return true;
    } catch (err) {
      this.callbacks.onError?.(
        err instanceof Error ? err.message : 'Permiso de micrófono denegado.'
      );
      this.setState('ERROR');
      return false;
    }
  }

  public startWakeWordStandby(): boolean {
    if (this.disposed) return false;
    this.handsFreeActive = false;
    this.useVadSilence = false;
    this.clearVadTimer();
    this.clearWatchdogTimer();

    if (this.isSpeakingMutex) {
      this.pendingResumeMode = 'STANDBY';
      return false;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      this.engine = isMediaRecorderSupported() ? 'MEDIA_RECORDER' : 'NONE';
      this.callbacks.onError?.('Manos Libres requiere SpeechRecognition. Usa el botón de micrófono.');
      this.setState('IDLE');
      return false;
    }

    this.engine = 'SPEECH';
    this.teardownMediaRecorder();
    this.teardownRecognition();
    this.finalTranscriptBuffer = '';
    this.interimTranscriptBuffer = '';

    try {
      const rec = new SpeechCtor();
      rec.lang = 'es-CO';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        if (this.disposed || this.isSpeakingMutex) return;
        let text = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          text += ` ${String(ev.results[i]?.[0]?.transcript || '')}`;
        }
        const cleaned = text.trim();
        if (!cleaned) return;
        const wake = detectWakeWordInText(cleaned);
        if (wake.detected) {
          this.beepListenStart();
          this.teardownRecognition();
          this.callbacks.onWakeWordDetected?.(wake.remainder);
        }
      };
      rec.onerror = (ev) => {
        if (this.disposed || this.isSpeakingMutex) return;
        if (ev.error === 'aborted' || ev.error === 'no-speech') return;
        this.callbacks.onError?.(ev.message || `Error en escucha pasiva (${ev.error})`);
      };
      rec.onend = () => {
        if (this.disposed || this.isSpeakingMutex) return;
        if (this.state === 'STANDBY_WAKE_WORD') {
          try {
            rec.start();
          } catch {
            // Reintento limpio en siguiente ciclo
            setTimeout(() => {
              if (!this.disposed && !this.isSpeakingMutex && this.state === 'STANDBY_WAKE_WORD') {
                this.startWakeWordStandby();
              }
            }, 350);
          }
        }
      };
      this.recognition = rec;
      this.setState('STANDBY_WAKE_WORD');
      rec.start();
      return true;
    } catch {
      this.setState('IDLE');
      return false;
    }
  }

  public commitAndStopTurn(emitCapture = true): void {
    this.clearVadTimer();

    if (this.engine === 'SPEECH') {
      const combined = `${this.finalTranscriptBuffer} ${this.interimTranscriptBuffer}`.trim();
      this.finalTranscriptBuffer = '';
      this.interimTranscriptBuffer = '';
      this.teardownRecognition();
      if (emitCapture && combined) {
        this.setState('PROCESSING');
        this.callbacks.onCaptureComplete?.({ transcript: combined });
      } else if (!this.isSpeakingMutex) {
        this.setState(this.handsFreeActive ? 'STANDBY_WAKE_WORD' : 'IDLE');
      }
      return;
    }

    if (this.engine === 'MEDIA_RECORDER' && this.mediaRecorder) {
      const mr = this.mediaRecorder;
      const mimeType = this.activeMimeType;
      const stream = this.mediaStream;
      this.mediaRecorder = null;
      this.mediaStream = null;

      mr.onstop = async () => {
        const chunks = this.audioChunks;
        this.audioChunks = [];
        if (stream) {
          for (const track of stream.getTracks()) {
            try {
              track.stop();
            } catch {
              // Ignorar
            }
          }
        }
        if (!emitCapture || chunks.length === 0) {
          if (!this.disposed && !this.isSpeakingMutex) this.setState('IDLE');
          return;
        }
        try {
          const blob = new Blob(chunks, { type: mimeType });
          const buffer = await blob.arrayBuffer();
          const audioBase64 = arrayBufferToBase64(buffer);
          if (!this.disposed) {
            this.setState('PROCESSING');
            this.callbacks.onCaptureComplete?.({ audioBase64, mimeType });
          }
        } catch {
          if (!this.disposed) {
            this.callbacks.onError?.('No se pudo codificar el audio.');
            this.setState('ERROR');
          }
        }
      };

      if (mr.state !== 'inactive') {
        try {
          mr.stop();
        } catch {
          this.teardownMediaRecorder();
          this.setState('IDLE');
        }
      } else {
        this.teardownMediaRecorder();
        this.setState('IDLE');
      }
      return;
    }

    this.setState('IDLE');
  }

  public stopAll(): void {
    this.handsFreeActive = false;
    this.useVadSilence = false;
    this.pendingResumeMode = 'NONE';
    this.clearVadTimer();
    this.clearWatchdogTimer();
    this.clearAntiEchoTimer();
    this.clearTtsSafetyTimer();
    this.teardownRecognition();
    this.teardownMediaRecorder();
    void stopNativeCosteoTts();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignorar
      }
    }
    this.isSpeakingMutex = false;
    this.setState('IDLE');
  }

  private pickSpanishVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;
    return (
      voices.find((v) => v.lang.toLowerCase() === 'es-co') ||
      voices.find((v) => v.lang.toLowerCase() === 'es-mx') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('es-')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('es')) ||
      null
    );
  }

  public speak(
    text: string,
    resumeMode: 'NONE' | 'STANDBY' | 'ACTIVE_TURN' = 'NONE'
  ): Promise<void> {
    return new Promise((resolve) => {
      const clean = String(text || '').trim();
      if (!clean || this.disposed) {
        if (resumeMode === 'STANDBY') this.startWakeWordStandby();
        else if (resumeMode === 'ACTIVE_TURN') {
          void this.startListening({ useVadSilence: true, handsFreeTurn: true, playBeep: false });
        }
        resolve();
        return;
      }

      // Bloqueo anti-eco obligatorio: cerrar micrófono ANTES de emitir TTS
      this.isSpeakingMutex = true;
      this.pendingResumeMode = resumeMode;
      this.clearVadTimer();
      this.clearAntiEchoTimer();
      this.clearTtsSafetyTimer();
      this.teardownRecognition();
      this.teardownMediaRecorder();
      this.setState('SPEAKING');

      const releaseAfterTail = (customTailMs?: number) => {
        this.clearTtsSafetyTimer();
        this.clearAntiEchoTimer();
        const tailMs =
          typeof customTailMs === 'number' && customTailMs >= 0
            ? customTailMs
            : this.getEffectiveAntiEchoTailMs();
        this.antiEchoTimer = setTimeout(() => {
          this.isSpeakingMutex = false;
          const nextResume = this.pendingResumeMode;
          this.pendingResumeMode = 'NONE';
          if (this.disposed) {
            resolve();
            return;
          }
          if (nextResume === 'STANDBY') {
            this.startWakeWordStandby();
          } else if (nextResume === 'ACTIVE_TURN') {
            void this.startListening({
              useVadSilence: true,
              handsFreeTurn: true,
              playBeep: false,
            });
          } else {
            this.setState('IDLE');
          }
          resolve();
        }, tailMs);
      };

      const estMs = Math.max(2000, Math.min(12_000, clean.length * 85 + 1500));

      // Delegar a TTS nativo Android (@capacitor-community/text-to-speech o CosteoHandsFree.speakScoSafe)
      if (isNativeCapacitorRuntime()) {
        let nativeSettled = false;
        const finishNative = (tailOverride?: number) => {
          if (nativeSettled) return;
          nativeSettled = true;
          releaseAfterTail(tailOverride);
        };
        this.ttsSafetyTimer = setTimeout(() => finishNative(), estMs);

        void speakNativeCosteoTts({
          text: clean,
          lang: 'es-CO',
          rate: 1.08,
          pitch: 1.0,
          pocketServiceRunning: this.pocketServiceRunning,
          audioRoute: this.audioRoute,
          resumeAfter: resumeMode,
        })
          .then((res) => {
            if (res.handled) {
              finishNative(res.tailMs);
            } else {
              this.clearTtsSafetyTimer();
              if (!nativeSettled) {
                nativeSettled = true;
                this.speakWithBrowserSynthesis(clean, estMs, releaseAfterTail);
              }
            }
          })
          .catch(() => finishNative());
        return;
      }

      this.speakWithBrowserSynthesis(clean, estMs, releaseAfterTail);
    });
  }

  private speakWithBrowserSynthesis(
    clean: string,
    estMs: number,
    releaseAfterTail: (customTailMs?: number) => void
  ): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      releaseAfterTail();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      const voice = this.pickSpanishVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || 'es-CO';
      utterance.rate = 1.08;
      utterance.pitch = 1.0;

      let settled = false;
      const finishOnce = () => {
        if (settled) return;
        settled = true;
        releaseAfterTail();
      };

      utterance.onend = finishOnce;
      utterance.onerror = finishOnce;

      // Guardián de seguridad por si Safari / Android WebView omite onend
      this.ttsSafetyTimer = setTimeout(finishOnce, estMs);

      window.speechSynthesis.speak(utterance);
    } catch {
      releaseAfterTail();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.syncNavigatorMediaSession(false);
    this.detachDomHardwareListener();
    this.stopAll();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
  }
}
