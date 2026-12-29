package com.elianapos.comandero.voice;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Log;
import android.view.KeyEvent;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.media.session.MediaButtonReceiver;

import com.elianapos.comandero.MainActivity;

import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Foreground Service for hands-free Costeo por Voz in pocket / locked screen mode.
 * - foregroundServiceType: microphone|connectedDevice (API 34-36 compliant)
 * - PARTIAL_WAKE_LOCK bounded to 4 hours
 * - MediaSessionCompat + silent PCM track to receive headset Play/Pause / Hook with screen off
 * - Local SpeechRecognizer wake word ("Oye Eliana") on Main Looper
 * - Native android.speech.tts.TextToSpeech (es-CO, USAGE_VOICE_COMMUNICATION) with anti-eco mutex
 */
public class CosteoVoiceForegroundService extends Service implements BluetoothScoAudioRouter.RouteListener {
    private static final String TAG = "CosteoVoiceFGS";
    private static final String CHANNEL_ID = "costeo_voice_handsfree";
    private static final int NOTIFICATION_ID = 4092;

    public static final String ACTION_START = "com.elianapos.comandero.voice.ACTION_START";
    public static final String ACTION_STOP = "com.elianapos.comandero.voice.ACTION_STOP";
    public static final String ACTION_TRIGGER_TURN = "com.elianapos.comandero.voice.ACTION_TRIGGER_TURN";
    public static final String ACTION_SET_TAB = "com.elianapos.comandero.voice.ACTION_SET_TAB";
    public static final String ACTION_SPEAK = "com.elianapos.comandero.voice.ACTION_SPEAK";

    public static final String EXTRA_ACTIVE_TAB = "activeTab";
    public static final String EXTRA_TAB_CONFIRMED = "tabConfirmed";
    public static final String EXTRA_SPEAK_TEXT = "speakText";
    public static final String EXTRA_RESUME_LISTENING = "resumeListening";

    private static final long WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L; // 4 hours
    private static final long ACTIVE_TURN_SILENCE_MS = 2250L;
    private static final long ACTIVE_TURN_INACTIVITY_MS = 45000L;
    private static final long RESTART_STANDBY_DELAY_MS = 280L;

