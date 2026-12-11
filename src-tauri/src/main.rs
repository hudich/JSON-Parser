// JSON Parser — оболочка для Windows и Linux на Tauri 2.
// Окно с системным веб-движком (WebView2 / WebKitGTK), в котором работает тот же
// интерфейс, что и в macOS-версии (папка Resources). Здесь: мост JS ↔ Rust,
// буфер обмена, открытие файлов, тема окна, меню, история сессий на диске и обновления.
// Протокол сообщений совпадает с Swift-оболочкой (Sources/JSONParser.swift).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::menu::{Menu, MenuBuilder, MenuEvent, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

const REPO: &str = "hudich/JSON-Parser";

/// Отпечаток исходников, из которых собрана программа (tools/src-hash.js, задаётся в CI).
/// Локальная сборка его не имеет — тогда обновления сравниваются только по номеру версии.
const SOURCE_HASH: Option<&str> = option_env!("JP_SOURCE_HASH");
const PLATFORM: &str = if cfg!(windows) { "windows" } else { "linux" };

/// Файл обновления из последнего релиза, который можно поставить из программы.
#[derive(Clone)]
struct UpdateAsset {
    name: String,
    url: String,
    size: u64,
    sha256: String,
}

#[derive(Default)]
struct Shared {
    ready: bool,                  // страница загрузилась и прислала «ready»
    pending: Vec<Value>,          // сообщения, отправленные до готовности страницы
    quitting: bool,
    update: Option<UpdateAsset>,  // найденное обновление
    strings: serde_json::Map<String, Value>, // переведённые строки меню от страницы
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

// ---------------------------------------------------------------- Портативный режим

/// Папка data рядом с программой, если рядом с exe лежит файл-метка «portable»
/// и в папку можно писать. Тогда история и данные веб-движка (настройки) хранятся там,
/// а не в профиле пользователя. Только Windows.
fn portable_data() -> Option<&'static PathBuf> {
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| {
        if !cfg!(windows) {
            return None;
        }
        let exe = std::env::current_exe().ok()?;
        let base = exe.parent()?;
        if !base.join("portable").is_file() {
            return None;
        }
        let data = base.join("data");
        fs::create_dir_all(&data).ok()?;
        let probe = data.join(".write-test");
        fs::write(&probe, b"").ok()?;
        let _ = fs::remove_file(&probe);
        Some(data)
    })
    .as_ref()
}

// ---------------------------------------------------------------- История

fn hist_dir(app: &AppHandle) -> PathBuf {
    let base = portable_data().cloned().unwrap_or_else(|| {
        app.path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("JSONParser"))
    });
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

/// Имя файла в релизе, которым эта копия программы может обновиться сама.
/// Windows: установщик своей архитектуры. Linux: только AppImage, и только если папку
/// с ним можно перезаписать; deb и rpm обновляются через страницу релиза.
#[cfg(windows)]
fn self_update_asset() -> Option<String> {
    if portable_data().is_some() {
        return None; // портативную версию обновляют, скачав новый архив
    }
    let arch = if cfg!(target_arch = "x86_64") {
        "x64"
    } else if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86") {
        "x86"
    } else {
        return None;
    };
    Some(format!("JSON-Parser-Windows-{arch}-setup.exe"))
}

#[cfg(target_os = "linux")]
fn self_update_asset() -> Option<String> {
    let appimage = PathBuf::from(std::env::var_os("APPIMAGE")?);
    let dir = appimage.parent()?;
    let probe = dir.join(".json-parser-write-test");
    fs::write(&probe, b"").ok()?;
    let _ = fs::remove_file(&probe);
    let arch = if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        return None;
    };
    Some(format!("JSON-Parser-Linux-{arch}.AppImage"))
}

#[cfg(not(any(windows, target_os = "linux")))]
fn self_update_asset() -> Option<String> {
    None
}

