#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod costeo_voice_hotkey;
mod local_db;
mod winspool_native;

use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_updater::UpdaterExt;

struct OpenShiftState(Arc<AtomicBool>);

#[derive(Clone, Default)]
struct LanServerHealth {
    running: bool,
    port: u16,
    bind_error: Option<String>,
    store_path: String,
}

fn default_politica_anulacion_comandados() -> String {
    "CAJA_CON_AUDITORIA".to_string()
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct LanNodeConfig {
    rol_terminal: String,
    caja_nombre: String,
    lan_shared_key: String,
    default_printer_ip: String,
    establishment_node_id: String,
    #[serde(default = "default_politica_anulacion_comandados")]
    politica_anulacion_comandados: String,
    #[serde(default)]
    permitir_anulacion_auditoria_secundaria: bool,
}

impl Default for LanNodeConfig {
    fn default() -> Self {
        Self {
            rol_terminal: "PRINCIPAL".to_string(),
            caja_nombre: "Caja 1".to_string(),
            lan_shared_key: String::new(),
            default_printer_ip: "127.0.0.1:9100".to_string(),
            establishment_node_id: String::new(),
            politica_anulacion_comandados: default_politica_anulacion_comandados(),
            permitir_anulacion_auditoria_secundaria: false,
        }
    }
}

fn load_lan_node_config_from_path(path: &std::path::Path) -> LanNodeConfig {
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str::<LanNodeConfig>(&raw).unwrap_or_else(|_| LanNodeConfig::default()),
        Err(_) => LanNodeConfig::default(),
    }
}

fn save_lan_node_config_to_path(path: &std::path::Path, cfg: &LanNodeConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_file_name("lan_node_config.json.tmp");
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

struct LanHealthState {
    health: Arc<Mutex<LanServerHealth>>,
    store: LanStore,
    node_config: Arc<Mutex<LanNodeConfig>>,
    config_path: PathBuf,
}

#[tauri::command]
fn configure_lan_node(
    state: State<'_, LanHealthState>,
    rol_terminal: String,
    caja_nombre: String,
    lan_shared_key: Option<String>,
    default_printer_ip: Option<String>,
    establishment_node_id: Option<String>,
    politica_anulacion_comandados: Option<String>,
    permitir_anulacion_auditoria_secundaria: Option<bool>,
) {
    let snapshot = if let Ok(mut cfg) = state.node_config.lock() {
        let clean_rol = rol_terminal.trim().to_uppercase();
        cfg.rol_terminal = if clean_rol.is_empty() {
            "PRINCIPAL".to_string()
        } else {
            clean_rol
        };
        let clean_caja = caja_nombre.trim();
        if !clean_caja.is_empty() {
            cfg.caja_nombre = clean_caja.to_string();
        }
        cfg.lan_shared_key = lan_shared_key.unwrap_or_default().trim().to_string();
        let clean_printer = default_printer_ip.unwrap_or_default().trim().to_string();
        if !clean_printer.is_empty() {
            cfg.default_printer_ip = clean_printer;
        }
        let clean_node = establishment_node_id.unwrap_or_default().trim().to_string();
        if !clean_node.is_empty() {
            cfg.establishment_node_id = clean_node;
        }
        if let Some(pol) = politica_anulacion_comandados {
            let up = pol.trim().to_uppercase();
            cfg.politica_anulacion_comandados = if up == "ESTRICTO_PIN" {
                "ESTRICTO_PIN".to_string()
            } else {
                "CAJA_CON_AUDITORIA".to_string()
            };
        }
        if let Some(allow_sec) = permitir_anulacion_auditoria_secundaria {
            cfg.permitir_anulacion_auditoria_secundaria = allow_sec;
        }
        Some(cfg.clone())
    } else {
        None
    };
    if let Some(cfg_to_save) = snapshot {
        let _ = save_lan_node_config_to_path(&state.config_path, &cfg_to_save);
    }
}

#[tauri::command]
fn set_open_shift_state(is_open: bool, state: State<'_, OpenShiftState>) {
    state.0.store(is_open, Ordering::SeqCst);
}

#[tauri::command]
fn allow_close_app(window: tauri::Window, state: State<'_, OpenShiftState>) {
    state.0.store(false, Ordering::SeqCst);
    let _ = window.close();
}

#[tauri::command]
fn save_terminal_binding_disk(app: tauri::AppHandle, binding_json: String) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let target = data_dir.join("terminal_binding.json");
    let tmp = data_dir.join("terminal_binding.json.tmp");
    fs::write(&tmp, binding_json.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn load_terminal_binding_disk(app: tauri::AppHandle) -> Result<String, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let target = data_dir.join("terminal_binding.json");
    match fs::read_to_string(&target) {
        Ok(content) => Ok(content),
        Err(_) => Ok(String::new()),
    }
}

#[tauri::command]
fn clear_terminal_binding_disk(app: tauri::AppHandle) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let target = data_dir.join("terminal_binding.json");
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    Ok(())
}

const RECENTLY_ACKED_OPS_TTL_MS: u64 = 12_000;
const RECENTLY_ACKED_OPS_MAX: usize = 256;

#[derive(Clone)]
struct LanStore {
    file_path: PathBuf,
    lock: Arc<Mutex<()>>,
    ram_cache: Arc<RwLock<String>>,
    version_notify: Arc<(Mutex<u64>, Condvar)>,
    local_db: Option<local_db::LocalPosDb>,
    recently_acked_ops: Arc<Mutex<VecDeque<(u64, serde_json::Value)>>>,
}

const DEFAULT_EMPTY_LAN_STATE: &str = r#"{"success":true,"mesas":[],"ordenes":[],"productos":[],"clientes":[],"sesiones":[],"sesionesPorCaja":{},"salidasDiaCaja":0,"salidasPorCaja":{},"jornadaCerradaPorCaja":{},"eventosTurno":[],"creditosClientes":[],"devolucionesDia":[],"pendingOps":[],"idMap":{},"lanVersion":1}"#;

static LAN_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_off_seq() -> u64 {
    LAN_SEQ.fetch_add(1, Ordering::SeqCst)
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y_adj = y - if m <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = (y_adj - era * 400) as u64;
    let m_u = m as u64;
    let doy = (153 * (if m_u > 2 { m_u - 3 } else { m_u + 9 }) + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

fn parse_ymd_date(fecha: &str) -> Option<(i64, u32, u32)> {
    let clean = fecha.trim();
    let parts: Vec<&str> = clean.split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    let y = parts[0].parse::<i64>().ok()?;
    let m = parts[1].parse::<u32>().ok()?;
    let d = parts[2].parse::<u32>().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

fn parse_timestamp_to_ms(raw: &str, default_fecha: &str) -> Option<u128> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Legacy "HH:MM" o "HH:MM:SS" en hora Colombia (UTC-5)
    if !trimmed.contains('T') && !trimmed.contains('-') && trimmed.contains(':') {
        let tparts: Vec<&str> = trimmed.split(':').collect();
        if tparts.len() == 2 || tparts.len() == 3 {
            let hh = tparts[0].parse::<i64>().ok()?;
            let mm = tparts[1].parse::<i64>().ok()?;
            let ss = if tparts.len() == 3 {
                tparts[2].parse::<i64>().ok()?
            } else {
                0
            };
            if (0..24).contains(&hh) && (0..60).contains(&mm) && (0..60).contains(&ss) {
                let (y, mo, da) = parse_ymd_date(default_fecha).unwrap_or((2026, 1, 1));
                let days = days_from_civil(y, mo, da);
                let utc_secs = days * 86_400 + hh * 3600 + mm * 60 + ss + 5 * 3600;
                return Some((utc_secs.max(0) as u128) * 1000);
            }
        }
    }

    // ISO-8601 "YYYY-MM-DDTHH:MM:SS[.sss][Z|±HH:MM]"
    let (date_part, rest_raw) = if let Some(idx) = trimmed.find('T') {
        (&trimmed[..idx], &trimmed[idx + 1..])
    } else if let Some(idx) = trimmed.find(' ') {
        (&trimmed[..idx], &trimmed[idx + 1..])
    } else {
        return None;
    };

    let (y, mo, da) = parse_ymd_date(date_part)?;
    let days = days_from_civil(y, mo, da);

    let rest = rest_raw.trim();
    let (time_and_frac, offset_secs): (&str, i64) = if let Some(stripped) = rest.strip_suffix(['Z', 'z']) {
        (stripped, 0)
    } else if let Some(pos) = rest.rfind(['+', '-']) {
        if pos >= 4 {
            let sign = if &rest[pos..pos + 1] == "-" { -1i64 } else { 1i64 };
            let tz_str = &rest[pos + 1..];
            let tz_parts: Vec<&str> = tz_str.split(':').collect();
            let oh = tz_parts.first().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
            let om = tz_parts.get(1).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
            (&rest[..pos], sign * (oh * 3600 + om * 60))
        } else {
            (rest, 0)
        }
    } else {
        (rest, 0)
    };

    let (hms_part, frac_ms) = if let Some(dot_idx) = time_and_frac.find('.') {
        let frac_str = &time_and_frac[dot_idx + 1..];
        let mut digits = String::new();
        for ch in frac_str.chars().take(3) {
            if ch.is_ascii_digit() {
                digits.push(ch);
            } else {
                break;
            }
        }
        while digits.len() < 3 {
            digits.push('0');
        }
        let ms = digits.parse::<u128>().unwrap_or(0);
        (&time_and_frac[..dot_idx], ms)
    } else {
        (time_and_frac, 0u128)
    };

    let hms: Vec<&str> = hms_part.split(':').collect();
    if hms.len() < 2 {
        return None;
    }
    let hh = hms[0].parse::<i64>().ok()?;
    let mm = hms[1].parse::<i64>().ok()?;
    let ss = hms.get(2).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    if !(0..24).contains(&hh) || !(0..60).contains(&mm) || !(0..60).contains(&ss) {
        return None;
    }

    let utc_secs = days * 86_400 + hh * 3600 + mm * 60 + ss - offset_secs;
    Some((utc_secs.max(0) as u128) * 1000 + frac_ms)
}

fn ensure_iso_timestamp(raw: &str, default_fecha: &str, fallback_iso: &str) -> String {
    let trimmed = raw.trim();
    if !trimmed.is_empty() {
        if let Some(ms) = parse_timestamp_to_ms(trimmed, default_fecha) {
            if trimmed.contains('T') {
                return trimmed.to_string();
            }
            return iso_utc_from_ms(ms);
        }
    }
    let fb = fallback_iso.trim();
    if !fb.is_empty() && fb.contains('T') {
        if parse_timestamp_to_ms(fb, default_fecha).is_some() {
            return fb.to_string();
        }
    }
    iso_utc_from_ms(now_millis())
}

fn colombia_date_str_from_ms(ms: u128) -> String {
    let total_secs = (ms / 1000) as i64 - (5 * 3600);
    let days = total_secs.div_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn iso_utc_from_ms(ms: u128) -> String {
    let total_secs = (ms / 1000) as i64;
    let rem_ms = (ms % 1000) as u32;
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y, m, d, hour, minute, second, rem_ms
    )
}

fn colombia_hhmm_from_ms(ms: u128) -> String {
    let total_secs = (ms / 1000) as i64 - (5 * 3600);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    format!("{:02}:{:02}", hour, minute)
}

fn yymmdd_from_fecha(fecha: &str) -> String {
    let clean = fecha.replace('-', "");
    if clean.len() >= 6 {
        clean[clean.len() - 6..].to_string()
    } else {
        clean
    }
}

fn round_cop_50(value: f64) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return 0.0;
    }
    ((value / 50.0).round() * 50.0).max(0.0)
}

fn is_valid_uuid_v4(s: &str) -> bool {
    let bytes = s.trim().as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (i, &b) in bytes.iter().enumerate() {
        match i {
            8 | 13 | 18 | 23 => {
                if b != b'-' {
                    return false;
                }
            }
            14 => {
                if b != b'4' {
                    return false;
                }
            }
            19 => {
                if !matches!(b, b'8' | b'9' | b'a' | b'b' | b'A' | b'B') {
                    return false;
                }
            }
            _ => {
                if !b.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    true
}

fn generate_uuid_v4() -> String {
    static UUID_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = UUID_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut s1 = (nanos as u64) ^ seq.wrapping_mul(0x9e3779b97f4a7c15);
    let mut s2 = ((nanos >> 64) as u64)
        ^ (std::process::id() as u64).wrapping_mul(0xbf58476d1ce4e5b9)
        ^ seq.wrapping_mul(0x94d049bb133111eb);
    let splitmix = |x: &mut u64| -> u64 {
        *x = x.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = *x;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    };
    let hi = splitmix(&mut s1);
    let lo = splitmix(&mut s2);
    let mut b = [0u8; 16];
    b[..8].copy_from_slice(&hi.to_le_bytes());
    b[8..].copy_from_slice(&lo.to_le_bytes());
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3],
        b[4], b[5],
        b[6], b[7],
        b[8], b[9],
        b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

impl LanStore {
    fn new(file_path: PathBuf, local_db: Option<local_db::LocalPosDb>) -> Self {
        let mut initial_raw = local_db
            .as_ref()
            .and_then(|db| db.load_snapshot())
            .or_else(|| fs::read_to_string(&file_path).ok())
            .unwrap_or_else(|| DEFAULT_EMPTY_LAN_STATE.to_string());

        if let Some(ref db) = local_db {
            if db.load_snapshot().is_none() && initial_raw != DEFAULT_EMPTY_LAN_STATE {
                db.save_snapshot_and_index(&initial_raw);
            }
            // Respaldo en arranque en frío si el snapshot no contiene insumos
            if let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&initial_raw) {
                let mut changed = false;
                let missing_insumos = root
                    .get("insumos")
                    .and_then(|v| v.as_array())
                    .map(|a| a.is_empty())
                    .unwrap_or(true);
                if missing_insumos {
                    let local_ins = db.list_local_insumos();
                    if !local_ins.is_empty() {
                        if let Some(obj) = root.as_object_mut() {
                            obj.insert("insumos".to_string(), serde_json::Value::Array(local_ins));
                            changed = true;
                        }
                    }
                }
                let auto_requeued = db.auto_requeue_quarantine_for_version("wp_auto_v1");
                if auto_requeued > 0 {
                    if let Some(obj) = root.as_object_mut() {
                        obj.insert("quarantinedOps".to_string(), serde_json::json!([]));
                    }
                    changed = true;
                }
                if Self::reconcile_pending_ops_with_sqlite(&mut root, db) {
                    changed = true;
                }
                if auto_requeued > 0 || changed {
                    if let Some(arr) = root.get_mut("pendingOps").and_then(|v| v.as_array_mut()) {
                        sort_pending_ops_by_seq_and_queued_at(arr);
                    }
                }
                if changed {
                    if let Ok(patched) = serde_json::to_string(&root) {
                        initial_raw = patched;
                    }
                }
            }
        }

        let initial_ver = serde_json::from_str::<serde_json::Value>(&initial_raw)
            .ok()
            .and_then(|v| v.get("lanVersion").and_then(|n| n.as_u64()))
            .unwrap_or(1);

        Self {
            file_path,
            lock: Arc::new(Mutex::new(())),
            ram_cache: Arc::new(RwLock::new(initial_raw)),
            version_notify: Arc::new((Mutex::new(initial_ver), Condvar::new())),
            local_db,
            recently_acked_ops: Arc::new(Mutex::new(VecDeque::new())),
        }
    }

    fn next_persistent_seq(&self, counter_key: &str) -> u64 {
        if let Some(ref db) = self.local_db {
            let val = db.next_persistent_seq(counter_key);
            if val > 0 {
                return val;
            }
        }
        next_off_seq()
    }

    fn read_raw_cached(&self) -> String {
        if let Ok(guard) = self.ram_cache.read() {
            if !guard.is_empty() {
                return guard.clone();
            }
        }
        DEFAULT_EMPTY_LAN_STATE.to_string()
    }

    fn current_version(&self) -> u64 {
        self.version_notify
            .0
            .lock()
            .map(|v| *v)
            .unwrap_or(1)
    }

    fn notify_version(&self, ver: u64) {
        let (lock, cvar) = &*self.version_notify;
        if let Ok(mut guard) = lock.lock() {
            *guard = ver;
            cvar.notify_all();
        }
    }

    fn wait_for_change(&self, since_version: u64, timeout_ms: u64) -> u64 {
        let (lock, cvar) = &*self.version_notify;
        let Ok(mut guard) = lock.lock() else {
            return since_version;
        };
        if *guard != since_version {
            return *guard;
        }
        let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(250, 15000));
        while *guard == since_version {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            let wait_dur = deadline.saturating_duration_since(now);
            let res = cvar.wait_timeout(guard, wait_dur);
            match res {
                Ok((g, timeout_res)) => {
                    guard = g;
                    if timeout_res.timed_out() {
                        break;
                    }
                }
                Err(poisoned) => {
                    guard = poisoned.into_inner().0;
                    break;
                }
            }
        }
        *guard
    }

    fn write_atomic(&self, content: &str) {
        if let Ok(mut guard) = self.ram_cache.write() {
            *guard = content.to_string();
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(content) {
            if let Some(ver) = val.get("lanVersion").and_then(|v| v.as_u64()) {
                self.notify_version(ver);
            }
        }
        if let Some(ref db) = self.local_db {
            db.save_snapshot_and_index(content);
            return;
        }
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp_path = self.file_path.with_extension("json.tmp");
        if let Ok(mut file) = fs::File::create(&tmp_path) {
            if file.write_all(content.as_bytes()).is_ok() {
                let _ = fs::rename(&tmp_path, &self.file_path);
            }
        }
    }

    fn read_state(&self) -> String {
        self.read_state_for_caja_opts(None, false)
    }

    fn read_state_for_caja(&self, caja_nombre: Option<&str>) -> String {
        self.read_state_for_caja_opts(caja_nombre, false)
    }

    fn read_state_for_caja_opts(&self, caja_nombre: Option<&str>, lite_mode: bool) -> String {
        self.read_state_for_caja_opts_since(caja_nombre, lite_mode, None)
    }

    fn read_state_for_caja_opts_since(
        &self,
        caja_nombre: Option<&str>,
        lite_mode: bool,
        since_version: Option<u64>,
    ) -> String {
        self.read_state_for_caja_id_opts_since(caja_nombre, None, lite_mode, since_version)
    }

    fn read_state_for_caja_id_opts_since(
        &self,
        caja_nombre: Option<&str>,
        caja_id: Option<&str>,
        lite_mode: bool,
        since_version: Option<u64>,
    ) -> String {
        self.read_state_for_caja_id_opts_since_fecha(
            caja_nombre,
            caja_id,
            lite_mode,
            since_version,
            None,
        )
    }

    fn read_state_for_caja_id_opts_since_fecha(
        &self,
        caja_nombre: Option<&str>,
        caja_id: Option<&str>,
        lite_mode: bool,
        since_version: Option<u64>,
        requested_fecha: Option<&str>,
    ) -> String {
        let cur_ver = self.current_version();
        if let Some(sv) = since_version {
            if sv > 0 && sv == cur_ver {
                return serde_json::json!({
                    "success": true,
                    "unchanged": true,
                    "lanVersion": cur_ver
                })
                .to_string();
            }
        }
        let raw = self.read_raw_cached();
        let clean_caja_opt = caja_nombre.map(|c| c.trim()).filter(|c| !c.is_empty());
        let clean_id_opt = caja_id.map(|c| c.trim()).filter(|c| !c.is_empty());
        let needs_transform = lite_mode || clean_caja_opt.is_some() || clean_id_opt.is_some();
        if needs_transform {
            if let Ok(mut root) = serde_json::from_str::<serde_json::Value>(&raw) {
                if clean_caja_opt.is_some() || clean_id_opt.is_some() {
                    let mut matched_session_key: Option<String> = None;
                    let ses_for_caja = root
                        .get("sesionesPorCaja")
                        .and_then(|m| m.as_object())
                        .and_then(|map| {
                            if let Some(cid) = clean_id_opt {
                                if let Some((k, v)) = map.iter().find(|(k, v)| {
                                    k.eq_ignore_ascii_case(cid)
                                        || v.get("caja_id")
                                            .and_then(|x| x.as_str())
                                            .map(|s| s.eq_ignore_ascii_case(cid))
                                            .unwrap_or(false)
                                }) {
                                    matched_session_key = Some(k.clone());
                                    return Some(v.clone());
                                }
                            }
                            if let Some(cname) = clean_caja_opt {
                                if let Some((k, v)) = map.iter().find(|(k, v)| {
                                    k.eq_ignore_ascii_case(cname)
                                        || v.get("caja_nombre")
                                            .and_then(|x| x.as_str())
                                            .map(|s| s.eq_ignore_ascii_case(cname))
                                            .unwrap_or(false)
                                }) {
                                    matched_session_key = Some(k.clone());
                                    return Some(v.clone());
                                }
                            }
                            None
                        });
                    let sal_for_caja = root
                        .get("salidasPorCaja")
                        .and_then(|m| m.as_object())
                        .and_then(|map| {
                            if let Some(cid) = clean_id_opt {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cid))
                                {
                                    return v.as_f64();
                                }
                            }
                            if let Some(ref sk) = matched_session_key {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(sk))
                                {
                                    return v.as_f64();
                                }
                            }
                            if let Some(cname) = clean_caja_opt {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cname))
                                {
                                    return v.as_f64();
                                }
                            }
                            None
                        });
                    let closed_for_caja = root
                        .get("jornadaCerradaPorCaja")
                        .and_then(|m| m.as_object())
                        .and_then(|map| {
                            if let Some(cid) = clean_id_opt {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cid))
                                {
                                    return v.as_bool();
                                }
                            }
                            if let Some(ref sk) = matched_session_key {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(sk))
                                {
                                    return v.as_bool();
                                }
                            }
                            if let Some(cname) = clean_caja_opt {
                                if let Some((_, v)) =
                                    map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cname))
                                {
                                    return v.as_bool();
                                }
                            }
                            None
                        });
                    if let Some(obj) = root.as_object_mut() {
                        let active_ses_id = ses_for_caja
                            .as_ref()
                            .and_then(|s| s.get("id").and_then(|v| v.as_str()))
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty());
                        let (sal_ses, ent_ses, ab_ses, dev_ses) = {
                            let resolve_ses_metric = |map_key: &str| -> Option<f64> {
                                let map = obj.get(map_key).and_then(|v| v.as_object())?;
                                if let Some(ref sid) = active_ses_id {
                                    return Some(map.get(sid).and_then(|v| v.as_f64()).unwrap_or(0.0));
                                }
                                if !map.is_empty() {
                                    return Some(0.0);
                                }
                                None
                            };
                            (
                                resolve_ses_metric("salidasPorSesion"),
                                resolve_ses_metric("entradasPorSesion"),
                                resolve_ses_metric("abonosPorSesion"),
                                resolve_ses_metric("devolucionesPorSesion"),
                            )
                        };
                        let today_colombia = colombia_date_str_from_ms(now_millis());
                        let eff_req_fecha = requested_fecha
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty());
                        let ref_fecha = eff_req_fecha.unwrap_or(&today_colombia);
                        let ses_fecha = ses_for_caja
                            .as_ref()
                            .and_then(|s| s.get("fecha").and_then(|v| v.as_str()))
                            .map(|s| s.trim())
                            .unwrap_or("");
                        let ses_is_open = ses_for_caja
                            .as_ref()
                            .and_then(|s| s.get("estado").and_then(|v| v.as_str()))
                            == Some("ABIERTA");
                        let orphan_ses_for_caja = if ses_is_open
                            && !ses_fecha.is_empty()
                            && ses_fecha < ref_fecha
                            && eff_req_fecha != Some(ses_fecha)
                        {
                            ses_for_caja.clone()
                        } else {
                            None
                        };
                        if orphan_ses_for_caja.is_some() {
                            obj.insert("sesionActiva".to_string(), serde_json::Value::Null);
                            obj.insert(
                                "orphanSesionActiva".to_string(),
                                orphan_ses_for_caja.unwrap_or(serde_json::Value::Null),
                            );
                        } else {
                            obj.insert(
                                "sesionActiva".to_string(),
                                ses_for_caja.unwrap_or(serde_json::Value::Null),
                            );
                            obj.insert("orphanSesionActiva".to_string(), serde_json::Value::Null);
                        }
                        if let Some(v) = sal_ses {
                            obj.insert("salidasDiaCaja".to_string(), serde_json::json!(v));
                        } else if let Some(sal) = sal_for_caja {
                            obj.insert("salidasDiaCaja".to_string(), serde_json::json!(sal));
                        } else if obj
                            .get("salidasPorCaja")
                            .and_then(|v| v.as_object())
                            .map(|m| !m.is_empty())
                            .unwrap_or(false)
                        {
                            obj.insert("salidasDiaCaja".to_string(), serde_json::json!(0));
                        }
                        if let Some(v) = ent_ses {
                            obj.insert("entradasEfectivoHoy".to_string(), serde_json::json!(v));
                        }
                        if let Some(v) = ab_ses {
                            obj.insert("abonosEfectivoHoy".to_string(), serde_json::json!(v));
                        }
                        if let Some(v) = dev_ses {
                            obj.insert("devolucionesEfectivoHoy".to_string(), serde_json::json!(v));
                        }
                        let closed_fecha_for_caja = obj
                            .get("jornadaCerradaFechaPorCaja")
                            .and_then(|m| m.as_object())
                            .and_then(|map| {
                                if let Some(cid) = clean_id_opt {
                                    if let Some((_, v)) =
                                        map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cid))
                                    {
                                        return v.as_str().map(|s| s.trim().to_string());
                                    }
                                }
                                if let Some(ref sk) = matched_session_key {
                                    if let Some((_, v)) =
                                        map.iter().find(|(k, _)| k.eq_ignore_ascii_case(sk))
                                    {
                                        return v.as_str().map(|s| s.trim().to_string());
                                    }
                                }
                                if let Some(cname) = clean_caja_opt {
                                    if let Some((_, v)) =
                                        map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cname))
                                    {
                                        return v.as_str().map(|s| s.trim().to_string());
                                    }
                                }
                                None
                            });
                        let closed_matches_date = closed_for_caja.unwrap_or(false)
                            && match closed_fecha_for_caja {
                                Some(ref cf) if !cf.is_empty() => cf == ref_fecha,
                                _ => true,
                            };
                        if closed_for_caja.is_some() {
                            obj.insert(
                                "jornadaCerradaTotal".to_string(),
                                serde_json::json!(closed_matches_date),
                            );
                        } else if obj
                            .get("jornadaCerradaPorCaja")
                            .and_then(|v| v.as_object())
                            .map(|m| !m.is_empty())
                            .unwrap_or(false)
                        {
                            obj.insert("jornadaCerradaTotal".to_string(), serde_json::json!(false));
                        }
                    }
                }
                if lite_mode {
                    if let Some(obj) = root.as_object_mut() {
                        for heavy_key in [
                            "productos",
                            "categorias",
                            "zonas",
                            "clientes",
                            "creditosClientes",
                            "movimientosInventario",
                            "empresaConfig",
                            "insumos",
                            "subcategoriasPos",
                            "categoriasContables",
                            "conceptosGastoRecientes",
                            "categoriasGastoRecientes",
                        ] {
                            obj.remove(heavy_key);
                        }
                    }
                }
                if let Ok(out) = serde_json::to_string(&root) {
                    return out;
                }
            }
        }
        raw
    }

    fn stats(&self) -> (usize, u64) {
        let raw = self.read_raw_cached();
        let bytes = if let Some(ref db) = self.local_db {
            db.get_status().size_bytes
        } else {
            fs::metadata(&self.file_path).map(|m| m.len()).unwrap_or(raw.len() as u64)
        };
        let pending = serde_json::from_str::<serde_json::Value>(&raw)
            .ok()
            .and_then(|v| v.get("pendingOps").and_then(|p| p.as_array()).map(|a| a.len()))
            .unwrap_or(0);
        (pending, bytes)
    }

    fn prune_old_synced_orders_in_state(
        root: &mut serde_json::Value,
        pending_ops: &[serde_json::Value],
        id_map: &serde_json::Map<String, serde_json::Value>,
        active_fecha: &str,
    ) {
        let mut referenced_ids: HashSet<String> = HashSet::new();
        for op in pending_ops {
            for field in ["orden_id", "temp_orden_id", "orden_origen_id", "orden_destino_id"] {
                if let Some(raw_id) = op.get(field).and_then(|v| v.as_str()) {
                    let clean = raw_id.trim();
                    if !clean.is_empty() {
                        referenced_ids.insert(clean.to_string());
                        if let Some(mapped) = id_map.get(clean).and_then(|v| v.as_str()) {
                            let mapped_clean = mapped.trim();
                            if !mapped_clean.is_empty() {
                                referenced_ids.insert(mapped_clean.to_string());
                            }
                        }
                    }
                }
            }
        }

        if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
            ordenes.retain(|ord| {
                let estado = ord
                    .get("estado")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_ascii_uppercase();
                // Conservar siempre órdenes ABIERTA o PRECUENTA sin importar fecha
                if estado == "ABIERTA" || estado == "PRECUENTA" {
                    return true;
                }
                // Conservar cualquier orden referenciada en pendingOps
                let id = ord.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                if !id.is_empty() && referenced_ids.contains(id) {
                    return true;
                }
                // Conservar todas las órdenes de la fecha operativa actual (o sin fecha)
                let fecha = ord.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
                if fecha.is_empty() || fecha == active_fecha {
                    return true;
                }
                // Purgar del JSON en RAM únicamente FACTURADA o ANULADA de fechas pasadas no pendientes
                estado != "FACTURADA" && estado != "ANULADA"
            });
        }
    }

    fn effective_state_fingerprint(root: &serde_json::Value) -> String {
        let mut normalized = root.clone();
        if let Some(obj) = normalized.as_object_mut() {
            obj.remove("lanVersion");
            obj.remove("syncedAt");
            obj.remove("snapshot_fetched_at_ms");
        }
        normalized.to_string()
    }

    fn write_state(&self, content: &str) {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let existing_raw = self.read_raw_cached();
        let existing_root = serde_json::from_str::<serde_json::Value>(&existing_raw).ok();
        let prev_fingerprint = existing_root
            .as_ref()
            .map(Self::effective_state_fingerprint);

        if let Ok(mut next_root) = serde_json::from_str::<serde_json::Value>(content) {
            let mut preserved_ops: Vec<serde_json::Value> = Vec::new();
            let mut preserved_id_map = serde_json::Map::new();
            let mut next_ver: u64 = 1;
            let mut snapshot_fetched_at_ms: Option<u64> = None;

            if let Some(obj) = next_root.as_object_mut() {
                snapshot_fetched_at_ms = obj
                    .remove("snapshot_fetched_at_ms")
                    .and_then(|v| v.as_u64());
                if let Some(prev) = existing_root.as_ref().and_then(|v| v.as_object()) {
                    next_ver = prev.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
                    // Preservar pendingOps, pendingPeripheralSync, idMap y catálogos estáticos si el snapshot entrante (scope=live) los omite
                    let has_pending_peripheral_sync = prev
                        .get("pendingPeripheralSync")
                        .and_then(|v| v.as_array())
                        .map(|a| !a.is_empty())
                        .unwrap_or(false);
                    for key in [
                        "pendingOps",
                        "pendingPeripheralSync",
                        "idMap",
                        "productos",
                        "operarios",
                        "categorias",
                        "zonas",
                        "clientes",
                        "creditosClientes",
                        "movimientosInventario",
                        "salidasPorCaja",
                        "jornadaCerradaPorCaja",
                        "cajasCatalogo",
                        "cargos",
                        "dispositivos",
                        "empresaConfig",
                        "catalogVersion",
                        "insumos",
                        "subcategoriasPos",
                        "categoriasContables",
                        "conceptosGastoRecientes",
                        "categoriasGastoRecientes",
                    ] {
                        let protect_dirty_peripherals =
                            has_pending_peripheral_sync
                                && (key == "cajasCatalogo"
                                    || key == "dispositivos"
                                    || key == "pendingPeripheralSync");
                        let incoming_missing = !obj.contains_key(key) || obj.get(key).map(|v| v.is_null()).unwrap_or(true);
                        if protect_dirty_peripherals || incoming_missing {
                            if let Some(prev_val) = prev.get(key) {
                                obj.insert(key.to_string(), prev_val.clone());
                            }
                        }
                    }
                    if let Some(prev_ops) = prev.get("pendingOps").and_then(|v| v.as_array()) {
                        if !prev_ops.is_empty() {
                            preserved_ops = prev_ops.clone();
                            obj.insert("pendingOps".to_string(), serde_json::Value::Array(prev_ops.clone()));
                        }
                    }
                    if let Some(prev_map) = prev.get("idMap").and_then(|v| v.as_object()) {
                        preserved_id_map = prev_map.clone();
                    }
                }

                    // Sembrar movimientosEfectivoTurno confirmados desde nube para el turno activo antes del overlay
                    if let Some(active_ses_id) = obj
                        .get("sesionActiva")
                        .and_then(|s| s.get("id"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                    {
                        let active_caja_seed = obj
                            .get("sesionActiva")
                            .and_then(|s| s.get("caja_nombre"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("CAJA PRINCIPAL")
                            .to_string();
                        if let Some(cloud_flujo) = obj.get("flujoEfectivoDetallado").and_then(|v| v.as_array()).cloned() {
                            let mut seeded_movs: Vec<serde_json::Value> = Vec::new();
                            for (idx, row) in cloud_flujo.iter().enumerate() {
                                let mov_txt = row.get("movimiento").and_then(|v| v.as_str()).unwrap_or("").trim();
                                let monto_val = row.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                let is_base = mov_txt.to_lowercase().starts_with("base inicial");
                                let is_venta = mov_txt.to_lowercase().starts_with("venta ");
                                let is_abono = mov_txt.to_lowercase().starts_with("abono ");
                                let is_dev = mov_txt.to_lowercase().starts_with("devoluci");
                                if !is_base && !is_venta && !is_abono && !is_dev && monto_val.abs() > 0.0 {
                                    let row_sid = row
                                        .get("sesion_caja_id")
                                        .and_then(|v| v.as_str())
                                        .map(|s| s.trim())
                                        .filter(|s| !s.is_empty())
                                        .unwrap_or(&active_ses_id);
                                    if row_sid == active_ses_id {
                                        seeded_movs.push(serde_json::json!({
                                            "id": format!("cloud-flujo-{}-{}", active_ses_id, idx),
                                            "sesion_caja_id": active_ses_id,
                                            "caja_nombre": active_caja_seed,
                                            "tipo": if monto_val >= 0.0 { "ENTRADA" } else { "SALIDA" },
                                            "monto": monto_val,
                                            "movimiento": mov_txt,
                                            "hora": row.get("hora").and_then(|v| v.as_str()).unwrap_or(""),
                                            "ts": row.get("ts").and_then(|v| v.as_str()).unwrap_or(""),
                                            "flujo_seq": (idx as u64) + 1
                                        }));
                                    }
                                }
                            }
                            if !seeded_movs.is_empty() {
                                obj.insert("movimientosEfectivoTurno".to_string(), serde_json::Value::Array(seeded_movs));
                            }
                        }
                    }

                // Poblar sesionesPorCaja desde sesiones abiertas si no viene explícito
                let mut by_caja = obj
                    .get("sesionesPorCaja")
                    .and_then(|v| v.as_object())
                    .cloned()
                    .unwrap_or_default();
                if let Some(ses_arr) = obj.get("sesiones").and_then(|v| v.as_array()) {
                    for s in ses_arr {
                        if s.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA") {
                            if let Some(cn) = s.get("caja_nombre").and_then(|c| c.as_str()) {
                                let clean = cn.trim();
                                if !clean.is_empty() {
                                    by_caja.insert(clean.to_string(), s.clone());
                                }
                            }
                        }
                    }
                }
                obj.insert("sesionesPorCaja".to_string(), serde_json::Value::Object(by_caja));
                obj.insert("lanVersion".to_string(), serde_json::json!(next_ver));
                obj.insert("syncedAt".to_string(), serde_json::json!(now_millis().to_string()));
            }

            // Re-aplicar primero operaciones recién confirmadas (recently_acked_ops, TTL 12_000 ms)
            // para evitar que un snapshot Cloud atrasado resucite órdenes anuladas o ítems eliminados,
            // y luego re-aplicar las operaciones aún pendientes (pendingOps).
            let now_ms_u64 = now_millis() as u64;
            let active_recently_acked: Vec<serde_json::Value> = {
                if let Ok(mut ack_q) = self.recently_acked_ops.lock() {
                    ack_q.retain(|(acked_at, _)| {
                        now_ms_u64.saturating_sub(*acked_at) <= RECENTLY_ACKED_OPS_TTL_MS
                    });
                    ack_q
                        .iter()
                        .filter(|(acked_at, _)| {
                            snapshot_fetched_at_ms
                                .map(|fetched| fetched <= acked_at.saturating_add(2_000))
                                .unwrap_or(true)
                        })
                        .map(|(_, op)| op.clone())
                        .collect()
                } else {
                    Vec::new()
                }
            };

            if !active_recently_acked.is_empty() || !preserved_ops.is_empty() {
                let mut deleted_item_ids: HashSet<String> = HashSet::new();
                let mut deleted_group_instance_ids: HashSet<String> = HashSet::new();
                for op in active_recently_acked.iter().chain(preserved_ops.iter()) {
                    let act = op.get("action").and_then(|v| v.as_str()).unwrap_or("");
                    if act == "ANULAR_ITEM_ORDEN" || act == "ELIMINAR_ITEM_PENDIENTE" {
                        if let Some(id) = op.get("item_id").and_then(|v| v.as_str()) {
                            let clean = id.trim();
                            if !clean.is_empty() {
                                deleted_item_ids.insert(clean.to_string());
                                if let Some(mapped) = preserved_id_map.get(clean).and_then(|v| v.as_str()) {
                                    let mapped_clean = mapped.trim();
                                    if !mapped_clean.is_empty() {
                                        deleted_item_ids.insert(mapped_clean.to_string());
                                    }
                                }
                            }
                        }
                        if let Some(gid) = op.get("group_instance_id").and_then(|v| v.as_str()) {
                            let clean = gid.trim();
                            if !clean.is_empty() {
                                deleted_group_instance_ids.insert(clean.to_string());
                            }
                        }
                    }
                }
                for op in &active_recently_acked {
                    Self::apply_pending_overlay(
                        &mut next_root,
                        op,
                        &preserved_id_map,
                        &deleted_item_ids,
                        &deleted_group_instance_ids,
                    );
                }
                for op in &preserved_ops {
                    Self::apply_pending_overlay(
                        &mut next_root,
                        op,
                        &preserved_id_map,
                        &deleted_item_ids,
                        &deleted_group_instance_ids,
                    );
                }
            }

            let active_fecha = next_root
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| colombia_date_str_from_ms(now_millis()));
            Self::prune_old_synced_orders_in_state(
                &mut next_root,
                &preserved_ops,
                &preserved_id_map,
                &active_fecha,
            );

            // Cero ping-pong Cloud <-> LAN: si el estado efectivo no cambió, no incrementar lanVersion ni despertar Condvar.
            let next_fingerprint = Self::effective_state_fingerprint(&next_root);
            if let Some(ref prev_fp) = prev_fingerprint {
                if *prev_fp == next_fingerprint {
                    return;
                }
            }

            if let Ok(merged) = serde_json::to_string(&next_root) {
                self.write_atomic(&merged);
                return;
            }
        }
        self.write_atomic(content);
    }

    fn is_valid_uuid_v4(s: &str) -> bool {
        let trimmed = s.trim();
        let bytes = trimmed.as_bytes();
        if bytes.len() != 36 {
            return false;
        }
        for (i, b) in bytes.iter().enumerate() {
            if i == 8 || i == 13 || i == 18 || i == 23 {
                if *b != b'-' {
                    return false;
                }
            } else if !b.is_ascii_hexdigit() {
                return false;
            }
        }
        true
    }

    fn item_requires_comanda(
        item: &serde_json::Value,
        productos: &[serde_json::Value],
        categorias: &[serde_json::Value],
    ) -> bool {
        if let Some(comps) = item.get("componentes_compuesto").and_then(|v| v.as_array()) {
            let mut has_menu_llevar = false;
            let mut has_menu_kitchen = false;
            for c in comps {
                let grupo = c
                    .get("grupo")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase();
                let opcion = c
                    .get("opcion")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase();
                if grupo == "MENU_ROL" {
                    if opcion == "LLEVAR" {
                        has_menu_llevar = true;
                    } else if opcion == "PRINCIPIO" || opcion == "SOPA" {
                        has_menu_kitchen = true;
                    }
                }
            }
            if has_menu_llevar {
                return false;
            }
            if has_menu_kitchen {
                return true;
            }
        }

        let prod_id = item
            .get("producto_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let prod_code = item
            .get("codigo_producto")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if !prod_id.is_empty() || !prod_code.is_empty() {
            if let Some(prod) = productos.iter().find(|p| {
                (!prod_id.is_empty() && p.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == prod_id)
                    || (!prod_code.is_empty()
                        && p.get("codigo").and_then(|v| v.as_str()).unwrap_or("").trim() == prod_code)
            }) {
                if let Some(req) = prod.get("requiere_comanda").and_then(|v| v.as_bool()) {
                    return req;
                }
            }
        }

        let cat_norm = item
            .get("categoria")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_uppercase();
        if !cat_norm.is_empty() {
            if let Some(cat) = categorias.iter().find(|c| {
                c.get("nombre")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase()
                    == cat_norm
            }) {
                if let Some(req) = cat.get("requiere_comanda").and_then(|v| v.as_bool()) {
                    return req;
                }
            }
            if matches!(cat_norm.as_str(), "BEBIDAS" | "DESECHABLES" | "INSUMOS") {
                return false;
            }
        }
        true
    }

    fn item_group_instance_id(item: &serde_json::Value) -> Option<String> {
        if let Some(direct) = item.get("group_instance_id").and_then(|v| v.as_str()) {
            let clean = direct.trim();
            if !clean.is_empty() {
                return Some(clean.to_string());
            }
        }
        if let Some(comps) = item.get("componentes_compuesto").and_then(|v| v.as_array()) {
            for c in comps {
                let grupo = c.get("grupo").and_then(|v| v.as_str()).unwrap_or("").trim();
                if grupo == "__GROUP_META__" {
                    if let Some(gid) = c.get("group_instance_id").and_then(|v| v.as_str()) {
                        let clean = gid.trim();
                        if !clean.is_empty() {
                            return Some(clean.to_string());
                        }
                    }
                    if let Some(opcion_str) = c.get("opcion").and_then(|v| v.as_str()) {
                        if let Ok(meta) = serde_json::from_str::<serde_json::Value>(opcion_str) {
                            if let Some(gid) = meta.get("group_instance_id").and_then(|v| v.as_str()) {
                                let clean = gid.trim();
                                if !clean.is_empty() {
                                    return Some(clean.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }

    fn normalize_phone_digits(raw: &str) -> String {
        raw.chars().filter(|c| c.is_ascii_digit()).collect()
    }

    fn cliente_saldo_on_root(
        root: &serde_json::Value,
        cliente_id: &str,
        nombre: &str,
        tel_norm: &str,
    ) -> f64 {
        let id_clean = cliente_id.trim();
        let nom_clean = nombre.trim().to_lowercase();
        let mut saldo = 0.0_f64;

        if let Some(arr) = root.get("creditosClientes").and_then(|v| v.as_array()) {
            for c in arr {
                let c_id = c
                    .get("cliente_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let c_nom = c
                    .get("cliente_nombre")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                let c_tel = Self::normalize_phone_digits(
                    c.get("cliente_telefono").and_then(|v| v.as_str()).unwrap_or(""),
                );
                let matched = (!id_clean.is_empty() && !c_id.is_empty() && c_id == id_clean)
                    || (tel_norm.len() >= 7 && c_tel == tel_norm)
                    || (!nom_clean.is_empty() && c_nom == nom_clean);
                if matched {
                    let s = c.get("saldo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if s > 0.0 {
                        saldo += s;
                    }
                }
            }
        }
        saldo
    }

    fn cliente_has_history_on_root(
        root: &serde_json::Value,
        cliente_id: &str,
        nombre: &str,
        tel_norm: &str,
    ) -> bool {
        let id_clean = cliente_id.trim();
        let nom_clean = nombre.trim().to_lowercase();
        if let Some(arr) = root.get("creditosClientes").and_then(|v| v.as_array()) {
            for c in arr {
                let c_id = c
                    .get("cliente_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let c_nom = c
                    .get("cliente_nombre")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                let c_tel = Self::normalize_phone_digits(
                    c.get("cliente_telefono").and_then(|v| v.as_str()).unwrap_or(""),
                );
                if (!id_clean.is_empty() && !c_id.is_empty() && c_id == id_clean)
                    || (tel_norm.len() >= 7 && c_tel == tel_norm)
                    || (!nom_clean.is_empty() && c_nom == nom_clean)
                {
                    return true;
                }
            }
        }
        if let Some(ords) = root.get("ordenes").and_then(|v| v.as_array()) {
            for o in ords {
                let o_id = o
                    .get("cliente_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !id_clean.is_empty() && !o_id.is_empty() && o_id == id_clean {
                    return true;
                }
            }
        }
        false
    }

    fn normalize_insumo_name(raw: &str) -> String {
        let mut out = String::with_capacity(raw.len());
        let mut prev_space = true;
        for ch in raw.trim().to_lowercase().chars() {
            let mapped = match ch {
                'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
                'é' | 'è' | 'ë' | 'ê' => 'e',
                'í' | 'ì' | 'ï' | 'î' => 'i',
                'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
                'ú' | 'ù' | 'ü' | 'û' => 'u',
                'ñ' => 'n',
                _ => ch,
            };
            if mapped.is_whitespace() {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
            } else {
                out.push(mapped);
                prev_space = false;
            }
        }
        out.trim().to_string()
    }

    fn apply_insumo_action_on_root(
        root: &mut serde_json::Value,
        op: &serde_json::Value,
        ts_ms: u128,
        strict_validate: bool,
    ) -> Result<serde_json::Value, (String, String)> {
        let nombre = op
            .get("nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if nombre.is_empty() {
            return Err((
                "VALIDATION_ERROR".to_string(),
                "El nombre del insumo es obligatorio.".to_string(),
            ));
        }
        let nombre_norm = Self::normalize_insumo_name(&nombre);
        let req_id = op
            .get("id")
            .or_else(|| op.get("insumo_id"))
            .or_else(|| op.get("temp_insumo_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let insumo_id = if is_valid_uuid_v4(req_id) {
            req_id.to_lowercase()
        } else if !req_id.is_empty() && !strict_validate {
            req_id.to_string()
        } else {
            generate_uuid_v4()
        };

        if let Some(arr) = root.get("insumos").and_then(|v| v.as_array()) {
            // 1) Idempotencia por ID
            if let Some(existing_by_id) = arr.iter().find(|it| {
                it.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == insumo_id
            }) {
                return Ok(existing_by_id.clone());
            }
            // 2) Deduplicación por nombre normalizado (sin tildes/mayúsculas)
            if let Some(existing_by_name) = arr.iter().find(|it| {
                let activo = it.get("activo").and_then(|v| v.as_bool()).unwrap_or(true);
                if !activo {
                    return false;
                }
                let cand = it
                    .get("nombre_normalizado")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| it.get("nombre").and_then(|v| v.as_str()).unwrap_or(""));
                !nombre_norm.is_empty() && Self::normalize_insumo_name(cand) == nombre_norm
            }) {
                return Ok(existing_by_name.clone());
            }
        }

        let unidad_medida = op
            .get("unidad_medida")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("Und")
            .to_string();
        let categoria = op
            .get("categoria")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("Otros Insumos")
            .to_string();
        let costo_unitario = op
            .get("costo_unitario_kg")
            .and_then(|v| v.as_f64())
            .map(|n| n.round().max(0.0))
            .unwrap_or(0.0);
        let codigo = op
            .get("codigo")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                let s = ts_ms.to_string();
                let tail = if s.len() > 6 { &s[s.len() - 6..] } else { &s };
                format!("INS-{}", tail)
            });

        let new_insumo = serde_json::json!({
            "id": insumo_id,
            "codigo": codigo,
            "nombre": nombre,
            "nombre_normalizado": nombre_norm,
            "categoria": categoria,
            "categoria_contable_id": op.get("categoria_contable_id").cloned().unwrap_or(serde_json::Value::Null),
            "subcategoria_id": op.get("subcategoria_id").cloned().unwrap_or(serde_json::Value::Null),
            "subcategoria_concepto": op.get("subcategoria_concepto").cloned().unwrap_or(serde_json::Value::Null),
            "unidad_medida": unidad_medida,
            "costo_unitario_base": costo_unitario,
            "costo_unitario_kg": costo_unitario,
            "ultimo_costo_compra": costo_unitario,
            "activo": true,
        });

        if let Some(obj) = root.as_object_mut() {
            let arr = obj
                .entry("insumos".to_string())
                .or_insert_with(|| serde_json::json!([]))
                .as_array_mut();
            if let Some(list) = arr {
                list.push(new_insumo.clone());
            }
        }
        Ok(new_insumo)
    }

    fn apply_cliente_action_on_root(
        root: &mut serde_json::Value,
        action: &str,
        op: &serde_json::Value,
        ts_ms: u128,
        strict_validate: bool,
    ) -> Result<Option<serde_json::Value>, (String, String)> {
        let iso_now = iso_utc_from_ms(ts_ms);
        if action == "CREAR_CLIENTE_POS" {
            let nombre = op
                .get("nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let telefono = op
                .get("telefono")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let tel_norm = Self::normalize_phone_digits(&telefono);
            if nombre.chars().count() < 2 {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "El nombre del cliente es obligatorio (mínimo 2 caracteres).".to_string(),
                ));
            }
            if tel_norm.len() < 7 {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "El teléfono del cliente es obligatorio (mínimo 7 dígitos).".to_string(),
                ));
            }

            let req_id = op
                .get("id")
                .or_else(|| op.get("cliente_id"))
                .or_else(|| op.get("temp_cliente_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let cli_id = if is_valid_uuid_v4(req_id) {
                req_id.to_lowercase()
            } else if !req_id.is_empty() && !strict_validate {
                req_id.to_string()
            } else {
                generate_uuid_v4()
            };

            let direccion = op
                .get("direccion")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let barrio = op
                .get("barrio")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let notas = op
                .get("notas")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let etiqueta = op
                .get("etiqueta")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("POS")
                .to_string();

            if let Some(arr) = root.get("clientes").and_then(|v| v.as_array()) {
                // Idempotencia por ID
                if let Some(existing_by_id) = arr
                    .iter()
                    .find(|c| c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == cli_id)
                {
                    return Ok(Some(existing_by_id.clone()));
                }
                // Duplicado por teléfono normalizado
                if let Some(dup) = arr.iter().find(|c| {
                    let cand = c
                        .get("telefono_normalizado")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| {
                            c.get("telefono").and_then(|v| v.as_str()).unwrap_or("")
                        });
                    let cand_digits = Self::normalize_phone_digits(cand);
                    cand_digits.len() >= 7 && cand_digits == tel_norm
                }) {
                    let dup_name = dup
                        .get("nombre")
                        .and_then(|v| v.as_str())
                        .unwrap_or("otro cliente");
                    if strict_validate {
                        return Err((
                            "DUPLICATE_PHONE".to_string(),
                            format!(
                                "El teléfono {} ya está registrado para \"{}\".",
                                telefono, dup_name
                            ),
                        ));
                    }
                    return Ok(Some(dup.clone()));
                }
            }

            let new_cli = serde_json::json!({
                "id": cli_id,
                "nombre": nombre,
                "telefono": telefono,
                "telefono_normalizado": tel_norm,
                "direccion": direccion,
                "barrio": barrio,
                "notas": notas,
                "etiqueta": etiqueta,
                "activo": true,
                "total_pedidos": 0,
                "total_comprado": 0,
                "ultima_compra_at": serde_json::Value::Null,
                "updated_at": iso_now,
            });
            if let Some(obj) = root.as_object_mut() {
                let arr = obj
                    .entry("clientes".to_string())
                    .or_insert_with(|| serde_json::json!([]))
                    .as_array_mut();
                if let Some(list) = arr {
                    list.push(new_cli.clone());
                }
            }
            return Ok(Some(new_cli));
        }

        if action == "ACTUALIZAR_CLIENTE_POS" {
            let target_id = op
                .get("id")
                .or_else(|| op.get("cliente_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if target_id.is_empty() {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "Falta id del cliente.".to_string(),
                ));
            }
            let current_opt = root
                .get("clientes")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter().find(|c| {
                        c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == target_id
                    })
                })
                .cloned();
            let Some(current) = current_opt else {
                if strict_validate {
                    return Err((
                        "NOT_FOUND".to_string(),
                        "Cliente no encontrado.".to_string(),
                    ));
                }
                return Ok(None);
            };

            let cur_nombre = current.get("nombre").and_then(|v| v.as_str()).unwrap_or("");
            let cur_tel = current.get("telefono").and_then(|v| v.as_str()).unwrap_or("");
            let cur_dir = current.get("direccion").and_then(|v| v.as_str()).unwrap_or("");
            let cur_barrio = current.get("barrio").and_then(|v| v.as_str()).unwrap_or("");
            let cur_notas = current.get("notas").and_then(|v| v.as_str()).unwrap_or("");
            let cur_activo = current.get("activo").and_then(|v| v.as_bool()).unwrap_or(true);

            let nombre = op
                .get("nombre")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| cur_nombre.to_string());
            let telefono = op
                .get("telefono")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| cur_tel.to_string());
            let tel_norm = Self::normalize_phone_digits(&telefono);
            if nombre.chars().count() < 2 {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "El nombre del cliente es obligatorio (mínimo 2 caracteres).".to_string(),
                ));
            }
            if tel_norm.len() < 7 {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "El teléfono del cliente es obligatorio (mínimo 7 dígitos).".to_string(),
                ));
            }

            if let Some(arr) = root.get("clientes").and_then(|v| v.as_array()) {
                if let Some(dup) = arr.iter().find(|c| {
                    let cid = c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if cid == target_id {
                        return false;
                    }
                    let cand = c
                        .get("telefono_normalizado")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| {
                            c.get("telefono").and_then(|v| v.as_str()).unwrap_or("")
                        });
                    let cand_digits = Self::normalize_phone_digits(cand);
                    cand_digits.len() >= 7 && cand_digits == tel_norm
                }) {
                    let dup_name = dup
                        .get("nombre")
                        .and_then(|v| v.as_str())
                        .unwrap_or("otro cliente");
                    if strict_validate {
                        return Err((
                            "DUPLICATE_PHONE".to_string(),
                            format!(
                                "El teléfono {} ya está registrado para \"{}\".",
                                telefono, dup_name
                            ),
                        ));
                    }
                }
            }

            let next_activo = op.get("activo").and_then(|v| v.as_bool()).unwrap_or(cur_activo);
            if !next_activo && cur_activo && strict_validate {
                let saldo = Self::cliente_saldo_on_root(
                    root,
                    target_id,
                    cur_nombre,
                    &Self::normalize_phone_digits(cur_tel),
                );
                if saldo > 0.0 {
                    return Err((
                        "PENDING_CREDIT_BALANCE".to_string(),
                        "No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera".to_string(),
                    ));
                }
            }

            let direccion = op
                .get("direccion")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| cur_dir.to_string());
            let barrio = op
                .get("barrio")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| cur_barrio.to_string());
            let notas = op
                .get("notas")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| cur_notas.to_string());

            let mut updated_val = None;
            if let Some(arr) = root.get_mut("clientes").and_then(|v| v.as_array_mut()) {
                if let Some(c_obj) = arr
                    .iter_mut()
                    .find(|c| c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == target_id)
                    .and_then(|v| v.as_object_mut())
                {
                    c_obj.insert("nombre".to_string(), serde_json::json!(nombre));
                    c_obj.insert("telefono".to_string(), serde_json::json!(telefono));
                    c_obj.insert("telefono_normalizado".to_string(), serde_json::json!(tel_norm));
                    c_obj.insert("direccion".to_string(), serde_json::json!(direccion));
                    c_obj.insert("barrio".to_string(), serde_json::json!(barrio));
                    c_obj.insert("notas".to_string(), serde_json::json!(notas));
                    c_obj.insert("activo".to_string(), serde_json::json!(next_activo));
                    c_obj.insert("updated_at".to_string(), serde_json::json!(iso_now));
                    updated_val = Some(serde_json::Value::Object(c_obj.clone()));
                }
            }
            return Ok(updated_val);
        }

        if action == "ELIMINAR_CLIENTE_POS" {
            let target_id = op
                .get("id")
                .or_else(|| op.get("cliente_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if target_id.is_empty() {
                return Err((
                    "VALIDATION_ERROR".to_string(),
                    "Falta id del cliente.".to_string(),
                ));
            }
            let current_opt = root
                .get("clientes")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter().find(|c| {
                        c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == target_id
                    })
                })
                .cloned();
            let Some(current) = current_opt else {
                return Ok(None);
            };

            let cur_nombre = current.get("nombre").and_then(|v| v.as_str()).unwrap_or("");
            let cur_tel = current.get("telefono").and_then(|v| v.as_str()).unwrap_or("");
            let cur_tel_norm = Self::normalize_phone_digits(
                current
                    .get("telefono_normalizado")
                    .and_then(|v| v.as_str())
                    .unwrap_or(cur_tel),
            );
            let saldo = Self::cliente_saldo_on_root(root, target_id, cur_nombre, &cur_tel_norm);
            if saldo > 0.0 && strict_validate {
                return Err((
                    "PENDING_CREDIT_BALANCE".to_string(),
                    "No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera".to_string(),
                ));
            }

            let has_history = Self::cliente_has_history_on_root(root, target_id, cur_nombre, &cur_tel_norm);
            if has_history {
                let mut soft_val = None;
                if let Some(arr) = root.get_mut("clientes").and_then(|v| v.as_array_mut()) {
                    if let Some(c_obj) = arr
                        .iter_mut()
                        .find(|c| c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() == target_id)
                        .and_then(|v| v.as_object_mut())
                    {
                        c_obj.insert("activo".to_string(), serde_json::json!(false));
                        c_obj.insert("updated_at".to_string(), serde_json::json!(iso_now));
                        soft_val = Some(serde_json::Value::Object(c_obj.clone()));
                    }
                }
                return Ok(soft_val);
            }

            if let Some(arr) = root.get_mut("clientes").and_then(|v| v.as_array_mut()) {
                arr.retain(|c| c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim() != target_id);
            }
            return Ok(None);
        }

        Ok(None)
    }

    fn apply_pending_overlay(
        root: &mut serde_json::Value,
        raw_op: &serde_json::Value,
        id_map: &serde_json::Map<String, serde_json::Value>,
        deleted_item_ids: &HashSet<String>,
        deleted_group_instance_ids: &HashSet<String>,
    ) {
        let action = raw_op.get("action").and_then(|v| v.as_str()).unwrap_or("");
        if action.is_empty() {
            return;
        }
        let resolve_id = |raw: &str| -> String {
            id_map
                .get(raw)
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| raw.to_string())
        };

        if action == "VINCULAR_TERMINAL_LAN" {
            let caja_id = raw_op.get("caja_id").and_then(|v| v.as_str()).unwrap_or("");
            let dev_id = raw_op.get("device_id").and_then(|v| v.as_str()).unwrap_or("");
            let ip_local = raw_op.get("ip_local").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(arr) = root.get_mut("cajasCatalogo").and_then(|v| v.as_array_mut()) {
                for c in arr.iter_mut() {
                    if c.get("id").and_then(|v| v.as_str()).unwrap_or("") == caja_id {
                        if let Some(co) = c.as_object_mut() {
                            co.insert("device_id".to_string(), serde_json::json!(dev_id));
                            co.insert("ip_local".to_string(), serde_json::json!(ip_local));
                            co.insert("vinculada".to_string(), serde_json::json!(true));
                        }
                    }
                }
            }
            return;
        }

        if matches!(
            action,
            "CREAR_CLIENTE_POS" | "ACTUALIZAR_CLIENTE_POS" | "ELIMINAR_CLIENTE_POS"
        ) {
            let ts_op = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|n| n as u128)
                .unwrap_or_else(now_millis);
            let _ = Self::apply_cliente_action_on_root(root, action, raw_op, ts_op, false);
            return;
        }

        if action == "CREAR_INSUMO_RAPIDO_POS" {
            let ts_op = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|n| n as u128)
                .unwrap_or_else(now_millis);
            let _ = Self::apply_insumo_action_on_root(root, raw_op, ts_op, false);
            return;
        }

        if action == "ABRIR_O_AGREGAR_ORDEN" {
            let temp_id = raw_op.get("temp_orden_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let raw_ord_id = raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let target_id = if !raw_ord_id.is_empty() {
                resolve_id(raw_ord_id)
            } else if !temp_id.is_empty() {
                resolve_id(temp_id)
            } else {
                String::new()
            };
            if target_id.is_empty() {
                return;
            }
            let already_exists = root
                .get("ordenes")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().any(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == target_id))
                .unwrap_or(false);
            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if already_exists {
                if let Some(raw_items) = raw_op.get("items").and_then(|v| v.as_array()) {
                    if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                        if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == target_id) {
                            let mut changed = false;
                            if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                                for incoming in raw_items {
                                    let inc_id = incoming.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                                    let inc_gid = Self::item_group_instance_id(incoming);
                                    let is_deleted_by_id = !inc_id.is_empty()
                                        && (deleted_item_ids.contains(inc_id)
                                            || deleted_item_ids.contains(&resolve_id(inc_id)));
                                    let is_deleted_by_gid = inc_gid
                                        .as_deref()
                                        .map(|g| deleted_group_instance_ids.contains(g))
                                        .unwrap_or(false);
                                    if is_deleted_by_id || is_deleted_by_gid {
                                        continue;
                                    }
                                    if !inc_id.is_empty() && !items.iter().any(|x| x.get("id").and_then(|v| v.as_str()).unwrap_or("") == inc_id) {
                                        let mut item_val = incoming.clone();
                                        let tarifa = Self::resolve_item_tarifa(&productos_snap, &item_val);
                                        if let Some(obj) = item_val.as_object_mut() {
                                            let sub = obj.get("subtotal").and_then(|v| v.as_f64()).unwrap_or_else(|| {
                                                let c = obj.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                                let p = obj.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                                (c * p).round()
                                            });
                                            obj.insert("subtotal".to_string(), serde_json::json!(sub));
                                            obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                                            obj.insert("impuesto_valor".to_string(), serde_json::json!(Self::compute_included_tax(sub, tarifa)));
                                            if !obj.contains_key("estado_comanda") {
                                                obj.insert("estado_comanda".to_string(), serde_json::json!("PENDIENTE"));
                                            }
                                        }
                                        items.push(item_val);
                                        changed = true;
                                    }
                                }
                            }
                            if changed {
                                Self::recalculate_order_totals_with_tax(ord);
                            }
                        }
                    }
                }
                return;
            }
            if !already_exists && !id_map.contains_key(&target_id) && (!temp_id.is_empty() || Self::is_valid_uuid_v4(raw_ord_id)) {
                let mesa_num = raw_op.get("mesa_numero").and_then(|v| v.as_i64());
                let canal = raw_op.get("canal_venta").and_then(|v| v.as_str()).unwrap_or("SALON_MESA");
                let mut items: Vec<serde_json::Value> = raw_op
                    .get("items")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|incoming| {
                        let inc_id = incoming.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                        let inc_gid = Self::item_group_instance_id(incoming);
                        let is_deleted_by_id = !inc_id.is_empty()
                            && (deleted_item_ids.contains(inc_id)
                                || deleted_item_ids.contains(&resolve_id(inc_id)));
                        let is_deleted_by_gid = inc_gid
                            .as_deref()
                            .map(|g| deleted_group_instance_ids.contains(g))
                            .unwrap_or(false);
                        !(is_deleted_by_id || is_deleted_by_gid)
                    })
                    .collect();
                for it in items.iter_mut() {
                    let tarifa = Self::resolve_item_tarifa(&productos_snap, it);
                    if let Some(obj) = it.as_object_mut() {
                        let sub = obj.get("subtotal").and_then(|v| v.as_f64()).unwrap_or_else(|| {
                            let c = obj.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                            let p = obj.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            (c * p).round()
                        });
                        obj.insert("subtotal".to_string(), serde_json::json!(sub));
                        obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                        obj.insert("impuesto_valor".to_string(), serde_json::json!(Self::compute_included_tax(sub, tarifa)));
                        if !obj.contains_key("estado_comanda") {
                            obj.insert("estado_comanda".to_string(), serde_json::json!("PENDIENTE"));
                        }
                    }
                }
                let dom = raw_op.get("costo_domicilio").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
                let owner_name = raw_op
                    .get("mesero_nombre")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        raw_op
                            .get("creado_por_usuario")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty())
                    })
                    .or_else(|| {
                        raw_op
                            .get("cajero_nombre")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty())
                    })
                    .map(|s| s.to_string());
                let ord_fecha = raw_op
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| colombia_date_str_from_ms(now_millis()));
                let ord_created_at = raw_op
                    .get("client_created_at")
                    .or_else(|| raw_op.get("created_at"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| iso_utc_from_ms(now_millis()));
                let ord_caja_nombre = raw_op
                    .get("caja_nombre")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| "Caja 1".to_string());
                let ord_creado_por = raw_op
                    .get("creado_por_usuario")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or_else(|| owner_name.clone());
                let ord_caja_id = raw_op
                    .get("caja_id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| serde_json::Value::String(s.to_string()))
                    .unwrap_or(serde_json::Value::Null);
                let ord_comandera_id = raw_op
                    .get("comandera_origen_id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| serde_json::Value::String(s.to_string()))
                    .unwrap_or(serde_json::Value::Null);
                let ord_comandera_nombre = raw_op
                    .get("comandera_origen_nombre")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| serde_json::Value::String(s.to_string()))
                    .unwrap_or(serde_json::Value::Null);
                let mut new_ord = serde_json::json!({
                    "id": target_id,
                    "consecutivo": "OFF-PEND",
                    "fecha": ord_fecha,
                    "created_at": ord_created_at,
                    "caja_id": ord_caja_id,
                    "caja_nombre": ord_caja_nombre,
                    "comandera_origen_id": ord_comandera_id,
                    "comandera_origen_nombre": ord_comandera_nombre,
                    "canal_venta": canal,
                    "mesa_numero": mesa_num,
                    "mesero_nombre": owner_name.clone().map(serde_json::Value::String).unwrap_or(serde_json::Value::Null),
                    "creado_por_usuario": ord_creado_por.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null),
                    "costo_domicilio": dom,
                    "estado": "ABIERTA",
                    "subtotal_bruto": 0,
                    "impoconsumo": 0,
                    "gran_total": 0,
                    "descuento": 0,
                    "propina": 0,
                    "items": items,
                    "pagos_detalle": []
                });
                Self::recalculate_order_totals_with_tax(&mut new_ord);
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    ordenes.insert(0, new_ord);
                }
                if let Some(m_num) = mesa_num {
                    if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                        for m in mesas.iter_mut() {
                            if m.get("numero").and_then(|n| n.as_i64()) == Some(m_num) {
                                if let Some(mo) = m.as_object_mut() {
                                    mo.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                                    mo.insert("orden_activa_id".to_string(), serde_json::json!(target_id));
                                    if let Some(ref ow) = owner_name {
                                        mo.insert("mesero_actual".to_string(), serde_json::json!(ow));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            return;
        }

        if action == "FACTURAR_SUBCUENTA_ORDEN" {
            let overlay_caja_for_ord = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim()
                .to_string();
            let fecha_op = raw_op
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| colombia_date_str_from_ms(now_millis()));
            let iso_now = raw_op
                .get("pagado_at")
                .or_else(|| raw_op.get("client_created_at"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| iso_utc_from_ms(now_millis()));
            let mut op_resolved = raw_op.clone();
            if let Some(obj) = op_resolved.as_object_mut() {
                let raw_orig = obj
                    .get("orden_origen_id")
                    .or_else(|| obj.get("orden_id"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if !raw_orig.is_empty() {
                    obj.insert("orden_origen_id".to_string(), serde_json::json!(resolve_id(&raw_orig)));
                }
                if let Some(sub_id) = obj.get("sub_orden_id").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                    obj.insert("sub_orden_id".to_string(), serde_json::json!(resolve_id(&sub_id)));
                }
            }
            let cons_hint = op_resolved
                .get("consecutivo_offline")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let _ = Self::apply_facturar_subcuenta_on_root(
                root,
                &op_resolved,
                &overlay_caja_for_ord,
                &fecha_op,
                &iso_now,
                cons_hint.as_deref(),
                now_millis() as u64,
                true,
            );
            return;
        }

        if action == "FACTURAR_ORDEN"
            || action == "ANULAR_ORDEN_COMPLETA"
            || action == "ANULAR_ORDEN"
            || action == "ANULAR_TICKET_FACTURADO"
        {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            if ord_id.is_empty() {
                return;
            }
            let overlay_caja_for_ord = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim()
                .to_string();
            let resolved_ses_for_ord =
                Self::resolve_active_session_id_for_caja(root, &overlay_caja_for_ord, raw_op);
            let alias_map_snap = root
                .get("localSessionAliasMap")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let next_estado = if action == "FACTURAR_ORDEN" { "FACTURADA" } else { "ANULADA" };
            let mut mesa_free: Option<i64> = None;
            let mut mesas_unidas_free: Vec<i64> = Vec::new();
            let mut consumo_interno_entry: Option<serde_json::Value> = None;
            let mut credito_cargo_entry: Option<serde_json::Value> = None;
            let mut anulacion_ord_evt: Option<(String, Option<i64>, String, f64)> = None;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    mesa_free = ord.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(arr) = ord.get("mesas_unidas").and_then(|v| v.as_array()) {
                        mesas_unidas_free = arr.iter().filter_map(|x| x.as_i64()).collect();
                    }
                    if action == "ANULAR_ORDEN_COMPLETA" {
                        let cmd_names: Vec<String> = ord
                            .get("items")
                            .and_then(|v| v.as_array())
                            .map(|items| {
                                items
                                    .iter()
                                    .filter(|it| {
                                        let ec = it
                                            .get("estado_comanda")
                                            .and_then(|s| s.as_str())
                                            .unwrap_or("PENDIENTE")
                                            .to_uppercase();
                                        ec == "COMANDADO" || ec == "ENTREGADO" || it.get("comandado_at").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
                                    })
                                    .map(|it| {
                                        let q = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                        let n = it.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto");
                                        format!("{}x {}", q, n)
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        if !cmd_names.is_empty() {
                            let cons = ord.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            let total = ord.get("gran_total").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            anulacion_ord_evt = Some((cons, mesa_free, cmd_names.join(", "), total));
                        }
                    }
                    if action == "FACTURAR_ORDEN" {
                        if let Some(items) = ord.get_mut("items").and_then(|v| v.as_array_mut()) {
                            for it in items.iter_mut() {
                                if it.get("estado_comanda").and_then(|s| s.as_str()) == Some("PENDIENTE") {
                                    if let Some(it_obj) = it.as_object_mut() {
                                        it_obj.insert("estado_comanda".to_string(), serde_json::json!("ENTREGADO"));
                                    }
                                }
                            }
                        }
                    }
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!(next_estado));
                        if action == "FACTURAR_ORDEN" {
                            let is_dom = o_obj
                                .get("canal_venta")
                                .and_then(|v| v.as_str())
                                == Some("DOMICILIO")
                                || o_obj
                                    .get("estado_domicilio")
                                    .and_then(|v| v.as_str())
                                    == Some("EN_DOMICILIO_POR_COBRAR");
                            if is_dom {
                                o_obj.insert(
                                    "estado_domicilio".to_string(),
                                    serde_json::json!("ENTREGADO"),
                                );
                            }
                            if let Some(co) = raw_op.get("consecutivo_offline").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                                o_obj.insert("consecutivo_offline".to_string(), serde_json::json!(co));
                                let cur_cons = o_obj.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("");
                                if !cur_cons.starts_with("POS-") && !cur_cons.starts_with("OFF-") {
                                    o_obj.insert("consecutivo".to_string(), serde_json::json!(co));
                                }
                            }
                            for field in [
                                "sesion_caja_id",
                                "caja_id",
                                "caja_nombre",
                                "cajero_nombre",
                                "fecha",
                                "cliente_id",
                                "cliente_nombre",
                                "cliente_telefono",
                                "area_consumo",
                                "pagos_detalle",
                                "metodo_pago",
                                "pago_efectivo",
                                "pago_datafono",
                                "pago_transferencia",
                                "pago_credito",
                                "efectivo_recibido",
                                "cambio_entregado",
                                "propina",
                                "descuento",
                            ] {
                                if let Some(val) = raw_op.get(field).cloned() {
                                    o_obj.insert(field.to_string(), val);
                                }
                            }
                            let cur_ord_ses = o_obj
                                .get("sesion_caja_id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            let canonical_ses = if !cur_ord_ses.is_empty() {
                                alias_map_snap
                                    .get(&cur_ord_ses)
                                    .and_then(|v| v.as_str())
                                    .map(|s| s.trim().to_string())
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or(cur_ord_ses)
                            } else {
                                resolved_ses_for_ord.clone()
                            };
                            if !canonical_ses.is_empty() {
                                o_obj.insert("sesion_caja_id".to_string(), serde_json::json!(canonical_ses));
                            }
                            if !o_obj.contains_key("flujo_seq") {
                                o_obj.insert("flujo_seq".to_string(), serde_json::json!(next_off_seq()));
                            }
                            let ts_iso = raw_op
                                .get("pagado_at")
                                .or_else(|| raw_op.get("client_created_at"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| iso_utc_from_ms(now_millis()));
                            o_obj.insert("pagado_at".to_string(), serde_json::json!(ts_iso.clone()));
                            o_obj.insert("closed_at".to_string(), serde_json::json!(ts_iso));
                            if o_obj.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                                o_obj.insert("propina".to_string(), serde_json::json!(0));
                                o_obj.insert("descuento".to_string(), serde_json::json!(0));
                            }
                        }
                    }
                    if action == "FACTURAR_ORDEN" {
                        Self::recalculate_order_totals_with_tax(ord);
                        if ord.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                            consumo_interno_entry = Some(ord.clone());
                        } else if ord.get("pago_credito").and_then(|v| v.as_f64()).unwrap_or(0.0) > 0.0 {
                            credito_cargo_entry = Some(ord.clone());
                        }
                    }
                }
            }
            if let Some(ci) = consumo_interno_entry {
                Self::upsert_consumo_interno_hoy(root, ci);
            }
            if let Some(cred_ord) = credito_cargo_entry {
                Self::apply_cargo_credito_on_root(root, &cred_ord);
            }
            if let Some((cons, mesa_num, items_str, valor)) = anulacion_ord_evt {
                let ts_evt = raw_op.get("client_created_at").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let created_at = if ts_evt.is_empty() { iso_utc_from_ms(now_millis()) } else { ts_evt };
                let hora = raw_op.get("hora").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let caja = raw_op.get("caja_nombre").and_then(|v| v.as_str()).unwrap_or("Caja").to_string();
                let cajero = raw_op.get("usuario").or_else(|| raw_op.get("cajero_nombre")).and_then(|v| v.as_str()).unwrap_or("Cajero").to_string();
                let modo_auth = raw_op.get("modo_autorizacion").and_then(|v| v.as_str()).unwrap_or("PIN_SUPERVISOR").to_string();
                let motivo_cod = raw_op.get("motivo_codigo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let motivo = raw_op.get("motivo").and_then(|v| v.as_str()).unwrap_or("Ticket cancelado en caja").to_string();
                let estado_rev = if modo_auth.eq_ignore_ascii_case("CAJA_CON_AUDITORIA") { "PENDIENTE_REVISION_ADMIN" } else { "NO_REQUIERE" };
                let evt_id = format!("evt-anul-ord-{}", ord_id);
                let desc = format!("Ticket {} cancelado por {}. Motivo: {}{}.", cons, cajero, if motivo_cod.is_empty() { "".to_string() } else { format!("[{}] ", motivo_cod) }, motivo);
                Self::append_anulacion_evento_turno(
                    root,
                    &evt_id,
                    "ANULACION_ORDEN_COMPLETA",
                    if valor > 0.0 { "MEDIO" } else { "BAJO" },
                    &caja,
                    &cajero,
                    if cons.is_empty() { None } else { Some(cons.as_str()) },
                    mesa_num,
                    valor,
                    &desc,
                    estado_rev,
                    &motivo_cod,
                    &motivo,
                    &hora,
                    &items_str,
                    &modo_auth,
                    &created_at,
                );
            }
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let active = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                    let num = m.get("numero").and_then(|n| n.as_i64());
                    if active == ord_id
                        || (mesa_free.is_some() && num == mesa_free)
                        || num.map(|n| mesas_unidas_free.contains(&n)).unwrap_or(false)
                    {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                            mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                        }
                    }
                }
            }
        } else if action == "ACTUALIZAR_DATOS_DOMICILIO" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        if let Some(v) = raw_op.get("cliente_nombre") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_nombre".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = raw_op.get("cliente_telefono") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_telefono".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = raw_op.get("cliente_direccion") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_direccion".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = raw_op.get("domiciliario_nombre") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("domiciliario_nombre".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(cd) = raw_op.get("costo_domicilio").and_then(|v| v.as_f64()) {
                            let clean_cd = cd.max(0.0).round();
                            o_obj.insert("costo_domicilio".to_string(), serde_json::json!(clean_cd));
                        }
                    }
                    Self::recalculate_order_totals_with_tax(ord);
                }
            }
        } else if action == "DESPACHAR_DOMICILIO_CONTRAENTREGA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!("PRECUENTA"));
                        o_obj.insert("estado_domicilio".to_string(), serde_json::json!("EN_DOMICILIO_POR_COBRAR"));
                        let cnt = o_obj.get("precuenta_impresa_veces").and_then(|v| v.as_i64()).unwrap_or(0);
                        o_obj.insert("precuenta_impresa_veces".to_string(), serde_json::json!(cnt + 1));
                    }
                }
            }
        } else if action == "ACTUALIZAR_ESTADO_COCINA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let next_estado = raw_op
                .get("estado_cocina")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_uppercase();
            if matches!(next_estado.as_str(), "NUEVO" | "PREPARANDO" | "LISTO" | "ENTREGADO") {
                let ts_val = raw_op
                    .get("cocina_updated_at")
                    .cloned()
                    .unwrap_or_else(|| serde_json::json!(iso_utc_from_ms(now_millis())));
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(o_obj) = ord.as_object_mut() {
                            o_obj.insert("estado_cocina".to_string(), serde_json::json!(next_estado));
                            o_obj.insert("cocina_updated_at".to_string(), ts_val.clone());
                            o_obj.insert("updated_at".to_string(), ts_val);
                            if let Some(items) = o_obj.get_mut("items").and_then(|v| v.as_array_mut()) {
                                for it in items.iter_mut() {
                                    if it.get("estado_comanda").and_then(|v| v.as_str()).unwrap_or("") == "COMANDADO" {
                                        if let Some(it_obj) = it.as_object_mut() {
                                            it_obj.insert("estado_kds".to_string(), serde_json::json!(next_estado));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else if action == "ACTUALIZAR_NOTA_ORDEN" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let obs_val = raw_op
                .get("observaciones")
                .and_then(|v| v.as_str())
                .map(|s| s.replace("\r\n", " ").replace(['\r', '\n'], " ").trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|s| {
                    let truncated: String = s.chars().take(280).collect();
                    truncated.trim().to_string()
                })
                .filter(|s| !s.is_empty());
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        match obs_val {
                            Some(clean) => {
                                o_obj.insert("observaciones".to_string(), serde_json::json!(clean));
                            }
                            None => {
                                o_obj.insert("observaciones".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }
        } else if action == "IMPRIMIR_PRECUENTA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!("PRECUENTA"));
                    }
                }
            }
        } else if action == "ENVIAR_COMANDA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let categorias_snap = root
                .get("categorias")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let nota_gen = Self::sanitize_order_note(raw_op, &["nota_general", "nota_comanda_general"]);
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        if let Some(clean_note) = nota_gen {
                            o_obj.insert("observaciones".to_string(), serde_json::json!(clean_note));
                        }
                        if o_obj.get("canal_venta").and_then(|v| v.as_str()) == Some("DOMICILIO") {
                            let est_dom = o_obj.get("estado_domicilio").and_then(|v| v.as_str()).unwrap_or("");
                            if est_dom.is_empty() || est_dom == "RECIBIDO" {
                                o_obj.insert("estado_domicilio".to_string(), serde_json::json!("EN_COCINA"));
                            }
                        }
                    }
                    if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                        for it in items.iter_mut() {
                            if it.get("estado_comanda").and_then(|s| s.as_str()) == Some("PENDIENTE")
                                && Self::item_requires_comanda(it, &productos_snap, &categorias_snap)
                            {
                                if let Some(it_obj) = it.as_object_mut() {
                                    it_obj.insert("estado_comanda".to_string(), serde_json::json!("COMANDADO"));
                                }
                            }
                        }
                    }
                }
            }
        } else if action == "ACTUALIZAR_CANTIDAD"
            || action == "ACTUALIZAR_ITEM_PRECIO_CANTIDAD"
            || action == "ACTUALIZAR_NOTA_ITEM"
            || action == "ANULAR_ITEM_ORDEN"
            || action == "ELIMINAR_ITEM_PENDIENTE"
        {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or("").trim());
            let item_id = raw_op.get("item_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let resolved_item_id = resolve_id(item_id);
            let op_gid = raw_op.get("group_instance_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                for ord in ordenes.iter_mut() {
                    let ord_matches = if !ord_id.is_empty() {
                        ord.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id
                    } else if action == "ACTUALIZAR_NOTA_ITEM" {
                        let est = ord.get("estado").and_then(|s| s.as_str()).unwrap_or("ABIERTA");
                        est == "ABIERTA" || est == "PRECUENTA"
                    } else {
                        false
                    };
                    if !ord_matches {
                        continue;
                    }
                    let mut touched = false;
                    if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                        for it in items.iter_mut() {
                            let cur_id = it.get("id").and_then(|i| i.as_str()).unwrap_or("").trim();
                            let matches_id = !item_id.is_empty() && (cur_id == item_id || cur_id == resolved_item_id);
                            let matches_gid = !op_gid.is_empty()
                                && Self::item_group_instance_id(it).as_deref() == Some(op_gid);
                            if matches_id || matches_gid {
                                let tarifa = Self::resolve_item_tarifa(&productos_snap, it);
                                if let Some(it_obj) = it.as_object_mut() {
                                    if action == "ANULAR_ITEM_ORDEN" || action == "ELIMINAR_ITEM_PENDIENTE" {
                                        it_obj.insert("estado_comanda".to_string(), serde_json::json!("ANULADO"));
                                    } else if action == "ACTUALIZAR_NOTA_ITEM" {
                                        if let Some(n) = raw_op.get("notas_comanda").cloned() {
                                            it_obj.insert("notas_comanda".to_string(), n);
                                        }
                                    } else {
                                        let c = raw_op.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                        let existing_p = it_obj.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                        let p = raw_op.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(existing_p);
                                        let sub = (c * p).round();
                                        let imp = Self::compute_included_tax(sub, tarifa);
                                        it_obj.insert("cantidad".to_string(), serde_json::json!(c));
                                        it_obj.insert("precio_unitario".to_string(), serde_json::json!(p));
                                        it_obj.insert("subtotal".to_string(), serde_json::json!(sub));
                                        it_obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                                        it_obj.insert("impuesto_valor".to_string(), serde_json::json!(imp));
                                    }
                                    touched = true;
                                }
                            }
                        }
                    }
                    if touched || action == "ANULAR_ITEM_ORDEN" || action == "ELIMINAR_ITEM_PENDIENTE" {
                        Self::recalculate_order_totals_with_tax(ord);
                    }
                }
            }
            if action == "ANULAR_ITEM_ORDEN" {
                let mut anul_item_evt: Option<(String, Option<i64>, String, f64, String)> = None;
                if let Some(ordenes) = root.get("ordenes").and_then(|v| v.as_array()) {
                    if let Some(ord) = ordenes.iter().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(items) = ord.get("items").and_then(|i| i.as_array()) {
                            if let Some(it) = items.iter().find(|it| it.get("id").and_then(|i| i.as_str()).unwrap_or("").trim() == item_id || it.get("id").and_then(|i| i.as_str()).unwrap_or("").trim() == resolved_item_id) {
                                let was_cmd = it.get("comandado_at").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
                                    || raw_op.get("estado_comanda").and_then(|v| v.as_str()).map(|s| s.eq_ignore_ascii_case("COMANDADO") || s.eq_ignore_ascii_case("ENTREGADO")).unwrap_or(false);
                                if was_cmd || raw_op.get("modo_autorizacion").and_then(|v| v.as_str()).map(|s| s.eq_ignore_ascii_case("CAJA_CON_AUDITORIA")).unwrap_or(false) {
                                    let cons = ord.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                                    let mesa_n = ord.get("mesa_numero").and_then(|v| v.as_i64());
                                    let q = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                    let n = it.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto");
                                    let val = it.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                    let it_id_evt = it.get("id").and_then(|v| v.as_str()).unwrap_or(item_id).to_string();
                                    anul_item_evt = Some((cons, mesa_n, format!("{}x {}", q, n), val, it_id_evt));
                                }
                            }
                        }
                    }
                }
                if let Some((cons, mesa_num, items_str, valor, it_id_evt)) = anul_item_evt {
                    let ts_evt = raw_op.get("client_created_at").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let created_at = if ts_evt.is_empty() { iso_utc_from_ms(now_millis()) } else { ts_evt };
                    let hora = raw_op.get("hora").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let caja = raw_op.get("caja_nombre").and_then(|v| v.as_str()).unwrap_or("Caja").to_string();
                    let cajero = raw_op.get("usuario").or_else(|| raw_op.get("cajero_nombre")).and_then(|v| v.as_str()).unwrap_or("Cajero").to_string();
                    let modo_auth = raw_op.get("modo_autorizacion").and_then(|v| v.as_str()).unwrap_or("PIN_SUPERVISOR").to_string();
                    let motivo_cod = raw_op.get("motivo_codigo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let motivo = raw_op.get("motivo").and_then(|v| v.as_str()).unwrap_or("Anulación de ítem comandado").to_string();
                    let estado_rev = if modo_auth.eq_ignore_ascii_case("CAJA_CON_AUDITORIA") { "PENDIENTE_REVISION_ADMIN" } else { "NO_REQUIERE" };
                    let evt_id = format!("evt-anul-item-{}", it_id_evt);
                    let desc = format!("{} anuló \"{}\" después de comandar a cocina. Motivo: {}{}.", cajero, items_str, if motivo_cod.is_empty() { "".to_string() } else { format!("[{}] ", motivo_cod) }, motivo);
                    Self::append_anulacion_evento_turno(
                        root,
                        &evt_id,
                        "ITEM_BORRADO_POST_COMANDA",
                        "ALTO",
                        &caja,
                        &cajero,
                        if cons.is_empty() { None } else { Some(cons.as_str()) },
                        mesa_num,
                        valor,
                        &desc,
                        estado_rev,
                        &motivo_cod,
                        &motivo,
                        &hora,
                        &items_str,
                        &modo_auth,
                        &created_at,
                    );
                }
            }
        } else if action == "ASIGNAR_MESERO_ORDEN"
            || action == "ASIGNAR_DOMICILIARIO_ORDEN"
            || action == "ASIGNAR_CLIENTE_ORDEN"
            || action == "ACTUALIZAR_ESTADO_DOMICILIO"
        {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let mut mesa_num_for_waiter: Option<i64> = None;
            let mut waiter_name_for_mesa: Option<serde_json::Value> = None;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    mesa_num_for_waiter = ord.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(o_obj) = ord.as_object_mut() {
                        if action == "ASIGNAR_MESERO_ORDEN" {
                            if let Some(m) = raw_op.get("mesero_nombre").cloned() {
                                o_obj.insert("mesero_nombre".to_string(), m.clone());
                                waiter_name_for_mesa = Some(m);
                            }
                        } else if action == "ASIGNAR_DOMICILIARIO_ORDEN" {
                            if let Some(d) = raw_op.get("domiciliario_nombre").cloned() {
                                o_obj.insert("domiciliario_nombre".to_string(), d);
                            }
                        } else if action == "ASIGNAR_CLIENTE_ORDEN" {
                            if let Some(cn) = raw_op.get("cliente_nombre").cloned() {
                                o_obj.insert("cliente_nombre".to_string(), cn);
                            }
                            if let Some(ct) = raw_op.get("cliente_telefono").cloned() {
                                o_obj.insert("cliente_telefono".to_string(), ct);
                            }
                        } else if action == "ACTUALIZAR_ESTADO_DOMICILIO" {
                            if let Some(ed) = raw_op.get("estado_domicilio").cloned() {
                                o_obj.insert("estado_domicilio".to_string(), ed);
                            }
                            if let Some(d) = raw_op.get("domiciliario_nombre").cloned() {
                                o_obj.insert("domiciliario_nombre".to_string(), d);
                            }
                        }
                    }
                }
            }
            if action == "ASIGNAR_MESERO_ORDEN" {
                if let Some(wn) = waiter_name_for_mesa {
                    if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                        for m in mesas.iter_mut() {
                            let active = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                            let num = m.get("numero").and_then(|n| n.as_i64());
                            if active == ord_id || (mesa_num_for_waiter.is_some() && num == mesa_num_for_waiter) {
                                if let Some(mo) = m.as_object_mut() {
                                    mo.insert("mesero_actual".to_string(), wn.clone());
                                }
                            }
                        }
                    }
                }
            }
        } else if action == "REGISTRAR_PAGO_PARCIAL" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let raw_pago_id = raw_op.get("pago_id").or_else(|| raw_op.get("id")).and_then(|v| v.as_str()).unwrap_or("").trim();
            let pago_id = if !raw_pago_id.is_empty() {
                resolve_id(raw_pago_id)
            } else {
                raw_op
                    .get("op_id")
                    .and_then(|v| v.as_str())
                    .map(|s| format!("off-pago-{}", s))
                    .unwrap_or_else(|| "off-pago-overlay".to_string())
            };
            let created_pago = serde_json::json!({
                "id": pago_id,
                "orden_id": ord_id,
                "metodo_pago": raw_op.get("metodo_pago").cloned().unwrap_or(serde_json::json!("EFECTIVO")),
                "monto_aplicado": raw_op.get("monto_aplicado").cloned().unwrap_or(serde_json::json!(0)),
                "monto_recibido": raw_op.get("monto_recibido").cloned().unwrap_or(serde_json::json!(0)),
                "cambio_devuelto": raw_op.get("cambio_devuelto").cloned().unwrap_or(serde_json::json!(0)),
                "propina_monto": raw_op.get("propina_monto").cloned().unwrap_or(serde_json::json!(0)),
                "items_pagados": raw_op.get("items_pagados").cloned().unwrap_or(serde_json::json!([])),
                "nota": raw_op.get("nota").cloned().unwrap_or(serde_json::json!(""))
            });
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        let arr = o_obj.entry("pagos_detalle").or_insert_with(|| serde_json::json!([]));
                        if let Some(a) = arr.as_array_mut() {
                            if !a.iter().any(|p| p.get("id").and_then(|i| i.as_str()).unwrap_or("") == pago_id) {
                                let mut p_val = created_pago;
                                let next_num = a.len() + 1;
                                if let Some(p_obj) = p_val.as_object_mut() {
                                    p_obj.insert("numero_pago".to_string(), serde_json::json!(next_num));
                                }
                                a.push(p_val);
                            }
                        }
                    }
                }
            }
        } else if action == "ELIMINAR_PAGO_PARCIAL" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let pago_id = resolve_id(raw_op.get("pago_id").and_then(|v| v.as_str()).unwrap_or(""));
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(arr) = ord.get_mut("pagos_detalle").and_then(|v| v.as_array_mut()) {
                        arr.retain(|p| p.get("id").and_then(|i| i.as_str()).unwrap_or("") != pago_id);
                    }
                }
            }
        } else if action == "CAMBIAR_CANAL_ORDEN" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let canal_venta = raw_op.get("canal_venta").and_then(|v| v.as_str()).unwrap_or("SALON_MESA");
            let target_mesa = raw_op.get("mesa_numero").and_then(|v| v.as_i64());
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("canal_venta".to_string(), serde_json::json!(canal_venta));
                        if canal_venta == "SALON_MESA" {
                            if let Some(tm) = target_mesa {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(tm));
                                o_obj.insert("mesas_unidas".to_string(), serde_json::json!([tm]));
                            }
                            o_obj.insert("costo_domicilio".to_string(), serde_json::json!(0));
                        } else {
                            o_obj.insert("mesa_numero".to_string(), serde_json::Value::Null);
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!([]));
                            if canal_venta == "MOSTRADOR_LLEVAR" {
                                o_obj.insert("costo_domicilio".to_string(), serde_json::json!(0));
                                o_obj.insert("estado_domicilio".to_string(), serde_json::Value::Null);
                                o_obj.insert("domiciliario_nombre".to_string(), serde_json::Value::Null);
                            } else if canal_venta == "DOMICILIO" {
                                if let Some(cn) = raw_op.get("cliente_nombre").cloned() {
                                    o_obj.insert("cliente_nombre".to_string(), cn);
                                }
                                if let Some(ct) = raw_op.get("cliente_telefono").cloned() {
                                    o_obj.insert("cliente_telefono".to_string(), ct);
                                }
                                if let Some(cd) = raw_op.get("cliente_direccion").cloned() {
                                    o_obj.insert("cliente_direccion".to_string(), cd);
                                }
                                if let Some(dn) = raw_op.get("domiciliario_nombre").cloned() {
                                    o_obj.insert("domiciliario_nombre".to_string(), dn);
                                }
                                let dom_cost = raw_op.get("costo_domicilio").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
                                o_obj.insert("costo_domicilio".to_string(), serde_json::json!(dom_cost));
                                o_obj.insert("estado_domicilio".to_string(), serde_json::json!("RECIBIDO"));
                            }
                        }
                    }
                    Self::recalculate_order_totals_with_tax(ord);
                }
            }
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let num = m.get("numero").and_then(|n| n.as_i64());
                    let active_ord = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                    if active_ord == ord_id && (canal_venta != "SALON_MESA" || num != target_mesa) {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                            mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                        }
                    }
                    if canal_venta == "SALON_MESA" && target_mesa.is_some() && num == target_mesa {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                            mo.insert("orden_activa_id".to_string(), serde_json::json!(ord_id));
                        }
                    }
                }
            }
        } else if action == "UNIR_MESA_CONTIGUA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let target_num = raw_op.get("mesa_contigua_numero").and_then(|v| v.as_i64());
            if let Some(tn) = target_num {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(tn) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                                mo.insert("orden_activa_id".to_string(), serde_json::json!(ord_id));
                            }
                        }
                    }
                }
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(o_obj) = ord.as_object_mut() {
                            let mut nums: Vec<i64> = o_obj
                                .get("mesas_unidas")
                                .and_then(|v| v.as_array())
                                .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
                                .unwrap_or_default();
                            if let Some(mn) = o_obj.get("mesa_numero").and_then(|v| v.as_i64()) {
                                if !nums.contains(&mn) { nums.push(mn); }
                            }
                            if !nums.contains(&tn) { nums.push(tn); }
                            nums.sort();
                            if let Some(&first_m) = nums.first() {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(first_m));
                            }
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!(nums));
                        }
                    }
                }
            }
        } else if action == "SEPARAR_MESA_CONTIGUA" {
            let ord_id = resolve_id(raw_op.get("orden_id").and_then(|v| v.as_str()).unwrap_or(""));
            let detach_num = raw_op.get("mesa_numero_separar").and_then(|v| v.as_i64());
            if let Some(dn) = detach_num {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(dn) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                                mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(o_obj) = ord.as_object_mut() {
                            let mut nums: Vec<i64> = o_obj
                                .get("mesas_unidas")
                                .and_then(|v| v.as_array())
                                .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
                                .unwrap_or_default();
                            nums.retain(|&x| x != dn);
                            nums.sort();
                            if let Some(&first_m) = nums.first() {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(first_m));
                            }
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!(nums));
                        }
                    }
                }
            }
        } else if action == "UNIR_MESAS" {
            let ord_origen_id = resolve_id(raw_op.get("orden_origen_id").and_then(|v| v.as_str()).unwrap_or(""));
            let ord_destino_id = resolve_id(raw_op.get("orden_destino_id").and_then(|v| v.as_str()).unwrap_or(""));
            let mut moved_items: Vec<serde_json::Value> = Vec::new();
            let mut mesa_origen: Option<i64> = None;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(orig) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_origen_id) {
                    mesa_origen = orig.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(its) = orig.get("items").and_then(|v| v.as_array()) {
                        for it in its {
                            if it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") != "ANULADO" {
                                moved_items.push(it.clone());
                            }
                        }
                    }
                    if let Some(o_obj) = orig.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!("ANULADA"));
                    }
                }
                if let Some(dest) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_destino_id) {
                    if let Some(dest_its) = dest.get_mut("items").and_then(|v| v.as_array_mut()) {
                        for it in moved_items {
                            dest_its.push(it);
                        }
                    }
                    Self::recalculate_order_totals_with_tax(dest);
                }
            }
            if let Some(mo_num) = mesa_origen {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(mo_num) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                                mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }
        } else if action == "CAMBIAR_ESTADO_MANUAL_MESA" {
            let mesa_num = raw_op.get("mesa_numero").and_then(|v| v.as_i64());
            let mesa_id = raw_op.get("mesa_id").and_then(|v| v.as_str()).unwrap_or("");
            let estado_manual = raw_op.get("estado_manual").cloned().unwrap_or(serde_json::Value::Null);
            let motivo_estado = raw_op.get("motivo_estado").cloned().unwrap_or(serde_json::Value::Null);
                    if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let match_num = mesa_num.is_some() && m.get("numero").and_then(|n| n.as_i64()) == mesa_num;
                    let match_id = !mesa_id.is_empty() && m.get("id").and_then(|i| i.as_str()).unwrap_or("") == mesa_id;
                    if match_num || match_id {
                        if let Some(m_obj) = m.as_object_mut() {
                            m_obj.insert("estado_manual".to_string(), estado_manual.clone());
                            m_obj.insert("motivo_estado".to_string(), motivo_estado.clone());
                        }
                    }
                }
            }
        } else if action == "APLICAR_RECARGO_MENU_DIA" {
            Self::apply_menu_dia_surcharge_on_root(root, raw_op, Some(id_map));
        } else if action == "ACTUALIZAR_ITEM_GRUPO_ORDEN" {
            Self::apply_update_group_item_on_root(root, raw_op, Some(id_map));
        } else if action == "ABRIR_TURNO_CAJA" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let raw_sid = raw_op
                .get("sesion_id")
                .or_else(|| raw_op.get("temp_sesion_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let ses_id = if is_valid_uuid_v4(raw_sid) {
                raw_sid.to_lowercase()
            } else {
                resolve_id(raw_sid)
            };
            if !ses_id.is_empty() && is_valid_uuid_v4(&ses_id) {
                let ts_ms = raw_op
                    .get("queuedAt")
                    .and_then(|v| v.as_u64())
                    .map(|u| u as u128)
                    .unwrap_or_else(now_millis);
                let fecha_op = raw_op
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| colombia_date_str_from_ms(ts_ms));
                let iso_now = raw_op
                    .get("client_created_at")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| iso_utc_from_ms(ts_ms));
                let hora_ap = raw_op
                    .get("hora_apertura")
                    .and_then(|v| v.as_str())
                    .map(|s| ensure_iso_timestamp(s, &fecha_op, &iso_now))
                    .unwrap_or_else(|| iso_now.clone());
                let _ = Self::apply_abrir_turno_on_root(
                    root,
                    raw_op,
                    caja_nombre,
                    &ses_id,
                    &fecha_op,
                    &hora_ap,
                    &iso_now,
                    true,
                );
            }
        } else if action == "MOVIMIENTO_EFECTIVO_CAJA" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let ts_ms = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|u| u as u128)
                .unwrap_or_else(now_millis);
            let fecha_op = raw_op
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts_ms));
            let hora_op = colombia_hhmm_from_ms(ts_ms);
            let iso_now = raw_op
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts_ms));
            let consec_opt = raw_op
                .get("consecutivo_offline")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let op_id_ref = raw_op
                .get("op_id")
                .and_then(|v| v.as_str())
                .unwrap_or("off-mov");
            let _ = Self::apply_movimiento_efectivo_on_root(
                root,
                raw_op,
                caja_nombre,
                &fecha_op,
                &hora_op,
                &iso_now,
                op_id_ref,
                consec_opt.as_deref(),
            );
        } else if action == "REGISTRAR_APERTURA_CAJON_SIN_VENTA" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let ts_ms = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|u| u as u128)
                .unwrap_or_else(now_millis);
            let iso_now = raw_op
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts_ms));
            let ac_cons = raw_op
                .get("consecutivo_offline")
                .or_else(|| raw_op.get("consecutivo"))
                .and_then(|v| v.as_str())
                .unwrap_or("AC-OFF-0000");
            let op_id_ref = raw_op
                .get("op_id")
                .and_then(|v| v.as_str())
                .unwrap_or("off-ac");
            Self::apply_apertura_cajon_on_root(root, raw_op, caja_nombre, ac_cons, &iso_now, op_id_ref);
        } else if action == "REGISTRAR_ABONO_CREDITO" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let ts_ms = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|u| u as u128)
                .unwrap_or_else(now_millis);
            let hora_op = colombia_hhmm_from_ms(ts_ms);
            Self::apply_abono_credito_on_root(root, raw_op, caja_nombre, &hora_op);
        } else if action == "DEVOLVER_ITEM_FACTURADO" || action == "DEVOLVER_TICKET_COMPLETO" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let ts_ms = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|u| u as u128)
                .unwrap_or_else(now_millis);
            let fecha_op = raw_op
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts_ms));
            let hora_op = colombia_hhmm_from_ms(ts_ms);
            let iso_now = raw_op
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts_ms));
            let op_id_ref = raw_op
                .get("op_id")
                .and_then(|v| v.as_str())
                .unwrap_or("off-dev");
            Self::apply_devolucion_on_root(
                root,
                raw_op,
                action == "DEVOLVER_TICKET_COMPLETO",
                caja_nombre,
                &fecha_op,
                &hora_op,
                &iso_now,
                op_id_ref,
            );
        } else if action == "CIERRE_PARCIAL_TURNO" || action == "CIERRE_TOTAL_CAJA" {
            let caja_nombre = raw_op
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim();
            let ts_ms = raw_op
                .get("queuedAt")
                .and_then(|v| v.as_u64())
                .map(|u| u as u128)
                .unwrap_or_else(now_millis);
            let iso_cierre_default = iso_utc_from_ms(ts_ms);
            let hora_cierre = raw_op
                .get("hora_cierre")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(iso_cierre_default);
            let _ = Self::apply_cierre_turno_on_root(
                root,
                raw_op,
                caja_nombre,
                action == "CIERRE_TOTAL_CAJA",
                &hora_cierre,
            );
        }

        let overlay_active_caja = raw_op
            .get("caja_nombre")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                root.get("sesionActiva")
                    .and_then(|s| s.get("caja_nombre"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| "CAJA PRINCIPAL".to_string());
        Self::recompute_consolidado_and_flujo_on_root(root, &overlay_active_caja);
    }

    fn resolve_session_alias(root: &serde_json::Value, sid: &str) -> String {
        let clean = sid.trim();
        if clean.is_empty() {
            return String::new();
        }
        if let Some(mapped) = root
            .get("localSessionAliasMap")
            .and_then(|v| v.as_object())
            .and_then(|m| m.get(clean))
            .and_then(|v| v.as_str())
        {
            let mc = mapped.trim();
            if !mc.is_empty() {
                return mc.to_string();
            }
        }
        clean.to_string()
    }

    fn is_jornada_cerrada_for_caja(
        root: &serde_json::Value,
        caja_nombre: &str,
        caja_id: Option<&str>,
        target_fecha: &str,
    ) -> bool {
        let clean_target_fecha = target_fecha.trim();
        let matches_caja = |s: &serde_json::Value| -> bool {
            let s_cid = s
                .get("caja_id")
                .and_then(|v| v.as_str())
                .map(|x| x.trim())
                .filter(|x| !x.is_empty());
            if let (Some(req_cid), Some(cur_cid)) = (
                caja_id.map(|c| c.trim()).filter(|c| !c.is_empty()),
                s_cid,
            ) {
                return req_cid.eq_ignore_ascii_case(cur_cid);
            }
            s.get("caja_nombre")
                .and_then(|v| v.as_str())
                .map(|c| c.trim().eq_ignore_ascii_case(caja_nombre.trim()))
                .unwrap_or(false)
        };
        if !clean_target_fecha.is_empty() {
            for arr_key in ["sesiones", "sesionesHoy"] {
                if let Some(arr) = root.get(arr_key).and_then(|v| v.as_array()) {
                    if arr.iter().any(|s| {
                        s.get("estado").and_then(|v| v.as_str()) == Some("CERRADA_TOTAL")
                            && matches_caja(s)
                            && s.get("fecha")
                                .and_then(|v| v.as_str())
                                .map(|f| f.trim() == clean_target_fecha)
                                .unwrap_or(false)
                    }) {
                        return true;
                    }
                }
            }
        }
        let Some(map) = root.get("jornadaCerradaPorCaja").and_then(|v| v.as_object()) else {
            return false;
        };
        let flag_closed = caja_id
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .and_then(|cid| map.iter().find(|(k, _)| k.eq_ignore_ascii_case(cid)))
            .or_else(|| map.iter().find(|(k, _)| k.eq_ignore_ascii_case(caja_nombre)))
            .and_then(|(_, v)| v.as_bool())
            .unwrap_or(false);
        if !flag_closed {
            return false;
        }
        if !clean_target_fecha.is_empty() {
            if let Some(fmap) = root
                .get("jornadaCerradaFechaPorCaja")
                .and_then(|v| v.as_object())
            {
                let closed_fecha = caja_id
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .and_then(|cid| fmap.iter().find(|(k, _)| k.eq_ignore_ascii_case(cid)))
                    .or_else(|| fmap.iter().find(|(k, _)| k.eq_ignore_ascii_case(caja_nombre)))
                    .and_then(|(_, v)| v.as_str())
                    .map(|s| s.trim())
                    .unwrap_or("");
                if !closed_fecha.is_empty() && closed_fecha != clean_target_fecha {
                    return false;
                }
            }
        }
        true
    }

    fn resolve_active_session_id_for_caja(
        root: &serde_json::Value,
        caja_nombre: &str,
        op_json: &serde_json::Value,
    ) -> String {
        for key in ["sesion_caja_id", "sesion_id", "temp_sesion_id"] {
            if let Some(s) = op_json.get(key).and_then(|v| v.as_str()) {
                let clean = s.trim();
                if !clean.is_empty() {
                    return Self::resolve_session_alias(root, clean);
                }
            }
        }
        if let Some(map) = root.get("sesionesPorCaja").and_then(|v| v.as_object()) {
            if let Some((_, ses)) = map.iter().find(|(k, v)| {
                k.eq_ignore_ascii_case(caja_nombre)
                    || v.get("caja_nombre")
                        .and_then(|x| x.as_str())
                        .map(|s| s.eq_ignore_ascii_case(caja_nombre))
                        .unwrap_or(false)
            }) {
                if let Some(sid) = ses.get("id").and_then(|v| v.as_str()) {
                    let clean = sid.trim();
                    if !clean.is_empty() {
                        return clean.to_string();
                    }
                }
            }
        }
        root.get("sesionActiva")
            .and_then(|s| s.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    }

    fn compute_next_turno_numero(
        root: &serde_json::Value,
        fecha: &str,
        caja_nombre: &str,
        caja_id: Option<&str>,
    ) -> i64 {
        let mut max_turno = 0i64;
        for arr_key in ["sesiones", "sesionesHoy"] {
            if let Some(arr) = root.get(arr_key).and_then(|v| v.as_array()) {
                for s in arr {
                    let s_fecha = s.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if !s_fecha.is_empty() && s_fecha != fecha {
                        continue;
                    }
                    let same_caja = if let (Some(cid), Some(scid)) = (
                        caja_id.map(|x| x.trim()).filter(|x| !x.is_empty()),
                        s.get("caja_id").and_then(|v| v.as_str()).map(|x| x.trim()).filter(|x| !x.is_empty()),
                    ) {
                        cid.eq_ignore_ascii_case(scid)
                    } else {
                        s.get("caja_nombre")
                            .and_then(|v| v.as_str())
                            .map(|c| c.eq_ignore_ascii_case(caja_nombre))
                            .unwrap_or(false)
                    };
                    if same_caja {
                        let t = s.get("numero_turno").and_then(|v| v.as_i64()).unwrap_or(0);
                        if t > max_turno {
                            max_turno = t;
                        }
                    }
                }
            }
        }
        max_turno + 1
    }

    fn upsert_session_in_arrays(root: &mut serde_json::Value, ses_obj: serde_json::Value) {
        let sid = ses_obj
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if let Some(obj) = root.as_object_mut() {
            for arr_key in ["sesiones", "sesionesHoy"] {
                let arr = obj
                    .entry(arr_key.to_string())
                    .or_insert_with(|| serde_json::json!([]));
                if let Some(a) = arr.as_array_mut() {
                    if !sid.is_empty() {
                        if let Some(existing) = a
                            .iter_mut()
                            .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(&sid))
                        {
                            *existing = ses_obj.clone();
                            continue;
                        }
                    }
                    a.push(ses_obj.clone());
                }
            }
        }
    }

    /// Inserta o acumula de forma idempotente un movimiento CARGO_CREDITO en `root["creditosClientes"]`
    /// al facturar una orden con `pago_credito > 0` en modo Offline / LAN.
    fn apply_cargo_credito_on_root(root: &mut serde_json::Value, ord: &serde_json::Value) {
        let pago_credito = ord
            .get("pago_credito")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        if pago_credito <= 0.0 {
            return;
        }
        let ord_id = ord
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let consecutivo = ord
            .get("consecutivo")
            .and_then(|v| v.as_str())
            .unwrap_or("CREDITO")
            .trim()
            .to_string();
        let cliente_id = ord
            .get("cliente_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cliente = ord
            .get("cliente_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if cliente.is_empty() && cliente_id.is_none() {
            return;
        }
        let telefono = ord
            .get("cliente_telefono")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let fecha = ord
            .get("fecha")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                root.get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            });
        let caja_nombre = ord
            .get("caja_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("CAJA PRINCIPAL")
            .trim()
            .to_string();
        let cajero_nombre = ord
            .get("cajero_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("Cajero")
            .trim()
            .to_string();
        let ses_id = ord
            .get("sesion_caja_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let created_at = ord
            .get("pagado_at")
            .or_else(|| ord.get("closed_at"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let mov_id = if ord_id.is_empty() {
            format!("cargo-off-{}", consecutivo)
        } else {
            format!("cargo-off-{}", ord_id)
        };
        let new_mov = serde_json::json!({
            "id": mov_id,
            "fecha": fecha,
            "cliente_id": cliente_id,
            "cliente_nombre": cliente,
            "cliente_telefono": telefono,
            "tipo": "CARGO_CREDITO",
            "orden_id": if ord_id.is_empty() { serde_json::Value::Null } else { serde_json::json!(ord_id) },
            "orden_consecutivo": consecutivo,
            "monto": pago_credito,
            "metodo_pago": "CREDITO",
            "caja_nombre": caja_nombre,
            "sesion_caja_id": if ses_id.is_empty() { serde_json::Value::Null } else { serde_json::json!(ses_id) },
            "cajero_nombre": cajero_nombre,
            "observaciones": format!("Venta a crédito {}", consecutivo),
            "created_at": created_at
        });

        if let Some(obj) = root.as_object_mut() {
            let clientes_entry = obj
                .entry("creditosClientes".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(clientes) = clientes_entry.as_array_mut() {
                if let Some(cli) = clientes.iter_mut().find(|c| {
                    if let Some(ref cid) = cliente_id {
                        if let Some(c_cid) = c.get("cliente_id").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                            return c_cid == cid.as_str();
                        }
                    }
                    c.get("cliente_nombre")
                        .and_then(|v| v.as_str())
                        .map(|n| n.trim().eq_ignore_ascii_case(&cliente))
                        .unwrap_or(false)
                }) {
                    if let Some(c_obj) = cli.as_object_mut() {
                        if let Some(ref cid) = cliente_id {
                            c_obj.insert("cliente_id".to_string(), serde_json::json!(cid));
                        }
                        if !cliente.is_empty() {
                            c_obj.insert("cliente_nombre".to_string(), serde_json::json!(cliente));
                        }
                        let already_present = !ord_id.is_empty()
                            && c_obj
                                .get("movimientos")
                                .and_then(|v| v.as_array())
                                .map(|arr| {
                                    arr.iter().any(|m| {
                                        m.get("tipo").and_then(|v| v.as_str()) == Some("CARGO_CREDITO")
                                            && m.get("orden_id").and_then(|v| v.as_str()) == Some(ord_id.as_str())
                                    })
                                })
                                .unwrap_or(false);
                        if !already_present {
                            let prev_cargos = c_obj.get("total_cargos").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            let prev_saldo = c_obj.get("saldo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            c_obj.insert("total_cargos".to_string(), serde_json::json!(prev_cargos + pago_credito));
                            c_obj.insert("saldo".to_string(), serde_json::json!(prev_saldo + pago_credito));
                            if c_obj.get("cliente_telefono").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                                if let Some(ref tel) = telefono {
                                    c_obj.insert("cliente_telefono".to_string(), serde_json::json!(tel));
                                }
                            }
                            let movs_entry = c_obj
                                .entry("movimientos".to_string())
                                .or_insert_with(|| serde_json::json!([]));
                            if let Some(m_arr) = movs_entry.as_array_mut() {
                                m_arr.insert(0, new_mov);
                            }
                        }
                    }
                } else {
                    clientes.insert(
                        0,
                        serde_json::json!({
                            "cliente_id": cliente_id,
                            "cliente_nombre": cliente,
                            "cliente_telefono": telefono.unwrap_or_default(),
                            "total_cargos": pago_credito,
                            "total_abonos": 0.0,
                            "saldo": pago_credito,
                            "movimientos": [new_mov]
                        }),
                    );
                }
            }
        }
    }

    fn bump_session_map_value(
        root: &mut serde_json::Value,
        map_key: &str,
        ses_id: &str,
        delta: f64,
    ) -> f64 {
        if ses_id.is_empty() {
            return delta;
        }
        if let Some(obj) = root.as_object_mut() {
            let map = obj
                .entry(map_key.to_string())
                .or_insert_with(|| serde_json::json!({}));
            if let Some(m) = map.as_object_mut() {
                let prev = m.get(ses_id).and_then(|v| v.as_f64()).unwrap_or(0.0);
                let next = (prev + delta).max(0.0);
                m.insert(ses_id.to_string(), serde_json::json!(next));
                return next;
            }
        }
        delta
    }

    #[allow(clippy::too_many_arguments)]
    fn push_evento_turno(
        root: &mut serde_json::Value,
        id: &str,
        tipo_alerta: &str,
        nivel_riesgo: &str,
        caja_nombre: &str,
        usuario_cajero: &str,
        orden_consecutivo: Option<&str>,
        mesa_numero: Option<i64>,
        valor_afectado: f64,
        descripcion: &str,
        created_at: &str,
    ) {
        if let Some(obj) = root.as_object_mut() {
            let arr = obj
                .entry("eventosTurno".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(a) = arr.as_array_mut() {
                if !id.is_empty() && a.iter().any(|e| e.get("id").and_then(|v| v.as_str()) == Some(id)) {
                    return;
                }
                a.push(serde_json::json!({
                    "id": id,
                    "tipo_alerta": tipo_alerta,
                    "nivel_riesgo": nivel_riesgo,
                    "caja_nombre": caja_nombre,
                    "usuario_cajero": usuario_cajero,
                    "orden_consecutivo": orden_consecutivo,
                    "mesa_numero": mesa_numero,
                    "valor_afectado": valor_afectado,
                    "descripcion": descripcion,
                    "created_at": created_at
                }));
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn append_anulacion_evento_turno(
        root: &mut serde_json::Value,
        id: &str,
        tipo_alerta: &str,
        nivel_riesgo: &str,
        caja_nombre: &str,
        usuario_cajero: &str,
        orden_consecutivo: Option<&str>,
        mesa_numero: Option<i64>,
        valor_afectado: f64,
        descripcion: &str,
        estado_revision: &str,
        motivo_codigo: &str,
        motivo: &str,
        hora: &str,
        items_anulados: &str,
        modo_autorizacion: &str,
        created_at: &str,
    ) {
        if let Some(obj) = root.as_object_mut() {
            let arr = obj
                .entry("eventosTurno".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(a) = arr.as_array_mut() {
                if !id.is_empty() && a.iter().any(|e| e.get("id").and_then(|v| v.as_str()) == Some(id)) {
                    return;
                }
                a.push(serde_json::json!({
                    "id": id,
                    "tipo_alerta": tipo_alerta,
                    "nivel_riesgo": nivel_riesgo,
                    "caja_nombre": caja_nombre,
                    "usuario_cajero": usuario_cajero,
                    "orden_consecutivo": orden_consecutivo,
                    "mesa_numero": mesa_numero,
                    "valor_afectado": valor_afectado,
                    "descripcion": descripcion,
                    "estado_revision": estado_revision,
                    "motivo_codigo": if motivo_codigo.is_empty() { serde_json::Value::Null } else { serde_json::json!(motivo_codigo) },
                    "motivo": motivo,
                    "hora": if hora.is_empty() { serde_json::Value::Null } else { serde_json::json!(hora) },
                    "items_anulados": if items_anulados.is_empty() { serde_json::Value::Null } else { serde_json::json!(items_anulados) },
                    "modo_autorizacion": modo_autorizacion,
                    "created_at": created_at
                }));
            }
        }
    }

    fn apply_abrir_turno_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        ses_id: &str,
        fecha: &str,
        hora_apertura: &str,
        iso_now: &str,
        is_outbox_replay: bool,
    ) -> Result<serde_json::Value, (String, String, Option<serde_json::Value>)> {
        let caja_id_opt = op_json
            .get("caja_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());
        if Self::is_jornada_cerrada_for_caja(root, req_caja_nombre, caja_id_opt, fecha) {
            return Err((
                "JORNADA_CERRADA_TOTAL".to_string(),
                format!(
                    "La jornada de '{}' ya fue cerrada definitivamente (CERRADA_TOTAL). No se puede abrir otro turno hoy.",
                    req_caja_nombre
                ),
                None,
            ));
        }

        let hora_apertura_iso = ensure_iso_timestamp(hora_apertura, fecha, iso_now);

        let matches_same_caja = |s: &serde_json::Value| -> bool {
            let s_cid = s
                .get("caja_id")
                .and_then(|v| v.as_str())
                .map(|x| x.trim())
                .filter(|x| !x.is_empty());
            if let (Some(req_cid), Some(cur_cid)) = (caja_id_opt, s_cid) {
                return req_cid.eq_ignore_ascii_case(cur_cid);
            }
            s.get("caja_nombre")
                .and_then(|v| v.as_str())
                .map(|c| c.trim().eq_ignore_ascii_case(req_caja_nombre.trim()))
                .unwrap_or(false)
        };

        // 1. Validar primero si ya existe en root["sesiones"] (o sesionesHoy) una sesión ABIERTA para esta caja hoy
        let mut existing_open_today: Option<serde_json::Value> = None;
        for arr_key in ["sesiones", "sesionesHoy"] {
            if existing_open_today.is_some() {
                break;
            }
            if let Some(arr) = root.get(arr_key).and_then(|v| v.as_array()) {
                for s in arr {
                    if s.get("estado").and_then(|v| v.as_str()) != Some("ABIERTA") {
                        continue;
                    }
                    if !matches_same_caja(s) {
                        continue;
                    }
                    let s_fecha = s.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if s_fecha.is_empty() || s_fecha == fecha {
                        existing_open_today = Some(s.clone());
                        break;
                    }
                }
            }
        }

        if let Some(mut reused) = existing_open_today {
            let reused_id = reused
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(ses_id)
                .trim()
                .to_string();
            if let Some(r_obj) = reused.as_object_mut() {
                let cur_ha = r_obj
                    .get("hora_apertura")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let fixed_ha = ensure_iso_timestamp(cur_ha, fecha, &hora_apertura_iso);
                r_obj.insert("hora_apertura".to_string(), serde_json::json!(fixed_ha));
                let cur_fecha = r_obj
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if cur_fecha.is_empty() {
                    r_obj.insert("fecha".to_string(), serde_json::json!(fecha));
                }
                if r_obj.get("caja_id").map(|v| v.is_null()).unwrap_or(true) {
                    if let Some(cid) = caja_id_opt {
                        r_obj.insert("caja_id".to_string(), serde_json::json!(cid));
                    }
                }
            }
            if let Some(obj) = root.as_object_mut() {
                if !ses_id.is_empty() && ses_id != reused_id {
                    let alias_map = obj
                        .entry("localSessionAliasMap".to_string())
                        .or_insert_with(|| serde_json::json!({}));
                    if let Some(am) = alias_map.as_object_mut() {
                        am.insert(ses_id.to_string(), serde_json::json!(reused_id));
                    }
                }
                if !obj.contains_key("fecha")
                    || obj
                        .get("fecha")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .is_empty()
                {
                    obj.insert("fecha".to_string(), serde_json::json!(fecha));
                }
                obj.insert("sesionActiva".to_string(), reused.clone());
                let by_caja = obj
                    .entry("sesionesPorCaja".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(map) = by_caja.as_object_mut() {
                    let stale_keys: Vec<String> = map
                        .keys()
                        .filter(|k| k.eq_ignore_ascii_case(req_caja_nombre))
                        .cloned()
                        .collect();
                    for k in stale_keys {
                        map.remove(&k);
                    }
                    map.insert(req_caja_nombre.to_string(), reused.clone());
                }
            }
            Self::upsert_session_in_arrays(root, reused.clone());
            Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
            return Ok(reused);
        }

        // Detectar sesiones ABIERTA de fechas diferentes para esta misma caja en sesiones, sesionesHoy, sesionActiva y sesionesPorCaja
        let forzar_cierre_previo = op_json
            .get("forzar_cierre_previo")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let mut orphan_candidates: Vec<serde_json::Value> = Vec::new();
        for arr_key in ["sesiones", "sesionesHoy"] {
            if let Some(arr) = root.get(arr_key).and_then(|v| v.as_array()) {
                for s in arr {
                    if s.get("estado").and_then(|v| v.as_str()) == Some("ABIERTA")
                        && matches_same_caja(s)
                    {
                        let s_fecha = s
                            .get("fecha")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim();
                        if !s_fecha.is_empty() && s_fecha != fecha {
                            orphan_candidates.push(s.clone());
                        }
                    }
                }
            }
        }
        if let Some(sa) = root.get("sesionActiva") {
            if sa.get("estado").and_then(|v| v.as_str()) == Some("ABIERTA") && matches_same_caja(sa)
            {
                let s_fecha = sa
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !s_fecha.is_empty() && s_fecha != fecha {
                    orphan_candidates.push(sa.clone());
                }
            }
        }
        if let Some(spc) = root.get("sesionesPorCaja").and_then(|v| v.as_object()) {
            for (_, sv) in spc {
                if sv.get("estado").and_then(|v| v.as_str()) == Some("ABIERTA")
                    && matches_same_caja(sv)
                {
                    let s_fecha = sv
                        .get("fecha")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if !s_fecha.is_empty() && s_fecha != fecha {
                        orphan_candidates.push(sv.clone());
                    }
                }
            }
        }

        if !orphan_candidates.is_empty() {
            orphan_candidates.sort_by(|a, b| {
                let fa = a.get("fecha").and_then(|v| v.as_str()).unwrap_or("");
                let fb = b.get("fecha").and_then(|v| v.as_str()).unwrap_or("");
                fb.cmp(fa)
            });
            let newest_orphan = orphan_candidates[0].clone();
            if !forzar_cierre_previo && !is_outbox_replay {
                let o_fecha = newest_orphan
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let o_turno = newest_orphan
                    .get("numero_turno")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(1);
                let o_cajero = newest_orphan
                    .get("cajero_nombre")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Cajero");
                let msg = format!(
                    "La caja \"{}\" tiene un turno abierto sin cerrar de la fecha {} (Turno #{}, abierto por {}). Retómalo para hacer Corte Z o solicita cierre administrativo autorizado.",
                    req_caja_nombre, o_fecha, o_turno, o_cajero
                );
                return Err((
                    "ORPHAN_OPEN_SHIFT_PREVIOUS_DATE".to_string(),
                    msg,
                    Some(newest_orphan),
                ));
            }

            let authorizer = op_json
                .get("autorizado_por")
                .or_else(|| op_json.get("cajero_nombre"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("ADMIN");

            let mut closed_ids: HashSet<String> = HashSet::new();
            let mut audit_events_to_push: Vec<serde_json::Value> = Vec::new();
            if let Some(obj) = root.as_object_mut() {
                for arr_key in ["sesiones", "sesionesHoy"] {
                    if let Some(arr) = obj.get_mut(arr_key).and_then(|v| v.as_array_mut()) {
                        for s in arr.iter_mut() {
                            if s.get("estado").and_then(|v| v.as_str()) == Some("ABIERTA")
                                && matches_same_caja(s)
                            {
                                let s_fecha = s
                                    .get("fecha")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                                if !s_fecha.is_empty() && s_fecha != fecha {
                                    let tag = format!(
                                        "[CIERRE FORZADO ADMIN: TURNO PREVIO {} AUTORIZADO POR {}]",
                                        s_fecha, authorizer
                                    );
                                    let sid = s
                                        .get("id")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("")
                                        .to_string();
                                    let prev_obs = s
                                        .get("observaciones")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("")
                                        .trim()
                                        .to_string();
                                    let next_obs = if prev_obs.contains(&tag) {
                                        prev_obs
                                    } else if prev_obs.is_empty() {
                                        tag.clone()
                                    } else {
                                        format!("{} {}", prev_obs, tag)
                                    };
                                    if let Some(s_obj) = s.as_object_mut() {
                                        s_obj.insert(
                                            "estado".to_string(),
                                            serde_json::json!("CERRADA"),
                                        );
                                        s_obj.insert(
                                            "hora_cierre".to_string(),
                                            serde_json::json!(iso_now),
                                        );
                                        s_obj.insert(
                                            "observaciones".to_string(),
                                            serde_json::json!(next_obs),
                                        );
                                    }
                                    if !sid.is_empty() && closed_ids.insert(sid.clone()) {
                                        audit_events_to_push.push(serde_json::json!({
                                            "id": format!("ev-force-close-{}", sid),
                                            "fecha": fecha,
                                            "caja_id": caja_id_opt,
                                            "caja_nombre": req_caja_nombre,
                                            "sesion_caja_id": sid,
                                            "usuario_cajero": authorizer,
                                            "tipo_alerta": "CIERRE_FORZADO_TURNO_PREVIO",
                                            "nivel_riesgo": "ALTO",
                                            "estado_revision": "PENDIENTE_REVISION_ADMIN",
                                            "detalle": tag,
                                            "created_at": iso_now,
                                        }));
                                    }
                                }
                            }
                        }
                    }
                }
                obj.insert("fecha".to_string(), serde_json::json!(fecha));
                let closed_map = obj
                    .entry("jornadaCerradaPorCaja".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(cm) = closed_map.as_object_mut() {
                    cm.insert(req_caja_nombre.to_string(), serde_json::json!(false));
                }
                let ev_arr = obj
                    .entry("eventosTurno".to_string())
                    .or_insert_with(|| serde_json::json!([]));
                if let Some(arr) = ev_arr.as_array_mut() {
                    for ev in audit_events_to_push {
                        arr.insert(0, ev);
                    }
                }
            }
        }

        let numero_turno = Self::compute_next_turno_numero(root, fecha, req_caja_nombre, caja_id_opt);
        let cajero = op_json
            .get("cajero_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("CAJERO");
        let usuario_username = op_json
            .get("usuario_username")
            .and_then(|v| v.as_str())
            .or_else(|| op_json.get("cashier_username").and_then(|v| v.as_str()))
            .unwrap_or("");
        let base = op_json
            .get("efectivo_inicial")
            .or_else(|| op_json.get("base_inicial"))
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let ses_obj = serde_json::json!({
            "id": ses_id,
            "fecha": fecha,
            "hora_apertura": hora_apertura_iso,
            "created_at": iso_now,
            "caja_id": caja_id_opt,
            "caja_nombre": req_caja_nombre,
            "cajero_nombre": cajero,
            "usuario_username": usuario_username,
            "efectivo_inicial": base,
            "base_inicial": base,
            "estado": "ABIERTA",
            "numero_turno": numero_turno
        });
        let open_ms = parse_timestamp_to_ms(&hora_apertura_iso, fecha).unwrap_or_else(now_millis);
        let open_hhmm = colombia_hhmm_from_ms(open_ms);
        if let Some(obj) = root.as_object_mut() {
            if !obj.contains_key("fecha")
                || obj
                    .get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .is_empty()
            {
                obj.insert("fecha".to_string(), serde_json::json!(fecha));
            }
            obj.insert("sesionActiva".to_string(), ses_obj.clone());
            // Al abrir un nuevo turno, limpiar acumuladores activos y bitácora del turno anterior
            obj.insert("salidasDiaCaja".to_string(), serde_json::json!(0.0));
            obj.insert("entradasEfectivoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosEfectivoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosDatafonoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosTransferenciaHoy".to_string(), serde_json::json!(0.0));
            obj.insert("devolucionesEfectivoHoy".to_string(), serde_json::json!(0.0));
            obj.insert(
                "flujoEfectivoDetallado".to_string(),
                serde_json::json!([{
                    "sesion_caja_id": ses_id,
                    "tipo": "APERTURA",
                    "ts": hora_apertura_iso,
                    "hora": open_hhmm,
                    "movimiento": format!("Base Inicial ({})", req_caja_nombre),
                    "monto": base,
                    "efectivo_en_caja": base
                }]),
            );
            let sal_map = obj
                .entry("salidasPorCaja".to_string())
                .or_insert_with(|| serde_json::json!({}));
            if let Some(sm) = sal_map.as_object_mut() {
                let stale_keys: Vec<String> = sm
                    .keys()
                    .filter(|k| k.eq_ignore_ascii_case(req_caja_nombre))
                    .cloned()
                    .collect();
                for k in stale_keys {
                    sm.remove(&k);
                }
                sm.insert(req_caja_nombre.to_string(), serde_json::json!(0.0));
            }
            let by_caja = obj
                .entry("sesionesPorCaja".to_string())
                .or_insert_with(|| serde_json::json!({}));
            if let Some(map) = by_caja.as_object_mut() {
                let stale_keys: Vec<String> = map
                    .keys()
                    .filter(|k| k.eq_ignore_ascii_case(req_caja_nombre))
                    .cloned()
                    .collect();
                for k in stale_keys {
                    map.remove(&k);
                }
                map.insert(req_caja_nombre.to_string(), ses_obj.clone());
            }
            // Inicializar mapas por sesión en $0 para el nuevo turno
            for map_key in [
                "salidasPorSesion",
                "entradasPorSesion",
                "abonosPorSesion",
                "abonosDatafonoPorSesion",
                "abonosTransferenciaPorSesion",
                "devolucionesPorSesion",
            ] {
                let m_val = obj
                    .entry(map_key.to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(m) = m_val.as_object_mut() {
                    m.entry(ses_id.to_string()).or_insert_with(|| serde_json::json!(0.0));
                }
            }
        }
        Self::upsert_session_in_arrays(root, ses_obj.clone());
        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
        let refreshed_ses = root
            .get("sesionActiva")
            .cloned()
            .filter(|v| !v.is_null())
            .unwrap_or(ses_obj);
        Ok(refreshed_ses)
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_movimiento_efectivo_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        fecha_op: &str,
        hora_op: &str,
        iso_now: &str,
        op_id: &str,
        recibo_consecutivo: Option<&str>,
    ) -> Option<serde_json::Value> {
        let tipo = op_json
            .get("tipo")
            .and_then(|v| v.as_str())
            .unwrap_or("SALIDA")
            .trim()
            .to_uppercase();
        let monto = op_json.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
        let cajero = op_json
            .get("cajero_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("CAJERO");
        let concepto = op_json
            .get("concepto")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let ses_id = Self::resolve_active_session_id_for_caja(root, req_caja_nombre, op_json);
        let idem_key = op_json
            .get("idempotency_key")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());
        let mov_uid = idem_key
            .map(|k| format!("idem:{}", k))
            .unwrap_or_else(|| {
                if !op_id.is_empty() && op_id != "off-mov" {
                    format!("op:{}", op_id)
                } else {
                    format!("mov:{}:{}:{}:{}", ses_id, tipo, iso_now, monto)
                }
            });

        let already_recorded = root
            .get("movimientosEfectivoTurno")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .any(|m| m.get("id").and_then(|v| v.as_str()) == Some(mov_uid.as_str()))
            })
            .unwrap_or(false);

        if tipo == "ENTRADA" {
            let mov_label = if concepto.trim().is_empty() {
                "Entrada de efectivo (F7)".to_string()
            } else {
                format!("Entrada (F7): {}", concepto.trim())
            };
            if !already_recorded {
                let next_ses_ent =
                    Self::bump_session_map_value(root, "entradasPorSesion", &ses_id, monto);
                if let Some(obj) = root.as_object_mut() {
                    obj.insert("entradasEfectivoHoy".to_string(), serde_json::json!(next_ses_ent));
                    let arr = obj
                        .entry("movimientosEfectivoTurno".to_string())
                        .or_insert_with(|| serde_json::json!([]));
                    if let Some(a) = arr.as_array_mut() {
                        a.push(serde_json::json!({
                            "id": mov_uid,
                            "sesion_caja_id": ses_id,
                            "caja_nombre": req_caja_nombre,
                            "fecha": fecha_op,
                            "tipo": "ENTRADA",
                            "monto": monto,
                            "movimiento": mov_label,
                            "hora": hora_op,
                            "ts": iso_now,
                            "flujo_seq": next_off_seq()
                        }));
                    }
                }
                Self::push_evento_turno(
                    root,
                    op_id,
                    "ENTRADA_EFECTIVO_CAJA",
                    "BAJO",
                    req_caja_nombre,
                    cajero,
                    None,
                    None,
                    monto,
                    &mov_label,
                    iso_now,
                );
            }
            Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
            return None;
        }

        // SALIDA (F8) — estrictamente aislada por sesion_caja_id
        let rc_off = recibo_consecutivo
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("RC-OFF-{}-0000", yymmdd_from_fecha(fecha_op)));
        let mov_label = if concepto.trim().is_empty() {
            format!("Salida {} (F8)", rc_off)
        } else {
            format!("Salida {} (F8): {}", rc_off, concepto.trim())
        };
        if !already_recorded {
            let next_ses_sal =
                Self::bump_session_map_value(root, "salidasPorSesion", &ses_id, monto);
            if let Some(obj) = root.as_object_mut() {
                obj.insert("salidasDiaCaja".to_string(), serde_json::json!(next_ses_sal));
                let sal_map = obj
                    .entry("salidasPorCaja".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(sm) = sal_map.as_object_mut() {
                    sm.insert(req_caja_nombre.to_string(), serde_json::json!(next_ses_sal));
                }
                let arr = obj
                    .entry("movimientosEfectivoTurno".to_string())
                    .or_insert_with(|| serde_json::json!([]));
                if let Some(a) = arr.as_array_mut() {
                    a.push(serde_json::json!({
                        "id": mov_uid,
                        "sesion_caja_id": ses_id,
                        "caja_nombre": req_caja_nombre,
                        "fecha": fecha_op,
                        "tipo": "SALIDA",
                        "monto": -monto,
                        "movimiento": mov_label,
                        "hora": hora_op,
                        "ts": iso_now,
                        "flujo_seq": next_off_seq()
                    }));
                }
            }
        }
        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
        let clasificacion = op_json
            .get("clasificacion")
            .and_then(|v| v.as_str())
            .unwrap_or("Gasto Operativo");
        let items_detalle_opt = op_json
            .get("items_detalle")
            .and_then(|v| v.as_array())
            .filter(|a| !a.is_empty())
            .cloned();
        let items_len = items_detalle_opt.as_ref().map(|a| a.len()).unwrap_or(0);
        let cantidad_val: Option<f64> = if items_len > 1 {
            items_detalle_opt.as_ref().map(|arr| {
                arr.iter()
                    .map(|it| it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0))
                    .sum::<f64>()
            })
        } else {
            op_json
                .get("cantidad")
                .and_then(|v| v.as_f64())
                .or_else(|| {
                    items_detalle_opt
                        .as_ref()
                        .and_then(|a| a.first())
                        .and_then(|it| it.get("cantidad").and_then(|v| v.as_f64()))
                })
        };
        let unidad_medida_val: Option<String> = if items_len > 1 {
            Some("Varios".to_string())
        } else {
            op_json
                .get("unidad_medida")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    items_detalle_opt
                        .as_ref()
                        .and_then(|a| a.first())
                        .and_then(|it| {
                            it.get("unidad_medida")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty())
                        })
                })
        };
        let costo_unitario_val: Option<f64> =
            if clasificacion == "Costo / Insumo" && items_len <= 1 {
                cantidad_val
                    .filter(|c| *c > 0.0)
                    .map(|c| (monto / c).round())
            } else {
                None
            };
        let mut recibo_json = serde_json::json!({
            "consecutivo": rc_off,
            "fecha": fecha_op,
            "hora": hora_op,
            "cajaNombre": req_caja_nombre,
            "cajeroNombre": cajero,
            "clasificacion": clasificacion,
            "categoria": op_json.get("categoria").and_then(|v| v.as_str()).unwrap_or(""),
            "concepto": concepto,
            "beneficiario": op_json.get("descripcion_beneficiario").and_then(|v| v.as_str()).unwrap_or(""),
            "cantidad": cantidad_val,
            "unidadMedida": unidad_medida_val,
            "costoUnitario": costo_unitario_val,
            "valor": monto
        });
        if let Some(items_arr) = items_detalle_opt {
            if let Some(ro) = recibo_json.as_object_mut() {
                ro.insert("itemsDetalle".to_string(), serde_json::Value::Array(items_arr));
            }
        }
        Some(recibo_json)
    }

    fn apply_apertura_cajon_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        ac_consecutivo: &str,
        iso_now: &str,
        op_id: &str,
    ) {
        let cajero = op_json
            .get("cajero_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("CAJERO");
        let motivo = op_json
            .get("motivo")
            .and_then(|v| v.as_str())
            .unwrap_or("Apertura manual de cajón sin venta");
        let desc = format!("{} — {}", ac_consecutivo, motivo);
        Self::push_evento_turno(
            root,
            op_id,
            "APERTURA_CAJON_SIN_VENTA",
            "MEDIO",
            req_caja_nombre,
            cajero,
            Some(ac_consecutivo),
            None,
            0.0,
            &desc,
            iso_now,
        );
    }

    fn apply_abono_credito_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        hora_op: &str,
    ) {
        let base_idem_key = op_json
            .get("idempotency_key")
            .or_else(|| op_json.get("op_id"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        // Deduplicación idempotente por idempotency_key
        if let Some(ref idem) = base_idem_key {
            let already_applied = root
                .get("abonosCreditoHoy")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter().any(|m| {
                        let k = m.get("idempotency_key").and_then(|v| v.as_str()).unwrap_or("");
                        k == idem || k.starts_with(&format!("{}:", idem))
                    })
                })
                .unwrap_or(false);
            if already_applied {
                return;
            }
        }

        // Normalizar patas de pago (simple o mixto); bloquear CREDITO y CONSUMO_INTERNO
        let mut legs: Vec<(String, f64)> = Vec::new();
        if let Some(arr) = op_json.get("pagos_abono").and_then(|v| v.as_array()) {
            for p in arr {
                let m = p
                    .get("metodo_pago")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase();
                let val = p.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
                if (m == "EFECTIVO" || m == "DATAFONO" || m == "TRANSFERENCIA") && val > 0.0 {
                    legs.push((m, val));
                }
            }
        } else {
            let m = op_json
                .get("metodo_pago")
                .and_then(|v| v.as_str())
                .unwrap_or("EFECTIVO")
                .trim()
                .to_uppercase();
            let val = op_json.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
            if (m == "EFECTIVO" || m == "DATAFONO" || m == "TRANSFERENCIA") && val > 0.0 {
                legs.push((m, val));
            }
        }

        if legs.is_empty() {
            return;
        }

        let ses_id = Self::resolve_active_session_id_for_caja(root, req_caja_nombre, op_json);
        let cliente_id: Option<String> = op_json
            .get("cliente_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cliente = op_json
            .get("cliente_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("Cliente")
            .trim()
            .to_string();
        let telefono = op_json
            .get("cliente_telefono")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let telefono_norm = Self::normalize_phone_digits(&telefono);
        let orden_id = op_json
            .get("orden_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let orden_consecutivo = op_json
            .get("orden_consecutivo")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let fecha_op = op_json
            .get("fecha")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                root.get("fecha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            });
        let obs_base = op_json
            .get("observaciones")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let cajero = op_json
            .get("cajero_nombre")
            .or_else(|| op_json.get("usuario"))
            .and_then(|v| v.as_str())
            .unwrap_or("Cajero")
            .to_string();

        let legs_len = legs.len();
        let mut ef_delta = 0.0;
        let mut new_movs: Vec<serde_json::Value> = Vec::new();

        for (idx, (metodo, monto)) in legs.into_iter().enumerate() {
            let leg_key = base_idem_key.as_ref().map(|k| {
                if legs_len == 1 {
                    k.clone()
                } else {
                    format!("{}:{}", k, idx)
                }
            });

            if metodo == "EFECTIVO" {
                let next_ab = Self::bump_session_map_value(root, "abonosPorSesion", &ses_id, monto);
                if let Some(obj) = root.as_object_mut() {
                    obj.insert("abonosEfectivoHoy".to_string(), serde_json::json!(next_ab));
                }
                ef_delta += monto;
            } else if metodo == "DATAFONO" {
                let next_ab = Self::bump_session_map_value(root, "abonosDatafonoPorSesion", &ses_id, monto);
                if let Some(obj) = root.as_object_mut() {
                    obj.insert("abonosDatafonoHoy".to_string(), serde_json::json!(next_ab));
                }
            } else if metodo == "TRANSFERENCIA" {
                let next_ab = Self::bump_session_map_value(root, "abonosTransferenciaPorSesion", &ses_id, monto);
                if let Some(obj) = root.as_object_mut() {
                    obj.insert("abonosTransferenciaHoy".to_string(), serde_json::json!(next_ab));
                }
            }

            let mov_id = leg_key
                .clone()
                .unwrap_or_else(|| format!("abono-off-{}-{}", hora_op, idx));
            let obs = if !obs_base.is_empty() {
                obs_base.clone()
            } else {
                format!("Abono en {}", metodo)
            };
            let raw_created = op_json
                .get("client_created_at")
                .or_else(|| op_json.get("created_at"))
                .and_then(|v| v.as_str())
                .unwrap_or(hora_op);
            let abono_iso = ensure_iso_timestamp(raw_created, &fecha_op, &iso_utc_from_ms(now_millis()));
            new_movs.push(serde_json::json!({
                "id": mov_id,
                "fecha": fecha_op,
                "cliente_id": cliente_id,
                "cliente_nombre": cliente,
                "cliente_telefono": telefono,
                "tipo": "ABONO",
                "orden_id": orden_id,
                "orden_consecutivo": orden_consecutivo,
                "idempotency_key": leg_key,
                "monto": monto,
                "metodo_pago": metodo,
                "caja_nombre": req_caja_nombre,
                "sesion_caja_id": ses_id,
                "cajero_nombre": cajero,
                "observaciones": obs,
                "hora": hora_op,
                "created_at": abono_iso,
                "flujo_seq": next_off_seq()
            }));
        }

        // Actualizar abonosCreditoHoy y creditosClientes en estado local
        if let Some(obj) = root.as_object_mut() {
            let ab_arr = obj
                .entry("abonosCreditoHoy".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(arr) = ab_arr.as_array_mut() {
                for m in &new_movs {
                    arr.push(m.clone());
                }
            }

            if let Some(clientes) = obj.get_mut("creditosClientes").and_then(|v| v.as_array_mut()) {
                let total_abono: f64 = new_movs
                    .iter()
                    .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                    .sum();
                let match_idx = if let Some(ref cid) = cliente_id {
                    clientes.iter().position(|c| {
                        c.get("cliente_id")
                            .and_then(|v| v.as_str())
                            .map(|id| id.trim() == cid.as_str())
                            .unwrap_or(false)
                    })
                } else {
                    None
                }
                .or_else(|| {
                    if telefono_norm.len() >= 7 {
                        clientes.iter().position(|c| {
                            let c_tel = Self::normalize_phone_digits(
                                c.get("cliente_telefono").and_then(|v| v.as_str()).unwrap_or(""),
                            );
                            c_tel.len() >= 7 && c_tel == telefono_norm
                        })
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    clientes.iter().position(|c| {
                        c.get("cliente_nombre")
                            .and_then(|v| v.as_str())
                            .map(|n| n.trim().eq_ignore_ascii_case(&cliente))
                            .unwrap_or(false)
                    })
                });
                if let Some(idx) = match_idx {
                    if let Some(c_obj) = clientes[idx].as_object_mut() {
                        if let Some(ref cid) = cliente_id {
                            if c_obj
                                .get("cliente_id")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().is_empty())
                                .unwrap_or(true)
                            {
                                c_obj.insert("cliente_id".to_string(), serde_json::json!(cid));
                            }
                        }
                        let prev_ab = c_obj.get("total_abonos").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let prev_saldo = c_obj.get("saldo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        c_obj.insert("total_abonos".to_string(), serde_json::json!(prev_ab + total_abono));
                        c_obj.insert("saldo".to_string(), serde_json::json!((prev_saldo - total_abono).max(0.0)));
                        let movs_entry = c_obj
                            .entry("movimientos".to_string())
                            .or_insert_with(|| serde_json::json!([]));
                        if let Some(m_arr) = movs_entry.as_array_mut() {
                            for m in new_movs.into_iter().rev() {
                                m_arr.insert(0, m);
                            }
                        }
                    }
                }
            }
        }

        let _ = ef_delta;
        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_devolucion_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        is_full_ticket: bool,
        req_caja_nombre: &str,
        fecha_op: &str,
        hora_op: &str,
        iso_now: &str,
        op_id: &str,
    ) {
        let ses_id = Self::resolve_active_session_id_for_caja(root, req_caja_nombre, op_json);
        let metodo = op_json
            .get("metodo_reembolso")
            .and_then(|v| v.as_str())
            .unwrap_or("EFECTIVO")
            .trim()
            .to_uppercase();
        let ord_id = op_json
            .get("orden_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let item_id = op_json
            .get("item_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cant_dev = op_json
            .get("cantidad_devuelta")
            .and_then(|v| v.as_f64())
            .unwrap_or(1.0)
            .max(0.0);
        let motivo = op_json
            .get("motivo")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let afecta_costo = op_json
            .get("afecta_costo")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

        // Resolver consecutivo y valor por defecto desde la orden si no vino valor_devuelto_manual
        let mut ord_cons = String::new();
        let mut prod_name = if is_full_ticket {
            "TICKET COMPLETO".to_string()
        } else {
            "Ítem devuelto".to_string()
        };
        let mut derived_val = 0.0;
        if let Some(ordenes) = root.get("ordenes").and_then(|v| v.as_array()) {
            if let Some(ord) = ordenes
                .iter()
                .find(|o| o.get("id").and_then(|v| v.as_str()).unwrap_or("") == ord_id)
            {
                ord_cons = ord
                    .get("consecutivo")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if is_full_ticket {
                    derived_val = ord
                        .get("gran_total")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                } else if let Some(ref iid) = item_id {
                    if let Some(it) = ord
                        .get("items")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| {
                            arr.iter().find(|i| i.get("id").and_then(|v| v.as_str()) == Some(iid))
                        })
                    {
                        prod_name = it
                            .get("nombre_producto")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Ítem devuelto")
                            .to_string();
                        let pu = it
                            .get("precio_unitario")
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        derived_val = pu * cant_dev;
                    }
                }
            }
        }
        let valor_dev = op_json
            .get("valor_devuelto_manual")
            .or_else(|| op_json.get("valor_devuelto"))
            .and_then(|v| v.as_f64())
            .unwrap_or(derived_val)
            .max(0.0);

        let already_dev = !op_id.is_empty()
            && root
                .get("devolucionesDia")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .any(|d| d.get("id").and_then(|v| v.as_str()) == Some(op_id))
                })
                .unwrap_or(false);
        if already_dev {
            Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
            return;
        }

        if metodo == "EFECTIVO" && valor_dev > 0.0 {
            let next_dev =
                Self::bump_session_map_value(root, "devolucionesPorSesion", &ses_id, valor_dev);
            if let Some(obj) = root.as_object_mut() {
                obj.insert("devolucionesEfectivoHoy".to_string(), serde_json::json!(next_dev));
            }
        }

        if let Some(obj) = root.as_object_mut() {
            let arr = obj
                .entry("devolucionesDia".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(a) = arr.as_array_mut() {
                a.push(serde_json::json!({
                    "id": op_id,
                    "fecha": fecha_op,
                    "orden_id": ord_id,
                    "orden_consecutivo": ord_cons,
                    "caja_nombre": req_caja_nombre,
                    "sesion_caja_id": if ses_id.is_empty() { serde_json::Value::Null } else { serde_json::json!(ses_id) },
                    "item_id": item_id,
                    "nombre_producto": prod_name,
                    "cantidad_devuelta": cant_dev,
                    "valor_devuelto": valor_dev,
                    "metodo_reembolso": metodo,
                    "motivo": motivo,
                    "afecta_costo": afecta_costo,
                    "hora": hora_op,
                    "created_at": iso_now,
                    "flujo_seq": next_off_seq()
                }));
            }
        }
        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);
    }

    fn compute_shift_totals_on_root(
        root: &serde_json::Value,
        ses_id: &str,
        caja_nombre: &str,
        base_inicial: f64,
    ) -> serde_json::Value {
        let mut ventas_efectivo = 0.0;
        let mut ventas_datafono = 0.0;
        let mut ventas_transferencia = 0.0;
        let mut ventas_credito = 0.0;
        let mut total_propinas = 0.0;

        if let Some(ordenes) = root.get("ordenes").and_then(|v| v.as_array()) {
            for ord in ordenes {
                if ord.get("estado").and_then(|v| v.as_str()) != Some("FACTURADA") {
                    continue;
                }
                let metodo = ord
                    .get("metodo_pago")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if metodo == "CONSUMO_INTERNO" {
                    continue;
                }
                let ord_ses = ord
                    .get("sesion_caja_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let matches_session = if !ses_id.is_empty() {
                    if !ord_ses.is_empty() {
                        ord_ses == ses_id
                    } else {
                        false
                    }
                } else {
                    ord.get("caja_nombre")
                        .and_then(|v| v.as_str())
                        .map(|c| c.eq_ignore_ascii_case(caja_nombre))
                        .unwrap_or(true)
                };
                if !matches_session {
                    continue;
                }
                // Nota: pago_efectivo ya incluye la porción en efectivo de propina cobrada en PosCheckoutModal;
                // por eso NO se suma propina aparte a efectivo_esperado (coincide 100% con PosCashCutView y rpc_calcular_cierre_caja).
                ventas_efectivo += ord.get("pago_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                ventas_datafono += ord.get("pago_datafono").and_then(|v| v.as_f64()).unwrap_or(0.0);
                ventas_transferencia += ord.get("pago_transferencia").and_then(|v| v.as_f64()).unwrap_or(0.0);
                ventas_credito += ord.get("pago_credito").and_then(|v| v.as_f64()).unwrap_or(0.0);
                total_propinas += ord.get("propina").and_then(|v| v.as_f64()).unwrap_or(0.0);
            }
        }

        let read_ses_or_top = |map_key: &str, top_key: &str| -> f64 {
            if let Some(map) = root.get(map_key).and_then(|v| v.as_object()) {
                if !ses_id.is_empty() {
                    return map.get(ses_id).and_then(|v| v.as_f64()).unwrap_or(0.0);
                }
                if !map.is_empty() {
                    return 0.0;
                }
            }
            root.get(top_key).and_then(|v| v.as_f64()).unwrap_or(0.0)
        };

        let entradas_efectivo = read_ses_or_top("entradasPorSesion", "entradasEfectivoHoy");
        let abonos_efectivo = read_ses_or_top("abonosPorSesion", "abonosEfectivoHoy");
        let abonos_datafono = read_ses_or_top("abonosDatafonoPorSesion", "abonosDatafonoHoy");
        let abonos_transferencia = read_ses_or_top("abonosTransferenciaPorSesion", "abonosTransferenciaHoy");
        let devoluciones_efectivo = read_ses_or_top("devolucionesPorSesion", "devolucionesEfectivoHoy");
        let salidas_caja = if let Some(map) = root.get("salidasPorSesion").and_then(|v| v.as_object()) {
            if !ses_id.is_empty() {
                map.get(ses_id).and_then(|v| v.as_f64()).unwrap_or(0.0)
            } else {
                0.0
            }
        } else {
            root.get("salidasPorCaja")
                .and_then(|v| v.as_object())
                .and_then(|m| {
                    m.iter()
                        .find(|(k, _)| k.eq_ignore_ascii_case(caja_nombre))
                        .and_then(|(_, v)| v.as_f64())
                })
                .unwrap_or_else(|| root.get("salidasDiaCaja").and_then(|v| v.as_f64()).unwrap_or(0.0))
        };

        let total_vendido = ventas_efectivo + ventas_datafono + ventas_transferencia + ventas_credito;
        let efectivo_esperado_raw = (base_inicial
            + ventas_efectivo
            + abonos_efectivo
            + entradas_efectivo
            - salidas_caja
            - devoluciones_efectivo)
            .max(0.0);
        let efectivo_esperado = round_cop_50(efectivo_esperado_raw);
        let datafono_esperado = (ventas_datafono + abonos_datafono).max(0.0);
        let transferencia_esperada = (ventas_transferencia + abonos_transferencia).max(0.0);

        serde_json::json!({
            "baseInicial": base_inicial,
            "ventasEfectivo": ventas_efectivo,
            "ventasDatafono": ventas_datafono,
            "ventasTransf": ventas_transferencia,
            "ventasCredito": ventas_credito,
            "totalPropinas": total_propinas,
            "totalAbonosEfectivo": abonos_efectivo,
            "totalAbonosDatafono": abonos_datafono,
            "totalAbonosTransferencia": abonos_transferencia,
            "datafonoEsperado": datafono_esperado,
            "transferenciaEsperada": transferencia_esperada,
            "totalEntradasEfectivo": entradas_efectivo,
            "totalDevolucionesEfectivo": devoluciones_efectivo,
            "totalSalidasCaja": salidas_caja,
            "totalVendidoPos": total_vendido,
            "totalVendido": total_vendido,
            "efectivoEsperado": efectivo_esperado
        })
    }

    /// Aplica FACTURAR_SUBCUENTA_ORDEN sobre `root`.
    /// Retorna Ok(json) con `redirect_full_parent: true` si cubre el 100% de los ítems pendientes
    /// del padre (para que el caller libere la mesa vía el flujo normal de FACTURAR_ORDEN).
    /// En cobro parcial, JAMÁS libera `root["mesas"]`.
    #[allow(clippy::too_many_arguments)]
    fn apply_facturar_subcuenta_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        fecha_op: &str,
        iso_now: &str,
        consecutivo_child: Option<&str>,
        ts_u64: u64,
        ignore_lock_on_replay: bool,
    ) -> Result<serde_json::Value, serde_json::Value> {
        let orden_origen_id = op_json
            .get("orden_origen_id")
            .or_else(|| op_json.get("orden_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let sub_orden_id = op_json
            .get("sub_orden_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if orden_origen_id.is_empty() {
            return Err(serde_json::json!({
                "success": false,
                "error": "orden_origen_id es requerido para facturar subcuenta."
            }));
        }
        if sub_orden_id.is_empty() {
            return Err(serde_json::json!({
                "success": false,
                "error": "sub_orden_id es requerido para facturar subcuenta."
            }));
        }

        // 1. Idempotencia si sub_orden_id ya existe en FACTURADA
        if let Some(existing_sub) = root
            .get("ordenes")
            .and_then(|v| v.as_array())
            .and_then(|arr| {
                arr.iter().find(|o| {
                    o.get("id").and_then(|v| v.as_str()).unwrap_or("") == sub_orden_id
                        && o.get("estado").and_then(|v| v.as_str()).unwrap_or("") == "FACTURADA"
                })
            })
            .cloned()
        {
            let parent_snap = root
                .get("ordenes")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter()
                        .find(|o| o.get("id").and_then(|v| v.as_str()).unwrap_or("") == orden_origen_id)
                })
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            return Ok(serde_json::json!({
                "success": true,
                "alreadyInvoiced": true,
                "orden": existing_sub,
                "orden_padre": parent_snap
            }));
        }

        // 2. Validación estricta de cliente a crédito (WP-F4-06)
        let req_pago_cred = op_json
            .get("pago_credito")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let req_metodo_up = op_json
            .get("metodo_pago")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_uppercase();
        let has_credit_detail = op_json
            .get("pagos_detalle")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter().any(|p| {
                    p.get("metodo_pago")
                        .and_then(|m| m.as_str())
                        .map(|s| s.trim().eq_ignore_ascii_case("CREDITO"))
                        .unwrap_or(false)
                        && p.get("monto_aplicado").and_then(|v| v.as_f64()).unwrap_or(0.0) > 0.0
                })
            })
            .unwrap_or(false);
        let requires_credit_client = req_metodo_up != "CONSUMO_INTERNO"
            && (req_pago_cred > 0.0 || req_metodo_up == "CREDITO" || has_credit_detail);

        let mut canonical_credit_client: Option<(String, String, String)> = None;
        if requires_credit_client && !ignore_lock_on_replay {
            let eff_cli_id = op_json
                .get("cliente_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if eff_cli_id.is_empty() {
                return Err(serde_json::json!({
                    "success": false,
                    "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                    "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                }));
            }
            let matched_cli = root
                .get("clientes")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter().find(|c| {
                        c.get("id").and_then(|i| i.as_str()).map(|s| s.trim())
                            == Some(eff_cli_id.as_str())
                            && c.get("activo").and_then(|a| a.as_bool()).unwrap_or(true)
                    })
                })
                .cloned();
            match matched_cli {
                Some(cli_val) => {
                    let cid = cli_val
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let cnom = cli_val
                        .get("nombre")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let ctel = cli_val
                        .get("telefono")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if cid.is_empty() || cnom.is_empty() {
                        return Err(serde_json::json!({
                            "success": false,
                            "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                            "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                        }));
                    }
                    canonical_credit_client = Some((cid, cnom, ctel));
                }
                None => {
                    return Err(serde_json::json!({
                        "success": false,
                        "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                        "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                    }));
                }
            }
        }

        // 3. Construir mapa de selecciones { item_id -> (qty, new_item_id) }
        let mut sel_map: std::collections::HashMap<String, (f64, Option<String>)> =
            std::collections::HashMap::new();
        if let Some(sels) = op_json.get("selections").and_then(|v| v.as_array()) {
            for s in sels {
                let iid = s
                    .get("item_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let qty = s.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if iid.is_empty() || qty <= 0.0 {
                    continue;
                }
                let new_iid = s
                    .get("new_item_id")
                    .and_then(|v| v.as_str())
                    .map(|x| x.trim().to_string())
                    .filter(|x| !x.is_empty());
                let entry = sel_map.entry(iid).or_insert((0.0, None));
                entry.0 += qty;
                if new_iid.is_some() {
                    entry.1 = new_iid;
                }
            }
        }

        let active_ses_for_factura =
            Self::resolve_active_session_id_for_caja(root, req_caja_nombre, op_json);
        let alias_map = root
            .get("localSessionAliasMap")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();

        // 4. Evaluar orden padre e ítems activos
        let parent_idx = root
            .get("ordenes")
            .and_then(|v| v.as_array())
            .and_then(|arr| {
                arr.iter()
                    .position(|o| o.get("id").and_then(|v| v.as_str()).unwrap_or("") == orden_origen_id)
            });
        let parent_idx = match parent_idx {
            Some(i) => i,
            None => {
                return Err(serde_json::json!({
                    "success": false,
                    "error": "Orden padre no encontrada en LAN para cobro dividido."
                }));
            }
        };

        let parent_snapshot = root["ordenes"][parent_idx].clone();
        let cur_est = parent_snapshot
            .get("estado")
            .and_then(|v| v.as_str())
            .unwrap_or("ABIERTA");
        if cur_est == "FACTURADA" {
            return Err(serde_json::json!({
                "success": false,
                "code": "ALREADY_INVOICED",
                "error": "Este ticket ya fue cobrado en otra caja."
            }));
        }
        if !ignore_lock_on_replay {
            let locked_by = parent_snapshot
                .get("bloqueada_cobro_por")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let locked_until = parent_snapshot
                .get("bloqueada_cobro_hasta_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            if !locked_by.is_empty()
                && !locked_by.eq_ignore_ascii_case(req_caja_nombre)
                && locked_until > ts_u64
            {
                return Err(serde_json::json!({
                    "success": false,
                    "code": "ORDER_LOCKED_BY_OTHER_CAJA",
                    "error": format!("Esta cuenta está siendo cobrada en {}.", locked_by)
                }));
            }
        }

        let parent_items = parent_snapshot
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let mut active_count = 0usize;
        let mut matched_count = 0usize;
        let mut covers_all = true;

        for it in &parent_items {
            if it.get("estado_comanda").and_then(|v| v.as_str()) == Some("ANULADO") {
                continue;
            }
            active_count += 1;
            let iid = it.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let qty_orig = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(0.0);
            match sel_map.get(iid) {
                Some((qty_sel, _)) if *qty_sel > 0.0 => {
                    matched_count += 1;
                    if *qty_sel < qty_orig - 0.0001 {
                        covers_all = false;
                    }
                }
                _ => {
                    covers_all = false;
                }
            }
        }

        if active_count == 0 {
            return Err(serde_json::json!({
                "success": false,
                "code": "ORDER_EMPTY_NO_ACTIVE_ITEMS",
                "error": "La orden padre no tiene artículos activos para dividir."
            }));
        }
        if matched_count == 0 {
            return Err(serde_json::json!({
                "success": false,
                "code": "NO_MATCHING_SPLIT_ITEMS",
                "error": "Ninguno de los ítems seleccionados está activo en la orden padre."
            }));
        }

        if covers_all {
            return Ok(serde_json::json!({
                "redirect_full_parent": true,
                "orden_origen_id": orden_origen_id
            }));
        }

        // 5. Desdoblar/mover ítems seleccionados hacia la subcuenta con conservación exacta al peso
        let mut remaining_items: Vec<serde_json::Value> = Vec::new();
        let mut child_items: Vec<serde_json::Value> = Vec::new();

        for it in parent_items {
            if it.get("estado_comanda").and_then(|v| v.as_str()) == Some("ANULADO") {
                remaining_items.push(it);
                continue;
            }
            let iid = it
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let qty_orig = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let sub_orig = it.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0).round();
            let tarifa = it
                .get("tarifa_impuesto")
                .and_then(|v| v.as_f64())
                .unwrap_or(8.0);

            if let Some((qty_raw, new_iid_opt)) = sel_map.get(&iid) {
                let k = (*qty_raw).min(qty_orig);
                let is_int_gt1 = (qty_orig - qty_orig.round()).abs() < 0.0001 && qty_orig > 1.0;
                if k >= qty_orig - 0.0001 || !is_int_gt1 {
                    let mut moved = it;
                    if let Some(mo) = moved.as_object_mut() {
                        mo.insert("orden_id".to_string(), serde_json::json!(sub_orden_id));
                        mo.insert("estado_comanda".to_string(), serde_json::json!("ENTREGADO"));
                        mo.insert("estado_kds".to_string(), serde_json::json!("ENTREGADO"));
                    }
                    child_items.push(moved);
                } else {
                    let sub_child = ((sub_orig * k) / qty_orig).round();
                    let sub_remaining = sub_orig - sub_child;
                    let qty_remaining = qty_orig - k;
                    let imp_child = if tarifa > 0.0 {
                        (sub_child - (sub_child / (1.0 + tarifa / 100.0)).round()).max(0.0)
                    } else {
                        0.0
                    };
                    let imp_remaining = if tarifa > 0.0 {
                        (sub_remaining - (sub_remaining / (1.0 + tarifa / 100.0)).round()).max(0.0)
                    } else {
                        0.0
                    };

                    let mut rem = it.clone();
                    if let Some(ro) = rem.as_object_mut() {
                        ro.insert("cantidad".to_string(), serde_json::json!(qty_remaining));
                        ro.insert("subtotal".to_string(), serde_json::json!(sub_remaining));
                        ro.insert("impuesto_valor".to_string(), serde_json::json!(imp_remaining));
                    }
                    remaining_items.push(rem);

                    let mut ch = it;
                    if let Some(co) = ch.as_object_mut() {
                        let new_id = new_iid_opt
                            .clone()
                            .unwrap_or_else(|| format!("{}-split-{}", iid, &sub_orden_id[..sub_orden_id.len().min(8)]));
                        co.insert("id".to_string(), serde_json::json!(new_id));
                        co.insert("orden_id".to_string(), serde_json::json!(sub_orden_id));
                        co.insert("cantidad".to_string(), serde_json::json!(k));
                        co.insert("subtotal".to_string(), serde_json::json!(sub_child));
                        co.insert("impuesto_valor".to_string(), serde_json::json!(imp_child));
                        co.insert("estado_comanda".to_string(), serde_json::json!("ENTREGADO"));
                        co.insert("estado_kds".to_string(), serde_json::json!("ENTREGADO"));
                    }
                    child_items.push(ch);
                }
            } else {
                remaining_items.push(it);
            }
        }

        // Actualizar orden padre in-place (permanece ABIERTA/PRECUENTA)
        let mut updated_parent_out = serde_json::Value::Null;
        if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
            if let Some(parent_mut) = ordenes.get_mut(parent_idx) {
                if let Some(po) = parent_mut.as_object_mut() {
                    po.insert("items".to_string(), serde_json::json!(remaining_items));
                    po.insert("updated_at".to_string(), serde_json::json!(iso_now));
                }
                Self::recalculate_order_totals_with_tax(parent_mut);
                updated_parent_out = parent_mut.clone();
            }
        }

        // Construir O_child FACTURADA con estado_cocina = ENTREGADO y trazabilidad [SPLIT-PARENT:...]
        let mut child_ord = parent_snapshot;
        let nota_usuario = op_json
            .get("observaciones")
            .or_else(|| op_json.get("nota"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let split_tag = format!("[SPLIT-PARENT:{}]", orden_origen_id);
        let mut obs_child = if nota_usuario.is_empty() {
            split_tag.clone()
        } else if nota_usuario.contains(&split_tag) {
            nota_usuario.to_string()
        } else {
            format!("{} {}", split_tag, nota_usuario)
        };
        if let Some(cons) = consecutivo_child {
            let ref_tag = format!("[REF-OFFLINE: {}]", cons);
            if cons.starts_with("OFF-") && !obs_child.contains(&ref_tag) {
                obs_child = format!("{} {}", obs_child, ref_tag);
            }
        }

        if let Some(co) = child_ord.as_object_mut() {
            co.insert("id".to_string(), serde_json::json!(sub_orden_id));
            co.insert("estado".to_string(), serde_json::json!("FACTURADA"));
            co.insert("estado_cocina".to_string(), serde_json::json!("ENTREGADO"));
            co.insert("costo_domicilio".to_string(), serde_json::json!(0));
            co.insert("propina".to_string(), serde_json::json!(0));
            co.insert("descuento".to_string(), serde_json::json!(0));
            co.insert("observaciones".to_string(), serde_json::json!(obs_child));
            co.insert("bloqueada_cobro_por".to_string(), serde_json::Value::Null);
            co.insert("bloqueada_cobro_hasta_ms".to_string(), serde_json::Value::Null);
            co.insert("caja_nombre".to_string(), serde_json::json!(req_caja_nombre));
            co.insert("fecha".to_string(), serde_json::json!(fecha_op));
            co.insert("pagado_at".to_string(), serde_json::json!(iso_now));
            co.insert("closed_at".to_string(), serde_json::json!(iso_now));
            co.insert("created_at".to_string(), serde_json::json!(iso_now));
            co.insert("updated_at".to_string(), serde_json::json!(iso_now));
            co.insert("items".to_string(), serde_json::json!(child_items));
            co.insert("pagos_detalle".to_string(), serde_json::json!([]));
            if let Some(cons) = consecutivo_child {
                co.insert("consecutivo".to_string(), serde_json::json!(cons));
                if cons.starts_with("OFF-") {
                    co.insert("consecutivo_offline".to_string(), serde_json::json!(cons));
                }
            } else {
                co.insert("consecutivo".to_string(), serde_json::Value::Null);
            }
            for field in [
                "sesion_caja_id",
                "caja_id",
                "cajero_nombre",
                "cliente_id",
                "cliente_nombre",
                "cliente_telefono",
                "area_consumo",
                "pagos_detalle",
                "metodo_pago",
                "pago_efectivo",
                "pago_datafono",
                "pago_transferencia",
                "pago_credito",
                "efectivo_recibido",
                "cambio_entregado",
            ] {
                if let Some(val) = op_json.get(field).cloned() {
                    co.insert(field.to_string(), val);
                }
            }
            if let Some((cid, cnom, ctel)) = canonical_credit_client {
                co.insert("cliente_id".to_string(), serde_json::json!(cid));
                co.insert("cliente_nombre".to_string(), serde_json::json!(cnom));
                co.insert("cliente_telefono".to_string(), serde_json::json!(ctel));
            }
            let cur_ses = co
                .get("sesion_caja_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let canonical_ses = if !cur_ses.is_empty() {
                alias_map
                    .get(&cur_ses)
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(cur_ses)
            } else {
                active_ses_for_factura
            };
            if !canonical_ses.is_empty() {
                co.insert("sesion_caja_id".to_string(), serde_json::json!(canonical_ses));
            }
            co.insert("flujo_seq".to_string(), serde_json::json!(next_off_seq()));
        }

        Self::recalculate_order_totals_with_tax(&mut child_ord);

        let is_consumo_interno =
            child_ord.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO");
        let pago_credito_child = child_ord
            .get("pago_credito")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);

        if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
            ordenes.insert(0, child_ord.clone());
        }

        if is_consumo_interno {
            Self::upsert_consumo_interno_hoy(root, child_ord.clone());
        } else if pago_credito_child > 0.0 {
            Self::apply_cargo_credito_on_root(root, &child_ord);
        }

        // Blindaje Trampa A: JAMÁS liberar root["mesas"] en cobro parcial.
        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);

        Ok(serde_json::json!({
            "success": true,
            "alreadyInvoiced": false,
            "orden": child_ord,
            "orden_padre": updated_parent_out
        }))
    }

    fn apply_cierre_turno_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        req_caja_nombre: &str,
        is_total: bool,
        hora_cierre: &str,
    ) -> Result<serde_json::Value, String> {
        // Protección Fase 2 WP-08: bloquear Corte Z mientras existan domicilios EN_DOMICILIO_POR_COBRAR
        if is_total {
            let pending_dom_count = root
                .get("ordenes")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter(|o| {
                            let est = o.get("estado").and_then(|v| v.as_str()).unwrap_or("");
                            let est_dom = o.get("estado_domicilio").and_then(|v| v.as_str()).unwrap_or("");
                            (est == "ABIERTA" || est == "PRECUENTA") && est_dom == "EN_DOMICILIO_POR_COBRAR"
                        })
                        .count()
                })
                .unwrap_or(0);
            if pending_dom_count > 0 {
                return Err(format!(
                    "No se puede ejecutar Corte Z: existen {} domicilio(s) en ruta pendientes por cobrar (EN_DOMICILIO_POR_COBRAR).",
                    pending_dom_count
                ));
            }
        }

        let next_ses_estado = if is_total { "CERRADA_TOTAL" } else { "CERRADA_PARCIAL" };
        let tipo_cierre = if is_total { "TOTAL" } else { "PARCIAL" };
        let ef_contado = op_json
            .get("efectivo_contado")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let dat_contado = op_json
            .get("datafonos_contados")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let trf_contado = op_json
            .get("transferencias_contadas")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let obs_cierre = op_json
            .get("observaciones")
            .and_then(|v| v.as_str())
            .unwrap_or("");

        let ses_id = Self::resolve_active_session_id_for_caja(root, req_caja_nombre, op_json);
        let matches_target_session = |s: &serde_json::Value| -> bool {
            let id_match = !ses_id.is_empty()
                && s.get("id").and_then(|v| v.as_str()) == Some(&ses_id);
            if id_match {
                return true;
            }
            let estado_ok = s.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA");
            let caja_match = s
                .get("caja_nombre")
                .and_then(|c| c.as_str())
                .map(|c| c.trim().eq_ignore_ascii_case(req_caja_nombre.trim()))
                .unwrap_or(false);
            estado_ok && caja_match
        };
        let extract_base_inicial = |s: &serde_json::Value| -> Option<f64> {
            s.get("efectivo_inicial")
                .or_else(|| s.get("base_inicial"))
                .and_then(|v| v.as_f64())
        };
        let base_inicial = root
            .get("sesionesHoy")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.iter().find(|s| matches_target_session(s)))
            .and_then(extract_base_inicial)
            .or_else(|| {
                root.get("sesiones")
                    .and_then(|v| v.as_array())
                    .and_then(|arr| arr.iter().find(|s| matches_target_session(s)))
                    .and_then(extract_base_inicial)
            })
            .or_else(|| {
                root.get("sesionesPorCaja")
                    .and_then(|v| v.as_object())
                    .and_then(|m| {
                        m.iter()
                            .find(|(k, v)| {
                                k.trim().eq_ignore_ascii_case(req_caja_nombre.trim())
                                    || matches_target_session(v)
                            })
                            .and_then(|(_, v)| extract_base_inicial(v))
                    })
            })
            .or_else(|| {
                root.get("sesionActiva")
                    .filter(|s| !s.is_null() && matches_target_session(s))
                    .and_then(extract_base_inicial)
            })
            .unwrap_or(0.0);

        let totals = Self::compute_shift_totals_on_root(root, &ses_id, req_caja_nombre, base_inicial);
        let ventas_ef = totals["ventasEfectivo"].as_f64().unwrap_or(0.0);
        let ventas_dat = totals["ventasDatafono"].as_f64().unwrap_or(0.0);
        let ventas_trf = totals["ventasTransf"].as_f64().unwrap_or(0.0);
        let ventas_cred = totals["ventasCredito"].as_f64().unwrap_or(0.0);
        let total_propinas = totals["totalPropinas"].as_f64().unwrap_or(0.0);
        let total_vendido = totals["totalVendido"].as_f64().unwrap_or(0.0);
        let total_salidas = totals["totalSalidasCaja"].as_f64().unwrap_or(0.0);
        let abonos_ef = totals["totalAbonosEfectivo"].as_f64().unwrap_or(0.0);
        let abonos_dat = totals["totalAbonosDatafono"].as_f64().unwrap_or(0.0);
        let abonos_trf = totals["totalAbonosTransferencia"].as_f64().unwrap_or(0.0);
        let dat_esperado = totals["datafonoEsperado"].as_f64().unwrap_or(ventas_dat + abonos_dat);
        let trf_esperada = totals["transferenciaEsperada"].as_f64().unwrap_or(ventas_trf + abonos_trf);
        let entradas_ef = totals["totalEntradasEfectivo"].as_f64().unwrap_or(0.0);
        let dev_ef = totals["totalDevolucionesEfectivo"].as_f64().unwrap_or(0.0);
        let ef_esperado = totals["efectivoEsperado"].as_f64().unwrap_or(0.0);
        let diferencia = (ef_contado - ef_esperado).round();
        let diferencia_dat = (dat_contado - dat_esperado).round();
        let diferencia_trf = (trf_contado - trf_esperada).round();
        let diferencia_total = (diferencia + diferencia_dat + diferencia_trf).round();
        let estado_cuadre = if diferencia_total.abs() < 0.5 {
            "EXACTO"
        } else if diferencia_total > 0.0 {
            "SOBRANTE"
        } else {
            "FALTANTE"
        };

        if let Some(obj) = root.as_object_mut() {
            let mut closed_sesion_fecha: Option<String> = None;
            for arr_key in ["sesiones", "sesionesHoy"] {
                if let Some(sesiones) = obj.get_mut(arr_key).and_then(|s| s.as_array_mut()) {
                    if let Some(target) = sesiones.iter_mut().find(|s| {
                        let id_match = !ses_id.is_empty()
                            && s.get("id").and_then(|v| v.as_str()) == Some(&ses_id);
                        let open_match = s.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA")
                            && s.get("caja_nombre")
                                .and_then(|c| c.as_str())
                                .map(|c| c.eq_ignore_ascii_case(req_caja_nombre))
                                .unwrap_or(true);
                        id_match || open_match
                    }) {
                        if closed_sesion_fecha.is_none() {
                            closed_sesion_fecha = target
                                .get("fecha")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                        }
                        if let Some(s_obj) = target.as_object_mut() {
                            s_obj.insert("estado".to_string(), serde_json::json!(next_ses_estado));
                            s_obj.insert("tipo_cierre".to_string(), serde_json::json!(tipo_cierre));
                            s_obj.insert("ventas_efectivo".to_string(), serde_json::json!(ventas_ef));
                            s_obj.insert("ventas_datafono".to_string(), serde_json::json!(ventas_dat));
                            s_obj.insert("ventas_transferencia".to_string(), serde_json::json!(ventas_trf));
                            s_obj.insert("ventas_credito".to_string(), serde_json::json!(ventas_cred));
                            s_obj.insert("total_propinas".to_string(), serde_json::json!(total_propinas));
                            s_obj.insert("total_vendido".to_string(), serde_json::json!(total_vendido));
                            s_obj.insert("total_salidas_calc".to_string(), serde_json::json!(total_salidas));
                            s_obj.insert("total_salidas".to_string(), serde_json::json!(total_salidas));
                            s_obj.insert("abonos_efectivo".to_string(), serde_json::json!(abonos_ef));
                            s_obj.insert("abonos_datafono".to_string(), serde_json::json!(abonos_dat));
                            s_obj.insert("abonos_transferencia".to_string(), serde_json::json!(abonos_trf));
                            s_obj.insert("entradas_efectivo".to_string(), serde_json::json!(entradas_ef));
                            s_obj.insert("devoluciones_efectivo".to_string(), serde_json::json!(dev_ef));
                            s_obj.insert("efectivo_esperado".to_string(), serde_json::json!(ef_esperado));
                            s_obj.insert("datafono_esperado".to_string(), serde_json::json!(dat_esperado));
                            s_obj.insert("transferencia_esperada".to_string(), serde_json::json!(trf_esperada));
                            s_obj.insert("efectivo_cierre".to_string(), serde_json::json!(ef_contado));
                            s_obj.insert("diferencia_cuadre".to_string(), serde_json::json!(diferencia));
                            s_obj.insert("diferencia_efectivo".to_string(), serde_json::json!(diferencia));
                            s_obj.insert("diferencia_datafono".to_string(), serde_json::json!(diferencia_dat));
                            s_obj.insert("diferencia_transferencia".to_string(), serde_json::json!(diferencia_trf));
                            s_obj.insert("diferencia_total".to_string(), serde_json::json!(diferencia_total));
                            s_obj.insert("estado_cuadre".to_string(), serde_json::json!(estado_cuadre));
                            s_obj.insert("valor_datafonos".to_string(), serde_json::json!(dat_contado));
                            s_obj.insert("valor_otros_medios".to_string(), serde_json::json!(trf_contado));
                            s_obj.insert("hora_cierre".to_string(), serde_json::json!(hora_cierre));
                            if !obs_cierre.is_empty() {
                                s_obj.insert("observaciones".to_string(), serde_json::json!(obs_cierre));
                            }
                        }
                    }
                }
            }

            if let Some(map) = obj.get_mut("sesionesPorCaja").and_then(|v| v.as_object_mut()) {
                let keys_to_remove: Vec<String> = map
                    .keys()
                    .filter(|k| k.eq_ignore_ascii_case(req_caja_nombre))
                    .cloned()
                    .collect();
                for k in keys_to_remove {
                    map.remove(&k);
                }
            }
            obj.insert("sesionActiva".to_string(), serde_json::Value::Null);
            // Limpiar acumuladores activos del turno saliente
            obj.insert("salidasDiaCaja".to_string(), serde_json::json!(0.0));
            obj.insert("entradasEfectivoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosEfectivoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosDatafonoHoy".to_string(), serde_json::json!(0.0));
            obj.insert("abonosTransferenciaHoy".to_string(), serde_json::json!(0.0));
            obj.insert("devolucionesEfectivoHoy".to_string(), serde_json::json!(0.0));
            if let Some(sm) = obj.get_mut("salidasPorCaja").and_then(|v| v.as_object_mut()) {
                sm.insert(req_caja_nombre.to_string(), serde_json::json!(0.0));
            }
            let closed_map = obj
                .entry("jornadaCerradaPorCaja".to_string())
                .or_insert_with(|| serde_json::json!({}));
            if let Some(cm) = closed_map.as_object_mut() {
                cm.insert(req_caja_nombre.to_string(), serde_json::json!(is_total));
            }
            if is_total {
                let effective_closed_fecha = closed_sesion_fecha
                    .unwrap_or_else(|| colombia_date_str_from_ms(now_millis()));
                let closed_fecha_map = obj
                    .entry("jornadaCerradaFechaPorCaja".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(fm) = closed_fecha_map.as_object_mut() {
                    fm.insert(
                        req_caja_nombre.to_string(),
                        serde_json::json!(effective_closed_fecha),
                    );
                }
            }
        }

        Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre);

        Ok(serde_json::json!({
            "tipoCierre": tipo_cierre,
            "baseInicial": base_inicial,
            "ventasEfectivo": ventas_ef,
            "ventasDatafono": ventas_dat,
            "ventasTransf": ventas_trf,
            "ventasCredito": ventas_cred,
            "totalAbonosEfectivo": abonos_ef,
            "totalAbonosDatafono": abonos_dat,
            "totalAbonosTransferencia": abonos_trf,
            "datafonoEsperado": dat_esperado,
            "transferenciaEsperada": trf_esperada,
            "totalEntradasEfectivo": entradas_ef,
            "totalDevolucionesEfectivo": dev_ef,
            "totalVendidoPos": total_vendido,
            "totalVendido": total_vendido,
            "totalSalidasCaja": total_salidas,
            "efectivoEsperado": ef_esperado,
            "efectivoContado": ef_contado,
            "diferenciaEfectivo": diferencia,
            "datafono_esperado": dat_esperado,
            "transferencia_esperada": trf_esperada,
            "diferencia_efectivo": diferencia,
            "diferencia_datafono": diferencia_dat,
            "diferencia_transferencia": diferencia_trf,
            "diferencia_total": diferencia_total,
            "diferencia_cuadre": diferencia,
            "estado_cuadre": estado_cuadre
        }))
    }

    fn recompute_consolidado_and_flujo_on_root(
        root: &mut serde_json::Value,
        active_caja_nombre: &str,
    ) {
        let active_fecha = root
            .get("fecha")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                root.get("sesionActiva")
                    .and_then(|s| s.get("fecha"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| colombia_date_str_from_ms(now_millis()));

        let ordenes_snap = root
            .get("ordenes")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let abonos_snap = root
            .get("abonosCreditoHoy")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let movs_ef_snap = root
            .get("movimientosEfectivoTurno")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let devs_snap = root
            .get("devolucionesDia")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        // 1. Consolidar lista de sesiones del día actual (sesionesHoy + sesiones)
        let mut sessions_today: Vec<serde_json::Value> = Vec::new();
        for arr_key in ["sesionesHoy", "sesiones"] {
            if let Some(arr) = root.get(arr_key).and_then(|v| v.as_array()) {
                for s in arr {
                    let s_fecha = s.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if !s_fecha.is_empty() && s_fecha != active_fecha {
                        continue;
                    }
                    let sid = s.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if !sid.is_empty()
                        && sessions_today
                            .iter()
                            .any(|x| x.get("id").and_then(|v| v.as_str()) == Some(sid))
                    {
                        continue;
                    }
                    sessions_today.push(s.clone());
                }
            }
        }

        let mut sessions_count_by_caja: std::collections::HashMap<String, usize> =
            std::collections::HashMap::new();
        for s in &sessions_today {
            let cn = s
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            if !cn.is_empty() {
                *sessions_count_by_caja.entry(cn).or_insert(0) += 1;
            }
        }

        let read_map_f64 = |map_key: &str, sid: &str| -> Option<f64> {
            if sid.is_empty() {
                return None;
            }
            root.get(map_key)
                .and_then(|v| v.as_object())
                .and_then(|m| m.get(sid))
                .and_then(|v| v.as_f64())
        };

        // 2. Actualizar totales vivos en cada turno de sesionesHoy
        for s in sessions_today.iter_mut() {
            let sid = s
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let s_caja = s
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or("CAJA PRINCIPAL")
                .trim()
                .to_string();
            let s_estado = s
                .get("estado")
                .and_then(|v| v.as_str())
                .unwrap_or("ABIERTA")
                .to_string();
            let base_ini = s
                .get("efectivo_inicial")
                .or_else(|| s.get("base_inicial"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);

            let mut v_ef = 0.0;
            let mut v_dat = 0.0;
            let mut v_trf = 0.0;
            let mut v_cred = 0.0;
            let mut v_prop = 0.0;
            let mut matched_orders = 0usize;

            for ord in &ordenes_snap {
                if ord.get("estado").and_then(|v| v.as_str()) != Some("FACTURADA") {
                    continue;
                }
                if ord.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                    continue;
                }
                let ord_fecha = ord.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
                if !ord_fecha.is_empty() && ord_fecha != active_fecha {
                    continue;
                }
                let raw_ord_ses = ord
                    .get("sesion_caja_id")
                    .or_else(|| ord.get("sesion_id"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let ord_ses = Self::resolve_session_alias(root, raw_ord_ses);
                let is_match = if !ord_ses.is_empty() {
                    !sid.is_empty() && ord_ses == sid
                } else {
                    sessions_count_by_caja
                        .get(&s_caja.to_lowercase())
                        .copied()
                        .unwrap_or(0)
                        == 1
                        && ord
                            .get("caja_nombre")
                            .and_then(|v| v.as_str())
                            .map(|c| c.trim().eq_ignore_ascii_case(&s_caja))
                            .unwrap_or(false)
                };
                if !is_match {
                    continue;
                }
                matched_orders += 1;
                v_ef += ord.get("pago_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                v_dat += ord.get("pago_datafono").and_then(|v| v.as_f64()).unwrap_or(0.0);
                v_trf += ord.get("pago_transferencia").and_then(|v| v.as_f64()).unwrap_or(0.0);
                v_cred += ord.get("pago_credito").and_then(|v| v.as_f64()).unwrap_or(0.0);
                v_prop += ord.get("propina").and_then(|v| v.as_f64()).unwrap_or(0.0);
            }

            if matched_orders == 0 && s_estado != "ABIERTA" {
                let prev_vend = s
                    .get("total_vendido")
                    .or_else(|| s.get("venta_pos"))
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0);
                if prev_vend > 0.0 {
                    v_ef = s
                        .get("ventas_efectivo")
                        .or_else(|| s.get("total_efectivo"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    v_dat = s
                        .get("ventas_datafono")
                        .or_else(|| s.get("total_datafono"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    v_trf = s
                        .get("ventas_transferencia")
                        .or_else(|| s.get("total_transferencia"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    v_cred = s
                        .get("ventas_credito")
                        .or_else(|| s.get("total_credito"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    v_prop = s
                        .get("total_propinas")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                }
            }

            let ab_ef_list: f64 = abonos_snap
                .iter()
                .filter(|m| {
                    let ms = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty()
                        && ms == sid
                        && m.get("metodo_pago")
                            .and_then(|v| v.as_str())
                            .map(|x| x.eq_ignore_ascii_case("EFECTIVO"))
                            .unwrap_or(false)
                })
                .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .sum();
            let ab_dat_list: f64 = abonos_snap
                .iter()
                .filter(|m| {
                    let ms = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty()
                        && ms == sid
                        && m.get("metodo_pago")
                            .and_then(|v| v.as_str())
                            .map(|x| x.eq_ignore_ascii_case("DATAFONO"))
                            .unwrap_or(false)
                })
                .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .sum();
            let ab_trf_list: f64 = abonos_snap
                .iter()
                .filter(|m| {
                    let ms = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty()
                        && ms == sid
                        && m.get("metodo_pago")
                            .and_then(|v| v.as_str())
                            .map(|x| x.eq_ignore_ascii_case("TRANSFERENCIA"))
                            .unwrap_or(false)
                })
                .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .sum();

            let ab_ef = ab_ef_list.max(read_map_f64("abonosPorSesion", &sid).unwrap_or(0.0));
            let ab_dat = ab_dat_list.max(read_map_f64("abonosDatafonoPorSesion", &sid).unwrap_or(0.0));
            let ab_trf =
                ab_trf_list.max(read_map_f64("abonosTransferenciaPorSesion", &sid).unwrap_or(0.0));

            let ent_from_movs: f64 = movs_ef_snap
                .iter()
                .filter(|m| {
                    let ms = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty() && ms == sid && m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0) > 0.0
                })
                .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .sum();
            let sal_from_movs: f64 = movs_ef_snap
                .iter()
                .filter(|m| {
                    let ms = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty() && ms == sid && m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0) < 0.0
                })
                .map(|m| m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0).abs())
                .sum();

            let ent_ef = ent_from_movs.max(
                read_map_f64("entradasPorSesion", &sid).unwrap_or_else(|| {
                    s.get("entradas_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0)
                }),
            );
            let sal_ses = sal_from_movs.max(
                read_map_f64("salidasPorSesion", &sid).unwrap_or_else(|| {
                    s.get("total_salidas_calc")
                        .or_else(|| s.get("total_salidas"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0)
                }),
            );
            let dev_from_list: f64 = devs_snap
                .iter()
                .filter(|d| {
                    let ds = Self::resolve_session_alias(
                        root,
                        d.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    !sid.is_empty()
                        && ds == sid
                        && d.get("metodo_reembolso")
                            .and_then(|v| v.as_str())
                            .map(|x| x.eq_ignore_ascii_case("EFECTIVO"))
                            .unwrap_or(false)
                })
                .map(|d| d.get("valor_devuelto").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .sum();
            let dev_ef = dev_from_list.max(
                read_map_f64("devolucionesPorSesion", &sid).unwrap_or_else(|| {
                    s.get("devoluciones_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0)
                }),
            );

            let total_vend = v_ef + v_dat + v_trf + v_cred;
            let ef_esp = round_cop_50((base_ini + v_ef + ab_ef + ent_ef - sal_ses - dev_ef).max(0.0));
            let dat_esp = (v_dat + ab_dat).max(0.0).round();
            let trf_esp = (v_trf + ab_trf).max(0.0).round();

            if let Some(s_obj) = s.as_object_mut() {
                s_obj.insert("ventas_efectivo".to_string(), serde_json::json!(v_ef));
                s_obj.insert("total_efectivo".to_string(), serde_json::json!(v_ef));
                s_obj.insert("ventas_datafono".to_string(), serde_json::json!(v_dat));
                s_obj.insert("total_datafono".to_string(), serde_json::json!(v_dat));
                s_obj.insert("ventas_transferencia".to_string(), serde_json::json!(v_trf));
                s_obj.insert("total_transferencia".to_string(), serde_json::json!(v_trf));
                s_obj.insert("ventas_credito".to_string(), serde_json::json!(v_cred));
                s_obj.insert("total_credito".to_string(), serde_json::json!(v_cred));
                s_obj.insert("total_propinas".to_string(), serde_json::json!(v_prop));
                s_obj.insert("total_vendido".to_string(), serde_json::json!(total_vend));
                s_obj.insert("abonos_efectivo".to_string(), serde_json::json!(ab_ef));
                s_obj.insert("abonos_datafono".to_string(), serde_json::json!(ab_dat));
                s_obj.insert("abonos_transferencia".to_string(), serde_json::json!(ab_trf));
                s_obj.insert("entradas_efectivo".to_string(), serde_json::json!(ent_ef));
                s_obj.insert("devoluciones_efectivo".to_string(), serde_json::json!(dev_ef));
                s_obj.insert("total_salidas_calc".to_string(), serde_json::json!(sal_ses));
                s_obj.insert("efectivo_esperado".to_string(), serde_json::json!(ef_esp));
                s_obj.insert("datafono_esperado".to_string(), serde_json::json!(dat_esp));
                s_obj.insert("transferencia_esperada".to_string(), serde_json::json!(trf_esp));

                let estado_ses = s_obj
                    .get("estado")
                    .and_then(|v| v.as_str())
                    .unwrap_or("ABIERTA")
                    .trim()
                    .to_ascii_uppercase();
                if estado_ses != "ABIERTA" {
                    let ef_cierre = s_obj
                        .get("efectivo_cierre")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    let dat_cierre = s_obj
                        .get("valor_datafonos")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    let trf_cierre = s_obj
                        .get("valor_otros_medios")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    let dif_ef = (ef_cierre - ef_esp).round();
                    let dif_dat = (dat_cierre - dat_esp).round();
                    let dif_trf = (trf_cierre - trf_esp).round();
                    let dif_total = (dif_ef + dif_dat + dif_trf).round();
                    let estado_cuadre = if dif_total.abs() < 0.5 {
                        "EXACTO"
                    } else if dif_total > 0.0 {
                        "SOBRANTE"
                    } else {
                        "FALTANTE"
                    };
                    s_obj.insert("diferencia_cuadre".to_string(), serde_json::json!(dif_ef));
                    s_obj.insert("diferencia_efectivo".to_string(), serde_json::json!(dif_ef));
                    s_obj.insert("diferencia_datafono".to_string(), serde_json::json!(dif_dat));
                    s_obj.insert("diferencia_transferencia".to_string(), serde_json::json!(dif_trf));
                    s_obj.insert("diferencia_total".to_string(), serde_json::json!(dif_total));
                    s_obj.insert("estado_cuadre".to_string(), serde_json::json!(estado_cuadre));
                }
            }
        }

        // 3. Resolver turno activo de la caja solicitada
        let active_ses_opt: Option<serde_json::Value> = root
            .get("sesionesPorCaja")
            .and_then(|v| v.as_object())
            .and_then(|m| {
                m.iter()
                    .find(|(k, v)| {
                        v.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA")
                            && (k.eq_ignore_ascii_case(active_caja_nombre)
                                || v.get("caja_nombre")
                                    .and_then(|c| c.as_str())
                                    .map(|c| c.trim().eq_ignore_ascii_case(active_caja_nombre.trim()))
                                    .unwrap_or(false))
                    })
                    .map(|(_, v)| v.clone())
            })
            .or_else(|| {
                root.get("sesionActiva")
                    .filter(|s| {
                        !s.is_null()
                            && s.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA")
                            && (active_caja_nombre.trim().is_empty()
                                || s.get("caja_nombre")
                                    .and_then(|c| c.as_str())
                                    .map(|c| c.trim().eq_ignore_ascii_case(active_caja_nombre.trim()))
                                    .unwrap_or(true))
                    })
                    .cloned()
            })
            .or_else(|| {
                sessions_today
                    .iter()
                    .find(|s| {
                        s.get("estado").and_then(|e| e.as_str()) == Some("ABIERTA")
                            && s.get("caja_nombre")
                                .and_then(|c| c.as_str())
                                .map(|c| c.trim().eq_ignore_ascii_case(active_caja_nombre.trim()))
                                .unwrap_or(false)
                    })
                    .cloned()
            });

        // 4. Recalcular consolidadoDia (todas las cajas del día operativo) + resumenTurnoCaja
        let mut c_ef = 0.0;
        let mut c_dat = 0.0;
        let mut c_trf = 0.0;
        let mut c_cred = 0.0;
        let mut c_prop = 0.0;
        let mut c_vendido = 0.0;
        let mut c_facturas = 0usize;
        let mut seen_order_ses_ids: HashSet<String> = HashSet::new();
        let mut depto_map: std::collections::BTreeMap<String, (f64, f64)> =
            std::collections::BTreeMap::new();

        let active_sid = active_ses_opt
            .as_ref()
            .and_then(|s| s.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        let mut r_ef = 0.0;
        let mut r_dat = 0.0;
        let mut r_trf = 0.0;
        let mut r_cred = 0.0;
        let mut r_prop = 0.0;
        let mut r_punto = 0.0;
        let mut r_dom = 0.0;
        let mut r_facturas = 0usize;

        for ord in &ordenes_snap {
            if ord.get("estado").and_then(|v| v.as_str()) != Some("FACTURADA") {
                continue;
            }
            if ord.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                continue;
            }
            let ord_fecha = ord.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !ord_fecha.is_empty() && ord_fecha != active_fecha {
                continue;
            }
            let p_ef = ord.get("pago_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let p_dat = ord.get("pago_datafono").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let p_trf = ord.get("pago_transferencia").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let p_cred = ord.get("pago_credito").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let p_prop = ord.get("propina").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let sum_pagos = p_ef + p_dat + p_trf + p_cred;
            let g_tot = ord
                .get("gran_total")
                .and_then(|v| v.as_f64())
                .filter(|&g| g > 0.0)
                .unwrap_or(sum_pagos);

            c_ef += p_ef;
            c_dat += p_dat;
            c_trf += p_trf;
            c_cred += p_cred;
            c_prop += p_prop;
            c_vendido += g_tot;
            c_facturas += 1;

            let raw_oses = ord
                .get("sesion_caja_id")
                .or_else(|| ord.get("sesion_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let oses = Self::resolve_session_alias(root, raw_oses);
            if !oses.is_empty() {
                seen_order_ses_ids.insert(oses.clone());
            }

            if !active_sid.is_empty() && oses == active_sid {
                r_ef += p_ef;
                r_dat += p_dat;
                r_trf += p_trf;
                r_cred += p_cred;
                r_prop += p_prop;
                if ord.get("canal_venta").and_then(|v| v.as_str()) == Some("DOMICILIO") {
                    r_dom += g_tot;
                } else {
                    r_punto += g_tot;
                }
                r_facturas += 1;
            }

            if let Some(items) = ord.get("items").and_then(|v| v.as_array()) {
                for it in items {
                    if it.get("estado_comanda").and_then(|v| v.as_str()) == Some("ANULADO") {
                        continue;
                    }
                    let cat = it
                        .get("categoria")
                        .and_then(|v| v.as_str())
                        .unwrap_or("General")
                        .to_string();
                    let cant = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let sub = it.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let entry = depto_map.entry(cat).or_insert((0.0, 0.0));
                    entry.0 += cant;
                    entry.1 += sub;
                }
            }
        }

        for s in &sessions_today {
            let sid = s.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let is_closed = s.get("estado").and_then(|v| v.as_str()) != Some("ABIERTA");
            if is_closed && !sid.is_empty() && !seen_order_ses_ids.contains(sid) {
                let sv = s.get("total_vendido").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if sv > 0.0 {
                    c_ef += s.get("ventas_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    c_dat += s.get("ventas_datafono").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    c_trf += s.get("ventas_transferencia").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    c_cred += s.get("ventas_credito").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    c_prop += s.get("total_propinas").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    c_vendido += sv;
                }
            }
        }

        let mut ab_global_ef = 0.0;
        let mut ab_global_dat = 0.0;
        let mut ab_global_trf = 0.0;
        for m in &abonos_snap {
            let mf = m.get("fecha").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !mf.is_empty() && mf != active_fecha {
                continue;
            }
            let monto = m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let met = m
                .get("metodo_pago")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_uppercase();
            if met == "EFECTIVO" {
                ab_global_ef += monto;
            } else if met == "DATAFONO" {
                ab_global_dat += monto;
            } else if met == "TRANSFERENCIA" {
                ab_global_trf += monto;
            }
        }

        let total_salidas_global: f64 = if !sessions_today.is_empty() {
            sessions_today
                .iter()
                .map(|s| {
                    s.get("total_salidas_calc")
                        .or_else(|| s.get("total_salidas"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0)
                })
                .sum()
        } else {
            root.get("salidasDiaCaja").and_then(|v| v.as_f64()).unwrap_or(0.0)
        };

        let tot_depto_sum: f64 = depto_map.values().map(|(_, t)| *t).sum();
        let mut deptos_vec: Vec<(String, f64, f64)> = depto_map
            .into_iter()
            .map(|(cat, (cant, tot))| (cat, cant, tot))
            .collect();
        deptos_vec.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
        let deptos_json: Vec<serde_json::Value> = deptos_vec
            .into_iter()
            .map(|(cat, cant, tot)| {
                let pct = if tot_depto_sum > 0.0 {
                    ((tot / tot_depto_sum) * 1000.0).round() / 10.0
                } else {
                    0.0
                };
                serde_json::json!({
                    "categoria": cat,
                    "cantidad": cant,
                    "total": tot,
                    "porcentaje": pct
                })
            })
            .collect();

        // 5. Reconstruir flujoEfectivoDetallado exclusivamente del turno activo en orden cronológico
        struct FlujoItem {
            rank: u8,
            sort_ms: u128,
            seq: u64,
            tipo: String,
            ts: String,
            hora: String,
            movimiento: String,
            monto: f64,
        }

        let flujo_json: Vec<serde_json::Value> = if let Some(ref act_ses) = active_ses_opt {
            let act_id = act_ses
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let act_caja = act_ses
                .get("caja_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or(active_caja_nombre)
                .trim()
                .to_string();
            let base_ini = act_ses
                .get("efectivo_inicial")
                .or_else(|| act_ses.get("base_inicial"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let fallback_created = act_ses
                .get("created_at")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let open_iso = ensure_iso_timestamp(
                act_ses
                    .get("hora_apertura")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
                &active_fecha,
                fallback_created,
            );
            let open_ms = parse_timestamp_to_ms(&open_iso, &active_fecha).unwrap_or(0);
            let open_hora = colombia_hhmm_from_ms(open_ms);

            let mut items: Vec<FlujoItem> = Vec::new();
            items.push(FlujoItem {
                rank: 0,
                sort_ms: open_ms,
                seq: 0,
                tipo: "APERTURA".to_string(),
                ts: open_iso,
                hora: open_hora,
                movimiento: format!("Base Inicial ({})", act_caja),
                monto: base_ini,
            });

            if !act_id.is_empty() {
                for (idx, ord) in ordenes_snap.iter().enumerate() {
                    if ord.get("estado").and_then(|v| v.as_str()) != Some("FACTURADA") {
                        continue;
                    }
                    if ord.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                        continue;
                    }
                    let oses = Self::resolve_session_alias(
                        root,
                        ord.get("sesion_caja_id")
                            .or_else(|| ord.get("sesion_id"))
                            .and_then(|v| v.as_str())
                            .unwrap_or(""),
                    );
                    if oses != act_id {
                        continue;
                    }
                    let p_ef = ord.get("pago_efectivo").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if p_ef <= 0.0 {
                        continue;
                    }
                    let raw_ts = ord
                        .get("pagado_at")
                        .or_else(|| ord.get("closed_at"))
                        .or_else(|| ord.get("created_at"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let ms = parse_timestamp_to_ms(raw_ts, &active_fecha)
                        .unwrap_or(open_ms.saturating_add(1));
                    let iso_ev = ensure_iso_timestamp(raw_ts, &active_fecha, &iso_utc_from_ms(ms));
                    let cons = ord
                        .get("consecutivo")
                        .and_then(|v| v.as_str())
                        .unwrap_or("TICKET");
                    let seq = ord
                        .get("flujo_seq")
                        .and_then(|v| v.as_u64())
                        .unwrap_or((idx as u64) + 1);
                    items.push(FlujoItem {
                        rank: 1,
                        sort_ms: ms,
                        seq,
                        tipo: "VENTA_EFECTIVO".to_string(),
                        ts: iso_ev,
                        hora: colombia_hhmm_from_ms(ms),
                        movimiento: format!("Venta {}", cons),
                        monto: p_ef,
                    });
                }

                for (idx, m) in movs_ef_snap.iter().enumerate() {
                    let mses = Self::resolve_session_alias(
                        root,
                        m.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    if mses != act_id {
                        continue;
                    }
                    let monto = m.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if monto.abs() <= 0.0 {
                        continue;
                    }
                    let raw_ts = m.get("ts").and_then(|v| v.as_str()).unwrap_or("");
                    let raw_hora = m.get("hora").and_then(|v| v.as_str()).unwrap_or("");
                    let ms = parse_timestamp_to_ms(
                        if !raw_ts.is_empty() { raw_ts } else { raw_hora },
                        &active_fecha,
                    )
                    .unwrap_or(open_ms.saturating_add(1));
                    let iso_ev = ensure_iso_timestamp(raw_ts, &active_fecha, &iso_utc_from_ms(ms));
                    let hora_str = if !raw_hora.trim().is_empty() {
                        raw_hora.trim().to_string()
                    } else {
                        colombia_hhmm_from_ms(ms)
                    };
                    let tipo_str = m
                        .get("tipo")
                        .and_then(|v| v.as_str())
                        .unwrap_or(if monto >= 0.0 { "ENTRADA" } else { "SALIDA" })
                        .to_string();
                    let mov_txt = m
                        .get("movimiento")
                        .and_then(|v| v.as_str())
                        .unwrap_or(if monto >= 0.0 {
                            "Entrada de efectivo (F7)"
                        } else {
                            "Salida de efectivo (F8)"
                        })
                        .to_string();
                    let seq = m
                        .get("flujo_seq")
                        .and_then(|v| v.as_u64())
                        .unwrap_or((idx as u64) + 1000);
                    items.push(FlujoItem {
                        rank: 1,
                        sort_ms: ms,
                        seq,
                        tipo: tipo_str,
                        ts: iso_ev,
                        hora: hora_str,
                        movimiento: mov_txt,
                        monto,
                    });
                }

                for (idx, ab) in abonos_snap.iter().enumerate() {
                    let ab_ses = Self::resolve_session_alias(
                        root,
                        ab.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    if ab_ses != act_id {
                        continue;
                    }
                    let is_ef = ab
                        .get("metodo_pago")
                        .and_then(|v| v.as_str())
                        .map(|s| s.eq_ignore_ascii_case("EFECTIVO"))
                        .unwrap_or(false);
                    let monto = ab.get("monto").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if !is_ef || monto <= 0.0 {
                        continue;
                    }
                    let raw_ts = ab.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
                    let raw_hora = ab.get("hora").and_then(|v| v.as_str()).unwrap_or("");
                    let ms = parse_timestamp_to_ms(
                        if !raw_ts.is_empty() { raw_ts } else { raw_hora },
                        &active_fecha,
                    )
                    .unwrap_or(open_ms.saturating_add(1));
                    let iso_ev = ensure_iso_timestamp(raw_ts, &active_fecha, &iso_utc_from_ms(ms));
                    let hora_str = if !raw_hora.trim().is_empty() {
                        raw_hora.trim().to_string()
                    } else {
                        colombia_hhmm_from_ms(ms)
                    };
                    let cli = ab
                        .get("cliente_nombre")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Cliente");
                    let seq = ab
                        .get("flujo_seq")
                        .and_then(|v| v.as_u64())
                        .unwrap_or((idx as u64) + 2000);
                    items.push(FlujoItem {
                        rank: 1,
                        sort_ms: ms,
                        seq,
                        tipo: "ABONO_EFECTIVO".to_string(),
                        ts: iso_ev,
                        hora: hora_str,
                        movimiento: format!("Abono crédito (Efectivo): {}", cli),
                        monto,
                    });
                }

                for (idx, d) in devs_snap.iter().enumerate() {
                    let d_ses = Self::resolve_session_alias(
                        root,
                        d.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                    if d_ses != act_id {
                        continue;
                    }
                    let is_ef = d
                        .get("metodo_reembolso")
                        .and_then(|v| v.as_str())
                        .map(|s| s.eq_ignore_ascii_case("EFECTIVO"))
                        .unwrap_or(false);
                    let val = d.get("valor_devuelto").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if !is_ef || val <= 0.0 {
                        continue;
                    }
                    let raw_ts = d.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
                    let raw_hora = d.get("hora").and_then(|v| v.as_str()).unwrap_or("");
                    let ms = parse_timestamp_to_ms(
                        if !raw_ts.is_empty() { raw_ts } else { raw_hora },
                        &active_fecha,
                    )
                    .unwrap_or(open_ms.saturating_add(1));
                    let iso_ev = ensure_iso_timestamp(raw_ts, &active_fecha, &iso_utc_from_ms(ms));
                    let hora_str = if !raw_hora.trim().is_empty() {
                        raw_hora.trim().to_string()
                    } else {
                        colombia_hhmm_from_ms(ms)
                    };
                    let cons = d
                        .get("orden_consecutivo")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let prod = d
                        .get("nombre_producto")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Ítem devuelto");
                    let mov_txt = if cons.trim().is_empty() {
                        format!("Devolución ({})", prod)
                    } else {
                        format!("Devolución {} ({})", cons, prod)
                    };
                    let seq = d
                        .get("flujo_seq")
                        .and_then(|v| v.as_u64())
                        .unwrap_or((idx as u64) + 3000);
                    items.push(FlujoItem {
                        rank: 1,
                        sort_ms: ms,
                        seq,
                        tipo: "DEVOLUCION_EFECTIVO".to_string(),
                        ts: iso_ev,
                        hora: hora_str,
                        movimiento: mov_txt,
                        monto: -val,
                    });
                }
            }

            items.sort_by_key(|it| (it.rank, it.sort_ms, it.seq));
            let mut running = 0.0;
            items
                .into_iter()
                .map(|it| {
                    running += it.monto;
                    serde_json::json!({
                        "sesion_caja_id": act_id,
                        "tipo": it.tipo,
                        "ts": it.ts,
                        "hora": it.hora,
                        "movimiento": it.movimiento,
                        "monto": it.monto,
                        "efectivo_en_caja": running
                    })
                })
                .collect()
        } else {
            Vec::new()
        };

        if let Some(obj) = root.as_object_mut() {
            // Sincronizar sesiones enriquecidas también en root["sesiones"] por id
            if let Some(ses_arr) = obj.get_mut("sesiones").and_then(|v| v.as_array_mut()) {
                for s_upd in &sessions_today {
                    if let Some(uid) = s_upd.get("id").and_then(|v| v.as_str()) {
                        if let Some(target) = ses_arr
                            .iter_mut()
                            .find(|x| x.get("id").and_then(|v| v.as_str()) == Some(uid))
                        {
                            *target = s_upd.clone();
                        }
                    }
                }
            }
            obj.insert(
                "sesionesHoy".to_string(),
                serde_json::Value::Array(sessions_today),
            );
            obj.insert(
                "consolidadoDia".to_string(),
                serde_json::json!({
                    "totalEfectivo": c_ef,
                    "totalDatafono": c_dat,
                    "totalTransferencia": c_trf,
                    "totalCredito": c_cred,
                    "totalPropinas": c_prop,
                    "totalVendido": c_vendido,
                    "totalSalidas": total_salidas_global,
                    "cantidadFacturas": c_facturas,
                    "totalAbonosEfectivo": ab_global_ef,
                    "totalAbonosDatafono": ab_global_dat,
                    "totalAbonosTransferencia": ab_global_trf,
                    "totalAbonos": ab_global_ef + ab_global_dat + ab_global_trf,
                    "efectivoRecaudadoGlobal": c_ef + ab_global_ef,
                    "datafonoRecaudadoGlobal": c_dat + ab_global_dat,
                    "transferenciaRecaudadaGlobal": c_trf + ab_global_trf,
                    "totalRecaudadoGlobal": c_ef + c_dat + c_trf + ab_global_ef + ab_global_dat + ab_global_trf,
                    "corteDepartamentosDia": deptos_json
                }),
            );
            if !active_sid.is_empty() {
                obj.insert(
                    "resumenTurnoCaja".to_string(),
                    serde_json::json!({
                        "totalEfectivo": r_ef,
                        "totalDatafono": r_dat,
                        "totalTransferencia": r_trf,
                        "totalCredito": r_cred,
                        "totalPropinas": r_prop,
                        "totalPunto": r_punto,
                        "totalDomicilios": r_dom,
                        "cantidadFacturas": r_facturas
                    }),
                );
            }
            obj.insert(
                "flujoEfectivoDetallado".to_string(),
                serde_json::Value::Array(flujo_json),
            );
        }
    }

    fn compute_included_tax(subtotal: f64, tarifa: f64) -> f64 {
        if tarifa > 0.0 {
            (subtotal - (subtotal / (1.0 + tarifa / 100.0)).round()).max(0.0)
        } else {
            0.0
        }
    }

    fn resolve_item_tarifa(productos: &[serde_json::Value], item: &serde_json::Value) -> f64 {
        let direct = item
            .get("tarifa_impuesto")
            .or_else(|| item.get("tarifa_impoconsumo"))
            .and_then(|v| v.as_f64());
        if let Some(t) = direct {
            return if t == 0.0 { 0.0 } else { t };
        }
        if let Some(pid) = item.get("producto_id").and_then(|v| v.as_str()) {
            if let Some(prod) = productos
                .iter()
                .find(|p| p.get("id").and_then(|id| id.as_str()) == Some(pid))
            {
                if let Some(t) = prod
                    .get("tarifa_impoconsumo")
                    .or_else(|| prod.get("tarifa_impuesto"))
                    .and_then(|v| v.as_f64())
                {
                    return if t == 0.0 { 0.0 } else { t };
                }
            }
        }
        8.0
    }

    fn sanitize_order_note(op_json: &serde_json::Value, keys: &[&str]) -> Option<String> {
        for key in keys {
            if let Some(raw) = op_json.get(*key).and_then(|v| v.as_str()) {
                let clean = raw
                    .replace("\r\n", " ")
                    .replace(['\r', '\n'], " ")
                    .trim()
                    .to_string();
                if !clean.is_empty() {
                    let truncated: String = clean.chars().take(280).collect();
                    let final_s = truncated.trim().to_string();
                    if !final_s.is_empty() {
                        return Some(final_s);
                    }
                }
            }
        }
        None
    }

    fn build_caja_tag(caja_nombre: &str) -> String {
        let tag: String = caja_nombre
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_uppercase())
            .take(6)
            .collect();
        if tag.is_empty() {
            "CAJA".to_string()
        } else {
            tag
        }
    }

    fn upsert_consumo_interno_hoy(root: &mut serde_json::Value, ord_val: serde_json::Value) {
        let ord_id = ord_val
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if ord_id.is_empty() {
            return;
        }
        if let Some(root_obj) = root.as_object_mut() {
            let arr = root_obj
                .entry("consumosInternosHoy".to_string())
                .or_insert_with(|| serde_json::json!([]));
            if let Some(list) = arr.as_array_mut() {
                if let Some(pos) = list
                    .iter()
                    .position(|x| x.get("id").and_then(|v| v.as_str()).unwrap_or("") == ord_id)
                {
                    list[pos] = ord_val;
                } else {
                    list.insert(0, ord_val);
                }
            }
        }
    }

    /// Paridad matemática exacta con `lib/impoconsumoCalculator.ts`
    /// (`calcularDiscriminacionImpoconsumo`).
    fn recalculate_order_totals_with_tax(ord: &mut serde_json::Value) {
        let (items_gravado_8, bruto_excluido_0) = ord
            .get("items")
            .and_then(|i| i.as_array())
            .map(|items| {
                let mut grav_8 = 0.0;
                let mut excl_0 = 0.0;
                for it in items {
                    if it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") == "ANULADO" {
                        continue;
                    }
                    let sub = it
                        .get("subtotal")
                        .and_then(|s| s.as_f64())
                        .unwrap_or_else(|| {
                            let c = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                            let p = it.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            (c * p).round()
                        })
                        .max(0.0)
                        .round();
                    let tarifa = it
                        .get("tarifa_impuesto")
                        .or_else(|| it.get("tarifa_impoconsumo"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(8.0);
                    if tarifa == 0.0 {
                        excl_0 += sub;
                    } else {
                        grav_8 += sub;
                    }
                }
                (grav_8, excl_0)
            })
            .unwrap_or((0.0, 0.0));

        let dom = ord
            .get("costo_domicilio")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            .max(0.0)
            .round();
        let bruto_gravado_8 = items_gravado_8 + dom;
        let subtotal_items = items_gravado_8 + bruto_excluido_0;
        let total_bruto = bruto_gravado_8 + bruto_excluido_0;

        let descuento = ord
            .get("descuento")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            .max(0.0)
            .round();

        let (neto_gravado_8, neto_excluido_0) = if descuento > 0.0 && total_bruto > 0.0 {
            let desc_gravado = ((descuento * bruto_gravado_8) / total_bruto)
                .round()
                .min(bruto_gravado_8);
            let desc_restante = (descuento - desc_gravado).max(0.0);
            (
                (bruto_gravado_8 - desc_gravado).max(0.0),
                (bruto_excluido_0 - desc_restante).max(0.0),
            )
        } else {
            (bruto_gravado_8, bruto_excluido_0)
        };

        let base_gravada_8 = (neto_gravado_8 / 1.08).round();
        let impoconsumo = (neto_gravado_8 - base_gravada_8).max(0.0);
        // Servicio Voluntario (propina) siempre al 0%: nunca entra a bruto_gravado_8 ni a impoconsumo.
        let propina = ord
            .get("propina")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            .max(0.0)
            .round();
        let gran_total = (neto_gravado_8 + neto_excluido_0 + propina).max(0.0).round();

        if let Some(o_obj) = ord.as_object_mut() {
            o_obj.insert("subtotal_bruto".to_string(), serde_json::json!(subtotal_items));
            o_obj.insert("impoconsumo".to_string(), serde_json::json!(impoconsumo));
            o_obj.insert("gran_total".to_string(), serde_json::json!(gran_total));
        }
    }

    fn extract_group_instance_id(op_json: &serde_json::Value) -> Option<String> {
        if let Some(gid) = op_json
            .get("group_instance_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            return Some(gid.to_string());
        }
        op_json
            .get("componentes_compuesto")
            .and_then(|v| v.as_array())
            .and_then(|arr| {
                arr.iter().find_map(|c| {
                    if c.get("grupo").and_then(|g| g.as_str()) == Some("__GROUP_META__") {
                        c.get("group_instance_id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                    } else {
                        None
                    }
                })
            })
    }

    fn apply_update_group_item_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        id_map: Option<&serde_json::Map<String, serde_json::Value>>,
    ) -> bool {
        let raw_ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if raw_ord_id.is_empty() {
            return false;
        }
        let ord_id = id_map
            .and_then(|m| m.get(raw_ord_id))
            .and_then(|v| v.as_str())
            .unwrap_or(raw_ord_id);
        let raw_item_id = op_json.get("item_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let item_id = id_map
            .and_then(|m| m.get(raw_item_id))
            .and_then(|v| v.as_str())
            .unwrap_or(raw_item_id);
        let target_group_instance_id = Self::extract_group_instance_id(op_json);

        let catalog_tarifa = op_json
            .get("producto_id")
            .and_then(|v| v.as_str())
            .and_then(|pid| {
                root.get("productos")
                    .and_then(|p| p.as_array())
                    .and_then(|arr| {
                        arr.iter().find(|p| p.get("id").and_then(|id| id.as_str()) == Some(pid))
                    })
                    .and_then(|p| {
                        p.get("tarifa_impoconsumo")
                            .or_else(|| p.get("tarifa_impuesto"))
                            .and_then(|t| t.as_f64())
                    })
            });

        let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) else {
            return false;
        };
        let Some(ord) = ordenes
            .iter_mut()
            .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
        else {
            return false;
        };

        let mut modified = false;
        if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
            let target_idx = if !item_id.is_empty() {
                items.iter().position(|it| {
                    it.get("id").and_then(|i| i.as_str()).unwrap_or("") == item_id
                        && it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") == "PENDIENTE"
                })
            } else {
                None
            }
            .or_else(|| {
                let gid = target_group_instance_id.as_deref()?;
                items.iter().position(|it| {
                    if it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") != "PENDIENTE" {
                        return false;
                    }
                    Self::item_group_instance_id(it).as_deref() == Some(gid)
                })
            });

            if let Some(idx) = target_idx {
                let target_real_id = items[idx]
                    .get("id")
                    .and_then(|i| i.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if let Some(it_obj) = items[idx].as_object_mut() {
                    if let Some(prod_id) = op_json.get("producto_id").filter(|v| !v.is_null()) {
                        it_obj.insert("producto_id".to_string(), prod_id.clone());
                    }
                    if let Some(cod) = op_json.get("codigo_producto") {
                        it_obj.insert("codigo_producto".to_string(), cod.clone());
                    }
                    if let Some(nom) = op_json.get("nombre_producto") {
                        it_obj.insert("nombre_producto".to_string(), nom.clone());
                    }
                    if let Some(notas) = op_json.get("notas_comanda") {
                        it_obj.insert("notas_comanda".to_string(), notas.clone());
                    }
                    if let Some(comps) = op_json.get("componentes_compuesto") {
                        it_obj.insert("componentes_compuesto".to_string(), comps.clone());
                    }
                    let cantidad = op_json
                        .get("cantidad")
                        .and_then(|v| v.as_f64())
                        .or_else(|| it_obj.get("cantidad").and_then(|v| v.as_f64()))
                        .unwrap_or(1.0)
                        .max(0.01);
                    let precio_unitario = op_json
                        .get("precio_unitario")
                        .and_then(|v| v.as_f64())
                        .or_else(|| it_obj.get("precio_unitario").and_then(|v| v.as_f64()))
                        .unwrap_or(0.0)
                        .max(0.0)
                        .round();
                    let nuevo_subtotal = (cantidad * precio_unitario).round();
                    let tarifa = op_json
                        .get("tarifa_impuesto")
                        .and_then(|v| v.as_f64())
                        .or(catalog_tarifa)
                        .or_else(|| it_obj.get("tarifa_impuesto").and_then(|v| v.as_f64()))
                        .unwrap_or(8.0);
                    let nuevo_impuesto = Self::compute_included_tax(nuevo_subtotal, tarifa);

                    it_obj.insert("cantidad".to_string(), serde_json::json!(cantidad));
                    it_obj.insert("precio_unitario".to_string(), serde_json::json!(precio_unitario));
                    it_obj.insert("subtotal".to_string(), serde_json::json!(nuevo_subtotal));
                    it_obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                    it_obj.insert("impuesto_valor".to_string(), serde_json::json!(nuevo_impuesto));
                    modified = true;
                }

                let raw_merge_remove_id = op_json
                    .get("merge_and_remove_item_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !raw_merge_remove_id.is_empty() {
                    let resolved_remove_id = id_map
                        .and_then(|m| m.get(raw_merge_remove_id))
                        .and_then(|v| v.as_str())
                        .unwrap_or(raw_merge_remove_id);
                    if resolved_remove_id != target_real_id {
                        for dup_it in items.iter_mut() {
                            let dup_id = dup_it
                                .get("id")
                                .and_then(|i| i.as_str())
                                .unwrap_or("")
                                .trim();
                            let is_pend = dup_it
                                .get("estado_comanda")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                == "PENDIENTE";
                            if dup_id == resolved_remove_id && is_pend {
                                if let Some(d_obj) = dup_it.as_object_mut() {
                                    d_obj.insert(
                                        "estado_comanda".to_string(),
                                        serde_json::json!("ANULADO"),
                                    );
                                    d_obj.insert(
                                        "motivo_anulacion".to_string(),
                                        serde_json::json!("Consolidación atómica de grupo"),
                                    );
                                }
                                modified = true;
                                break;
                            }
                        }
                    }
                }
            }
        }

        if modified {
            Self::recalculate_order_totals_with_tax(ord);
        }
        modified
    }

    fn apply_menu_dia_surcharge_on_root(
        root: &mut serde_json::Value,
        op_json: &serde_json::Value,
        id_map: Option<&serde_json::Map<String, serde_json::Value>>,
    ) -> bool {
        let raw_ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if raw_ord_id.is_empty() {
            return false;
        }
        let ord_id = id_map
            .and_then(|m| m.get(raw_ord_id))
            .and_then(|v| v.as_str())
            .unwrap_or(raw_ord_id);
        let raw_item_id = op_json.get("item_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let item_id = id_map
            .and_then(|m| m.get(raw_item_id))
            .and_then(|v| v.as_str())
            .unwrap_or(raw_item_id);
        let menu_group_id = op_json.get("menu_group_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let recargo = op_json.get("recargo").and_then(|v| v.as_f64()).unwrap_or(0.0).round();
        if recargo <= 0.0 || recargo > 20000.0 {
            return false;
        }
        let surcharge_key = op_json
            .get("surcharge_key")
            .or_else(|| op_json.get("idempotency_key"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();

        let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) else {
            return false;
        };
        let Some(ord) = ordenes
            .iter_mut()
            .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
        else {
            return false;
        };

        let mut deduplicated = false;
        let mut modified = false;
        if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
            let target_idx = if !item_id.is_empty() {
                items.iter().position(|it| {
                    it.get("id").and_then(|i| i.as_str()).unwrap_or("") == item_id
                        && it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") != "ANULADO"
                })
            } else {
                None
            }
            .or_else(|| {
                if menu_group_id.is_empty() {
                    return None;
                }
                items.iter().position(|it| {
                    if it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") == "ANULADO" {
                        return false;
                    }
                    let Some(comps) = it.get("componentes_compuesto").and_then(|c| c.as_array()) else {
                        return false;
                    };
                    let has_group = comps.iter().any(|c| {
                        c.get("grupo").and_then(|g| g.as_str()) == Some("MENU_GRUPO")
                            && c.get("opcion").and_then(|o| o.as_str()) == Some(menu_group_id)
                    });
                    let is_prot = comps.iter().any(|c| {
                        c.get("grupo").and_then(|g| g.as_str()) == Some("MENU_ROL")
                            && c.get("opcion").and_then(|o| o.as_str()) == Some("PROTEINA")
                    });
                    has_group && is_prot
                })
            });

            if let Some(idx) = target_idx {
                if let Some(it_obj) = items[idx].as_object_mut() {
                    let mut comps = it_obj
                        .get("componentes_compuesto")
                        .and_then(|c| c.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let already_applied = !surcharge_key.is_empty()
                        && comps.iter().any(|c| {
                            c.get("grupo").and_then(|g| g.as_str()) == Some("RECARGO_APLICADO")
                                && c.get("opcion").and_then(|o| o.as_str()) == Some(surcharge_key)
                        });
                    if already_applied {
                        deduplicated = true;
                    } else {
                        if !surcharge_key.is_empty() {
                            comps.push(serde_json::json!({
                                "grupo": "RECARGO_APLICADO",
                                "opcion": surcharge_key
                            }));
                            it_obj.insert("componentes_compuesto".to_string(), serde_json::Value::Array(comps));
                        }
                        let cantidad = it_obj.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0).max(0.01);
                        let precio_actual = it_obj.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0).round();
                        let nuevo_precio = (precio_actual + recargo).max(0.0);
                        let nuevo_subtotal = (cantidad * nuevo_precio).round();
                        let tarifa = it_obj.get("tarifa_impuesto").and_then(|v| v.as_f64()).unwrap_or(8.0);
                        let nuevo_impuesto = Self::compute_included_tax(nuevo_subtotal, tarifa);
                        it_obj.insert("precio_unitario".to_string(), serde_json::json!(nuevo_precio));
                        it_obj.insert("subtotal".to_string(), serde_json::json!(nuevo_subtotal));
                        it_obj.insert("impuesto_valor".to_string(), serde_json::json!(nuevo_impuesto));
                        modified = true;
                    }
                }
            }

            if modified {
                Self::recalculate_order_totals_with_tax(ord);
            }
        }
        deduplicated
    }

    fn list_terminals_for_lan(&self) -> String {
        let raw = self.read_raw_cached();
        let root: serde_json::Value = serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
        let sanitized: Vec<serde_json::Value> = root
            .get("cajasCatalogo")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|c| {
                        let dev = c.get("device_id").and_then(|v| v.as_str()).unwrap_or("");
                        serde_json::json!({
                            "id": c.get("id").cloned().unwrap_or(serde_json::Value::Null),
                            "nombre": c.get("nombre").cloned().unwrap_or(serde_json::Value::Null),
                            "es_principal": c.get("es_principal").cloned().unwrap_or(serde_json::json!(false)),
                            "tipo_terminal": c.get("tipo_terminal").cloned().unwrap_or(serde_json::json!("CAJA_COBRO")),
                            "vinculada": !dev.trim().is_empty(),
                            "device_id": if dev.trim().is_empty() { serde_json::Value::Null } else { serde_json::json!(dev) },
                            "ip_local": c.get("ip_local").cloned().unwrap_or(serde_json::Value::Null),
                            "ultima_conexion_at": c.get("ultima_conexion_at").cloned().unwrap_or(serde_json::Value::Null),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        serde_json::json!({ "success": true, "terminals": sanitized }).to_string()
    }

    fn bind_terminal_on_lan(&self, req_json: &serde_json::Value, client_ip: &str) -> (bool, u16, serde_json::Value) {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let caja_id = req_json.get("cajaId").and_then(|v| v.as_str()).unwrap_or("").trim();
        let pwd_hash = req_json.get("passwordHash").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
        let dev_id = req_json.get("deviceId").and_then(|v| v.as_str()).unwrap_or("").trim();

        if caja_id.is_empty() || dev_id.is_empty() {
            return (
                false,
                400,
                serde_json::json!({ "success": false, "error": "Faltan cajaId o deviceId para vincular el terminal." }),
            );
        }

        let raw = self.read_raw_cached();
        let mut root: serde_json::Value = serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));

        let mut matched_terminal: Option<serde_json::Value> = None;
        if let Some(arr) = root.get_mut("cajasCatalogo").and_then(|v| v.as_array_mut()) {
            for c in arr.iter_mut() {
                if c.get("id").and_then(|v| v.as_str()).unwrap_or("") == caja_id {
                    let expected_hash = c
                        .get("password_hash")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_lowercase();
                    if !expected_hash.is_empty() && expected_hash != pwd_hash {
                        return (
                            false,
                            401,
                            serde_json::json!({ "success": false, "error": "Contraseña de terminal incorrecta." }),
                        );
                    }
                    let existing_dev = c.get("device_id").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if !existing_dev.is_empty() && existing_dev != dev_id {
                        let other_ip = c.get("ip_local").and_then(|v| v.as_str()).unwrap_or("LAN");
                        let nombre = c.get("nombre").and_then(|v| v.as_str()).unwrap_or("Terminal");
                        return (
                            false,
                            409,
                            serde_json::json!({
                                "success": false,
                                "code": "TERMINAL_TAKEN",
                                "error": format!("'{}' ya está vinculado a otro equipo ({}). Libéralo en Administración POS si deseas reasignarlo.", nombre, other_ip)
                            }),
                        );
                    }
                    if let Some(co) = c.as_object_mut() {
                        co.insert("device_id".to_string(), serde_json::json!(dev_id));
                        co.insert("ip_local".to_string(), serde_json::json!(client_ip));
                        co.insert("vinculada".to_string(), serde_json::json!(true));
                        co.insert("ultima_conexion_at".to_string(), serde_json::json!(now_millis().to_string()));
                        matched_terminal = Some(serde_json::json!({
                            "id": co.get("id").cloned().unwrap_or(serde_json::Value::Null),
                            "nombre": co.get("nombre").cloned().unwrap_or(serde_json::Value::Null),
                            "tipo_terminal": co.get("tipo_terminal").cloned().unwrap_or(serde_json::json!("COMANDERO_SALON")),
                            "es_principal": co.get("es_principal").cloned().unwrap_or(serde_json::json!(false)),
                            "device_id": dev_id,
                            "ip_local": client_ip
                        }));
                    }
                    break;
                }
            }
        }

        let terminal_obj = match matched_terminal {
            Some(t) => t,
            None => {
                return (
                    false,
                    404,
                    serde_json::json!({ "success": false, "error": "Terminal no encontrado en el catálogo de Caja Principal." }),
                );
            }
        };

        let ts = now_millis();
        let seq = self.next_persistent_seq("off_op_seq");
        let op_id = format!("off-op-{}-{}", ts, seq);
        let next_ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0) + 1;

        if let Some(obj) = root.as_object_mut() {
            obj.insert("lanVersion".to_string(), serde_json::json!(next_ver));
            let arr = obj
                .entry("pendingOps")
                .or_insert_with(|| serde_json::json!([]))
                .as_array_mut();
            if let Some(ops) = arr {
                ops.push(serde_json::json!({
                    "op_id": op_id,
                    "seq": seq,
                    "queuedAt": ts as u64,
                    "action": "VINCULAR_TERMINAL_LAN",
                    "caja_id": caja_id,
                    "device_id": dev_id,
                    "ip_local": client_ip
                }));
            }
        }

        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }

        (
            true,
            200,
            serde_json::json!({
                "success": true,
                "terminal": terminal_obj,
                "lanVersion": next_ver
            }),
        )
    }

    fn read_id_map(&self) -> String {
        let raw = self.read_raw_cached();
        let root: serde_json::Value = serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
        let map = root.get("idMap").cloned().unwrap_or_else(|| serde_json::json!({}));
        serde_json::json!({ "success": true, "idMap": map }).to_string()
    }

    fn merge_id_map(&self, incoming: &serde_json::Value) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value = serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
        if let Some(root_obj) = root.as_object_mut() {
            let map_val = root_obj.entry("idMap").or_insert_with(|| serde_json::json!({}));
            if let (Some(map_obj), Some(inc_obj)) = (map_val.as_object_mut(), incoming.as_object()) {
                for (k, v) in inc_obj {
                    if let Some(s) = v.as_str() {
                        if !k.trim().is_empty() && !s.trim().is_empty() {
                            map_obj.insert(k.clone(), serde_json::json!(s));
                        }
                    }
                }
            }
        }
        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }
        root.get("idMap").cloned().unwrap_or_else(|| serde_json::json!({}))
    }

    fn reconcile_pending_ops_with_sqlite(
        root: &mut serde_json::Value,
        db: &local_db::LocalPosDb,
    ) -> bool {
        let sqlite_ops = db.list_pending_outbox();
        if sqlite_ops.is_empty() {
            return false;
        }
        let mut changed = false;
        let obj = match root.as_object_mut() {
            Some(o) => o,
            None => return false,
        };
        let arr = obj
            .entry("pendingOps")
            .or_insert_with(|| serde_json::json!([]))
            .as_array_mut();
        let ops = match arr {
            Some(a) => a,
            None => return false,
        };
        let mut existing_ids: std::collections::HashSet<String> = ops
            .iter()
            .filter_map(|item| item.get("op_id").and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect();
        let mut sqlite_seq_map: std::collections::HashMap<String, serde_json::Value> =
            std::collections::HashMap::new();
        for sq_op in &sqlite_ops {
            if let (Some(id), Some(seq_val)) = (
                sq_op.get("op_id").and_then(|v| v.as_str()),
                sq_op.get("seq"),
            ) {
                if !id.is_empty() {
                    sqlite_seq_map.insert(id.to_string(), seq_val.clone());
                }
            }
        }
        for existing in ops.iter_mut() {
            if let Some(ex_obj) = existing.as_object_mut() {
                let has_seq = ex_obj
                    .get("seq")
                    .and_then(|v| v.as_i64().or_else(|| v.as_u64().map(|u| u as i64)))
                    .is_some();
                if !has_seq {
                    if let Some(id) = ex_obj.get("op_id").and_then(|v| v.as_str()) {
                        if let Some(seq_val) = sqlite_seq_map.get(id) {
                            ex_obj.insert("seq".to_string(), seq_val.clone());
                            changed = true;
                        }
                    }
                }
            }
        }
        for sq_op in sqlite_ops {
            let id = sq_op
                .get("op_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if !id.is_empty() && !existing_ids.contains(&id) {
                existing_ids.insert(id);
                ops.push(sq_op);
                changed = true;
            }
        }
        changed
    }

    fn read_pending_ops(&self) -> String {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
        if let Some(ref db) = self.local_db {
            if Self::reconcile_pending_ops_with_sqlite(&mut root, db) {
                if let Ok(serialized) = serde_json::to_string(&root) {
                    self.write_atomic(&serialized);
                }
            }
        }
        let ops = root
            .get("pendingOps")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        serde_json::json!({ "success": true, "pendingOps": ops }).to_string()
    }

    fn ack_pending_ops(&self, op_ids: &[String]) -> usize {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
        let mut remaining = 0usize;
        let mut newly_acked: Vec<serde_json::Value> = Vec::new();
        if let Some(arr) = root.get_mut("pendingOps").and_then(|v| v.as_array_mut()) {
            arr.retain(|item| {
                let id = item.get("op_id").and_then(|v| v.as_str()).unwrap_or("");
                let is_acked = op_ids.iter().any(|ack| ack == id);
                if is_acked {
                    newly_acked.push(item.clone());
                }
                !is_acked
            });
            remaining = arr.len();
        }
        if !newly_acked.is_empty() {
            let now_ms_u64 = now_millis() as u64;
            if let Ok(mut ack_q) = self.recently_acked_ops.lock() {
                ack_q.retain(|(acked_at, _)| {
                    now_ms_u64.saturating_sub(*acked_at) <= RECENTLY_ACKED_OPS_TTL_MS
                });
                for op in newly_acked {
                    ack_q.push_back((now_ms_u64, op));
                    while ack_q.len() > RECENTLY_ACKED_OPS_MAX {
                        ack_q.pop_front();
                    }
                }
            }
        }
        if let Some(ref db) = self.local_db {
            db.ack_outbox_batch(op_ids);
        }
        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }
        remaining
    }

    fn quarantine_pending_op(
        &self,
        op_id: &str,
        reason: &str,
        http_status: Option<i64>,
        quarantined_at: &str,
    ) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));

        let mut removed_op: Option<serde_json::Value> = None;
        let mut remaining = 0usize;
        if let Some(arr) = root.get_mut("pendingOps").and_then(|v| v.as_array_mut()) {
            if let Some(pos) = arr.iter().position(|item| {
                item.get("op_id").and_then(|v| v.as_str()).unwrap_or("") == op_id
            }) {
                removed_op = Some(arr.remove(pos));
            }
            remaining = arr.len();
        }

        let quarantined_ok = if let Some(ref db) = self.local_db {
            let fallback_json = removed_op.as_ref().map(|v| v.to_string());
            db.quarantine_outbox_op(op_id, fallback_json.as_deref(), reason, http_status)
        } else if let Some(op_val) = removed_op.clone() {
            let q_arr = root
                .as_object_mut()
                .map(|obj| {
                    obj.entry("quarantinedOps")
                        .or_insert_with(|| serde_json::json!([]))
                })
                .and_then(|v| v.as_array_mut());
            if let Some(arr) = q_arr {
                arr.push(serde_json::json!({
                    "op_id": op_id,
                    "action": op_val.get("action").and_then(|v| v.as_str()).unwrap_or("UNKNOWN"),
                    "payload": op_val,
                    "reason": reason,
                    "http_status": http_status,
                    "quarantined_at": quarantined_at,
                }));
                true
            } else {
                false
            }
        } else {
            false
        };

        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }

        let q_count = if let Some(ref db) = self.local_db {
            db.get_quarantined_ops().len()
        } else {
            root.get("quarantinedOps")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0)
        };

        serde_json::json!({
            "success": quarantined_ok,
            "op_id": op_id,
            "remaining": remaining,
            "quarantinedCount": q_count
        })
    }

    fn read_quarantined_ops(&self) -> String {
        let items: Vec<serde_json::Value> = if let Some(ref db) = self.local_db {
            db.get_quarantined_ops()
        } else {
            let raw = self.read_raw_cached();
            let root: serde_json::Value =
                serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
            root.get("quarantinedOps")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default()
        };
        let count = items.len();
        serde_json::json!({
            "success": true,
            "quarantinedOps": items,
            "count": count
        })
        .to_string()
    }

    fn retry_quarantined_ops(&self, op_id: Option<&str>) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));

        let restored: Vec<serde_json::Value> = if let Some(ref db) = self.local_db {
            db.retry_quarantined_ops(op_id)
        } else {
            let mut out = Vec::new();
            if let Some(arr) = root.get_mut("quarantinedOps").and_then(|v| v.as_array_mut()) {
                let target = op_id.map(|s| s.trim()).filter(|s| !s.is_empty());
                let mut keep = Vec::new();
                for entry in arr.drain(..) {
                    let eid = entry.get("op_id").and_then(|v| v.as_str()).unwrap_or("");
                    if target.is_none() || target == Some(eid) {
                        if let Some(payload) = entry.get("payload").cloned() {
                            out.push(payload);
                        }
                    } else {
                        keep.push(entry);
                    }
                }
                *arr = keep;
            }
            out
        };

        let mut requeued = 0usize;
        let mut pending_count = 0usize;
        if let Some(obj) = root.as_object_mut() {
            let pending_arr = obj
                .entry("pendingOps")
                .or_insert_with(|| serde_json::json!([]))
                .as_array_mut();
            if let Some(arr) = pending_arr {
                for op in restored {
                    let oid = op.get("op_id").and_then(|v| v.as_str()).unwrap_or("");
                    let exists = !oid.is_empty()
                        && arr.iter().any(|x| x.get("op_id").and_then(|v| v.as_str()).unwrap_or("") == oid);
                    if !exists {
                        arr.push(op);
                        requeued += 1;
                    }
                }
                sort_pending_ops_by_seq_and_queued_at(arr);
                pending_count = arr.len();
            }
        }

        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }

        let q_count = if let Some(ref db) = self.local_db {
            db.get_quarantined_ops().len()
        } else {
            root.get("quarantinedOps")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0)
        };

        serde_json::json!({
            "success": true,
            "requeuedCount": requeued,
            "pendingCount": pending_count,
            "quarantinedCount": q_count
        })
    }

    fn discard_quarantined_op(&self, op_id: &str) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let clean_id = op_id.trim();
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));

        let deleted_ok = if clean_id.is_empty() {
            false
        } else if let Some(ref db) = self.local_db {
            let db_deleted = db.discard_quarantined_op(clean_id);
            if db_deleted {
                if let Some(arr) = root.get_mut("quarantinedOps").and_then(|v| v.as_array_mut()) {
                    arr.retain(|entry| {
                        entry.get("op_id").and_then(|v| v.as_str()).unwrap_or("") != clean_id
                    });
                }
            }
            db_deleted
        } else if let Some(arr) = root.get_mut("quarantinedOps").and_then(|v| v.as_array_mut()) {
            let before = arr.len();
            arr.retain(|entry| {
                entry.get("op_id").and_then(|v| v.as_str()).unwrap_or("") != clean_id
            });
            arr.len() < before
        } else {
            false
        };

        if deleted_ok {
            if let Ok(serialized) = serde_json::to_string(&root) {
                self.write_atomic(&serialized);
            }
        }

        let q_count = if let Some(ref db) = self.local_db {
            db.get_quarantined_ops().len()
        } else {
            root.get("quarantinedOps")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0)
        };

        serde_json::json!({
            "success": deleted_ok,
            "quarantinedCount": q_count
        })
    }

    fn apply_and_queue_action(&self, mut op_json: serde_json::Value) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));

        // Deduplicar por idempotency_key
        let idemp = op_json
            .get("idempotency_key")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if !idemp.is_empty() {
            if let Some(ops) = root.get("pendingOps").and_then(|v| v.as_array()) {
                if ops.iter().any(|o| {
                    o.get("idempotency_key")
                        .and_then(|k| k.as_str())
                        .unwrap_or("")
                        == idemp
                }) {
                    let ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(1);
                    return serde_json::json!({ "success": true, "lanQueued": true, "deduplicated": true, "lanVersion": ver });
                }
            }
        }

        let seq = self.next_persistent_seq("off_op_seq");
        let ts = now_millis();
        let op_id = format!("off-op-{}-{}", ts, seq);
        let raw_action = op_json
            .get("action")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_uppercase();
        let action = match raw_action.as_str() {
            "AVANZAR_KDS_COCINA" => "ACTUALIZAR_ESTADO_COCINA".to_string(),
            "MARCAR_IMPRESION_REMOTA" => "CONFIRMAR_IMPRESION_REMOTA".to_string(),
            "ESTADO_MANUAL_MESA" => "CAMBIAR_ESTADO_MANUAL_MESA".to_string(),
            _ => raw_action.clone(),
        };
        if let Some(op_obj) = op_json.as_object_mut() {
            op_obj.insert("action".to_string(), serde_json::json!(action));
        }

        // Acciones efímeras que NO deben entrar a sync_outbox ni pendingOps
        if matches!(
            action.as_str(),
            "PROBAR_IMPRESION_TERMINAL"
                | "ENCOLAR_IMPRESION_COMANDA"
                | "CONFIRMAR_IMPRESION_REMOTA"
                | "MARCAR_IMPRESION_REMOTA"
        ) {
            return serde_json::json!({
                "success": true,
                "lanQueued": false,
                "ephemeral": true,
                "action": action
            });
        }

        let req_caja_nombre = op_json
            .get("caja_nombre")
            .and_then(|v| v.as_str())
            .unwrap_or("CAJA PRINCIPAL")
            .trim()
            .to_string();
        let rol_terminal = op_json
            .get("rol_terminal")
            .and_then(|v| v.as_str())
            .unwrap_or("");

        if rol_terminal.eq_ignore_ascii_case("COMANDERO")
            && matches!(
                action.as_str(),
                "FACTURAR_ORDEN"
                    | "FACTURAR_SUBCUENTA_ORDEN"
                    | "REGISTRAR_PAGO_PARCIAL"
                    | "ELIMINAR_PAGO_PARCIAL"
                    | "MOVIMIENTO_EFECTIVO_CAJA"
                    | "ABRIR_TURNO_CAJA"
                    | "CIERRE_PARCIAL_TURNO"
                    | "CIERRE_TOTAL_CAJA"
                    | "DEVOLVER_ITEM_FACTURADO"
                    | "DEVOLVER_TICKET_COMPLETO"
                    | "REGISTRAR_APERTURA_CAJON_SIN_VENTA"
                    | "ABONAR_CREDITO_CLIENTE"
                    | "REVERSAR_ABONO_CREDITO"
                    | "BLOQUEAR_ORDEN_COBRO"
                    | "GUARDAR_OPCIONES_MENU_DIA"
                    | "GUARDAR_GRUPO_CONFIGURABLE"
                    | "CONVERTIR_O_REVERTIR_GRUPO"
                    | "ASIGNAR_MESERO_ORDEN"
                    | "CREAR_CLIENTE_POS"
                    | "ACTUALIZAR_CLIENTE_POS"
                    | "ELIMINAR_CLIENTE_POS"
                    | "CREAR_INSUMO_RAPIDO_POS"
            )
        {
            return serde_json::json!({
                "success": false,
                "code": "COMANDERO_FORBIDDEN",
                "error": format!("Acción '{}' bloqueada: terminal Comandero no autorizada.", action)
            });
        }

        // Whitelist estricta: impedir envenenamiento de sync_outbox con acciones desconocidas
        if !matches!(
            action.as_str(),
            "ABRIR_O_AGREGAR_ORDEN"
                | "ACTUALIZAR_ITEM_PRECIO_CANTIDAD"
                | "ACTUALIZAR_CANTIDAD"
                | "ACTUALIZAR_ITEM_GRUPO_ORDEN"
                | "ACTUALIZAR_NOTA_ITEM"
                | "ACTUALIZAR_NOTA_ORDEN"
                | "ANULAR_ITEM_ORDEN"
                | "ELIMINAR_ITEM_PENDIENTE"
                | "ANULAR_ORDEN_COMPLETA"
                | "ANULAR_ORDEN"
                | "ASIGNAR_MESERO_ORDEN"
                | "ASIGNAR_CLIENTE_ORDEN"
                | "ASIGNAR_DOMICILIARIO_ORDEN"
                | "ACTUALIZAR_DATOS_DOMICILIO"
                | "ACTUALIZAR_ESTADO_DOMICILIO"
                | "DESPACHAR_DOMICILIO_CONTRAENTREGA"
                | "BLOQUEAR_ORDEN_COBRO"
                | "LIBERAR_ORDEN_COBRO"
                | "APLICAR_RECARGO_MENU_DIA"
                | "ENVIAR_COMANDA"
                | "IMPRIMIR_PRECUENTA"
                | "ACTUALIZAR_ESTADO_COCINA"
                | "CAMBIAR_CANAL_ORDEN"
                | "CAMBIAR_ESTADO_MANUAL_MESA"
                | "UNIR_MESAS"
                | "UNIR_MESA_CONTIGUA"
                | "SEPARAR_MESA_CONTIGUA"
                | "REGISTRAR_PAGO_PARCIAL"
                | "ELIMINAR_PAGO_PARCIAL"
                | "FACTURAR_ORDEN"
                | "FACTURAR_SUBCUENTA_ORDEN"
                | "ANULAR_TICKET_FACTURADO"
                | "DEVOLVER_ITEM_FACTURADO"
                | "DEVOLVER_TICKET_COMPLETO"
                | "ABRIR_TURNO_CAJA"
                | "CIERRE_PARCIAL_TURNO"
                | "CIERRE_TOTAL_CAJA"
                | "CERRAR_TURNO_CAJA"
                | "REABRIR_JORNADA_ADMIN"
                | "REGISTRAR_APERTURA_CAJON_SIN_VENTA"
                | "MOVIMIENTO_EFECTIVO_CAJA"
                | "REGISTRAR_ABONO_CREDITO"
                | "CREAR_CLIENTE_POS"
                | "ACTUALIZAR_CLIENTE_POS"
                | "ELIMINAR_CLIENTE_POS"
                | "CREAR_INSUMO_RAPIDO_POS"
                | "VINCULAR_TERMINAL_LAN"
        ) {
            return serde_json::json!({
                "success": false,
                "code": "UNKNOWN_POS_ACTION",
                "error": "Acción POS no reconocida en LAN"
            });
        }

        if rol_terminal.eq_ignore_ascii_case("COMANDERO")
            && matches!(
                action.as_str(),
                "ABRIR_O_AGREGAR_ORDEN"
                    | "ACTUALIZAR_ITEM_PRECIO_CANTIDAD"
                    | "ACTUALIZAR_ITEM_GRUPO_ORDEN"
                    | "ACTUALIZAR_NOTA_ITEM"
                    | "ACTUALIZAR_NOTA_ORDEN"
                    | "ANULAR_ITEM_ORDEN"
                    | "ELIMINAR_ITEM_PENDIENTE"
                    | "ACTUALIZAR_CANTIDAD"
                    | "ENVIAR_COMANDA"
                    | "ANULAR_ORDEN_COMPLETA"
                    | "APLICAR_RECARGO_MENU_DIA"
                    | "CAMBIAR_CANAL_ORDEN"
                    | "UNIR_MESAS"
                    | "UNIR_MESA_CONTIGUA"
                    | "SEPARAR_MESA_CONTIGUA"
                    | "ASIGNAR_CLIENTE_ORDEN"
                    | "ACTUALIZAR_DATOS_DOMICILIO"
            )
        {
            let actor_raw = op_json
                .get("cajero_nombre")
                .and_then(|v| v.as_str())
                .or_else(|| op_json.get("mesero_nombre").and_then(|v| v.as_str()))
                .unwrap_or("")
                .trim();
            let actor_norm = actor_raw.to_lowercase();
            let is_admin_actor = op_json
                .get("acceso_admin_total")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
                || matches!(
                    actor_norm.as_str(),
                    "admin" | "administradora" | "eliana" | "arturo" | "jackeline"
                );
            if !is_admin_actor {
                let target_ord_id = op_json
                    .get("orden_id")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| op_json.get("orden_destino_id").and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .trim();
                let target_item_id = op_json
                    .get("item_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let is_foreign_order = |ord: &serde_json::Value| -> bool {
                    let owner = ord
                        .get("mesero_nombre")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .or_else(|| {
                            ord.get("creado_por_usuario")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim())
                                .filter(|s| !s.is_empty())
                        })
                        .unwrap_or("");
                    !owner.is_empty() && owner.to_lowercase() != actor_norm
                };
                if let Some(ordenes) = root.get("ordenes").and_then(|v| v.as_array()) {
                    let found_ord = if !target_ord_id.is_empty() {
                        ordenes.iter().find(|o| {
                            o.get("id").and_then(|i| i.as_str()).unwrap_or("").trim() == target_ord_id
                        })
                    } else if !target_item_id.is_empty() {
                        ordenes.iter().find(|o| {
                            o.get("items")
                                .and_then(|a| a.as_array())
                                .map(|items| {
                                    items.iter().any(|it| {
                                        it.get("id").and_then(|i| i.as_str()).unwrap_or("").trim()
                                            == target_item_id
                                    })
                                })
                                .unwrap_or(false)
                        })
                    } else {
                        None
                    };
                    if let Some(ord) = found_ord {
                        if is_foreign_order(ord) {
                            return serde_json::json!({
                                "success": false,
                                "code": "FOREIGN_ORDER_READONLY",
                                "error": "Mesa asignada a otro mesero (solo lectura)."
                            });
                        }
                    }
                    if action == "UNIR_MESAS" {
                        let origen_ord_id = op_json
                            .get("orden_origen_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim();
                        if !origen_ord_id.is_empty() {
                            if let Some(orig_ord) = ordenes.iter().find(|o| {
                                o.get("id").and_then(|i| i.as_str()).unwrap_or("").trim()
                                    == origen_ord_id
                            }) {
                                if is_foreign_order(orig_ord) {
                                    return serde_json::json!({
                                        "success": false,
                                        "code": "FOREIGN_ORDER_READONLY",
                                        "error": "Mesa asignada a otro mesero (solo lectura)."
                                    });
                                }
                            }
                        }
                    }
                    if action == "UNIR_MESA_CONTIGUA" {
                        if let Some(target_num) =
                            op_json.get("mesa_contigua_numero").and_then(|v| v.as_i64())
                        {
                            let neighbor_ord_id = root
                                .get("mesas")
                                .and_then(|v| v.as_array())
                                .and_then(|mesas| {
                                    mesas.iter().find(|m| {
                                        m.get("numero").and_then(|n| n.as_i64())
                                            == Some(target_num)
                                    })
                                })
                                .and_then(|m| m.get("orden_activa_id"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim())
                                .unwrap_or("");
                            if !neighbor_ord_id.is_empty() && neighbor_ord_id != target_ord_id {
                                if let Some(neighbor_ord) = ordenes.iter().find(|o| {
                                    o.get("id").and_then(|i| i.as_str()).unwrap_or("").trim()
                                        == neighbor_ord_id
                                }) {
                                    let est = neighbor_ord
                                        .get("estado")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("");
                                    if matches!(est, "ABIERTA" | "PRECUENTA")
                                        && is_foreign_order(neighbor_ord)
                                    {
                                        return serde_json::json!({
                                            "success": false,
                                            "code": "FOREIGN_ORDER_READONLY",
                                            "error": "Mesa asignada a otro mesero (solo lectura)."
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Acciones efímeras de candado anti-doble-cobro (no se encolan en pendingOps)
        if action == "BLOQUEAR_ORDEN_COBRO" || action == "LIBERAR_ORDEN_COBRO" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let ts_u64 = ts as u64;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    let estado_ord = ord.get("estado").and_then(|v| v.as_str()).unwrap_or("ABIERTA");
                    if action == "BLOQUEAR_ORDEN_COBRO" {
                        if estado_ord == "FACTURADA" {
                            return serde_json::json!({
                                "success": false,
                                "code": "ALREADY_INVOICED",
                                "error": "Esta cuenta ya fue facturada y cerrada."
                            });
                        }
                        let locked_by = ord
                            .get("bloqueada_cobro_por")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        let locked_until = ord
                            .get("bloqueada_cobro_hasta_ms")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        if !locked_by.is_empty()
                            && !locked_by.eq_ignore_ascii_case(&req_caja_nombre)
                            && locked_until > ts_u64
                        {
                            return serde_json::json!({
                                "success": false,
                                "code": "ORDER_LOCKED_BY_OTHER_CAJA",
                                "lockedBy": locked_by,
                                "error": format!("Esta cuenta está siendo cobrada en este momento en {}.", locked_by)
                            });
                        }
                        if let Some(o_obj) = ord.as_object_mut() {
                            o_obj.insert("bloqueada_cobro_por".to_string(), serde_json::json!(req_caja_nombre));
                            o_obj.insert("bloqueada_cobro_hasta_ms".to_string(), serde_json::json!(ts_u64 + 90_000));
                        }
                    } else if let Some(o_obj) = ord.as_object_mut() {
                        let locked_by = o_obj
                            .get("bloqueada_cobro_por")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if locked_by.eq_ignore_ascii_case(&req_caja_nombre) {
                            o_obj.insert("bloqueada_cobro_por".to_string(), serde_json::Value::Null);
                            o_obj.insert("bloqueada_cobro_hasta_ms".to_string(), serde_json::Value::Null);
                        }
                    }
                }
            }
            let next_ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            if let Some(obj) = root.as_object_mut() {
                obj.insert("lanVersion".to_string(), serde_json::json!(next_ver));
            }
            if let Ok(serialized) = serde_json::to_string(&root) {
                self.write_atomic(&serialized);
            }
            return serde_json::json!({ "success": true, "lanVersion": next_ver });
        }

        let mut extra_resp = serde_json::Map::new();

        if matches!(
            action.as_str(),
            "CREAR_CLIENTE_POS" | "ACTUALIZAR_CLIENTE_POS" | "ELIMINAR_CLIENTE_POS"
        ) {
            match Self::apply_cliente_action_on_root(&mut root, &action, &op_json, ts, true) {
                Ok(cli_opt) => {
                    if let Some(cli) = cli_opt {
                        if let Some(cid) = cli.get("id").and_then(|v| v.as_str()) {
                            if let Some(op_obj) = op_json.as_object_mut() {
                                if action == "CREAR_CLIENTE_POS" {
                                    op_obj.insert("id".to_string(), serde_json::json!(cid));
                                    op_obj.insert("cliente_id".to_string(), serde_json::json!(cid));
                                }
                            }
                        }
                        extra_resp.insert("cliente".to_string(), cli);
                    }
                }
                Err((code, msg)) => {
                    return serde_json::json!({
                        "success": false,
                        "code": code,
                        "error": msg
                    });
                }
            }
        } else if action == "CREAR_INSUMO_RAPIDO_POS" {
            match Self::apply_insumo_action_on_root(&mut root, &op_json, ts, true) {
                Ok(insumo) => {
                    if let Some(iid) = insumo.get("id").and_then(|v| v.as_str()) {
                        if let Some(op_obj) = op_json.as_object_mut() {
                            op_obj.insert("id".to_string(), serde_json::json!(iid));
                            op_obj.insert("insumo_id".to_string(), serde_json::json!(iid));
                        }
                    }
                    extra_resp.insert("insumo".to_string(), insumo);
                }
                Err((code, msg)) => {
                    return serde_json::json!({
                        "success": false,
                        "code": code,
                        "error": msg
                    });
                }
            }
        } else if action == "ABRIR_TURNO_CAJA" {
            let incoming_sid = op_json
                .get("sesion_id")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .unwrap_or("");
            let ses_id = if is_valid_uuid_v4(incoming_sid) {
                incoming_sid.to_lowercase()
            } else {
                generate_uuid_v4()
            };
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let iso_now = op_json
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let hora_ap = op_json
                .get("hora_apertura")
                .and_then(|v| v.as_str())
                .map(|s| ensure_iso_timestamp(s, &fecha_op, &iso_now))
                .unwrap_or_else(|| iso_now.clone());
            let caja_nombre = req_caja_nombre.as_str();
            let ses_obj = match Self::apply_abrir_turno_on_root(
                &mut root,
                &op_json,
                caja_nombre,
                &ses_id,
                &fecha_op,
                &hora_ap,
                &iso_now,
                false,
            ) {
                Ok(s) => s,
                Err((code, msg, orphan_opt)) => {
                    let mut err_resp = serde_json::json!({
                        "success": false,
                        "code": code,
                        "error": msg
                    });
                    if let (Some(orphan), Some(eo)) = (orphan_opt, err_resp.as_object_mut()) {
                        eo.insert("orphan_sesion".to_string(), orphan);
                    }
                    return err_resp;
                }
            };
            let effective_sid = ses_obj
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(&ses_id)
                .to_string();
            let effective_hora_ap = ses_obj
                .get("hora_apertura")
                .and_then(|v| v.as_str())
                .unwrap_or(&hora_ap)
                .to_string();
            let was_forced = op_json
                .get("forzar_cierre_previo")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if let Some(op_obj) = op_json.as_object_mut() {
                op_obj.insert("sesion_id".to_string(), serde_json::json!(effective_sid));
                op_obj.insert("temp_sesion_id".to_string(), serde_json::json!(effective_sid));
                op_obj.insert("fecha".to_string(), serde_json::json!(fecha_op));
                op_obj.insert("hora_apertura".to_string(), serde_json::json!(effective_hora_ap));
                if was_forced {
                    op_obj.insert("forzar_cierre_previo".to_string(), serde_json::json!(true));
                }
            }
            extra_resp.insert("sesion".to_string(), ses_obj);
        } else if action == "ABRIR_O_AGREGAR_ORDEN" {
            let existing_id = op_json
                .get("orden_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let mesa_num = op_json.get("mesa_numero").and_then(|v| v.as_i64());
            let canal = op_json
                .get("canal_venta")
                .and_then(|v| v.as_str())
                .unwrap_or("SALON_MESA")
                .to_string();

            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut incoming_items: Vec<serde_json::Value> = Vec::new();
            if let Some(arr) = op_json.get_mut("items").and_then(|v| v.as_array_mut()) {
                for (idx, it) in arr.iter_mut().enumerate() {
                    let item_id = it
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("off-item-{}-{}-{}", ts, seq, idx));
                    let prod_id = it.get("producto_id").cloned().unwrap_or(serde_json::Value::Null);
                    let codigo = it.get("codigo_producto").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let nombre = it.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto").to_string();
                    let cat = it.get("categoria").and_then(|v| v.as_str()).unwrap_or("General").to_string();
                    let cant = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                    let precio = it.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let sub = (cant * precio).round();
                    let tarifa = Self::resolve_item_tarifa(&productos_snap, it);
                    let imp_val = Self::compute_included_tax(sub, tarifa);
                    let notas = it.get("notas_comanda").or_else(|| it.get("notas")).cloned().unwrap_or(serde_json::json!(""));
                    let comp = it.get("componentes_compuesto").cloned().unwrap_or(serde_json::Value::Null);
                    if let Some(it_obj) = it.as_object_mut() {
                        it_obj.insert("id".to_string(), serde_json::json!(item_id.clone()));
                        it_obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                        it_obj.insert("impuesto_valor".to_string(), serde_json::json!(imp_val));
                    }
                    incoming_items.push(serde_json::json!({
                        "id": item_id,
                        "producto_id": prod_id,
                        "codigo_producto": codigo,
                        "nombre_producto": nombre,
                        "categoria": cat,
                        "cantidad": cant,
                        "precio_unitario": precio,
                        "subtotal": sub,
                        "tarifa_impuesto": tarifa,
                        "impuesto_valor": imp_val,
                        "estado_comanda": "PENDIENTE",
                        "notas_comanda": notas,
                        "componentes_compuesto": comp
                    }));
                }
            } else if op_json.get("nombre_producto").is_some() {
                let prod_id = op_json.get("producto_id").cloned().unwrap_or(serde_json::Value::Null);
                let prod_nombre = op_json.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto");
                let cantidad = op_json.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                let precio = op_json.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let subtotal = (cantidad * precio).round();
                let tarifa = Self::resolve_item_tarifa(&productos_snap, &op_json);
                let imp_val = Self::compute_included_tax(subtotal, tarifa);
                incoming_items.push(serde_json::json!({
                    "id": format!("off-item-{}-{}", ts, seq),
                    "producto_id": prod_id,
                    "nombre_producto": prod_nombre,
                    "cantidad": cantidad,
                    "precio_unitario": precio,
                    "subtotal": subtotal,
                    "tarifa_impuesto": tarifa,
                    "impuesto_valor": imp_val,
                    "estado_comanda": "PENDIENTE",
                    "notas_comanda": op_json.get("notas").cloned().unwrap_or(serde_json::json!(""))
                }));
            }

            let mut target_id = existing_id.clone();
            let mut result_orden = serde_json::Value::Null;

            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if !target_id.is_empty() {
                    if let Some(ord) = ordenes.iter_mut().find(|o| {
                        o.get("id").and_then(|i| i.as_str()).unwrap_or("") == target_id
                    }) {
                        if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                            for it in &incoming_items {
                                items.push(it.clone());
                            }
                        }
                        Self::recalculate_order_totals_with_tax(ord);
                        result_orden = ord.clone();
                    }
                }

                if result_orden.is_null() {
                    target_id = if Self::is_valid_uuid_v4(&existing_id) {
                        existing_id.clone()
                    } else {
                        format!("off-ord-{}-{}", ts, seq)
                    };
                    let consecutivo = format!("OFF-{:04}", seq % 10000);
                    let dom = op_json.get("costo_domicilio").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
                    let owner_name = op_json
                        .get("mesero_nombre")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .or_else(|| {
                            op_json
                                .get("creado_por_usuario")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim())
                                .filter(|s| !s.is_empty())
                        })
                        .or_else(|| {
                            op_json
                                .get("cajero_nombre")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim())
                                .filter(|s| !s.is_empty())
                        })
                        .map(|s| s.to_string());
                    let ord_fecha = op_json
                        .get("fecha")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| colombia_date_str_from_ms(ts));
                    let ord_created_at = op_json
                        .get("client_created_at")
                        .or_else(|| op_json.get("created_at"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| iso_utc_from_ms(ts));
                    let ord_caja_nombre = op_json
                        .get("caja_nombre")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| req_caja_nombre.clone());
                    let ord_creado_por = op_json
                        .get("creado_por_usuario")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .or_else(|| owner_name.clone());
                    let ord_caja_id = op_json
                        .get("caja_id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| serde_json::Value::String(s.to_string()))
                        .unwrap_or(serde_json::Value::Null);
                    let ord_comandera_id = op_json
                        .get("comandera_origen_id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| serde_json::Value::String(s.to_string()))
                        .unwrap_or(serde_json::Value::Null);
                    let ord_comandera_nombre = op_json
                        .get("comandera_origen_nombre")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| serde_json::Value::String(s.to_string()))
                        .unwrap_or(serde_json::Value::Null);
                    let mut new_ord = serde_json::json!({
                        "id": target_id,
                        "consecutivo": consecutivo,
                        "fecha": ord_fecha,
                        "created_at": ord_created_at,
                        "caja_id": ord_caja_id,
                        "caja_nombre": ord_caja_nombre,
                        "comandera_origen_id": ord_comandera_id,
                        "comandera_origen_nombre": ord_comandera_nombre,
                        "canal_venta": canal,
                        "mesa_numero": mesa_num,
                        "cajero_nombre": op_json.get("cajero_nombre").cloned().unwrap_or(serde_json::json!("Cajero")),
                        "mesero_nombre": owner_name.clone().map(serde_json::Value::String).unwrap_or(serde_json::Value::Null),
                        "creado_por_usuario": ord_creado_por.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null),
                        "cliente_nombre": op_json.get("cliente_nombre").cloned().unwrap_or(serde_json::Value::Null),
                        "cliente_telefono": op_json.get("cliente_telefono").cloned().unwrap_or(serde_json::Value::Null),
                        "cliente_direccion": op_json.get("cliente_direccion").cloned().unwrap_or(serde_json::Value::Null),
                        "domiciliario_nombre": op_json.get("domiciliario_nombre").cloned().unwrap_or(serde_json::Value::Null),
                        "costo_domicilio": dom,
                        "estado": "ABIERTA",
                        "subtotal_bruto": 0,
                        "impoconsumo": 0,
                        "gran_total": 0,
                        "descuento": 0,
                        "propina": 0,
                        "items": incoming_items,
                        "pagos_detalle": []
                    });
                    Self::recalculate_order_totals_with_tax(&mut new_ord);
                    ordenes.insert(0, new_ord.clone());
                    result_orden = new_ord;
                }
            }

            if let Some(m_num) = mesa_num {
                let mesa_owner = op_json
                    .get("mesero_nombre")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        op_json
                            .get("creado_por_usuario")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty())
                    })
                    .or_else(|| {
                        op_json
                            .get("cajero_nombre")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty())
                    })
                    .map(|s| s.to_string());
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(m_num) {
                            if let Some(m_obj) = m.as_object_mut() {
                                m_obj.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                                m_obj.insert("orden_activa_id".to_string(), serde_json::json!(target_id));
                                if let Some(ref ow) = mesa_owner {
                                    let existing_ow = m_obj
                                        .get("mesero_actual")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("")
                                        .trim();
                                    if existing_ow.is_empty() {
                                        m_obj.insert("mesero_actual".to_string(), serde_json::json!(ow));
                                    }
                                }
                                m_obj.insert("estado_manual".to_string(), serde_json::Value::Null);
                                m_obj.insert("motivo_estado".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_por".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_at".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }

            if existing_id.is_empty() {
                if let Some(op_obj) = op_json.as_object_mut() {
                    op_obj.insert("temp_orden_id".to_string(), serde_json::json!(target_id));
                }
            }
            let items_array: Vec<serde_json::Value> = result_orden
                .get("items")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|it| {
                            let mut cloned = it.clone();
                            if let Some(obj) = cloned.as_object_mut() {
                                if obj.get("group_instance_id").is_none() {
                                    if let Some(gid) = Self::item_group_instance_id(it) {
                                        obj.insert(
                                            "group_instance_id".to_string(),
                                            serde_json::json!(gid),
                                        );
                                    }
                                }
                                if obj.get("componentes_json").is_none() {
                                    if let Some(comps) = obj.get("componentes_compuesto").cloned() {
                                        obj.insert("componentes_json".to_string(), comps);
                                    }
                                }
                            }
                            cloned
                        })
                        .collect()
                })
                .unwrap_or_default();
            extra_resp.insert("items".to_string(), serde_json::Value::Array(items_array));
            extra_resp.insert("orden".to_string(), result_orden);
        } else if action == "ENVIAR_COMANDA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let categorias_snap = root
                .get("categorias")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let nota_gen = Self::sanitize_order_note(&op_json, &["nota_general", "nota_comanda_general"]);
            let mut comandados: Vec<serde_json::Value> = Vec::new();
            let mut por_estacion: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if let Some(o_obj) = ord.as_object_mut() {
                        if let Some(clean_note) = nota_gen {
                            o_obj.insert("observaciones".to_string(), serde_json::json!(clean_note));
                        }
                        if o_obj.get("canal_venta").and_then(|v| v.as_str()) == Some("DOMICILIO") {
                            let est_dom = o_obj.get("estado_domicilio").and_then(|v| v.as_str()).unwrap_or("");
                            if est_dom.is_empty() || est_dom == "RECIBIDO" {
                                o_obj.insert("estado_domicilio".to_string(), serde_json::json!("EN_COCINA"));
                            }
                        }
                    }
                    if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                        for it in items.iter_mut() {
                            if it.get("estado_comanda").and_then(|s| s.as_str()) == Some("PENDIENTE")
                                && Self::item_requires_comanda(it, &productos_snap, &categorias_snap)
                            {
                                if let Some(it_obj) = it.as_object_mut() {
                                    it_obj.insert("estado_comanda".to_string(), serde_json::json!("COMANDADO"));
                                    let est = it_obj
                                        .get("estacion_comanda")
                                        .and_then(|v| v.as_str())
                                        .map(|s| s.trim().to_string())
                                        .filter(|s| !s.is_empty())
                                        .unwrap_or_else(|| {
                                            let cat = it_obj.get("categoria").and_then(|v| v.as_str()).unwrap_or("");
                                            let nom = it_obj.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("");
                                            let c = format!("{} {}", cat, nom).to_lowercase();
                                            if ["bebida", "cerveza", "gaseosa", "jugo", "licor", "agua", "limonada", "cafe", "tinto"]
                                                .iter()
                                                .any(|k| c.contains(k))
                                            {
                                                "BEBIDAS_BAR".to_string()
                                            } else if ["postre", "entrada", "choclo"].iter().any(|k| c.contains(k)) {
                                                "POSTRES_ENTRADAS".to_string()
                                            } else {
                                                "COCINA_PARRILLA".to_string()
                                            }
                                        });
                                    it_obj.insert("estacion_comanda".to_string(), serde_json::json!(est));
                                    let cloned_it = serde_json::Value::Object(it_obj.clone());
                                    comandados.push(cloned_it.clone());
                                    let arr = por_estacion
                                        .entry(est)
                                        .or_insert_with(|| serde_json::json!([]))
                                        .as_array_mut();
                                    if let Some(a) = arr {
                                        a.push(cloned_it);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            extra_resp.insert("comandados".to_string(), serde_json::Value::Array(comandados));
            extra_resp.insert("porEstacion".to_string(), serde_json::Value::Object(por_estacion));
        } else if action == "ACTUALIZAR_DATOS_DOMICILIO" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if let Some(o_obj) = ord.as_object_mut() {
                        if let Some(v) = op_json.get("cliente_nombre") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_nombre".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = op_json.get("cliente_telefono") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_telefono".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = op_json.get("cliente_direccion") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("cliente_direccion".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(v) = op_json.get("domiciliario_nombre") {
                            let s = v.as_str().unwrap_or("").trim();
                            o_obj.insert("domiciliario_nombre".to_string(), if s.is_empty() { serde_json::Value::Null } else { serde_json::json!(s) });
                        }
                        if let Some(cd) = op_json.get("costo_domicilio").and_then(|v| v.as_f64()) {
                            let clean_cd = cd.max(0.0).round();
                            o_obj.insert("costo_domicilio".to_string(), serde_json::json!(clean_cd));
                        }
                    }
                    Self::recalculate_order_totals_with_tax(ord);
                    extra_resp.insert("orden".to_string(), ord.clone());
                }
            }
        } else if action == "DESPACHAR_DOMICILIO_CONTRAENTREGA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let mut missing_data = false;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if let Some(o_obj) = ord.as_object_mut() {
                        let nom = o_obj.get("cliente_nombre").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        let tel = o_obj.get("cliente_telefono").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        let dir = o_obj.get("cliente_direccion").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        if nom.is_empty() || tel.is_empty() || dir.is_empty() {
                            missing_data = true;
                        } else {
                            o_obj.insert("estado".to_string(), serde_json::json!("PRECUENTA"));
                            o_obj.insert("estado_domicilio".to_string(), serde_json::json!("EN_DOMICILIO_POR_COBRAR"));
                            let cnt = o_obj.get("precuenta_impresa_veces").and_then(|v| v.as_i64()).unwrap_or(0);
                            o_obj.insert("precuenta_impresa_veces".to_string(), serde_json::json!(cnt + 1));
                            extra_resp.insert("orden".to_string(), serde_json::Value::Object(o_obj.clone()));
                        }
                    }
                }
            }
            if missing_data {
                return serde_json::json!({
                    "success": false,
                    "code": "MISSING_DELIVERY_DATA",
                    "error": "Faltan datos obligatorios de envío (nombre, teléfono y dirección) para despachar contraentrega."
                });
            }
        } else if action == "ACTUALIZAR_ESTADO_COCINA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let next_estado = op_json
                .get("estado_cocina")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_uppercase();
            if ord_id.is_empty()
                || !matches!(next_estado.as_str(), "NUEVO" | "PREPARANDO" | "LISTO" | "ENTREGADO")
            {
                return serde_json::json!({
                    "success": false,
                    "error": "orden_id y estado_cocina válido son requeridos."
                });
            }
            let now_ts = iso_utc_from_ms(now_millis());
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("estado_cocina".to_string(), serde_json::json!(next_estado));
                        o_obj.insert("cocina_updated_at".to_string(), serde_json::json!(now_ts));
                        o_obj.insert("updated_at".to_string(), serde_json::json!(now_ts));
                        if let Some(items) = o_obj.get_mut("items").and_then(|v| v.as_array_mut()) {
                            for it in items.iter_mut() {
                                if it.get("estado_comanda").and_then(|v| v.as_str()).unwrap_or("") == "COMANDADO" {
                                    if let Some(it_obj) = it.as_object_mut() {
                                        it_obj.insert("estado_kds".to_string(), serde_json::json!(next_estado));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            op_json["estado_cocina"] = serde_json::json!(next_estado);
            op_json["cocina_updated_at"] = serde_json::json!(now_ts);
        } else if action == "ACTUALIZAR_NOTA_ORDEN" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let obs_val = op_json
                .get("observaciones")
                .and_then(|v| v.as_str())
                .map(|s| s.replace("\r\n", " ").replace(['\r', '\n'], " ").trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|s| {
                    let truncated: String = s.chars().take(280).collect();
                    truncated.trim().to_string()
                })
                .filter(|s| !s.is_empty());
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if let Some(o_obj) = ord.as_object_mut() {
                        match obs_val {
                            Some(clean) => {
                                o_obj.insert("observaciones".to_string(), serde_json::json!(clean));
                            }
                            None => {
                                o_obj.insert("observaciones".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }
        } else if action == "ANULAR_ITEM_ORDEN"
            || action == "ELIMINAR_ITEM_PENDIENTE"
            || action == "ACTUALIZAR_ITEM_PRECIO_CANTIDAD"
            || action == "ACTUALIZAR_CANTIDAD"
            || action == "ACTUALIZAR_NOTA_ITEM"
        {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let item_id = op_json.get("item_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let op_gid = op_json.get("group_instance_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let productos_snap = root
                .get("productos")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut anul_item_evt_live: Option<(String, Option<i64>, String, f64, String)> = None;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                for ord in ordenes.iter_mut() {
                    let ord_matches = if !ord_id.is_empty() {
                        ord.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id
                    } else if action == "ACTUALIZAR_NOTA_ITEM" {
                        let est = ord.get("estado").and_then(|s| s.as_str()).unwrap_or("ABIERTA");
                        est == "ABIERTA" || est == "PRECUENTA"
                    } else {
                        false
                    };
                    if !ord_matches {
                        continue;
                    }
                    let mut touched = false;
                    let ord_cons = ord.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let ord_mesa = ord.get("mesa_numero").and_then(|v| v.as_i64());
                    if let Some(items) = ord.get_mut("items").and_then(|i| i.as_array_mut()) {
                        for it in items.iter_mut() {
                            let cur_id = it.get("id").and_then(|i| i.as_str()).unwrap_or("").trim().to_string();
                            let matches_id = !item_id.is_empty() && cur_id == item_id;
                            let matches_gid = !op_gid.is_empty()
                                && Self::item_group_instance_id(it).as_deref() == Some(op_gid);
                            if matches_id || matches_gid {
                                let tarifa = Self::resolve_item_tarifa(&productos_snap, it);
                                if let Some(it_obj) = it.as_object_mut() {
                                    if action == "ANULAR_ITEM_ORDEN" || action == "ELIMINAR_ITEM_PENDIENTE" {
                                        if action == "ANULAR_ITEM_ORDEN" {
                                            let prev_ec = it_obj.get("estado_comanda").and_then(|v| v.as_str()).unwrap_or("PENDIENTE").to_uppercase();
                                            let had_cmd_at = it_obj.get("comandado_at").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
                                            if prev_ec == "COMANDADO" || prev_ec == "ENTREGADO" || had_cmd_at {
                                                let q = it_obj.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                                let n = it_obj.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto");
                                                let sub_v = it_obj.get("subtotal").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                                anul_item_evt_live = Some((ord_cons.clone(), ord_mesa, format!("{}x {}", q, n), sub_v, cur_id));
                                            }
                                        }
                                        it_obj.insert("estado_comanda".to_string(), serde_json::json!("ANULADO"));
                                    } else if action == "ACTUALIZAR_NOTA_ITEM" {
                                        if let Some(n) = op_json.get("notas_comanda").cloned() {
                                            it_obj.insert("notas_comanda".to_string(), n);
                                        }
                                    } else {
                                        let c = op_json.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                        let existing_p = it_obj.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                        let p = op_json.get("precio_unitario").and_then(|v| v.as_f64()).unwrap_or(existing_p);
                                        let sub = (c * p).round();
                                        let imp = Self::compute_included_tax(sub, tarifa);
                                        it_obj.insert("cantidad".to_string(), serde_json::json!(c));
                                        it_obj.insert("precio_unitario".to_string(), serde_json::json!(p));
                                        it_obj.insert("subtotal".to_string(), serde_json::json!(sub));
                                        it_obj.insert("tarifa_impuesto".to_string(), serde_json::json!(tarifa));
                                        it_obj.insert("impuesto_valor".to_string(), serde_json::json!(imp));
                                    }
                                    touched = true;
                                }
                            }
                        }
                    }
                    if touched || action == "ANULAR_ITEM_ORDEN" || action == "ELIMINAR_ITEM_PENDIENTE" {
                        Self::recalculate_order_totals_with_tax(ord);
                    }
                }
            }
            if let Some((cons, mesa_num, items_str, valor, it_id_evt)) = anul_item_evt_live {
                let iso_now = iso_utc_from_ms(ts);
                let hora = colombia_hhmm_from_ms(ts);
                let cajero = op_json.get("usuario").or_else(|| op_json.get("cajero_nombre")).and_then(|v| v.as_str()).unwrap_or("Cajero").to_string();
                let modo_auth = op_json.get("modo_autorizacion").and_then(|v| v.as_str()).unwrap_or("PIN_SUPERVISOR").to_string();
                let motivo_cod = op_json.get("motivo_codigo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let motivo = op_json.get("motivo").and_then(|v| v.as_str()).unwrap_or("Anulación de ítem comandado").to_string();
                let estado_rev = if modo_auth.eq_ignore_ascii_case("CAJA_CON_AUDITORIA") { "PENDIENTE_REVISION_ADMIN" } else { "NO_REQUIERE" };
                let evt_id = format!("evt-anul-item-{}", it_id_evt);
                let desc = format!("{} anuló \"{}\" después de comandar a cocina. Motivo: {}{}.", cajero, items_str, if motivo_cod.is_empty() { "".to_string() } else { format!("[{}] ", motivo_cod) }, motivo);
                Self::append_anulacion_evento_turno(
                    &mut root,
                    &evt_id,
                    "ITEM_BORRADO_POST_COMANDA",
                    "ALTO",
                    &req_caja_nombre,
                    &cajero,
                    if cons.is_empty() { None } else { Some(cons.as_str()) },
                    mesa_num,
                    valor,
                    &desc,
                    estado_rev,
                    &motivo_cod,
                    &motivo,
                    &hora,
                    &items_str,
                    &modo_auth,
                    &iso_now,
                );
            }
        } else if action == "APLICAR_RECARGO_MENU_DIA" {
            let deduplicated = Self::apply_menu_dia_surcharge_on_root(&mut root, &op_json, None);
            if deduplicated {
                extra_resp.insert("deduplicated".to_string(), serde_json::json!(true));
            }
        } else if action == "ACTUALIZAR_ITEM_GRUPO_ORDEN" {
            let persisted_id_map = root
                .get("idMap")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            Self::apply_update_group_item_on_root(&mut root, &op_json, Some(&persisted_id_map));
        } else if action == "ASIGNAR_MESERO_ORDEN" || action == "ASIGNAR_DOMICILIARIO_ORDEN" || action == "ASIGNAR_CLIENTE_ORDEN" || action == "ACTUALIZAR_ESTADO_DOMICILIO" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let mut mesa_num_for_waiter: Option<i64> = None;
            let mut waiter_name_for_mesa: Option<serde_json::Value> = None;
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    mesa_num_for_waiter = ord.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(o_obj) = ord.as_object_mut() {
                        if action == "ASIGNAR_MESERO_ORDEN" {
                            if let Some(m) = op_json.get("mesero_nombre").cloned() {
                                o_obj.insert("mesero_nombre".to_string(), m.clone());
                                waiter_name_for_mesa = Some(m);
                            }
                        } else if action == "ASIGNAR_DOMICILIARIO_ORDEN" {
                            if let Some(d) = op_json.get("domiciliario_nombre").cloned() {
                                o_obj.insert("domiciliario_nombre".to_string(), d);
                            }
                        } else if action == "ASIGNAR_CLIENTE_ORDEN" {
                            if let Some(cn) = op_json.get("cliente_nombre").cloned() {
                                o_obj.insert("cliente_nombre".to_string(), cn);
                            }
                            if let Some(ct) = op_json.get("cliente_telefono").cloned() {
                                o_obj.insert("cliente_telefono".to_string(), ct);
                            }
                        } else if action == "ACTUALIZAR_ESTADO_DOMICILIO" {
                            if let Some(ed) = op_json.get("estado_domicilio").cloned() {
                                o_obj.insert("estado_domicilio".to_string(), ed);
                            }
                            if let Some(d) = op_json.get("domiciliario_nombre").cloned() {
                                o_obj.insert("domiciliario_nombre".to_string(), d);
                            }
                        }
                    }
                }
            }
            if action == "ASIGNAR_MESERO_ORDEN" {
                if let Some(wn) = waiter_name_for_mesa {
                    if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                        for m in mesas.iter_mut() {
                            let active = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                            let num = m.get("numero").and_then(|n| n.as_i64());
                            if active == ord_id || (mesa_num_for_waiter.is_some() && num == mesa_num_for_waiter) {
                                if let Some(mo) = m.as_object_mut() {
                                    mo.insert("mesero_actual".to_string(), wn.clone());
                                }
                            }
                        }
                    }
                }
            }
        } else if action == "REGISTRAR_PAGO_PARCIAL" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let pago_id = format!("off-pago-{}-{}", ts, seq);
            let mut created_pago = serde_json::json!({
                "id": pago_id,
                "orden_id": ord_id,
                "metodo_pago": op_json.get("metodo_pago").cloned().unwrap_or(serde_json::json!("EFECTIVO")),
                "monto_aplicado": op_json.get("monto_aplicado").cloned().unwrap_or(serde_json::json!(0)),
                "monto_recibido": op_json.get("monto_recibido").cloned().unwrap_or(serde_json::json!(0)),
                "cambio_devuelto": op_json.get("cambio_devuelto").cloned().unwrap_or(serde_json::json!(0)),
                "propina_monto": op_json.get("propina_monto").cloned().unwrap_or(serde_json::json!(0)),
                "items_pagados": op_json.get("items_pagados").cloned().unwrap_or(serde_json::json!([])),
                "nota": op_json.get("nota").cloned().unwrap_or(serde_json::json!(""))
            });
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        let arr = o_obj.entry("pagos_detalle").or_insert_with(|| serde_json::json!([]));
                        if let Some(a) = arr.as_array_mut() {
                            let next_num = a.len() + 1;
                            if let Some(p_obj) = created_pago.as_object_mut() {
                                p_obj.insert("numero_pago".to_string(), serde_json::json!(next_num));
                            }
                            a.push(created_pago.clone());
                        }
                    }
                }
            }
            extra_resp.insert("pago".to_string(), created_pago);
        } else if action == "ELIMINAR_PAGO_PARCIAL" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let pago_id = op_json.get("pago_id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(arr) = ord.get_mut("pagos_detalle").and_then(|v| v.as_array_mut()) {
                        arr.retain(|p| p.get("id").and_then(|i| i.as_str()).unwrap_or("") != pago_id);
                    }
                }
            }
        } else if action == "CAMBIAR_CANAL_ORDEN" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let canal_venta = op_json.get("canal_venta").and_then(|v| v.as_str()).unwrap_or("SALON_MESA");
            let target_mesa = op_json.get("mesa_numero").and_then(|v| v.as_i64());
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("canal_venta".to_string(), serde_json::json!(canal_venta));
                        if canal_venta == "SALON_MESA" {
                            if let Some(tm) = target_mesa {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(tm));
                                o_obj.insert("mesas_unidas".to_string(), serde_json::json!([tm]));
                            }
                            o_obj.insert("costo_domicilio".to_string(), serde_json::json!(0));
                        } else {
                            o_obj.insert("mesa_numero".to_string(), serde_json::Value::Null);
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!([]));
                            if canal_venta == "MOSTRADOR_LLEVAR" {
                                o_obj.insert("costo_domicilio".to_string(), serde_json::json!(0));
                                o_obj.insert("estado_domicilio".to_string(), serde_json::Value::Null);
                                o_obj.insert("domiciliario_nombre".to_string(), serde_json::Value::Null);
                            } else if canal_venta == "DOMICILIO" {
                                if let Some(cn) = op_json.get("cliente_nombre").cloned() {
                                    o_obj.insert("cliente_nombre".to_string(), cn);
                                }
                                if let Some(ct) = op_json.get("cliente_telefono").cloned() {
                                    o_obj.insert("cliente_telefono".to_string(), ct);
                                }
                                if let Some(cd) = op_json.get("cliente_direccion").cloned() {
                                    o_obj.insert("cliente_direccion".to_string(), cd);
                                }
                                if let Some(dn) = op_json.get("domiciliario_nombre").cloned() {
                                    o_obj.insert("domiciliario_nombre".to_string(), dn);
                                }
                                let dom_cost = op_json.get("costo_domicilio").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).round();
                                o_obj.insert("costo_domicilio".to_string(), serde_json::json!(dom_cost));
                                o_obj.insert("estado_domicilio".to_string(), serde_json::json!("RECIBIDO"));
                            }
                        }
                    }
                    Self::recalculate_order_totals_with_tax(ord);
                }
            }
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let num = m.get("numero").and_then(|n| n.as_i64());
                    let active_ord = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                    if active_ord == ord_id && (canal_venta != "SALON_MESA" || num != target_mesa) {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                            mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                        }
                    }
                    if canal_venta == "SALON_MESA" && target_mesa.is_some() && num == target_mesa {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                            mo.insert("orden_activa_id".to_string(), serde_json::json!(ord_id));
                        }
                    }
                }
            }
        } else if action == "UNIR_MESA_CONTIGUA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let target_num = op_json.get("mesa_contigua_numero").and_then(|v| v.as_i64());
            if let Some(tn) = target_num {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(tn) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("OCUPADA"));
                                mo.insert("orden_activa_id".to_string(), serde_json::json!(ord_id));
                            }
                        }
                    }
                }
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(o_obj) = ord.as_object_mut() {
                            let mut nums: Vec<i64> = o_obj
                                .get("mesas_unidas")
                                .and_then(|v| v.as_array())
                                .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
                                .unwrap_or_default();
                            if let Some(mn) = o_obj.get("mesa_numero").and_then(|v| v.as_i64()) {
                                if !nums.contains(&mn) { nums.push(mn); }
                            }
                            if !nums.contains(&tn) { nums.push(tn); }
                            nums.sort();
                            if let Some(&first_m) = nums.first() {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(first_m));
                            }
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!(nums));
                        }
                    }
                }
            }
        } else if action == "SEPARAR_MESA_CONTIGUA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            let detach_num = op_json.get("mesa_numero_separar").and_then(|v| v.as_i64());
            if let Some(dn) = detach_num {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(dn) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                                mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
                if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                    if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                        if let Some(o_obj) = ord.as_object_mut() {
                            let mut nums: Vec<i64> = o_obj
                                .get("mesas_unidas")
                                .and_then(|v| v.as_array())
                                .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
                                .unwrap_or_default();
                            nums.retain(|&x| x != dn);
                            nums.sort();
                            if let Some(&first_m) = nums.first() {
                                o_obj.insert("mesa_numero".to_string(), serde_json::json!(first_m));
                            }
                            o_obj.insert("mesas_unidas".to_string(), serde_json::json!(nums));
                        }
                    }
                }
            }
        } else if action == "UNIR_MESAS" {
            let ord_origen_id = op_json.get("orden_origen_id").and_then(|v| v.as_str()).unwrap_or("");
            let ord_destino_id = op_json.get("orden_destino_id").and_then(|v| v.as_str()).unwrap_or("");
            let mut moved_items: Vec<serde_json::Value> = Vec::new();
            let mut mesa_origen: Option<i64> = None;

            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(orig) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_origen_id) {
                    mesa_origen = orig.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(its) = orig.get("items").and_then(|v| v.as_array()) {
                        for it in its {
                            if it.get("estado_comanda").and_then(|s| s.as_str()).unwrap_or("") != "ANULADO" {
                                moved_items.push(it.clone());
                            }
                        }
                    }
                    if let Some(o_obj) = orig.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!("ANULADA"));
                    }
                }
                if let Some(dest) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_destino_id) {
                    if let Some(dest_its) = dest.get_mut("items").and_then(|v| v.as_array_mut()) {
                        for it in moved_items {
                            dest_its.push(it);
                        }
                    }
                    Self::recalculate_order_totals_with_tax(dest);
                }
            }
            if let Some(mo_num) = mesa_origen {
                if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                    for m in mesas.iter_mut() {
                        if m.get("numero").and_then(|n| n.as_i64()) == Some(mo_num) {
                            if let Some(mo) = m.as_object_mut() {
                                mo.insert("estado".to_string(), serde_json::json!("LIBRE"));
                                mo.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }
        } else if action == "IMPRIMIR_PRECUENTA" {
            let ord_id = op_json.get("orden_id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes.iter_mut().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id) {
                    if let Some(o_obj) = ord.as_object_mut() {
                        let prev_cnt = o_obj.get("precuenta_impresa_veces").and_then(|v| v.as_u64()).unwrap_or(0);
                        o_obj.insert("precuenta_impresa_veces".to_string(), serde_json::json!(prev_cnt + 1));
                        o_obj.insert("estado".to_string(), serde_json::json!("PRECUENTA"));
                    }
                }
            }
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    if m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("") == ord_id {
                        if let Some(mo) = m.as_object_mut() {
                            mo.insert("estado".to_string(), serde_json::json!("PRECUENTA_IMPRESA"));
                        }
                    }
                }
            }
        } else if action == "FACTURAR_SUBCUENTA_ORDEN" {
            let ts_u64 = ts as u64;
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let iso_now = op_json
                .get("pagado_at")
                .or_else(|| op_json.get("client_created_at"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let caja_tag = Self::build_caja_tag(&req_caja_nombre);
            let yymmdd_full = fecha_op.replace('-', "");
            let yymmdd = if yymmdd_full.len() >= 6 {
                yymmdd_full[yymmdd_full.len() - 6..].to_string()
            } else {
                yymmdd_full
            };
            let existing_sub_id = op_json
                .get("sub_orden_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let already_exists = root
                .get("ordenes")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter().any(|o| {
                        o.get("id").and_then(|v| v.as_str()).unwrap_or("") == existing_sub_id
                            && o.get("estado").and_then(|v| v.as_str()).unwrap_or("") == "FACTURADA"
                    })
                })
                .unwrap_or(false);
            let pre_cons = if already_exists {
                None
            } else {
                let fac_seq = self.next_persistent_seq("facturas_offline");
                Some(format!("OFF-{}-{}-{:04}", caja_tag, yymmdd, fac_seq))
            };
            match Self::apply_facturar_subcuenta_on_root(
                &mut root,
                &op_json,
                &req_caja_nombre,
                &fecha_op,
                &iso_now,
                pre_cons.as_deref(),
                ts_u64,
                false,
            ) {
                Ok(res_val) => {
                    if res_val
                        .get("redirect_full_parent")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false)
                    {
                        let parent_id = res_val
                            .get("orden_origen_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let mut full_op = op_json.clone();
                        if let Some(fo) = full_op.as_object_mut() {
                            fo.insert("action".to_string(), serde_json::json!("FACTURAR_ORDEN"));
                            fo.insert("orden_id".to_string(), serde_json::json!(parent_id));
                            fo.insert("propina".to_string(), serde_json::json!(0));
                            fo.insert("descuento".to_string(), serde_json::json!(0));
                            fo.remove("sub_orden_id");
                            fo.remove("selections");
                        }
                        drop(_guard);
                        return self.apply_and_queue_action(full_op);
                    }
                    if let Some(cons) = pre_cons {
                        if let Some(op_obj) = op_json.as_object_mut() {
                            op_obj.insert(
                                "consecutivo_offline".to_string(),
                                serde_json::json!(cons),
                            );
                        }
                    }
                    if let Some(ord_out) = res_val.get("orden").cloned() {
                        extra_resp.insert("orden".to_string(), ord_out);
                    }
                    if let Some(par_out) = res_val.get("orden_padre").cloned() {
                        extra_resp.insert("orden_padre".to_string(), par_out);
                    }
                    if res_val
                        .get("alreadyInvoiced")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false)
                    {
                        extra_resp.insert(
                            "alreadyInvoiced".to_string(),
                            serde_json::json!(true),
                        );
                    }
                }
                Err(err_json) => {
                    return err_json;
                }
            }
        } else if action == "FACTURAR_ORDEN"
            || action == "ANULAR_ORDEN_COMPLETA"
            || action == "ANULAR_ORDEN"
            || action == "ANULAR_TICKET_FACTURADO"
        {
            let active_ses_for_factura =
                Self::resolve_active_session_id_for_caja(&root, &req_caja_nombre, &op_json);
            let ord_id = op_json
                .get("orden_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let ts_u64 = ts as u64;
            let next_estado = if action == "FACTURAR_ORDEN" {
                "FACTURADA"
            } else {
                "ANULADA"
            };
            let mut mesa_to_free: Option<i64> = None;
            let mut mesas_unidas_to_free: Vec<i64> = Vec::new();
            let mut facturada_orden_json: Option<serde_json::Value> = None;
            let mut consumo_interno_entry: Option<serde_json::Value> = None;
            let mut credito_cargo_entry: Option<serde_json::Value> = None;
            let mut assigned_offline_cons: Option<String> = None;
            let mut anul_ord_evt_live: Option<(String, Option<i64>, String, f64)> = None;
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let iso_now = op_json
                .get("pagado_at")
                .or_else(|| op_json.get("client_created_at"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let alias_map_live = root
                .get("localSessionAliasMap")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            // WP-F4-06: Regla antifraude estricta para créditos antes de mutar/encolar en pendingOps.
            let mut canonical_credit_client: Option<(String, String, String)> = None;
            if action == "FACTURAR_ORDEN" {
                let req_pago_cred = op_json
                    .get("pago_credito")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0);
                let req_metodo_up = op_json
                    .get("metodo_pago")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_ascii_uppercase();
                let has_credit_detail = op_json
                    .get("pagos_detalle")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter().any(|p| {
                            p.get("metodo_pago")
                                .and_then(|m| m.as_str())
                                .map(|s| s.trim().eq_ignore_ascii_case("CREDITO"))
                                .unwrap_or(false)
                                && p.get("monto_aplicado").and_then(|v| v.as_f64()).unwrap_or(0.0) > 0.0
                        })
                    })
                    .unwrap_or(false);
                let requires_credit_client = req_metodo_up != "CONSUMO_INTERNO"
                    && (req_pago_cred > 0.0 || req_metodo_up == "CREDITO" || has_credit_detail);
                if requires_credit_client {
                    let ord_cli_id = root
                        .get("ordenes")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| arr.iter().find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id))
                        .and_then(|o| o.get("cliente_id"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let req_cli_id = op_json
                        .get("cliente_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let eff_cli_id = if !req_cli_id.is_empty() { req_cli_id } else { ord_cli_id };
                    if eff_cli_id.is_empty() {
                        return serde_json::json!({
                            "success": false,
                            "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                            "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                        });
                    }
                    let matched_cli = root
                        .get("clientes")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| {
                            arr.iter().find(|c| {
                                c.get("id").and_then(|i| i.as_str()).map(|s| s.trim()) == Some(eff_cli_id.as_str())
                                    && c.get("activo").and_then(|a| a.as_bool()).unwrap_or(true)
                            })
                        })
                        .cloned();
                    match matched_cli {
                        Some(cli_val) => {
                            let cid = cli_val.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            let cnom = cli_val.get("nombre").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            let ctel = cli_val.get("telefono").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            if cid.is_empty() || cnom.is_empty() {
                                return serde_json::json!({
                                    "success": false,
                                    "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                                    "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                                });
                            }
                            if let Some(op_obj) = op_json.as_object_mut() {
                                op_obj.insert("cliente_id".to_string(), serde_json::json!(cid.clone()));
                                op_obj.insert("cliente_nombre".to_string(), serde_json::json!(cnom.clone()));
                                op_obj.insert("cliente_telefono".to_string(), serde_json::json!(ctel.clone()));
                            }
                            canonical_credit_client = Some((cid, cnom, ctel));
                        }
                        None => {
                            return serde_json::json!({
                                "success": false,
                                "code": "CREDIT_REGISTERED_CLIENT_REQUIRED",
                                "error": "Para facturar a crédito debes seleccionar un cliente registrado y activo."
                            });
                        }
                    }
                }
            }
            if let Some(ordenes) = root.get_mut("ordenes").and_then(|v| v.as_array_mut()) {
                if let Some(ord) = ordenes
                    .iter_mut()
                    .find(|o| o.get("id").and_then(|i| i.as_str()).unwrap_or("") == ord_id)
                {
                    if action == "FACTURAR_ORDEN" {
                        let cur_est = ord.get("estado").and_then(|v| v.as_str()).unwrap_or("ABIERTA");
                        if cur_est == "FACTURADA" {
                            return serde_json::json!({
                                "success": false,
                                "code": "ALREADY_INVOICED",
                                "error": "Este ticket ya fue cobrado en otra caja."
                            });
                        }
                        let locked_by = ord
                            .get("bloqueada_cobro_por")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        let locked_until = ord
                            .get("bloqueada_cobro_hasta_ms")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        if !locked_by.is_empty()
                            && !locked_by.eq_ignore_ascii_case(&req_caja_nombre)
                            && locked_until > ts_u64
                        {
                            return serde_json::json!({
                                "success": false,
                                "code": "ORDER_LOCKED_BY_OTHER_CAJA",
                                "error": format!("Esta cuenta está siendo cobrada en {}.", locked_by)
                            });
                        }
                        // Regla antifraude WP-F4-06 ya validada antes de mutar/encolar.
                        let _ = &canonical_credit_client;
                        // Transicionar ítems aún en PENDIENTE a ENTREGADO sin encolar comandas
                        if let Some(items) = ord.get_mut("items").and_then(|v| v.as_array_mut()) {
                            for it in items.iter_mut() {
                                if it.get("estado_comanda").and_then(|s| s.as_str()) == Some("PENDIENTE") {
                                    if let Some(it_obj) = it.as_object_mut() {
                                        it_obj.insert("estado_comanda".to_string(), serde_json::json!("ENTREGADO"));
                                    }
                                }
                            }
                        }
                    }
                    mesa_to_free = ord.get("mesa_numero").and_then(|n| n.as_i64());
                    if let Some(arr) = ord.get("mesas_unidas").and_then(|v| v.as_array()) {
                        mesas_unidas_to_free = arr.iter().filter_map(|x| x.as_i64()).collect();
                    }
                    if let Some(o_obj) = ord.as_object_mut() {
                        o_obj.insert("estado".to_string(), serde_json::json!(next_estado));
                        o_obj.insert("bloqueada_cobro_por".to_string(), serde_json::Value::Null);
                        o_obj.insert("bloqueada_cobro_hasta_ms".to_string(), serde_json::Value::Null);
                        if action == "FACTURAR_ORDEN" {
                            let is_dom = o_obj
                                .get("canal_venta")
                                .and_then(|v| v.as_str())
                                == Some("DOMICILIO")
                                || o_obj
                                    .get("estado_domicilio")
                                    .and_then(|v| v.as_str())
                                    == Some("EN_DOMICILIO_POR_COBRAR");
                            if is_dom {
                                o_obj.insert(
                                    "estado_domicilio".to_string(),
                                    serde_json::json!("ENTREGADO"),
                                );
                            }
                            // Consecutivo offline persistente OFF-{CAJA_TAG}-{YYMMDD}-{SEQ:04}
                            let cur_cons = o_obj
                                .get("consecutivo")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            if !cur_cons.starts_with("POS-") && !cur_cons.starts_with("OFF-") {
                                let caja_tag = Self::build_caja_tag(&req_caja_nombre);
                                let yymmdd_full = fecha_op.replace('-', "");
                                let yymmdd = if yymmdd_full.len() >= 6 {
                                    yymmdd_full[yymmdd_full.len() - 6..].to_string()
                                } else {
                                    yymmdd_full
                                };
                                let fac_seq = self.next_persistent_seq("facturas_offline");
                                let off_cons = format!("OFF-{}-{}-{:04}", caja_tag, yymmdd, fac_seq);
                                o_obj.insert("consecutivo".to_string(), serde_json::json!(off_cons));
                                o_obj.insert("consecutivo_offline".to_string(), serde_json::json!(off_cons));
                                assigned_offline_cons = Some(off_cons);
                            } else if cur_cons.starts_with("OFF-") {
                                o_obj.insert("consecutivo_offline".to_string(), serde_json::json!(cur_cons));
                                assigned_offline_cons = Some(cur_cons);
                            }
                            // Preservar invariantes antifraude: NO modificar comandera_origen_id, comandera_origen_nombre ni creado_por_usuario.
                            o_obj.insert("caja_nombre".to_string(), serde_json::json!(req_caja_nombre));
                            o_obj.insert("fecha".to_string(), serde_json::json!(fecha_op));
                            o_obj.insert("pagado_at".to_string(), serde_json::json!(iso_now));
                            o_obj.insert("closed_at".to_string(), serde_json::json!(iso_now));
                            for field in [
                                "sesion_caja_id",
                                "caja_id",
                                "cajero_nombre",
                                "cliente_id",
                                "cliente_nombre",
                                "cliente_telefono",
                                "area_consumo",
                                "pagos_detalle",
                                "metodo_pago",
                                "pago_efectivo",
                                "pago_datafono",
                                "pago_transferencia",
                                "pago_credito",
                                "efectivo_recibido",
                                "cambio_entregado",
                                "propina",
                                "descuento",
                            ] {
                                if let Some(val) = op_json.get(field).cloned() {
                                    o_obj.insert(field.to_string(), val);
                                }
                            }
                            let cur_ord_ses = o_obj
                                .get("sesion_caja_id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            let canonical_ses = if !cur_ord_ses.is_empty() {
                                alias_map_live
                                    .get(&cur_ord_ses)
                                    .and_then(|v| v.as_str())
                                    .map(|s| s.trim().to_string())
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or(cur_ord_ses)
                            } else {
                                active_ses_for_factura.clone()
                            };
                            if !canonical_ses.is_empty() {
                                o_obj.insert("sesion_caja_id".to_string(), serde_json::json!(canonical_ses));
                            }
                            o_obj.insert("flujo_seq".to_string(), serde_json::json!(next_off_seq()));
                            let is_consumo_int = o_obj
                                .get("metodo_pago")
                                .and_then(|v| v.as_str())
                                == Some("CONSUMO_INTERNO");
                            if is_consumo_int {
                                o_obj.insert("propina".to_string(), serde_json::json!(0));
                                o_obj.insert("descuento".to_string(), serde_json::json!(0));
                            }
                        }
                    }
                    if action == "FACTURAR_ORDEN" {
                        Self::recalculate_order_totals_with_tax(ord);
                        let cloned = ord.clone();
                        if cloned.get("metodo_pago").and_then(|v| v.as_str()) == Some("CONSUMO_INTERNO") {
                            consumo_interno_entry = Some(cloned.clone());
                        } else if cloned.get("pago_credito").and_then(|v| v.as_f64()).unwrap_or(0.0) > 0.0 {
                            credito_cargo_entry = Some(cloned.clone());
                        }
                        facturada_orden_json = Some(cloned);
                    } else if action == "ANULAR_ORDEN_COMPLETA" {
                        let cmd_names: Vec<String> = ord
                            .get("items")
                            .and_then(|v| v.as_array())
                            .map(|items| {
                                items
                                    .iter()
                                    .filter(|it| {
                                        let ec = it
                                            .get("estado_comanda")
                                            .and_then(|s| s.as_str())
                                            .unwrap_or("PENDIENTE")
                                            .to_uppercase();
                                        ec == "COMANDADO"
                                            || ec == "ENTREGADO"
                                            || it
                                                .get("comandado_at")
                                                .and_then(|v| v.as_str())
                                                .map(|s| !s.is_empty())
                                                .unwrap_or(false)
                                    })
                                    .map(|it| {
                                        let q = it.get("cantidad").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                        let n = it.get("nombre_producto").and_then(|v| v.as_str()).unwrap_or("Producto");
                                        format!("{}x {}", q, n)
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        if !cmd_names.is_empty() {
                            let cons = ord.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            let mesa_n = ord.get("mesa_numero").and_then(|v| v.as_i64());
                            let total = ord.get("gran_total").and_then(|v| v.as_f64()).unwrap_or(0.0);
                            anul_ord_evt_live = Some((cons, mesa_n, cmd_names.join(", "), total));
                        }
                    }
                }
            }
            if let Some(off_cons) = assigned_offline_cons {
                if let Some(op_obj) = op_json.as_object_mut() {
                    op_obj.insert("consecutivo_offline".to_string(), serde_json::json!(off_cons));
                }
            }
            if let Some(ci) = consumo_interno_entry {
                Self::upsert_consumo_interno_hoy(&mut root, ci);
            }
            if let Some(cred_ord) = credito_cargo_entry {
                Self::apply_cargo_credito_on_root(&mut root, &cred_ord);
            }
            if let Some((cons, mesa_num, items_str, valor)) = anul_ord_evt_live {
                let hora = colombia_hhmm_from_ms(ts);
                let cajero = op_json.get("usuario").or_else(|| op_json.get("cajero_nombre")).and_then(|v| v.as_str()).unwrap_or("Cajero").to_string();
                let modo_auth = op_json.get("modo_autorizacion").and_then(|v| v.as_str()).unwrap_or("PIN_SUPERVISOR").to_string();
                let motivo_cod = op_json.get("motivo_codigo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let motivo = op_json.get("motivo").and_then(|v| v.as_str()).unwrap_or("Ticket cancelado en caja").to_string();
                let estado_rev = if modo_auth.eq_ignore_ascii_case("CAJA_CON_AUDITORIA") { "PENDIENTE_REVISION_ADMIN" } else { "NO_REQUIERE" };
                let evt_id = format!("evt-anul-ord-{}", ord_id);
                let desc = format!("Ticket {} cancelado por {}. Motivo: {}{}.", cons, cajero, if motivo_cod.is_empty() { "".to_string() } else { format!("[{}] ", motivo_cod) }, motivo);
                Self::append_anulacion_evento_turno(
                    &mut root,
                    &evt_id,
                    "ANULACION_ORDEN_COMPLETA",
                    if valor > 0.0 { "MEDIO" } else { "BAJO" },
                    &req_caja_nombre,
                    &cajero,
                    if cons.is_empty() { None } else { Some(cons.as_str()) },
                    mesa_num,
                    valor,
                    &desc,
                    estado_rev,
                    &motivo_cod,
                    &motivo,
                    &hora,
                    &items_str,
                    &modo_auth,
                    &iso_now,
                );
            }
            if let Some(ord_out) = facturada_orden_json {
                extra_resp.insert("orden".to_string(), ord_out);
            }
            let mantener_ocupada = action == "FACTURAR_ORDEN"
                && op_json
                    .get("mantener_mesa_ocupada")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
            let motivo_post_pago = op_json
                .get("motivo_ocupacion_post_pago")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Pagó por adelantado — consumiendo en mesa".to_string());
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let num = m.get("numero").and_then(|n| n.as_i64());
                    let active_ord = m.get("orden_activa_id").and_then(|v| v.as_str()).unwrap_or("");
                    let should_free = active_ord == ord_id
                        || (mesa_to_free.is_some() && num == mesa_to_free)
                        || num.map(|n| mesas_unidas_to_free.contains(&n)).unwrap_or(false);
                    if should_free {
                        if let Some(m_obj) = m.as_object_mut() {
                            m_obj.insert("estado".to_string(), serde_json::json!("LIBRE"));
                            m_obj.insert("orden_activa_id".to_string(), serde_json::Value::Null);
                            if mantener_ocupada {
                                m_obj.insert("estado_manual".to_string(), serde_json::json!("OCUPADA_PAGADA"));
                                m_obj.insert("motivo_estado".to_string(), serde_json::json!(motivo_post_pago));
                                m_obj.insert("estado_manual_por".to_string(), serde_json::json!(req_caja_nombre));
                            } else {
                                m_obj.insert("estado_manual".to_string(), serde_json::Value::Null);
                                m_obj.insert("motivo_estado".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_por".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_at".to_string(), serde_json::Value::Null);
                                m_obj.insert("mesero_actual".to_string(), serde_json::Value::Null);
                            }
                        }
                    }
                }
            }
            if !active_ses_for_factura.is_empty() {
                if let Some(op_obj) = op_json.as_object_mut() {
                    if op_obj
                        .get("sesion_caja_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .is_empty()
                    {
                        op_obj.insert(
                            "sesion_caja_id".to_string(),
                            serde_json::json!(active_ses_for_factura),
                        );
                    }
                }
            }
            Self::recompute_consolidado_and_flujo_on_root(&mut root, &req_caja_nombre);
        } else if action == "CAMBIAR_ESTADO_MANUAL_MESA" {
            let target_id = op_json.get("mesa_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let target_num = op_json.get("mesa_numero").and_then(|v| v.as_i64());
            let raw_est = op_json
                .get("estado_manual")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_uppercase();
            let motivo = op_json
                .get("motivo")
                .or_else(|| op_json.get("motivo_estado"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let usuario = op_json
                .get("cajero_nombre")
                .and_then(|v| v.as_str())
                .unwrap_or(&req_caja_nombre)
                .trim()
                .to_string();
            let mesero = op_json
                .get("mesero_nombre")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let mut updated_mesa = serde_json::Value::Null;
            if let Some(mesas) = root.get_mut("mesas").and_then(|v| v.as_array_mut()) {
                for m in mesas.iter_mut() {
                    let mid = m.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    let mnum = m.get("numero").and_then(|v| v.as_i64());
                    let matched = (!target_id.is_empty() && mid == target_id)
                        || (target_num.is_some() && mnum == target_num);
                    if matched {
                        if let Some(m_obj) = m.as_object_mut() {
                            if raw_est.is_empty() || raw_est == "LIBRE" || raw_est == "NULL" {
                                m_obj.insert("estado_manual".to_string(), serde_json::Value::Null);
                                m_obj.insert("motivo_estado".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_por".to_string(), serde_json::Value::Null);
                                m_obj.insert("estado_manual_at".to_string(), serde_json::Value::Null);
                                let has_ord = m_obj
                                    .get("orden_activa_id")
                                    .and_then(|x| x.as_str())
                                    .map(|s| !s.is_empty())
                                    .unwrap_or(false);
                                if !has_ord {
                                    m_obj.insert("estado".to_string(), serde_json::json!("LIBRE"));
                                    m_obj.insert("mesero_actual".to_string(), serde_json::Value::Null);
                                }
                            } else {
                                m_obj.insert("estado_manual".to_string(), serde_json::json!(raw_est));
                                m_obj.insert("motivo_estado".to_string(), serde_json::json!(motivo));
                                m_obj.insert("estado_manual_por".to_string(), serde_json::json!(usuario));
                                if let Some(ref ms) = mesero {
                                    m_obj.insert("mesero_actual".to_string(), serde_json::json!(ms));
                                }
                            }
                            updated_mesa = serde_json::Value::Object(m_obj.clone());
                        }
                        break;
                    }
                }
            }
            extra_resp.insert("mesa".to_string(), updated_mesa);
        } else if action == "CIERRE_PARCIAL_TURNO" || action == "CIERRE_TOTAL_CAJA" {
            let is_total = action == "CIERRE_TOTAL_CAJA";
            let hora_cierre = iso_utc_from_ms(ts);
            let resumen = match Self::apply_cierre_turno_on_root(
                &mut root,
                &op_json,
                &req_caja_nombre,
                is_total,
                &hora_cierre,
            ) {
                Ok(r) => r,
                Err(msg) => {
                    return serde_json::json!({
                        "success": false,
                        "code": "DOMICILIOS_POR_COBRAR_PENDIENTES",
                        "error": msg
                    });
                }
            };
            if let Some(op_obj) = op_json.as_object_mut() {
                op_obj.insert("hora_cierre".to_string(), serde_json::json!(hora_cierre));
            }
            extra_resp.insert("resumen".to_string(), resumen);
        } else if action == "MOVIMIENTO_EFECTIVO_CAJA" {
            let tipo = op_json
                .get("tipo")
                .and_then(|v| v.as_str())
                .unwrap_or("SALIDA")
                .trim()
                .to_uppercase();
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let hora_op = colombia_hhmm_from_ms(ts);
            let iso_now = op_json
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let active_ses = Self::resolve_active_session_id_for_caja(&root, &req_caja_nombre, &op_json);
            if let Some(op_obj) = op_json.as_object_mut() {
                if !active_ses.is_empty() && op_obj.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    op_obj.insert("sesion_caja_id".to_string(), serde_json::json!(active_ses));
                }
                op_obj.insert("fecha".to_string(), serde_json::json!(fecha_op));
                // Preservar idempotency_key intacto si vino desde el cliente
                if !idemp.is_empty() {
                    op_obj.insert("idempotency_key".to_string(), serde_json::json!(idemp));
                }
            }
            let rc_off = if tipo == "SALIDA" {
                let sal_seq = self.next_persistent_seq("salidas_offline");
                let cons = format!("RC-OFF-{}-{:04}", yymmdd_from_fecha(&fecha_op), sal_seq);
                if let Some(op_obj) = op_json.as_object_mut() {
                    op_obj.insert("consecutivo_offline".to_string(), serde_json::json!(cons));
                }
                Some(cons)
            } else {
                None
            };
            if let Some(recibo) = Self::apply_movimiento_efectivo_on_root(
                &mut root,
                &op_json,
                &req_caja_nombre,
                &fecha_op,
                &hora_op,
                &iso_now,
                &op_id,
                rc_off.as_deref(),
            ) {
                extra_resp.insert("recibo".to_string(), recibo);
            }
        } else if action == "REGISTRAR_APERTURA_CAJON_SIN_VENTA" {
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let iso_now = op_json
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let ac_seq = self.next_persistent_seq("aperturas_cajon_offline");
            let ac_cons = format!("AC-OFF-{}-{:04}", yymmdd_from_fecha(&fecha_op), ac_seq);
            if let Some(op_obj) = op_json.as_object_mut() {
                op_obj.insert("consecutivo_offline".to_string(), serde_json::json!(ac_cons));
                op_obj.insert("consecutivo".to_string(), serde_json::json!(ac_cons));
            }
            Self::apply_apertura_cajon_on_root(&mut root, &op_json, &req_caja_nombre, &ac_cons, &iso_now, &op_id);
            extra_resp.insert("consecutivo".to_string(), serde_json::json!(ac_cons));
        } else if action == "REGISTRAR_ABONO_CREDITO" {
            let hora_op = colombia_hhmm_from_ms(ts);
            let active_ses = Self::resolve_active_session_id_for_caja(&root, &req_caja_nombre, &op_json);
            if let Some(op_obj) = op_json.as_object_mut() {
                if !active_ses.is_empty() && op_obj.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    op_obj.insert("sesion_caja_id".to_string(), serde_json::json!(active_ses));
                }
            }
            Self::apply_abono_credito_on_root(&mut root, &op_json, &req_caja_nombre, &hora_op);
        } else if action == "DEVOLVER_ITEM_FACTURADO" || action == "DEVOLVER_TICKET_COMPLETO" {
            let fecha_op = op_json
                .get("fecha")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| colombia_date_str_from_ms(ts));
            let hora_op = colombia_hhmm_from_ms(ts);
            let iso_now = op_json
                .get("client_created_at")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| iso_utc_from_ms(ts));
            let active_ses = Self::resolve_active_session_id_for_caja(&root, &req_caja_nombre, &op_json);
            if let Some(op_obj) = op_json.as_object_mut() {
                if !active_ses.is_empty() && op_obj.get("sesion_caja_id").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    op_obj.insert("sesion_caja_id".to_string(), serde_json::json!(active_ses));
                }
                op_obj.insert("fecha".to_string(), serde_json::json!(fecha_op));
            }
            Self::apply_devolucion_on_root(
                &mut root,
                &op_json,
                action == "DEVOLVER_TICKET_COMPLETO",
                &req_caja_nombre,
                &fecha_op,
                &hora_op,
                &iso_now,
                &op_id,
            );
        }

        if let Some(op_obj) = op_json.as_object_mut() {
            op_obj.insert("op_id".to_string(), serde_json::json!(op_id));
            op_obj.insert("seq".to_string(), serde_json::json!(seq));
            op_obj.insert("queuedAt".to_string(), serde_json::json!(ts as u64));
        }

        if let Some(ref db) = self.local_db {
            let eff_idemp = if idemp.is_empty() { op_id.clone() } else { idemp.clone() };
            db.enqueue_outbox(&op_id, &eff_idemp, &action, &op_json.to_string());
        }

        let next_ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        if let Some(obj) = root.as_object_mut() {
            obj.insert("lanVersion".to_string(), serde_json::json!(next_ver));
            let arr = obj
                .entry("pendingOps")
                .or_insert_with(|| serde_json::json!([]))
                .as_array_mut();
            if let Some(ops) = arr {
                ops.push(op_json);
            }
        }

        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }

        let mut resp = serde_json::json!({
            "success": true,
            "lanQueued": true,
            "lanVersion": next_ver,
            "op_id": op_id
        });
        if let Some(resp_obj) = resp.as_object_mut() {
            for (k, v) in extra_resp {
                resp_obj.insert(k, v);
            }
        }
        resp
    }

    fn canonical_printer_key_rs(dev: &serde_json::Value) -> String {
        let dir = dev
            .get("direccion")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let conn = dev
            .get("conexion")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_uppercase();
        let dir_low = dir.to_lowercase();
        let is_usb = dir_low.starts_with("usb:")
            || dir_low.starts_with("win:")
            || dir_low.starts_with("spool:");

        let extract_ipv4 = |s: &str| -> Option<String> {
            let bytes: Vec<&str> = s
                .split(|c: char| !(c.is_ascii_digit() || c == '.'))
                .filter(|tok| !tok.is_empty())
                .collect();
            for tok in bytes {
                let parts: Vec<&str> = tok.split('.').collect();
                if parts.len() == 4
                    && parts
                        .iter()
                        .all(|p| !p.is_empty() && p.parse::<u8>().is_ok())
                {
                    return Some(parts.join("."));
                }
            }
            None
        };

        if dev.get("is_network_port").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(port_name) = dev.get("port_name").and_then(|v| v.as_str()) {
                if let Some(ip) = extract_ipv4(port_name) {
                    return format!("tcp:{}:9100", ip);
                }
            }
        }

        if !dir.is_empty() && !is_usb {
            if let Some(ip) = extract_ipv4(dir) {
                let port = dir
                    .split(':')
                    .nth(1)
                    .and_then(|p| p.trim().parse::<u16>().ok())
                    .filter(|&p| p > 0)
                    .unwrap_or(9100);
                return format!("tcp:{}:{}", ip, port);
            }
            if conn == "LAN_9100" {
                return format!("tcp:{}", dir_low);
            }
        }

        if conn == "USB_WINDOWS" || is_usb {
            let host = dev
                .get("caja_host_usb_id")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("legacy");
            let queue = if dir_low.starts_with("usb:") || dir_low.starts_with("win:") {
                &dir[4..]
            } else if dir_low.starts_with("spool:") {
                &dir[6..]
            } else {
                dir
            };
            return format!("usb:{}:{}", host, queue.trim().to_lowercase());
        }

        let tipo = dev
            .get("tipo")
            .and_then(|v| v.as_str())
            .unwrap_or("DEVICE")
            .trim()
            .to_uppercase();
        format!("{}:{}:{}", tipo, if conn.is_empty() { "GEN" } else { &conn }, dir_low)
    }

    fn deduplicate_devices_in_root(root: &mut serde_json::Value) {
        let cajas = root
            .get("cajasCatalogo")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let mut referenced: HashSet<String> = HashSet::new();
        for c in &cajas {
            for field in [
                "impresora_recibos_id",
                "impresora_comandas_id",
                "monedero_dispositivo_id",
            ] {
                if let Some(id) = c.get(field).and_then(|v| v.as_str()) {
                    if !id.trim().is_empty() {
                        referenced.insert(id.trim().to_string());
                    }
                }
            }
        }

        let devs = match root.get("dispositivos").and_then(|v| v.as_array()) {
            Some(arr) => arr.clone(),
            None => return,
        };

        let mut winners: Vec<serde_json::Value> = Vec::new();
        let mut key_to_idx: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        let mut remapped: std::collections::HashMap<String, String> = std::collections::HashMap::new();

        for dev in devs {
            let key = Self::canonical_printer_key_rs(&dev);
            if let Some(&idx) = key_to_idx.get(&key) {
                let existing = &winners[idx];
                let ex_id = existing.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let new_id = dev.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let ex_synth = ex_id.starts_with("local-dev-");
                let new_synth = new_id.starts_with("local-dev-");
                let ex_ref = referenced.contains(&ex_id);
                let new_ref = referenced.contains(&new_id);
                let replace = (ex_synth && !new_synth) || (ex_synth == new_synth && !ex_ref && new_ref);
                if replace {
                    if !ex_id.is_empty() && !new_id.is_empty() && ex_id != new_id {
                        remapped.insert(ex_id, new_id);
                    }
                    winners[idx] = dev;
                } else if !ex_id.is_empty() && !new_id.is_empty() && ex_id != new_id {
                    remapped.insert(new_id, ex_id);
                }
            } else {
                key_to_idx.insert(key, winners.len());
                winners.push(dev);
            }
        }

        if let Some(obj) = root.as_object_mut() {
            obj.insert("dispositivos".to_string(), serde_json::Value::Array(winners));
            if !remapped.is_empty() {
                if let Some(cajas_arr) = obj.get_mut("cajasCatalogo").and_then(|v| v.as_array_mut()) {
                    for c in cajas_arr.iter_mut() {
                        if let Some(co) = c.as_object_mut() {
                            for field in [
                                "impresora_recibos_id",
                                "impresora_comandas_id",
                                "monedero_dispositivo_id",
                            ] {
                                if let Some(cur_id) = co.get(field).and_then(|v| v.as_str()).map(|s| s.to_string()) {
                                    if let Some(target_id) = remapped.get(&cur_id) {
                                        co.insert(field.to_string(), serde_json::json!(target_id));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    fn get_peripherals_snapshot(&self) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let root: serde_json::Value = serde_json::from_str(&raw)
            .unwrap_or_else(|_| serde_json::json!({}));
        let cajas = root
            .get("cajasCatalogo")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        let dispositivos = root
            .get("dispositivos")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        let pending = root
            .get("pendingPeripheralSync")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        let ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0);

        let windows_printers: Vec<winspool_native::WindowsPrinterDetail> = if cfg!(test) {
            Vec::new()
        } else {
            winspool_native::list_windows_printers_detailed_native()
        };

        let host_caja_id = cajas
            .as_array()
            .and_then(|arr| {
                arr.iter()
                    .find(|c| {
                        c.get("tipo_terminal").and_then(|v| v.as_str()) == Some("CAJA_PRINCIPAL")
                            || c.get("es_principal").and_then(|v| v.as_bool()) == Some(true)
                    })
                    .and_then(|c| c.get("id").and_then(|v| v.as_str()))
            })
            .or_else(|| root.get("hostCajaId").and_then(|v| v.as_str()))
            .map(|s| s.to_string());

        let detected_ip = get_local_ip();
        let host_ip_lan = if !detected_ip.trim().is_empty() && detected_ip != "0.0.0.0" {
            Some(detected_ip)
        } else {
            None
        };

        serde_json::json!({
            "success": true,
            "cajasCatalogo": cajas,
            "dispositivos": dispositivos,
            "pendingPeripheralSync": pending,
            "windowsPrinters": windows_printers,
            "hostCajaId": host_caja_id,
            "hostIpLan": host_ip_lan,
            "state_version": ver
        })
    }

    fn apply_peripherals_update(&self, payload: serde_json::Value) -> serde_json::Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let raw = self.read_raw_cached();
        let mut root: serde_json::Value = serde_json::from_str(&raw)
            .unwrap_or_else(|_| serde_json::json!({}));

        let op = payload
            .get("op")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_uppercase();
        let dirty_for_cloud = payload
            .get("dirty_for_cloud")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let updated_at_ms = payload
            .get("updated_at_ms")
            .and_then(|v| v.as_u64())
            .unwrap_or_else(|| now_millis() as u64);

        let mut mutation_id = payload
            .get("mutation_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("psync-{}-{}", op.to_lowercase(), updated_at_ms));

        match op.as_str() {
            "ASSIGN_CAJA" => {
                if let Some(caja_patch) = payload.get("caja").and_then(|v| v.as_object()) {
                    let target_id = caja_patch
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if !target_id.is_empty() {
                        if let Some(obj) = root.as_object_mut() {
                            let arr = obj
                                .entry("cajasCatalogo")
                                .or_insert_with(|| serde_json::json!([]));
                            if let Some(list) = arr.as_array_mut() {
                                let mut found = false;
                                for item in list.iter_mut() {
                                    if item.get("id").and_then(|v| v.as_str()) == Some(target_id.as_str()) {
                                        if let Some(io) = item.as_object_mut() {
                                            for (k, v) in caja_patch {
                                                io.insert(k.clone(), v.clone());
                                            }
                                        }
                                        found = true;
                                        break;
                                    }
                                }
                                if !found {
                                    list.push(serde_json::Value::Object(caja_patch.clone()));
                                }
                            }
                        }
                        if payload.get("mutation_id").is_none() {
                            mutation_id = format!("assign-caja-{}", target_id);
                        }
                    }
                }
            }
            "UPSERT_DEVICE" => {
                if let Some(dev_val) = payload.get("dispositivo").cloned() {
                    let dev_id = dev_val
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let dev_key = Self::canonical_printer_key_rs(&dev_val);
                    if let Some(obj) = root.as_object_mut() {
                        let arr = obj
                            .entry("dispositivos")
                            .or_insert_with(|| serde_json::json!([]));
                        if let Some(list) = arr.as_array_mut() {
                            let mut replaced = false;
                            for item in list.iter_mut() {
                                let same_id = !dev_id.is_empty()
                                    && item.get("id").and_then(|v| v.as_str()) == Some(dev_id.as_str());
                                let same_key = Self::canonical_printer_key_rs(item) == dev_key;
                                if same_id || same_key {
                                    *item = dev_val.clone();
                                    replaced = true;
                                    break;
                                }
                            }
                            if !replaced {
                                list.push(dev_val);
                            }
                        }
                    }
                    if payload.get("mutation_id").is_none() {
                        mutation_id = format!("upsert-dev-{}", if dev_id.is_empty() { dev_key } else { dev_id });
                    }
                }
            }
            "DELETE_DEVICE" => {
                let target_id = payload
                    .get("dispositivo_id")
                    .or_else(|| payload.get("id"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !target_id.is_empty() {
                    if let Some(obj) = root.as_object_mut() {
                        if let Some(list) = obj.get_mut("dispositivos").and_then(|v| v.as_array_mut()) {
                            list.retain(|d| {
                                d.get("id").and_then(|v| v.as_str()) != Some(target_id.as_str())
                            });
                        }
                        if let Some(cajas) = obj.get_mut("cajasCatalogo").and_then(|v| v.as_array_mut()) {
                            for c in cajas.iter_mut() {
                                if let Some(co) = c.as_object_mut() {
                                    for field in [
                                        "impresora_recibos_id",
                                        "impresora_comandas_id",
                                        "monedero_dispositivo_id",
                                    ] {
                                        if co.get(field).and_then(|v| v.as_str()) == Some(target_id.as_str()) {
                                            co.insert(field.to_string(), serde_json::Value::Null);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if payload.get("mutation_id").is_none() {
                        mutation_id = format!("delete-dev-{}", target_id);
                    }
                }
            }
            "SYNC_CATALOG" => {
                if let Some(obj) = root.as_object_mut() {
                    if let Some(cajas) = payload.get("cajasCatalogo").and_then(|v| v.as_array()) {
                        obj.insert("cajasCatalogo".to_string(), serde_json::Value::Array(cajas.clone()));
                    }
                    if let Some(devs) = payload.get("dispositivos").and_then(|v| v.as_array()) {
                        obj.insert("dispositivos".to_string(), serde_json::Value::Array(devs.clone()));
                    }
                }
            }
            "ACK_PERIPHERAL_SYNC" => {
                let ack_ids: HashSet<String> = payload
                    .get("acked_ids")
                    .or_else(|| payload.get("mutation_ids"))
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                if let Some(obj) = root.as_object_mut() {
                    if ack_ids.is_empty() {
                        obj.insert("pendingPeripheralSync".to_string(), serde_json::json!([]));
                    } else if let Some(pending) = obj
                        .get_mut("pendingPeripheralSync")
                        .and_then(|v| v.as_array_mut())
                    {
                        pending.retain(|item| {
                            let id = item
                                .get("mutation_id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            !ack_ids.contains(id)
                        });
                    }
                }
            }
            _ => {
                return serde_json::json!({
                    "success": false,
                    "error": format!("Operacion /lan/peripherals no soportada: {}", op)
                });
            }
        }

        if op != "ACK_PERIPHERAL_SYNC" {
            Self::deduplicate_devices_in_root(&mut root);
        }

        if dirty_for_cloud && op != "ACK_PERIPHERAL_SYNC" {
            if let Some(obj) = root.as_object_mut() {
                let pending = obj
                    .entry("pendingPeripheralSync")
                    .or_insert_with(|| serde_json::json!([]));
                if let Some(arr) = pending.as_array_mut() {
                    let mut entry = payload.clone();
                    if let Some(eo) = entry.as_object_mut() {
                        eo.insert("mutation_id".to_string(), serde_json::json!(mutation_id));
                        eo.insert("updated_at_ms".to_string(), serde_json::json!(updated_at_ms));
                    }
                    arr.retain(|it| {
                        it.get("mutation_id").and_then(|v| v.as_str()) != Some(mutation_id.as_str())
                    });
                    arr.push(entry);
                }
            }
        }

        let next_ver = root.get("lanVersion").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        if let Some(obj) = root.as_object_mut() {
            obj.insert("lanVersion".to_string(), serde_json::json!(next_ver));
        }

        if let Ok(serialized) = serde_json::to_string(&root) {
            self.write_atomic(&serialized);
        }

        let cajas_out = root
            .get("cajasCatalogo")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        let devs_out = root
            .get("dispositivos")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));
        let pending_out = root
            .get("pendingPeripheralSync")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));

        serde_json::json!({
            "success": true,
            "cajasCatalogo": cajas_out,
            "dispositivos": devs_out,
            "pendingPeripheralSync": pending_out,
            "state_version": next_ver
        })
    }
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, String, String, String)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut raw: Vec<u8> = Vec::with_capacity(8192);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;

    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&chunk[..n]);
                if raw.len() > 5 * 1024 * 1024 {
                    return None;
                }
                if header_end.is_none() {
                    if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    let h_end = header_end?;
    let headers_str = String::from_utf8_lossy(&raw[..h_end]).to_string();
    let mut content_length: usize = 0;
    let mut origin = String::new();
    let mut lan_key = String::new();
    for line in headers_str.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("content-length:") {
            if let Ok(len) = line.split(':').nth(1).unwrap_or("0").trim().parse::<usize>() {
                content_length = len.min(5 * 1024 * 1024);
            }
        } else if lower.starts_with("origin:") {
            origin = line.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
        } else if lower.starts_with("x-eliana-lan-key:") {
            lan_key = line.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
        }
    }

    while raw.len() < h_end + content_length {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                raw.extend_from_slice(&chunk[..n]);
                if raw.len() > 5 * 1024 * 1024 {
                    return None;
                }
            }
        }
    }

    let first_line = headers_str.lines().next().unwrap_or("");
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() < 2 {
        return None;
    }
    let body_end = (h_end + content_length).min(raw.len());
    let body = String::from_utf8_lossy(&raw[h_end..body_end]).trim().to_string();
    Some((parts[0].to_string(), parts[1].to_string(), origin, lan_key, body))
}

fn is_allowed_lan_origin(origin: &str) -> bool {
    origin == "http://localhost"
        || origin == "https://localhost"
        || origin == "capacitor://localhost"
        || origin.starts_with("http://localhost:")
        || origin.starts_with("http://127.0.0.1:")
        || origin.starts_with("http://192.168.")
        || origin.starts_with("http://10.")
        || origin.starts_with("http://172.")
        || origin == "tauri://localhost"
        || origin == "http://tauri.localhost"
        || origin == "https://tauri.localhost"
        || origin.ends_with(".vercel.app")
}

fn is_private_lan_printer(printer_ip: &str) -> bool {
    let host = printer_ip
        .trim()
        .split(':')
        .next()
        .unwrap_or("")
        .trim();
    if host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if host.starts_with("192.168.") || host.starts_with("10.") {
        return true;
    }
    if let Some(rest) = host.strip_prefix("172.") {
        if let Some(second_octet) = rest.split('.').next().and_then(|s| s.parse::<u8>().ok()) {
            return (16..=31).contains(&second_octet);
        }
    }
    false
}

fn is_allowed_lan_printer_target(target: &str) -> bool {
    match winspool_native::classify_printer_target(target) {
        winspool_native::PrinterTargetKind::WindowsSpooler(_) => true,
        winspool_native::PrinterTargetKind::TcpRaw(addr) => is_private_lan_printer(&addr),
    }
}

const LAN_PRINT_DEDUP_TTL_SECS: u64 = 30;

#[derive(Default)]
struct PrintJobDedupCache {
    entries: std::collections::HashMap<String, std::time::Instant>,
}

impl PrintJobDedupCache {
    fn purge_expired(&mut self, now: std::time::Instant, ttl: std::time::Duration) {
        self.entries.retain(|_, ts| now.saturating_duration_since(*ts) < ttl);
    }

    fn check_and_record(
        &mut self,
        raw_key: &str,
        now: std::time::Instant,
        ttl: std::time::Duration,
    ) -> bool {
        let key = raw_key.trim();
        if key.is_empty() {
            return false;
        }
        self.purge_expired(now, ttl);
        if self.entries.contains_key(key) {
            return true;
        }
        self.entries.insert(key.to_string(), now);
        false
    }

    fn release(&mut self, raw_key: &str) {
        let key = raw_key.trim();
        if !key.is_empty() {
            self.entries.remove(key);
        }
    }

#[cfg(test)]
    fn len(&self) -> usize {
        self.entries.len()
    }
}

fn lan_print_dedup_cache() -> &'static Mutex<PrintJobDedupCache> {
    static CACHE: std::sync::OnceLock<Mutex<PrintJobDedupCache>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(PrintJobDedupCache::default()))
}

fn claim_lan_print_job_key(raw_key: &str) -> bool {
    if raw_key.trim().is_empty() {
        return false;
    }
    let Ok(mut guard) = lan_print_dedup_cache().lock() else {
        return false;
    };
    guard.check_and_record(
        raw_key,
        std::time::Instant::now(),
        std::time::Duration::from_secs(LAN_PRINT_DEDUP_TTL_SECS),
    )
}

fn release_lan_print_job_key(raw_key: &str) {
    if raw_key.trim().is_empty() {
        return;
    }
    if let Ok(mut guard) = lan_print_dedup_cache().lock() {
        guard.release(raw_key);
    }
}

fn decode_query_param(raw: &str) -> String {
    let plus_fixed = raw.replace('+', " ");
    let mut out: Vec<u8> = Vec::with_capacity(plus_fixed.len());
    let bytes = plus_fixed.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn handle_lan_connection(
    mut stream: TcpStream,
    store: LanStore,
    node_config: Arc<Mutex<LanNodeConfig>>,
    app_handle: tauri::AppHandle,
) {
    let (method, full_path, origin, lan_key, body) = match read_http_request(&mut stream) {
        Some(parsed) => parsed,
        None => return,
    };

    let (path, query) = match full_path.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (full_path.clone(), String::new()),
    };

    let allowed_origin = if is_allowed_lan_origin(&origin) {
        origin
    } else {
        "http://tauri.localhost".to_string()
    };

    let cfg = node_config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default();
    let is_primary = cfg.rol_terminal.eq_ignore_ascii_case("PRINCIPAL");

    // Servir interfaz web local para Tablets/Celulares Android en Red Local sin Internet
    if method == "GET" && !path.starts_with("/lan/") {
        let asset_key = if path == "/" || path == "/comandero" || path == "/pos" {
            "index.html".to_string()
        } else {
            path.trim_start_matches('/').to_string()
        };
        if let Some(asset) = app_handle.asset_resolver().get(asset_key.clone()) {
            let content_type = if asset_key.ends_with(".html") {
                "text/html; charset=utf-8"
            } else if asset_key.ends_with(".js") || asset_key.ends_with(".mjs") {
                "application/javascript; charset=utf-8"
            } else if asset_key.ends_with(".css") {
                "text/css; charset=utf-8"
            } else if asset_key.ends_with(".svg") {
                "image/svg+xml"
            } else if asset_key.ends_with(".png") {
                "image/png"
            } else if asset_key.ends_with(".json") {
                "application/json"
            } else {
                "application/octet-stream"
            };
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nAccess-Control-Allow-Origin: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                content_type,
                allowed_origin,
                asset.bytes.len()
            );
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(&asset.bytes);
            return;
        }
    }

    let requires_lan_key = path.starts_with("/lan/") && path != "/lan/health";
    let requires_primary = requires_lan_key && path != "/lan/print";

    let (status, resp_body) = if method == "OPTIONS" {
        ("204 No Content", String::new())
    } else if method == "GET" && path == "/lan/health" {
        (
            "200 OK",
            serde_json::json!({
                "ok": true,
                "service": "Eliana POS LAN",
                "version": env!("CARGO_PKG_VERSION"),
                "isPrimaryServer": is_primary,
                "rolTerminal": cfg.rol_terminal,
                "cajaNombre": cfg.caja_nombre,
                "establishmentNodeId": cfg.establishment_node_id,
                "localIp": get_local_ip(),
                "requiresLanKey": !cfg.lan_shared_key.trim().is_empty()
            })
            .to_string(),
        )
    } else if requires_primary && !is_primary {
        (
            "421 Misdirected Request",
            serde_json::json!({
                "success": false,
                "code": "NOT_PRIMARY_SERVER",
                "rolTerminal": cfg.rol_terminal,
                "error": format!("Este PC ({} - {}) no es la Caja Principal. Conéctate a la IP de la Caja Principal.", cfg.caja_nombre, cfg.rol_terminal)
            })
            .to_string(),
        )
    } else if requires_lan_key && !cfg.lan_shared_key.is_empty() && lan_key != cfg.lan_shared_key {
        (
            "401 Unauthorized",
            serde_json::json!({
                "success": false,
                "code": "INVALID_LAN_KEY",
                "error": "Llave de seguridad LAN inválida o faltante."
            })
            .to_string(),
        )
    } else if method == "GET" && path == "/lan/terminals" {
        ("200 OK", store.list_terminals_for_lan())
    } else if method == "POST" && path == "/lan/bind-terminal" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let client_ip = stream
                .peer_addr()
                .map(|a| a.ip().to_string())
                .unwrap_or_default();
            let (_ok, code, resp_val) = store.bind_terminal_on_lan(&val, &client_ip);
            let status_str = match code {
                200 => "200 OK",
                400 => "400 Bad Request",
                401 => "401 Unauthorized",
                404 => "404 Not Found",
                409 => "409 Conflict",
                _ => "500 Internal Server Error",
            };
            (status_str, resp_val.to_string())
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "GET" && path == "/lan/state" {
        let caja_param = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "caja")
            .map(|(_, v)| decode_query_param(v));
        let caja_id_param = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "caja_id")
            .map(|(_, v)| decode_query_param(v));
        let lite_mode = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "lite")
            .map(|(_, v)| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let since_ver = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "since_version")
            .and_then(|(_, v)| v.parse::<u64>().ok());
        let fecha_param = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "fecha")
            .map(|(_, v)| decode_query_param(v));
        (
            "200 OK",
            store.read_state_for_caja_id_opts_since_fecha(
                caja_param.as_deref(),
                caja_id_param.as_deref(),
                lite_mode,
                since_ver,
                fecha_param.as_deref(),
            ),
        )
    } else if method == "GET" && path == "/lan/wait-change" {
        let caja_param = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "caja")
            .map(|(_, v)| decode_query_param(v));
        let caja_id_param = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "caja_id")
            .map(|(_, v)| decode_query_param(v));
        let lite_mode = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "lite")
            .map(|(_, v)| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(true);
        let since_ver = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "since_version")
            .and_then(|(_, v)| v.parse::<u64>().ok())
            .unwrap_or(0);
        let timeout_ms = query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "timeout_ms")
            .and_then(|(_, v)| v.parse::<u64>().ok())
            .unwrap_or(10000);
        store.wait_for_change(since_ver, timeout_ms);
        (
            "200 OK",
            store.read_state_for_caja_id_opts_since(
                caja_param.as_deref(),
                caja_id_param.as_deref(),
                lite_mode,
                Some(since_ver),
            ),
        )
    } else if method == "GET" && path == "/lan/pending" {
        ("200 OK", store.read_pending_ops())
    } else if method == "POST" && path == "/lan/pending/ack" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let ids: Vec<String> = val
                .get("opIds")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let remaining = store.ack_pending_ops(&ids);
            (
                "200 OK",
                serde_json::json!({ "success": true, "remaining": remaining }).to_string(),
            )
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "GET" && path == "/lan/pending/quarantine" {
        ("200 OK", store.read_quarantined_ops())
    } else if method == "POST" && path == "/lan/pending/quarantine" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let op_id = val
                .get("op_id")
                .or_else(|| val.get("opId"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let reason = val
                .get("reason")
                .and_then(|v| v.as_str())
                .unwrap_or("Rechazo 4xx permanente");
            let http_status = val
                .get("http_status")
                .or_else(|| val.get("httpStatus"))
                .and_then(|v| v.as_i64());
            let quarantined_at = val
                .get("quarantined_at")
                .or_else(|| val.get("quarantinedAt"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if op_id.is_empty() {
                ("400 Bad Request", r#"{"success":false,"error":"op_id requerido"}"#.to_string())
            } else {
                let res = store.quarantine_pending_op(op_id, reason, http_status, quarantined_at);
                ("200 OK", res.to_string())
            }
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/pending/retry-quarantine" {
        let op_id_owned: Option<String> = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|val| {
                val.get("op_id")
                    .or_else(|| val.get("opId"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            });
        let res = store.retry_quarantined_ops(op_id_owned.as_deref());
        ("200 OK", res.to_string())
    } else if method == "POST" && path == "/lan/pending/discard-quarantine" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let op_id = val
                .get("op_id")
                .or_else(|| val.get("opId"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if op_id.is_empty() {
                ("400 Bad Request", r#"{"success":false,"error":"op_id requerido"}"#.to_string())
            } else {
                let res = store.discard_quarantined_op(op_id);
                ("200 OK", res.to_string())
            }
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "GET" && path == "/lan/id-map" {
        ("200 OK", store.read_id_map())
    } else if method == "POST" && path == "/lan/id-map" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let map_val = val.get("idMap").unwrap_or(&val);
            let merged = store.merge_id_map(map_val);
            ("200 OK", serde_json::json!({ "success": true, "idMap": merged }).to_string())
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/sync-cache" {
        if !body.is_empty() {
            store.write_state(&body);
        }
        ("200 OK", r#"{"success":true}"#.to_string())
    } else if method == "GET" && path == "/lan/peripherals" {
        ("200 OK", store.get_peripherals_snapshot().to_string())
    } else if method == "POST" && path == "/lan/peripherals" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let res = store.apply_peripherals_update(val);
            let ok = res.get("success").and_then(|v| v.as_bool()).unwrap_or(false);
            (if ok { "200 OK" } else { "400 Bad Request" }, res.to_string())
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/verify-admin" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let credential = val
                .get("credential")
                .or_else(|| val.get("pin"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let username_opt = val
                .get("username")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty());
            let raw_state = store.read_raw_cached();
            let root: serde_json::Value = serde_json::from_str(&raw_state).unwrap_or_default();
            let empty: Vec<serde_json::Value> = Vec::new();
            let operarios = root
                .get("operarios")
                .and_then(|v| v.as_array())
                .unwrap_or(&empty);
            let (st, payload) = verify_admin_against_operarios(
                operarios,
                credential,
                username_opt.as_deref(),
            );
            (st, payload.to_string())
        } else {
            ("400 Bad Request", r#"{"ok":false,"code":"INVALID_CREDENTIALS","error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/verify-waiter-pin" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let pin = val
                .get("pin")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let raw_state = store.read_raw_cached();
            let root: serde_json::Value = serde_json::from_str(&raw_state).unwrap_or_default();
            let empty: Vec<serde_json::Value> = Vec::new();
            let operarios = root
                .get("operarios")
                .and_then(|v| v.as_array())
                .unwrap_or(&empty);
            let (st, payload) = verify_waiter_pin_against_operarios(operarios, pin);
            (st, payload.to_string())
        } else {
            ("400 Bad Request", r#"{"ok":false,"code":"INVALID_PIN","error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/action" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let res = store.apply_and_queue_action(val);
            ("200 OK", res.to_string())
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/print" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let raw_printer = val
                .get("printerIp")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let content = val
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let job_key = val
                .get("job_key")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let ticket_type_opt = val.get("ticket_type").and_then(|v| v.as_str());
            let title_opt = val.get("title").and_then(|v| v.as_str());
            let consecutivo_opt = val.get("consecutivo").and_then(|v| v.as_str());

            let classification = classify_lan_print_job(
                ticket_type_opt,
                title_opt,
                consecutivo_opt,
                &content,
            );
            let raw_state = store.read_raw_cached();
            let state_root: serde_json::Value =
                serde_json::from_str(&raw_state).unwrap_or_default();
            let printer_ip = resolve_lan_print_target_printer(
                &classification.ticket_type,
                &raw_printer,
                &cfg.default_printer_ip,
                &state_root,
            );

            if !is_allowed_lan_printer_target(&printer_ip) {
                (
                    "403 Forbidden",
                    serde_json::json!({ "success": false, "error": "IP de impresora fuera de red local privada." }).to_string(),
                )
            } else if claim_lan_print_job_key(&job_key) {
                (
                    "200 OK",
                    serde_json::json!({
                        "success": true,
                        "deduplicated": true,
                        "ticket_type": classification.ticket_type,
                        "title": classification.title,
                        "pdf_subdir": classification.pdf_subdir,
                        "file_prefix": classification.file_prefix,
                    })
                    .to_string(),
                )
            } else {
                match print_escpos_ticket(printer_ip, content) {
                    Ok(msg) => (
                        "200 OK",
                        serde_json::json!({
                            "success": true,
                            "message": msg,
                            "ticket_type": classification.ticket_type,
                            "title": classification.title,
                            "pdf_subdir": classification.pdf_subdir,
                            "file_prefix": classification.file_prefix,
                        })
                        .to_string(),
                    ),
                    Err(err) => {
                        release_lan_print_job_key(&job_key);
                        (
                            "200 OK",
                            serde_json::json!({ "success": false, "error": err }).to_string(),
                        )
                    }
                }
            }
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else if method == "POST" && path == "/lan/open-drawer" {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
            let raw_printer = val
                .get("printerIp")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let printer_ip = if raw_printer.is_empty() || raw_printer == "127.0.0.1:9100" {
                if !cfg.default_printer_ip.trim().is_empty() {
                    cfg.default_printer_ip.clone()
                } else {
                    "127.0.0.1:9100".to_string()
                }
            } else {
                raw_printer
            };
            let model = val
                .get("model")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if !is_allowed_lan_printer_target(&printer_ip) {
                (
                    "403 Forbidden",
                    serde_json::json!({ "success": false, "error": "IP de impresora fuera de red local privada." }).to_string(),
                )
            } else {
                match open_cash_drawer(printer_ip, model) {
                    Ok(msg) => (
                        "200 OK",
                        serde_json::json!({ "success": true, "message": msg }).to_string(),
                    ),
                    Err(err) => (
                        "200 OK",
                        serde_json::json!({ "success": false, "error": err }).to_string(),
                    ),
                }
            }
        } else {
            ("400 Bad Request", r#"{"success":false,"error":"JSON invalido"}"#.to_string())
        }
    } else {
        ("404 Not Found", r#"{"error":"Not found"}"#.to_string())
    };

    let response = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: {}\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, X-Eliana-Lan-Key\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        allowed_origin,
        resp_body.len(),
        resp_body
    );
    let _ = stream.write_all(response.as_bytes());
}

fn ensure_windows_firewall_port_4545() {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if let Ok(out) = Command::new("netsh")
            .args([
                "advfirewall",
                "firewall",
                "show",
                "rule",
                "name=ELIANA POS LAN 4545",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if !out.status.success() {
                let _ = Command::new("netsh")
                    .args([
                        "advfirewall",
                        "firewall",
                        "add",
                        "rule",
                        "name=ELIANA POS LAN 4545",
                        "dir=in",
                        "action=allow",
                        "protocol=TCP",
                        "localport=4545",
                        "profile=any",
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
            }
        }
    }
}

fn start_lan_server(
    store: LanStore,
    health_state: Arc<Mutex<LanServerHealth>>,
    node_config: Arc<Mutex<LanNodeConfig>>,
    app_handle: tauri::AppHandle,
) {
    thread::spawn(move || {
        ensure_windows_firewall_port_4545();
        match TcpListener::bind("0.0.0.0:4545") {
            Ok(listener) => {
                if let Ok(mut h) = health_state.lock() {
                    h.running = true;
                    h.port = 4545;
                    h.bind_error = None;
                }
                for stream in listener.incoming().flatten() {
                    let s = store.clone();
                    let nc = node_config.clone();
                    let a = app_handle.clone();
                    thread::spawn(move || handle_lan_connection(stream, s, nc, a));
                }
            }
            Err(e) => {
                if let Ok(mut h) = health_state.lock() {
                    h.running = false;
                    h.port = 4545;
                    h.bind_error = Some(format!("No se pudo abrir puerto LAN 4545: {}", e));
                }
            }
        }
    });
}

#[tauri::command]
fn get_local_ip() -> String {
    let mut fallback: Option<String> = None;
    for target in [
        "192.168.80.1:80",
        "192.168.1.1:80",
        "192.168.0.1:80",
        "192.168.10.1:80",
        "192.168.20.1:80",
        "192.168.100.1:80",
        "10.0.0.1:80",
        "172.16.0.1:80",
        "172.20.10.1:80",
        "8.8.8.8:80",
    ] {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect(target).is_ok() {
                if let Ok(addr) = socket.local_addr() {
                    let ip = addr.ip().to_string();
                    if ip != "127.0.0.1" && ip != "0.0.0.0" {
                        if ip.starts_with("192.168.") || ip.starts_with("10.") {
                            return ip;
                        }
                        if fallback.is_none() {
                            fallback = Some(ip);
                        }
                    }
                }
            }
        }
    }
    fallback.unwrap_or_else(|| "127.0.0.1".to_string())
}

fn encode_cp850(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for ch in text.chars() {
        let byte = match ch {
            '\u{0000}'..='\u{007F}' => ch as u8,
            'á' => 0xA0,
            'é' => 0x82,
            'í' => 0xA1,
            'ó' => 0xA2,
            'ú' => 0xA3,
            'Á' => 0xB5,
            'É' => 0x90,
            'Í' => 0xD6,
            'Ó' => 0xE0,
            'Ú' => 0xE9,
            'ñ' => 0xA4,
            'Ñ' => 0xA5,
            'ü' => 0x81,
            'Ü' => 0x9A,
            '¿' => 0xA8,
            '¡' => 0xAD,
            '°' => 0xF8,
            _ => b'?',
        };
        out.push(byte);
    }
    out
}

#[tauri::command]
fn minimize_app(window: tauri::Window) {
    let _ = window.minimize();
}

fn sanitize_fs_segment(raw: &str) -> String {
    raw.chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

#[tauri::command]
fn get_default_printables_dir(app: tauri::AppHandle) -> Result<String, String> {
    let base_dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().document_dir())
        .map_err(|e| format!("No se pudo localizar el Escritorio: {}", e))?;
    Ok(base_dir.join("Impresiones_POS").to_string_lossy().to_string())
}

#[tauri::command]
fn open_local_folder(path: String) -> Result<(), String> {
    let target = PathBuf::from(path.trim());
    if !target.exists() {
        fs::create_dir_all(&target)
            .map_err(|e| format!("No se pudo crear carpeta {:?}: {}", target, e))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("No se pudo abrir explorador: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
    }
    Ok(())
}

#[derive(serde::Deserialize)]
struct DesktopHttpProxyRequest {
    url: String,
    method: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
    body: Option<String>,
    timeout_ms: Option<u64>,
}

#[derive(serde::Serialize)]
struct DesktopHttpProxyResponse {
    status: u16,
    body: String,
    content_type: String,
}

static PROXY_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();

fn ensure_rustls_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

fn get_or_init_proxy_client() -> Result<reqwest::Client, String> {
    ensure_rustls_crypto_provider();
    if let Some(existing) = PROXY_CLIENT.get() {
        return Ok(existing.clone());
    }
    let built = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("Error inicializando cliente TLS: {}", e))?;
    let _ = PROXY_CLIENT.set(built.clone());
    Ok(built)
}

fn resolve_boot_crash_log_path() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let dir = PathBuf::from(appdata).join("com.eliana.pos");
        let _ = std::fs::create_dir_all(&dir);
        return dir.join("eliana_boot_crash.log");
    }
    std::env::temp_dir().join("eliana_boot_crash.log")
}

fn install_crash_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let ts = iso_utc_from_ms(now_millis());
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let line = format!(
            "[{}] thread='{}' at {} | {}\n",
            ts, thread_name, location, payload
        );
        let log_path = resolve_boot_crash_log_path();
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_path)
        {
            use std::io::Write;
            let _ = file.write_all(line.as_bytes());
        }
        prev(info);
    }));
}

#[tauri::command]
async fn desktop_http_proxy(req: DesktopHttpProxyRequest) -> Result<DesktopHttpProxyResponse, String> {
    ensure_rustls_crypto_provider();
    let parsed = reqwest::Url::parse(&req.url).map_err(|e| format!("URL inválida: {}", e))?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err("Esquema HTTP no permitido".to_string());
    }
    let timeout = Duration::from_millis(req.timeout_ms.unwrap_or(8000).clamp(1000, 30000));
    let client = get_or_init_proxy_client()?;
    let method = req
        .method
        .as_deref()
        .unwrap_or("GET")
        .trim()
        .to_uppercase();
    let req_method = reqwest::Method::from_bytes(method.as_bytes())
        .map_err(|e| format!("Método HTTP inválido: {}", e))?;
    let mut builder = client.request(req_method, parsed).timeout(timeout);
    if let Some(hdrs) = req.headers {
        for (k, v) in hdrs {
            if !k.trim().is_empty() {
                builder = builder.header(k.trim(), v);
            }
        }
    }
    if let Some(b) = req.body {
        builder = builder.body(b);
    }
    let resp = builder
        .send()
        .await
        .map_err(|e| format!("Error de red: {}", e))?;
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Error leyendo respuesta HTTP: {}", e))?;
    Ok(DesktopHttpProxyResponse {
        status,
        body,
        content_type,
    })
}

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
async fn check_app_update(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let current = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|e| format!("Updater no inicializado: {}", e))?;
    match updater.check().await {
        Ok(Some(update)) => Ok(serde_json::json!({
            "available": true,
            "currentVersion": current,
            "latestVersion": update.version,
            "body": update.body,
            "date": update.date.map(|d| d.to_string()),
        })),
        Ok(None) => Ok(serde_json::json!({
            "available": false,
            "currentVersion": current,
            "latestVersion": current,
        })),
        Err(e) => Err(format!("No se pudo verificar actualización binaria: {}", e)),
    }
}

#[tauri::command]
async fn install_and_restart_update(
    app: tauri::AppHandle,
    shift_state: State<'_, OpenShiftState>,
) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|e| format!("Updater no inicializado: {}", e))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("Error consultando actualización: {}", e))?
        .ok_or_else(|| "No hay una actualización binaria disponible en GitHub Releases todavía.".to_string())?;

    let app_progress = app.clone();
    let app_finish = app.clone();
    let mut downloaded_acc: usize = 0;

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded_acc = downloaded_acc.saturating_add(chunk_length);
                let _ = app_progress.emit(
                    "eliana-update-progress",
                    serde_json::json!({
                        "downloaded": downloaded_acc,
                        "total": content_length,
                        "phase": "DOWNLOADING"
                    }),
                );
            },
            move || {
                let _ = app_finish.emit(
                    "eliana-update-progress",
                    serde_json::json!({
                        "downloaded": 100,
                        "total": 100,
                        "phase": "INSTALLING"
                    }),
                );
            },
        )
        .await
        .map_err(|e| format!("Error descargando o instalando actualización: {}", e))?;

    shift_state.0.store(false, Ordering::SeqCst);
    app.restart();
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LanPrintClassification {
    ticket_type: String,
    title: String,
    pdf_subdir: String,
    file_prefix: String,
    consecutivo: String,
}

fn normalize_ticket_text_ascii_upper(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => 'A',
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'E',
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'I',
            'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => 'O',
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'U',
            'ñ' | 'Ñ' => 'N',
            other => other.to_ascii_uppercase(),
        };
        out.push(mapped);
    }
    out
}

fn extract_lan_print_consecutivo(content: &str, consecutivo_opt: Option<&str>, fallback: &str) -> String {
    if let Some(raw) = consecutivo_opt {
        let clean = sanitize_fs_segment(raw.trim());
        if !clean.is_empty() && clean.to_uppercase() != "REMOTA-4G" && clean.to_uppercase() != "COMANDA" {
            return clean;
        }
    }
    let norm = normalize_ticket_text_ascii_upper(content);
    for line in norm.lines() {
        if let Some(idx) = line.find("MESA") {
            let tail: String = line[idx + 4..]
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if !tail.is_empty() {
                return format!("MESA-{}", tail);
            }
        }
    }
    fallback.to_string()
}

fn classify_lan_print_job(
    ticket_type_opt: Option<&str>,
    title_opt: Option<&str>,
    consecutivo_opt: Option<&str>,
    content: &str,
) -> LanPrintClassification {
    let type_up = normalize_ticket_text_ascii_upper(ticket_type_opt.unwrap_or("")).trim().to_string();
    let title_up = normalize_ticket_text_ascii_upper(title_opt.unwrap_or("")).trim().to_string();
    let header_lines: Vec<&str> = content
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .take(12)
        .collect();
    let header_up = normalize_ticket_text_ascii_upper(&header_lines.join("\n"));
    let full_up = normalize_ticket_text_ascii_upper(content);

    let has_precuenta_type =
        type_up == "PRECUENTA" || type_up == "PRE-CUENTA" || type_up == "PREFACTURA";
    let has_precuenta_title =
        title_up.contains("PRECUENTA") || title_up.contains("PRE-CUENTA") || title_up.contains("PREFACTURA");
    let has_comanda_header = header_up.contains("COMANDA");
    let has_precuenta_content = header_up.contains("PRECUENTA")
        || header_up.contains("PRE-CUENTA")
        || header_up.contains("PREFACTURA")
        || (full_up.contains("TOTAL A PAGAR") && !has_comanda_header)
        || (full_up.contains("PROPINA SUGERIDA") && !has_comanda_header);

    if has_precuenta_type || has_precuenta_title || (!has_comanda_header && has_precuenta_content) {
        return LanPrintClassification {
            ticket_type: "PRECUENTA".to_string(),
            title: "PRECUENTA".to_string(),
            pdf_subdir: resolve_printable_pdf_subdir("Precuentas"),
            file_prefix: "PRECUENTA_".to_string(),
            consecutivo: extract_lan_print_consecutivo(content, consecutivo_opt, "TICKET"),
        };
    }

    if type_up == "PRUEBA_TERMINAL"
        || header_up.contains("PRUEBA DE IMPRESION")
        || header_up.contains("PRUEBA DE CONEXION")
    {
        return LanPrintClassification {
            ticket_type: "PRUEBA_TERMINAL".to_string(),
            title: "PRUEBA DE CONEXION".to_string(),
            pdf_subdir: resolve_printable_pdf_subdir("Cierres_y_Tickets"),
            file_prefix: "PRUEBA_".to_string(),
            consecutivo: extract_lan_print_consecutivo(content, consecutivo_opt, "TEST"),
        };
    }

    LanPrintClassification {
        ticket_type: "COMANDA".to_string(),
        title: "COMANDA COCINA".to_string(),
        pdf_subdir: resolve_printable_pdf_subdir("Comandas"),
        file_prefix: "COMANDA_".to_string(),
        consecutivo: extract_lan_print_consecutivo(content, consecutivo_opt, "COMANDA"),
    }
}

fn resolve_lan_print_target_printer(
    ticket_type: &str,
    raw_printer: &str,
    default_printer_ip: &str,
    state_root: &serde_json::Value,
) -> String {
    let raw_trimmed = raw_printer.trim();
    let default_target = if !default_printer_ip.trim().is_empty() {
        default_printer_ip.trim().to_string()
    } else {
        "127.0.0.1:9100".to_string()
    };

    if ticket_type == "PRECUENTA" {
        let dispositivos = state_root
            .get("dispositivos")
            .and_then(|v| v.as_array());
        let is_kitchen_only = |addr: &str| -> bool {
            if addr.is_empty() {
                return false;
            }
            if let Some(list) = dispositivos {
                let matches: Vec<&serde_json::Value> = list
                    .iter()
                    .filter(|d| {
                        d.get("activo").and_then(|v| v.as_bool()).unwrap_or(true)
                            && d.get("direccion").and_then(|v| v.as_str()).map(|s| s.trim()) == Some(addr)
                    })
                    .collect();
                if !matches.is_empty()
                    && matches.iter().all(|d| {
                        d.get("rol_uso").and_then(|v| v.as_str()).unwrap_or("") == "COMANDAS_COCINA"
                    })
                {
                    return true;
                }
            }
            false
        };

        if raw_trimmed.is_empty() || raw_trimmed == "127.0.0.1:9100" || is_kitchen_only(raw_trimmed) {
            if let Some(list) = dispositivos {
                // Priorizar impresora de recibos de Caja Principal
                if let Some(principal_rec_id) = state_root
                    .get("cajasCatalogo")
                    .and_then(|v| v.as_array())
                    .and_then(|cajas| {
                        cajas.iter().find(|c| {
                            c.get("es_principal").and_then(|v| v.as_bool()).unwrap_or(false)
                        })
                    })
                    .and_then(|c| c.get("impresora_recibos_id"))
                    .and_then(|v| v.as_str())
                {
                    if let Some(disp) = list.iter().find(|d| {
                        d.get("id").and_then(|v| v.as_str()) == Some(principal_rec_id)
                            && d.get("activo").and_then(|v| v.as_bool()).unwrap_or(true)
                            && d.get("rol_uso").and_then(|v| v.as_str()).unwrap_or("") != "COMANDAS_COCINA"
                    }) {
                        if let Some(dir) = disp.get("direccion").and_then(|v| v.as_str()) {
                            let d_trim = dir.trim();
                            if !d_trim.is_empty() {
                                return d_trim.to_string();
                            }
                        }
                    }
                }
                // Fallback a cualquier impresora activa RECIBOS_CAJA o AMBOS
                if let Some(disp) = list.iter().find(|d| {
                    let activo = d.get("activo").and_then(|v| v.as_bool()).unwrap_or(true);
                    let rol = d.get("rol_uso").and_then(|v| v.as_str()).unwrap_or("");
                    activo && (rol == "RECIBOS_CAJA" || rol == "AMBOS")
                }) {
                    if let Some(dir) = disp.get("direccion").and_then(|v| v.as_str()) {
                        let d_trim = dir.trim();
                        if !d_trim.is_empty() {
                            return d_trim.to_string();
                        }
                    }
                }
            }
            return default_target;
        }
    }

    if raw_trimmed.is_empty() || raw_trimmed == "127.0.0.1:9100" {
        default_target
    } else {
        raw_trimmed.to_string()
    }
}

fn resolve_printable_pdf_subdir(categoria_carpeta: &str) -> String {
    let cat_clean = sanitize_fs_segment(categoria_carpeta);
    if cat_clean.is_empty() {
        "Cierres_y_Tickets".to_string()
    } else {
        cat_clean
    }
}

#[tauri::command]
fn save_printable_pdf(
    app: tauri::AppHandle,
    fecha_carpeta: String,
    categoria_carpeta: String,
    nombre_archivo: String,
    pdf_bytes: Vec<u8>,
    custom_base_dir: Option<String>,
) -> Result<String, String> {
    let custom_clean = custom_base_dir.unwrap_or_default().trim().to_string();
    let root_dir = if !custom_clean.is_empty() {
        PathBuf::from(custom_clean)
    } else {
        let base_dir = app
            .path()
            .desktop_dir()
            .or_else(|_| app.path().document_dir())
            .map_err(|e| format!("No se pudo localizar el Escritorio: {}", e))?;
        base_dir.join("Impresiones_POS")
    };

    let fecha_clean = sanitize_fs_segment(&fecha_carpeta);
    let cat_clean = resolve_printable_pdf_subdir(&categoria_carpeta);
    let file_clean = sanitize_fs_segment(&nombre_archivo);
    let final_name = if file_clean.to_lowercase().ends_with(".pdf") {
        file_clean
    } else {
        format!("{}.pdf", file_clean)
    };

    let target_dir = root_dir
        .join(if fecha_clean.is_empty() { "Sin_Fecha" } else { &fecha_clean })
        .join(&cat_clean);

    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("No se pudo crear carpeta {:?}: {}", target_dir, e))?;

    let full_path = target_dir.join(final_name);
    fs::write(&full_path, &pdf_bytes)
        .map_err(|e| format!("Error guardando PDF {:?}: {}", full_path, e))?;

    Ok(full_path.to_string_lossy().to_string())
}

fn send_raw_bytes_windows_printer(printer_name: &str, bytes: &[u8]) -> Result<String, String> {
    winspool_native::send_raw_to_windows_spooler(printer_name, bytes)
}

#[tauri::command]
fn scan_lan_printers() -> Vec<String> {
    let local = get_local_ip();
    let parts: Vec<&str> = local.split('.').collect();
    if parts.len() != 4 {
        return Vec::new();
    }
    let prefix = format!("{}.{}.{}", parts[0], parts[1], parts[2]);
    let found = Arc::new(Mutex::new(Vec::<String>::new()));
    let mut handles = Vec::new();

    for batch_start in (1..=254u16).step_by(32) {
        let batch_end = (batch_start + 31).min(254);
        let pfx = prefix.clone();
        let found_ref = found.clone();
        handles.push(thread::spawn(move || {
            for host in batch_start..=batch_end {
                let addr_str = format!("{}.{}:9100", pfx, host);
                if let Ok(parsed) = addr_str.parse() {
                    if TcpStream::connect_timeout(&parsed, Duration::from_millis(240)).is_ok() {
                        if let Ok(mut list) = found_ref.lock() {
                            list.push(addr_str);
                        }
                    }
                }
            }
        }));
    }
    for h in handles {
        let _ = h.join();
    }
    let mut result = found.lock().map(|g| g.clone()).unwrap_or_default();
    result.sort();
    result
}

#[tauri::command]
fn list_windows_printers() -> Vec<String> {
    winspool_native::list_windows_printers_detailed_native()
        .into_iter()
        .map(|p| p.name)
        .collect()
}

#[tauri::command]
fn list_windows_printers_detailed() -> Vec<winspool_native::WindowsPrinterDetail> {
    winspool_native::list_windows_printers_detailed_native()
}

#[tauri::command]
fn test_printer_connection(printer_ip: String) -> Result<String, String> {
    match winspool_native::classify_printer_target(&printer_ip) {
        winspool_native::PrinterTargetKind::WindowsSpooler(queue_hint) => {
            let detailed = winspool_native::list_windows_printers_detailed_native();
            if queue_hint.is_empty() || queue_hint.eq_ignore_ascii_case("default") {
                if let Some(first) = detailed.first() {
                    return Ok(format!(
                        "Cola Windows '{}' lista en puerto {}",
                        first.name, first.port_name
                    ));
                }
                return Err("No se encontraron impresoras físicas instaladas en Windows.".into());
            }
            if let Some(found) = detailed.iter().find(|p| {
                p.name.eq_ignore_ascii_case(&queue_hint)
                    || p.port_name.eq_ignore_ascii_case(&queue_hint)
            }) {
                return Ok(format!(
                    "Impresora '{}' lista en Windows (puerto {})",
                    found.name, found.port_name
                ));
            }
            Err(format!(
                "No se encontró la impresora '{}' en el Spooler de Windows.",
                queue_hint
            ))
        }
        winspool_native::PrinterTargetKind::TcpRaw(addr) => {
            let parsed = addr
                .parse()
                .map_err(|e| format!("Dirección inválida ({}): {}", addr, e))?;
            TcpStream::connect_timeout(&parsed, Duration::from_secs(2))
                .map_err(|e| format!("Sin respuesta de impresora {}: {}", addr, e))?;
            Ok(format!("Conexión TCP exitosa con {}", addr))
        }
    }
}

#[tauri::command]
fn get_desktop_diagnostics(state: State<'_, LanHealthState>) -> serde_json::Value {
    let local_ip = get_local_ip();
    let health = state.health.lock().map(|h| h.clone()).unwrap_or_default();
    let (pending_ops, state_bytes) = state.store.stats();
    let serial_ports: Vec<String> = serialport::available_ports()
        .map(|ports| ports.into_iter().map(|p| p.port_name).collect())
        .unwrap_or_default();
    let windows_printers = winspool_native::list_windows_printers_detailed_native();

    serde_json::json!({
        "localIp": local_ip,
        "lanServerRunning": health.running,
        "lanPort": health.port,
        "lanBindError": health.bind_error,
        "lanStorePath": health.store_path,
        "pendingOpsCount": pending_ops,
        "stateFileBytes": state_bytes,
        "serialPorts": serial_ports,
        "windowsPrinters": windows_printers,
    })
}

#[tauri::command]
fn print_escpos_ticket(printer_ip: String, content: String) -> Result<String, String> {
    // ESC @ (init) + ESC t 2 (PC850 Multilingual) + texto CP850 + GS V B 0 (corte)
    let mut payload: Vec<u8> = vec![0x1B, 0x40, 0x1B, 0x74, 0x02];
    payload.extend_from_slice(&encode_cp850(&content));
    payload.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]);

    match winspool_native::classify_printer_target(&printer_ip) {
        winspool_native::PrinterTargetKind::WindowsSpooler(queue_name) => {
            let used = send_raw_bytes_windows_printer(&queue_name, &payload)?;
            Ok(format!("Impreso correctamente en '{}'", used))
        }
        winspool_native::PrinterTargetKind::TcpRaw(addr) => {
            let mut stream = TcpStream::connect_timeout(
                &addr.parse().map_err(|e| format!("Dirección inválida: {}", e))?,
                Duration::from_secs(3),
            )
            .map_err(|e| format!("No se pudo conectar con impresora {}: {}", addr, e))?;

            stream
                .write_all(&payload)
                .map_err(|e| format!("Error enviando tirilla: {}", e))?;

            Ok(format!("Impreso correctamente en {}", addr))
        }
    }
}

#[tauri::command]
fn open_cash_drawer(printer_ip: String, model: Option<String>) -> Result<String, String> {
    let pulse = winspool_native::build_drawer_pulse_bytes(model.as_deref());

    match winspool_native::classify_printer_target(&printer_ip) {
        winspool_native::PrinterTargetKind::WindowsSpooler(queue_name) => {
            let used = send_raw_bytes_windows_printer(&queue_name, &pulse)?;
            Ok(format!("Cajón abierto vía '{}'", used))
        }
        winspool_native::PrinterTargetKind::TcpRaw(addr) => {
            let mut stream = TcpStream::connect_timeout(
                &addr.parse().map_err(|e| format!("Dirección inválida: {}", e))?,
                Duration::from_secs(2),
            )
            .map_err(|e| format!("No se pudo conectar con impresora {}: {}", addr, e))?;

            stream
                .write_all(&pulse)
                .map_err(|e| format!("Error abriendo cajón: {}", e))?;

            Ok("Cajón abierto".into())
        }
    }
}

#[tauri::command]
fn read_scale_weight(port_name: String, model: Option<String>) -> Result<f64, String> {
    let model_str = model.unwrap_or_else(|| "GENERICA".into());
    let mut port = serialport::new(&port_name, 9600)
        .timeout(Duration::from_millis(450))
        .open()
        .map_err(|e| format!("No se pudo abrir puerto {}: {}", port_name, e))?;

    // Solicitud universal de trama serial
    match model_str.as_str() {
        "TORREY_MFQ" | "RHINO_BAR" | "KRETZ" | "SERIAL_TIPO_A" | "SERIAL_TIPO_B" | "SERIAL_TIPO_D" => {
            let _ = port.write_all(b"P");
        }
        "CAS_PDII" | "SERIAL_TIPO_C" => {
            let _ = port.write_all(&[0x05]);
        }
        _ => {}
    }

    let mut buf: [u8; 64] = [0; 64];
    let n = port
        .read(&mut buf)
        .map_err(|e| format!("Error leyendo gramera: {}", e))?;

    let text = String::from_utf8_lossy(&buf[..n]);
    let filtered: String = text
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.')
        .collect();

    filtered
        .parse::<f64>()
        .map_err(|_| format!("Lectura no numérica desde gramera ({}): {}", model_str, text))
}

fn sanitize_outbound_desktop_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let mut parsed: tauri::Url = trimmed
        .parse()
        .map_err(|e| format!("URL inválida ({}): {}", trimmed, e))?;
    if matches!(parsed.host_str(), Some("0.0.0.0") | Some("::") | Some("[::]")) {
        parsed
            .set_host(Some("localhost"))
            .map_err(|e| format!("No se pudo normalizar host ({}): {}", trimmed, e))?;
    }
    Ok(parsed.to_string())
}

#[tauri::command]
async fn open_suite_module_window(
    app: tauri::AppHandle,
    module_key: String,
    title: String,
    url: String,
) -> Result<(), String> {
    let safe_url_str = sanitize_outbound_desktop_url(&url)?;
    let parsed_url: tauri::Url = safe_url_str
        .parse()
        .map_err(|e| format!("URL inválida ({}): {}", safe_url_str, e))?;
    let clean_key: String = module_key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let label = format!("suite_{}", clean_key);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.navigate(parsed_url);
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let win = tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::External(parsed_url))
        .title(format!("ELIANA — {}", title))
        .inner_size(1280.0, 820.0)
        .center()
        .resizable(true)
        .decorations(true)
        .visible(true)
        .build()
        .map_err(|e| format!("No se pudo abrir ventana del módulo: {}", e))?;

    let _ = win.maximize();
    let _ = win.set_focus();

    Ok(())
}

#[tauri::command]
fn set_webview_zoom(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    let clamped = scale.clamp(0.70, 1.40);
    window
        .set_zoom(clamped)
        .map_err(|e| format!("No se pudo ajustar zoom de ventana: {}", e))
}

#[tauri::command]
fn set_window_fullscreen(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), String> {
    window
        .set_fullscreen(fullscreen)
        .map_err(|e| format!("No se pudo ajustar pantalla completa: {}", e))
}

#[tauri::command]
fn toggle_window_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    let next = !window.is_fullscreen().unwrap_or(false);
    window
        .set_fullscreen(next)
        .map_err(|e| format!("No se pudo cambiar pantalla completa: {}", e))?;
    Ok(next)
}

#[tauri::command]
fn authorize_lan_firewall_port() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps_cmd = "Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall delete rule name=\"ELIANA POS LAN 4545\"'; Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=\"ELIANA POS LAN 4545\" dir=in action=allow protocol=TCP localport=4545 profile=any'";
        let status = Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("No se pudo lanzar elevación de Firewall: {}", e))?;
        if status.success() {
            return Ok("Regla de Firewall ELIANA POS LAN 4545 autorizada.".to_string());
        }
        return Err("El usuario canceló la autorización o falló netsh.".to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok("Solo aplica en Windows.".to_string())
    }
}

#[tauri::command]
fn get_local_db_status(state: State<'_, LanHealthState>) -> Result<local_db::LocalDbStatus, String> {
    match state.store.local_db {
        Some(ref db) => Ok(db.get_status()),
        None => Err("Base de datos local SQLite no inicializada.".to_string()),
    }
}

#[tauri::command]
fn export_local_backup_now(
    app: tauri::AppHandle,
    state: State<'_, LanHealthState>,
) -> Result<local_db::BackupExportResult, String> {
    let db = state
        .store
        .local_db
        .as_ref()
        .ok_or_else(|| "Base de datos local SQLite no inicializada.".to_string())?;
    let docs_dir = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("No se pudo resolver carpeta Documentos: {}", e))?;
    let backup_dir = docs_dir.join("ELIANA_Datos_Locales").join("Respaldos");
    db.export_backup_now(&backup_dir)
}

#[tauri::command]
fn open_external_browser(url: String) -> Result<(), String> {
    let safe_url = sanitize_outbound_desktop_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", safe_url.as_str()])
            .spawn()
            .map_err(|e| format!("No se pudo abrir el navegador: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = safe_url;
    }
    Ok(())
}

fn main() {
    ensure_rustls_crypto_provider();
    install_crash_panic_hook();

    let shift_flag = Arc::new(AtomicBool::new(false));
    let shift_flag_for_event = shift_flag.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OpenShiftState(shift_flag))
        .manage(costeo_voice_hotkey::CosteoHotkeyState::default())
        .on_window_event(move |window, event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == "main" && shift_flag_for_event.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.emit("eliana-close-requested", ());
                    }
                }
                WindowEvent::Destroyed => {
                    if window.label() == costeo_voice_hotkey::COSTEO_WINDOW_LABEL {
                        costeo_voice_hotkey::cleanup_on_window_destroyed(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let file_path = data_dir.join("eliana_pos_lan_state.json");
            let db_path = data_dir.join("eliana_pos_local.db");
            let local_db = local_db::LocalPosDb::open(db_path).ok();
            let store = LanStore::new(file_path.clone(), local_db);
            let health = Arc::new(Mutex::new(LanServerHealth {
                running: false,
                port: 4545,
                bind_error: None,
                store_path: file_path.to_string_lossy().to_string(),
            }));
            let config_path = data_dir.join("lan_node_config.json");
            let initial_cfg = load_lan_node_config_from_path(&config_path);
            let node_config = Arc::new(Mutex::new(initial_cfg));
            app.manage(LanHealthState {
                health: health.clone(),
                store: store.clone(),
                node_config: node_config.clone(),
                config_path,
            });
            start_lan_server(store, health, node_config, app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_local_ip,
            configure_lan_node,
            print_escpos_ticket,
            open_cash_drawer,
            read_scale_weight,
            set_open_shift_state,
            allow_close_app,
            save_terminal_binding_disk,
            load_terminal_binding_disk,
            clear_terminal_binding_disk,
            minimize_app,
            save_printable_pdf,
            get_default_printables_dir,
            open_local_folder,
            open_suite_module_window,
            open_external_browser,
            get_app_version,
            desktop_http_proxy,
            check_app_update,
            install_and_restart_update,
            scan_lan_printers,
            list_windows_printers,
            list_windows_printers_detailed,
            test_printer_connection,
            get_desktop_diagnostics,
            set_webview_zoom,
            set_window_fullscreen,
            toggle_window_fullscreen,
            authorize_lan_firewall_port,
            get_local_db_status,
            export_local_backup_now,
            costeo_voice_hotkey::configure_costeo_voice_shortcut,
            costeo_voice_hotkey::get_costeo_voice_shortcut_state
        ])
        .run(tauri::generate_context!())
        .expect("Error iniciando ELIANA POS");
}

fn sort_pending_ops_by_seq_and_queued_at(arr: &mut [serde_json::Value]) {
    arr.sort_by(|a, b| {
        let seq_a = a
            .get("seq")
            .and_then(|v| v.as_i64().or_else(|| v.as_u64().map(|u| u as i64)));
        let seq_b = b
            .get("seq")
            .and_then(|v| v.as_i64().or_else(|| v.as_u64().map(|u| u as i64)));
        match (seq_a, seq_b) {
            (Some(sa), Some(sb)) if sa != sb => sa.cmp(&sb),
            _ => {
                let qa = a
                    .get("queuedAt")
                    .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok())))
                    .unwrap_or(0);
                let qb = b
                    .get("queuedAt")
                    .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok())))
                    .unwrap_or(0);
                qa.cmp(&qb)
            }
        }
    });
}

fn sha256_hex(input: &str) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let bytes = input.as_bytes();
    let bit_len = (bytes.len() as u64) * 8;
    let mut padded = bytes.to_vec();
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut a = h[0];
        let mut b = h[1];
        let mut c = h[2];
        let mut d = h[3];
        let mut e = h[4];
        let mut f = h[5];
        let mut g = h[6];
        let mut hh = h[7];

        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{:08x}", word);
    }
    out
}

fn verify_admin_against_operarios(
    operarios: &[serde_json::Value],
    credential: &str,
    username_opt: Option<&str>,
) -> (&'static str, serde_json::Value) {
    if operarios.is_empty() {
        return (
            "503 Service Unavailable",
            serde_json::json!({ "ok": false, "code": "NO_CONNECTION" }),
        );
    }
    let clean_cred = credential.trim();
    if clean_cred.is_empty() {
        return (
            "401 Unauthorized",
            serde_json::json!({ "ok": false, "code": "INVALID_CREDENTIALS" }),
        );
    }
    let mut matched_non_admin = false;
    for op in operarios {
        let id = op.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() {
            continue;
        }
        let op_user = op
            .get("username")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_lowercase();
        if let Some(target_user) = username_opt {
            if op_user != target_user {
                continue;
            }
        }
        let pin_hash = op.get("pin_hash").and_then(|v| v.as_str()).unwrap_or("");
        let pass_hash = op.get("pass_hash").and_then(|v| v.as_str()).unwrap_or("");
        let expected_pin = sha256_hex(&format!("pospin:{}:{}", id, clean_cred));
        let expected_pass = sha256_hex(&format!("pospass:{}:{}", id, clean_cred));
        let matches = (!pin_hash.is_empty() && pin_hash.eq_ignore_ascii_case(&expected_pin))
            || (!pass_hash.is_empty() && pass_hash.eq_ignore_ascii_case(&expected_pass));
        if !matches {
            continue;
        }
        let is_admin_flag = op
            .get("is_admin_authorizer")
            .and_then(|v| v.as_bool())
            .unwrap_or_else(|| {
                let role = op
                    .get("rol_sistema")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase();
                let acceso_total = op
                    .get("acceso_admin_total")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let is_super = matches!(op_user.as_str(), "admin" | "eliana" | "arturo" | "jackeline");
                role == "ADMIN" || role == "GESTOR" || acceso_total || is_super
            });
        if is_admin_flag {
            let authorizer_name = op
                .get("nombre_cajero")
                .or_else(|| op.get("username"))
                .and_then(|v| v.as_str())
                .unwrap_or("Administrador")
                .trim();
            return (
                "200 OK",
                serde_json::json!({
                    "ok": true,
                    "code": "OK",
                    "authorizerName": authorizer_name
                }),
            );
        }
        matched_non_admin = true;
    }
    if matched_non_admin {
        (
            "403 Forbidden",
            serde_json::json!({ "ok": false, "code": "INSUFFICIENT_PERMISSIONS" }),
        )
    } else {
        (
            "401 Unauthorized",
            serde_json::json!({ "ok": false, "code": "INVALID_CREDENTIALS" }),
        )
    }
}

fn verify_waiter_pin_against_operarios(
    operarios: &[serde_json::Value],
    pin: &str,
) -> (&'static str, serde_json::Value) {
    let clean_pin = pin.trim();
    if clean_pin.len() != 4 || !clean_pin.bytes().all(|b| b.is_ascii_digit()) {
        return (
            "401 Unauthorized",
            serde_json::json!({
                "ok": false,
                "code": "INVALID_PIN",
                "error": "El PIN debe ser de exactamente 4 dígitos numéricos."
            }),
        );
    }
    if operarios.is_empty() {
        return (
            "503 Service Unavailable",
            serde_json::json!({
                "ok": false,
                "code": "EMPTY_DIRECTORY",
                "error": "No hay usuarios cargados en el nodo LAN."
            }),
        );
    }

    let mut eligible_matches: Vec<serde_json::Value> = Vec::new();
    let mut matched_no_perm = false;

    for op in operarios {
        if op.get("activo").and_then(|v| v.as_bool()) == Some(false) {
            continue;
        }
        let id = op.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if id.is_empty() {
            continue;
        }
        let pin_hash = op.get("pin_hash").and_then(|v| v.as_str()).unwrap_or("").trim();
        if pin_hash.is_empty() {
            continue;
        }
        let expected_pin = sha256_hex(&format!("pospin:{}:{}", id, clean_pin));
        if !pin_hash.eq_ignore_ascii_case(&expected_pin) {
            continue;
        }

        let acceso_comandas = op
            .get("acceso_comandas")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let acceso_admin_total = op
            .get("acceso_admin_total")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let es_domiciliario = op
            .get("es_domiciliario")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if (acceso_comandas || acceso_admin_total) && !es_domiciliario {
            let mut sanitized = op.clone();
            if let Some(obj) = sanitized.as_object_mut() {
                obj.remove("pos_pin");
                obj.remove("password_pin");
                obj.remove("password_sistema");
                obj.remove("pass_hash");
            }
            eligible_matches.push(sanitized);
        } else {
            matched_no_perm = true;
        }
    }

    if eligible_matches.len() == 1 {
        let waiter = eligible_matches.into_iter().next().unwrap();
        (
            "200 OK",
            serde_json::json!({
                "ok": true,
                "waiter": waiter
            }),
        )
    } else if eligible_matches.len() > 1 {
        (
            "409 Conflict",
            serde_json::json!({
                "ok": false,
                "code": "AMBIGUOUS_PIN",
                "error": "PIN duplicado entre varios usuarios. Pide al Administrador asignar un PIN único en Administración POS."
            }),
        )
    } else if matched_no_perm {
        (
            "403 Forbidden",
            serde_json::json!({
                "ok": false,
                "code": "INSUFFICIENT_PERMISSIONS",
                "error": "Este usuario no tiene permiso para ingresar en comanderas."
            }),
        )
    } else {
        (
            "401 Unauthorized",
            serde_json::json!({
                "ok": false,
                "code": "INVALID_PIN",
                "error": "PIN incorrecto. Verifica e intenta de nuevo."
            }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encode_cp850_spanish_chars() {
        let encoded = encode_cp850("ñÑáéíóú¿");
        assert_eq!(encoded, vec![0xA4, 0xA5, 0xA0, 0x82, 0xA1, 0xA2, 0xA3, 0xA8]);
    }

    #[test]
    fn test_classify_lan_print_precuenta_routes_to_precuentas_folder() {
        let cls = classify_lan_print_job(
            Some("PRECUENTA"),
            Some("PRECUENTA"),
            Some("MESA-4"),
            "CHOCLOS Y ASADOS LA FINCA\nMESA 4\nTOTAL A PAGAR: $45.000",
        );
        assert_eq!(cls.ticket_type, "PRECUENTA");
        assert_eq!(cls.title, "PRECUENTA");
        assert_eq!(cls.pdf_subdir, "Precuentas");
        assert_eq!(cls.file_prefix, "PRECUENTA_");
        assert_eq!(cls.consecutivo, "MESA-4");
        assert_ne!(cls.pdf_subdir, "Comandas");
        assert!(!cls.title.contains("COMANDA"));

        // Incluso sin ticket_type (cliente legacy), el encabezado detecta PRECUENTA
        let cls_legacy = classify_lan_print_job(
            None,
            None,
            None,
            "PRECUENTA\nMesa: 7\nPROPINA SUGERIDA: $4.500\nTOTAL A PAGAR: $49.500",
        );
        assert_eq!(cls_legacy.ticket_type, "PRECUENTA");
        assert_eq!(cls_legacy.pdf_subdir, "Precuentas");
        assert_eq!(cls_legacy.file_prefix, "PRECUENTA_");
        assert_eq!(cls_legacy.consecutivo, "MESA-7");

        // Una comanda real sigue enrutándose a Comandas
        let cls_cmd = classify_lan_print_job(
            Some("COMANDA"),
            None,
            None,
            "COMANDA COCINA\nMESA 2\n1x CHOCLO CON QUESO",
        );
        assert_eq!(cls_cmd.ticket_type, "COMANDA");
        assert_eq!(cls_cmd.pdf_subdir, "Comandas");
        assert_eq!(cls_cmd.file_prefix, "COMANDA_");
    }

    #[test]
    fn test_resolve_lan_print_target_printer_avoids_kitchen_for_precuenta() {
        let state = serde_json::json!({
            "cajasCatalogo": [
                {
                    "id": "caja-1",
                    "es_principal": true,
                    "impresora_recibos_id": "imp-caja",
                    "impresora_comandas_id": "imp-cocina"
                }
            ],
            "dispositivos": [
                {
                    "id": "imp-caja",
                    "activo": true,
                    "rol_uso": "RECIBOS_CAJA",
                    "direccion": "192.168.1.50:9100"
                },
                {
                    "id": "imp-cocina",
                    "activo": true,
                    "rol_uso": "COMANDAS_COCINA",
                    "direccion": "192.168.1.60:9100"
                }
            ]
        });

        let resolved_empty =
            resolve_lan_print_target_printer("PRECUENTA", "", "192.168.1.50:9100", &state);
        assert_eq!(resolved_empty, "192.168.1.50:9100");

        let resolved_kitchen = resolve_lan_print_target_printer(
            "PRECUENTA",
            "192.168.1.60:9100",
            "192.168.1.50:9100",
            &state,
        );
        assert_eq!(resolved_kitchen, "192.168.1.50:9100");
        assert_ne!(resolved_kitchen, "192.168.1.60:9100");
    }

    #[test]
    fn test_lan_store_atomic_write_and_append() {
        let tmp_file = std::env::temp_dir().join(format!(
            "eliana_pos_test_{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&tmp_file);
        let store = LanStore::new(tmp_file.clone(), None);
        store.write_state(r#"{"mesas":[{"numero":2,"estado":"LIBRE"},{"numero":3,"estado":"LIBRE"}],"ordenes":[],"pendingOps":[]}"#);
        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "mesa_numero": 2,
            "items": [
                {
                    "producto_id": "p-1",
                    "nombre_producto": "Punta de Anca",
                    "cantidad": 2,
                    "precio_unitario": 45000
                }
            ],
            "idempotency_key": "k-1"
        }));
        assert_eq!(r1.get("success").and_then(|v| v.as_bool()), Some(true));
        let ord_id = r1["orden"]["id"].as_str().unwrap().to_string();
        assert_eq!(r1["orden"]["items"][0]["nombre_producto"].as_str(), Some("Punta de Anca"));
        assert_eq!(r1["orden"]["gran_total"].as_f64(), Some(90000.0));

        let state_mid: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(state_mid["mesas"][0]["estado"].as_str(), Some("OCUPADA"));

        let op_id = r1["op_id"].as_str().unwrap().to_string();
        store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": ord_id,
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 90000
        }));
        let state_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(state_after["mesas"][0]["estado"].as_str(), Some("LIBRE"));
        assert_eq!(state_after["ordenes"][0]["estado"].as_str(), Some("FACTURADA"));

        let remaining = store.ack_pending_ops(&[op_id]);
        assert_eq!(remaining, 1);
        let _ = fs::remove_file(&tmp_file);
    }

    #[test]
    fn test_wp_sync_01_seq_persisted_and_sqlite_reconciled() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "eliana_wp_sync_01_test_{}_{}",
            std::process::id(),
            now_millis()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).expect("crear tmp dir");
        let tmp_json = tmp_dir.join("lan_state.json");
        let db = local_db::LocalPosDb::open(tmp_dir.join("pos_local.db")).expect("abrir sqlite test");
        let store = LanStore::new(tmp_json.clone(), Some(db));

        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "mesa_numero": 1,
            "items": [{ "producto_id": "p-1", "nombre_producto": "Sopa", "cantidad": 1, "precio_unitario": 10000 }]
        }));
        assert_eq!(r1.get("success").and_then(|v| v.as_bool()), Some(true));
        let op_id = r1["op_id"].as_str().expect("op_id").to_string();

        let pending_raw: serde_json::Value = serde_json::from_str(&store.read_pending_ops()).unwrap();
        let pending_arr = pending_raw["pendingOps"].as_array().expect("pendingOps array");
        assert_eq!(pending_arr.len(), 1);
        assert_eq!(pending_arr[0]["op_id"].as_str(), Some(op_id.as_str()));
        assert!(pending_arr[0]["seq"].as_u64().is_some(), "debe persistir seq numérico en pendingOps");

        // Simular fila PENDING huérfana en SQLite ausente en root["pendingOps"]
        if let Some(ref db_ref) = store.local_db {
            let orphan_payload = serde_json::json!({
                "op_id": "off-op-999999-77",
                "action": "MOVIMIENTO_EFECTIVO_CAJA",
                "tipo": "SALIDA",
                "valor": 5000
            });
            db_ref.enqueue_outbox(
                "off-op-999999-77",
                "idemp-orphan-77",
                "MOVIMIENTO_EFECTIVO_CAJA",
                &orphan_payload.to_string(),
            );
        }

        let reconciled_raw: serde_json::Value =
            serde_json::from_str(&store.read_pending_ops()).unwrap();
        let reconciled_arr = reconciled_raw["pendingOps"].as_array().expect("reconciled array");
        let orphan_found = reconciled_arr
            .iter()
            .find(|o| o.get("op_id").and_then(|v| v.as_str()) == Some("off-op-999999-77"));
        assert!(orphan_found.is_some(), "debe reconciliar fila PENDING huérfana desde SQLite");
        assert!(
            orphan_found.unwrap().get("seq").and_then(|v| v.as_i64()).is_some(),
            "debe inyectar seq al reconciliar desde SQLite"
        );

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_allowed_lan_origin_capacitor_apk() {
        assert!(is_allowed_lan_origin("http://localhost"));
        assert!(is_allowed_lan_origin("https://localhost"));
        assert!(is_allowed_lan_origin("capacitor://localhost"));
        assert!(is_allowed_lan_origin("http://192.168.80.18:4545"));
        assert!(!is_allowed_lan_origin("https://evil-domain.com"));
    }

    #[test]
    fn test_lan_node_config_persist_and_cold_reload() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "eliana_lan_cfg_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        let cfg_path = tmp_dir.join("lan_node_config.json");

        // Archivo inexistente -> default limpio sin panic
        let fallback = load_lan_node_config_from_path(&cfg_path);
        assert_eq!(fallback.rol_terminal, "PRINCIPAL");
        assert_eq!(fallback.caja_nombre, "Caja 1");

        // Guardar atómicamente y recargar en frío
        let saved = LanNodeConfig {
            rol_terminal: "PRINCIPAL".to_string(),
            caja_nombre: "CAJA PRINCPIAL PRUEBAS".to_string(),
            lan_shared_key: "key-123".to_string(),
            default_printer_ip: "win:POS-80".to_string(),
            establishment_node_id: "node-abc".to_string(),
            ..LanNodeConfig::default()
        };
        save_lan_node_config_to_path(&cfg_path, &saved).expect("debe persistir lan_node_config.json");
        assert!(!tmp_dir.join("lan_node_config.json.tmp").exists());

        let reloaded = load_lan_node_config_from_path(&cfg_path);
        assert_eq!(reloaded.rol_terminal, "PRINCIPAL");
        assert_eq!(reloaded.caja_nombre, "CAJA PRINCPIAL PRUEBAS");
        assert!(reloaded.rol_terminal.eq_ignore_ascii_case("PRINCIPAL"));
        assert_eq!(reloaded.default_printer_ip, "win:POS-80");

        // JSON corrupto -> default limpio sin panic
        fs::write(&cfg_path, b"{not valid json").expect("escribir corrupto");
        let after_corrupt = load_lan_node_config_from_path(&cfg_path);
        assert_eq!(after_corrupt.rol_terminal, "PRINCIPAL");
        assert_eq!(after_corrupt.caja_nombre, "Caja 1");

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_read_state_resolves_by_caja_id_and_case_insensitive_name() {
        let tmp_file = std::env::temp_dir().join(format!(
            "eliana_pos_caja_id_resolve_test_{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&tmp_file);
        let store = LanStore::new(tmp_file.clone(), None);
        store.write_state(r#"{
            "sesionesPorCaja": {
                "CAJA PRINCPIAL PRUEBAS": {
                    "id": "ses-1",
                    "caja_id": "caja-uuid-99",
                    "caja_nombre": "CAJA PRINCPIAL PRUEBAS",
                    "estado": "ABIERTA"
                }
            },
            "salidasPorCaja": {
                "CAJA PRINCPIAL PRUEBAS": 45000
            },
            "jornadaCerradaPorCaja": {
                "CAJA PRINCPIAL PRUEBAS": true
            }
        }"#);

        // Resolución por caja_id incluso si el nombre consultado difiere ("CAJA PRINCIPAL")
        let by_id_raw = store.read_state_for_caja_id_opts_since(
            Some("CAJA PRINCIPAL"),
            Some("caja-uuid-99"),
            false,
            None,
        );
        let by_id: serde_json::Value = serde_json::from_str(&by_id_raw).unwrap();
        assert_eq!(by_id["sesionActiva"]["id"].as_str(), Some("ses-1"));
        assert_eq!(by_id["salidasDiaCaja"].as_f64(), Some(45000.0));
        assert_eq!(by_id["jornadaCerradaTotal"].as_bool(), Some(true));

        // Fallback case-insensitive por caja_nombre
        let by_name_raw = store.read_state_for_caja_id_opts_since(
            Some("caja princpial pruebas"),
            None,
            false,
            None,
        );
        let by_name: serde_json::Value = serde_json::from_str(&by_name_raw).unwrap();
        assert_eq!(by_name["sesionActiva"]["id"].as_str(), Some("ses-1"));
        assert_eq!(by_name["salidasDiaCaja"].as_f64(), Some(45000.0));
        assert_eq!(by_name["jornadaCerradaTotal"].as_bool(), Some(true));

        let _ = fs::remove_file(&tmp_file);
    }

    #[test]
    fn test_write_state_preserves_catalogs_and_applies_overlay_without_freezing() {
        let tmp_file = std::env::temp_dir().join(format!(
            "eliana_pos_overlay_test_{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&tmp_file);
        let store = LanStore::new(tmp_file.clone(), None);
        store.write_state(r#"{
            "mesas":[{"numero":1,"estado":"LIBRE"},{"numero":8,"estado":"OCUPADA","orden_activa_id":"ord-8"}],
            "ordenes":[{"id":"ord-8","estado":"ABIERTA","mesa_numero":8,"items":[]}],
            "productos":[{"id":"p-1","nombre":"Churrasco"}],
            "operarios":[{"id":"u-1","nombre_cajero":"MARIA"}],
            "cajasCatalogo":[{"id":"c-1","nombre":"COMANDERO CELULAR 1","tipo_terminal":"COMANDERO_SALON","password_hash":"abc","device_id":null}],
            "pendingOps":[]
        }"#);

        // El celular abre Mesa 1 offline en pendingOps
        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "mesa_numero": 1,
            "items": []
        }));
        assert_eq!(r1["success"].as_bool(), Some(true));

        // Caja Principal cobra Mesa 8 en Supabase y hace scope=live (productos: null)
        store.write_state(r#"{
            "mesas":[{"numero":1,"estado":"LIBRE"},{"numero":8,"estado":"LIBRE","orden_activa_id":null}],
            "ordenes":[],
            "productos":null,
            "operarios":null
        }"#);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        // Mesa 8 ya debe verse LIBRE aunque haya pendingOps de Mesa 1
        assert_eq!(st["mesas"][1]["estado"].as_str(), Some("LIBRE"));
        // Mesa 1 debe seguir OCUPADA por el overlay de pendingOps
        assert_eq!(st["mesas"][0]["estado"].as_str(), Some("OCUPADA"));
        // Productos y operarios preservados en scope=live
        assert_eq!(st["productos"][0]["nombre"].as_str(), Some("Churrasco"));
        assert_eq!(st["operarios"][0]["nombre_cajero"].as_str(), Some("MARIA"));

        // Vinculación de COMANDERO CELULAR 1 y rechazo de segundo dispositivo
        let (ok1, code1, _) = store.bind_terminal_on_lan(
            &serde_json::json!({"cajaId":"c-1","passwordHash":"abc","deviceId":"dev-android-1"}),
            "192.168.80.55"
        );
        assert!(ok1 && code1 == 200);
        let (ok2, code2, _) = store.bind_terminal_on_lan(
            &serde_json::json!({"cajaId":"c-1","passwordHash":"abc","deviceId":"dev-android-2"}),
            "192.168.80.56"
        );
        assert!(!ok2 && code2 == 409);

        let lite_raw = store.read_state_for_caja_opts(None, true);
        let lite_val: serde_json::Value = serde_json::from_str(&lite_raw).unwrap();
        assert!(lite_val.get("productos").is_none());
        assert!(lite_val.get("mesas").is_some());

        let _ = fs::remove_file(&tmp_file);
    }

    #[test]
    fn test_comandero_uuid_preservation_and_item_mutations_on_lan() {
        let tmp_file = std::env::temp_dir().join(format!(
            "eliana_pos_uuid_test_{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&tmp_file);
        let store = LanStore::new(tmp_file.clone(), None);
        store.write_state(r#"{
            "mesas":[{"numero":2,"estado":"OCUPADA","orden_activa_id":"ord-existing"}],
            "ordenes":[{
                "id":"ord-existing",
                "estado":"ABIERTA",
                "mesa_numero":2,
                "subtotal_bruto":10000,
                "gran_total":10000,
                "descuento":0,
                "propina":0,
                "costo_domicilio":0,
                "items":[{"id":"item-cloud-1","nombre_producto":"Sopa","cantidad":1,"precio_unitario":10000,"subtotal":10000,"estado_comanda":"COMANDADO"}]
            }],
            "pendingOps":[]
        }"#);

        let custom_uuid = "550e8400-e29b-41d4-a716-446655440000";
        let res_add = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "ord-existing",
            "mesa_numero": 2,
            "items": [{
                "id": custom_uuid,
                "producto_id": "p-2",
                "nombre_producto": "Churrasco",
                "cantidad": 1,
                "precio_unitario": 35000
            }]
        }));
        assert_eq!(res_add["success"].as_bool(), Some(true));

        let res_qty = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_CANTIDAD",
            "orden_id": "ord-existing",
            "item_id": custom_uuid,
            "cantidad": 2
        }));
        assert_eq!(res_qty["success"].as_bool(), Some(true));

        let res_nota = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ITEM",
            "orden_id": "ord-existing",
            "item_id": custom_uuid,
            "notas_comanda": "Término medio"
        }));
        assert_eq!(res_nota["success"].as_bool(), Some(true));

        let st_before: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_before["pendingOps"][0]["items"][0]["id"].as_str(), Some(custom_uuid));
        let ord_before = &st_before["ordenes"][0];
        assert_eq!(ord_before["items"][1]["id"].as_str(), Some(custom_uuid));
        assert_eq!(ord_before["items"][1]["cantidad"].as_f64(), Some(2.0));
        assert_eq!(ord_before["items"][1]["subtotal"].as_f64(), Some(70000.0));
        assert_eq!(ord_before["items"][1]["notas_comanda"].as_str(), Some("Término medio"));
        assert_eq!(ord_before["gran_total"].as_f64(), Some(80000.0));

        // Simular re-hidratación desde la nube sin el nuevo ítem aún: el overlay debe re-aplicarlo sin duplicar
        store.write_state(r#"{
            "mesas":[{"numero":2,"estado":"OCUPADA","orden_activa_id":"ord-existing"}],
            "ordenes":[{
                "id":"ord-existing",
                "estado":"ABIERTA",
                "mesa_numero":2,
                "subtotal_bruto":10000,
                "gran_total":10000,
                "descuento":0,
                "propina":0,
                "costo_domicilio":0,
                "items":[{"id":"item-cloud-1","nombre_producto":"Sopa","cantidad":1,"precio_unitario":10000,"subtotal":10000,"estado_comanda":"COMANDADO"}]
            }]
        }"#);

        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let items_after = st_after["ordenes"][0]["items"].as_array().unwrap();
        assert_eq!(items_after.len(), 2);
        assert_eq!(items_after[1]["id"].as_str(), Some(custom_uuid));
        assert_eq!(items_after[1]["cantidad"].as_f64(), Some(2.0));
        assert_eq!(items_after[1]["notas_comanda"].as_str(), Some("Término medio"));
        assert_eq!(st_after["ordenes"][0]["gran_total"].as_f64(), Some(80000.0));

        let _ = fs::remove_file(&tmp_file);
    }

    #[test]
    fn test_is_allowed_lan_printer_target_allows_usb_and_private_ips() {
        assert!(is_allowed_lan_printer_target("usb:COCINA"));
        assert!(is_allowed_lan_printer_target("usb:EPSON TM-T88V ReceiptE4"));
        assert!(is_allowed_lan_printer_target("usb:default"));
        assert!(is_allowed_lan_printer_target("192.168.1.115:9100"));
        assert!(is_allowed_lan_printer_target("10.0.0.25:9100"));
        assert!(is_allowed_lan_printer_target("172.16.0.10:9100"));
        assert!(!is_allowed_lan_printer_target("8.8.8.8:9100"));
        assert!(!is_allowed_lan_printer_target("172.32.0.1:9100"));
    }

    #[test]
    fn test_wp04_group_hierarchy_catalog_version_lite_and_update_group_item() {
        let base_dir = std::env::temp_dir().join(format!("eliana_wp04_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let db_path = base_dir.join("eliana_pos_local.db");
        let db = local_db::LocalPosDb::open(db_path).expect("open sqlite wal");
        let store = LanStore::new(tmp_file, Some(db));

        let initial_snapshot = serde_json::json!({
            "catalogVersion": "2026-12-17T20:00:00Z",
            "mesas": [{"numero": 5, "estado": "OCUPADA", "orden_activa_id": "ord-g1"}],
            "productos": [
                {
                    "id": "prod-menu-dia",
                    "codigo": "MENU-DIA",
                    "nombre": "MENÚ DEL DÍA",
                    "es_compuesto": true,
                    "es_grupo_menu_dia": true,
                    "modo_precio": "PRECIO_OPCION_PRINCIPAL",
                    "precio_total": 20000,
                    "tarifa_impoconsumo": 8,
                    "grupos_compuesto": [
                        {
                            "id": "grp-prot",
                            "producto_id": "prod-menu-dia",
                            "nombre": "PROTEÍNA",
                            "orden": 1,
                            "obligatorio": true,
                            "min_selecciones": 1,
                            "max_selecciones": 1,
                            "es_paso_precio_principal": true,
                            "opciones": [
                                {
                                    "id": "op-chuleta",
                                    "grupo_id": "grp-prot",
                                    "producto_ref_id": "prod-14",
                                    "nombre": "Chuleta de cerdo",
                                    "codigo_rapido": "14",
                                    "precio_adicional": 0,
                                    "disponible": true,
                                    "orden": 1
                                }
                            ]
                        }
                    ]
                },
                {
                    "id": "prod-14",
                    "codigo": "14",
                    "nombre": "Chuleta de cerdo",
                    "precio_total": 20000,
                    "tarifa_impoconsumo": 8
                },
                {
                    "id": "prod-15",
                    "codigo": "15",
                    "nombre": "Bistec hígado",
                    "precio_total": 20000,
                    "tarifa_impoconsumo": 8
                }
            ],
            "ordenes": [{
                "id": "ord-g1",
                "estado": "ABIERTA",
                "mesa_numero": 5,
                "descuento": 1000,
                "propina": 2000,
                "costo_domicilio": 3000,
                "subtotal_bruto": 23000,
                "impoconsumo": 1556,
                "gran_total": 27000,
                "items": [
                    {
                        "id": "item-menu-1",
                        "producto_id": "prod-14",
                        "codigo_producto": "14",
                        "nombre_producto": "Chuleta de cerdo",
                        "cantidad": 1,
                        "precio_unitario": 21000,
                        "subtotal": 21000,
                        "tarifa_impuesto": 8,
                        "impuesto_valor": 1556,
                        "estado_comanda": "PENDIENTE",
                        "notas_comanda": "[PROTEÍNA: Chuleta de cerdo | SOPA: Sancocho domingo]",
                        "componentes_compuesto": [
                            {
                                "grupo": "__GROUP_META__",
                                "opcion": "MENÚ DEL DÍA",
                                "group_instance_id": "gi-100",
                                "parent_producto_id": "prod-menu-dia",
                                "modo_precio": "PRECIO_OPCION_PRINCIPAL",
                                "status": "EN_CONSTRUCCION"
                            },
                            {"grupo": "PROTEÍNA", "opcion": "Chuleta de cerdo", "precio_adicional": 0},
                            {"grupo": "SOPA", "opcion": "Sancocho domingo", "precio_adicional": 1000}
                        ]
                    },
                    {
                        "id": "item-agua-0",
                        "producto_id": "prod-agua",
                        "codigo_producto": "99",
                        "nombre_producto": "Botella de agua",
                        "cantidad": 1,
                        "precio_unitario": 2000,
                        "subtotal": 2000,
                        "tarifa_impuesto": 0,
                        "impuesto_valor": 0,
                        "estado_comanda": "COMANDADO"
                    }
                ]
            }],
            "pendingOps": []
        });
        store.write_state(&initial_snapshot.to_string());

        // 1) lite_mode = true debe remover productos pero preservar catalogVersion
        let lite_raw = store.read_state_for_caja_opts(None, true);
        let lite_val: serde_json::Value = serde_json::from_str(&lite_raw).unwrap();
        assert!(lite_val.get("productos").is_none());
        assert_eq!(lite_val["catalogVersion"].as_str(), Some("2026-12-17T20:00:00Z"));

        // 2) Verificar jerarquía de 3 niveles preservada en SQLite LocalPosDb (kv_snapshot)
        let saved_snap_str = store
            .local_db
            .as_ref()
            .expect("local_db attached")
            .load_snapshot()
            .expect("snapshot in sqlite");
        let saved_snap: serde_json::Value = serde_json::from_str(&saved_snap_str).unwrap();
        assert_eq!(saved_snap["productos"][0]["modo_precio"].as_str(), Some("PRECIO_OPCION_PRINCIPAL"));
        assert_eq!(saved_snap["productos"][0]["es_grupo_menu_dia"].as_bool(), Some(true));
        assert_eq!(
            saved_snap["productos"][0]["grupos_compuesto"][0]["es_paso_precio_principal"].as_bool(),
            Some(true)
        );
        assert_eq!(
            saved_snap["productos"][0]["grupos_compuesto"][0]["opciones"][0]["codigo_rapido"].as_str(),
            Some("14")
        );

        // 3) Comandero bloquea configurador pero permite ACTUALIZAR_ITEM_GRUPO_ORDEN
        let blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "GUARDAR_GRUPO_CONFIGURABLE",
            "rol_terminal": "COMANDERO"
        }));
        assert_eq!(blocked["success"].as_bool(), Some(false));
        assert_eq!(blocked["code"].as_str(), Some("COMANDERO_FORBIDDEN"));

        let blocked_conv = store.apply_and_queue_action(serde_json::json!({
            "action": "CONVERTIR_O_REVERTIR_GRUPO",
            "rol_terminal": "COMANDERO"
        }));
        assert_eq!(blocked_conv["success"].as_bool(), Some(false));
        assert_eq!(blocked_conv["code"].as_str(), Some("COMANDERO_FORBIDDEN"));

        // 4) Fallback por group_instance_id cuando item_id es un ID temporal optimista distinto
        let upd_res = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_ITEM_GRUPO_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": "ord-g1",
            "item_id": "temp-optimistic-id-999",
            "producto_id": "prod-15",
            "codigo_producto": "15",
            "nombre_producto": "Bistec hígado",
            "cantidad": 1,
            "precio_unitario": 20000,
            "notas_comanda": "[PROTEÍNA: Bistec hígado | SOPA: Sopa de pastas]",
            "componentes_compuesto": [
                {
                    "grupo": "__GROUP_META__",
                    "opcion": "MENÚ DEL DÍA",
                    "group_instance_id": "gi-100",
                    "parent_producto_id": "prod-menu-dia",
                    "modo_precio": "PRECIO_OPCION_PRINCIPAL",
                    "status": "COMPLETO"
                },
                {"grupo": "PROTEÍNA", "opcion": "Bistec hígado", "precio_adicional": 0},
                {"grupo": "SOPA", "opcion": "Sopa de pastas", "precio_adicional": 0}
            ]
        }));
        assert_eq!(upd_res["success"].as_bool(), Some(true));

        let st_mid: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ord_mid = &st_mid["ordenes"][0];
        assert_eq!(ord_mid["items"][0]["id"].as_str(), Some("item-menu-1"));
        assert_eq!(ord_mid["items"][0]["codigo_producto"].as_str(), Some("15"));
        assert_eq!(ord_mid["items"][0]["nombre_producto"].as_str(), Some("Bistec hígado"));
        assert_eq!(ord_mid["items"][0]["precio_unitario"].as_f64(), Some(20000.0));
        // 20000 - round(20000 / 1.08) = 20000 - 18519 = 1481
        assert_eq!(ord_mid["items"][0]["impuesto_valor"].as_f64(), Some(1481.0));
        // Orden: bruto_gravado_8 = 20000 + 3000 (dom) = 23000, excluido_0 = 2000, total_bruto = 25000
        // desc_gravado = round(1000 * 23000 / 25000) = 920 => neto_gravado_8 = 22080
        // base_gravada_8 = round(22080 / 1.08) = 20444 => impoconsumo = 22080 - 20444 = 1636
        // gran_total = 22080 + (2000 - 80) + 2000 (propina 0%) = 26000
        assert_eq!(ord_mid["subtotal_bruto"].as_f64(), Some(22000.0));
        assert_eq!(ord_mid["impoconsumo"].as_f64(), Some(1636.0));
        assert_eq!(ord_mid["gran_total"].as_f64(), Some(26000.0));

        // 5) No debe mutar ítems que ya estén COMANDADO
        let no_mut_comandado = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_ITEM_GRUPO_ORDEN",
            "orden_id": "ord-g1",
            "item_id": "item-agua-0",
            "precio_unitario": 99999
        }));
        assert_eq!(no_mut_comandado["success"].as_bool(), Some(true));
        let st_chk: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_chk["ordenes"][0]["items"][1]["precio_unitario"].as_f64(), Some(2000.0));

        // 6) Re-hidratación desde la nube (scope=live sin productos) debe re-aplicar pendingOps vía apply_pending_overlay
        let cloud_live = serde_json::json!({
            "mesas": [{"numero": 5, "estado": "OCUPADA", "orden_activa_id": "ord-g1"}],
            "productos": null,
            "ordenes": initial_snapshot["ordenes"].clone()
        });
        store.write_state(&cloud_live.to_string());
        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_after["catalogVersion"].as_str(), Some("2026-12-17T20:00:00Z"));
        assert_eq!(st_after["ordenes"][0]["items"][0]["nombre_producto"].as_str(), Some("Bistec hígado"));
        assert_eq!(st_after["ordenes"][0]["subtotal_bruto"].as_f64(), Some(22000.0));
        assert_eq!(st_after["ordenes"][0]["impoconsumo"].as_f64(), Some(1636.0));
        assert_eq!(st_after["ordenes"][0]["gran_total"].as_f64(), Some(26000.0));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn lan_store_preserves_client_uuid_on_new_order_and_commands_cleanly() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_pos_wp01_uuid_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let _ = fs::create_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let store = LanStore::new(tmp_file, None);

        let initial_snapshot = serde_json::json!({
            "mesas": [{"numero": 4, "estado": "LIBRE"}],
            "productos": [
                {"id": "p-churrasco", "codigo": "CHU1", "nombre": "Churrasco", "categoria": "CARNES", "requiere_comanda": true},
                {"id": "p-gaseosa", "codigo": "GAS1", "nombre": "Gaseosa", "categoria": "BEBIDAS", "requiere_comanda": false}
            ],
            "categorias": [
                {"nombre": "CARNES", "requiere_comanda": true},
                {"nombre": "BEBIDAS", "requiere_comanda": false}
            ],
            "ordenes": [],
            "pendingOps": []
        });
        store.write_state(&initial_snapshot.to_string());

        let client_uuid = "11111111-2222-4333-8444-555555555555";
        let r_open = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": client_uuid,
            "mesa_numero": 4,
            "canal_venta": "SALON_MESA",
            "items": [
                {
                    "id": "it-chu-1",
                    "producto_id": "p-churrasco",
                    "codigo_producto": "CHU1",
                    "nombre_producto": "Churrasco",
                    "categoria": "CARNES",
                    "cantidad": 1,
                    "precio_unitario": 32000
                },
                {
                    "id": "it-gas-1",
                    "producto_id": "p-gaseosa",
                    "codigo_producto": "GAS1",
                    "nombre_producto": "Gaseosa",
                    "categoria": "BEBIDAS",
                    "cantidad": 1,
                    "precio_unitario": 5000
                },
                {
                    "id": "it-llevar-1",
                    "producto_id": "p-churrasco",
                    "codigo_producto": "CHU1",
                    "nombre_producto": "Bandeja llevar",
                    "categoria": "CARNES",
                    "cantidad": 1,
                    "precio_unitario": 18000,
                    "componentes_compuesto": [{"grupo": "MENU_ROL", "opcion": "LLEVAR"}]
                }
            ]
        }));
        assert_eq!(r_open["success"].as_bool(), Some(true));
        assert_eq!(r_open["orden"]["id"].as_str(), Some(client_uuid));

        // Enviar comanda: solo debe comandar Churrasco (no Gaseosa ni MENU_ROL=LLEVAR)
        let r_cmd = store.apply_and_queue_action(serde_json::json!({
            "action": "ENVIAR_COMANDA",
            "orden_id": client_uuid
        }));
        assert_eq!(r_cmd["success"].as_bool(), Some(true));
        let comandados = r_cmd["comandados"].as_array().unwrap();
        assert_eq!(comandados.len(), 1);
        assert_eq!(comandados[0]["id"].as_str(), Some("it-chu-1"));

        // Re-hidratar con snapshot viejo de Cloud sin la orden: apply_pending_overlay debe preservar el mismo UUID y estado de comanda
        let stale_cloud = serde_json::json!({
            "mesas": [{"numero": 4, "estado": "LIBRE"}],
            "productos": initial_snapshot["productos"].clone(),
            "categorias": initial_snapshot["categorias"].clone(),
            "ordenes": []
        });
        store.write_state(&stale_cloud.to_string());
        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_after["ordenes"][0]["id"].as_str(), Some(client_uuid));
        let items_after = st_after["ordenes"][0]["items"].as_array().unwrap();
        let chu = items_after.iter().find(|i| i["id"].as_str() == Some("it-chu-1")).unwrap();
        let gas = items_after.iter().find(|i| i["id"].as_str() == Some("it-gas-1")).unwrap();
        let llev = items_after.iter().find(|i| i["id"].as_str() == Some("it-llevar-1")).unwrap();
        assert_eq!(chu["estado_comanda"].as_str(), Some("COMANDADO"));
        assert_eq!(gas["estado_comanda"].as_str(), Some("PENDIENTE"));
        assert_eq!(llev["estado_comanda"].as_str(), Some("PENDIENTE"));

        // Legacy sin orden_id debe seguir generando off-ord-*
        let r_legacy = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "mesa_numero": 4,
            "items": []
        }));
        let legacy_id = r_legacy["orden"]["id"].as_str().unwrap();
        assert!(legacy_id.starts_with("off-ord-"));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn lan_store_prevents_resurrection_of_queued_deleted_item() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_pos_wp02_tombstone_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let _ = fs::create_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let store = LanStore::new(tmp_file, None);

        let ord_uuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
        let initial_snapshot = serde_json::json!({
            "mesas": [{"numero": 7, "estado": "OCUPADA", "orden_activa_id": ord_uuid}],
            "productos": [],
            "categorias": [],
            "ordenes": [{
                "id": ord_uuid,
                "consecutivo": "MESA 7",
                "canal_venta": "SALON_MESA",
                "mesa_numero": 7,
                "estado": "ABIERTA",
                "subtotal_bruto": 30000,
                "descuento": 0,
                "propina": 0,
                "costo_domicilio": 0,
                "gran_total": 30000,
                "items": [
                    {
                        "id": "it-keep-1",
                        "nombre_producto": "Sopa del día",
                        "cantidad": 1,
                        "precio_unitario": 10000,
                        "subtotal": 10000,
                        "tarifa_impuesto": 8,
                        "estado_comanda": "PENDIENTE"
                    }
                ]
            }],
            "pendingOps": []
        });
        store.write_state(&initial_snapshot.to_string());

        // 1) Se agregan dos ítems en cola: uno simple y otro compuesto con __GROUP_META__
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": ord_uuid,
            "mesa_numero": 7,
            "items": [
                {
                    "id": "it-del-plain",
                    "nombre_producto": "Jugo mora",
                    "cantidad": 1,
                    "precio_unitario": 5000,
                    "subtotal": 5000,
                    "estado_comanda": "PENDIENTE"
                },
                {
                    "id": "it-del-group",
                    "nombre_producto": "Ejecutivo",
                    "cantidad": 1,
                    "precio_unitario": 15000,
                    "subtotal": 15000,
                    "estado_comanda": "PENDIENTE",
                    "componentes_compuesto": [
                        {
                            "grupo": "__GROUP_META__",
                            "opcion": "COMPLETO",
                            "group_instance_id": "grp-inst-999",
                            "status": "COMPLETO"
                        }
                    ]
                }
            ]
        }));

        // 2) Se encolan borrados: uno por item_id y otro por group_instance_id
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ANULAR_ITEM_ORDEN",
            "orden_id": ord_uuid,
            "item_id": "it-del-plain"
        }));
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ELIMINAR_ITEM_PENDIENTE",
            "orden_id": ord_uuid,
            "group_instance_id": "grp-inst-999"
        }));

        // 3) Llega un snapshot atrasado desde Cloud (que todavía no tiene los ítems ni los borrados)
        let stale_cloud = initial_snapshot.clone();
        store.write_state(&stale_cloud.to_string());

        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let items_after = st_after["ordenes"][0]["items"].as_array().unwrap();
        // Ninguno de los ítems borrados debe resucitar como PENDIENTE
        assert!(
            !items_after.iter().any(|it| it["id"].as_str() == Some("it-del-plain")),
            "it-del-plain no debe resucitar en apply_pending_overlay"
        );
        assert!(
            !items_after.iter().any(|it| it["id"].as_str() == Some("it-del-group")),
            "it-del-group no debe resucitar en apply_pending_overlay"
        );
        assert_eq!(items_after.len(), 1);
        assert_eq!(items_after[0]["id"].as_str(), Some("it-keep-1"));
        assert_eq!(st_after["ordenes"][0]["subtotal_bruto"].as_f64(), Some(10000.0));
        assert_eq!(st_after["ordenes"][0]["gran_total"].as_f64(), Some(10000.0));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn lan_store_enforces_comandero_ownership_and_table_action_locks() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_pos_wp04_ownership_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let _ = fs::create_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let store = LanStore::new(tmp_file, None);

        let ord_uuid = "11111111-2222-4333-8444-555555555555";
        store.write_state(
            &serde_json::json!({
                "mesas": [
                    {"numero": 4, "estado": "LIBRE", "orden_activa_id": null, "mesero_actual": null},
                    {"numero": 5, "estado": "LIBRE", "orden_activa_id": null, "mesero_actual": null}
                ],
                "productos": [{"id": "p1", "nombre": "Bandeja", "requiere_comanda": true}],
                "categorias": [],
                "ordenes": [],
                "pendingOps": []
            })
            .to_string(),
        );

        // (1) Autoasignación de mesero_nombre, creado_por_usuario y mesero_actual al abrir mesa
        let res_open = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "mesa_numero": 4,
            "cajero_nombre": "  Maria Perez ",
            "items": [{
                "id": "it-m1",
                "producto_id": "p1",
                "nombre_producto": "Bandeja",
                "cantidad": 1,
                "precio_unitario": 20000
            }]
        }));
        assert_eq!(res_open["success"].as_bool(), Some(true));
        let st_open: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_open["ordenes"][0]["mesero_nombre"].as_str(), Some("Maria Perez"));
        assert_eq!(st_open["ordenes"][0]["creado_por_usuario"].as_str(), Some("Maria Perez"));
        assert_eq!(st_open["mesas"][0]["mesero_actual"].as_str(), Some("Maria Perez"));

        // Misma mesera con distinto casing y espacios SÍ puede mutar
        let res_same = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ITEM",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "item_id": "it-m1",
            "cajero_nombre": "maria perez  ",
            "notas_comanda": "Sin arroz"
        }));
        assert_eq!(res_same["success"].as_bool(), Some(true));

        // (2) Otro mesero en COMANDERO recibe FOREIGN_ORDER_READONLY en mutación y comanda
        for blocked_payload in [
            serde_json::json!({
                "action": "ABRIR_O_AGREGAR_ORDEN",
                "rol_terminal": "COMANDERO",
                "orden_id": ord_uuid,
                "mesa_numero": 4,
                "cajero_nombre": "Carlos Gomez",
                "items": [{"id": "it-intruder", "nombre_producto": "Jugo", "cantidad": 1, "precio_unitario": 5000}]
            }),
            serde_json::json!({
                "action": "ACTUALIZAR_NOTA_ITEM",
                "rol_terminal": "COMANDERO",
                "orden_id": ord_uuid,
                "item_id": "it-m1",
                "cajero_nombre": "Carlos Gomez",
                "notas_comanda": "Hack"
            }),
            serde_json::json!({
                "action": "ENVIAR_COMANDA",
                "rol_terminal": "COMANDERO",
                "orden_id": ord_uuid,
                "cajero_nombre": "Carlos Gomez"
            }),
        ] {
            let r = store.apply_and_queue_action(blocked_payload);
            assert_eq!(r["success"].as_bool(), Some(false));
            assert_eq!(r["code"].as_str(), Some("FOREIGN_ORDER_READONLY"));
        }

        // (3) Bloqueo en COMANDERO de ASIGNAR_MESERO_ORDEN y propiedad estricta en CAMBIAR_CANAL_ORDEN / UNIR_MESA_CONTIGUA
        let r_assign_blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "ASIGNAR_MESERO_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "mesa_numero": 5,
            "mesero_nombre": "Carlos Gomez",
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(r_assign_blocked["success"].as_bool(), Some(false));
        assert_eq!(r_assign_blocked["code"].as_str(), Some("COMANDERO_FORBIDDEN"));

        for foreign_table_op in [
            serde_json::json!({
                "action": "CAMBIAR_CANAL_ORDEN",
                "rol_terminal": "COMANDERO",
                "orden_id": ord_uuid,
                "canal_venta": "SALON_MESA",
                "mesa_numero": 5,
                "cajero_nombre": "Carlos Gomez"
            }),
            serde_json::json!({
                "action": "UNIR_MESA_CONTIGUA",
                "rol_terminal": "COMANDERO",
                "orden_id": ord_uuid,
                "mesa_contigua_numero": 5,
                "cajero_nombre": "Carlos Gomez"
            }),
        ] {
            let r = store.apply_and_queue_action(foreign_table_op);
            assert_eq!(r["success"].as_bool(), Some(false));
            assert_eq!(r["code"].as_str(), Some("FOREIGN_ORDER_READONLY"));
        }

        let r_owner_move = store.apply_and_queue_action(serde_json::json!({
            "action": "CAMBIAR_CANAL_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 5,
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(r_owner_move["success"].as_bool(), Some(true));

        let r_owner_merge = store.apply_and_queue_action(serde_json::json!({
            "action": "UNIR_MESA_CONTIGUA",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "mesa_contigua_numero": 4,
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(r_owner_merge["success"].as_bool(), Some(true));

        // Caja principal (CAJA_COBRO) conserva acceso total para reasignar y trasladar
        let res_caja_assign = store.apply_and_queue_action(serde_json::json!({
            "action": "ASIGNAR_MESERO_ORDEN",
            "rol_terminal": "CAJA_COBRO",
            "orden_id": ord_uuid,
            "mesero_nombre": "Carlos Gomez",
            "cajero_nombre": "Cajera Principal"
        }));
        assert_eq!(res_caja_assign["success"].as_bool(), Some(true));
        let res_caja_move = store.apply_and_queue_action(serde_json::json!({
            "action": "CAMBIAR_CANAL_ORDEN",
            "rol_terminal": "CAJA_COBRO",
            "orden_id": ord_uuid,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 5,
            "cajero_nombre": "Cajera Principal"
        }));
        assert_eq!(res_caja_move["success"].as_bool(), Some(true));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn lan_store_updates_order_and_item_notes_and_enforces_ownership() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_lan_wp06_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let _ = fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);
        store.write_state(
            &serde_json::json!({
                "empresa": { "nombre": "La Finca" },
                "productos": [],
                "categorias": [],
                "zonas": [],
                "mesas": [{ "id": "m2", "numero": 2, "estado": "LIBRE", "orden_activa_id": null, "mesero_actual": null }],
                "ordenes": [],
                "operarios": []
            })
            .to_string(),
        );

        let ord_uuid = "66666666-7777-4888-9999-aaaaaaaaaaaa";
        let item_uuid = "12121212-3434-4555-8666-787878787878";
        let open = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "temp_item_id": item_uuid,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 2,
            "mesero_nombre": "Maria Perez",
            "cajero_nombre": "Maria Perez",
            "items": [{
                "id": item_uuid,
                "producto_id": "p-1",
                "codigo_producto": "P1",
                "nombre_producto": "Bandeja Paisa",
                "categoria": "PARRILLA",
                "estacion_comanda": "COCINA_PARRILLA",
                "cantidad": 1,
                "precio_unitario": 25000,
                "subtotal": 25000,
                "tarifa_impuesto": 8,
                "estado_comanda": "PENDIENTE"
            }]
        }));
        assert_eq!(open["success"].as_bool(), Some(true));

        // Mesero ajeno recibe FOREIGN_ORDER_READONLY en ACTUALIZAR_NOTA_ORDEN
        let blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "observaciones": "Intento no autorizado",
            "cajero_nombre": "Carlos Gomez"
        }));
        assert_eq!(blocked["success"].as_bool(), Some(false));
        assert_eq!(blocked["code"].as_str(), Some("FOREIGN_ORDER_READONLY"));

        // Propietaria guarda nota general larga (truncada a 280 chars)
        let long_obs = format!("  Empacar aparte\r\n{}  ", "a".repeat(320));
        let ok_obs = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "observaciones": long_obs,
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(ok_obs["success"].as_bool(), Some(true));

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let saved_obs = st["ordenes"][0]["observaciones"].as_str().unwrap_or("");
        assert_eq!(saved_obs.chars().count(), 280);
        assert!(saved_obs.starts_with("Empacar aparte "));

        // ACTUALIZAR_NOTA_ITEM con orden_id
        let ok_item = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ITEM",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "item_id": item_uuid,
            "notas_comanda": "Sin cebolla",
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(ok_item["success"].as_bool(), Some(true));
        let st_after_item: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(
            st_after_item["ordenes"][0]["items"][0]["notas_comanda"].as_str(),
            Some("Sin cebolla")
        );

        // apply_pending_overlay reaplica observaciones tras write_state con snapshot nube viejo
        store.write_state(
            &serde_json::json!({
                "empresa": { "nombre": "La Finca" },
                "productos": [],
                "categorias": [],
                "zonas": [],
                "mesas": [{ "id": "m2", "numero": 2, "estado": "OCUPADA", "orden_activa_id": ord_uuid, "mesero_actual": "Maria Perez" }],
                "ordenes": [{
                    "id": ord_uuid,
                    "consecutivo": "POS-2",
                    "estado": "ABIERTA",
                    "mesero_nombre": "Maria Perez",
                    "creado_por_usuario": "Maria Perez",
                    "observaciones": null,
                    "items": [{ "id": item_uuid, "estado_comanda": "PENDIENTE", "notas_comanda": null }]
                }],
                "operarios": []
            })
            .to_string(),
        );
        let st_overlay: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(
            st_overlay["ordenes"][0]["observaciones"]
                .as_str()
                .map(|s| s.chars().count()),
            Some(280)
        );
        assert_eq!(
            st_overlay["ordenes"][0]["items"][0]["notas_comanda"].as_str(),
            Some("Sin cebolla")
        );

        // Vacío normaliza a null
        let ok_clear = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_NOTA_ORDEN",
            "rol_terminal": "COMANDERO",
            "orden_id": ord_uuid,
            "observaciones": "   ",
            "cajero_nombre": "Maria Perez"
        }));
        assert_eq!(ok_clear["success"].as_bool(), Some(true));
        let st_cleared: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert!(st_cleared["ordenes"][0]["observaciones"].is_null());

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp08_domicilio_update_and_contraentrega_overlay() {
        let base_dir = std::env::temp_dir().join(format!("eliana_wp08_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let store = LanStore::new(tmp_file, None);

        let ord_uuid = "11111111-2222-3333-4444-555555555555";
        store.write_state(
            &serde_json::json!({
                "ordenes": [{
                    "id": ord_uuid,
                    "consecutivo": "DOM-1",
                    "canal_venta": "DOMICILIO",
                    "estado": "ABIERTA",
                    "estado_domicilio": "RECIBIDO",
                    "cliente_nombre": null,
                    "cliente_telefono": null,
                    "cliente_direccion": null,
                    "domiciliario_nombre": null,
                    "subtotal_bruto": 20000,
                    "descuento": 0,
                    "propina": 0,
                    "costo_domicilio": 0,
                    "gran_total": 20000,
                    "precuenta_impresa_veces": 0,
                    "items": [
                        { "id": "it-1", "nombre_producto": "Bandeja", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "estado_comanda": "PENDIENTE" }
                    ]
                }],
                "mesas": [],
                "productos": [],
                "categorias": [],
                "zonas": [],
                "operarios": []
            })
            .to_string(),
        );

        // Intentar despachar contraentrega sin datos de envío debe rechazarse
        let fail_dispatch = store.apply_and_queue_action(serde_json::json!({
            "action": "DESPACHAR_DOMICILIO_CONTRAENTREGA",
            "orden_id": ord_uuid
        }));
        assert_eq!(fail_dispatch["success"].as_bool(), Some(false));
        assert_eq!(fail_dispatch["code"].as_str(), Some("MISSING_DELIVERY_DATA"));

        // Actualizar datos de envío y costo_domicilio = 4000 -> gran_total debe subir a 24000
        let upd_res = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_DATOS_DOMICILIO",
            "orden_id": ord_uuid,
            "cliente_nombre": "Carlos Ruiz",
            "cliente_telefono": "3105551234",
            "cliente_direccion": "Cra 80 # 14-20",
            "domiciliario_nombre": "Pedro Moto",
            "costo_domicilio": 4000
        }));
        assert_eq!(upd_res["success"].as_bool(), Some(true));
        let st_upd: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_upd["ordenes"][0]["costo_domicilio"].as_f64(), Some(4000.0));
        assert_eq!(st_upd["ordenes"][0]["gran_total"].as_f64(), Some(24000.0));
        assert_eq!(st_upd["ordenes"][0]["cliente_nombre"].as_str(), Some("Carlos Ruiz"));

        // Despachar contraentrega con datos completos -> PRECUENTA + EN_DOMICILIO_POR_COBRAR
        let disp_res = store.apply_and_queue_action(serde_json::json!({
            "action": "DESPACHAR_DOMICILIO_CONTRAENTREGA",
            "orden_id": ord_uuid
        }));
        assert_eq!(disp_res["success"].as_bool(), Some(true));
        let st_disp: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_disp["ordenes"][0]["estado"].as_str(), Some("PRECUENTA"));
        assert_eq!(st_disp["ordenes"][0]["estado_domicilio"].as_str(), Some("EN_DOMICILIO_POR_COBRAR"));
        assert_eq!(st_disp["ordenes"][0]["precuenta_impresa_veces"].as_i64(), Some(1));

        // Simular re-hidratación desde la nube con estado viejo -> overlay debe preservar cambios y gran_total
        store.write_state(
            &serde_json::json!({
                "ordenes": [{
                    "id": ord_uuid,
                    "consecutivo": "DOM-1",
                    "canal_venta": "DOMICILIO",
                    "estado": "ABIERTA",
                    "estado_domicilio": "RECIBIDO",
                    "cliente_nombre": null,
                    "cliente_telefono": null,
                    "cliente_direccion": null,
                    "domiciliario_nombre": null,
                    "subtotal_bruto": 20000,
                    "descuento": 0,
                    "propina": 0,
                    "costo_domicilio": 0,
                    "gran_total": 20000,
                    "precuenta_impresa_veces": 0,
                    "items": [
                        { "id": "it-1", "nombre_producto": "Bandeja", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "estado_comanda": "PENDIENTE" }
                    ]
                }],
                "mesas": [],
                "productos": [],
                "categorias": [],
                "zonas": [],
                "operarios": []
            })
            .to_string(),
        );
        let st_overlay: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_overlay["ordenes"][0]["estado"].as_str(), Some("PRECUENTA"));
        assert_eq!(st_overlay["ordenes"][0]["estado_domicilio"].as_str(), Some("EN_DOMICILIO_POR_COBRAR"));
        assert_eq!(st_overlay["ordenes"][0]["costo_domicilio"].as_f64(), Some(4000.0));
        assert_eq!(st_overlay["ordenes"][0]["gran_total"].as_f64(), Some(24000.0));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f3_03_facturar_domicilio_contraentrega_marks_entregado_offline_and_overlay() {
        let base_dir = std::env::temp_dir().join(format!("eliana_wp_f3_03_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        let tmp_file = base_dir.join("lan_state.json");
        let store = LanStore::new(tmp_file, None);

        let ord_uuid = "99999999-2222-3333-4444-555555555555";
        let initial_state = serde_json::json!({
            "ordenes": [{
                "id": ord_uuid,
                "consecutivo": "DOM-99",
                "canal_venta": "DOMICILIO",
                "estado": "PRECUENTA",
                "estado_domicilio": "EN_DOMICILIO_POR_COBRAR",
                "cliente_nombre": "María Pérez",
                "cliente_telefono": "3109876543",
                "cliente_direccion": "Cll 45 # 12-30",
                "domiciliario_nombre": "Juan Moto",
                "subtotal_bruto": 20000,
                "descuento": 0,
                "propina": 0,
                "costo_domicilio": 4000,
                "gran_total": 24000,
                "items": [
                    { "id": "it-99", "nombre_producto": "Bandeja", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "estado_comanda": "ENTREGADO" }
                ]
            }],
            "mesas": [],
            "productos": [],
            "categorias": [],
            "zonas": [],
            "operarios": []
        });
        store.write_state(&initial_state.to_string());

        // Facturar offline en apply_and_queue_action
        let fact_res = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": ord_uuid,
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 24000,
            "efectivo_recibido": 24000,
            "cambio_entregado": 0,
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Eliana"
        }));
        assert_eq!(fact_res["success"].as_bool(), Some(true));
        let st_fact: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_fact["ordenes"][0]["estado"].as_str(), Some("FACTURADA"));
        assert_eq!(st_fact["ordenes"][0]["estado_domicilio"].as_str(), Some("ENTREGADO"));
        assert_eq!(st_fact["ordenes"][0]["gran_total"].as_f64(), Some(24000.0));

        // Re-hidratar estado viejo (PRECUENTA + EN_DOMICILIO_POR_COBRAR) para verificar apply_pending_overlay
        store.write_state(&initial_state.to_string());
        let st_overlay: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_overlay["ordenes"][0]["estado"].as_str(), Some("FACTURADA"));
        assert_eq!(st_overlay["ordenes"][0]["estado_domicilio"].as_str(), Some("ENTREGADO"));
        assert_eq!(st_overlay["ordenes"][0]["gran_total"].as_f64(), Some(24000.0));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn offline_abrir_o_agregar_orden_preserves_uuid_fecha_created_at_and_caja_nombre() {
        let base_dir = std::env::temp_dir().join(format!("la-finca-wp-off-02-{}", now_millis()));
        let _ = fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);
        store.write_state(
            &serde_json::json!({
                "success": true,
                "ordenes": [],
                "mesas": [{ "numero": 7, "estado": "LIBRE" }],
                "productos": [],
                "categorias": [],
                "zonas": [],
                "operarios": []
            })
            .to_string(),
        );

        let ord_uuid = "11111111-2222-4333-8444-555555555555";
        let expected_fecha = "2026-12-19";
        let expected_created_at = "2026-12-19T18:25:00.123Z";
        let expected_caja = "CAJA PRINCPIAL PRUEBAS";

        let resp = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": ord_uuid,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 7,
            "caja_nombre": expected_caja,
            "cajero_nombre": "Eliana",
            "fecha": expected_fecha,
            "client_created_at": expected_created_at,
            "items": [{
                "id": "it-off-1",
                "nombre_producto": "Punta de Anca",
                "cantidad": 1,
                "precio_unitario": 42000
            }]
        }));
        assert_eq!(resp["success"].as_bool(), Some(true));
        let st_after_queue: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ord1 = &st_after_queue["ordenes"][0];
        assert_eq!(ord1["id"].as_str(), Some(ord_uuid));
        assert_eq!(ord1["fecha"].as_str(), Some(expected_fecha));
        assert_eq!(ord1["created_at"].as_str(), Some(expected_created_at));
        assert_eq!(ord1["caja_nombre"].as_str(), Some(expected_caja));

        // Simular snapshot cloud vacío que dispara apply_pending_overlay
        store.write_state(
            &serde_json::json!({
                "success": true,
                "ordenes": [],
                "mesas": [{ "numero": 7, "estado": "LIBRE" }],
                "productos": [],
                "categorias": [],
                "zonas": [],
                "operarios": []
            })
            .to_string(),
        );
        let st_after_overlay: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ord2 = &st_after_overlay["ordenes"][0];
        assert_eq!(ord2["id"].as_str(), Some(ord_uuid));
        assert_eq!(ord2["fecha"].as_str(), Some(expected_fecha));
        assert_eq!(ord2["created_at"].as_str(), Some(expected_created_at));
        assert_eq!(ord2["caja_nombre"].as_str(), Some(expected_caja));

        drop(store);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_lan_store_persistent_seq_across_reopen() {
        let base_dir = std::env::temp_dir().join(format!(
            "la-finca-wp-off-03-seq-{}-{}",
            std::process::id(),
            now_millis()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).unwrap();
        let db_path = base_dir.join("eliana_pos_local.db");
        let snap_path = base_dir.join("lan_state.json");

        {
            let db = local_db::LocalPosDb::open(db_path.clone()).expect("open sqlite 1");
            let store = LanStore::new(snap_path.clone(), Some(db));
            let s1 = store.next_persistent_seq("off_op_seq");
            let s2 = store.next_persistent_seq("off_op_seq");
            assert_eq!(s1, 1);
            assert_eq!(s2, 2);
            let r1 = store.apply_and_queue_action(serde_json::json!({
                "action": "ABRIR_O_AGREGAR_ORDEN",
                "mesa_numero": 1,
                "items": [{ "nombre_producto": "Bandeja", "cantidad": 1, "precio_unitario": 25000 }]
            }));
            assert_eq!(r1["orden"]["consecutivo"].as_str(), Some("OFF-0003"));
        }

        // Cerrar y reabrir completamente
        {
            let db2 = local_db::LocalPosDb::open(db_path.clone()).expect("open sqlite 2");
            let store2 = LanStore::new(snap_path.clone(), Some(db2));
            let r2 = store2.apply_and_queue_action(serde_json::json!({
                "action": "ABRIR_O_AGREGAR_ORDEN",
                "mesa_numero": 2,
                "items": [{ "nombre_producto": "Churrasco", "cantidad": 1, "precio_unitario": 38000 }]
            }));
            assert_eq!(r2["orden"]["consecutivo"].as_str(), Some("OFF-0004"));
        }

        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_lan_store_write_state_prunes_only_old_synced_orders() {
        let tmp_file = std::env::temp_dir().join(format!(
            "eliana_wp_off_03_prune_{}_{}.json",
            std::process::id(),
            now_millis()
        ));
        let _ = fs::remove_file(&tmp_file);
        let store = LanStore::new(tmp_file.clone(), None);

        // Sembrar pendingOps que referencian dos órdenes viejas sincronizadas (origen y destino / orden_id)
        store.write_atomic(
            &serde_json::json!({
                "success": true,
                "lanVersion": 1,
                "ordenes": [],
                "pendingOps": [
                    { "op_id": "op-1", "action": "ACTUALIZAR_NOTA_ORDEN", "orden_id": "ord-old-pending-id" },
                    { "op_id": "op-2", "action": "UNIR_MESAS", "orden_origen_id": "ord-old-origen", "orden_destino_id": "ord-old-destino" }
                ],
                "idMap": {}
            })
            .to_string(),
        );

        let active_fecha = "2026-12-19";
        let incoming = serde_json::json!({
            "success": true,
            "fecha": active_fecha,
            "ordenes": [
                { "id": "ord-old-facturada", "fecha": "2026-12-10", "estado": "FACTURADA" },
                { "id": "ord-old-anulada", "fecha": "2026-12-11", "estado": "ANULADA" },
                { "id": "ord-today-facturada", "fecha": active_fecha, "estado": "FACTURADA" },
                { "id": "ord-today-anulada", "fecha": active_fecha, "estado": "ANULADA" },
                { "id": "ord-old-abierta", "fecha": "2026-12-05", "estado": "ABIERTA" },
                { "id": "ord-old-precuenta", "fecha": "2026-12-06", "estado": "PRECUENTA" },
                { "id": "ord-old-pending-id", "fecha": "2026-12-07", "estado": "FACTURADA" },
                { "id": "ord-old-origen", "fecha": "2026-12-08", "estado": "ANULADA" },
                { "id": "ord-old-destino", "fecha": "2026-12-09", "estado": "FACTURADA" }
            ],
            "mesas": []
        });

        store.write_state(&incoming.to_string());
        let saved: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ids: Vec<&str> = saved["ordenes"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|o| o["id"].as_str())
            .collect();

        assert!(!ids.contains(&"ord-old-facturada"));
        assert!(!ids.contains(&"ord-old-anulada"));
        assert!(ids.contains(&"ord-today-facturada"));
        assert!(ids.contains(&"ord-today-anulada"));
        assert!(ids.contains(&"ord-old-abierta"));
        assert!(ids.contains(&"ord-old-precuenta"));
        assert!(ids.contains(&"ord-old-pending-id"));
        assert!(ids.contains(&"ord-old-origen"));
        assert!(ids.contains(&"ord-old-destino"));

        let _ = fs::remove_file(&tmp_file);
    }

    #[test]
    fn wp_off_04_tax_parity_domicilio_descuento_prorrateado_propina_cero() {
        // Caso canónico idéntico a lib/impoconsumoCalculator.ts:
        // Item gravado 8%: 40000
        // Item excluido 0%: 10000
        // Domicilio (gravado 8%): 5000  => bruto_gravado_8 = 45000, bruto_excluido_0 = 10000, total_bruto = 55000
        // Descuento: 5500 => desc_gravado = round(5500 * 45000 / 55000) = 4500, desc_excluido = 1000
        // neto_gravado_8 = 40500, neto_excluido_0 = 9000
        // base_gravada_8 = round(40500 / 1.08) = 37500, impoconsumo = 40500 - 37500 = 3000
        // Propina: 4500 (siempre 0% impoconsumo, fuera de bruto_gravado_8)
        // gran_total = 40500 + 9000 + 4500 = 54000
        let mut ord = serde_json::json!({
            "id": "ord-tax-1",
            "costo_domicilio": 5000,
            "descuento": 5500,
            "propina": 4500,
            "items": [
                { "id": "i1", "subtotal": 40000, "tarifa_impuesto": 8, "estado_comanda": "PENDIENTE" },
                { "id": "i2", "subtotal": 10000, "tarifa_impuesto": 0, "estado_comanda": "PENDIENTE" },
                { "id": "i3", "subtotal": 99999, "tarifa_impuesto": 8, "estado_comanda": "ANULADO" }
            ]
        });
        LanStore::recalculate_order_totals_with_tax(&mut ord);
        assert_eq!(ord["subtotal_bruto"].as_f64(), Some(50000.0));
        assert_eq!(ord["impoconsumo"].as_f64(), Some(3000.0));
        assert_eq!(ord["gran_total"].as_f64(), Some(54000.0));
    }

    #[test]
    fn wp_off_04_facturar_offline_consecutivo_persistido_y_consumo_interno() {
        let tmp_db = std::env::temp_dir().join(format!("la_finca_wp04_fac_{}.db", now_millis()));
        let tmp_file = std::env::temp_dir().join(format!("la_finca_wp04_fac_{}.json", now_millis()));
        let db = local_db::LocalPosDb::open(tmp_db.clone()).unwrap();
        let store = LanStore::new(tmp_file.clone(), Some(db));
        store.write_state(
            &serde_json::json!({
                "success": true,
                "fecha": "2026-12-19",
                "mesas": [{ "id": "m4", "numero": 4, "estado": "OCUPADA", "orden_activa_id": "ord-fac-1" }],
                "productos": [
                    { "id": "p8", "tarifa_impoconsumo": 8 },
                    { "id": "p0", "tarifa_impoconsumo": 0 }
                ],
                "ordenes": [
                    {
                        "id": "ord-fac-1",
                        "consecutivo": "MESA 4",
                        "canal_venta": "SALON_MESA",
                        "mesa_numero": 4,
                        "comandera_origen_id": "cmd-01",
                        "comandera_origen_nombre": "Tablet Salón",
                        "creado_por_usuario": "mesero_ana",
                        "estado": "ABIERTA",
                        "costo_domicilio": 0,
                        "descuento": 0,
                        "propina": 0,
                        "items": [
                            { "id": "it-1", "producto_id": "p8", "cantidad": 1, "precio_unitario": 21600, "subtotal": 21600, "tarifa_impuesto": 8, "estado_comanda": "PENDIENTE" },
                            { "id": "it-2", "producto_id": "p0", "cantidad": 1, "precio_unitario": 5000, "subtotal": 5000, "tarifa_impuesto": 0, "estado_comanda": "PENDIENTE" }
                        ],
                        "pagos_detalle": []
                    },
                    {
                        "id": "ord-ci-1",
                        "consecutivo": "MOSTRADOR",
                        "canal_venta": "MOSTRADOR_LLEVAR",
                        "estado": "ABIERTA",
                        "costo_domicilio": 0,
                        "items": [
                            { "id": "it-ci", "producto_id": "p8", "cantidad": 1, "precio_unitario": 10800, "subtotal": 10800, "tarifa_impuesto": 8, "estado_comanda": "PENDIENTE" }
                        ],
                        "pagos_detalle": []
                    }
                ],
                "pendingOps": [],
                "consumosInternosHoy": [],
                "idMap": {}
            })
            .to_string(),
        );

        let res = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-fac-1",
            "caja_id": "caja-1",
            "caja_nombre": "Caja Principal",
            "cajero_nombre": "Cajera 1",
            "sesion_caja_id": "ses-uuid-1",
            "fecha": "2026-12-19",
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 28600,
            "propina": 2000,
            "descuento": 0,
            "cliente_nombre": "Cliente Prueba",
            "cliente_telefono": "3001234567",
            "pagos_detalle": [{ "metodo_pago": "EFECTIVO", "monto_aplicado": 26600 }]
        }));
        assert_eq!(res["success"].as_bool(), Some(true));
        let cons = res["orden"]["consecutivo"].as_str().unwrap();
        assert!(cons.starts_with("OFF-CAJAPR-261219-"), "consecutivo inesperado: {}", cons);
        assert_eq!(res["orden"]["consecutivo_offline"].as_str(), Some(cons));
        assert_eq!(res["orden"]["comandera_origen_id"].as_str(), Some("cmd-01"));
        assert_eq!(res["orden"]["comandera_origen_nombre"].as_str(), Some("Tablet Salón"));
        assert_eq!(res["orden"]["creado_por_usuario"].as_str(), Some("mesero_ana"));
        assert_eq!(res["orden"]["sesion_caja_id"].as_str(), Some("ses-uuid-1"));
        assert_eq!(res["orden"]["cajero_nombre"].as_str(), Some("Cajera 1"));
        assert_eq!(res["orden"]["impoconsumo"].as_f64(), Some(1600.0));
        assert_eq!(res["orden"]["gran_total"].as_f64(), Some(28600.0));
        assert_eq!(res["orden"]["items"][0]["estado_comanda"].as_str(), Some("ENTREGADO"));
        assert_eq!(res["orden"]["items"][1]["estado_comanda"].as_str(), Some("ENTREGADO"));

        let res_ci = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-ci-1",
            "caja_nombre": "Caja Principal",
            "fecha": "2026-12-19",
            "metodo_pago": "CONSUMO_INTERNO",
            "area_consumo": "PERSONAL",
            "propina": 5000,
            "descuento": 1000
        }));
        assert_eq!(res_ci["success"].as_bool(), Some(true));
        assert_eq!(res_ci["orden"]["propina"].as_f64(), Some(0.0));
        assert_eq!(res_ci["orden"]["descuento"].as_f64(), Some(0.0));

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st["pendingOps"][0]["consecutivo_offline"].as_str(), Some(cons));
        assert_eq!(st["consumosInternosHoy"].as_array().unwrap().len(), 1);
        assert_eq!(st["consumosInternosHoy"][0]["id"].as_str(), Some("ord-ci-1"));

        drop(store);
        let _ = fs::remove_file(&tmp_file);
        let _ = fs::remove_file(&tmp_db);
    }

    #[test]
    fn wp_off_04_overlay_pagos_parciales_mesas_y_notas() {
        let mut root = serde_json::json!({
            "productos": [{ "id": "p8", "tarifa_impoconsumo": 8 }],
            "categorias": [],
            "mesas": [
                { "id": "m1", "numero": 1, "estado": "OCUPADA", "orden_activa_id": "ord-a", "mesero_actual": "Luis" },
                { "id": "m2", "numero": 2, "estado": "OCUPADA", "orden_activa_id": "ord-b", "mesero_actual": "Luis" },
                { "id": "m3", "numero": 3, "estado": "LIBRE", "orden_activa_id": null, "mesero_actual": null }
            ],
            "ordenes": [
                {
                    "id": "ord-a",
                    "canal_venta": "SALON_MESA",
                    "mesa_numero": 1,
                    "mesas_unidas": [1],
                    "estado": "ABIERTA",
                    "costo_domicilio": 0,
                    "descuento": 0,
                    "propina": 0,
                    "items": [{ "id": "it-a", "producto_id": "p8", "subtotal": 20000, "tarifa_impuesto": 8, "estado_comanda": "PENDIENTE", "notas_comanda": "" }],
                    "pagos_detalle": []
                },
                {
                    "id": "ord-b",
                    "canal_venta": "SALON_MESA",
                    "mesa_numero": 2,
                    "mesas_unidas": [2],
                    "estado": "ABIERTA",
                    "costo_domicilio": 0,
                    "descuento": 0,
                    "propina": 0,
                    "items": [{ "id": "it-b", "producto_id": "p8", "subtotal": 15000, "tarifa_impuesto": 8, "estado_comanda": "PENDIENTE", "notas_comanda": "" }],
                    "pagos_detalle": []
                }
            ]
        });
        let id_map = serde_json::Map::new();
        let del_items = HashSet::new();
        let del_gids = HashSet::new();

        // ASIGNAR_MESERO_ORDEN actualiza mesas[].mesero_actual
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "ASIGNAR_MESERO_ORDEN", "orden_id": "ord-a", "mesero_nombre": "Carlos" }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["mesero_nombre"].as_str(), Some("Carlos"));
        assert_eq!(root["mesas"][0]["mesero_actual"].as_str(), Some("Carlos"));

        // REGISTRAR_PAGO_PARCIAL + ELIMINAR_PAGO_PARCIAL
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "REGISTRAR_PAGO_PARCIAL", "orden_id": "ord-a", "pago_id": "pago-1", "metodo_pago": "EFECTIVO", "monto_aplicado": 10000 }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["pagos_detalle"].as_array().unwrap().len(), 1);
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "ELIMINAR_PAGO_PARCIAL", "orden_id": "ord-a", "pago_id": "pago-1" }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["pagos_detalle"].as_array().unwrap().len(), 0);

        // UNIR_MESAS + UNIR_MESA_CONTIGUA + SEPARAR_MESA_CONTIGUA
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "UNIR_MESAS", "orden_origen_id": "ord-b", "orden_destino_id": "ord-a" }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][1]["estado"].as_str(), Some("ANULADA"));
        assert_eq!(root["ordenes"][0]["items"].as_array().unwrap().len(), 2);
        assert_eq!(root["ordenes"][0]["subtotal_bruto"].as_f64(), Some(35000.0));
        assert_eq!(root["mesas"][1]["estado"].as_str(), Some("LIBRE"));

        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "UNIR_MESA_CONTIGUA", "orden_id": "ord-a", "mesa_contigua_numero": 3 }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["mesas"][2]["estado"].as_str(), Some("OCUPADA"));
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "SEPARAR_MESA_CONTIGUA", "orden_id": "ord-a", "mesa_numero_separar": 3 }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["mesas"][2]["estado"].as_str(), Some("LIBRE"));

        // ACTUALIZAR_NOTA_ITEM sin orden_id encuentra el ítem recorriendo las órdenes abiertas
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "ACTUALIZAR_NOTA_ITEM", "item_id": "it-a", "notas_comanda": "Sin cebolla" }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["items"][0]["notas_comanda"].as_str(), Some("Sin cebolla"));

        // CAMBIAR_CANAL_ORDEN a DOMICILIO + ENVIAR_COMANDA con nota_general pasa estado_domicilio a EN_COCINA
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "CAMBIAR_CANAL_ORDEN", "orden_id": "ord-a", "canal_venta": "DOMICILIO", "costo_domicilio": 5000 }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["canal_venta"].as_str(), Some("DOMICILIO"));
        assert_eq!(root["ordenes"][0]["estado_domicilio"].as_str(), Some("RECIBIDO"));
        assert_eq!(root["ordenes"][0]["gran_total"].as_f64(), Some(40000.0));
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({ "action": "ENVIAR_COMANDA", "orden_id": "ord-a", "nota_general": "Enviar cubiertos" }),
            &id_map,
            &del_items,
            &del_gids,
        );
        assert_eq!(root["ordenes"][0]["observaciones"].as_str(), Some("Enviar cubiertos"));
        assert_eq!(root["ordenes"][0]["estado_domicilio"].as_str(), Some("EN_COCINA"));
    }

    #[test]
    fn test_wp_off_05_shifts_uuid_v4_cashflow_cuts_and_isolation() {
        let dir = std::env::temp_dir().join(format!("eliana_wp_off_05_{}", now_millis()));
        let _ = fs::create_dir_all(&dir);
        let db = local_db::LocalPosDb::open(dir.join("pos.db")).expect("open sqlite");
        let store = LanStore::new(dir.join("state.json"), Some(db));

        // 1) Abrir Turno 1 sin sesion_id -> debe generar UUID v4 válido (nunca off-ses-*)
        let open1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ANA",
            "efectivo_inicial": 100000.0
        }));
        assert_eq!(open1["success"].as_bool(), Some(true));
        let ses1_id = open1["sesion"]["id"].as_str().unwrap().to_string();
        assert!(is_valid_uuid_v4(&ses1_id), "sesion_id debe ser UUID v4 válido: {}", ses1_id);
        assert!(!ses1_id.starts_with("off-ses-"));
        assert_eq!(open1["sesion"]["numero_turno"].as_i64(), Some(1));
        assert!(open1["sesion"]["fecha"].as_str().unwrap().len() == 10);
        assert!(open1["sesion"]["hora_apertura"].as_str().unwrap().contains(':'));

        // 2) Venta en efectivo con propina incluida en pago_efectivo (NO debe sumarse doble)
        let ord_id = generate_uuid_v4();
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": ord_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "canal_venta": "SALON_MESA",
            "mesa_numero": 1,
            "item": {
                "id": generate_uuid_v4(),
                "producto_id": "p1",
                "nombre_producto": "Almuerzo",
                "cantidad": 1,
                "precio_unitario": 50000,
                "tarifa_impuesto": 8
            }
        }));
        let fac_res = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": ord_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses1_id,
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 55000.0,
            "pago_datafono": 0.0,
            "pago_transferencia": 0.0,
            "pago_credito": 0.0,
            "propina": 5000.0,
            "descuento": 0.0
        }));
        assert_eq!(fac_res["success"].as_bool(), Some(true));

        // 3) Entrada F7 con idempotency_key preservado
        let idemp_f7 = "f7-idemp-key-001";
        let f7_res = store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "ENTRADA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses1_id,
            "cajero_nombre": "ANA",
            "monto": 20000.0,
            "concepto": "Base adicional",
            "idempotency_key": idemp_f7
        }));
        assert_eq!(f7_res["success"].as_bool(), Some(true));

        // 4) Salida F8 con consecutivo RC-OFF-{YYMMDD}-{SEQ:04}
        let f8_res = store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "SALIDA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses1_id,
            "cajero_nombre": "ANA",
            "monto": 15000.0,
            "concepto": "Hielo"
        }));
        assert_eq!(f8_res["success"].as_bool(), Some(true));
        let rc_cons = f8_res["recibo"]["consecutivo"].as_str().unwrap();
        assert!(rc_cons.starts_with("RC-OFF-"), "Consecutivo F8 inválido: {}", rc_cons);

        // 5) Apertura manual de cajón sin venta -> AC-OFF-{YYMMDD}-{SEQ:04}
        let ac_res = store.apply_and_queue_action(serde_json::json!({
            "action": "REGISTRAR_APERTURA_CAJON_SIN_VENTA",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ANA",
            "motivo": "Cambio billete"
        }));
        assert_eq!(ac_res["success"].as_bool(), Some(true));
        assert!(ac_res["consecutivo"].as_str().unwrap().starts_with("AC-OFF-"));

        // 6) Abono crédito efectivo (+10030 para probar redondeo round_cop_50)
        let ab_res = store.apply_and_queue_action(serde_json::json!({
            "action": "REGISTRAR_ABONO_CREDITO",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses1_id,
            "cliente_nombre": "PEDRO",
            "metodo_pago": "EFECTIVO",
            "monto": 10030.0
        }));
        assert_eq!(ab_res["success"].as_bool(), Some(true));

        // 7) Devolución en efectivo (-5000)
        let dev_res = store.apply_and_queue_action(serde_json::json!({
            "action": "DEVOLVER_ITEM_FACTURADO",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses1_id,
            "orden_id": ord_id,
            "cantidad_devuelta": 1,
            "valor_devuelto_manual": 5000.0,
            "metodo_reembolso": "EFECTIVO",
            "motivo": "Error"
        }));
        assert_eq!(dev_res["success"].as_bool(), Some(true));

        // 8) Corte X Turno 1:
        // raw = 100000 + 55000 (propina ya incluida) + 10030 + 20000 - 15000 - 5000 = 165030
        // round_cop_50(165030) = 165050
        let cut_x = store.apply_and_queue_action(serde_json::json!({
            "action": "CIERRE_PARCIAL_TURNO",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_id": ses1_id,
            "efectivo_contado": 165000.0
        }));
        assert_eq!(cut_x["success"].as_bool(), Some(true));
        assert_eq!(cut_x["resumen"]["tipoCierre"].as_str(), Some("PARCIAL"));
        assert_eq!(cut_x["resumen"]["efectivoEsperado"].as_f64(), Some(165050.0));
        assert_eq!(cut_x["resumen"]["diferenciaEfectivo"].as_f64(), Some(-50.0));
        assert_eq!(cut_x["resumen"]["totalVendido"].as_f64(), Some(55000.0));

        // Verificar que F7 conservó idempotency_key en pendingOps
        let pending_val: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let has_f7_idemp = pending_val["pendingOps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|op| {
                op.get("action").and_then(|v| v.as_str()) == Some("MOVIMIENTO_EFECTIVO_CAJA")
                    && op.get("tipo").and_then(|v| v.as_str()) == Some("ENTRADA")
                    && op.get("idempotency_key").and_then(|v| v.as_str()) == Some(idemp_f7)
            });
        assert!(has_f7_idemp, "F7 ENTRADA debe conservar idempotency_key en pendingOps");

        // Verificar registros en sesionesHoy, eventosTurno y devolucionesDia
        let st_after_x: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_after_x["sesionesHoy"][0]["estado"].as_str(), Some("CERRADA_PARCIAL"));
        assert_eq!(st_after_x["sesionesHoy"][0]["total_propinas"].as_f64(), Some(5000.0));
        assert_eq!(st_after_x["sesionesHoy"][0]["total_salidas_calc"].as_f64(), Some(15000.0));
        assert_eq!(st_after_x["devolucionesDia"].as_array().unwrap().len(), 1);
        assert!(st_after_x["eventosTurno"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["tipo_alerta"].as_str() == Some("ENTRADA_EFECTIVO_CAJA")));
        assert!(st_after_x["eventosTurno"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["tipo_alerta"].as_str() == Some("APERTURA_CAJON_SIN_VENTA")));

        // 9) Abrir Turno 2 con UUID v4 explícito -> acumuladores en $0 y numero_turno == 2
        let ses2_id = generate_uuid_v4();
        let open2 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": ses2_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "LUIS",
            "efectivo_inicial": 50000.0
        }));
        assert_eq!(open2["success"].as_bool(), Some(true));
        assert_eq!(open2["sesion"]["id"].as_str(), Some(ses2_id.as_str()));
        assert_eq!(open2["sesion"]["numero_turno"].as_i64(), Some(2));
        let st_t2: serde_json::Value = serde_json::from_str(
            &store.read_state_for_caja_id_opts_since(Some("CAJA PRINCIPAL"), None, false, None),
        )
        .unwrap();
        assert_eq!(st_t2["salidasDiaCaja"].as_f64(), Some(0.0));
        assert_eq!(st_t2["entradasEfectivoHoy"].as_f64(), Some(0.0));
        assert_eq!(st_t2["abonosEfectivoHoy"].as_f64(), Some(0.0));
        assert_eq!(st_t2["devolucionesEfectivoHoy"].as_f64(), Some(0.0));

        // 10) Guardia WP-08: domicilio EN_DOMICILIO_POR_COBRAR bloquea Corte Z
        let dom_id = generate_uuid_v4();
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": dom_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "canal_venta": "DOMICILIO",
            "cliente_nombre": "MARIA",
            "cliente_telefono": "3001234567",
            "direccion_entrega": "Cra 1 #2-3",
            "item": {
                "id": generate_uuid_v4(),
                "producto_id": "p2",
                "nombre_producto": "Sopa",
                "cantidad": 1,
                "precio_unitario": 10000,
                "tarifa_impuesto": 8
            }
        }));
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_DATOS_DOMICILIO",
            "orden_id": dom_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "cliente_nombre": "MARIA",
            "cliente_telefono": "3001234567",
            "cliente_direccion": "Cra 1 #2-3",
            "costo_domicilio": 0
        }));
        let disp_dom = store.apply_and_queue_action(serde_json::json!({
            "action": "DESPACHAR_DOMICILIO_CONTRAENTREGA",
            "orden_id": dom_id,
            "caja_nombre": "CAJA PRINCIPAL"
        }));
        assert_eq!(disp_dom["success"].as_bool(), Some(true));
        let blocked_z = store.apply_and_queue_action(serde_json::json!({
            "action": "CIERRE_TOTAL_CAJA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_id": ses2_id,
            "efectivo_contado": 50000.0
        }));
        assert_eq!(blocked_z["success"].as_bool(), Some(false));
        assert_eq!(blocked_z["code"].as_str(), Some("DOMICILIOS_POR_COBRAR_PENDIENTES"));

        // Cobrar domicilio en efectivo y ejecutar Corte Z
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": dom_id,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses2_id,
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 10000.0
        }));
        let cut_z = store.apply_and_queue_action(serde_json::json!({
            "action": "CIERRE_TOTAL_CAJA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_id": ses2_id,
            "efectivo_contado": 60000.0
        }));
        assert_eq!(cut_z["success"].as_bool(), Some(true));
        assert_eq!(cut_z["resumen"]["tipoCierre"].as_str(), Some("TOTAL"));
        assert_eq!(cut_z["resumen"]["efectivoEsperado"].as_f64(), Some(60000.0));
        assert_eq!(cut_z["resumen"]["diferenciaEfectivo"].as_f64(), Some(0.0));

        // 11) Rechazar apertura tras CERRADA_TOTAL
        let reopen_blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "OTRO",
            "efectivo_inicial": 0.0
        }));
        assert_eq!(reopen_blocked["success"].as_bool(), Some(false));
        assert_eq!(reopen_blocked["code"].as_str(), Some("JORNADA_CERRADA_TOTAL"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_wp_off_05_apply_pending_overlay_preserves_shift_and_cashflow() {
        let mut root = serde_json::json!({
            "sesiones": [],
            "sesionesHoy": [],
            "sesionesPorCaja": {},
            "ordenes": [],
            "eventosTurno": [],
            "flujoEfectivoDetallado": [],
            "devolucionesDia": []
        });
        let id_map = serde_json::Map::new();
        let del_items = std::collections::HashSet::new();
        let del_gids = std::collections::HashSet::new();
        let sid = generate_uuid_v4();

        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "action": "ABRIR_TURNO_CAJA",
                "sesion_id": sid,
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "ANA",
                "efectivo_inicial": 80000.0,
                "fecha": "2026-12-19",
                "hora_apertura": "08:00"
            }),
            &id_map,
            &del_items,
            &del_gids,
        );
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "op_id": "op-f7",
                "action": "MOVIMIENTO_EFECTIVO_CAJA",
                "tipo": "ENTRADA",
                "caja_nombre": "CAJA PRINCIPAL",
                "sesion_caja_id": sid,
                "monto": 20000.0,
                "concepto": "Fondo"
            }),
            &id_map,
            &del_items,
            &del_gids,
        );
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "op_id": "op-f8",
                "action": "MOVIMIENTO_EFECTIVO_CAJA",
                "tipo": "SALIDA",
                "caja_nombre": "CAJA PRINCIPAL",
                "sesion_caja_id": sid,
                "monto": 10000.0,
                "concepto": "Bolsa",
                "consecutivo_offline": "RC-OFF-261219-0001"
            }),
            &id_map,
            &del_items,
            &del_gids,
        );
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "op_id": "op-ac",
                "action": "REGISTRAR_APERTURA_CAJON_SIN_VENTA",
                "caja_nombre": "CAJA PRINCIPAL",
                "consecutivo_offline": "AC-OFF-261219-0001",
                "motivo": "Cambio"
            }),
            &id_map,
            &del_items,
            &del_gids,
        );
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "op_id": "op-ab",
                "action": "REGISTRAR_ABONO_CREDITO",
                "caja_nombre": "CAJA PRINCIPAL",
                "sesion_caja_id": sid,
                "metodo_pago": "EFECTIVO",
                "monto": 5000.0
            }),
            &id_map,
            &del_items,
            &del_gids,
        );
        LanStore::apply_pending_overlay(
            &mut root,
            &serde_json::json!({
                "op_id": "op-dev",
                "action": "DEVOLVER_ITEM_FACTURADO",
                "caja_nombre": "CAJA PRINCIPAL",
                "sesion_caja_id": sid,
                "orden_id": "ord-1",
                "valor_devuelto_manual": 2000.0,
                "metodo_reembolso": "EFECTIVO"
            }),
            &id_map,
            &del_items,
            &del_gids,
        );

        assert_eq!(root["sesionActiva"]["id"].as_str(), Some(sid.as_str()));
        assert_eq!(root["entradasEfectivoHoy"].as_f64(), Some(20000.0));
        assert_eq!(root["salidasDiaCaja"].as_f64(), Some(10000.0));
        assert_eq!(root["abonosEfectivoHoy"].as_f64(), Some(5000.0));
        assert_eq!(root["devolucionesEfectivoHoy"].as_f64(), Some(2000.0));
        assert_eq!(root["devolucionesDia"].as_array().unwrap().len(), 1);
        assert!(root["eventosTurno"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["tipo_alerta"].as_str() == Some("APERTURA_CAJON_SIN_VENTA")));
        assert!(root["flujoEfectivoDetallado"].as_array().unwrap().len() >= 4);
    }

    #[test]
    fn lan_print_dedup_cache_handles_ttl_distinct_and_empty_keys() {
        use std::time::{Duration, Instant};

        let mut cache = PrintJobDedupCache::default();
        let ttl = Duration::from_secs(30);
        let t0 = Instant::now();

        // Clave vacía o solo espacios nunca debe bloquearse
        assert!(!cache.check_and_record("", t0, ttl));
        assert!(!cache.check_and_record("   ", t0, ttl));
        assert!(!cache.check_and_record("", t0 + Duration::from_secs(1), ttl));
        assert_eq!(cache.len(), 0);

        // Primera impresión con job_key válido se acepta; reintento dentro de 30s se deduplica
        assert!(!cache.check_and_record("cmd-job-1", t0, ttl));
        assert!(cache.check_and_record("cmd-job-1", t0 + Duration::from_secs(10), ttl));

        // Clave distinta no se bloquea
        assert!(!cache.check_and_record("cmd-job-2", t0 + Duration::from_secs(10), ttl));
        assert!(cache.check_and_record("cmd-job-2", t0 + Duration::from_secs(20), ttl));

        // Al insertar pasada la ventana de 30s, se purgan las expiradas y la clave vuelve a aceptarse
        assert!(!cache.check_and_record("cmd-job-1", t0 + Duration::from_secs(31), ttl));
        assert_eq!(cache.len(), 2); // cmd-job-2 expiró solo cuando pasen 40s, cmd-job-1 se renovó

        // Tras release (por error de impresión), permite reintentar inmediatamente
        cache.release("cmd-job-1");
        assert!(!cache.check_and_record("cmd-job-1", t0 + Duration::from_secs(32), ttl));
    }

    #[test]
    fn lan_store_quarantine_roundtrip_persists_across_reopen() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_lan_quarantine_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        std::fs::create_dir_all(&base_dir).expect("mkdir");
        let db_path = base_dir.join("eliana_pos_local.db");
        let snap_path = base_dir.join("lan_state.json");

        {
            let db = crate::local_db::LocalPosDb::open(db_path.clone()).expect("open db 1");
            let store = LanStore::new(snap_path.clone(), Some(db));
            let res = store.apply_and_queue_action(serde_json::json!({
                "action": "ABRIR_TURNO_CAJA",
                "sesion_id": "33333333-3333-4333-8333-333333333333",
                "fecha": "2026-12-18",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "ELIANA",
                "efectivo_inicial": 100000,
                "idempotency_key": "idemp-turno-q1"
            }));
            assert_eq!(res["success"], true);

            let pending_raw = store.read_pending_ops();
            let pending_val: serde_json::Value = serde_json::from_str(&pending_raw).unwrap();
            let op_id = pending_val["pendingOps"][0]["op_id"].as_str().unwrap().to_string();
            assert!(!op_id.is_empty());

            let q_res = store.quarantine_pending_op(
                &op_id,
                "HTTP 403: Usuario inactivo",
                Some(403),
                "2026-12-19T08:00:00Z",
            );
            assert_eq!(q_res["success"], true);
            assert_eq!(q_res["remaining"], 0);
            assert_eq!(q_res["quarantinedCount"], 1);
        }

        // Reabrir LanStore + SQLite desde disco
        {
            let db2 = crate::local_db::LocalPosDb::open(db_path.clone()).expect("open db 2");
            let store2 = LanStore::new(snap_path.clone(), Some(db2));
            let pending_after: serde_json::Value =
                serde_json::from_str(&store2.read_pending_ops()).unwrap();
            assert_eq!(pending_after["pendingOps"].as_array().unwrap().len(), 0);

            let q_after: serde_json::Value =
                serde_json::from_str(&store2.read_quarantined_ops()).unwrap();
            assert_eq!(q_after["count"], 1);
            let q_op = &q_after["quarantinedOps"][0];
            assert_eq!(q_op["http_status"], 403);
            assert_eq!(q_op["payload"]["fecha"], "2026-12-18");
            assert_eq!(q_op["payload"]["efectivo_inicial"], 100000);

            let retry_res = store2.retry_quarantined_ops(None);
            assert_eq!(retry_res["success"], true);
            assert_eq!(retry_res["requeuedCount"], 1);
            assert_eq!(retry_res["pendingCount"], 1);
            assert_eq!(retry_res["quarantinedCount"], 0);

            let pending_restored: serde_json::Value =
                serde_json::from_str(&store2.read_pending_ops()).unwrap();
            assert_eq!(pending_restored["pendingOps"][0]["fecha"], "2026-12-18");
        }

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_sync_02_discard_quarantined_op_only_deletes_quarantine() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_sync_02_discard_{}_{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        std::fs::create_dir_all(&base_dir).expect("mkdir");
        let db_path = base_dir.join("eliana_pos_local.db");
        let snap_path = base_dir.join("lan_state.json");

        let db = crate::local_db::LocalPosDb::open(db_path).expect("open db");
        let store = LanStore::new(snap_path, Some(db));

        // Enqueue 2 ops: op1 stays PENDING, op2 moves to QUARANTINE
        store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": "aaaa1111-1111-4111-8111-111111111111",
            "fecha": "2026-12-21",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ELIANA",
            "efectivo_inicial": 50000,
            "idempotency_key": "wp-sync-02-pending"
        }));
        store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "SALIDA",
            "valor": 12000,
            "concepto": "Cilantro",
            "fecha": "2026-12-21",
            "idempotency_key": "wp-sync-02-quarantine"
        }));

        let pending_val: serde_json::Value = serde_json::from_str(&store.read_pending_ops()).unwrap();
        let pending_arr = pending_val["pendingOps"].as_array().unwrap();
        assert_eq!(pending_arr.len(), 2);
        let pending_op_id = pending_arr[0]["op_id"].as_str().unwrap().to_string();
        let quarantine_op_id = pending_arr[1]["op_id"].as_str().unwrap().to_string();

        // Quarantine only the second op
        let q_res = store.quarantine_pending_op(
            &quarantine_op_id,
            "HTTP 422: Insumo invalido",
            Some(422),
            "2026-12-21T11:00:00Z",
        );
        assert_eq!(q_res["success"], true);
        assert_eq!(q_res["quarantinedCount"], 1);

        // Attempting to discard a PENDING op must return false and keep it intact
        let discard_pending_res = store.discard_quarantined_op(&pending_op_id);
        assert_eq!(discard_pending_res["success"], false);
        assert_eq!(discard_pending_res["quarantinedCount"], 1);

        let pending_after_attempt: serde_json::Value =
            serde_json::from_str(&store.read_pending_ops()).unwrap();
        assert_eq!(pending_after_attempt["pendingOps"].as_array().unwrap().len(), 1);
        assert_eq!(pending_after_attempt["pendingOps"][0]["op_id"], pending_op_id);

        // Discarding the QUARANTINE op must succeed and remove only that op
        let discard_q_res = store.discard_quarantined_op(&quarantine_op_id);
        assert_eq!(discard_q_res["success"], true);
        assert_eq!(discard_q_res["quarantinedCount"], 0);

        let q_after: serde_json::Value =
            serde_json::from_str(&store.read_quarantined_ops()).unwrap();
        assert_eq!(q_after["count"], 0);

        let pending_final: serde_json::Value =
            serde_json::from_str(&store.read_pending_ops()).unwrap();
        assert_eq!(pending_final["pendingOps"].as_array().unwrap().len(), 1);
        assert_eq!(pending_final["pendingOps"][0]["op_id"], pending_op_id);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f3_06_lan_node_config_backwards_compat_and_anulacion_auditoria() {
        let base_dir = std::env::temp_dir().join(format!("eliana_wp_f3_06_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);

        // 1. Compatibilidad hacia atrás: archivo lan_node_config.json antiguo sin campos nuevos
        let cfg_path = base_dir.join("lan_node_config.json");
        std::fs::write(
            &cfg_path,
            r#"{"rol_terminal":"PRINCIPAL","caja_nombre":"Caja 1","lan_shared_key":"","default_printer_ip":"127.0.0.1:9100","establishment_node_id":"node-1"}"#,
        )
        .unwrap();
        let legacy_cfg = load_lan_node_config_from_path(&cfg_path);
        assert_eq!(legacy_cfg.politica_anulacion_comandados, "CAJA_CON_AUDITORIA");
        assert!(!legacy_cfg.permitir_anulacion_auditoria_secundaria);

        // 2. Persistencia de nuevos campos
        let mut updated_cfg = legacy_cfg.clone();
        updated_cfg.politica_anulacion_comandados = "ESTRICTO_PIN".to_string();
        updated_cfg.permitir_anulacion_auditoria_secundaria = true;
        save_lan_node_config_to_path(&cfg_path, &updated_cfg).unwrap();
        let reloaded = load_lan_node_config_from_path(&cfg_path);
        assert_eq!(reloaded.politica_anulacion_comandados, "ESTRICTO_PIN");
        assert!(reloaded.permitir_anulacion_auditoria_secundaria);

        // 3. Registro de PENDIENTE_REVISION_ADMIN en eventosTurno tras ANULAR_ITEM_ORDEN y ANULAR_ORDEN_COMPLETA
        let snap_path = base_dir.join("snapshot.json");
        let store = LanStore::new(snap_path, None);
        let initial_state = serde_json::json!({
            "success": true,
            "mesas": [],
            "ordenes": [
                {
                    "id": "ord-anul-item",
                    "consecutivo": "POS-101",
                    "mesa_numero": 4,
                    "estado": "ABIERTA",
                    "gran_total": 25000,
                    "items": [
                        {
                            "id": "it-cmd-1",
                            "nombre_producto": "Churrasco",
                            "cantidad": 1,
                            "precio_unitario": 25000,
                            "subtotal": 25000,
                            "estado_comanda": "COMANDADO",
                            "comandado_at": "2026-12-20T15:00:00Z"
                        }
                    ]
                },
                {
                    "id": "ord-anul-full",
                    "consecutivo": "POS-102",
                    "mesa_numero": 5,
                    "estado": "ABIERTA",
                    "gran_total": 18000,
                    "items": [
                        {
                            "id": "it-cmd-2",
                            "nombre_producto": "Bandeja",
                            "cantidad": 1,
                            "precio_unitario": 18000,
                            "subtotal": 18000,
                            "estado_comanda": "COMANDADO",
                            "comandado_at": "2026-12-20T15:05:00Z"
                        }
                    ]
                }
            ],
            "productos": [],
            "sesiones": [],
            "eventosTurno": [],
            "pendingOps": [],
            "idMap": {}
        });
        store.write_state(&initial_state.to_string());

        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ANULAR_ITEM_ORDEN",
            "orden_id": "ord-anul-item",
            "item_id": "it-cmd-1",
            "motivo_codigo": "ERROR_DIGITACION",
            "motivo": "Error de digitación",
            "modo_autorizacion": "CAJA_CON_AUDITORIA",
            "usuario": "Ana",
            "caja_nombre": "Caja 1"
        }));

        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "ANULAR_ORDEN_COMPLETA",
            "orden_id": "ord-anul-full",
            "motivo_codigo": "CLIENTE_DESISTIO",
            "motivo": "Cliente desistió",
            "modo_autorizacion": "CAJA_CON_AUDITORIA",
            "usuario": "Ana",
            "caja_nombre": "Caja 1"
        }));

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let evts = st["eventosTurno"].as_array().unwrap();
        assert_eq!(evts.len(), 2);
        assert!(evts.iter().any(|e| e["estado_revision"] == "PENDIENTE_REVISION_ADMIN" && e["motivo_codigo"] == "ERROR_DIGITACION" && e["orden_consecutivo"] == "POS-101"));
        assert!(evts.iter().any(|e| e["estado_revision"] == "PENDIENTE_REVISION_ADMIN" && e["motivo_codigo"] == "CLIENTE_DESISTIO" && e["orden_consecutivo"] == "POS-102"));

        let pending: serde_json::Value = serde_json::from_str(&store.read_pending_ops()).unwrap();
        let ops = pending["pendingOps"].as_array().unwrap();
        assert_eq!(ops.len(), 2);
        assert_eq!(ops[0]["modo_autorizacion"], "CAJA_CON_AUDITORIA");
        assert_eq!(ops[0]["motivo_codigo"], "ERROR_DIGITACION");
        assert_eq!(ops[1]["modo_autorizacion"], "CAJA_CON_AUDITORIA");
        assert_eq!(ops[1]["motivo_codigo"], "CLIENTE_DESISTIO");

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f3_07_abono_credito_mixto_offline_and_overlay_and_cierre() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_lan_abono_mixto_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::create_dir_all(&base_dir);
        let snap_path = base_dir.join("snapshot.json");
        let store = LanStore::new(snap_path, None);
        let initial_state = serde_json::json!({
            "fecha": "2026-12-20",
            "sesionActiva": {
                "id": "ses-1",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "Ana",
                "efectivo_inicial": 100000.0,
                "base_inicial": 100000.0,
                "estado": "ABIERTA"
            },
            "sesiones": [{
                "id": "ses-1",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "Ana",
                "efectivo_inicial": 100000.0,
                "base_inicial": 100000.0,
                "estado": "ABIERTA"
            }],
            "ordenes": [{
                "id": "ord-venta-1",
                "consecutivo": "POS-500",
                "fecha": "2026-12-20",
                "caja_nombre": "Caja 1",
                "sesion_caja_id": "ses-1",
                "estado": "FACTURADA",
                "metodo_pago": "DATAFONO",
                "pago_efectivo": 0.0,
                "pago_datafono": 40000.0,
                "pago_transferencia": 10000.0,
                "pago_credito": 0.0,
                "gran_total": 50000.0
            }],
            "creditosClientes": [{
                "cliente_nombre": "Carlos Perez",
                "cliente_telefono": "3001234567",
                "total_cargos": 80000.0,
                "total_abonos": 0.0,
                "saldo": 80000.0,
                "movimientos": [{
                    "id": "mov-cargo-1",
                    "fecha": "2026-12-19",
                    "tipo": "CARGO_CREDITO",
                    "orden_id": "ord-cred-99",
                    "orden_consecutivo": "POS-099",
                    "monto": 80000.0,
                    "metodo_pago": "CREDITO"
                }]
            }],
            "abonosCreditoHoy": [],
            "abonosEfectivoHoy": 0.0,
            "abonosDatafonoHoy": 0.0,
            "abonosTransferenciaHoy": 0.0
        });
        let _ = store.write_state(&initial_state.to_string());

        let abono_op = serde_json::json!({
            "action": "REGISTRAR_ABONO_CREDITO",
            "cliente_nombre": "Carlos Perez",
            "cliente_telefono": "3001234567",
            "orden_id": "ord-cred-99",
            "orden_consecutivo": "POS-099",
            "fecha": "2026-12-20",
            "idempotency_key": "abono-idem-mixto-1",
            "monto": 60000.0,
            "metodo_pago": "MIXTO",
            "pagos_abono": [
                { "metodo_pago": "EFECTIVO", "monto": 20000.0 },
                { "metodo_pago": "DATAFONO", "monto": 15000.0 },
                { "metodo_pago": "TRANSFERENCIA", "monto": 25000.0 }
            ],
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-1",
            "cajero_nombre": "Ana"
        });
        let _ = store.apply_and_queue_action(abono_op.clone());

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st["abonosEfectivoHoy"], 20000.0);
        assert_eq!(st["abonosDatafonoHoy"], 15000.0);
        assert_eq!(st["abonosTransferenciaHoy"], 25000.0);
        assert_eq!(st["creditosClientes"][0]["saldo"], 20000.0);
        assert_eq!(st["creditosClientes"][0]["total_abonos"], 60000.0);
        assert_eq!(st["abonosCreditoHoy"].as_array().unwrap().len(), 3);

        // Verificar idempotencia en apply_pending_overlay
        let mut root_overlay = st.clone();
        LanStore::apply_abono_credito_on_root(&mut root_overlay, &abono_op, "Caja 1", "10:00");
        assert_eq!(root_overlay["abonosEfectivoHoy"], 20000.0);
        assert_eq!(root_overlay["abonosDatafonoHoy"], 15000.0);
        assert_eq!(root_overlay["abonosTransferenciaHoy"], 25000.0);

        // Verificar replay desde cero en apply_pending_overlay
        let mut fresh_overlay = initial_state.clone();
        LanStore::apply_abono_credito_on_root(&mut fresh_overlay, &abono_op, "Caja 1", "10:00");
        assert_eq!(fresh_overlay["abonosEfectivoHoy"], 20000.0);
        assert_eq!(fresh_overlay["abonosDatafonoHoy"], 15000.0);
        assert_eq!(fresh_overlay["abonosTransferenciaHoy"], 25000.0);
        assert_eq!(fresh_overlay["creditosClientes"][0]["saldo"], 20000.0);

        // Verificar Corte X/Z offline: abonos suman a efectivo/datáfono/transf esperados pero NO a totalVendido
        let cierre_res = LanStore::apply_cierre_turno_on_root(
            &mut fresh_overlay,
            &serde_json::json!({
                "caja_nombre": "Caja 1",
                "sesion_caja_id": "ses-1",
                "efectivo_contado": 120000.0,
                "datafonos_contados": 55000.0,
                "transferencias_contadas": 35000.0
            }),
            "Caja 1",
            false,
            "2026-12-20T18:00:00Z",
        )
        .unwrap();
        assert_eq!(cierre_res["totalVendido"], 50000.0);
        assert_eq!(cierre_res["efectivoEsperado"], 120000.0); // 100k base + 20k abono ef
        assert_eq!(cierre_res["totalAbonosEfectivo"], 20000.0);
        assert_eq!(cierre_res["totalAbonosDatafono"], 15000.0);
        assert_eq!(cierre_res["totalAbonosTransferencia"], 25000.0);
        assert_eq!(cierre_res["datafonoEsperado"], 55000.0); // 40k venta + 15k abono
        assert_eq!(cierre_res["transferenciaEsperada"], 35000.0); // 10k venta + 25k abono

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_offline_facturar_orden_credito_y_mixto_actualiza_cartera_sin_duplicar() {
        let base_dir = std::env::temp_dir().join(format!("la_finca_cargo_cred_test_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);

        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "sesiones": [{
                "id": "ses-cred-1",
                "caja_nombre": "Caja 1",
                "estado": "ABIERTA",
                "efectivo_inicial": 50000.0
            }],
            "sesionActiva": {
                "id": "ses-cred-1",
                "caja_nombre": "Caja 1",
                "estado": "ABIERTA",
                "efectivo_inicial": 50000.0
            },
            "ordenes": [
                {
                    "id": "ord-cred-a",
                    "consecutivo": "OFF-C1-261220-0001",
                    "fecha": "2026-12-20",
                    "caja_nombre": "Caja 1",
                    "canal_venta": "MOSTRADOR_LLEVAR",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 40000.0,
                    "gran_total": 40000.0,
                    "items": [{ "id": "i1", "nombre_producto": "Almuerzo", "cantidad": 2.0, "precio_unitario": 20000.0, "subtotal": 40000.0, "estado_comanda": "PENDIENTE" }]
                },
                {
                    "id": "ord-cred-b",
                    "consecutivo": "OFF-C1-261220-0002",
                    "fecha": "2026-12-20",
                    "caja_nombre": "Caja 1",
                    "canal_venta": "MOSTRADOR_LLEVAR",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 50000.0,
                    "gran_total": 50000.0,
                    "items": [{ "id": "i2", "nombre_producto": "Parrillada", "cantidad": 1.0, "precio_unitario": 50000.0, "subtotal": 50000.0, "estado_comanda": "PENDIENTE" }]
                },
                {
                    "id": "ord-cred-empty",
                    "consecutivo": "OFF-C1-261220-0003",
                    "fecha": "2026-12-20",
                    "caja_nombre": "Caja 1",
                    "canal_venta": "MOSTRADOR_LLEVAR",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 10000.0,
                    "gran_total": 10000.0,
                    "items": [{ "id": "i3", "nombre_producto": "Bebida", "cantidad": 1.0, "precio_unitario": 10000.0, "subtotal": 10000.0, "estado_comanda": "PENDIENTE" }]
                }
            ],
            "clientes": [{
                "id": "11111111-1111-4111-8111-111111111111",
                "nombre": "Marta Silva",
                "telefono": "3110009988",
                "activo": true
            }],
            "creditosClientes": []
        });
        store.write_state(&initial_state.to_string());

        // Rechaza crédito sin cliente_id registrado (no encola op inválida)
        let bad_res = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-cred-empty",
            "metodo_pago": "CREDITO",
            "pago_credito": 10000.0,
            "cliente_nombre": "",
            "caja_nombre": "Caja 1"
        }));
        assert_eq!(bad_res["success"], false);
        assert_eq!(bad_res["code"], "CREDIT_REGISTERED_CLIENT_REQUIRED");

        // Crédito 1 puro
        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-cred-a",
            "metodo_pago": "CREDITO",
            "pago_efectivo": 0.0,
            "pago_datafono": 0.0,
            "pago_transferencia": 0.0,
            "pago_credito": 40000.0,
            "cliente_id": "11111111-1111-4111-8111-111111111111",
            "cliente_nombre": "Marta Silva",
            "cliente_telefono": "3110009988",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-cred-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r1["success"], true);

        // Crédito 2 (pata crédito de MIXTO)
        let r2 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-cred-b",
            "metodo_pago": "MIXTO",
            "pago_efectivo": 20000.0,
            "pago_datafono": 0.0,
            "pago_transferencia": 0.0,
            "pago_credito": 30000.0,
            "cliente_id": "11111111-1111-4111-8111-111111111111",
            "cliente_nombre": "Marta Silva",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-cred-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r2["success"], true);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st["creditosClientes"].as_array().unwrap().len(), 1);
        assert_eq!(st["creditosClientes"][0]["saldo"], 70000.0);
        assert_eq!(st["creditosClientes"][0]["total_cargos"], 70000.0);
        assert_eq!(st["creditosClientes"][0]["movimientos"].as_array().unwrap().len(), 2);

        // Re-aplicar write_state + overlay no debe duplicar saldo ni movimientos
        store.write_state(&st.to_string());
        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_after["creditosClientes"][0]["saldo"], 70000.0);
        assert_eq!(st_after["creditosClientes"][0]["movimientos"].as_array().unwrap().len(), 2);

        // Abono posterior cuadra saldo exacto
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "REGISTRAR_ABONO_CREDITO",
            "cliente_nombre": "Marta Silva",
            "orden_id": "ord-cred-a",
            "orden_consecutivo": "OFF-C1-261220-0001",
            "fecha": "2026-12-20",
            "idempotency_key": "ab-marta-1",
            "monto": 25000.0,
            "metodo_pago": "EFECTIVO",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-cred-1",
            "cajero_nombre": "ELIANA"
        }));
        let st_final: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_final["creditosClientes"][0]["saldo"], 45000.0);
        assert_eq!(st_final["creditosClientes"][0]["total_abonos"], 25000.0);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f4_01_single_open_shift_per_caja_and_iso_hora_apertura() {
        let base_dir = std::env::temp_dir().join(format!("la_finca_f4_shift_unique_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);

        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "sesiones": [],
            "sesionesHoy": [],
            "sesionesPorCaja": {},
            "ordenes": [],
            "flujoEfectivoDetallado": []
        });
        store.write_state(&initial_state.to_string());

        let sid1 = "11111111-1111-4111-8111-111111111111";
        let sid2 = "22222222-2222-4222-8222-222222222222";

        // 1er ABRIR_TURNO_CAJA (incluso recibiendo string legado "14:35")
        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": sid1,
            "caja_id": "caja-principal-uuid",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ELIANA",
            "efectivo_inicial": 200000.0,
            "fecha": "2026-12-20",
            "hora_apertura": "14:35"
        }));
        assert_eq!(r1["success"], true);

        // 2do ABRIR_TURNO_CAJA sobre la misma caja en el mismo día con otro UUID y otra base
        let r2 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": sid2,
            "caja_id": "caja-principal-uuid",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ELIANA",
            "efectivo_inicial": 600000.0,
            "fecha": "2026-12-20"
        }));
        assert_eq!(r2["success"], true);
        assert_eq!(r2["sesion"]["id"], sid1);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let abiertas_sesiones: Vec<&serde_json::Value> = st["sesiones"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["estado"] == "ABIERTA")
            .collect();
        let abiertas_hoy: Vec<&serde_json::Value> = st["sesionesHoy"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["estado"] == "ABIERTA")
            .collect();

        assert_eq!(abiertas_sesiones.len(), 1);
        assert_eq!(abiertas_hoy.len(), 1);
        assert_eq!(abiertas_sesiones[0]["id"], sid1);
        assert_eq!(abiertas_sesiones[0]["efectivo_inicial"], 200000.0);

        let hora_ap = abiertas_sesiones[0]["hora_apertura"].as_str().unwrap_or("");
        assert!(hora_ap.contains('T'), "hora_apertura debe ser ISO-8601, recibido: {}", hora_ap);
        assert_ne!(hora_ap, "14:35");

        // Incluso tras rehidratación de nube + replay de pendingOps (write_state), mantiene 1 solo turno ABIERTA
        let cloud_with_open = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "sesiones": [{
                "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "fecha": "2026-12-20",
                "caja_id": "caja-principal-uuid",
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "ELIANA",
                "efectivo_inicial": 600000.0,
                "hora_apertura": "2026-12-20T13:00:00.000Z",
                "estado": "ABIERTA",
                "numero_turno": 1
            }],
            "sesionesHoy": [{
                "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "fecha": "2026-12-20",
                "caja_id": "caja-principal-uuid",
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "ELIANA",
                "efectivo_inicial": 600000.0,
                "hora_apertura": "2026-12-20T13:00:00.000Z",
                "estado": "ABIERTA",
                "numero_turno": 1
            }],
            "ordenes": []
        });
        store.write_state(&cloud_with_open.to_string());
        let st_replayed: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let abiertas_post_replay = st_replayed["sesionesHoy"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["estado"] == "ABIERTA")
            .count();
        assert_eq!(abiertas_post_replay, 1);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f4_01_recompute_consolidado_sesiones_and_monotonic_flujo() {
        let base_dir = std::env::temp_dir().join(format!("la_finca_f4_flujo_mono_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);

        let ses_t1 = "11111111-1111-4111-8111-000000000001";
        let ses_t2 = "22222222-2222-4222-8222-000000000002";

        // Snapshot inicial con Turno #1 ya CERRADA_PARCIAL ($190.800) y consolidadoDia viejo congelado en $21.000
        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "consolidadoDia": {
                "totalEfectivo": 21000.0,
                "totalDatafono": 0.0,
                "totalTransferencia": 0.0,
                "totalCredito": 0.0,
                "totalPropinas": 0.0,
                "totalVendido": 21000.0,
                "totalSalidas": 0.0,
                "cantidadFacturas": 1,
                "corteDepartamentosDia": []
            },
            "sesiones": [{
                "id": ses_t1,
                "fecha": "2026-12-20",
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "TURNO MAÑANA",
                "efectivo_inicial": 600000.0,
                "estado": "CERRADA_PARCIAL",
                "numero_turno": 1
            }],
            "sesionesHoy": [{
                "id": ses_t1,
                "fecha": "2026-12-20",
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "TURNO MAÑANA",
                "efectivo_inicial": 600000.0,
                "estado": "CERRADA_PARCIAL",
                "numero_turno": 1
            }],
            "flujoEfectivoDetallado": [
                { "hora": "08:00", "movimiento": "Base Inicial Turno 1", "monto": 600000.0, "efectivo_en_caja": 600000.0 },
                { "hora": "09:10", "movimiento": "Venta POS-001", "monto": 190800.0, "efectivo_en_caja": 790800.0 }
            ],
            "ordenes": [
                {
                    "id": "ord-t1-closed",
                    "consecutivo": "POS-261220-0001",
                    "fecha": "2026-12-20",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "sesion_caja_id": ses_t1,
                    "canal_venta": "SALON_MESA",
                    "estado": "FACTURADA",
                    "metodo_pago": "EFECTIVO",
                    "pago_efectivo": 190800.0,
                    "pago_datafono": 0.0,
                    "pago_transferencia": 0.0,
                    "pago_credito": 0.0,
                    "gran_total": 190800.0,
                    "items": [{ "id": "it-t1", "nombre_producto": "Bandeja", "categoria": "Platos", "cantidad": 1.0, "precio_unitario": 190800.0, "subtotal": 190800.0, "estado_comanda": "ENTREGADO" }]
                },
                {
                    "id": "ord-t2-open",
                    "consecutivo": "OFF-CP-261220-0002",
                    "fecha": "2026-12-20",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "canal_venta": "SALON_MESA",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 104000.0,
                    "gran_total": 104000.0,
                    "items": [{ "id": "it-t2", "nombre_producto": "Churrasco", "categoria": "Carnes", "cantidad": 2.0, "precio_unitario": 52000.0, "subtotal": 104000.0, "estado_comanda": "COMANDADO" }]
                }
            ],
            "creditosClientes": [{
                "cliente_nombre": "Arturo",
                "cliente_telefono": "3000000000",
                "total_cargos": 59500.0,
                "total_abonos": 0.0,
                "saldo": 59500.0,
                "movimientos": []
            }],
            "abonosCreditoHoy": []
        });
        store.write_state(&initial_state.to_string());

        // 1. Abrir Turno #2 con base $200.000
        let r_open = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": ses_t2,
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "ELIANA",
            "efectivo_inicial": 200000.0,
            "fecha": "2026-12-20",
            "hora_apertura": "2026-12-20T14:00:00-05:00"
        }));
        assert_eq!(r_open["success"], true);

        // 2. Facturar orden en Turno #2 (Mixto: $60.000 efectivo + $44.000 datáfono = $104.000)
        let r_fac = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-t2-open",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses_t2,
            "fecha": "2026-12-20",
            "metodo_pago": "MIXTO",
            "pago_efectivo": 60000.0,
            "pago_datafono": 44000.0,
            "pago_transferencia": 0.0,
            "pago_credito": 0.0,
            "pagado_at": "2026-12-20T14:10:00-05:00"
        }));
        assert_eq!(r_fac["success"], true);

        // 3. Movimiento efectivo: ENTRADA $30.000 y SALIDA $15.000
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "ENTRADA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses_t2,
            "fecha": "2026-12-20",
            "monto": 30000.0,
            "concepto": "Cambio monedas",
            "client_created_at": "2026-12-20T14:20:00-05:00"
        }));
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "SALIDA",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses_t2,
            "fecha": "2026-12-20",
            "monto": 15000.0,
            "concepto": "Hielo urgente",
            "client_created_at": "2026-12-20T14:30:00-05:00"
        }));

        // 4. Registrar Abono de cartera en EFECTIVO $25.000
        let _ = store.apply_and_queue_action(serde_json::json!({
            "action": "REGISTRAR_ABONO_CREDITO",
            "cliente_nombre": "Arturo",
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": ses_t2,
            "fecha": "2026-12-20",
            "idempotency_key": "ab-f4-arturo-1",
            "metodo_pago": "EFECTIVO",
            "monto": 25000.0,
            "client_created_at": "2026-12-20T14:40:00-05:00"
        }));

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();

        // Verificar consolidadoDia vivo ($190.800 Turno #1 + $104.000 Turno #2 = $294.800, no $21.000)
        assert_eq!(st["consolidadoDia"]["totalVendido"], 294800.0);
        assert_eq!(st["consolidadoDia"]["totalEfectivo"], 250800.0); // 190.800 + 60.000
        assert_eq!(st["consolidadoDia"]["totalDatafono"], 44000.0);
        assert_eq!(st["consolidadoDia"]["totalAbonosEfectivo"], 25000.0);
        assert_eq!(st["consolidadoDia"]["totalSalidas"], 15000.0);
        assert_eq!(st["consolidadoDia"]["cantidadFacturas"], 2);

        // Verificar sesionesHoy enriquecido por turno
        let sesiones_hoy = st["sesionesHoy"].as_array().unwrap();
        assert_eq!(sesiones_hoy.len(), 2);
        let s1 = sesiones_hoy.iter().find(|s| s["id"] == ses_t1).unwrap();
        let s2 = sesiones_hoy.iter().find(|s| s["id"] == ses_t2).unwrap();
        assert_eq!(s1["total_vendido"], 190800.0);
        assert_eq!(s2["total_vendido"], 104000.0);
        assert_eq!(s2["total_efectivo"], 60000.0);
        assert_eq!(s2["total_datafono"], 44000.0);
        assert_eq!(s2["efectivo_esperado"], 300000.0); // 200k + 60k + 30k - 15k + 25k

        // Verificar flujoEfectivoDetallado exclusivo de Turno #2 y estrictamente monotónico desde base_inicial
        let flujo = st["flujoEfectivoDetallado"].as_array().unwrap();
        assert_eq!(flujo.len(), 5);
        for row in flujo {
            assert_eq!(row["sesion_caja_id"], ses_t2);
        }
        assert_eq!(flujo[0]["monto"], 200000.0);
        assert_eq!(flujo[0]["efectivo_en_caja"], 200000.0);
        assert_eq!(flujo[1]["monto"], 60000.0);
        assert_eq!(flujo[1]["efectivo_en_caja"], 260000.0);
        assert_eq!(flujo[2]["monto"], 30000.0);
        assert_eq!(flujo[2]["efectivo_en_caja"], 290000.0);
        assert_eq!(flujo[3]["monto"], -15000.0);
        assert_eq!(flujo[3]["efectivo_en_caja"], 275000.0);
        assert_eq!(flujo[4]["monto"], 25000.0);
        assert_eq!(flujo[4]["efectivo_en_caja"], 300000.0);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_f4_02_lan_store_orders_default_zero_propina() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_f4_02_zero_tip_{}",
            now_millis()
        ));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);
        let initial = serde_json::json!({
            "lanVersion": 1,
            "ordenes": [],
            "mesas": [
                { "id": "m-1", "numero": 1, "nombre": "Mesa 1", "estado": "LIBRE" }
            ],
            "sesiones": [],
            "sesionesHoy": [],
            "pendingOps": []
        });
        store.write_state(&initial.to_string());

        let r_salon = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "ord-f4-salon",
            "canal_venta": "SALON_MESA",
            "mesa_numero": 1,
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Camila",
            "items": []
        }));
        assert_eq!(r_salon["orden"]["propina"].as_f64(), Some(0.0));

        let r_dom = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "ord-f4-dom",
            "canal_venta": "DOMICILIO",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Camila",
            "cliente_nombre": "Ana",
            "cliente_telefono": "3001234567",
            "cliente_direccion": "Calle 1 # 2-3",
            "costo_domicilio": 5000.0,
            "items": []
        }));
        assert_eq!(r_dom["orden"]["propina"].as_f64(), Some(0.0));

        let r_most = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "ord-f4-most",
            "canal_venta": "MOSTRADOR_LLEVAR",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Camila",
            "items": []
        }));
        assert_eq!(r_most["orden"]["propina"].as_f64(), Some(0.0));

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_f4_03_printable_pdf_categories_and_sanitize() {
        let expected_categories = [
            "Comprobantes_de_Pago",
            "Abonos",
            "Cortes",
            "Cierres_y_Tickets",
            "Comandas",
            "Precuentas",
        ];

        for cat in expected_categories {
            assert_eq!(sanitize_fs_segment(cat), cat);
            assert_eq!(resolve_printable_pdf_subdir(cat), cat);
        }

        assert_eq!(resolve_printable_pdf_subdir(""), "Cierres_y_Tickets");
        assert_eq!(resolve_printable_pdf_subdir("   "), "Cierres_y_Tickets");
        assert_eq!(
            sanitize_fs_segment("Comprobantes/de:Pago*"),
            "Comprobantes_de_Pago_"
        );

        let root = std::path::PathBuf::from("Impresiones_POS");
        let fecha = sanitize_fs_segment("2026-12-20");
        for cat in expected_categories {
            let resolved = root.join(&fecha).join(resolve_printable_pdf_subdir(cat));
            assert_eq!(
                resolved,
                std::path::PathBuf::from(format!("Impresiones_POS/2026-12-20/{}", cat))
            );
        }
    }

    #[test]
    fn wp_f4_04_clientes_crud_uuid_duplicate_and_saldo_guard() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_f4_04_clientes_{}_{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        let db = local_db::LocalPosDb::open(base_dir.join("eliana_pos_local.db")).expect("open sqlite");
        let store = LanStore::new(base_dir.join("lan_state.json"), Some(db.clone()));

        let initial_snap = serde_json::json!({
            "mesas": [],
            "ordenes": [],
            "productos": [],
            "clientes": [{
                "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "nombre": "Arturo Histórico",
                "telefono": "3001112233",
                "telefono_normalizado": "3001112233",
                "direccion": "Calle 1",
                "notas": "",
                "activo": true
            }],
            "creditosClientes": [{
                "cliente_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "cliente_nombre": "Arturo Histórico",
                "cliente_telefono": "3001112233",
                "saldo": 59500.0,
                "total_cargos": 59500.0,
                "total_abonos": 0.0,
                "movimientos": []
            }],
            "pendingOps": [],
            "idMap": {},
            "lanVersion": 1
        });
        store.write_state(&initial_snap.to_string());

        // 1. CREAR_CLIENTE_POS offline con UUID v4 actualiza root["clientes"] y SQLite local_clientes
        let new_uuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        let res_create = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_CLIENTE_POS",
            "id": new_uuid,
            "nombre": "María Offline",
            "telefono": "(310) 555-7788",
            "direccion": "Cra 15 #20-30",
            "notas": "Portería azul"
        }));
        assert_eq!(res_create["success"], true);
        assert_eq!(res_create["cliente"]["id"].as_str(), Some(new_uuid));
        assert_eq!(res_create["cliente"]["telefono_normalizado"].as_str(), Some("3105557788"));

        let local_rows = db.list_local_clientes();
        assert!(local_rows.iter().any(|c| c["id"].as_str() == Some(new_uuid)));

        // Intentar crear otro con el mismo teléfono normalizado falla con DUPLICATE_PHONE
        let res_dup = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_CLIENTE_POS",
            "nombre": "Otra María",
            "telefono": "3105557788"
        }));
        assert_eq!(res_dup["success"], false);
        assert_eq!(res_dup["code"].as_str(), Some("DUPLICATE_PHONE"));

        // Bloqueo COMANDERO_FORBIDDEN
        let res_cmd = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_CLIENTE_POS",
            "rol_terminal": "COMANDERO",
            "nombre": "No Permitido",
            "telefono": "3209998877"
        }));
        assert_eq!(res_cmd["success"], false);
        assert_eq!(res_cmd["code"].as_str(), Some("COMANDERO_FORBIDDEN"));

        // 2. ACTUALIZAR_CLIENTE_POS offline y sobrevive a write_state + apply_pending_overlay
        let res_upd = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_CLIENTE_POS",
            "id": new_uuid,
            "nombre": "María Editada",
            "telefono": "310 555 7788",
            "direccion": "Nueva Dirección 99",
            "notas": "Casa esquina"
        }));
        assert_eq!(res_upd["success"], true);
        assert_eq!(res_upd["cliente"]["nombre"].as_str(), Some("María Editada"));

        // Simular snapshot nube viejo que aún no incluye a María Offline
        store.write_state(&initial_snap.to_string());
        let after_overlay: serde_json::Value =
            serde_json::from_str(&store.read_state()).expect("parse state");
        let maria_after = after_overlay["clientes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"].as_str() == Some(new_uuid))
            .expect("maria debe sobrevivir overlay");
        assert_eq!(maria_after["nombre"].as_str(), Some("María Editada"));
        assert_eq!(maria_after["direccion"].as_str(), Some("Nueva Dirección 99"));

        // 3. ELIMINAR_CLIENTE_POS rechazado si saldo > 0 y permitido cuando saldo == 0
        let res_del_blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "ELIMINAR_CLIENTE_POS",
            "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        }));
        assert_eq!(res_del_blocked["success"], false);
        assert_eq!(res_del_blocked["code"].as_str(), Some("PENDING_CREDIT_BALANCE"));

        let res_del_ok = store.apply_and_queue_action(serde_json::json!({
            "action": "ELIMINAR_CLIENTE_POS",
            "id": new_uuid
        }));
        assert_eq!(res_del_ok["success"], true);

        let final_state: serde_json::Value =
            serde_json::from_str(&store.read_state()).expect("parse final state");
        assert!(final_state["clientes"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["id"].as_str() != Some(new_uuid)));

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_wp_f4_06_strict_credit_client_and_offline_create_then_invoice() {
        let base_dir = std::env::temp_dir().join(format!("la_finca_f4_06_strict_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);

        let inactive_id = "99999999-9999-4999-8999-999999999999";
        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "sesiones": [{
                "id": "ses-f406-1",
                "caja_nombre": "Caja 1",
                "estado": "ABIERTA",
                "efectivo_inicial": 50000.0
            }],
            "sesionActiva": {
                "id": "ses-f406-1",
                "caja_nombre": "Caja 1",
                "estado": "ABIERTA",
                "efectivo_inicial": 50000.0
            },
            "clientes": [{
                "id": inactive_id,
                "nombre": "Cliente Inactivo",
                "telefono": "3000000000",
                "activo": false
            }],
            "ordenes": [
                {
                    "id": "ord-f406-1",
                    "consecutivo": "OFF-C1-261220-0010",
                    "fecha": "2026-12-20",
                    "caja_nombre": "Caja 1",
                    "canal_venta": "MOSTRADOR_LLEVAR",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 30000.0,
                    "gran_total": 30000.0,
                    "items": [{ "id": "it1", "nombre_producto": "Almuerzo", "cantidad": 1.0, "precio_unitario": 30000.0, "subtotal": 30000.0, "estado_comanda": "PENDIENTE" }]
                },
                {
                    "id": "ord-f406-2",
                    "consecutivo": "OFF-C1-261220-0011",
                    "fecha": "2026-12-20",
                    "caja_nombre": "Caja 1",
                    "canal_venta": "MOSTRADOR_LLEVAR",
                    "estado": "ABIERTA",
                    "subtotal_bruto": 50000.0,
                    "gran_total": 50000.0,
                    "items": [{ "id": "it2", "nombre_producto": "Parrillada", "cantidad": 1.0, "precio_unitario": 50000.0, "subtotal": 50000.0, "estado_comanda": "PENDIENTE" }]
                }
            ],
            "creditosClientes": []
        });
        store.write_state(&initial_state.to_string());

        // 1a. Rechaza texto libre sin cliente_id
        let r_free = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f406-1",
            "metodo_pago": "CREDITO",
            "pago_credito": 30000.0,
            "cliente_nombre": "Cliente Inventado",
            "caja_nombre": "Caja 1"
        }));
        assert_eq!(r_free["success"], false);
        assert_eq!(r_free["code"], "CREDIT_REGISTERED_CLIENT_REQUIRED");

        // 1b. Rechaza cliente_id inexistente
        let r_missing = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f406-1",
            "metodo_pago": "CREDITO",
            "pago_credito": 30000.0,
            "cliente_id": "88888888-8888-4888-8888-888888888888",
            "cliente_nombre": "Fantasma",
            "caja_nombre": "Caja 1"
        }));
        assert_eq!(r_missing["success"], false);
        assert_eq!(r_missing["code"], "CREDIT_REGISTERED_CLIENT_REQUIRED");

        // 1c. Rechaza cliente inactivo
        let r_inactive = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f406-1",
            "metodo_pago": "CREDITO",
            "pago_credito": 30000.0,
            "cliente_id": inactive_id,
            "cliente_nombre": "Cliente Inactivo",
            "caja_nombre": "Caja 1"
        }));
        assert_eq!(r_inactive["success"], false);
        assert_eq!(r_inactive["code"], "CREDIT_REGISTERED_CLIENT_REQUIRED");

        // Verifica que ninguna op inválida fue encolada
        let pend_val: serde_json::Value =
            serde_json::from_str(&store.read_pending_ops()).unwrap();
        let pend_len = pend_val
            .get("ops")
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or_else(|| pend_val.as_array().map(|a| a.len()).unwrap_or(0));
        assert_eq!(pend_len, 0);

        // 2. Flujo completo offline: CREAR_CLIENTE_POS -> FACTURAR_ORDEN (CREDITO y MIXTO)
        let new_cli_id = "77777777-7777-4777-8777-777777777777";
        let r_cli = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_CLIENTE_POS",
            "id": new_cli_id,
            "nombre": "Carlos Offline",
            "telefono": "3157778899",
            "direccion": "Calle 10 #20-30"
        }));
        assert_eq!(r_cli["success"], true);

        let r_ok1 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f406-1",
            "metodo_pago": "CREDITO",
            "pago_credito": 30000.0,
            "cliente_id": new_cli_id,
            "cliente_nombre": "Nombre Editado Libre",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-f406-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r_ok1["success"], true);

        let r_ok2 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f406-2",
            "metodo_pago": "MIXTO",
            "pago_efectivo": 20000.0,
            "pago_credito": 30000.0,
            "cliente_id": new_cli_id,
            "cliente_nombre": "Carlos Offline",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-f406-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r_ok2["success"], true);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st["creditosClientes"].as_array().unwrap().len(), 1);
        assert_eq!(st["creditosClientes"][0]["cliente_id"], new_cli_id);
        assert_eq!(st["creditosClientes"][0]["cliente_nombre"], "Carlos Offline");
        assert_eq!(st["creditosClientes"][0]["cliente_telefono"], "3157778899");
        assert_eq!(st["creditosClientes"][0]["saldo"], 60000.0);

        // Sobrevive a write_state + apply_pending_overlay desde snapshot viejo
        store.write_state(&initial_state.to_string());
        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let entry = st_after["creditosClientes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["cliente_id"].as_str() == Some(new_cli_id))
            .expect("debe sobrevivir overlay enlazado por cliente_id");
        assert_eq!(entry["saldo"], 60000.0);
        assert_eq!(entry["cliente_nombre"], "Carlos Offline");
        assert_eq!(entry["movimientos"].as_array().unwrap().len(), 2);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_f4_07_offline_cliente_credito_abono_mixto_cliente_id() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_f4_07_abono_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        std::fs::create_dir_all(&base_dir).unwrap();
        let store = LanStore::new(base_dir.join("lan.json"), None);

        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "mesas": [],
            "clientes": [],
            "sesiones": [{
                "id": "ses-f407-1",
                "fecha": "2026-12-20",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "ELIANA",
                "numero_turno": 1,
                "efectivo_inicial": 100000.0,
                "hora_apertura": "2026-12-20T12:00:00.000Z",
                "estado": "ABIERTA"
            }],
            "ordenes": [{
                "id": "ord-f407-1",
                "consecutivo": "OFF-C1-261220-001",
                "fecha": "2026-12-20",
                "canal_venta": "MOSTRADOR_LLEVAR",
                "estado": "ABIERTA",
                "gran_total": 90000.0,
                "subtotal_bruto": 90000.0,
                "items": []
            }],
            "creditosClientes": [],
            "abonosCreditoHoy": [],
            "abonosEfectivoHoy": 0.0,
            "abonosDatafonoHoy": 0.0,
            "abonosTransferenciaHoy": 0.0
        });
        store.write_state(&initial_state.to_string());

        // 1. Crear cliente offline con UUID v4
        let cli_id = "88888888-8888-4888-8888-888888888888";
        let r_cli = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_CLIENTE_POS",
            "id": cli_id,
            "nombre": "Lucía Cartera Offline",
            "telefono": "3124445566"
        }));
        assert_eq!(r_cli["success"], true);

        // 2. Facturar orden a CREDITO con cliente_id
        let r_fact = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-f407-1",
            "metodo_pago": "CREDITO",
            "pago_credito": 90000.0,
            "cliente_id": cli_id,
            "cliente_nombre": "Lucía Cartera Offline",
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-f407-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r_fact["success"], true);

        // 3. Registrar abono MIXTO con cliente_id (y nombre intencionalmente distinto para probar match prioritario por cliente_id)
        let r_ab = store.apply_and_queue_action(serde_json::json!({
            "action": "REGISTRAR_ABONO_CREDITO",
            "cliente_id": cli_id,
            "cliente_nombre": "Alias Desactualizado",
            "cliente_telefono": "",
            "orden_id": "ord-f407-1",
            "orden_consecutivo": "OFF-C1-261220-001",
            "idempotency_key": "abono-f407-mix-1",
            "metodo_pago": "MIXTO",
            "pagos_abono": [
                { "metodo_pago": "EFECTIVO", "monto": 20000.0 },
                { "metodo_pago": "DATAFONO", "monto": 15000.0 },
                { "metodo_pago": "TRANSFERENCIA", "monto": 25000.0 }
            ],
            "caja_nombre": "Caja 1",
            "sesion_caja_id": "ses-f407-1",
            "cajero_nombre": "ELIANA"
        }));
        assert_eq!(r_ab["success"], true);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st["abonosEfectivoHoy"].as_f64(), Some(20000.0));
        assert_eq!(st["abonosDatafonoHoy"].as_f64(), Some(15000.0));
        assert_eq!(st["abonosTransferenciaHoy"].as_f64(), Some(25000.0));
        assert_eq!(st["creditosClientes"][0]["cliente_id"], cli_id);
        assert_eq!(st["creditosClientes"][0]["saldo"].as_f64(), Some(30000.0));
        assert_eq!(st["creditosClientes"][0]["total_abonos"].as_f64(), Some(60000.0));
        assert!(st["abonosCreditoHoy"]
            .as_array()
            .unwrap()
            .iter()
            .all(|m| m["cliente_id"].as_str() == Some(cli_id)));

        // 4. Sobrevive write_state + apply_pending_overlay desde snapshot viejo
        store.write_state(&initial_state.to_string());
        let st_after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        assert_eq!(st_after["abonosEfectivoHoy"].as_f64(), Some(20000.0));
        assert_eq!(st_after["abonosDatafonoHoy"].as_f64(), Some(15000.0));
        assert_eq!(st_after["abonosTransferenciaHoy"].as_f64(), Some(25000.0));
        let entry = st_after["creditosClientes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["cliente_id"].as_str() == Some(cli_id))
            .expect("debe encontrar cliente por cliente_id tras overlay");
        assert_eq!(entry["saldo"].as_f64(), Some(30000.0));
        assert_eq!(entry["total_abonos"].as_f64(), Some(60000.0));
        assert_eq!(
            st_after["abonosCreditoHoy"].as_array().unwrap().len(),
            3
        );
        assert!(st_after["abonosCreditoHoy"]
            .as_array()
            .unwrap()
            .iter()
            .all(|m| m["cliente_id"].as_str() == Some(cli_id)));

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_res_01_local_insumos_write_state_live_and_lite_mode() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_res_01_insumos_{}_{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        let db = local_db::LocalPosDb::open(base_dir.join("eliana_pos_local.db")).expect("open sqlite");
        let store = LanStore::new(base_dir.join("lan_state.json"), Some(db.clone()));

        let full_snap = serde_json::json!({
            "scope": "full",
            "mesas": [],
            "ordenes": [],
            "productos": [],
            "insumos": [{
                "id": "11111111-1111-4111-8111-111111111111",
                "codigo": "INS-001",
                "nombre": "Tomate Chonto",
                "nombre_normalizado": "tomate chonto",
                "categoria": "Verduras",
                "unidad_medida": "Kg",
                "costo_unitario_base": 4500.0,
                "activo": true
            }],
            "subcategoriasPos": [{
                "subcategoria_id": "sub-1",
                "subcategoria_nombre": "Verduras y Hortalizas",
                "visible_en_pos": true
            }],
            "categoriasContables": [{
                "id": "cat-1",
                "nombre": "Insumos Cocina",
                "activa": true,
                "aplica_pos_caja_menor": true
            }],
            "conceptosGastoRecientes": ["Compra tomate"],
            "categoriasGastoRecientes": ["Verduras"],
            "movimientosEfectivoTurno": [{
                "id": "mov-seed-1",
                "fecha": "2026-12-20",
                "caja_nombre": "Caja 1",
                "tipo": "SALIDA",
                "movimiento": "Salida RC-00010",
                "monto": -15000.0
            }],
            "pendingOps": [],
            "idMap": {},
            "lanVersion": 1
        });
        store.write_state(&full_snap.to_string());

        // 1. Persistencia en SQLite local_insumos
        let local_ins = db.list_local_insumos();
        assert_eq!(local_ins.len(), 1);
        assert_eq!(local_ins[0]["nombre"].as_str(), Some("Tomate Chonto"));

        // 2. Preservación de las 5 claves F8 tras write_state(scope=live)
        let live_snap = serde_json::json!({
            "scope": "live",
            "mesas": [],
            "ordenes": []
        });
        store.write_state(&live_snap.to_string());

        let full_read: serde_json::Value =
            serde_json::from_str(&store.read_state_for_caja_id_opts_since(None, None, false, None))
                .unwrap();
        assert_eq!(full_read["insumos"].as_array().unwrap().len(), 1);
        assert_eq!(full_read["subcategoriasPos"].as_array().unwrap().len(), 1);
        assert_eq!(full_read["categoriasContables"].as_array().unwrap().len(), 1);
        assert_eq!(full_read["conceptosGastoRecientes"].as_array().unwrap().len(), 1);
        assert_eq!(full_read["categoriasGastoRecientes"].as_array().unwrap().len(), 1);

        // 3. Filtrado en lite_mode=true para comanderas livianas
        let lite_read: serde_json::Value =
            serde_json::from_str(&store.read_state_for_caja_id_opts_since(None, None, true, None))
                .unwrap();
        for k in [
            "insumos",
            "subcategoriasPos",
            "categoriasContables",
            "conceptosGastoRecientes",
            "categoriasGastoRecientes",
        ] {
            assert!(lite_read.get(k).is_none(), "clave {} debe excluirse en lite_mode", k);
        }

        // 4. Respaldo en arranque en frío desde local_insumos si kv_snapshot no trae insumos
        let empty_ins_snap = serde_json::json!({ "mesas": [], "ordenes": [], "lanVersion": 5 });
        let cold_db_path = base_dir.join("cold_fallback.db");
        let cold_db = local_db::LocalPosDb::open(cold_db_path).expect("open cold sqlite");
        cold_db.save_snapshot_and_index(&full_snap.to_string());
        let mut without_ins = empty_ins_snap;
        without_ins.as_object_mut().unwrap().remove("insumos");
        cold_db.save_snapshot_and_index(&without_ins.to_string());
        let cold_store = LanStore::new(base_dir.join("cold_lan.json"), Some(cold_db));
        let cold_state: serde_json::Value = serde_json::from_str(&cold_store.read_state()).unwrap();
        assert_eq!(cold_state["insumos"].as_array().unwrap().len(), 1);

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_res_01_crear_insumo_rapido_and_movimiento_efectivo_parity() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_res_01_actions_{}_{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        let db = local_db::LocalPosDb::open(base_dir.join("eliana_pos_local.db")).expect("open sqlite");
        let store = LanStore::new(base_dir.join("lan_state.json"), Some(db.clone()));

        let seed = serde_json::json!({
            "fecha": "2026-12-20",
            "mesas": [],
            "ordenes": [],
            "insumos": [],
            "sesiones": [{
                "id": "ses-res01-1",
                "fecha": "2026-12-20",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "ELIANA",
                "efectivo_inicial": 200000.0,
                "estado": "ABIERTA",
                "numero_turno": 1
            }],
            "sesionActiva": {
                "id": "ses-res01-1",
                "fecha": "2026-12-20",
                "caja_nombre": "Caja 1",
                "cajero_nombre": "ELIANA",
                "efectivo_inicial": 200000.0,
                "estado": "ABIERTA",
                "numero_turno": 1
            },
            "pendingOps": [],
            "idMap": {},
            "lanVersion": 1
        });
        store.write_state(&seed.to_string());

        // 1. Bloqueo COMANDERO_FORBIDDEN
        let blocked = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_INSUMO_RAPIDO_POS",
            "rol_terminal": "COMANDERO",
            "nombre": "Limón Tahití"
        }));
        assert_eq!(blocked["success"], false);
        assert_eq!(blocked["code"].as_str(), Some("COMANDERO_FORBIDDEN"));

        // 2. Creación offline respetando UUID v4
        let ins_uuid = "22222222-2222-4222-8222-222222222222";
        let created = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_INSUMO_RAPIDO_POS",
            "id": ins_uuid,
            "nombre": "Limón Tahití",
            "unidad_medida": "Kg",
            "categoria": "Frutas y Verduras",
            "costo_unitario_kg": 6000
        }));
        assert_eq!(created["success"], true);
        assert_eq!(created["insumo"]["id"].as_str(), Some(ins_uuid));
        assert_eq!(db.list_local_insumos().len(), 1);

        // 3. Deduplicación por nombre normalizado (sin tildes ni mayúsculas)
        let dedup = store.apply_and_queue_action(serde_json::json!({
            "action": "CREAR_INSUMO_RAPIDO_POS",
            "id": "33333333-3333-4333-8333-333333333333",
            "nombre": "  LIMON   TAHITI  ",
            "unidad_medida": "Kg"
        }));
        assert_eq!(dedup["success"], true);
        assert_eq!(dedup["insumo"]["id"].as_str(), Some(ins_uuid));
        assert_eq!(db.list_local_insumos().len(), 1);

        // 4. MOVIMIENTO_EFECTIVO_CAJA multi-ítem devuelve itemsDetalle, cantidad, unidadMedida, costoUnitario y propaga RC-OFF-...
        let sal = store.apply_and_queue_action(serde_json::json!({
            "action": "MOVIMIENTO_EFECTIVO_CAJA",
            "tipo": "SALIDA",
            "fecha": "2026-12-20",
            "caja_nombre": "Caja 1",
            "cajero_nombre": "ELIANA",
            "clasificacion": "Costo / Insumo",
            "categoria": "Frutas y Verduras",
            "concepto": "Compra plaza",
            "monto": 25000,
            "items_detalle": [
                {
                    "concepto": "Limón Tahití",
                    "insumo_id": ins_uuid,
                    "cantidad": 2.0,
                    "unidad_medida": "Kg",
                    "valor_unitario": 6000,
                    "subtotal": 12000,
                    "presentacion_compra": "BULTO",
                    "unidades_por_presentacion": 10
                },
                {
                    "concepto": "Cebolla Larga",
                    "insumo_id": null,
                    "cantidad": 1.0,
                    "unidad_medida": "Atado",
                    "valor_unitario": 13000,
                    "subtotal": 13000
                }
            ]
        }));
        assert_eq!(sal["success"], true);
        let recibo = &sal["recibo"];
        let rc_off = recibo["consecutivo"].as_str().unwrap();
        assert!(rc_off.starts_with("RC-OFF-261220-"));
        assert_eq!(recibo["cantidad"].as_f64(), Some(3.0));
        assert_eq!(recibo["unidadMedida"].as_str(), Some("Varios"));
        assert!(recibo["costoUnitario"].is_null());
        assert_eq!(recibo["itemsDetalle"].as_array().unwrap().len(), 2);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let queued_sal = st["pendingOps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|op| op["action"].as_str() == Some("MOVIMIENTO_EFECTIVO_CAJA"))
            .expect("debe encolar MOVIMIENTO_EFECTIVO_CAJA");
        assert_eq!(queued_sal["consecutivo_offline"].as_str(), Some(rc_off));

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_res_02_actualizar_estado_cocina_offline_and_overlay() {
        let base_dir = std::env::temp_dir().join(format!("eliana_wp_res_02_{}", now_millis()));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("lan_state.json"), None);
        let initial_state = serde_json::json!({
            "success": true,
            "fecha": "2026-12-20",
            "ordenes": [
                {
                    "id": "ord-kds-1",
                    "consecutivo": "TK-100",
                    "estado": "ABIERTA",
                    "estado_cocina": "NUEVO",
                    "items": [
                        { "id": "it-1", "estado_comanda": "COMANDADO", "estado_kds": "NUEVO" },
                        { "id": "it-2", "estado_comanda": "PENDIENTE", "estado_kds": "NUEVO" }
                    ]
                }
            ]
        });
        store.write_state(&initial_state.to_string());

        // 1) apply_and_queue_action
        let res = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_ESTADO_COCINA",
            "orden_id": "ord-kds-1",
            "estado_cocina": "preparando"
        }));
        assert_eq!(res["success"], true);

        let st: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ord = st["ordenes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["id"] == "ord-kds-1")
            .unwrap();
        assert_eq!(ord["estado_cocina"].as_str(), Some("PREPARANDO"));
        let items = ord["items"].as_array().unwrap();
        assert_eq!(items[0]["estado_kds"].as_str(), Some("PREPARANDO"));
        assert_eq!(items[1]["estado_kds"].as_str(), Some("NUEVO"));

        // 2) apply_pending_overlay al re-sincronizar snapshot remoto más viejo
        let mut fresh_remote = initial_state.clone();
        let pending_op = serde_json::json!({
            "action": "ACTUALIZAR_ESTADO_COCINA",
            "orden_id": "ord-kds-1",
            "estado_cocina": "LISTO"
        });
        let id_map = serde_json::Map::new();
        let deleted_items = std::collections::HashSet::new();
        let deleted_groups = std::collections::HashSet::new();
        LanStore::apply_pending_overlay(
            &mut fresh_remote,
            &pending_op,
            &id_map,
            &deleted_items,
            &deleted_groups,
        );
        let ord_after = &fresh_remote["ordenes"][0];
        assert_eq!(ord_after["estado_cocina"].as_str(), Some("LISTO"));
        assert_eq!(ord_after["items"][0]["estado_kds"].as_str(), Some("LISTO"));
        assert_eq!(ord_after["items"][1]["estado_kds"].as_str(), Some("NUEVO"));

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn wp_sync_03_sanitize_outbound_desktop_url() {
        assert_eq!(
            sanitize_outbound_desktop_url("http://0.0.0.0:3000/admin-pos").unwrap(),
            "http://localhost:3000/admin-pos"
        );
        assert_eq!(
            sanitize_outbound_desktop_url("http://0.0.0.0:3000/api/auth/sso?token=abc&next=%2Fadmin-pos").unwrap(),
            "http://localhost:3000/api/auth/sso?token=abc&next=%2Fadmin-pos"
        );
        assert_eq!(
            sanitize_outbound_desktop_url("http://[::]:3000/cocina").unwrap(),
            "http://localhost:3000/cocina"
        );
        assert_eq!(
            sanitize_outbound_desktop_url("https://eliana-pos.vercel.app/admin-pos?tab=1").unwrap(),
            "https://eliana-pos.vercel.app/admin-pos?tab=1"
        );
        assert!(sanitize_outbound_desktop_url("not-a-valid-url").is_err());
    }

    #[test]
    fn wp_auto_01_sort_pending_ops_numeric_seq_and_queued_at() {
        let mut ops = vec![
            serde_json::json!({ "op_id": "op-166", "seq": 166, "queuedAt": 1700000166u64 }),
            serde_json::json!({ "op_id": "op-2", "seq": 2, "queuedAt": 1700000002u64 }),
            serde_json::json!({ "op_id": "op-10", "seq": 10, "queuedAt": 1700000010u64 }),
        ];
        sort_pending_ops_by_seq_and_queued_at(&mut ops);
        let ids: Vec<&str> = ops
            .iter()
            .filter_map(|o| o.get("op_id").and_then(|v| v.as_str()))
            .collect();
        assert_eq!(ids, vec!["op-2", "op-10", "op-166"]);

        // Fallback numérico por queuedAt: u64 (nunca lexicográfico / nulo por as_str())
        let mut no_seq_ops = vec![
            serde_json::json!({ "op_id": "q-1000", "queuedAt": 1000u64 }),
            serde_json::json!({ "op_id": "q-99", "queuedAt": 99u64 }),
            serde_json::json!({ "op_id": "q-500", "queuedAt": 500u64 }),
        ];
        sort_pending_ops_by_seq_and_queued_at(&mut no_seq_ops);
        let q_ids: Vec<&str> = no_seq_ops
            .iter()
            .filter_map(|o| o.get("op_id").and_then(|v| v.as_str()))
            .collect();
        assert_eq!(q_ids, vec!["q-99", "q-500", "q-1000"]);
    }

    #[test]
    fn wp_auto_02_auto_requeue_quarantine_for_version_once_and_sorted() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_wp_auto_02_requeue_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&base_dir);
        std::fs::create_dir_all(&base_dir).expect("mkdir");
        let db_path = base_dir.join("eliana_pos_local.db");
        let state_path = base_dir.join("lan_state.json");

        let op1_payload = serde_json::json!({
            "op_id": "op-h-1",
            "seq": 10,
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "11111111-1111-4111-8111-111111111111"
        });
        let op2_payload = serde_json::json!({
            "op_id": "op-h-2",
            "seq": 2,
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": "22222222-2222-4222-8222-222222222222"
        });

        let seed_state = serde_json::json!({
            "lanVersion": 1,
            "pendingOps": [],
            "quarantinedOps": [
                { "op_id": "op-h-1", "payload": op1_payload },
                { "op_id": "op-h-2", "payload": op2_payload }
            ]
        })
        .to_string();
        std::fs::write(&state_path, &seed_state).expect("write seed state");

        {
            let db = local_db::LocalPosDb::open(db_path.clone()).expect("open db 1");
            db.save_snapshot_and_index(&seed_state);
            db.enqueue_outbox("op-h-1", "idemp-h-1", "ABRIR_O_AGREGAR_ORDEN", &op1_payload.to_string());
            db.enqueue_outbox("op-h-2", "idemp-h-2", "ABRIR_TURNO_CAJA", &op2_payload.to_string());
            assert!(db.quarantine_outbox_op("op-h-1", None, "HTTP 422", Some(422)));
            assert!(db.quarantine_outbox_op("op-h-2", None, "HTTP 403", Some(403)));
            assert_eq!(db.get_quarantined_ops().len(), 2);
            assert_eq!(db.get_status().pending_outbox_count, 0);

            // Primer arranque de LanStore::new con wp_auto_v1: reincorpora ambas y ordena por seq
            let store = LanStore::new(state_path.clone(), Some(db));
            let raw = store.read_raw_cached();
            let root: serde_json::Value = serde_json::from_str(&raw).expect("parse root");
            assert_eq!(root["quarantinedOps"].as_array().map(|a| a.len()).unwrap_or(99), 0);
            let pending = root["pendingOps"].as_array().expect("pendingOps array");
            assert_eq!(pending.len(), 2);
            assert_eq!(pending[0]["op_id"].as_str(), Some("op-h-2"));
            assert_eq!(pending[1]["op_id"].as_str(), Some("op-h-1"));

            let db_ref = store.local_db.as_ref().unwrap();
            assert_eq!(db_ref.get_quarantined_ops().len(), 0);
            assert_eq!(db_ref.get_status().pending_outbox_count, 2);

            // Si vuelve a caer en cuarentena bajo la misma versión, el segundo arranque NO la reencola
            assert!(db_ref.quarantine_outbox_op("op-h-1", None, "HTTP 422 repeat", Some(422)));
            assert_eq!(db_ref.auto_requeue_quarantine_for_version("wp_auto_v1"), 0);
            assert_eq!(db_ref.get_quarantined_ops().len(), 1);
        }

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_verify_admin_against_operarios() {
        assert_eq!(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );

        let (st_empty, body_empty) = verify_admin_against_operarios(&[], "1234", None);
        assert_eq!(st_empty, "503 Service Unavailable");
        assert_eq!(body_empty["code"], "NO_CONNECTION");

        let operarios = vec![
            serde_json::json!({
                "id": "u-admin",
                "username": "eliana",
                "nombre_cajero": "Eliana Admin",
                "rol_sistema": "ADMIN",
                "is_admin_authorizer": true,
                "pin_hash": sha256_hex("pospin:u-admin:4321"),
                "pass_hash": sha256_hex("pospass:u-admin:AdminClave#1")
            }),
            serde_json::json!({
                "id": "u-mesero",
                "username": "carlos",
                "nombre_cajero": "Carlos Mesero",
                "rol_sistema": "OPERATIVO_POS",
                "is_admin_authorizer": false,
                "pin_hash": sha256_hex("pospin:u-mesero:1111"),
                "pass_hash": sha256_hex("pospass:u-mesero:MeseroClave")
            }),
        ];

        let (st_pin, body_pin) = verify_admin_against_operarios(&operarios, "4321", None);
        assert_eq!(st_pin, "200 OK");
        assert_eq!(body_pin["ok"], true);
        assert_eq!(body_pin["code"], "OK");
        assert_eq!(body_pin["authorizerName"], "Eliana Admin");

        let (st_pass, body_pass) = verify_admin_against_operarios(&operarios, "AdminClave#1", None);
        assert_eq!(st_pass, "200 OK");
        assert_eq!(body_pass["ok"], true);
        assert_eq!(body_pass["code"], "OK");

        let (st_waiter, body_waiter) = verify_admin_against_operarios(&operarios, "1111", None);
        assert_eq!(st_waiter, "403 Forbidden");
        assert_eq!(body_waiter["ok"], false);
        assert_eq!(body_waiter["code"], "INSUFFICIENT_PERMISSIONS");

        let (st_bad, body_bad) = verify_admin_against_operarios(&operarios, "9999", None);
        assert_eq!(st_bad, "401 Unauthorized");
        assert_eq!(body_bad["ok"], false);
        assert_eq!(body_bad["code"], "INVALID_CREDENTIALS");
    }

    #[test]
    fn test_verify_waiter_pin_against_operarios() {
        let operarios = vec![
            serde_json::json!({
                "id": "u-mesera-1",
                "username": "ana",
                "nombre_cajero": "Ana Servicio",
                "acceso_comandas": true,
                "acceso_admin_total": false,
                "es_domiciliario": false,
                "pin_hash": sha256_hex("pospin:u-mesera-1:4829")
            }),
            serde_json::json!({
                "id": "u-dup-1",
                "username": "luis",
                "nombre_cajero": "Luis Duplicado",
                "acceso_comandas": true,
                "acceso_admin_total": false,
                "es_domiciliario": false,
                "pin_hash": sha256_hex("pospin:u-dup-1:7391")
            }),
            serde_json::json!({
                "id": "u-dup-2",
                "username": "marta",
                "nombre_cajero": "Marta Duplicada",
                "acceso_comandas": true,
                "acceso_admin_total": false,
                "es_domiciliario": false,
                "pin_hash": sha256_hex("pospin:u-dup-2:7391")
            }),
            serde_json::json!({
                "id": "u-domi",
                "username": "pedro",
                "nombre_cajero": "Pedro Domi",
                "acceso_comandas": true,
                "acceso_admin_total": false,
                "es_domiciliario": true,
                "pin_hash": sha256_hex("pospin:u-domi:6152")
            }),
            serde_json::json!({
                "id": "u-sin-perm",
                "username": "jorge",
                "nombre_cajero": "Jorge Vigilante",
                "acceso_comandas": false,
                "acceso_admin_total": false,
                "es_domiciliario": false,
                "pin_hash": sha256_hex("pospin:u-sin-perm:5048")
            }),
        ];

        // 1. Login exitoso único
        let (st_ok, body_ok) = verify_waiter_pin_against_operarios(&operarios, "4829");
        assert_eq!(st_ok, "200 OK");
        assert_eq!(body_ok["ok"], true);
        assert_eq!(body_ok["waiter"]["id"], "u-mesera-1");
        assert!(body_ok["waiter"].get("pos_pin").is_none());

        // 2. PIN incorrecto
        let (st_bad, body_bad) = verify_waiter_pin_against_operarios(&operarios, "9999");
        assert_eq!(st_bad, "401 Unauthorized");
        assert_eq!(body_bad["ok"], false);
        assert_eq!(body_bad["code"], "INVALID_PIN");

        // 3. Colisión heredada (AMBIGUOUS_PIN)
        let (st_amb, body_amb) = verify_waiter_pin_against_operarios(&operarios, "7391");
        assert_eq!(st_amb, "409 Conflict");
        assert_eq!(body_amb["ok"], false);
        assert_eq!(body_amb["code"], "AMBIGUOUS_PIN");

        // 4. Operario domiciliario y sin permisos (INSUFFICIENT_PERMISSIONS)
        let (st_domi, body_domi) = verify_waiter_pin_against_operarios(&operarios, "6152");
        assert_eq!(st_domi, "403 Forbidden");
        assert_eq!(body_domi["ok"], false);
        assert_eq!(body_domi["code"], "INSUFFICIENT_PERMISSIONS");

        let (st_noperm, body_noperm) = verify_waiter_pin_against_operarios(&operarios, "5048");
        assert_eq!(st_noperm, "403 Forbidden");
        assert_eq!(body_noperm["ok"], false);
        assert_eq!(body_noperm["code"], "INSUFFICIENT_PERMISSIONS");
    }

    #[test]
    fn test_apply_peripherals_update_and_dirty_sync_protection() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_lan_periph_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::create_dir_all(&base_dir);
        let store = LanStore::new(base_dir.join("eliana_pos_lan_state.json"), None);

        let initial_cloud = serde_json::json!({
            "lanVersion": 1,
            "cajasCatalogo": [
                {
                    "id": "caja-1",
                    "nombre": "CAJA PRINCIPAL",
                    "es_principal": true,
                    "impresora_recibos_id": null,
                    "impresora_comandas_id": null
                }
            ],
            "dispositivos": [
                {
                    "id": "dev-1",
                    "nombre": "EPSON",
                    "conexion": "USB_WINDOWS",
                    "direccion": "usb:EPSON",
                    "caja_host_usb_id": "caja-1",
                    "activo": true
                }
            ]
        });
        store.write_state(&initial_cloud.to_string());
        let v_before = store.get_peripherals_snapshot()["state_version"].as_u64().unwrap();

        // 1. UPSERT_DEVICE con dirty_for_cloud = true
        let up_res = store.apply_peripherals_update(serde_json::json!({
            "op": "UPSERT_DEVICE",
            "dirty_for_cloud": true,
            "dispositivo": {
                "id": "dev-lan-1",
                "nombre": "Cocina",
                "conexion": "LAN_9100",
                "direccion": "192.168.1.200:9100",
                "activo": true
            }
        }));
        assert_eq!(up_res["success"], true);
        let v_after_up = up_res["state_version"].as_u64().unwrap();
        assert!(v_after_up > v_before);
        assert_eq!(up_res["dispositivos"].as_array().unwrap().len(), 2);
        assert_eq!(up_res["pendingPeripheralSync"].as_array().unwrap().len(), 1);

        // 2. ASSIGN_CAJA con dirty_for_cloud = true
        let assign_res = store.apply_peripherals_update(serde_json::json!({
            "op": "ASSIGN_CAJA",
            "dirty_for_cloud": true,
            "caja": {
                "id": "caja-1",
                "impresora_recibos_id": "dev-1",
                "impresora_comandas_id": "dev-lan-1"
            }
        }));
        assert_eq!(assign_res["success"], true);
        assert!(assign_res["state_version"].as_u64().unwrap() > v_after_up);
        assert_eq!(assign_res["pendingPeripheralSync"].as_array().unwrap().len(), 2);

        // 3. write_state con snapshot Cloud viejo NO debe pisar cajasCatalogo/dispositivos sucios
        let stale_cloud = serde_json::json!({
            "lanVersion": 1,
            "cajasCatalogo": [
                {
                    "id": "caja-1",
                    "nombre": "CAJA PRINCIPAL",
                    "impresora_recibos_id": null,
                    "impresora_comandas_id": null
                }
            ],
            "dispositivos": []
        });
        store.write_state(&stale_cloud.to_string());
        let snap_protected = store.get_peripherals_snapshot();
        assert_eq!(snap_protected["dispositivos"].as_array().unwrap().len(), 2);
        assert_eq!(
            snap_protected["cajasCatalogo"][0]["impresora_comandas_id"],
            "dev-lan-1"
        );
        assert_eq!(snap_protected["pendingPeripheralSync"].as_array().unwrap().len(), 2);

        // 4. DELETE_DEVICE limpia referencias en cajasCatalogo
        let del_res = store.apply_peripherals_update(serde_json::json!({
            "op": "DELETE_DEVICE",
            "dirty_for_cloud": false,
            "dispositivo_id": "dev-lan-1"
        }));
        assert_eq!(del_res["success"], true);
        assert_eq!(del_res["dispositivos"].as_array().unwrap().len(), 1);
        assert!(del_res["cajasCatalogo"][0]["impresora_comandas_id"].is_null());

        // 5. ACK_PERIPHERAL_SYNC libera la protección
        let ack_res = store.apply_peripherals_update(serde_json::json!({
            "op": "ACK_PERIPHERAL_SYNC"
        }));
        assert_eq!(ack_res["success"], true);
        assert_eq!(ack_res["pendingPeripheralSync"].as_array().unwrap().len(), 0);

        // Ahora un snapshot Cloud nuevo SÍ puede actualizar cajasCatalogo y dispositivos
        let fresh_cloud = serde_json::json!({
            "cajasCatalogo": [
                {
                    "id": "caja-1",
                    "nombre": "CAJA PRINCIPAL",
                    "es_principal": true,
                    "tipo_terminal": "CAJA_PRINCIPAL",
                    "impresora_recibos_id": "dev-cloud-9",
                    "impresora_comandas_id": null
                }
            ],
            "dispositivos": [
                {
                    "id": "dev-cloud-9",
                    "nombre": "Cloud Printer",
                    "conexion": "LAN_9100",
                    "direccion": "192.168.1.250:9100",
                    "activo": true
                }
            ]
        });
        store.write_state(&fresh_cloud.to_string());
        let snap_after_ack = store.get_peripherals_snapshot();
        assert_eq!(snap_after_ack["dispositivos"].as_array().unwrap().len(), 1);
        assert_eq!(
            snap_after_ack["cajasCatalogo"][0]["impresora_recibos_id"],
            "dev-cloud-9"
        );
        // WP-PRT-03: GET /lan/peripherals expone windowsPrinters, hostCajaId y hostIpLan
        assert!(snap_after_ack["windowsPrinters"].is_array());
        assert_eq!(snap_after_ack["hostCajaId"], "caja-1");
        assert!(snap_after_ack.get("hostIpLan").is_some());

        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn lan_abrir_turno_rejects_previous_date_orphan_without_force_flag() {
        let mut root = serde_json::json!({
            "fecha": "2026-12-20",
            "sesiones": [
                {
                    "id": "ses-prev-1",
                    "fecha": "2026-12-20",
                    "caja_id": "caja-1",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "cajero_nombre": "Eliana",
                    "numero_turno": 1,
                    "estado": "ABIERTA",
                    "efectivo_inicial": 200000.0
                }
            ],
            "sesionesHoy": [],
            "sesionActiva": {
                "id": "ses-prev-1",
                "fecha": "2026-12-20",
                "caja_id": "caja-1",
                "caja_nombre": "CAJA PRINCIPAL",
                "cajero_nombre": "Eliana",
                "numero_turno": 1,
                "estado": "ABIERTA"
            },
            "sesionesPorCaja": {}
        });
        let op = serde_json::json!({
            "caja_id": "caja-1",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Admin",
            "efectivo_inicial": 150000.0
        });
        let res = LanStore::apply_abrir_turno_on_root(
            &mut root,
            &op,
            "CAJA PRINCIPAL",
            "ses-new-1",
            "2026-12-21",
            "2026-12-21T13:00:00Z",
            "2026-12-21T13:00:00Z",
            false,
        );
        assert!(res.is_err());
        let (code, msg, orphan_opt) = res.unwrap_err();
        assert_eq!(code, "ORPHAN_OPEN_SHIFT_PREVIOUS_DATE");
        assert!(!msg.contains("forzar_cierre_previo"));
        assert!(orphan_opt.is_some());
        assert_eq!(orphan_opt.unwrap()["id"], "ses-prev-1");
        assert_eq!(root["sesiones"][0]["estado"], "ABIERTA");
    }

    #[test]
    fn lan_abrir_turno_force_closes_previous_date_orphan_and_records_audit() {
        let mut root = serde_json::json!({
            "fecha": "2026-12-20",
            "sesiones": [
                {
                    "id": "ses-prev-2",
                    "fecha": "2026-12-20",
                    "caja_id": "caja-1",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "cajero_nombre": "Cajero1",
                    "numero_turno": 1,
                    "estado": "ABIERTA",
                    "efectivo_inicial": 200000.0
                }
            ],
            "sesionesHoy": [],
            "eventosTurno": []
        });
        let op = serde_json::json!({
            "caja_id": "caja-1",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Admin",
            "autorizado_por": "Eliana Admin",
            "efectivo_inicial": 300000.0,
            "forzar_cierre_previo": true
        });
        let res = LanStore::apply_abrir_turno_on_root(
            &mut root,
            &op,
            "CAJA PRINCIPAL",
            "ses-new-2",
            "2026-12-21",
            "2026-12-21T13:00:00Z",
            "2026-12-21T13:00:00Z",
            false,
        );
        assert!(res.is_ok());
        let new_ses = res.unwrap();
        assert_eq!(new_ses["id"], "ses-new-2");
        assert_eq!(new_ses["fecha"], "2026-12-21");
        assert_eq!(root["fecha"], "2026-12-21");

        let prev_ses = root["sesiones"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == "ses-prev-2")
            .unwrap();
        assert_eq!(prev_ses["estado"], "CERRADA");
        assert!(prev_ses["observaciones"]
            .as_str()
            .unwrap_or("")
            .contains("CIERRE FORZADO ADMIN: TURNO PREVIO 2026-12-20"));

        let evs = root["eventosTurno"].as_array().unwrap();
        assert!(evs
            .iter()
            .any(|e| e["tipo_alerta"] == "CIERRE_FORZADO_TURNO_PREVIO"
                && e["sesion_caja_id"] == "ses-prev-2"));
    }

    #[test]
    fn lan_cierre_total_previous_date_does_not_block_opening_today() {
        let mut root = serde_json::json!({
            "fecha": "2026-12-20",
            "sesiones": [
                {
                    "id": "ses-ayer",
                    "fecha": "2026-12-20",
                    "caja_id": "caja-1",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "cajero_nombre": "Eliana",
                    "numero_turno": 1,
                    "estado": "ABIERTA",
                    "efectivo_inicial": 100000.0
                }
            ],
            "sesionesHoy": [],
            "ordenes": [],
            "flujoEfectivoDetallado": []
        });
        let cierre_op = serde_json::json!({
            "sesion_id": "ses-ayer",
            "efectivo_contado": 100000.0,
            "datafonos_contados": 0.0,
            "transferencias_contadas": 0.0,
            "observaciones": "Cierre Z turno atrasado"
        });
        let cierre_res = LanStore::apply_cierre_turno_on_root(
            &mut root,
            &cierre_op,
            "CAJA PRINCIPAL",
            true,
            "2026-12-21T13:05:00Z",
        );
        assert!(cierre_res.is_ok());
        assert_eq!(root["jornadaCerradaFechaPorCaja"]["CAJA PRINCIPAL"], "2026-12-20");
        assert!(LanStore::is_jornada_cerrada_for_caja(
            &root,
            "CAJA PRINCIPAL",
            Some("caja-1"),
            "2026-12-20"
        ));
        assert!(!LanStore::is_jornada_cerrada_for_caja(
            &root,
            "CAJA PRINCIPAL",
            Some("caja-1"),
            "2026-12-21"
        ));

        let open_today_op = serde_json::json!({
            "caja_id": "caja-1",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Eliana",
            "efectivo_inicial": 200000.0
        });
        let open_res = LanStore::apply_abrir_turno_on_root(
            &mut root,
            &open_today_op,
            "CAJA PRINCIPAL",
            "ses-hoy",
            "2026-12-21",
            "2026-12-21T13:10:00Z",
            "2026-12-21T13:10:00Z",
            false,
        );
        assert!(open_res.is_ok());
        assert_eq!(open_res.unwrap()["id"], "ses-hoy");
    }

    #[test]
    fn lan_abrir_o_agregar_returns_items_array() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_par01_items_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let store = LanStore::new(tmp_json, None);
        store.write_state(&serde_json::json!({
            "success": true,
            "fecha": "2026-12-24",
            "mesas": [{ "id": "m5", "numero": 5, "estado": "LIBRE", "orden_activa_id": null }],
            "ordenes": [],
            "sesionesHoy": [],
            "salidasDia": [],
            "devolucionesDia": [],
            "alertas": [],
            "creditosMovs": []
        }).to_string());

        let resp = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "11111111-1111-4111-8111-111111111111",
            "canal_venta": "SALON_MESA",
            "mesa_numero": 4,
            "cajero_nombre": "Eliana",
            "items": [
                {
                    "id": "tmp-item-1",
                    "producto_id": "prod-1",
                    "nombre_producto": "Almuerzo Ejecutivo",
                    "cantidad": 1,
                    "precio_unitario": 18000,
                    "componentes_compuesto": [
                        { "grupo": "__GROUP_META__", "group_instance_id": "grp-inst-1" }
                    ]
                }
            ]
        }));

        assert_eq!(resp["success"], true);
        let items = resp["items"].as_array().expect("items array must be returned");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], "tmp-item-1");
        assert_eq!(items[0]["producto_id"], "prod-1");
        assert_eq!(items[0]["group_instance_id"], "grp-inst-1");
        assert!(items[0]["componentes_json"].is_array());
        assert_eq!(items[0]["estado_comanda"], "PENDIENTE");
        assert_eq!(items[0]["cantidad"], 1.0);
        assert_eq!(items[0]["precio_unitario"], 18000.0);
        assert_eq!(items[0]["subtotal"], 18000.0);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_update_group_item_resolves_id_map_and_atomic_merge() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_par01_merge_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let initial = serde_json::json!({
            "lanVersion": 1,
            "idMap": {
                "temp-ord-1": "real-ord-1",
                "temp-dup-2": "real-dup-2"
            },
            "productos": [
                { "id": "prod-grp", "tarifa_impoconsumo": 8 }
            ],
            "ordenes": [
                {
                    "id": "real-ord-1",
                    "estado": "ABIERTA",
                    "costo_domicilio": 0,
                    "descuento": 0,
                    "propina": 0,
                    "items": [
                        {
                            "id": "real-item-1",
                            "producto_id": "prod-grp",
                            "cantidad": 1,
                            "precio_unitario": 15000,
                            "subtotal": 15000,
                            "estado_comanda": "PENDIENTE",
                            "componentes_compuesto": [
                                { "grupo": "__GROUP_META__", "opcion": "{\"group_instance_id\":\"grp-abc\"}" }
                            ]
                        },
                        {
                            "id": "real-dup-2",
                            "producto_id": "prod-grp",
                            "cantidad": 1,
                            "precio_unitario": 15000,
                            "subtotal": 15000,
                            "estado_comanda": "PENDIENTE",
                            "componentes_compuesto": [
                                { "grupo": "__GROUP_META__", "opcion": "{\"group_instance_id\":\"grp-dup\"}" }
                            ]
                        }
                    ]
                }
            ]
        });
        std::fs::write(&tmp_json, initial.to_string()).unwrap();
        let store = LanStore::new(tmp_json, None);

        let resp = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_ITEM_GRUPO_ORDEN",
            "orden_id": "temp-ord-1",
            "group_instance_id": "grp-abc",
            "producto_id": "prod-grp",
            "cantidad": 2,
            "precio_unitario": 15000,
            "merge_and_remove_item_id": "temp-dup-2",
            "componentes_compuesto": [
                { "grupo": "__GROUP_META__", "group_instance_id": "grp-abc" }
            ]
        }));
        assert_eq!(resp["success"], true);

        let state: serde_json::Value =
            serde_json::from_str(&store.read_raw_cached()).unwrap();
        let ord = &state["ordenes"][0];
        let items = ord["items"].as_array().unwrap();
        assert_eq!(items[0]["cantidad"], 2.0);
        assert_eq!(items[0]["subtotal"], 30000.0);
        assert_eq!(items[0]["estado_comanda"], "PENDIENTE");
        assert_eq!(items[1]["estado_comanda"], "ANULADO");
        assert_eq!(ord["gran_total"], 30000.0);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_cambiar_estado_manual_mesa_uses_complete_handler() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_par01_mesa_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let initial = serde_json::json!({
            "lanVersion": 1,
            "mesas": [
                {
                    "id": "mesa-7",
                    "numero": 7,
                    "estado": "OCUPADA",
                    "orden_activa_id": null,
                    "mesero_actual": "Lucero",
                    "estado_manual": "RESERVADA",
                    "motivo_estado": "Cliente VIP"
                }
            ]
        });
        std::fs::write(&tmp_json, initial.to_string()).unwrap();
        let store = LanStore::new(tmp_json, None);

        // Primero probar alias ESTADO_MANUAL_MESA con motivo_estado
        let r_set = store.apply_and_queue_action(serde_json::json!({
            "action": "ESTADO_MANUAL_MESA",
            "mesa_numero": 7,
            "estado_manual": "MANTENIMIENTO",
            "motivo_estado": "Limpieza"
        }));
        assert_eq!(r_set["success"], true);
        assert_eq!(r_set["mesa"]["estado_manual"], "MANTENIMIENTO");
        assert_eq!(r_set["mesa"]["motivo_estado"], "Limpieza");

        // Luego liberar usando CAMBIAR_ESTADO_MANUAL_MESA
        let r_free = store.apply_and_queue_action(serde_json::json!({
            "action": "CAMBIAR_ESTADO_MANUAL_MESA",
            "mesa_id": "mesa-7",
            "estado_manual": "LIBRE",
            "motivo": ""
        }));
        assert_eq!(r_free["success"], true);
        assert_eq!(r_free["mesa"]["estado"], "LIBRE");
        assert!(r_free["mesa"]["estado_manual"].is_null());
        assert!(r_free["mesa"]["mesero_actual"].is_null());
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_action_whitelist_blocks_unknown_and_skips_ephemeral_outbox() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_par01_wl_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let tmp_db = tmp_dir.join("lan.db");
        let db = local_db::LocalPosDb::open(tmp_db).unwrap();
        let store = LanStore::new(tmp_json, Some(db));

        // Acción desconocida -> rechazada sin entrar a sync_outbox
        let unk = store.apply_and_queue_action(serde_json::json!({
            "action": "ACCION_FANTASMA_NO_EXISTE"
        }));
        assert_eq!(unk["success"], false);
        assert_eq!(unk["code"], "UNKNOWN_POS_ACTION");

        // Acción efímera -> success sin entrar a sync_outbox
        let eph = store.apply_and_queue_action(serde_json::json!({
            "action": "PROBAR_IMPRESION_TERMINAL"
        }));
        assert_eq!(eph["success"], true);
        assert_eq!(eph["lanQueued"], false);
        assert_eq!(eph["ephemeral"], true);

        // Alias KDS -> normalizado a ACTUALIZAR_ESTADO_COCINA en sync_outbox
        let kds = store.apply_and_queue_action(serde_json::json!({
            "action": "AVANZAR_KDS_COCINA",
            "orden_id": "ord-kds-1",
            "estado_cocina": "PREPARANDO"
        }));
        assert_eq!(kds["success"], true);
        assert_eq!(kds["lanQueued"], true);

        // Acciones legítimas pasan la whitelist
        let dom = store.apply_and_queue_action(serde_json::json!({
            "action": "ACTUALIZAR_ESTADO_DOMICILIO",
            "orden_id": "ord-dom-1",
            "estado_domicilio": "EN_RUTA"
        }));
        assert_eq!(dom["success"], true);

        let fac = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_ORDEN",
            "orden_id": "ord-fac-1"
        }));
        assert_eq!(fac["success"], true);

        let pending: serde_json::Value =
            serde_json::from_str(&store.read_pending_ops()).unwrap();
        let ops = pending["pendingOps"].as_array().unwrap();
        assert_eq!(ops.len(), 3);
        assert_eq!(ops[0]["action"], "ACTUALIZAR_ESTADO_COCINA");
        assert_eq!(ops[1]["action"], "ACTUALIZAR_ESTADO_DOMICILIO");
        assert_eq!(ops[2]["action"], "FACTURAR_ORDEN");
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_write_state_preserves_recently_acked_ops_and_tombstones() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_reb01_ack_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let initial = serde_json::json!({
            "success": true,
            "lanVersion": 1,
            "fecha": "2026-12-22",
            "mesas": [],
            "ordenes": [
                {
                    "id": "ord-1",
                    "consecutivo": "POS-001",
                    "fecha": "2026-12-22",
                    "estado": "ABIERTA",
                    "items": [
                        { "id": "item-1", "nombre_producto": "Asado", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "estado_comanda": "PENDIENTE" },
                        { "id": "item-2", "nombre_producto": "Jugo", "cantidad": 1, "precio_unitario": 5000, "subtotal": 5000, "estado_comanda": "PENDIENTE" }
                    ]
                },
                {
                    "id": "ord-2",
                    "consecutivo": "POS-002",
                    "fecha": "2026-12-22",
                    "estado": "ABIERTA",
                    "items": []
                }
            ]
        });
        std::fs::write(&tmp_json, initial.to_string()).unwrap();
        let store = LanStore::new(tmp_json, None);

        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ANULAR_ORDEN",
            "orden_id": "ord-2",
            "motivo": "Error"
        }));
        assert_eq!(r1["success"], true);

        let r2 = store.apply_and_queue_action(serde_json::json!({
            "action": "ELIMINAR_ITEM_PENDIENTE",
            "orden_id": "ord-1",
            "item_id": "item-1"
        }));
        assert_eq!(r2["success"], true);

        let pending: serde_json::Value = serde_json::from_str(&store.read_pending_ops()).unwrap();
        let op_ids: Vec<String> = pending["pendingOps"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|op| op.get("op_id").and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect();
        assert_eq!(op_ids.len(), 2);
        let remaining = store.ack_pending_ops(&op_ids);
        assert_eq!(remaining, 0);

        // Ahora llega un snapshot Cloud atrasado donde ord-2 sigue ABIERTA e item-1 sigue PENDIENTE
        let stale_cloud = serde_json::json!({
            "success": true,
            "fecha": "2026-12-22",
            "mesas": [],
            "ordenes": [
                {
                    "id": "ord-1",
                    "consecutivo": "POS-001",
                    "fecha": "2026-12-22",
                    "estado": "ABIERTA",
                    "items": [
                        { "id": "item-1", "nombre_producto": "Asado", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "estado_comanda": "PENDIENTE" },
                        { "id": "item-2", "nombre_producto": "Jugo", "cantidad": 1, "precio_unitario": 5000, "subtotal": 5000, "estado_comanda": "PENDIENTE" }
                    ]
                },
                {
                    "id": "ord-2",
                    "consecutivo": "POS-002",
                    "fecha": "2026-12-22",
                    "estado": "ABIERTA",
                    "items": []
                }
            ]
        });
        store.write_state(&stale_cloud.to_string());

        let after: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
        let ordenes = after["ordenes"].as_array().unwrap();
        let ord2 = ordenes.iter().find(|o| o["id"] == "ord-2");
        assert!(
            ord2.is_none() || ord2.unwrap()["estado"] == "ANULADA",
            "ord-2 no debe resucitar como ABIERTA"
        );
        let ord1 = ordenes.iter().find(|o| o["id"] == "ord-1").unwrap();
        let item1 = ord1["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|it| it["id"] == "item-1");
        assert!(
            item1.is_none() || item1.unwrap()["estado_comanda"] == "ANULADO",
            "item-1 no debe resucitar como PENDIENTE"
        );
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_write_state_skips_version_bump_when_effective_state_unchanged() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_reb01_ver_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let store = LanStore::new(tmp_json, None);
        store.write_state(&serde_json::json!({
            "success": true,
            "fecha": "2026-12-24",
            "mesas": [{ "id": "m5", "numero": 5, "estado": "LIBRE", "orden_activa_id": null }],
            "ordenes": [],
            "sesionesHoy": [],
            "salidasDia": [],
            "devolucionesDia": [],
            "alertas": [],
            "creditosMovs": []
        }).to_string());

        let cloud_snap = serde_json::json!({
            "success": true,
            "fecha": "2026-12-22",
            "catalogVersion": "cv1:abc",
            "mesas": [{ "id": "m1", "numero": 1, "estado": "LIBRE" }],
            "ordenes": [],
            "turnoActivo": { "id": "ses-1", "estado": "ABIERTA" }
        });
        store.write_state(&cloud_snap.to_string());
        let ver_after_first = store.current_version();

        // Snapshot idéntico -> no debe incrementar lanVersion
        store.write_state(&cloud_snap.to_string());
        assert_eq!(store.current_version(), ver_after_first);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_create_order_preserves_origin_terminal_fields() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_reb01_orig_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let store = LanStore::new(tmp_json, None);
        store.write_state(&serde_json::json!({
            "success": true,
            "fecha": "2026-12-24",
            "mesas": [{ "id": "m5", "numero": 5, "estado": "LIBRE", "orden_activa_id": null }],
            "ordenes": [],
            "sesionesHoy": [],
            "salidasDia": [],
            "devolucionesDia": [],
            "alertas": [],
            "creditosMovs": []
        }).to_string());

        let r1 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "550e8400-e29b-41d4-a716-446655440001",
            "canal_venta": "SALON_MESA",
            "mesa_numero": 4,
            "caja_id": "caja-cmd-1",
            "caja_nombre": "Comandera Salon",
            "comandera_origen_id": "cmd-01",
            "comandera_origen_nombre": "Comandera 1",
            "creado_por_usuario": "mesero_ana",
            "mesero_nombre": "Ana",
            "items": [
                { "id": "it-1", "nombre_producto": "Choclo", "cantidad": 1, "precio_unitario": 12000 }
            ]
        }));
        assert_eq!(r1["success"], true);

        // Segundo ítem enviado desde otra caja/usuario no debe sobrescribir los campos de origen
        let r2 = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": "550e8400-e29b-41d4-a716-446655440001",
            "canal_venta": "SALON_MESA",
            "mesa_numero": 4,
            "caja_id": "caja-principal",
            "caja_nombre": "CAJA PRINCIPAL",
            "comandera_origen_id": "otro-cmd",
            "comandera_origen_nombre": "Otra",
            "creado_por_usuario": "otro_usuario",
            "items": [
                { "id": "it-2", "nombre_producto": "Limonada", "cantidad": 1, "precio_unitario": 5000 }
            ]
        }));
        assert_eq!(r2["success"], true);

        let ord = &r2["orden"];
        assert_eq!(ord["items"].as_array().unwrap().len(), 2);
        assert_eq!(ord["caja_id"], "caja-cmd-1");
        assert_eq!(ord["caja_nombre"], "Comandera Salon");
        assert_eq!(ord["comandera_origen_id"], "cmd-01");
        assert_eq!(ord["comandera_origen_nombre"], "Comandera 1");
        assert_eq!(ord["creado_por_usuario"], "mesero_ana");

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn lan_bug_b_base_200k_ventas_0_contado_0_reports_faltante_200k() {
        let mut root = serde_json::json!({
            "fecha": "2026-12-22",
            "sesionActiva": null,
            "sesiones": [],
            "sesionesPorCaja": {},
            "sesionesHoy": [
                {
                    "id": "ses-bug-b-1",
                    "fecha": "2026-12-22",
                    "caja_nombre": "CAJA PRINCIPAL",
                    "cajero_nombre": "Cajero Demo",
                    "numero_turno": 1,
                    "efectivo_inicial": 200000.0,
                    "estado": "ABIERTA"
                }
            ],
            "ordenes": [],
            "salidasDia": [],
            "devolucionesDia": [],
            "alertas": [],
            "creditosMovs": []
        });

        let cierre_op = serde_json::json!({
            "action": "CIERRE_PARCIAL_TURNO",
            "sesion_id": "ses-bug-b-1",
            "efectivo_contado": 0.0,
            "datafonos_contados": 0.0,
            "transferencias_contadas": 0.0,
            "observaciones": "Prueba Bug B"
        });

        let res = LanStore::apply_cierre_turno_on_root(
            &mut root,
            &cierre_op,
            "CAJA PRINCIPAL",
            false,
            "2026-12-22T18:00:00-05:00",
        )
        .expect("cierre parcial debe ejecutarse");

        assert_eq!(res["efectivoEsperado"], 200000.0);
        assert_eq!(res["efectivoContado"], 0.0);
        assert_eq!(res["diferenciaEfectivo"], -200000.0);
        assert_eq!(res["diferencia_cuadre"], -200000.0);
        assert_eq!(res["estado_cuadre"], "FALTANTE");

        let ses_hoy = &root["sesionesHoy"].as_array().unwrap()[0];
        assert_eq!(ses_hoy["efectivo_esperado"], 200000.0);
        assert_eq!(ses_hoy["efectivo_cierre"], 0.0);
        assert_eq!(ses_hoy["diferencia_cuadre"], -200000.0);
        assert_eq!(ses_hoy["diferencia_total"], -200000.0);
        assert_eq!(ses_hoy["estado_cuadre"], "FALTANTE");

        // Simular registro histórico corrupto con diferencia_cuadre = 0 y verificar recompute
        root["sesionesHoy"][0]["diferencia_cuadre"] = serde_json::json!(0.0);
        LanStore::recompute_consolidado_and_flujo_on_root(&mut root, "CAJA PRINCIPAL");
        let ses_recomp = &root["sesionesHoy"].as_array().unwrap()[0];
        assert_eq!(ses_recomp["efectivo_esperado"], 200000.0);
        assert_eq!(ses_recomp["diferencia_cuadre"], -200000.0);
        assert_eq!(ses_recomp["diferencia_total"], -200000.0);
        assert_eq!(ses_recomp["estado_cuadre"], "FALTANTE");
    }

    #[test]
    fn lan_split_billing_two_partials_add_item_and_final_settlement_no_double_count() {
        let tmp_dir = std::env::temp_dir().join(format!("la_finca_split02_{}", now_millis()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let tmp_json = tmp_dir.join("lan_state.json");
        let store = LanStore::new(tmp_json, None);
        store.write_state(&serde_json::json!({
            "success": true,
            "fecha": "2026-12-24",
            "mesas": [{ "id": "m5", "numero": 5, "estado": "LIBRE", "orden_activa_id": null }],
            "ordenes": [],
            "sesionesHoy": [],
            "salidasDia": [],
            "devolucionesDia": [],
            "alertas": [],
            "creditosMovs": []
        }).to_string());

        // Sembrar sesión activa abierta
        let open_ses = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_TURNO_CAJA",
            "sesion_id": "ses-split-1",
            "caja_nombre": "CAJA PRINCIPAL",
            "cajero_nombre": "Cajero Split",
            "efectivo_inicial": 100000.0,
            "fecha": "2026-12-24"
        }));
        assert_eq!(open_ses["success"], true);

        let parent_id = "550e8400-e29b-41d4-a716-446655440055";
        let sub_1_id = "550e8400-e29b-41d4-a716-446655440056";
        let sub_2_id = "550e8400-e29b-41d4-a716-446655440057";
        let sub_final_id = "550e8400-e29b-41d4-a716-446655440058";

        // Mesa 5 con 3 ítems: 2x A ($35.000 c/u = $70.000), 1x B ($20.000), 1x C ($15.000) -> Total $105.000
        let open_ord = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": parent_id,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 5,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": "ses-split-1",
            "fecha": "2026-12-24",
            "items": [
                { "id": "it-a", "nombre_producto": "Item A", "cantidad": 2, "precio_unitario": 35000, "subtotal": 70000, "tarifa_impuesto": 8 },
                { "id": "it-b", "nombre_producto": "Item B", "cantidad": 1, "precio_unitario": 20000, "subtotal": 20000, "tarifa_impuesto": 8 },
                { "id": "it-c", "nombre_producto": "Item C", "cantidad": 1, "precio_unitario": 15000, "subtotal": 15000, "tarifa_impuesto": 0 }
            ]
        }));
        assert_eq!(open_ord["success"], true);
        assert_eq!(open_ord["orden"]["id"], parent_id);

        // Cobro parcial 1: 1x A ($35.000) + 1x B ($20.000) = $55.000 en DATAFONO
        let p1 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_SUBCUENTA_ORDEN",
            "orden_origen_id": parent_id,
            "sub_orden_id": sub_1_id,
            "selections": [
                { "item_id": "it-a", "cantidad": 1, "new_item_id": "it-a-sub1" },
                { "item_id": "it-b", "cantidad": 1 }
            ],
            "metodo_pago": "DATAFONO",
            "pago_efectivo": 0,
            "pago_datafono": 55000,
            "pago_transferencia": 0,
            "pago_credito": 0,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": "ses-split-1",
            "fecha": "2026-12-24"
        }));
        assert_eq!(p1["success"], true, "p1={}", p1);
        assert_eq!(p1["orden"]["estado"], "FACTURADA");
        assert_eq!(p1["orden"]["estado_cocina"], "ENTREGADO");
        assert_eq!(p1["orden"]["gran_total"], 55000.0);
        assert!(p1["orden"]["observaciones"]
            .as_str()
            .unwrap()
            .contains(&format!("[SPLIT-PARENT:{}]", parent_id)));
        assert_eq!(p1["orden_padre"]["estado"], "ABIERTA");
        assert_eq!(p1["orden_padre"]["gran_total"], 50000.0); // 1x A ($35k) + 1x C ($15k)

        // Verificar que la Mesa 5 SIGUE OCUPADA
        {
            let root: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
            let m5 = root["mesas"]
                .as_array()
                .unwrap()
                .iter()
                .find(|m| m["numero"].as_i64() == Some(5))
                .unwrap();
            assert_eq!(m5["estado"], "OCUPADA");
            assert_eq!(m5["orden_activa_id"], parent_id);
        }

        // Agregar 1x D ($10.000) a O_parent después del primer cobro parcial
        let add_d = store.apply_and_queue_action(serde_json::json!({
            "action": "ABRIR_O_AGREGAR_ORDEN",
            "orden_id": parent_id,
            "canal_venta": "SALON_MESA",
            "mesa_numero": 5,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": "ses-split-1",
            "fecha": "2026-12-24",
            "items": [
                { "id": "it-d", "nombre_producto": "Item D", "cantidad": 1, "precio_unitario": 10000, "subtotal": 10000, "tarifa_impuesto": 0 }
            ]
        }));
        assert_eq!(add_d["success"], true);

        // Cobro parcial 2: 1x C ($15.000) en TRANSFERENCIA
        let p2 = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_SUBCUENTA_ORDEN",
            "orden_origen_id": parent_id,
            "sub_orden_id": sub_2_id,
            "selections": [{ "item_id": "it-c", "cantidad": 1 }],
            "metodo_pago": "TRANSFERENCIA",
            "pago_efectivo": 0,
            "pago_datafono": 0,
            "pago_transferencia": 15000,
            "pago_credito": 0,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": "ses-split-1",
            "fecha": "2026-12-24"
        }));
        assert_eq!(p2["success"], true);
        assert_eq!(p2["orden"]["estado"], "FACTURADA");
        assert_eq!(p2["orden"]["estado_cocina"], "ENTREGADO");
        assert_eq!(p2["orden"]["gran_total"], 15000.0);
        assert_eq!(p2["orden_padre"]["gran_total"], 45000.0); // 1x A ($35k) + 1x D ($10k)

        // Verificar que la Mesa 5 SIGUE OCUPADA tras cobro parcial 2
        {
            let root: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
            let m5 = root["mesas"]
                .as_array()
                .unwrap()
                .iter()
                .find(|m| m["numero"].as_i64() == Some(5))
                .unwrap();
            assert_eq!(m5["estado"], "OCUPADA");
        }

        // Cobro final (100% restante): 1x A + 1x D = $45.000 en EFECTIVO (vía FACTURAR_SUBCUENTA_ORDEN -> redirect a FACTURAR_ORDEN)
        let p_final = store.apply_and_queue_action(serde_json::json!({
            "action": "FACTURAR_SUBCUENTA_ORDEN",
            "orden_origen_id": parent_id,
            "sub_orden_id": sub_final_id,
            "selections": [
                { "item_id": "it-a", "cantidad": 1 },
                { "item_id": "it-d", "cantidad": 1 }
            ],
            "metodo_pago": "EFECTIVO",
            "pago_efectivo": 45000,
            "pago_datafono": 0,
            "pago_transferencia": 0,
            "pago_credito": 0,
            "efectivo_recibido": 50000,
            "cambio_entregado": 5000,
            "caja_nombre": "CAJA PRINCIPAL",
            "sesion_caja_id": "ses-split-1",
            "fecha": "2026-12-24"
        }));
        assert_eq!(p_final["success"], true);
        assert_eq!(p_final["orden"]["id"], parent_id);
        assert_eq!(p_final["orden"]["estado"], "FACTURADA");
        assert_eq!(p_final["orden"]["gran_total"], 45000.0);

        // Recién ahora la Mesa 5 pasa a LIBRE y los totales de turno cuadran al peso exacto sin doble conteo
        {
            let mut root: serde_json::Value = serde_json::from_str(&store.read_state()).unwrap();
            let m5 = root["mesas"]
                .as_array()
                .unwrap()
                .iter()
                .find(|m| m["numero"].as_i64() == Some(5))
                .unwrap();
            assert_eq!(m5["estado"], "LIBRE");

            let totals = LanStore::compute_shift_totals_on_root(
                &root,
                "ses-split-1",
                "CAJA PRINCIPAL",
                100000.0,
            );
            assert_eq!(totals["ventasEfectivo"], 45000.0);
            assert_eq!(totals["ventasDatafono"], 55000.0);
            assert_eq!(totals["ventasTransf"], 15000.0);
            assert_eq!(totals["efectivoEsperado"], 145000.0);

            let cierre = LanStore::apply_cierre_turno_on_root(
                &mut root,
                &serde_json::json!({
                    "action": "CIERRE_PARCIAL_TURNO",
                    "sesion_id": "ses-split-1",
                    "efectivo_contado": 145000.0,
                    "datafonos_contados": 55000.0,
                    "transferencias_contadas": 15000.0
                }),
                "CAJA PRINCIPAL",
                false,
                "2026-12-24T22:00:00-05:00",
            )
            .expect("cierre debe cuadrar exacto");
            assert_eq!(cierre["diferenciaEfectivo"], 0.0);
            assert_eq!(cierre["estado_cuadre"], "EXACTO");
        }

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn desktop_http_proxy_builds_tls_client_without_updater_init() {
        ensure_rustls_crypto_provider();
        assert!(
            rustls::crypto::CryptoProvider::get_default().is_some(),
            "CryptoProvider de rustls debe estar instalado antes de construir el cliente HTTP"
        );
        let client = get_or_init_proxy_client().expect("Debe construir reqwest::Client sin panic");
        let _ = client;
        let built = reqwest::Client::builder()
            .build()
            .expect("TLS client debe construirse en frio sin updater.check()");
        let _ = built;
    }
}