    private static final Pattern WAKE_WORD_PATTERN =
        Pattern.compile("\\b(oye|hola|hey|ei)\\s+eliana\\b", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern PAUSE_COMMAND_PATTERN =
        Pattern.compile("^(pausa|pausar|termine|terminé|listo|eso es todo)\\.?$", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    public enum SessionState {
        IDLE,
        STANDBY,
        ACTIVE_TURN,
        SPEAKING
    }

    public interface ServiceEventListener {
        void onVoiceTurnCaptured(String transcript, String activeTab, String routeType);
        void onWakeWordTriggered(String source);
        void onHeadsetConnected(String deviceName, boolean scoActive);
        void onHeadsetDisconnected(String deviceName);
        void onMediaButtonPressed(int keyCode, String resultingState);
        void onServiceStateChanged(boolean running, String mode, String activeTab, boolean scoActive, String routeType, String deviceName);
    }

    private static volatile ServiceEventListener eventListener;
    private static volatile boolean serviceRunning = false;
    private static volatile String lastKnownRouteType = "PHONE_SPEAKER";
    private static volatile String lastKnownDeviceName = "";
    private static volatile boolean lastKnownScoActive = false;
    private static volatile String lastKnownActiveTab = "";
    private static volatile SessionState lastKnownState = SessionState.IDLE;

    public static void setEventListener(@Nullable ServiceEventListener listener) {
        eventListener = listener;
    }

    public static boolean isRunning() {
        return serviceRunning;
    }

    public static boolean isScoActiveStatic() {
        return lastKnownScoActive;
    }

    public static String getRouteTypeStatic() {
        return lastKnownRouteType;
    }

    public static String getDeviceNameStatic() {
        return lastKnownDeviceName;
    }

    public static String getActiveTabStatic() {
        return lastKnownActiveTab;
    }

    public static String getStateStatic() {
        return lastKnownState.name();
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private BluetoothScoAudioRouter audioRouter;
    private PowerManager.WakeLock wakeLock;
    private MediaSessionCompat mediaSession;
    private SpeechRecognizer speechRecognizer;
    private TextToSpeech textToSpeech;
    private boolean ttsReady = false;

    private final AtomicBoolean isSpeakingMutex = new AtomicBoolean(false);
    private boolean resumeListeningAfterSpeak = false;
    private boolean recognizerListening = false;
    private SessionState sessionState = SessionState.IDLE;
    private String activeTab = "";
    private boolean tabConfirmed = false;
    private String latestPartialTranscript = "";

    private AudioTrack silentAudioTrack;
    private volatile boolean keepSilentTrackAlive = false;
    private Thread silentTrackThread;

    private final Runnable silenceCommitRunnable = () -> {
        if (sessionState == SessionState.ACTIVE_TURN && !latestPartialTranscript.trim().isEmpty()) {
            commitActiveTurn(latestPartialTranscript.trim());
        }
    };

    private final Runnable inactivityAutoPauseRunnable = () -> {
        if (sessionState == SessionState.ACTIVE_TURN) {
            setSessionState(SessionState.STANDBY);
            restartRecognizerSoon();
        }
    };

    private Runnable ttsWatchdogRunnable;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        audioRouter = new BluetoothScoAudioRouter(this);
        audioRouter.setListener(this);
        initTextToSpeech();
        initMediaSession();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String action = intent.getAction();
            if (Intent.ACTION_MEDIA_BUTTON.equals(action)) {
                MediaButtonReceiver.handleIntent(mediaSession, intent);
                return START_NOT_STICKY;
            }
            if (ACTION_STOP.equals(action)) {
                stopSelfCleanly();
                return START_NOT_STICKY;
            }
            if (ACTION_SET_TAB.equals(action)) {
                String tab = intent.getStringExtra(EXTRA_ACTIVE_TAB);
                if (tab != null) {
                    activeTab = tab.trim();
                    lastKnownActiveTab = activeTab;
                }
                if (intent.hasExtra(EXTRA_TAB_CONFIRMED)) {
                    tabConfirmed = intent.getBooleanExtra(EXTRA_TAB_CONFIRMED, false);
                }
                updateNotification();
                notifyStateChanged();
                return START_STICKY;
            }
            if (ACTION_TRIGGER_TURN.equals(action)) {
                if (serviceRunning) {
                    handleManualTurnTrigger("manual");
                }
                return START_STICKY;
            }
            if (ACTION_SPEAK.equals(action)) {
                String text = intent.getStringExtra(EXTRA_SPEAK_TEXT);
                boolean resume = intent.getBooleanExtra(EXTRA_RESUME_LISTENING, true);
                if (text != null && !text.trim().isEmpty()) {
                    speakScoSafe(text.trim(), resume);
                }
                return START_STICKY;
            }
            if (intent.hasExtra(EXTRA_ACTIVE_TAB)) {
                String tab = intent.getStringExtra(EXTRA_ACTIVE_TAB);
                if (tab != null) {
                    activeTab = tab.trim();
                    lastKnownActiveTab = activeTab;
                }
            }
            if (intent.hasExtra(EXTRA_TAB_CONFIRMED)) {
                tabConfirmed = intent.getBooleanExtra(EXTRA_TAB_CONFIRMED, false);
            }
        }

        startForegroundSafely();
        acquireWakeLock();
        serviceRunning = true;
        audioRouter.start();
        startSilentMediaKeepAlive();
        setSessionState(SessionState.STANDBY);
        ensureSpeechRecognizer();
        restartRecognizerSoon();
        notifyStateChanged();
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        stopSessionResources();
        super.onDestroy();
    }

    private void startForegroundSafely() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int fgsType = 0;
            if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
                fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (hasPermission(Manifest.permission.BLUETOOTH_CONNECT)) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
                }
            } else {
                fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
            }
            if (fgsType != 0) {
                try {
                    startForeground(NOTIFICATION_ID, notification, fgsType);
                    return;
                } catch (SecurityException se) {
                    Log.w(TAG, "SecurityException starting typed FGS, retrying plain: " + se.getMessage());
                }
            }
        }
        startForeground(NOTIFICATION_ID, notification);
    }

    private void stopSelfCleanly() {
        stopSessionResources();
        stopForeground(true);
        stopSelf();
    }

    private void stopSessionResources() {
        serviceRunning = false;
        mainHandler.removeCallbacksAndMessages(null);
        isSpeakingMutex.set(false);
        setSessionState(SessionState.IDLE);
        destroySpeechRecognizer();
        stopSilentMediaKeepAlive();
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {
            }
            mediaSession = null;
        }
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Exception ignored) {
            }
            textToSpeech = null;
        }
        if (audioRouter != null) {
            audioRouter.stop();
        }
        releaseWakeLock();
        notifyStateChanged();
    }

    private boolean hasPermission(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Costeo por Voz Manos Libres",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantiene activo el micrófono Bluetooth y botón de diadema con pantalla bloqueada.");
            channel.setSound(null, null);
            channel.enableVibration(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, CosteoVoiceForegroundService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String tabLabel = activeTab.isEmpty() ? "SIN ASIGNAR" : activeTab.toUpperCase(Locale.ROOT);
        String routeLabel = (audioRouter != null && audioRouter.isScoActive()) ? "Bluetooth SCO" : "Altavoz celular";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Costeo Voz Activo · Pestaña: " + tabLabel)
            .setContentText(routeLabel + " · Di \"Oye Eliana\" o pulsa Play/Pause")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentIntent)
            .addAction(android.R.drawable.ic_media_pause, "Detener", stopPendingIntent)
            .build();
    }

    private void updateNotification() {
        if (!serviceRunning) {
            return;
        }
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            return;
        }
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ElianaPOS:CosteoVoiceWakeLock");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null) {
            try {
                if (wakeLock.isHeld()) {
                    wakeLock.release();
                }
            } catch (Exception ignored) {
            }
            wakeLock = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void initMediaSession() {
        mediaSession = new MediaSessionCompat(this, "CosteoVoiceMediaSession");
        mediaSession.setFlags(
            MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );

        PlaybackStateCompat state = new PlaybackStateCompat.Builder()
            .setActions(
                PlaybackStateCompat.ACTION_PLAY
                    | PlaybackStateCompat.ACTION_PAUSE
                    | PlaybackStateCompat.ACTION_PLAY_PAUSE
                    | PlaybackStateCompat.ACTION_STOP
            )
            .setState(PlaybackStateCompat.STATE_PLAYING, 0L, 1.0f)
            .build();
        mediaSession.setPlaybackState(state);

        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                handleMediaButtonAction(KeyEvent.KEYCODE_MEDIA_PLAY);
            }

            @Override
            public void onPause() {
                handleMediaButtonAction(KeyEvent.KEYCODE_MEDIA_PAUSE);
            }

            @Override
            public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
                if (mediaButtonIntent == null) {
                    return super.onMediaButtonEvent(mediaButtonIntent);
                }
                KeyEvent keyEvent = getKeyEventExtra(mediaButtonIntent);
                if (keyEvent != null && keyEvent.getAction() == KeyEvent.ACTION_DOWN && keyEvent.getRepeatCount() == 0) {
                    int keyCode = keyEvent.getKeyCode();
                    if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                        || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY
                        || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE
                        || keyCode == KeyEvent.KEYCODE_HEADSETHOOK) {
                        handleMediaButtonAction(keyCode);
                        return true;
                    }
                }
                return super.onMediaButtonEvent(mediaButtonIntent);
            }
        });
        mediaSession.setActive(true);
    }

    @SuppressWarnings("deprecation")
    private KeyEvent getKeyEventExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
    }

    private void handleMediaButtonAction(int keyCode) {
        mainHandler.post(() -> {
            String resultingState;
            if (isSpeakingMutex.get() || sessionState == SessionState.SPEAKING) {
                stopTtsImmediate();
                activateTurn("media_button");
                resultingState = SessionState.ACTIVE_TURN.name();
            } else if (sessionState == SessionState.ACTIVE_TURN) {
                if (!latestPartialTranscript.trim().isEmpty()) {
                    commitActiveTurn(latestPartialTranscript.trim());
                } else {
                    stopListeningImmediate();
                    setSessionState(SessionState.STANDBY);
                    restartRecognizerSoon();
                }
                resultingState = sessionState.name();
            } else {
                activateTurn("media_button");
                resultingState = SessionState.ACTIVE_TURN.name();
            }
            ServiceEventListener listener = eventListener;
            if (listener != null) {
                listener.onMediaButtonPressed(keyCode, resultingState);
            }
        });
    }

    private void handleManualTurnTrigger(String source) {
        mainHandler.post(() -> {
            if (isSpeakingMutex.get() || sessionState == SessionState.SPEAKING) {
                stopTtsImmediate();
            }
            activateTurn(source);
        });
    }

    private void activateTurn(String source) {
        playToneSafe(ToneGenerator.TONE_PROP_BEEP, 90);
        latestPartialTranscript = "";
        setSessionState(SessionState.ACTIVE_TURN);
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onWakeWordTriggered(source);
        }
        mainHandler.removeCallbacks(inactivityAutoPauseRunnable);
        mainHandler.postDelayed(inactivityAutoPauseRunnable, ACTIVE_TURN_INACTIVITY_MS);
        startRecognizerNow();
    }

    private void commitActiveTurn(String transcript) {
        mainHandler.removeCallbacks(silenceCommitRunnable);
        mainHandler.removeCallbacks(inactivityAutoPauseRunnable);
        latestPartialTranscript = "";
        stopListeningImmediate();

        if (PAUSE_COMMAND_PATTERN.matcher(transcript.trim()).matches()) {
            playToneSafe(ToneGenerator.TONE_PROP_NACK, 80);
            setSessionState(SessionState.STANDBY);
            restartRecognizerSoon();
            return;
        }

        playToneSafe(ToneGenerator.TONE_PROP_ACK, 80);
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onVoiceTurnCaptured(
                transcript,
                activeTab,
                audioRouter != null ? audioRouter.getCurrentRouteType() : "PHONE_SPEAKER"
            );
        }
        setSessionState(SessionState.STANDBY);
        restartRecognizerSoon();
    }

    private void initTextToSpeech() {
        textToSpeech = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS && textToSpeech != null) {
                Locale localeEsCo = new Locale("es", "CO");
                int langRes = textToSpeech.setLanguage(localeEsCo);
                if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                    textToSpeech.setLanguage(new Locale("es", "ES"));
                }
                textToSpeech.setSpeechRate(1.08f);
                textToSpeech.setPitch(1.0f);
                textToSpeech.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                );
                textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {
                    }

                    @Override
                    public void onDone(String utteranceId) {
                        onTtsFinished();
                    }

                    @Override
                    public void onError(String utteranceId) {
                        onTtsFinished();
                    }
                });
                ttsReady = true;
            }
        });
    }

    private void speakScoSafe(String text, boolean resumeListening) {
        mainHandler.post(() -> {
            if (!ttsReady || textToSpeech == null) {
                if (resumeListening && serviceRunning) {
                    restartRecognizerSoon();
                }
                return;
            }
            isSpeakingMutex.set(true);
            resumeListeningAfterSpeak = resumeListening;
            stopListeningImmediate();
            setSessionState(SessionState.SPEAKING);

            if (ttsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(ttsWatchdogRunnable);
            }
            long watchdogMs = Math.max(2000L, text.length() * 85L + 1500L);
            ttsWatchdogRunnable = this::onTtsFinished;
            mainHandler.postDelayed(ttsWatchdogRunnable, watchdogMs);

            Bundle params = new Bundle();
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_VOICE_CALL);
            String utteranceId = "costeo-" + UUID.randomUUID().toString();
            textToSpeech.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
        });
    }

    private void stopTtsImmediate() {
        if (ttsWatchdogRunnable != null) {
            mainHandler.removeCallbacks(ttsWatchdogRunnable);
            ttsWatchdogRunnable = null;
        }
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
            } catch (Exception ignored) {
            }
        }
        isSpeakingMutex.set(false);
    }

    private void onTtsFinished() {
        mainHandler.post(() -> {
            if (ttsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(ttsWatchdogRunnable);
                ttsWatchdogRunnable = null;
            }
            if (!isSpeakingMutex.compareAndSet(true, false)) {
                return;
            }
            int echoTailMs = audioRouter != null
                ? audioRouter.getEchoTailMs()
                : BluetoothScoAudioRouter.ECHO_TAIL_SPEAKER_MS;
            boolean shouldResume = resumeListeningAfterSpeak;
            resumeListeningAfterSpeak = false;
            if (shouldResume && serviceRunning) {
                setSessionState(SessionState.ACTIVE_TURN);
                mainHandler.removeCallbacks(inactivityAutoPauseRunnable);
                mainHandler.postDelayed(inactivityAutoPauseRunnable, ACTIVE_TURN_INACTIVITY_MS);
                mainHandler.postDelayed(this::startRecognizerNow, echoTailMs);
            } else if (serviceRunning) {
                setSessionState(SessionState.STANDBY);
                mainHandler.postDelayed(this::startRecognizerNow, echoTailMs);
            }
        });
    }

    private void ensureSpeechRecognizer() {
        if (speechRecognizer != null) {
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Log.w(TAG, "SpeechRecognizer is not available on this device.");
            return;
        }
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
        speechRecognizer.setRecognitionListener(new RecognitionListener() {
            @Override
            public void onReadyForSpeech(Bundle params) {
                recognizerListening = true;
            }

            @Override
            public void onBeginningOfSpeech() {
                if (sessionState == SessionState.ACTIVE_TURN) {
                    mainHandler.removeCallbacks(silenceCommitRunnable);
                }
            }

            @Override
            public void onRmsChanged(float rmsdB) {
            }

            @Override
            public void onBufferReceived(byte[] buffer) {
            }

            @Override
            public void onEndOfSpeech() {
                recognizerListening = false;
            }

            @Override
            public void onError(int error) {
                recognizerListening = false;
                if (!serviceRunning || isSpeakingMutex.get()) {
                    return;
                }
                if (sessionState == SessionState.ACTIVE_TURN && !latestPartialTranscript.trim().isEmpty()) {
                    commitActiveTurn(latestPartialTranscript.trim());
                    return;
                }
                restartRecognizerSoon();
            }

            @Override
            public void onResults(Bundle results) {
                recognizerListening = false;
                if (!serviceRunning || isSpeakingMutex.get()) {
                    return;
                }
                String best = extractBestMatch(results);
                if (sessionState == SessionState.STANDBY) {
                    if (WAKE_WORD_PATTERN.matcher(best).find()) {
                        activateTurn("wake_word");
                    } else {
                        restartRecognizerSoon();
                    }
                } else if (sessionState == SessionState.ACTIVE_TURN) {
                    if (!best.isEmpty()) {
                        commitActiveTurn(best);
                    } else {
                        restartRecognizerSoon();
                    }
                }
            }

            @Override
            public void onPartialResults(Bundle partialResults) {
                if (!serviceRunning || isSpeakingMutex.get()) {
                    return;
                }
                String partial = extractBestMatch(partialResults);
                if (partial.isEmpty()) {
                    return;
                }
                if (sessionState == SessionState.STANDBY) {
                    if (WAKE_WORD_PATTERN.matcher(partial).find()) {
                        stopListeningImmediate();
                        activateTurn("wake_word");
                    }
                } else if (sessionState == SessionState.ACTIVE_TURN) {
                    latestPartialTranscript = partial;
                    mainHandler.removeCallbacks(silenceCommitRunnable);
                    mainHandler.postDelayed(silenceCommitRunnable, ACTIVE_TURN_SILENCE_MS);
                    mainHandler.removeCallbacks(inactivityAutoPauseRunnable);
                    mainHandler.postDelayed(inactivityAutoPauseRunnable, ACTIVE_TURN_INACTIVITY_MS);
                }
            }

            @Override
            public void onEvent(int eventType, Bundle params) {
            }
        });
    }

    private void startRecognizerNow() {
        mainHandler.post(() -> {
            if (!serviceRunning || isSpeakingMutex.get() || !hasPermission(Manifest.permission.RECORD_AUDIO)) {
                return;
            }
            ensureSpeechRecognizer();
            if (speechRecognizer == null) {
                return;
            }
            if (recognizerListening) {
                stopListeningImmediate();
            }
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-CO");
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "es-CO");
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            if (sessionState == SessionState.STANDBY) {
                intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            }
            try {
                speechRecognizer.startListening(intent);
            } catch (Exception e) {
                Log.w(TAG, "SpeechRecognizer start failed: " + e.getMessage());
                restartRecognizerSoon();
            }
        });
    }

    private void restartRecognizerSoon() {
        mainHandler.removeCallbacks(this::startRecognizerNow);
        if (serviceRunning && !isSpeakingMutex.get()) {
            mainHandler.postDelayed(this::startRecognizerNow, RESTART_STANDBY_DELAY_MS);
        }
    }

    private void stopListeningImmediate() {
        recognizerListening = false;
        if (speechRecognizer != null) {
            try {
                speechRecognizer.cancel();
            } catch (Exception ignored) {
            }
        }
    }

    private void destroySpeechRecognizer() {
        recognizerListening = false;
        if (speechRecognizer != null) {
            try {
                speechRecognizer.destroy();
            } catch (Exception ignored) {
            }
            speechRecognizer = null;
        }
    }

    private String extractBestMatch(Bundle bundle) {
        if (bundle == null) {
            return "";
        }
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
            return matches.get(0).trim();
        }
        return "";
    }

    /**
     * Silent PCM AudioTrack kept active while pocket mode is on so Android routes
     * Bluetooth headset media buttons (Play/Pause / Hook) to our MediaSessionCompat
     * even when the screen is off.
     */
    private void startSilentMediaKeepAlive() {
        if (keepSilentTrackAlive) {
            return;
        }
        keepSilentTrackAlive = true;
        silentTrackThread = new Thread(() -> {
            int sampleRate = 16000;
            int minBuf = AudioTrack.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            int bufSize = Math.max(minBuf, sampleRate);
            byte[] silence = new byte[bufSize];
            AudioTrack track = null;
            try {
                track = new AudioTrack.Builder()
                    .setAudioAttributes(
                        new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    .setAudioFormat(
                        new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(bufSize)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build();
                silentAudioTrack = track;
                track.setVolume(0.0f);
                track.play();
                while (keepSilentTrackAlive) {
                    track.write(silence, 0, silence.length);
                }
            } catch (Exception e) {
                Log.w(TAG, "Silent keep-alive AudioTrack stopped: " + e.getMessage());
            } finally {
                if (track != null) {
                    try {
                        track.stop();
                        track.release();
                    } catch (Exception ignored) {
                    }
                }
                silentAudioTrack = null;
            }
        }, "CosteoSilentKeepAlive");
        silentTrackThread.setDaemon(true);
        silentTrackThread.start();
    }

    private void stopSilentMediaKeepAlive() {
        keepSilentTrackAlive = false;
        if (silentAudioTrack != null) {
            try {
                silentAudioTrack.pause();
                silentAudioTrack.flush();
            } catch (Exception ignored) {
            }
        }
        if (silentTrackThread != null) {
            silentTrackThread.interrupt();
            silentTrackThread = null;
        }
    }

    private void playToneSafe(int toneType, int durationMs) {
        ToneGenerator toneGenerator = null;
        try {
            toneGenerator = new ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70);
            toneGenerator.startTone(toneType, durationMs);
        } catch (Exception ignored) {
        } finally {
            if (toneGenerator != null) {
                final ToneGenerator ref = toneGenerator;
                mainHandler.postDelayed(ref::release, durationMs + 120L);
            }
        }
    }

    private void setSessionState(SessionState next) {
        sessionState = next;
        lastKnownState = next;
    }

    private void notifyStateChanged() {
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onServiceStateChanged(
                serviceRunning,
                sessionState.name(),
                activeTab,
                audioRouter != null && audioRouter.isScoActive(),
                audioRouter != null ? audioRouter.getCurrentRouteType() : "PHONE_SPEAKER",
                audioRouter != null ? audioRouter.getCurrentDeviceName() : ""
            );
        }
    }

    @Override
    public void onHeadsetConnected(String deviceName, boolean scoActive) {
        lastKnownScoActive = scoActive;
        lastKnownDeviceName = deviceName;
        lastKnownRouteType = audioRouter != null ? audioRouter.getCurrentRouteType() : "BLUETOOTH_SCO";
        updateNotification();
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onHeadsetConnected(deviceName, scoActive);
        }
        if (serviceRunning) {
            String announcement;
            if (tabConfirmed && !activeTab.isEmpty()) {
                announcement = "Diadema conectada. Pestaña actual: " + activeTab
                    + ". Di un insumo o indica a cuál pestaña cambiar.";
            } else {
                announcement = "Diadema conectada. ¿En cuál pestaña vas a registrar?";
            }
            speakScoSafe(announcement, true);
        }
    }

    @Override
    public void onHeadsetDisconnected(String deviceName) {
        lastKnownScoActive = false;
        lastKnownDeviceName = "";
        lastKnownRouteType = "PHONE_SPEAKER";
        updateNotification();
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onHeadsetDisconnected(deviceName);
        }
        notifyStateChanged();
    }

    @Override
    public void onAudioRouteChanged(boolean scoActive, String routeType, String deviceName) {
        lastKnownScoActive = scoActive;
        lastKnownRouteType = routeType;
        lastKnownDeviceName = deviceName;
        updateNotification();
        notifyStateChanged();
    }
}