/// Ищет в релизе файл обновления с контрольной суммой SHA-256 (её публикует GitHub).
fn find_asset(release: &Value) -> Option<UpdateAsset> {
    let want = self_update_asset()?;
    let a = release["assets"].as_array()?.iter().find(|a| a["name"].as_str() == Some(want.as_str()))?;
    let sha256 = a["digest"].as_str()?.strip_prefix("sha256:")?.to_ascii_lowercase();
    let url = a["browser_download_url"].as_str()?;
    if sha256.len() != 64 || !url.starts_with(&format!("https://github.com/{REPO}/releases/download/")) {
        return None;
    }
    Some(UpdateAsset { name: want, url: url.to_string(), size: a["size"].as_u64()?, sha256 })
}

/// true, если в релизе для этой системы ничего не изменилось: отпечаток в platforms.json
/// совпадает со своим. При любой неясности (нет файла, нет сети) — false.
fn same_source_as_mine(release: &Value) -> bool {
    let Some(mine) = SOURCE_HASH.filter(|h| !h.is_empty()) else { return false };
    let url = release["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|x| x["name"].as_str() == Some("platforms.json")))
        .and_then(|x| x["browser_download_url"].as_str());
    let Some(url) = url else { return false };
    ureq::get(url)
        .set("User-Agent", "JSONParser-updater")
        .timeout(Duration::from_secs(20))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Value>().ok())
        .map(|j| j[PLATFORM].as_str() == Some(mine))
        .unwrap_or(false)
}

