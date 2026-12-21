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

            CREATE TABLE IF NOT EXISTS local_clientes (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                telefono TEXT DEFAULT '',
                telefono_normalizado TEXT,
                direccion TEXT DEFAULT '',
                barrio TEXT DEFAULT '',
                notas TEXT DEFAULT '',
                activo INTEGER DEFAULT 1,
                total_pedidos INTEGER DEFAULT 0,
                total_comprado REAL DEFAULT 0,
                ultima_compra_at TEXT,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_local_clientes_tel_norm ON local_clientes (telefono_normalizado);

            CREATE TABLE IF NOT EXISTS local_insumos (
                id TEXT PRIMARY KEY,
                codigo TEXT,
                nombre TEXT NOT NULL,
                categoria TEXT,
                unidad_medida TEXT,
                activo INTEGER DEFAULT 1,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_local_insumos_nombre_lower ON local_insumos (LOWER(nombre));
            "#,
        )
        .map_err(|e| format!("Error inicializando esquema SQLite local: {}", e))?;

        // Migraciones idempotentes de columnas de cuarentena (cero-pérdida de payload)
        let _ = conn.execute("ALTER TABLE sync_outbox ADD COLUMN quarantined_at_ms INTEGER", []);
        let _ = conn.execute("ALTER TABLE sync_outbox ADD COLUMN quarantine_http_status INTEGER", []);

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

            if let Some(clientes) = root.get("clientes").and_then(|v| v.as_array()) {
                let mut seen_ids: Vec<String> = Vec::with_capacity(clientes.len());
                if let Ok(mut stmt) = tx.prepare(
                    "INSERT INTO local_clientes (
                        id, nombre, telefono, telefono_normalizado, direccion, barrio,
                        notas, activo, total_pedidos, total_comprado, ultima_compra_at,
                        payload_json, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                     ON CONFLICT(id) DO UPDATE SET
                        nombre = excluded.nombre,
                        telefono = excluded.telefono,
                        telefono_normalizado = excluded.telefono_normalizado,
                        direccion = excluded.direccion,
                        barrio = excluded.barrio,
                        notas = excluded.notas,
                        activo = excluded.activo,
                        total_pedidos = excluded.total_pedidos,
                        total_comprado = excluded.total_comprado,
                        ultima_compra_at = excluded.ultima_compra_at,
                        payload_json = excluded.payload_json,
                        updated_at_ms = excluded.updated_at_ms",
                ) {
                    for c in clientes {
                        let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if id.is_empty() {
                            continue;
                        }
                        seen_ids.push(id.to_string());
                        let nombre = c.get("nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let telefono = c.get("telefono").and_then(|v| v.as_str()).unwrap_or("");
                        let tel_norm: String = telefono.chars().filter(|ch| ch.is_ascii_digit()).collect();
                        let tel_norm_opt = c
                            .get("telefono_normalizado")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .or_else(|| if !tel_norm.is_empty() { Some(tel_norm) } else { None });
                        let direccion = c.get("direccion").and_then(|v| v.as_str()).unwrap_or("");
                        let barrio = c.get("barrio").and_then(|v| v.as_str()).unwrap_or("");
                        let notas = c.get("notas").and_then(|v| v.as_str()).unwrap_or("");
                        let activo: i64 = if c.get("activo").and_then(|v| v.as_bool()).unwrap_or(true) {
                            1
                        } else {
                            0
                        };
                        let total_pedidos = c.get("total_pedidos").and_then(|v| v.as_i64()).unwrap_or(0);
                        let total_comprado = c.get("total_comprado").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let ultima_compra_at = c.get("ultima_compra_at").and_then(|v| v.as_str());
                        let _ = stmt.execute(params![
                            id,
                            nombre,
                            telefono,
                            tel_norm_opt,
                            direccion,
                            barrio,
                            notas,
                            activo,
                            total_pedidos,
                            total_comprado,
                            ultima_compra_at,
                            c.to_string(),
                            ts
                        ]);
                    }
                }
                if !seen_ids.is_empty() {
                    let placeholders: Vec<String> = (1..=seen_ids.len()).map(|i| format!("?{}", i)).collect();
                    let sql = format!("DELETE FROM local_clientes WHERE id NOT IN ({})", placeholders.join(","));
                    let param_refs: Vec<&dyn rusqlite::ToSql> = seen_ids.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
                    let _ = tx.execute(&sql, param_refs.as_slice());
                } else {
                    let _ = tx.execute("DELETE FROM local_clientes", []);
                }
            }

            if let Some(insumos) = root.get("insumos").and_then(|v| v.as_array()) {
                let mut seen_ins_ids: Vec<String> = Vec::with_capacity(insumos.len());
                if let Ok(mut stmt) = tx.prepare(
                    "INSERT INTO local_insumos (
                        id, codigo, nombre, categoria, unidad_medida, activo, payload_json, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(id) DO UPDATE SET
                        codigo = excluded.codigo,
                        nombre = excluded.nombre,
                        categoria = excluded.categoria,
                        unidad_medida = excluded.unidad_medida,
                        activo = excluded.activo,
                        payload_json = excluded.payload_json,
                        updated_at_ms = excluded.updated_at_ms",
                ) {
                    for ins in insumos {
                        let id = ins.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if id.is_empty() {
                            continue;
                        }
                        seen_ins_ids.push(id.to_string());
                        let codigo = ins.get("codigo").and_then(|v| v.as_str());
                        let nombre = ins.get("nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let categoria = ins.get("categoria").and_then(|v| v.as_str());
                        let unidad_medida = ins.get("unidad_medida").and_then(|v| v.as_str());
                        let activo: i64 = if ins.get("activo").and_then(|v| v.as_bool()).unwrap_or(true) {
                            1
                        } else {
                            0
                        };
                        let _ = stmt.execute(params![
                            id,
                            codigo,
                            nombre,
                            categoria,
                            unidad_medida,
                            activo,
                            ins.to_string(),
                            ts
                        ]);
                    }
                }
                if !seen_ins_ids.is_empty() {
                    let placeholders: Vec<String> = (1..=seen_ins_ids.len()).map(|i| format!("?{}", i)).collect();
                    let sql = format!("DELETE FROM local_insumos WHERE id NOT IN ({})", placeholders.join(","));
                    let param_refs: Vec<&dyn rusqlite::ToSql> = seen_ins_ids.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
                    let _ = tx.execute(&sql, param_refs.as_slice());
                } else {
                    let _ = tx.execute("DELETE FROM local_insumos", []);
                }
            }

            if let Some(movs) = root.get("movimientosEfectivoTurno").and_then(|v| v.as_array()) {
                if let Ok(mut stmt) = tx.prepare(
                    "INSERT INTO local_movimientos_caja (
                        id, fecha, caja_nombre, tipo, clasificacion, categoria, concepto, valor, payload_json, updated_at_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                     ON CONFLICT(id) DO UPDATE SET
                        fecha = excluded.fecha,
                        caja_nombre = excluded.caja_nombre,
                        tipo = excluded.tipo,
                        clasificacion = excluded.clasificacion,
                        categoria = excluded.categoria,
                        concepto = excluded.concepto,
                        valor = excluded.valor,
                        payload_json = excluded.payload_json,
                        updated_at_ms = excluded.updated_at_ms",
                ) {
                    for m in movs {
                        let id = m.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if id.is_empty() {
                            continue;
                        }
                        let fecha = m.get("fecha").and_then(|v| v.as_str()).unwrap_or("");
                        let caja_nombre = m.get("caja_nombre").and_then(|v| v.as_str()).unwrap_or("");
                        let tipo = m.get("tipo").and_then(|v| v.as_str()).unwrap_or("");
                        let clasificacion = m.get("clasificacion").and_then(|v| v.as_str()).unwrap_or("");
                        let categoria = m.get("categoria").and_then(|v| v.as_str()).unwrap_or("");
                        let concepto = m
                            .get("concepto")
                            .or_else(|| m.get("movimiento"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let valor = m
                            .get("valor")
                            .or_else(|| m.get("monto"))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        let _ = stmt.execute(params![
                            id,
                            fecha,
                            caja_nombre,
                            tipo,
                            clasificacion,
                            categoria,
                            concepto,
                            valor,
                            m.to_string(),
                            ts
                        ]);
                    }
                }
            }
        }

        let _ = tx.commit();
    }

    pub fn list_local_insumos(&self) -> Vec<serde_json::Value> {
        let Ok(guard) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = guard.prepare(
            "SELECT payload_json FROM local_insumos WHERE activo = 1 ORDER BY LOWER(nombre) ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| row.get::<_, String>(0));
        match rows {
            Ok(iter) => iter
                .flatten()
                .filter_map(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .collect(),
            Err(_) => Vec::new(),
        }
    }

    #[allow(dead_code)]
    pub fn list_local_clientes(&self) -> Vec<serde_json::Value> {
        let Ok(guard) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = guard.prepare(
            "SELECT payload_json FROM local_clientes ORDER BY LOWER(nombre) ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| row.get::<_, String>(0));
        match rows {
            Ok(iter) => iter
                .flatten()
                .filter_map(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .collect(),
            Err(_) => Vec::new(),
        }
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

    pub fn quarantine_outbox_op(
        &self,
        op_id: &str,
        fallback_payload_json: Option<&str>,
        reason: &str,
        http_status: Option<i64>,
    ) -> bool {
        let clean_id = op_id.trim();
        if clean_id.is_empty() {
            return false;
        }
        let ts = now_ms();
        let Ok(mut guard) = self.conn.lock() else {
            return false;
        };
        let Ok(tx) = guard.transaction() else {
            return false;
        };
        let updated = tx
            .execute(
                "UPDATE sync_outbox
                 SET status = 'QUARANTINE',
                     last_error = ?2,
                     quarantined_at_ms = ?3,
                     quarantine_http_status = ?4,
                     retries = retries + 1
                 WHERE op_id = ?1",
                params![clean_id, reason, ts, http_status],
            )
            .unwrap_or(0);
        if updated == 0 {
            if let Some(raw_payload) = fallback_payload_json {
                let parsed = serde_json::from_str::<serde_json::Value>(raw_payload).ok();
                let action = parsed
                    .as_ref()
                    .and_then(|v| v.get("action"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("UNKNOWN")
                    .to_string();
                let idemp = parsed
                    .as_ref()
                    .and_then(|v| v.get("idempotency_key"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("quarantine:{}", clean_id));
                let _ = tx.execute(
                    "INSERT INTO sync_outbox (
                        op_id, idempotency_key, action, payload_json, status, retries,
                        next_retry_ms, last_error, created_at_ms, quarantined_at_ms, quarantine_http_status
                     ) VALUES (?1, ?2, ?3, ?4, 'QUARANTINE', 1, 0, ?5, ?6, ?6, ?7)
                     ON CONFLICT(op_id) DO UPDATE SET
                        status = 'QUARANTINE',
                        last_error = excluded.last_error,
                        quarantined_at_ms = excluded.quarantined_at_ms,
                        quarantine_http_status = excluded.quarantine_http_status",
                    params![clean_id, idemp, action, raw_payload, reason, ts, http_status],
                );
            } else {
                return false;
            }
        }
        tx.commit().is_ok()
    }

    pub fn list_pending_outbox(&self) -> Vec<serde_json::Value> {
        let Ok(guard) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = guard.prepare(
            "SELECT seq, op_id, payload_json
             FROM sync_outbox
             WHERE status = 'PENDING'
             ORDER BY seq ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            let seq: i64 = row.get(0)?;
            let op_id: String = row.get(1)?;
            let payload_json: String = row.get(2)?;
            let mut val: serde_json::Value = serde_json::from_str(&payload_json)
                .unwrap_or_else(|_| serde_json::json!({ "op_id": op_id, "raw": payload_json }));
            if let Some(obj) = val.as_object_mut() {
                if obj.get("seq").and_then(|v| v.as_i64()).is_none() {
                    obj.insert("seq".to_string(), serde_json::json!(seq));
                }
                if obj.get("op_id").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                    obj.insert("op_id".to_string(), serde_json::json!(op_id));
                }
            }
            Ok(val)
        });
        match rows {
            Ok(iter) => iter.flatten().collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn get_quarantined_ops(&self) -> Vec<serde_json::Value> {
        let Ok(guard) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = guard.prepare(
            "SELECT seq, op_id, action, payload_json, last_error, quarantined_at_ms,
                    quarantine_http_status, retries, created_at_ms
             FROM sync_outbox
             WHERE status = 'QUARANTINE'
             ORDER BY seq ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            let seq: i64 = row.get(0)?;
            let op_id: String = row.get(1)?;
            let action: String = row.get(2)?;
            let payload_json: String = row.get(3)?;
            let reason: Option<String> = row.get(4).ok();
            let quarantined_at_ms: Option<i64> = row.get(5).ok();
            let http_status: Option<i64> = row.get(6).ok();
            let retries: i64 = row.get(7).unwrap_or(0);
            let created_at_ms: i64 = row.get(8).unwrap_or(0);
            let payload_val: serde_json::Value = serde_json::from_str(&payload_json)
                .unwrap_or_else(|_| serde_json::json!({ "raw": payload_json }));
            Ok(serde_json::json!({
                "seq": seq,
                "op_id": op_id,
                "action": action,
                "payload": payload_val,
                "reason": reason.unwrap_or_default(),
                "http_status": http_status,
                "quarantined_at_ms": quarantined_at_ms.unwrap_or(0),
                "retries": retries,
                "created_at_ms": created_at_ms,
            }))
        });
        match rows {
            Ok(iter) => iter.flatten().collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn auto_requeue_quarantine_for_version(&self, heal_tag: &str) -> usize {
        let clean_tag = heal_tag.trim();
        if clean_tag.is_empty() {
            return 0;
        }
        let Ok(mut guard) = self.conn.lock() else {
            return 0;
        };
        let current_tag: Option<String> = guard
            .query_row(
                "SELECT value_json FROM kv_snapshot WHERE key = 'sync_autoheal_version'",
                [],
                |row| row.get(0),
            )
            .ok();
        if current_tag.as_deref() == Some(clean_tag) {
            return 0;
        }
        let Ok(tx) = guard.transaction() else {
            return 0;
        };
        let requeued = tx
            .execute(
                "UPDATE sync_outbox
                 SET status = 'PENDING',
                     retries = 0,
                     next_retry_ms = 0,
                     quarantined_at_ms = NULL
                 WHERE status = 'QUARANTINE'",
                [],
            )
            .unwrap_or(0);
        let ts = now_ms();
        let _ = tx.execute(
            "INSERT INTO kv_snapshot (key, value_json, updated_at_ms)
             VALUES ('sync_autoheal_version', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at_ms = excluded.updated_at_ms",
            params![clean_tag, ts],
        );
        if tx.commit().is_err() {
            return 0;
        }
        requeued
    }

    pub fn retry_quarantined_ops(&self, op_id: Option<&str>) -> Vec<serde_json::Value> {
        let Ok(mut guard) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(tx) = guard.transaction() else {
            return Vec::new();
        };
        let mut restored: Vec<(String, String)> = Vec::new();
        if let Some(target_id) = op_id.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if let Ok(mut stmt) = tx.prepare(
                "SELECT op_id, payload_json FROM sync_outbox
                 WHERE status = 'QUARANTINE' AND op_id = ?1
                 ORDER BY seq ASC",
            ) {
                if let Ok(rows) = stmt.query_map(params![target_id], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                }) {
                    for r in rows.flatten() {
                        restored.push(r);
                    }
                }
            }
            if !restored.is_empty() {
                let _ = tx.execute(
                    "UPDATE sync_outbox
                     SET status = 'PENDING', next_retry_ms = 0, quarantined_at_ms = NULL
                     WHERE status = 'QUARANTINE' AND op_id = ?1",
                    params![target_id],
                );
            }
        } else {
            if let Ok(mut stmt) = tx.prepare(
                "SELECT op_id, payload_json FROM sync_outbox
                 WHERE status = 'QUARANTINE'
                 ORDER BY seq ASC",
            ) {
                if let Ok(rows) = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                }) {
                    for r in rows.flatten() {
                        restored.push(r);
                    }
                }
            }
            if !restored.is_empty() {
                let _ = tx.execute(
                    "UPDATE sync_outbox
                     SET status = 'PENDING', next_retry_ms = 0, quarantined_at_ms = NULL
                     WHERE status = 'QUARANTINE'",
                    [],
                );
            }
        }
        if tx.commit().is_err() {
            return Vec::new();
        }
        restored
            .into_iter()
            .filter_map(|(_, raw)| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .collect()
    }

    pub fn discard_quarantined_op(&self, op_id: &str) -> bool {
        let clean_id = op_id.trim();
        if clean_id.is_empty() {
            return false;
        }
        let Ok(guard) = self.conn.lock() else {
            return false;
        };
        guard
            .execute(
                "DELETE FROM sync_outbox WHERE status = 'QUARANTINE' AND op_id = ?1",
                params![clean_id],
            )
            .map(|rows| rows > 0)
            .unwrap_or(false)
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

    #[test]
    fn test_quarantine_persist_reopen_and_retry_without_payload_loss() {
        let base_dir = std::env::temp_dir().join(format!(
            "eliana_sqlite_quarantine_test_{}_{}",
            std::process::id(),
            now_ms()
        ));
        let _ = fs::remove_dir_all(&base_dir);
        let db_path = base_dir.join("eliana_pos_local.db");

        let original_payload = serde_json::json!({
            "op_id": "op-q-1",
            "idempotency_key": "idemp-q-1",
            "action": "FACTURAR_ORDEN",
            "orden_id": "22222222-2222-4222-8222-222222222222",
            "consecutivo_offline": "OFF-C1-261219-0007",
            "gran_total": 45000,
            "observaciones": "Sin cebolla"
        })
        .to_string();

        {
            let db = LocalPosDb::open(db_path.clone()).expect("open sqlite 1");
            db.enqueue_outbox("op-q-1", "idemp-q-1", "FACTURAR_ORDEN", &original_payload);
            assert_eq!(db.get_status().pending_outbox_count, 1);

            let ok = db.quarantine_outbox_op("op-q-1", None, "HTTP 400: Error de prueba", Some(400));
            assert!(ok);
            assert_eq!(db.get_status().pending_outbox_count, 0);
        }

        // Reabrir DB desde disco (simula reinicio de Windows)
        {
            let db2 = LocalPosDb::open(db_path.clone()).expect("open sqlite 2");
            assert_eq!(db2.get_status().pending_outbox_count, 0);
            let q = db2.get_quarantined_ops();
            assert_eq!(q.len(), 1);
            assert_eq!(q[0]["op_id"], "op-q-1");
            assert_eq!(q[0]["http_status"], 400);
            assert_eq!(q[0]["payload"]["consecutivo_offline"], "OFF-C1-261219-0007");
            assert_eq!(q[0]["payload"]["observaciones"], "Sin cebolla");
            assert_eq!(q[0]["payload"]["gran_total"], 45000);

            let restored = db2.retry_quarantined_ops(Some("op-q-1"));
            assert_eq!(restored.len(), 1);
            assert_eq!(restored[0]["op_id"], "op-q-1");
            assert_eq!(restored[0]["gran_total"], 45000);
            assert_eq!(db2.get_quarantined_ops().len(), 0);
            assert_eq!(db2.get_status().pending_outbox_count, 1);
        }

        let _ = fs::remove_dir_all(&base_dir);
    }
}
