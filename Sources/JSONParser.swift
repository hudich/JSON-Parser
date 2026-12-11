// JSON Parser — нативная оболочка для macOS.
// Окно с WKWebView, в котором работает локальный парсер (Resources/*.html|js|css).
// Здесь: меню (переводится из i18n.js), буфер обмена, открытие файлов (в том числе из Finder),
// тема окна, история сессий файлами в ~/Library/Application Support/JSON Parser/History
// и обновление из релизов GitHub.

import Cocoa
import WebKit

// MARK: - История сессий на диске

final class HistoryStore {
    let dir: URL
    private let queue = DispatchQueue(label: "jsonparser.history")

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        dir = base.appendingPathComponent("JSON Parser/History", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    private var indexURL: URL { dir.appendingPathComponent("index.json") }

    private func safeId(_ any: Any?) -> String? {
        guard let id = any as? String,
              id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil else { return nil }
        return id
    }

    private func fileURL(_ id: String) -> URL { dir.appendingPathComponent(id + ".json.txt") }

    private func readIndex() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: indexURL),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return arr
    }

    private func writeIndex(_ arr: [[String: Any]]) {
        if let data = try? JSONSerialization.data(withJSONObject: arr) {
            try? data.write(to: indexURL, options: .atomic)
        }
    }

    /// Выполняет операцию в фоне и возвращает результат в главный поток.
    func handle(op: String, body: [String: Any], reply: @escaping @MainActor (Any) -> Void) {
        queue.async {
            var result: Any = NSNull()
            switch op {
            case "list":
                let fm = FileManager.default
                result = self.readIndex().filter { meta in
                    guard let id = self.safeId(meta["id"]) else { return false }
                    return fm.fileExists(atPath: self.fileURL(id).path)
                }
            case "save":
                if let meta = body["meta"] as? [String: Any], let id = self.safeId(meta["id"]),
                   let text = body["text"] as? String {
                    try? text.data(using: .utf8)?.write(to: self.fileURL(id), options: .atomic)
                    var idx = self.readIndex().filter { ($0["id"] as? String) != id }
                    idx.insert(meta, at: 0)
                    self.writeIndex(idx)
                    result = true
                }
            case "load":
                if let id = self.safeId(body["id"]) {
                    result = (try? String(contentsOf: self.fileURL(id), encoding: .utf8)) ?? NSNull()
                }
            case "delete":
                if let id = self.safeId(body["id"]) {
                    try? FileManager.default.removeItem(at: self.fileURL(id))
                    self.writeIndex(self.readIndex().filter { ($0["id"] as? String) != id })
                    result = true
                }
            case "clear":
                if let files = try? FileManager.default.contentsOfDirectory(at: self.dir, includingPropertiesForKeys: nil) {
                    for f in files where f.lastPathComponent.hasSuffix(".json.txt") || f.lastPathComponent == "index.json" {
                        try? FileManager.default.removeItem(at: f)
                    }
                }
                result = true
            default:
                break
            }
            let out = result
            Task { @MainActor in reply(out) }
        }
    }
}

// MARK: - Обновление из релизов GitHub

final class Updater {
    static let repo = "hudich/JSON-Parser"
    static let assetName = "JSON-Parser-macOS.zip"

    let current: String = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    private var assetURL: URL?
    private var busy = false

    /// Отпечаток исходников, из которых собрана эта копия (вписывается в Info.plist в CI).
    let sourceHash: String? = Bundle.main.infoDictionary?["JPSourceHash"] as? String