/// Проверяет последний релиз на GitHub. Если копию можно обновить из программы,
/// страница покажет «Обновить и перезапустить» (install = "auto"), иначе — «Скачать».
fn check_updates(app: AppHandle, manual: bool) {
    if manual {
        send(&app, json!({ "type": "update", "state": "checking", "manual": true }));
    }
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
                    if !version.is_empty() && version_newer(&version, &current) && !same_source_as_mine(&j) {
                        let notes: String = j["body"].as_str().unwrap_or("").chars().take(4000).collect();
                        let asset = find_asset(&j);
                        out["state"] = json!("available");
                        out["version"] = json!(version);
                        out["notes"] = json!(notes);
                        out["page"] = j["html_url"].clone();
                        out["install"] = json!(if asset.is_some() { "auto" } else { "page" });
                        app.state::<AppState>().0.lock().unwrap().update = asset;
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

/// Скачивает файл обновления и сверяет размер и SHA-256.
fn download(asset: &UpdateAsset, dest: &Path) -> Result<(), String> {
    let resp = ureq::get(&asset.url)
        .set("User-Agent", "JSONParser-updater")
        .timeout(Duration::from_secs(600))
        .call()
        .map_err(|_| "download".to_string())?;
    let mut reader = resp.into_reader().take(asset.size + 1);
    let mut file = fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut total: u64 = 0;
    loop {
        let n = reader.read(&mut buf).map_err(|_| "download".to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        total += n as u64;
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if total != asset.size || hex != asset.sha256 {
        let _ = fs::remove_file(dest);
        return Err("checksum".to_string());
    }
    Ok(())
}

/// Windows: запускает скачанный установщик в тихом режиме с прогрессом (/P),
/// в режиме обновления (/UPDATE); после установки он сам запустит программу (/R).
#[cfg(windows)]
fn apply_update(asset: &UpdateAsset) -> Result<(), String> {
    let dir = std::env::temp_dir().join("JSONParser-update");
    let _ = fs::create_dir_all(&dir);
    let setup = dir.join(&asset.name);
    download(asset, &setup)?;
    std::process::Command::new(&setup)
        .args(["/P", "/UPDATE", "/R"])
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Linux (AppImage): кладёт новый файл рядом, атомарно заменяет старый и запускает новый.
#[cfg(target_os = "linux")]
fn apply_update(asset: &UpdateAsset) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let target = PathBuf::from(std::env::var_os("APPIMAGE").ok_or("noAppImage")?);
    let dir = target.parent().ok_or("noAppImage")?;
    let tmp = dir.join(".JSON-Parser-update.AppImage");
    download(asset, &tmp)?;
    fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    std::process::Command::new(&target)
        .env_remove("APPIMAGE")
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn apply_update(_asset: &UpdateAsset) -> Result<(), String> {
    Err("unsupported".to_string())
}

/// Ставит найденное обновление. Страница перед этим уже сохранила текущую сессию.
fn install_update(app: AppHandle) {
    let asset = app.state::<AppState>().0.lock().unwrap().update.clone();
    let Some(asset) = asset else {
        send(&app, json!({ "type": "update", "state": "error", "error": "noUpdate" }));
        return;
    };
    send(&app, json!({ "type": "update", "state": "downloading" }));
    std::thread::spawn(move || match apply_update(&asset) {
        Ok(()) => {
            send(&app, json!({ "type": "update", "state": "installing" }));
            std::thread::sleep(Duration::from_millis(400));
            app.exit(0);
        }
        Err(e) => send(&app, json!({ "type": "update", "state": "error", "error": e })),
    });
}

// ---------------------------------------------------------------- Меню

/// Переведённая строка меню (приходит от страницы) или английская по умолчанию.
fn tr(app: &AppHandle, key: &str, fallback: &str) -> String {
    let state = app.state::<AppState>();
    let s = state.0.lock().unwrap();
    s.strings.get(key).and_then(|v| v.as_str()).unwrap_or(fallback).to_string()
}

/// Подпись пункта с сочетанием клавиш. Сами клавиши обрабатывает страница, поэтому
/// сочетание только показывается: на Windows — справа в пункте (через табуляцию).
fn label(text: String, keys: &str) -> String {
    if cfg!(windows) && !keys.is_empty() {
        format!("{text}\t{keys}")
    } else {
        text
    }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let t = |k: &str, f: &str| tr(app, k, f);
    let file = SubmenuBuilder::new(app, t("m.file", "File"))
        .text("newSession", label(t("m.newSession", "New Session"), "Ctrl+N"))
        .text("open", label(t("m.open", "Open…"), "Ctrl+O"))
        .separator()
        .text("historyFolder", t("m.openHistoryFolder", "Open History Folder"))
        .separator()
        .text("exit", t("m.exit", "Exit"))
        .build()?;
    let edit = SubmenuBuilder::new(app, t("m.edit", "Edit"))
        .text("copyOutput", label(t("m.copyResult", "Copy Result"), "Ctrl+Shift+C"))
        .text("repair", label(t("m.repair", "Fix JSON"), "Ctrl+Shift+R"))
        .separator()
        .text("focusSearch", label(t("m.find", "Find…"), "Ctrl+F"))
        .build()?;
    let view = SubmenuBuilder::new(app, t("m.view", "View"))
        .text("toggleSidebar", label(t("m.history", "History"), "Ctrl+Shift+H"))
        .separator()
        .text("levelDown", label(t("m.levelDown", "Collapse One Level"), "Ctrl+["))
        .text("levelUp", label(t("m.levelUp", "Expand One Level"), "Ctrl+]"))
        .text("expandAll", label(t("m.expandAll", "Expand All"), "Ctrl+Shift+]"))
        .text("collapseAll", label(t("m.collapseAll", "Collapse to First Level"), "Ctrl+Shift+["))
        .build()?;
    let help = SubmenuBuilder::new(app, t("m.help", "Help"))
        .text("checkUpdates", t("m.checkUpdates", "Check for Updates…"))
        .text("website", t("m.website", "Project Page on GitHub"))
        .separator()
        .text("about", t("m.about", "About JSON Parser"))
        .build()?;
    MenuBuilder::new(app).item(&file).item(&edit).item(&view).item(&help).build()
}

fn apply_menu(app: &AppHandle) {
    if let (Some(w), Ok(menu)) = (app.get_webview_window("main"), build_menu(app)) {
        let _ = w.set_menu(menu);
    }
}

fn show_about(app: &AppHandle) {
    let version = app.package_info().version.to_string();
    let text = format!(
        "JSON Parser {version}\n{}\n\n© 2026 Aleksey Hudič · MIT License\nhttps://github.com/{REPO}",
        tr(app, "m.aboutText", "Local JSON viewer, formatter and fixer")
    );
    let mut dlg = app
        .dialog()
        .message(text)
        .title(tr(app, "m.about", "About JSON Parser"))
        .kind(MessageDialogKind::Info);
    if let Some(w) = app.get_webview_window("main") {
        dlg = dlg.parent(&w);
    }
    dlg.show(|_| {});
}

fn pick_file(app: &AppHandle) {
    let handle = app.clone();
    app.dialog().file().pick_file(move |picked| {
        if let Some(p) = picked.and_then(|f| f.into_path().ok()) {
            open_path(&handle, p);
        }
    });
}

fn on_menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "open" => pick_file(app),
        "historyFolder" => {
            let dir = hist_dir(app);
            let _ = app.opener().open_path(dir.to_string_lossy().to_string(), None::<&str>);
        }
        "exit" => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.close(); // сработает CloseRequested: сначала сохраняется сессия
            }
        }
        "checkUpdates" => check_updates(app.clone(), true),
        "website" => {
            let _ = app.opener().open_url(format!("https://github.com/{REPO}"), None::<&str>);
        }
        "about" => show_about(app),
        id => send(app, json!({ "type": "call", "fn": id })),
    }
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
        "open" => pick_file(&app),
        "menu" => {
            if let Some(strings) = msg["strings"].as_object() {
                app.state::<AppState>().0.lock().unwrap().strings = strings.clone();
                apply_menu(&app);
            }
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
            Some("install") => install_update(app.clone()),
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
        _ => {}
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

/// Без WebView2 окно не создать. Установщик ставит его сам, а портативной версии
/// нужно сказать, что делать: показываем окно со ссылкой на установку от Microsoft.
#[cfg(windows)]
fn webview2_missing() -> bool {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDOK, MB_ICONWARNING, MB_OKCANCEL, SW_SHOWNORMAL};
    if tauri::webview_version().is_ok() {
        return false;
    }
    let ru = sys_locale::get_locale().map(|l| l.starts_with("ru")).unwrap_or(false);
    let (title, text) = if ru {
        ("JSON Parser", "Для работы программы нужен компонент Microsoft Edge WebView2.\n\nНажмите «ОК», чтобы открыть страницу загрузки, установите его и запустите программу снова.")
    } else {
        ("JSON Parser", "JSON Parser needs the Microsoft Edge WebView2 Runtime.\n\nClick OK to open the download page, install it and start the app again.")
    };
    let w = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let (title, text) = (w(title), w(text));
    unsafe {
        if MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OKCANCEL | MB_ICONWARNING) == IDOK {
            let (op, url) = (w("open"), w("https://developer.microsoft.com/microsoft-edge/webview2/"));
            ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), url.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
        }
    }
    true
}

fn main() {
    #[cfg(windows)]
    {
        if webview2_missing() {
            return;
        }
        set_app_user_model_id();
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState(Mutex::new(Shared::default())))
        .invoke_handler(tauri::generate_handler![native])
        .on_menu_event(on_menu)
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
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
            if let Some(data) = portable_data() {
                // данные веб-движка (в том числе настройки страницы) — тоже рядом с программой
                builder = builder.data_directory(data.join("WebView"));
            }
            builder
                .title("JSON Parser")
                .inner_size(1320.0, 820.0)
                .min_inner_size(900.0, 520.0)
                .initialization_script(&init)
                .disable_drag_drop_handler() // перетаскивание файлов обрабатывает страница
                .icon(icon)?
                .build()?;
            // меню на английском до первой отрисовки; страница сразу пришлёт перевод
            apply_menu(app.handle());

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
