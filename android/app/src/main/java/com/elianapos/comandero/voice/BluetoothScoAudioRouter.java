package com.elianapos.comandero.voice;

import android.Manifest;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothHeadset;
import android.bluetooth.BluetoothProfile;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;

import java.util.List;

/**
 * Dual-API Bluetooth SCO audio router for Costeo por Voz (hands-free CVC headset mic + fallback).
 * - API 31+ (Android 12-16): AudioManager.setCommunicationDevice(TYPE_BLUETOOTH_SCO / TYPE_BLE_HEADSET)
 * - API 24..30 (Android 7-11): AudioManager.startBluetoothSco() with 1500ms timeout
 */
public class BluetoothScoAudioRouter {
    private static final String TAG = "BluetoothScoRouter";
    private static final long SCO_CONNECT_TIMEOUT_MS = 1500L;
    private static final long SCO_STABILIZE_DELAY_MS = 350L;

    public static final int ECHO_TAIL_SCO_MS = 120;
    public static final int ECHO_TAIL_SPEAKER_MS = 260;

    public interface RouteListener {
        void onHeadsetConnected(String deviceName, boolean scoActive);
        void onHeadsetDisconnected(String deviceName);
        void onAudioRouteChanged(boolean scoActive, String routeType, String deviceName);
    }

    private final Context context;
    private final AudioManager audioManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private RouteListener listener;

    private boolean started = false;
    private boolean receiversRegistered = false;
    private boolean scoActive = false;
    private String currentDeviceName = "";
    private String currentRouteType = "PHONE_SPEAKER";

    private final Runnable scoTimeoutRunnable = new Runnable() {
        @Override
        public void run() {
            if (!scoActive) {
                Log.w(TAG, "SCO connection timed out after " + SCO_CONNECT_TIMEOUT_MS + "ms; falling back to internal audio.");
                fallbackToInternalAudio(false, "");
            }
        }
    };

    private final Runnable stabilizeConnectRunnable = new Runnable() {
        @Override
        public void run() {
            if (listener != null && started) {
                listener.onHeadsetConnected(currentDeviceName, scoActive);
            }
        }
    };

