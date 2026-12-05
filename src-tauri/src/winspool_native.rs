use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsPrinterDetail {
    pub name: String,
    pub port_name: String,
    pub driver_name: String,
    pub share_name: String,
    pub is_default: bool,
    pub is_network_port: bool,
    pub status: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrinterTargetKind {
    WindowsSpooler(String),
    TcpRaw(String),
}

pub fn is_virtual_document_printer(name: &str, port_name: &str) -> bool {
    let low = name.trim().to_ascii_lowercase();
    let low_port = port_name.trim().to_ascii_lowercase();
    if low.is_empty() {
        return true;
    }
    if low.starts_with("microsoft print to pdf")
        || low.starts_with("microsoft xps")
        || low.contains("onenote")
        || low == "fax"
        || low == "adobe pdf"
        || low.starts_with("foxit ")
        || low.starts_with("cutepdf")
        || low.starts_with("pdfcreator")
    {
        return true;
    }
    if low_port == "portprompt:" || low_port == "nul:" || low_port.starts_with("shrpub") {
        return true;
    }
    false
}

pub fn looks_like_ipv4_or_host_port(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let host_part = trimmed.split(':').next().unwrap_or("").trim();
    let octets: Vec<&str> = host_part.split('.').collect();
    if octets.len() == 4 && octets.iter().all(|o| !o.is_empty() && o.chars().all(|c| c.is_ascii_digit())) {
        return true;
    }
    if let Some((_, port_str)) = trimmed.rsplit_once(':') {
        if !port_str.is_empty() && port_str.chars().all(|c| c.is_ascii_digit()) && !trimmed.contains('\\') && !trimmed.contains(' ') {
            return true;
        }
    }
    false
}

/// Clasifica cualquier destino de impresora de forma tolerante a mayúsculas/minúsculas:
/// - `usb:Nombre`, `USB:Nombre`, `win:Nombre`, `spool:Nombre` -> Spooler nativo Windows
/// - Nombre directo de cola Windows (ej. `EPSON TM-T88V ReceiptE4`, `CAJA`, `\\PC\COCINA`) -> Spooler nativo Windows
/// - `192.168.1.200` o `192.168.1.200:9100` -> Socket TCP directo (:9100)
pub fn classify_printer_target(raw_target: &str) -> PrinterTargetKind {
    let trimmed = raw_target.trim();
    if trimmed.is_empty() {
        return PrinterTargetKind::WindowsSpooler(String::new());
    }

    let lower = trimmed.to_ascii_lowercase();
    for prefix in ["usb:", "win:", "spool:"] {
        if lower.starts_with(prefix) {
            let queue = trimmed[prefix.len()..].trim().to_string();
            return PrinterTargetKind::WindowsSpooler(queue);
        }
    }

    if looks_like_ipv4_or_host_port(trimmed) {
        let addr = if trimmed.contains(':') {
            trimmed.to_string()
        } else {
            format!("{}:9100", trimmed)
        };
        return PrinterTargetKind::TcpRaw(addr);
    }

    PrinterTargetKind::WindowsSpooler(trimmed.to_string())
}

/// Construye bytes universales de apertura de cajón monedero RJ11 (24V/12V).
/// El perfil universal envía pulso secuencial seguro a Pin 2 (0x00) y Pin 5 (0x01)
/// para abrir cualquier cajón estándar sin importar el cableado interno.
pub fn build_drawer_pulse_bytes(model: Option<&str>) -> Vec<u8> {
    let code = model.unwrap_or("UNIVERSAL_RJ11").trim().to_ascii_uppercase();
    match code.as_str() {
        "STAR_TSP" | "PULSO_CAMPANA" => vec![0x07],
        "POSLINE" | "PULSO_RAPIDO" => vec![0x1B, 0x70, 0x30, 0x37, 0x79],
        "PIN_2_STD" | "CITIZEN" => vec![0x1B, 0x70, 0x00, 0x32, 0xFA],
        "PIN_5_ALT" => vec![0x1B, 0x70, 0x01, 0x32, 0xFA],
        // Universal por defecto (incluye compatibilidad con perfiles legados)
        _ => vec![0x1B, 0x70, 0x00, 0x19, 0x78, 0x1B, 0x70, 0x01, 0x19, 0x78],
    }
}

#[cfg(target_os = "windows")]
mod win32 {
    use super::{is_virtual_document_printer, WindowsPrinterDetail};
    use core::ffi::c_void;
    use std::ptr;

    const PRINTER_ENUM_LOCAL: u32 = 0x0000_0002;
    const PRINTER_ENUM_CONNECTIONS: u32 = 0x0000_0004;

    #[repr(C)]
    struct PRINTER_INFO_2W {
        p_server_name: *mut u16,
        p_printer_name: *mut u16,
        p_share_name: *mut u16,
        p_port_name: *mut u16,
        p_driver_name: *mut u16,
        p_comment: *mut u16,
        p_location: *mut u16,
        p_dev_mode: *mut c_void,
        p_sep_file: *mut u16,
        p_print_processor: *mut u16,
        p_datatype: *mut u16,
        p_parameters: *mut u16,
        p_security_descriptor: *mut c_void,
        attributes: u32,
        priority: u32,
        default_priority: u32,
        start_time: u32,
        until_time: u32,
        status: u32,
        c_jobs: u32,
        average_ppm: u32,
    }

    #[repr(C)]
    struct DOC_INFO_1W {
        p_doc_name: *mut u16,
        p_output_file: *mut u16,
        p_datatype: *mut u16,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn EnumPrintersW(
            flags: u32,
            name: *mut u16,
            level: u32,
            p_printer_enum: *mut u8,
            cb_buf: u32,
            pcb_needed: *mut u32,
            pc_returned: *mut u32,
        ) -> i32;

        fn GetDefaultPrinterW(psz_buffer: *mut u16, pcch_buffer: *mut u32) -> i32;

        fn OpenPrinterW(
            p_printer_name: *mut u16,
            ph_printer: *mut *mut c_void,
            p_default: *mut c_void,
        ) -> i32;

        fn ClosePrinter(h_printer: *mut c_void) -> i32;

        fn StartDocPrinterW(
            h_printer: *mut c_void,
            level: u32,
            p_doc_info: *const DOC_INFO_1W,
        ) -> u32;

        fn EndDocPrinter(h_printer: *mut c_void) -> i32;
        fn StartPagePrinter(h_printer: *mut c_void) -> i32;
        fn EndPagePrinter(h_printer: *mut c_void) -> i32;

        fn WritePrinter(
            h_printer: *mut c_void,
            p_buf: *const c_void,
            cb_buf: u32,
            pc_written: *mut u32,
        ) -> i32;
    }

    unsafe fn pwstr_to_string(ptr_w: *const u16) -> String {
        if ptr_w.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while *ptr_w.add(len) != 0 {
            len += 1;
            if len > 4096 {
                break;
            }
        }
        let slice = std::slice::from_raw_parts(ptr_w, len);
        String::from_utf16_lossy(slice).trim().to_string()
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn get_default_printer_name() -> Option<String> {
        unsafe {
            let mut cch: u32 = 0;
            let _ = GetDefaultPrinterW(ptr::null_mut(), &mut cch);
            if cch == 0 {
                return None;
            }
            let mut buf: Vec<u16> = vec![0u16; (cch as usize) + 2];
            if GetDefaultPrinterW(buf.as_mut_ptr(), &mut cch) != 0 {
                let s = pwstr_to_string(buf.as_ptr());
                if !s.is_empty() {
                    return Some(s);
                }
            }
            None
        }
    }

    pub fn enum_printers_detailed() -> Vec<WindowsPrinterDetail> {
        let default_name = get_default_printer_name().unwrap_or_default();
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;

        unsafe {
            let _ = EnumPrintersW(
                flags,
                ptr::null_mut(),
                2,
                ptr::null_mut(),
                0,
                &mut needed,
                &mut returned,
            );
            if needed == 0 {
                return Vec::new();
            }

            let alloc_len = (needed as usize) + 256;
            let mut buffer: Vec<u64> = vec![0u64; (alloc_len + 7) / 8];
            let buf_ptr = buffer.as_mut_ptr() as *mut u8;

            let ok = EnumPrintersW(
                flags,
                ptr::null_mut(),
                2,
                buf_ptr,
                (buffer.len() * 8) as u32,
                &mut needed,
                &mut returned,
            );
            if ok == 0 || returned == 0 {
                return Vec::new();
            }

            let items = std::slice::from_raw_parts(
                buf_ptr as *const PRINTER_INFO_2W,
                returned as usize,
            );
            let mut out = Vec::with_capacity(returned as usize);

            for info in items {
                let name = pwstr_to_string(info.p_printer_name);
                let port_name = pwstr_to_string(info.p_port_name);
                if is_virtual_document_printer(&name, &port_name) {
                    continue;
                }
                let driver_name = pwstr_to_string(info.p_driver_name);
                let share_name = pwstr_to_string(info.p_share_name);
                let is_default = !default_name.is_empty() && name.eq_ignore_ascii_case(&default_name);
                let low_port = port_name.to_ascii_lowercase();
                let is_network_port = name.starts_with("\\\\")
                    || low_port.starts_with("ip_")
                    || low_port.starts_with("wsd")
                    || super::looks_like_ipv4_or_host_port(&port_name);

                out.push(WindowsPrinterDetail {
                    name,
                    port_name,
                    driver_name,
                    share_name,
                    is_default,
                    is_network_port,
                    status: info.status,
                });
            }

            out.sort_by(|a, b| b.is_default.cmp(&a.is_default).then_with(|| a.name.cmp(&b.name)));
            out
        }
    }

    pub fn resolve_queue_name(requested: &str) -> Result<String, String> {
        let trimmed = requested.trim();
        let available = enum_printers_detailed();

        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("default") || trimmed.eq_ignore_ascii_case("predeterminada") {
            if let Some(def) = available.iter().find(|p| p.is_default) {
                return Ok(def.name.clone());
            }
            if let Some(first) = available.first() {
                return Ok(first.name.clone());
            }
            return Err("No hay impresoras físicas registradas en Windows.".to_string());
        }

        if let Some(exact) = available.iter().find(|p| p.name.eq_ignore_ascii_case(trimmed)) {
            return Ok(exact.name.clone());
        }

        if let Some(by_port) = available.iter().find(|p| p.port_name.eq_ignore_ascii_case(trimmed)) {
            return Ok(by_port.name.clone());
        }

        let low_req = trimmed.to_ascii_lowercase();
        if let Some(partial) = available
            .iter()
            .find(|p| p.name.to_ascii_lowercase().contains(&low_req))
        {
            return Ok(partial.name.clone());
        }

        // Permitir intentar directamente el nombre entregado por si es una cola compartida recién mapeada
        Ok(trimmed.to_string())
    }

    pub fn write_raw_bytes(printer_name_or_hint: &str, bytes: &[u8]) -> Result<String, String> {
        let resolved_name = resolve_queue_name(printer_name_or_hint)?;
        let mut wide_printer = to_wide_null(&resolved_name);
        let mut wide_doc = to_wide_null("ELIANA POS Ticket");
        let mut wide_raw = to_wide_null("RAW");

        unsafe {
            let mut h_printer: *mut c_void = ptr::null_mut();
            let opened = OpenPrinterW(wide_printer.as_mut_ptr(), &mut h_printer, ptr::null_mut());
            if opened == 0 || h_printer.is_null() {
                let err = std::io::Error::last_os_error();
                return Err(format!(
                    "Windows Spooler no pudo abrir la impresora '{}': {}",
                    resolved_name, err
                ));
            }

            let doc_info = DOC_INFO_1W {
                p_doc_name: wide_doc.as_mut_ptr(),
                p_output_file: ptr::null_mut(),
                p_datatype: wide_raw.as_mut_ptr(),
            };

            let job_id = StartDocPrinterW(h_printer, 1, &doc_info);
            if job_id == 0 {
                let err = std::io::Error::last_os_error();
                let _ = ClosePrinter(h_printer);
                return Err(format!(
                    "Error iniciando documento RAW en '{}': {}",
                    resolved_name, err
                ));
            }

            let page_started = StartPagePrinter(h_printer) != 0;
            let mut written: u32 = 0;
            let write_ok = WritePrinter(
                h_printer,
                bytes.as_ptr() as *const c_void,
                bytes.len() as u32,
                &mut written,
            );
            let write_err = if write_ok == 0 {
                Some(std::io::Error::last_os_error())
            } else {
                None
            };

            if page_started {
                let _ = EndPagePrinter(h_printer);
            }
            let _ = EndDocPrinter(h_printer);
            let _ = ClosePrinter(h_printer);

            if let Some(err) = write_err {
                return Err(format!(
                    "Error enviando bytes RAW a '{}': {}",
                    resolved_name, err
                ));
            }
            if (written as usize) < bytes.len() {
                return Err(format!(
                    "Escritura incompleta en '{}' ({}/{} bytes)",
                    resolved_name,
                    written,
                    bytes.len()
                ));
            }

            Ok(resolved_name)
        }
    }
}

pub fn list_windows_printers_detailed_native() -> Vec<WindowsPrinterDetail> {
    #[cfg(target_os = "windows")]
    {
        win32::enum_printers_detailed()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

pub fn send_raw_to_windows_spooler(printer_name_or_hint: &str, bytes: &[u8]) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        win32::write_raw_bytes(printer_name_or_hint, bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (printer_name_or_hint, bytes);
        Err("Impresión USB / Spooler nativo solo disponible en Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_virtual_printer_filter_keeps_pos_queues() {
        assert!(is_virtual_document_printer("Microsoft Print to PDF", "PORTPROMPT:"));
        assert!(is_virtual_document_printer("OneNote for Windows 10", "nul:"));
        assert!(is_virtual_document_printer("Fax", "SHRFAX:"));
        assert!(is_virtual_document_printer("Adobe PDF", "Documents\\*.pdf"));

        assert!(!is_virtual_document_printer("EPSON TM-T88V ReceiptE4", "ESDPRT002"));
        assert!(!is_virtual_document_printer("CAJA", "USB001"));
        assert!(!is_virtual_document_printer("COCINA5", "192.168.1.200"));
        assert!(!is_virtual_document_printer("BEBIDAS", "\\\\CAJA1\\BEBIDAS"));
    }

    #[test]
    fn test_classify_printer_target_case_insensitive_and_bare_names() {
        assert_eq!(
            classify_printer_target("usb:EPSON TM-T88V ReceiptE4"),
            PrinterTargetKind::WindowsSpooler("EPSON TM-T88V ReceiptE4".to_string())
        );
        assert_eq!(
            classify_printer_target("USB:CAJA"),
            PrinterTargetKind::WindowsSpooler("CAJA".to_string())
        );
        assert_eq!(
            classify_printer_target("EPSON TM-T88V ReceiptE4"),
            PrinterTargetKind::WindowsSpooler("EPSON TM-T88V ReceiptE4".to_string())
        );
        assert_eq!(
            classify_printer_target("192.168.1.200:9100"),
            PrinterTargetKind::TcpRaw("192.168.1.200:9100".to_string())
        );
        assert_eq!(
            classify_printer_target("192.168.1.200"),
            PrinterTargetKind::TcpRaw("192.168.1.200:9100".to_string())
        );
    }

    #[test]
    fn test_drawer_pulse_universal_dual_pin() {
        let bytes = build_drawer_pulse_bytes(None);
        assert_eq!(bytes, vec![0x1B, 0x70, 0x00, 0x19, 0x78, 0x1B, 0x70, 0x01, 0x19, 0x78]);
    }

    #[test]
    fn test_windows_enum_printers_runs_without_powershell() {
        let _list = list_windows_printers_detailed_native();
    }
}
