use std::str::FromStr;
use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const COSTEO_WINDOW_LABEL: &str = "suite_costeo_diario";
#[allow(dead_code)]
pub const ALLOWED_SHORTCUTS: [&str; 2] = ["F9", "MediaPlayPause"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CosteoHotkeySnapshot {
    pub enabled: bool,
    pub shortcut: Option<String>,
    pub registered: bool,
    pub target_window_open: bool,
}

#[derive(Default)]
struct InnerState {
    enabled: bool,
    shortcut: Option<String>,
    registered: bool,
}

#[derive(Default)]
pub struct CosteoHotkeyState(Mutex<InnerState>);

pub fn validate_costeo_shortcut(raw: &str) -> Result<&'static str, String> {
    match raw.trim() {
        "F9" => Ok("F9"),
        "MediaPlayPause" => Ok("MediaPlayPause"),
        _ => Err("Atajo reservado por POS".to_string()),
    }
}

pub fn build_hardware_trigger_js(shortcut: &str, state: &str) -> String {
    let payload = serde_json::json!({
        "shortcut": shortcut,
        "state": state,
    });
    format!(
        "window.dispatchEvent(new CustomEvent('eliana:costeo-hardware-trigger', {{ detail: {} }}));",
        payload
    )
}

fn shortcut_state_label(state: ShortcutState) -> &'static str {
    match state {
        ShortcutState::Pressed => "pressed",
        ShortcutState::Released => "released",
    }
}

fn unregister_all_safely(app: &AppHandle) {
    let _ = app.global_shortcut().unregister_all();
}

pub fn cleanup_on_window_destroyed(app: &AppHandle) {
    unregister_all_safely(app);
    let state = app.state::<CosteoHotkeyState>();
    if let Ok(mut guard) = state.0.lock() {
        guard.enabled = false;
        guard.shortcut = None;
        guard.registered = false;
    };
}

#[tauri::command]
pub fn configure_costeo_voice_shortcut(
    app: AppHandle,
    state: State<'_, CosteoHotkeyState>,
    enabled: bool,
    shortcut: Option<String>,
) -> Result<CosteoHotkeySnapshot, String> {
    let target_window_open = app.get_webview_window(COSTEO_WINDOW_LABEL).is_some();

    if !enabled {
        unregister_all_safely(&app);
        let mut guard = state
            .0
            .lock()
            .map_err(|_| "No se pudo bloquear estado de atajo global".to_string())?;
        guard.enabled = false;
        guard.shortcut = None;
        guard.registered = false;
        return Ok(CosteoHotkeySnapshot {
            enabled: false,
            shortcut: None,
            registered: false,
            target_window_open,
        });
    }

    let raw_shortcut = shortcut
        .as_deref()
        .ok_or_else(|| "Atajo reservado por POS".to_string())?;
    let canonical = validate_costeo_shortcut(raw_shortcut)?;

    if !target_window_open {
        unregister_all_safely(&app);
        let mut guard = state
            .0
            .lock()
            .map_err(|_| "No se pudo bloquear estado de atajo global".to_string())?;
        guard.enabled = false;
        guard.shortcut = None;
        guard.registered = false;
        return Err("La ventana de Costeo Diario no está abierta.".to_string());
    }

    let parsed = Shortcut::from_str(canonical)
        .map_err(|e| format!("Atajo inválido ({}): {}", canonical, e))?;

    unregister_all_safely(&app);

    let event_shortcut = canonical.to_string();
    app.global_shortcut()
        .on_shortcut(parsed, move |app_handle, _shortcut, event| {
            if let Some(win) = app_handle.get_webview_window(COSTEO_WINDOW_LABEL) {
                let js = build_hardware_trigger_js(
                    &event_shortcut,
                    shortcut_state_label(event.state),
                );
                let _ = win.eval(&js);
            }
        })
        .map_err(|e| format!("No se pudo registrar atajo global ({}): {}", canonical, e))?;

    let mut guard = state
        .0
        .lock()
        .map_err(|_| "No se pudo bloquear estado de atajo global".to_string())?;
    guard.enabled = true;
    guard.shortcut = Some(canonical.to_string());
    guard.registered = true;

    Ok(CosteoHotkeySnapshot {
        enabled: true,
        shortcut: Some(canonical.to_string()),
        registered: true,
        target_window_open: true,
    })
}

#[tauri::command]
pub fn get_costeo_voice_shortcut_state(
    app: AppHandle,
    state: State<'_, CosteoHotkeyState>,
) -> Result<CosteoHotkeySnapshot, String> {
    let target_window_open = app.get_webview_window(COSTEO_WINDOW_LABEL).is_some();
    let guard = state
        .0
        .lock()
        .map_err(|_| "No se pudo bloquear estado de atajo global".to_string())?;
    Ok(CosteoHotkeySnapshot {
        enabled: guard.enabled,
        shortcut: guard.shortcut.clone(),
        registered: guard.registered && target_window_open,
        target_window_open,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_f9_and_media_play_pause() {
        assert_eq!(validate_costeo_shortcut("F9").unwrap(), "F9");
        assert_eq!(
            validate_costeo_shortcut("MediaPlayPause").unwrap(),
            "MediaPlayPause"
        );
        assert_eq!(validate_costeo_shortcut("  F9  ").unwrap(), "F9");
    }

    #[test]
    fn rejects_reserved_pos_shortcuts() {
        for forbidden in ["F4", "F5", "Shift+F9", "F12", "Ctrl+F9", "F1", "Space", ""] {
            let err = validate_costeo_shortcut(forbidden).unwrap_err();
            assert_eq!(err, "Atajo reservado por POS", "debe rechazar {}", forbidden);
        }
    }

    #[test]
    fn default_state_is_disabled_opt_in() {
        let state = CosteoHotkeyState::default();
        let guard = state.0.lock().unwrap();
        assert!(!guard.enabled);
        assert!(guard.shortcut.is_none());
        assert!(!guard.registered);
    }

    #[test]
    fn trigger_js_dispatches_expected_custom_event() {
        let js = build_hardware_trigger_js("F9", "pressed");
        assert!(js.contains("eliana:costeo-hardware-trigger"));
        assert!(js.contains("\"shortcut\":\"F9\""));
        assert!(js.contains("\"state\":\"pressed\""));
    }
}
