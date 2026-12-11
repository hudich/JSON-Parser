// JSON Parser — оболочка для Windows и Linux на Tauri 2.
// Окно с системным веб-движком (WebView2 / WebKitGTK), в котором работает тот же
// интерфейс, что и в macOS-версии (папка Resources). Здесь: мост JS ↔ Rust,
// буфер обмена, открытие файлов, тема окна, история сессий на диске и проверка обновлений.
// Протокол сообщений совпадает с Swift-оболочкой (Sources/JSONParser.swift).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const REPO: &str = "hudich/JSON-Parser";

#[derive(Default)]
struct Shared {
    ready: bool,          // страница загрузилась и прислала «ready»
    pending: Vec<Value>,  // сообщения, отправленные до готовности страницы
    quitting: bool,
}

struct AppState(Mutex<Shared>);

/// Отправляет сообщение странице: window.__native(msg)
fn send(app: &AppHandle, msg: Value) {
    {
        let state = app.state::<AppState>();
        let mut s = state.0.lock().unwrap();
        if !s.ready {
            s.pending.push(msg);
            return;
        }
    }
    let _ = app.emit("native", msg);
}

// ---------------------------------------------------------------- История

fn hist_dir(app: &AppHandle) -> PathBuf {
    let base = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("JSONParser"));
    let dir = base.join("History");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn safe_id(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    if !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Some(s.to_string())
    } else {
        None
    }
}

fn file_of(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json.txt"))
}

fn read_index(dir: &Path) -> Vec<Value> {
    fs::read_to_string(dir.join("index.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
}

fn write_index(dir: &Path, idx: &[Value]) {
    if let Ok(s) = serde_json::to_string(idx) {
        let tmp = dir.join("index.json.tmp");
        if fs::write(&tmp, s).is_ok() {
            let _ = fs::rename(&tmp, dir.join("index.json"));
        }
    }
}

fn history(app: &AppHandle, op: &str, body: &Value) -> Value {
    let dir = hist_dir(app);
    match op {
        "list" => Value::Array(
            read_index(&dir)
                .into_iter()
                .filter(|m| safe_id(&m["id"]).map(|id| file_of(&dir, &id).exists()).unwrap_or(false))
                .collect(),
        ),
        "save" => {
            let meta = &body["meta"];
            match (safe_id(&meta["id"]), body["text"].as_str()) {
                (Some(id), Some(text)) => {
                    let _ = fs::write(file_of(&dir, &id), text);
                    let mut idx: Vec<Value> = read_index(&dir)
                        .into_iter()
                        .filter(|m| m["id"].as_str() != Some(id.as_str()))
                        .collect();
                    idx.insert(0, meta.clone());
                    write_index(&dir, &idx);
                    Value::Bool(true)
                }
                _ => Value::Null,
            }
        }
        "load" => safe_id(&body["id"])
            .and_then(|id| fs::read_to_string(file_of(&dir, &id)).ok())
            .map(Value::String)
            .unwrap_or(Value::Null),
        "delete" => {
            if let Some(id) = safe_id(&body["id"]) {
                let _ = fs::remove_file(file_of(&dir, &id));
                let idx: Vec<Value> = read_index(&dir)
                    .into_iter()
                    .filter(|m| m["id"].as_str() != Some(id.as_str()))
                    .collect();
                write_index(&dir, &idx);
            }
            Value::Bool(true)
        }
        "clear" => {
            if let Ok(rd) = fs::read_dir(&dir) {
                for e in rd.flatten() {
                    let n = e.file_name().to_string_lossy().to_string();
                    if n.ends_with(".json.txt") || n == "index.json" {
                        let _ = fs::remove_file(e.path());
                    }
                }
            }
            Value::Bool(true)
        }
        _ => Value::Null,
    }
}

// ---------------------------------------------------------------- Файлы

fn read_text(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    })
}

fn open_path(app: &AppHandle, path: PathBuf) {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    match read_text(&path) {
        Some(text) => send(app, json!({ "type": "receive", "text": text, "source": "file", "name": name })),
        None => send(app, json!({ "type": "call", "fn": "toastKey", "arg": "toast.readFail" })),
    }
}

// ---------------------------------------------------------------- Обновления

fn version_newer(a: &str, b: &str) -> bool {
    let parts = |s: &str| -> Vec<u64> {
        s.split('.')
            .map(|x| x.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse::<u64>().unwrap_or(0))
            .collect()
    };
    let (pa, pb) = (parts(a), parts(b));
    for i in 0..pa.len().max(pb.len()) {
        let x = *pa.get(i).unwrap_or(&0);
        let y = *pb.get(i).unwrap_or(&0);
        if x != y {
            return x > y;
        }
    }
    false
}

