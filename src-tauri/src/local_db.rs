use rusqlite::{params, Connection};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct LocalPosDb {
    pub db_path: PathBuf,
    conn: Arc<Mutex<Connection>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDbStatus {
    pub db_path: String,
    pub size_bytes: u64,
    pub total_ordenes_locales: i64,
    pub pending_outbox_count: i64,
    pub journal_mode: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportResult {
    pub backup_dir: String,
    pub db_backup_path: String,
    pub csv_backup_path: String,
    pub ordenes_exportadas: usize,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl LocalPosDb {
    pub fn open(db_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Error creando carpeta DB local: {}", e))?;
        }
        let conn = Connection::open(&db_path).map_err(|e| format!("Error abriendo SQLite local: {}", e))?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -16000;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS kv_snapshot (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS local_ordenes (
                id TEXT PRIMARY KEY,
                consecutivo TEXT,
                fecha TEXT,
                estado TEXT,
                canal_venta TEXT,
                mesa_numero INTEGER,
                caja_nombre TEXT,
                cajero_nombre TEXT,
                mesero_nombre TEXT,
                cliente_nombre TEXT,
                gran_total REAL DEFAULT 0,
                metodo_pago TEXT,
                payload_json TEXT NOT NULL,
                synced_cloud INTEGER DEFAULT 0,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_local_ordenes_fecha_estado ON local_ordenes (fecha, estado);
            CREATE INDEX IF NOT EXISTS idx_local_ordenes_mesa ON local_ordenes (mesa_numero);

            CREATE TABLE IF NOT EXISTS local_sesiones_caja (
                id TEXT PRIMARY KEY,
                fecha TEXT,
                caja_nombre TEXT,
                cajero_nombre TEXT,
                estado TEXT,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS local_movimientos_caja (
                id TEXT PRIMARY KEY,
                fecha TEXT,
                caja_nombre TEXT,
                tipo TEXT,
                clasificacion TEXT,
                categoria TEXT,
                concepto TEXT,
                valor REAL DEFAULT 0,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_outbox (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                op_id TEXT UNIQUE NOT NULL,
                idempotency_key TEXT UNIQUE NOT NULL,
                action TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING',
                retries INTEGER NOT NULL DEFAULT 0,
                next_retry_ms INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                created_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox (status, seq);

            CREATE TABLE IF NOT EXISTS local_counters (
                key TEXT PRIMARY KEY,
                last_val INTEGER NOT NULL
            );
            "#,
        )
        .map_err(|e| format!("Error inicializando esquema SQLite local: {}", e))?;

        Ok(Self {
            db_path,
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn load_snapshot(&self) -> Option<String> {
        let guard = self.conn.lock().ok()?;
        guard
            .query_row(
                "SELECT value_json FROM kv_snapshot WHERE key = 'lan_state'",
                [],
                |row| row.get::<_, String>(0),
            )
            .ok()
    }

    pub fn save_snapshot_and_index(&self, snapshot_json: &str) {
        let ts = now_ms();
        let Ok(mut guard) = self.conn.lock() else {
            return;
        };
        let Ok(tx) = guard.transaction() else {
            return;
        };
        let _ = tx.execute(
            "INSERT INTO kv_snapshot (key, value_json, updated_at_ms) VALUES ('lan_state', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms",
            params![snapshot_json, ts],
        );

        if let Ok(root) = serde_json::from_str::<serde_json::Value>(snapshot_json) {
            if let Some(ordenes) = root.get("ordenes").and_then(|v| v.as_array()) {
                if let Ok(mut stmt) = tx.prepare(
                    "INSERT INTO local_ordenes (
                        id, consecutivo, fecha, estado, canal_venta, mesa_numero,
                        caja_nombre, cajero_nombre, mesero_nombre, cliente_nombre,
                        gran_total, metodo_pago, payload_json, synced_cloud, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                     ON CONFLICT(id) DO UPDATE SET
                        consecutivo = excluded.consecutivo,
                        fecha = excluded.fecha,
                        estado = excluded.estado,
                        canal_venta = excluded.canal_venta,
                        mesa_numero = excluded.mesa_numero,
                        caja_nombre = excluded.caja_nombre,
                        cajero_nombre = excluded.cajero_nombre,
                        mesero_nombre = excluded.mesero_nombre,
                        cliente_nombre = excluded.cliente_nombre,
                        gran_total = excluded.gran_total,
                        metodo_pago = excluded.metodo_pago,
                        payload_json = excluded.payload_json,
                        updated_at_ms = excluded.updated_at_ms",
                ) {
                    for ord in ordenes {
                        let id = ord.get("id").and_then(|v| v.as_str()).unwrap_or("");
                        if id.is_empty() {
                            continue;
                        }
                        let consec = ord.get("consecutivo").and_then(|v| v.as_str()).unwrap_or("");
                        let fecha = ord.get("fecha").and_then(|v| v.as_str()).unwrap_or("");
                        let estado = ord.get("estado").and_then(|v| v.as_str()).unwrap_or("ABIERTA");
                        let canal = ord.get("canal_venta").and_then(|v| v.as_str()).unwrap_or("MOSTRADOR_LLEVAR");
                        let mesa = ord.get("mesa_numero").and_then(|v| v.as_i64());
                        let caja = ord.get("caja_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let cajero = ord.get("cajero_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let mesero = ord.get("mesero_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let cliente = ord.get("cliente_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let total = ord.get("gran_total").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let metodo = ord.get("metodo_pago").and_then(|v| v.as_str()).unwrap_or("");
                        let payload = ord.to_string();
                        let synced = if consec.starts_with("POS-") { 1 } else { 0 };
                        let _ = stmt.execute(params![
                            id, consec, fecha, estado, canal, mesa,
                            caja, cajero, mesero, cliente,
                            total, metodo, payload, synced, ts
                        ]);
                    }
                }
            }

            if let Some(sesiones) = root.get("sesiones").and_then(|v| v.as_array()) {
                if let Ok(mut stmt) = tx.prepare(
                    "INSERT INTO local_sesiones_caja (
                        id, fecha, caja_nombre, cajero_nombre, estado, payload_json, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(id) DO UPDATE SET
                        estado = excluded.estado,
                        payload_json = excluded.payload_json,
                        updated_at_ms = excluded.updated_at_ms",
                ) {
                    for s in sesiones {
                        let id = s.get("id").and_then(|v| v.as_str()).unwrap_or("");
                        if id.is_empty() {
                            continue;
                        }
                        let fecha = s.get("fecha").and_then(|v| v.as_str()).unwrap_or("");
                        let caja = s.get("caja_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let cajero = s.get("cajero_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let estado = s.get("estado").and_then(|v| v.as_str()).unwrap_or("ABIERTA");
                        let _ = stmt.execute(params![id, fecha, caja, cajero, estado, s.to_string(), ts]);
                    }
                }
            }
        }

        let _ = tx.commit();
    }

    pub fn next_persistent_seq(&self, counter_key: &str) -> u64 {
        let clean_key = counter_key.trim();
        if clean_key.is_empty() {
            return 0;
        }
        let Ok(mut guard) = self.conn.lock() else {
            return 0;
        };
        let Ok(tx) = guard.transaction() else {
            return 0;
        };
        let next_val: Result<i64, _> = tx.query_row(
            "INSERT INTO local_counters (key, last_val) VALUES (?1, 1)
             ON CONFLICT(key) DO UPDATE SET last_val = last_val + 1
             RETURNING last_val",
            params![clean_key],
            |row| row.get(0),
        );
        let Ok(val) = next_val else {
            return 0;
        };
        if tx.commit().is_err() {
            return 0;
        }
        if val > 0 { val as u64 } else { 0 }
    }

    pub fn enqueue_outbox(&self, op_id: &str, idempotency_key: &str, action: &str, payload_json: &str) {
        let Ok(guard) = self.conn.lock() else {
            return;
        };
        let ts = now_ms();
        let _ = guard.execute(
            "INSERT OR IGNORE INTO sync_outbox (op_id, idempotency_key, action, payload_json, status, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, 'PENDING', ?5)",
            params![op_id, idempotency_key, action, payload_json, ts],
        );
    }

    pub fn ack_outbox_batch(&self, op_ids: &[String]) {
        if op_ids.is_empty() {
            return;
        }
        let Ok(mut guard) = self.conn.lock() else {
            return;
        };
        let Ok(tx) = guard.transaction() else {
            return;
        };
        if let Ok(mut stmt) = tx.prepare("DELETE FROM sync_outbox WHERE op_id = ?1") {
            for id in op_ids {
                let _ = stmt.execute(params![id]);
            }
        }
        let _ = tx.commit();
    }

    pub fn get_status(&self) -> LocalDbStatus {
        let size_bytes = fs::metadata(&self.db_path).map(|m| m.len()).unwrap_or(0);
        let (total_ordenes_locales, pending_outbox_count) = match self.conn.lock() {
            Ok(guard) => {
                let total_ord: i64 = guard
                    .query_row("SELECT COUNT(*) FROM local_ordenes", [], |r| r.get(0))
                    .unwrap_or(0);
                let pend_out: i64 = guard
                    .query_row("SELECT COUNT(*) FROM sync_outbox WHERE status = 'PENDING'", [], |r| r.get(0))
                    .unwrap_or(0);
                (total_ord, pend_out)
            }
            Err(_) => (0, 0),
        };
        LocalDbStatus {
            db_path: self.db_path.to_string_lossy().to_string(),
            size_bytes,
            total_ordenes_locales,
            pending_outbox_count,
            journal_mode: "WAL".to_string(),
        }
    }

    pub fn export_backup_now(&self, backup_dir: &Path) -> Result<BackupExportResult, String> {
        fs::create_dir_all(backup_dir)
            .map_err(|e| format!("No se pudo crear carpeta de respaldos: {}", e))?;
        let ts = now_ms();
        let stamp = format!("{}", ts / 1000);
        let db_backup_path = backup_dir.join(format!("eliana_pos_respaldo_{}.db", stamp));
        let csv_backup_path = backup_dir.join(format!("ventas_locales_{}.csv", stamp));

        let guard = self
            .conn
            .lock()
            .map_err(|_| "No se pudo bloquear la base de datos local".to_string())?;

        // Backup consistente SQLite sin bloquear operaciones (VACUUM INTO)
        let db_esc = db_backup_path.to_string_lossy().replace('\'', "''");
        guard
            .execute_batch(&format!("VACUUM INTO '{}';", db_esc))
            .map_err(|e| format!("Error generando copia SQLite: {}", e))?;

        // Exportar CSV legible para Excel (UTF-8 BOM + punto y coma)
        let mut csv = String::from("\u{FEFF}Fecha;Consecutivo;Estado;Canal;Mesa;Caja;Cajero;Mesero;Cliente;Metodo_Pago;Gran_Total\r\n");
        let mut count = 0usize;
        {
            let mut stmt = guard
                .prepare(
                    "SELECT fecha, consecutivo, estado, canal_venta, mesa_numero, caja_nombre, cajero_nombre, mesero_nombre, cliente_nombre, metodo_pago, gran_total
                     FROM local_ordenes
                     ORDER BY updated_at_ms DESC",
                )
                .map_err(|e| format!("Error consultando órdenes locales: {}", e))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0).unwrap_or_default(),
                        row.get::<_, String>(1).unwrap_or_default(),
                        row.get::<_, String>(2).unwrap_or_default(),
                        row.get::<_, String>(3).unwrap_or_default(),
                        row.get::<_, Option<i64>>(4).ok().flatten(),
                        row.get::<_, String>(5).unwrap_or_default(),
                        row.get::<_, String>(6).unwrap_or_default(),
                        row.get::<_, String>(7).unwrap_or_default(),
                        row.get::<_, String>(8).unwrap_or_default(),
                        row.get::<_, String>(9).unwrap_or_default(),
                        row.get::<_, f64>(10).unwrap_or(0.0),
                    ))
                })
                .map_err(|e| format!("Error leyendo órdenes locales: {}", e))?;

            for r in rows.flatten() {
                count += 1;
                let clean = |s: &str| s.replace(';', ",").replace(['\r', '\n'], " ");
                let mesa_str = r.4.map(|n| n.to_string()).unwrap_or_default();
                csv.push_str(&format!(
                    "{};{};{};{};{};{};{};{};{};{};{:.0}\r\n",
                    clean(&r.0),
                    clean(&r.1),
                    clean(&r.2),
                    clean(&r.3),
                    mesa_str,
                    clean(&r.5),
                    clean(&r.6),
                    clean(&r.7),
                    clean(&r.8),
                    clean(&r.9),
                    r.10
                ));
            }
        }
        fs::write(&csv_backup_path, csv.as_bytes())
            .map_err(|e| format!("Error escribiendo CSV local: {}", e))?;

        // Rotación: conservar los 30 archivos más recientes
        if let Ok(entries) = fs::read_dir(backup_dir) {
            let mut files: Vec<(PathBuf, std::time::SystemTime)> = entries
                .flatten()
                .filter_map(|ent| {
                    let p = ent.path();
                    if p.is_file() {
                        let mtime = ent.metadata().ok()?.modified().ok()?;
                        Some((p, mtime))
                    } else {
                        None
                    }
                })
                .collect();
            if files.len() > 60 {
                files.sort_by_key(|(_, t)| *t);
                for (old_path, _) in files.iter().take(files.len() - 60) {
                    let _ = fs::remove_file(old_path);
                }
            }
        }

        Ok(BackupExportResult {
            backup_dir: backup_dir.to_string_lossy().to_string(),
            db_backup_path: db_backup_path.to_string_lossy().to_string(),
            csv_backup_path: csv_backup_path.to_string_lossy().to_string(),
            ordenes_exportadas: count,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_local_sqlite_wal_outbox_and_backup_export() {
        let base_dir = std::env::temp_dir().join(format!("eliana_sqlite_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        let db_path = base_dir.join("eliana_pos_local.db");
        let db = LocalPosDb::open(db_path.clone()).expect("open sqlite wal");

        let snap = serde_json::json!({
            "ordenes": [{
                "id": "11111111-1111-4111-8111-111111111111",
                "consecutivo": "POS-261204-00001",
                "fecha": "2026-12-04",
                "estado": "FACTURADA",
                "canal_venta": "SALON_MESA",
                "mesa_numero": 4,
                "caja_nombre": "Caja 1",
                "cajero_nombre": "ANDREA",
                "mesero_nombre": "CARLOS",
                "cliente_nombre": "Cliente Demo",
                "gran_total": 85000,
                "metodo_pago": "EFECTIVO"
            }],
            "sesiones": []
        })
        .to_string();
        db.save_snapshot_and_index(&snap);
        db.enqueue_outbox("op-1", "key-1", "FACTURAR_ORDEN", "{}");

        let st1 = db.get_status();
        assert_eq!(st1.journal_mode, "WAL");
        assert_eq!(st1.total_ordenes_locales, 1);
        assert_eq!(st1.pending_outbox_count, 1);

        let backup_dir = base_dir.join("Respaldos");
        let exported = db.export_backup_now(&backup_dir).expect("export backup");
        assert_eq!(exported.ordenes_exportadas, 1);
        assert!(Path::new(&exported.db_backup_path).exists());
        assert!(Path::new(&exported.csv_backup_path).exists());

        db.ack_outbox_batch(&["op-1".to_string()]);
        let st2 = db.get_status();
        assert_eq!(st2.pending_outbox_count, 0);

        drop(db);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_local_counters_persistent_monotonic_seq() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_sqlite_counter_test_{}_{}",
            std::process::id(),
            now_ms()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let db_path = base_dir.join("eliana_pos_local.db");

        {
            let db = LocalPosDb::open(db_path.clone()).expect("open sqlite wal 1");
            assert_eq!(db.next_persistent_seq("off_op_seq"), 1);
            assert_eq!(db.next_persistent_seq("off_op_seq"), 2);
            assert_eq!(db.next_persistent_seq("rc_off_seq"), 1);
            assert_eq!(db.next_persistent_seq("off_op_seq"), 3);
        }

        // Reabrir desde disco sin reiniciar a 1
        {
            let db2 = LocalPosDb::open(db_path.clone()).expect("open sqlite wal 2");
            assert_eq!(db2.next_persistent_seq("off_op_seq"), 4);
            assert_eq!(db2.next_persistent_seq("off_op_seq"), 5);
            assert_eq!(db2.next_persistent_seq("rc_off_seq"), 2);
        }

        let _ = fs::remove_dir_all(&base_dir);
    }
}