    /// Сравнивает свой отпечаток с platforms.json из релиза. true — для macOS в релизе
    /// ничего не изменилось. При любой неясности (нет файла, нет сети) — false.
    func sameSourceAsMine(assets: [[String: Any]], done: @escaping (Bool) -> Void) {
        guard let mine = sourceHash, !mine.isEmpty,
              let link = assets.first(where: { ($0["name"] as? String) == "platforms.json" })?["browser_download_url"] as? String,
              let url = URL(string: link) else { done(false); return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 20
        URLSession.shared.dataTask(with: req) { data, _, _ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            done((json?["macos"] as? String) == mine)
        }.resume()
    }

    static func isNewer(_ a: String, than b: String) -> Bool {
        func parts(_ s: String) -> [Int] { s.split(separator: ".").map { Int($0.filter { $0.isNumber }) ?? 0 } }
        let pa = parts(a), pb = parts(b)
        for i in 0..<max(pa.count, pb.count) {
            let x = i < pa.count ? pa[i] : 0, y = i < pb.count ? pb[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    /// Проверяет последний релиз. Результат: ["type": "update", "state": "available" | "latest" | "error", ...]
    func check(manual: Bool, done: @escaping @MainActor ([String: Any]) -> Void) {
        guard let url = URL(string: "https://api.github.com/repos/\(Self.repo)/releases/latest") else { return }
        var req = URLRequest(url: url)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("JSONParser/\(current)", forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 20
        let current = self.current
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            var out: [String: Any] = ["type": "update", "current": current, "manual": manual]
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200, let data = data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let tag = json["tag_name"] as? String {
                let version = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
                let assets = json["assets"] as? [[String: Any]] ?? []
                let asset = assets.first { ($0["name"] as? String) == Self.assetName }
                if Self.isNewer(version, than: current),
                   let link = asset?["browser_download_url"] as? String, let dl = URL(string: link) {
                    var avail = out
                    avail["state"] = "available"
                    avail["version"] = version
                    avail["notes"] = String((json["body"] as? String ?? "").prefix(4000))
                    avail["page"] = json["html_url"] as? String ?? ""
                    var latest = out
                    latest["state"] = "latest"
                    // в релизе ничего не менялось для macOS — обновление не предлагаем
                    self?.sameSourceAsMine(assets: assets) { same in
                        if !same { self?.assetURL = dl }
                        let result = same ? latest : avail
                        Task { @MainActor in done(result) }
                    }
                    return
                } else {
                    out["state"] = "latest"
                }
            } else if status == 404 {
                out["state"] = "latest" // релизов ещё нет
            } else {
                out["state"] = "error"
                out["error"] = "offline"
            }
            let result = out
            Task { @MainActor in done(result) }
        }.resume()
    }

    /// Скачивает релиз, проверяет его и заменяет программу после выхода; затем запускает новую версию.
    func install(progress: @escaping @MainActor ([String: Any]) -> Void) {
        guard let assetURL = assetURL, !busy else { return }
        busy = true
        Task { @MainActor in progress(["type": "update", "state": "downloading"]) }
        URLSession.shared.downloadTask(with: assetURL) { [weak self] tmp, response, error in
            func fail(_ code: String, _ extra: [String: Any] = [:]) {
                self?.busy = false
                var msg: [String: Any] = ["type": "update", "state": "error", "error": code]
                extra.forEach { msg[$0.key] = $0.value }
                let m = msg
                Task { @MainActor in progress(m) }
            }
            guard let tmp = tmp, (response as? HTTPURLResponse)?.statusCode == 200 else {
                fail(error?.localizedDescription ?? "download failed"); return
            }
            let fm = FileManager.default
            let work = fm.temporaryDirectory.appendingPathComponent("jsonparser-update-\(UUID().uuidString)", isDirectory: true)
            do {
                try fm.createDirectory(at: work, withIntermediateDirectories: true)
                let zip = work.appendingPathComponent("update.zip")
                try fm.moveItem(at: tmp, to: zip)
                let unpacked = work.appendingPathComponent("x", isDirectory: true)
                try Self.run("/usr/bin/ditto", ["-x", "-k", zip.path, unpacked.path])
                guard let app = try fm.contentsOfDirectory(at: unpacked, includingPropertiesForKeys: nil)
                        .first(where: { $0.pathExtension == "app" }) else { fail("no app in archive"); return }
                let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
                guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier else {
                    fail("wrong bundle identifier"); return
                }
                let target = Bundle.main.bundleURL
                let parent = target.deletingLastPathComponent().path
                guard fm.isWritableFile(atPath: parent) else { fail("noWrite", ["dir": parent]); return }
                try? Self.run("/usr/bin/xattr", ["-cr", app.path])
                let script = work.appendingPathComponent("replace.sh")
                try Self.replaceScript.write(to: script, atomically: true, encoding: .utf8)
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/bin/sh")
                p.arguments = [script.path, String(ProcessInfo.processInfo.processIdentifier), target.path, app.path, work.path]
                try p.run()
                Task { @MainActor in
                    progress(["type": "update", "state": "installing"])
                    NSApp.terminate(nil)
                }
            } catch {
                fail(error.localizedDescription)
            }
        }.resume()
    }

    private static func run(_ path: String, _ args: [String]) throws {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        try p.run()
        p.waitUntilExit()
        if p.terminationStatus != 0 {
            throw NSError(domain: "JSONParser.update", code: Int(p.terminationStatus),
                          userInfo: [NSLocalizedDescriptionKey: "\((path as NSString).lastPathComponent) exited with \(p.terminationStatus)"])
        }
    }

    // Ждёт выхода программы, подменяет бандл (с откатом при ошибке) и запускает новую версию.
    private static let replaceScript = """
    #!/bin/sh
    PID="$1"; TARGET="$2"; NEW="$3"; WORK="$4"
    i=0
    while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 300 ]; do sleep 0.2; i=$((i+1)); done
    rm -rf "$TARGET.old"
    if mv "$TARGET" "$TARGET.old"; then
      if /usr/bin/ditto "$NEW" "$TARGET"; then
        rm -rf "$TARGET.old"
      else
        rm -rf "$TARGET"; mv "$TARGET.old" "$TARGET"
      fi
    fi
    /usr/bin/xattr -cr "$TARGET" 2>/dev/null
    /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$TARGET" 2>/dev/null
    /usr/bin/mdimport "$TARGET" 2>/dev/null
    /usr/bin/open "$TARGET"
    rm -rf "$WORK"
    """
}

// MARK: - Приложение

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let history = HistoryStore()
    let updater = Updater()
    private var pageLoaded = false
    private var pending: [[String: Any]] = []
    private var quitting = false
    private var strings: [String: String] = [:] // переводы меню из i18n.js

    // MARK: Запуск

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "native")
        // язык системы и версия — странице до загрузки скриптов
        let lang = Locale.preferredLanguages.first ?? "en"
        if let data = try? JSONSerialization.data(withJSONObject: [lang, updater.current]),
           let arr = String(data: data, encoding: .utf8) {
            let js = "(function(a){window.__nativeLang=a[0];window.__nativeVersion=a[1];})(\(arr));"
            config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground") // без белой вспышки в тёмной теме

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "JSON Parser"
        window.minSize = NSSize(width: 900, height: 520)
        window.contentView = webView
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("JSONParserMainWindow")
        window.makeKeyAndOrderFront(nil)

        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // Перед выходом даём странице дописать текущую сессию в историю
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard pageLoaded, !quitting else { return .terminateNow }
        quitting = true
        send(["type": "call", "fn": "flushAndQuit"])
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            if self?.quitting == true { NSApp.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    // Файлы, открытые из Finder («Открыть с помощью», перетаскивание на иконку в Dock)
    func application(_ application: NSApplication, open urls: [URL]) {
        if let url = urls.first { openURL(url) }
    }

    // MARK: Мост JS ↔ Swift

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "copy":
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(body["text"] as? String ?? "", forType: .string)
        case "paste":
            let text = NSPasteboard.general.string(forType: .string) ?? ""
            send(["type": "receive", "text": text, "source": "paste"])
        case "open":
            openDocument(nil)
        case "theme":
            switch body["value"] as? String {
            case "light": NSApp.appearance = NSAppearance(named: .aqua)
            case "dark": NSApp.appearance = NSAppearance(named: .darkAqua)
            default: NSApp.appearance = nil
            }
        case "menu":
            if let s = body["strings"] as? [String: String] {
                strings = s
                buildMenu()
            }
        case "hist":
            let reqId = body["reqId"] ?? 0
            history.handle(op: body["op"] as? String ?? "", body: body) { [weak self] result in
                self?.send(["type": "reply", "reqId": reqId, "result": result])
            }
        case "update":
            switch body["op"] as? String {
            case "check": checkUpdates(manual: body["manual"] as? Bool ?? false)
            case "install": updater.install { [weak self] msg in self?.send(msg) }
            default: break
            }
        case "openURL":
            // только страницы репозитория (заметки к релизу)
            if let s = body["url"] as? String, s.hasPrefix("https://github.com/\(Updater.repo)"), let u = URL(string: s) {
                NSWorkspace.shared.open(u)
            }
        case "quitReady":
            if quitting {
                quitting = false
                NSApp.reply(toApplicationShouldTerminate: true)
            }
        default:
            break
        }
    }

    /// Отправляет сообщение странице: window.__native(msg)
    func send(_ msg: [String: Any]) {
        guard pageLoaded else { pending.append(msg); return }
        webView.callAsyncJavaScript("window.__native && window.__native(msg)",
                                    arguments: ["msg": msg], in: nil, in: .page,
                                    completionHandler: { _ in })
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        let queued = pending
        pending.removeAll()
        queued.forEach { send($0) }
    }

    // Если процесс вебвью упал — перезагружаем страницу
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageLoaded = false
        webView.reload()
    }

    // MARK: Обновления

    func checkUpdates(manual: Bool) {
        if manual { send(["type": "update", "state": "checking", "manual": true]) }
        updater.check(manual: manual) { [weak self] result in self?.send(result) }
    }

    @objc func checkUpdatesMenu(_ sender: Any?) { checkUpdates(manual: true) }

    // MARK: Файлы

    @objc func openDocument(_ sender: Any?) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = L("n.chooseFile", "Choose a JSON file")
        panel.beginSheetModal(for: window) { [weak self] response in
            if response == .OK, let url = panel.url { self?.openURL(url) }
        }
    }