/// Проверяет последний релиз на GitHub. Обновление на Windows и Linux пока ставится
/// со страницы релиза: страница показывает кнопку «Скачать» (install = "page").
fn check_updates(app: AppHandle, manual: bool) {
    std::thread::spawn(move || {
        let current = app.package_info().version.to_string();
        let mut out = json!({ "type": "update", "current": current, "manual": manual });
        let url = format!("https://api.github.com/repos/{REPO}/releases/latest");
        let resp = ureq::get(&url)
            .set("User-Agent", &format!("JSONParser/{current}"))
            .set("Accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(20))
            .call();
        match resp {
            Ok(r) => match r.into_json::<Value>() {
                Ok(j) => {
                    let version = j["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
                    if !version.is_empty() && version_newer(&version, &current) {
                        let notes: String = j["body"].as_str().unwrap_or("").chars().take(4000).collect();
                        out["state"] = json!("available");
                        out["version"] = json!(version);
                        out["notes"] = json!(notes);
                        out["page"] = j["html_url"].clone();
                        out["install"] = json!("page");
                    } else {
                        out["state"] = json!("latest");
                    }
                }
                Err(_) => {
                    out["state"] = json!("error");
                    out["error"] = json!("offline");
                }
            },
            Err(ureq::Error::Status(404, _)) => out["state"] = json!("latest"),
            Err(_) => {
                out["state"] = json!("error");
                out["error"] = json!("offline");
            }
        }
        send(&app, out);
    });
}

// ---------------------------------------------------------------- Мост

#[tauri::command]
fn native(app: AppHandle, msg: Value) {
    let action = msg["action"].as_str().unwrap_or("").to_string();
    match action.as_str() {
        "ready" => {
            let queued = {
                let state = app.state::<AppState>();
                let mut s = state.0.lock().unwrap();
                s.ready = true;
                std::mem::take(&mut s.pending)
            };
            for m in queued {
                let _ = app.emit("native", m);
            }
        }
        "copy" => {
            let _ = app.clipboard().write_text(msg["text"].as_str().unwrap_or("").to_string());
        }
        "paste" => {
            let text = app.clipboard().read_text().unwrap_or_default();
            send(&app, json!({ "type": "receive", "text": text, "source": "paste" }));
        }
        "open" => {
            let handle = app.clone();
            app.dialog().file().pick_file(move |picked| {
                if let Some(p) = picked.and_then(|f| f.into_path().ok()) {
                    open_path(&handle, p);
                }
            });
        }
        "theme" => {
            if let Some(w) = app.get_webview_window("main") {
                let theme = match msg["value"].as_str() {
                    Some("light") => Some(Theme::Light),
                    Some("dark") => Some(Theme::Dark),
                    _ => None,
                };
                let _ = w.set_theme(theme);
            }
        }
        "hist" => {
            let handle = app.clone();
            std::thread::spawn(move || {
                let op = msg["op"].as_str().unwrap_or("").to_string();
                let result = history(&handle, &op, &msg);
                send(&handle, json!({ "type": "reply", "reqId": msg["reqId"].clone(), "result": result }));
            });
        }
        "update" => match msg["op"].as_str() {
            Some("check") => check_updates(app.clone(), msg["manual"].as_bool().unwrap_or(false)),
            _ => {}
        },
        "openURL" => {
            if let Some(url) = msg["url"].as_str() {
                if url.starts_with(&format!("https://github.com/{REPO}")) {
                    let _ = app.opener().open_url(url, None::<&str>);
                }
            }
        }
        "quitReady" => app.exit(0),
        _ => {} // «menu» и прочее — только для macOS
    }
}

/// Идентификатор приложения для панели задач Windows. Совпадает с тем, что установщик
/// записывает в ярлыки, — тогда окно связано с ярлыком из «Пуска» (иконка, закрепление).
#[cfg(windows)]
fn set_app_user_model_id() {
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    let id: Vec<u16> = "io.github.hudich.jsonparser".encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        SetCurrentProcessExplicitAppUserModelID(id.as_ptr());
    }
}

fn main() {
    #[cfg(windows)]
    set_app_user_model_id();

    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState(Mutex::new(Shared::default())))
        .invoke_handler(tauri::generate_handler![native])
        .setup(|app| {
            // язык системы и версия — странице до загрузки скриптов
            let lang = sys_locale::get_locale().unwrap_or_else(|| "en".to_string());
            let version = app.package_info().version.to_string();
            let init = format!(
                "window.__nativeLang={};window.__nativeVersion={};",
                serde_json::to_string(&lang)?,
                serde_json::to_string(&version)?
            );
            // иконка окна (панель задач, Alt+Tab) — явно, окно создаётся из кода
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128@2x.png"))?;
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("JSON Parser")
                .inner_size(1320.0, 820.0)
                .min_inner_size(900.0, 520.0)
                .initialization_script(&init)
                .disable_drag_drop_handler() // перетаскивание файлов обрабатывает страница
                .icon(icon)?
                .build()?;

            // файл, переданный при запуске («Открыть с помощью» или из командной строки)
            if let Some(arg) = std::env::args().skip(1).find(|a| !a.starts_with('-')) {
                let path = PathBuf::from(arg);
                if path.is_file() {
                    open_path(&app.handle().clone(), path);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // перед закрытием даём странице дописать текущую сессию в историю
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle().clone();
                let proceed = {
                    let state = app.state::<AppState>();
                    let mut s = state.0.lock().unwrap();
                    if s.ready && !s.quitting {
                        s.quitting = true;
                        true
                    } else {
                        false
                    }
                };
                if proceed {
                    api.prevent_close();
                    send(&app, json!({ "type": "call", "fn": "flushAndQuit" }));
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_secs(3));
                        app.exit(0);
                    });
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running JSON Parser");
}
