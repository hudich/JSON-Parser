// JSON Parser — нативная оболочка для macOS.
// Окно с WKWebView, в котором работает локальный парсер (Resources/*.html|js|css).
// Здесь: меню и горячие клавиши, буфер обмена, открытие файлов (в том числе из Finder),
// тема окна и хранение истории сессий файлами в ~/Library/Application Support/JSON Parser/History.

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
                // в списке — только записи, у которых есть файл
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

// MARK: - Приложение

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let history = HistoryStore()
    private var pageLoaded = false
    private var pending: [[String: Any]] = []
    private var quitting = false

    // MARK: Запуск

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "native")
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
        case "hist":
            let reqId = body["reqId"] ?? 0
            history.handle(op: body["op"] as? String ?? "", body: body) { [weak self] result in
                self?.send(["type": "reply", "reqId": reqId, "result": result])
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

    // MARK: Файлы

    @objc func openDocument(_ sender: Any?) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "Выберите файл JSON"
        panel.beginSheetModal(for: window) { [weak self] response in
            if response == .OK, let url = panel.url { self?.openURL(url) }
        }
    }

    func openURL(_ url: URL) {
        guard let text = readText(url) else {
            let alert = NSAlert()
            alert.messageText = "Не удалось прочитать файл"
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
        let main = NSMenu()

        // JSON Parser
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "О программе JSON Parser", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        let hist = NSMenuItem(title: "Показать папку истории в Finder", action: #selector(showHistoryFolder(_:)), keyEquivalent: "")
        hist.target = self
        appMenu.addItem(hist)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Скрыть JSON Parser", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Скрыть остальные", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Показать все", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Завершить JSON Parser", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // Файл
        let fileItem = NSMenuItem()
        main.addItem(fileItem)
        let fileMenu = NSMenu(title: "Файл")
        fileMenu.addItem(jsItem("Новая сессия", "newSession", "n"))
        let open = NSMenuItem(title: "Открыть…", action: #selector(openDocument(_:)), keyEquivalent: "o")
        open.target = self
        fileMenu.addItem(open)
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = fileMenu

        // Правка — без этого меню в WKWebView не работают ⌘C, ⌘V, ⌘X, ⌘A, ⌘Z
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "Правка")
        editMenu.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Копировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        editMenu.addItem(jsItem("Копировать результат", "copyOutput", "c", [.command, .shift]))
        editMenu.addItem(jsItem("Исправить JSON", "repair", "r", [.command, .shift]))
        editMenu.addItem(jsItem("Перейти к пути…", "focusPath", "l"))
        editItem.submenu = editMenu

        // Вид
        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: "Вид")
        viewMenu.addItem(jsItem("История", "toggleSidebar", "h", [.command, .shift]))
        viewMenu.addItem(.separator())
        viewMenu.addItem(jsItem("Свернуть на уровень", "levelDown", "["))
        viewMenu.addItem(jsItem("Развернуть на уровень", "levelUp", "]"))
        viewMenu.addItem(jsItem("Развернуть всё", "expandAll", "]", [.command, .shift]))
        viewMenu.addItem(jsItem("Свернуть до первого уровня", "collapseAll", "[", [.command, .shift]))
        viewMenu.addItem(.separator())
        let full = viewMenu.addItem(withTitle: "Во весь экран", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = viewMenu

        // Окно
        let winItem = NSMenuItem()
        main.addItem(winItem)
        let winMenu = NSMenu(title: "Окно")
        winMenu.addItem(withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Масштаб", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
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
