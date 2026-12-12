use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;

const INDEX_FALLBACK: &str = include_str!("../web/index.html");
const STYLES_FALLBACK: &str = include_str!("../web/styles.css");
const DATA_FALLBACK: &str = include_str!("../web/data.js");
const APP_FALLBACK: &str = include_str!("../web/app.js");
const BOOTSTRAP_CSS_FALLBACK: &str = include_str!("../web/vendor/bootstrap.min.css");
const BOOTSTRAP_JS_FALLBACK: &str = include_str!("../web/vendor/bootstrap.bundle.min.js");
const MAX_BODY_SIZE: usize = 512 * 1024;

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut no_open = false;
    let mut requested_port: Option<u16> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--no-open" => no_open = true,
            "--port" => {
                if i + 1 < args.len() {
                    if let Ok(p) = args[i + 1].parse::<u16>() {
                        requested_port = Some(p);
                    }
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }

    let base_dir = detect_base_dir();
    let progress_path = base_dir.join("progress.json");
    let progress_lock = Arc::new(Mutex::new(()));

    let (listener, port) = bind_server(requested_port).unwrap_or_else(|e| {
        eprintln!("No se pudo iniciar el servidor en 127.0.0.1: {}", e);
        std::process::exit(1);
    });

    let url = format!("http://127.0.0.1:{}", port);
    println!("============================================================");
    println!("  Modulo 7 - Repaso y Simulacro de Examen (Servidor Rust)");
    println!("  Abre en tu navegador: {}", url);
    println!("  Progreso guardado en: {}", progress_path.display());
    println!("  Presiona Ctrl+C en esta ventana para cerrar el servidor.");
    println!("============================================================");

    if !no_open {
        let _ = Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn();
    }

    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                let dir_clone = base_dir.clone();
                let prog_clone = progress_path.clone();
                let lock_clone = Arc::clone(&progress_lock);
                thread::spawn(move || {
                    handle_client(stream, &dir_clone, &prog_clone, &lock_clone);
                });
            }
            Err(err) => {
                eprintln!("Error aceptando conexion: {}", err);
            }
        }
    }
}

fn detect_base_dir() -> PathBuf {
    if let Ok(cwd) = env::current_dir() {
        if cwd.join("web").join("index.html").exists() {
            return cwd;
        }
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            if exe_dir.join("web").join("index.html").exists() {
                return exe_dir.to_path_buf();
            }
            // Fallback típico cuando se ejecuta target\release\modulo7_web.exe
            if let Some(p1) = exe_dir.parent() {
                if let Some(p2) = p1.parent() {
                    if p2.join("web").join("index.html").exists() {
                        return p2.to_path_buf();
                    }
                }
            }
            return exe_dir.to_path_buf();
        }
    }
    PathBuf::from(".")
}