    func openURL(_ url: URL) {
        guard let text = readText(url) else {
            let alert = NSAlert()
            alert.messageText = L("n.readFail", "Could not read the file")
            alert.informativeText = url.path
            alert.runModal()
            return
        }
        NSDocumentController.shared.noteNewRecentDocumentURL(url)
        send(["type": "receive", "text": text, "source": "file", "name": url.lastPathComponent])
    }

    private func readText(_ url: URL) -> String? {
        if let s = try? String(contentsOf: url, encoding: .utf8) { return s }
        if let s = try? String(contentsOf: url, encoding: .windowsCP1251) { return s }
        if let d = try? Data(contentsOf: url) { return String(decoding: d, as: UTF8.self) }
        return nil
    }

    // MARK: Меню

    private func L(_ key: String, _ fallback: String) -> String { strings[key] ?? fallback }

    @objc func callJS(_ sender: NSMenuItem) {
        if let fn = sender.representedObject as? String { send(["type": "call", "fn": fn]) }
    }

    @objc func showHistoryFolder(_ sender: Any?) {
        NSWorkspace.shared.activateFileViewerSelecting([history.dir])
    }

    private func jsItem(_ title: String, _ fn: String, _ key: String, _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(callJS(_:)), keyEquivalent: key)
        item.keyEquivalentModifierMask = mods
        item.representedObject = fn
        item.target = self
        return item
    }

    private func buildMenu() {
        let app = "JSON Parser"
        let main = NSMenu()

        // JSON Parser
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: L("m.about", "About \(app)"), action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        let upd = NSMenuItem(title: L("m.checkUpdates", "Check for Updates…"), action: #selector(checkUpdatesMenu(_:)), keyEquivalent: "")
        upd.target = self
        appMenu.addItem(upd)
        appMenu.addItem(.separator())
        let hist = NSMenuItem(title: L("m.historyFolder", "Show History Folder in Finder"), action: #selector(showHistoryFolder(_:)), keyEquivalent: "")
        hist.target = self
        appMenu.addItem(hist)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: L("m.hide", "Hide \(app)"), action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: L("m.hideOthers", "Hide Others"), action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: L("m.showAll", "Show All"), action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: L("m.quit", "Quit \(app)"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // Файл
        let fileItem = NSMenuItem()
        main.addItem(fileItem)
        let fileMenu = NSMenu(title: L("m.file", "File"))
        fileMenu.addItem(jsItem(L("m.newSession", "New Session"), "newSession", "n"))
        let open = NSMenuItem(title: L("m.open", "Open…"), action: #selector(openDocument(_:)), keyEquivalent: "o")
        open.target = self
        fileMenu.addItem(open)
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: L("m.close", "Close Window"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = fileMenu

        // Правка — без этого меню в WKWebView не работают ⌘C, ⌘V, ⌘X, ⌘A, ⌘Z
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: L("m.edit", "Edit"))
        editMenu.addItem(withTitle: L("m.undo", "Undo"), action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: L("m.redo", "Redo"), action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: L("m.cut", "Cut"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: L("m.copy", "Copy"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: L("m.paste", "Paste"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: L("m.selectAll", "Select All"), action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        editMenu.addItem(jsItem(L("m.copyResult", "Copy Result"), "copyOutput", "c", [.command, .shift]))
        editMenu.addItem(jsItem(L("m.repair", "Fix JSON"), "repair", "r", [.command, .shift]))
        editMenu.addItem(jsItem(L("m.find", "Find…"), "focusSearch", "f"))
        editItem.submenu = editMenu

        // Вид
        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: L("m.view", "View"))
        viewMenu.addItem(jsItem(L("m.history", "History"), "toggleSidebar", "h", [.command, .shift]))
        viewMenu.addItem(.separator())
        viewMenu.addItem(jsItem(L("m.levelDown", "Collapse One Level"), "levelDown", "["))
        viewMenu.addItem(jsItem(L("m.levelUp", "Expand One Level"), "levelUp", "]"))
        viewMenu.addItem(jsItem(L("m.expandAll", "Expand All"), "expandAll", "]", [.command, .shift]))
        viewMenu.addItem(jsItem(L("m.collapseAll", "Collapse to First Level"), "collapseAll", "[", [.command, .shift]))
        viewMenu.addItem(.separator())
        let full = viewMenu.addItem(withTitle: L("m.fullScreen", "Enter Full Screen"), action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = viewMenu

        // Окно
        let winItem = NSMenuItem()
        main.addItem(winItem)
        let winMenu = NSMenu(title: L("m.window", "Window"))
        winMenu.addItem(withTitle: L("m.minimize", "Minimize"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: L("m.zoom", "Zoom"), action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winItem.submenu = winMenu
        NSApp.windowsMenu = winMenu

        NSApp.mainMenu = main
    }
}

// MARK: - Точка входа

@main
struct JSONParserMain {
    @MainActor
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) {
            app.run()
        }
    }
}
