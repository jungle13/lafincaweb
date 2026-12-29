package com.elianapos.comandero.voice;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Capacitor plugin exposing hands-free Costeo por Voz controls to the WebView.
 * Never requests runtime permissions on app launch / COMANDERO mode; permissions
 * are only requested when startPocketSession() is explicitly invoked.
 */
@CapacitorPlugin(
    name = "CosteoHandsFree",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class CosteoHandsFreePlugin extends Plugin implements CosteoVoiceForegroundService.ServiceEventListener {

    @Override
    public void load() {
        super.load();
        CosteoVoiceForegroundService.setEventListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        CosteoVoiceForegroundService.setEventListener(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startPocketSession(PluginCall call) {
        List<String> missingAliases = collectMissingPermissionAliases();
        if (!missingAliases.isEmpty()) {
            requestPermissionForAliases(
                missingAliases.toArray(new String[0]),
                call,
                "permissionsCallback"
            );
            return;
        }
        launchForegroundService(call);
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Permiso RECORD_AUDIO requerido para iniciar el modo bolsillo.");
            return;
        }
        launchForegroundService(call);
    }

    private List<String> collectMissingPermissionAliases() {
        List<String> aliases = new ArrayList<>();
        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            aliases.add("microphone");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT)
            != PackageManager.PERMISSION_GRANTED) {
            aliases.add("bluetooth");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            aliases.add("notifications");
        }
        return aliases;
    }

    private void launchForegroundService(PluginCall call) {
        Context ctx = getContext();
        String activeTab = call.getString("activeTab", "");
        Boolean tabConfirmed = call.getBoolean("tabConfirmed", activeTab != null && !activeTab.trim().isEmpty());

        Intent intent = new Intent(ctx, CosteoVoiceForegroundService.class);
        intent.setAction(CosteoVoiceForegroundService.ACTION_START);
        intent.putExtra(CosteoVoiceForegroundService.EXTRA_ACTIVE_TAB, activeTab != null ? activeTab : "");
        intent.putExtra(CosteoVoiceForegroundService.EXTRA_TAB_CONFIRMED, Boolean.TRUE.equals(tabConfirmed));

        ContextCompat.startForegroundService(ctx, intent);

        JSObject res = buildAudioRouteStateObject();
        res.put("started", true);
        call.resolve(res);
    }

    @PluginMethod
    public void stopPocketSession(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CosteoVoiceForegroundService.class);
        ctx.stopService(intent);

        JSObject res = new JSObject();
        res.put("stopped", true);
        res.put("running", false);
        call.resolve(res);
    }

    @PluginMethod
    public void triggerManualTurn(PluginCall call) {
        if (!CosteoVoiceForegroundService.isRunning()) {
            call.reject("El servicio de voz en bolsillo no está activo.");
            return;
        }
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CosteoVoiceForegroundService.class);
        intent.setAction(CosteoVoiceForegroundService.ACTION_TRIGGER_TURN);
        ctx.startService(intent);

        JSObject res = new JSObject();
        res.put("triggered", true);
        call.resolve(res);
    }

    @PluginMethod
    public void speakScoSafe(PluginCall call) {
        String text = call.getString("text", "");
        boolean resumeListening = Boolean.TRUE.equals(call.getBoolean("resumeListening", true));
        if (text == null || text.trim().isEmpty()) {
            call.reject("Texto vacío para síntesis TTS.");
            return;
        }
        if (!CosteoVoiceForegroundService.isRunning()) {
            JSObject res = new JSObject();
            res.put("spoken", false);
            res.put("reason", "SERVICE_NOT_RUNNING");
            call.resolve(res);
            return;
        }
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CosteoVoiceForegroundService.class);
        intent.setAction(CosteoVoiceForegroundService.ACTION_SPEAK);
        intent.putExtra(CosteoVoiceForegroundService.EXTRA_SPEAK_TEXT, text.trim());
        intent.putExtra(CosteoVoiceForegroundService.EXTRA_RESUME_LISTENING, resumeListening);
        ctx.startService(intent);

        JSObject res = new JSObject();
        res.put("spoken", true);
        res.put("scoActive", CosteoVoiceForegroundService.isScoActiveStatic());
        call.resolve(res);
    }

    @PluginMethod
    public void getAudioRouteState(PluginCall call) {
        call.resolve(buildAudioRouteStateObject());
    }

    @PluginMethod
    public void setActiveCosteoTab(PluginCall call) {
        String tab = call.getString("activeTab", null);
        if (tab == null) {
            tab = call.getString("tab", "");
        }
        boolean confirmed = Boolean.TRUE.equals(call.getBoolean("confirmed", tab != null && !tab.trim().isEmpty()));

        if (CosteoVoiceForegroundService.isRunning()) {
            Context ctx = getContext();
            Intent intent = new Intent(ctx, CosteoVoiceForegroundService.class);
            intent.setAction(CosteoVoiceForegroundService.ACTION_SET_TAB);
            intent.putExtra(CosteoVoiceForegroundService.EXTRA_ACTIVE_TAB, tab != null ? tab : "");
            intent.putExtra(CosteoVoiceForegroundService.EXTRA_TAB_CONFIRMED, confirmed);
            ctx.startService(intent);
        }

        JSObject res = new JSObject();
        res.put("activeTab", tab != null ? tab : "");
        res.put("confirmed", confirmed);
        call.resolve(res);
    }

    private JSObject buildAudioRouteStateObject() {
        boolean scoActive = CosteoVoiceForegroundService.isScoActiveStatic();
        JSObject obj = new JSObject();
        obj.put("running", CosteoVoiceForegroundService.isRunning());
        obj.put("state", CosteoVoiceForegroundService.getStateStatic());
        obj.put("activeTab", CosteoVoiceForegroundService.getActiveTabStatic());
        obj.put("scoActive", scoActive);
        obj.put("routeType", CosteoVoiceForegroundService.getRouteTypeStatic());
        obj.put("deviceName", CosteoVoiceForegroundService.getDeviceNameStatic());
        obj.put(
            "echoTailMs",
            scoActive
                ? BluetoothScoAudioRouter.ECHO_TAIL_SCO_MS
                : BluetoothScoAudioRouter.ECHO_TAIL_SPEAKER_MS
        );
        return obj;
    }

    @Override
    public void onVoiceTurnCaptured(String transcript, String activeTab, String routeType) {
        JSObject payload = new JSObject();
        payload.put("transcript", transcript);
        payload.put("activeTab", activeTab);
        payload.put("routeType", routeType);
        notifyListeners("voiceTurnCaptured", payload);
    }

    @Override
    public void onWakeWordTriggered(String source) {
        JSObject payload = new JSObject();
        payload.put("source", source);
        notifyListeners("wakeWordTriggered", payload);
    }

    @Override
    public void onHeadsetConnected(String deviceName, boolean scoActive) {
        JSObject payload = new JSObject();
        payload.put("deviceName", deviceName);
        payload.put("scoActive", scoActive);
        notifyListeners("headsetConnected", payload);
    }

    @Override
    public void onHeadsetDisconnected(String deviceName) {
        JSObject payload = new JSObject();
        payload.put("deviceName", deviceName);
        notifyListeners("headsetDisconnected", payload);
    }

    @Override
    public void onMediaButtonPressed(int keyCode, String resultingState) {
        JSObject payload = new JSObject();
        payload.put("keyCode", keyCode);
        payload.put("resultingState", resultingState);
        notifyListeners("mediaButtonPressed", payload);
    }

    @Override
    public void onServiceStateChanged(
        boolean running,
        String mode,
        String activeTab,
        boolean scoActive,
        String routeType,
        String deviceName
    ) {
        JSObject payload = new JSObject();
        payload.put("running", running);
        payload.put("state", mode);
        payload.put("activeTab", activeTab);
        payload.put("scoActive", scoActive);
        payload.put("routeType", routeType);
        payload.put("deviceName", deviceName);
        notifyListeners("serviceStateChanged", payload);
    }
}