fn bind_server(requested: Option<u16>) -> std::io::Result<(TcpListener, u16)> {
    if let Some(p) = requested {
        let listener = TcpListener::bind(("127.0.0.1", p))?;
        return Ok((listener, p));
    }
    for p in 8080..=8090 {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", p)) {
            return Ok((listener, p));
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AddrInUse,
        "Todos los puertos del 8080 al 8090 estan ocupados",
    ))
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    let mut buffer: Vec<u8> = Vec::with_capacity(4096);
    let mut temp = [0u8; 2048];
    let header_end;

    loop {
        let n = match stream.read(&mut temp) {
            Ok(0) => return None,
            Ok(n) => n,
            Err(_) => return None,
        };
        buffer.extend_from_slice(&temp[..n]);
        if let Some(pos) = find_header_end(&buffer) {
            header_end = pos;
            break;
        }
        if buffer.len() > 32 * 1024 {
            return None;
        }
    }

    let header_bytes = &buffer[..header_end];
    let header_str = String::from_utf8_lossy(header_bytes);
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let raw_target = parts.next()?.to_string();
    let path = raw_target.split('?').next().unwrap_or("/").to_string();

    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("Content-Length") {
                content_length = v.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    if content_length > MAX_BODY_SIZE {
        return Some(("TOO_LARGE".to_string(), path, Vec::new()));
    }

    let body_start = header_end + 4;
    let mut body = Vec::with_capacity(content_length);
    if buffer.len() > body_start {
        let already = &buffer[body_start..];
        let take = already.len().min(content_length);
        body.extend_from_slice(&already[..take]);
    }

    while body.len() < content_length {
        let remaining = content_length - body.len();
        let to_read = remaining.min(temp.len());
        let n = match stream.read(&mut temp[..to_read]) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        body.extend_from_slice(&temp[..n]);
    }

    Some((method, path, body))
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn load_asset(base_dir: &Path, rel_path: &str, fallback: &str) -> String {
    let mut path = base_dir.join("web");
    for seg in rel_path.split('/') {
        path = path.join(seg);
    }
    fs::read_to_string(path).unwrap_or_else(|_| fallback.to_string())
}

fn handle_client(
    mut stream: TcpStream,
    base_dir: &Path,
    progress_path: &Path,
    progress_lock: &Arc<Mutex<()>>,
) {
    let Some((method, path, body)) = read_http_request(&mut stream) else {
        return;
    };

    if method == "TOO_LARGE" {
        send_response(
            &mut stream,
            "413 Payload Too Large",
            "application/json; charset=utf-8",
            br#"{"error":"Payload too large"}"#,
        );
        return;
    }

    match (method.as_str(), path.as_str()) {
        ("GET", "/") | ("GET", "/index.html") => {
            let html = load_asset(base_dir, "index.html", INDEX_FALLBACK);
            send_response(&mut stream, "200 OK", "text/html; charset=utf-8", html.as_bytes());
        }
        ("GET", "/styles.css") => {
            let css = load_asset(base_dir, "styles.css", STYLES_FALLBACK);
            send_response(&mut stream, "200 OK", "text/css; charset=utf-8", css.as_bytes());
        }
        ("GET", "/vendor/bootstrap.min.css") => {
            let css = load_asset(base_dir, "vendor/bootstrap.min.css", BOOTSTRAP_CSS_FALLBACK);
            send_response(&mut stream, "200 OK", "text/css; charset=utf-8", css.as_bytes());
        }
        ("GET", "/vendor/bootstrap.bundle.min.js") => {
            let js = load_asset(base_dir, "vendor/bootstrap.bundle.min.js", BOOTSTRAP_JS_FALLBACK);
            send_response(
                &mut stream,
                "200 OK",
                "application/javascript; charset=utf-8",
                js.as_bytes(),
            );
        }
        ("GET", "/data.js") => {
            let js = load_asset(base_dir, "data.js", DATA_FALLBACK);
            send_response(
                &mut stream,
                "200 OK",
                "application/javascript; charset=utf-8",
                js.as_bytes(),
            );
        }
        ("GET", "/app.js") => {
            let js = load_asset(base_dir, "app.js", APP_FALLBACK);
            send_response(
                &mut stream,
                "200 OK",
                "application/javascript; charset=utf-8",
                js.as_bytes(),
            );
        }
        ("GET", "/api/health") => {
            send_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                br#"{"status":"ok","app":"Modulo 7 English Trainer","runtime":"Rust"}"#,
            );
        }
        ("GET", "/api/progress") => {
            let _guard = progress_lock.lock();
            let content = fs::read_to_string(progress_path).unwrap_or_else(|_| "{}".to_string());
            let trimmed = content.trim();
            let safe_json = if trimmed.starts_with('{') && trimmed.ends_with('}') {
                trimmed
            } else {
                "{}"
            };
            send_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                safe_json.as_bytes(),
            );
        }
        ("POST", "/api/progress") => {
            let text = String::from_utf8_lossy(&body);
            let trimmed = text.trim();
            if !(trimmed.starts_with('{') && trimmed.ends_with('}')) {
                send_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    br#"{"error":"Invalid JSON object"}"#,
                );
                return;
            }
            let _guard = progress_lock.lock();
            match fs::write(progress_path, trimmed.as_bytes()) {
                Ok(_) => send_response(
                    &mut stream,
                    "200 OK",
                    "application/json; charset=utf-8",
                    br#"{"saved":true}"#,
                ),
                Err(_) => send_response(
                    &mut stream,
                    "500 Internal Server Error",
                    "application/json; charset=utf-8",
                    br#"{"error":"Failed to save progress"}"#,
                ),
            }
        }
        _ => {
            send_response(
                &mut stream,
                "404 Not Found",
                "text/plain; charset=utf-8",
                b"404 Not Found",
            );
        }
    }
}

fn send_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}