    private final BroadcastReceiver headsetReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (intent == null || intent.getAction() == null) {
                return;
            }
            String action = intent.getAction();
            if (BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED.equals(action)) {
                int state = intent.getIntExtra(BluetoothProfile.EXTRA_STATE, BluetoothProfile.STATE_DISCONNECTED);
                BluetoothDevice device = getBluetoothDeviceExtra(intent);
                String name = resolveDeviceName(device);
                if (state == BluetoothProfile.STATE_CONNECTED) {
                    currentDeviceName = name;
                    routeToBluetoothSco(true);
                } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
                    fallbackToInternalAudio(true, name);
                }
            } else if (BluetoothDevice.ACTION_ACL_CONNECTED.equals(action)) {
                BluetoothDevice device = getBluetoothDeviceExtra(intent);
                String name = resolveDeviceName(device);
                if (isPotentialHeadset(device)) {
                    currentDeviceName = name;
                    routeToBluetoothSco(true);
                }
            } else if (BluetoothDevice.ACTION_ACL_DISCONNECTED.equals(action)) {
                BluetoothDevice device = getBluetoothDeviceExtra(intent);
                String name = resolveDeviceName(device);
                if (scoActive || (!currentDeviceName.isEmpty() && currentDeviceName.equals(name))) {
                    fallbackToInternalAudio(true, name);
                }
            } else if (AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED.equals(action)) {
                int scoState = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, AudioManager.SCO_AUDIO_STATE_ERROR);
                if (scoState == AudioManager.SCO_AUDIO_STATE_CONNECTED) {
                    mainHandler.removeCallbacks(scoTimeoutRunnable);
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                        try {
                            audioManager.setBluetoothScoOn(true);
                        } catch (Exception ignored) {
                        }
                    }
                    boolean wasActive = scoActive;
                    scoActive = true;
                    currentRouteType = "BLUETOOTH_SCO";
                    notifyRouteChanged();
                    if (!wasActive) {
                        scheduleConnectedAnnouncement();
                    }
                } else if (scoState == AudioManager.SCO_AUDIO_STATE_DISCONNECTED && scoActive) {
                    mainHandler.removeCallbacks(scoTimeoutRunnable);
                    scoActive = false;
                    currentRouteType = "PHONE_SPEAKER";
                    notifyRouteChanged();
                }
            }
        }
    };

    public BluetoothScoAudioRouter(Context context) {
        this.context = context.getApplicationContext();
        this.audioManager = (AudioManager) this.context.getSystemService(Context.AUDIO_SERVICE);
    }

    public void setListener(RouteListener listener) {
        this.listener = listener;
    }

    public void start() {
        if (started) {
            return;
        }
        started = true;
        registerReceivers();
        routeToBluetoothSco(false);
    }

    public void stop() {
        started = false;
        mainHandler.removeCallbacks(scoTimeoutRunnable);
        mainHandler.removeCallbacks(stabilizeConnectRunnable);
        unregisterReceivers();
        releaseScoAndRestoreNormal();
    }

    public boolean isScoActive() {
        return scoActive;
    }

    public String getCurrentRouteType() {
        return currentRouteType;
    }

    public String getCurrentDeviceName() {
        return currentDeviceName;
    }

    public int getEchoTailMs() {
        return scoActive ? ECHO_TAIL_SCO_MS : ECHO_TAIL_SPEAKER_MS;
    }

    public boolean hasBluetoothConnectPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT)
                == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    public void routeToBluetoothSco(boolean announceOnSuccess) {
        if (audioManager == null) {
            fallbackToInternalAudio(false, "");
            return;
        }

        if (!hasBluetoothConnectPermission()) {
            Log.i(TAG, "BLUETOOTH_CONNECT not granted; using internal phone audio.");
            fallbackToInternalAudio(false, "");
            return;
        }

        mainHandler.removeCallbacks(scoTimeoutRunnable);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            routeApi31Plus(announceOnSuccess);
        } else {
            routeApi24To30();
        }
    }

    private void routeApi31Plus(boolean announceOnSuccess) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return;
        }
        try {
            List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
            AudioDeviceInfo btDevice = null;
            for (AudioDeviceInfo info : devices) {
                int type = info.getType();
                if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                    btDevice = info;
                    break;
                }
                if (type == AudioDeviceInfo.TYPE_BLE_HEADSET && btDevice == null) {
                    btDevice = info;
                }
            }

            if (btDevice != null) {
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                boolean ok = audioManager.setCommunicationDevice(btDevice);
                if (ok) {
                    boolean wasActive = scoActive;
                    scoActive = true;
                    currentRouteType = btDevice.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET
                        ? "BLE_HEADSET"
                        : "BLUETOOTH_SCO";
                    CharSequence productName = btDevice.getProductName();
                    if (productName != null && productName.length() > 0) {
                        currentDeviceName = productName.toString();
                    }
                    notifyRouteChanged();
                    if (announceOnSuccess || !wasActive) {
                        scheduleConnectedAnnouncement();
                    }
                    return;
                }
            }
        } catch (SecurityException se) {
            Log.w(TAG, "SecurityException routing communication device: " + se.getMessage());
        } catch (Exception e) {
            Log.w(TAG, "Failed to route communication device on API 31+: " + e.getMessage());
        }
        fallbackToInternalAudio(false, "");
    }

    @SuppressWarnings("deprecation")
    private void routeApi24To30() {
        try {
            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            audioManager.startBluetoothSco();
            mainHandler.postDelayed(scoTimeoutRunnable, SCO_CONNECT_TIMEOUT_MS);
        } catch (Exception e) {
            Log.w(TAG, "Failed to start legacy Bluetooth SCO: " + e.getMessage());
            fallbackToInternalAudio(false, "");
        }
    }

    @SuppressWarnings("deprecation")
    private void fallbackToInternalAudio(boolean notifyDisconnect, String disconnectedName) {
        mainHandler.removeCallbacks(scoTimeoutRunnable);
        mainHandler.removeCallbacks(stabilizeConnectRunnable);
        boolean wasActive = scoActive;
        releaseScoAndRestoreNormal();
        if (notifyDisconnect && (wasActive || !disconnectedName.isEmpty()) && listener != null) {
            listener.onHeadsetDisconnected(disconnectedName);
        }
    }

    @SuppressWarnings("deprecation")
    private void releaseScoAndRestoreNormal() {
        if (audioManager != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager.clearCommunicationDevice();
                } else {
                    audioManager.setBluetoothScoOn(false);
                    audioManager.stopBluetoothSco();
                }
                audioManager.setMode(AudioManager.MODE_NORMAL);
            } catch (Exception ignored) {
            }
        }
        scoActive = false;
        currentRouteType = "PHONE_SPEAKER";
        currentDeviceName = "";
        notifyRouteChanged();
    }

    private void scheduleConnectedAnnouncement() {
        mainHandler.removeCallbacks(stabilizeConnectRunnable);
        mainHandler.postDelayed(stabilizeConnectRunnable, SCO_STABILIZE_DELAY_MS);
    }

    private void notifyRouteChanged() {
        if (listener != null) {
            listener.onAudioRouteChanged(scoActive, currentRouteType, currentDeviceName);
        }
    }

    private void registerReceivers() {
        if (receiversRegistered) {
            return;
        }
        IntentFilter filter = new IntentFilter();
        filter.addAction(BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED);
        filter.addAction(BluetoothDevice.ACTION_ACL_CONNECTED);
        filter.addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED);
        filter.addAction(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED);
        try {
            ContextCompat.registerReceiver(context, headsetReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
            receiversRegistered = true;
        } catch (Exception e) {
            Log.w(TAG, "Failed to register headset receivers: " + e.getMessage());
        }
    }

    private void unregisterReceivers() {
        if (!receiversRegistered) {
            return;
        }
        try {
            context.unregisterReceiver(headsetReceiver);
        } catch (Exception ignored) {
        }
        receiversRegistered = false;
    }

    @SuppressWarnings("deprecation")
    private BluetoothDevice getBluetoothDeviceExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class);
        }
        return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
    }

    private boolean isPotentialHeadset(BluetoothDevice device) {
        if (device == null || !hasBluetoothConnectPermission()) {
            return false;
        }
        try {
            if (device.getBluetoothClass() == null) {
                return true;
            }
            int major = device.getBluetoothClass().getMajorDeviceClass();
            // BluetoothClass.Device.Major.AUDIO_VIDEO == 0x0400
            return major == 0x0400;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private String resolveDeviceName(BluetoothDevice device) {
        if (device == null || !hasBluetoothConnectPermission()) {
            return "";
        }
        try {
            String name = device.getName();
            return name != null ? name : "";
        } catch (SecurityException ignored) {
            return "";
        }
    }
}
