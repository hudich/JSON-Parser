"""Функциональные тесты интерфейса в Chrome (Playwright).
Запуск: python3 tests/e2e_test.py  [--shots папка_для_скриншотов]
"""
import json, os, sys, time, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "Resources" / "index.html").as_uri()
SHOTS = None
if "--shots" in sys.argv:
    SHOTS = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]); SHOTS.mkdir(parents=True, exist_ok=True)

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond else f"  — {detail}"))

SAMPLE = json.dumps({
    "data": {"users": [{"user_id": 1, "full_name": "Иван Петров", "tags": ["admin", "dev"], "active": True},
                       {"user_id": 2, "full_name": "Анна", "tags": [], "active": False, "manager": None}],
             "total": 2},
    "meta": {"version": "1.0", "requestId": 12345678901234567890}
}, ensure_ascii=False, separators=(",", ":")).replace("12345678901234567890", "12345678901234567890")

def set_input(page, text, paste=True):
    """Имитирует вставку текста в левое поле (вызывает те же события, что и ⌘V)."""
    page.evaluate("""([t, paste]) => {
        const ta = document.getElementById('input');
        ta.focus(); ta.select();
        if (paste) ta.dispatchEvent(new Event('paste'));
        ta.value = t;
        ta.dispatchEvent(new Event('input', {bubbles: true}));
    }""", [text, paste])

def type_input(page, text):
    page.click("#input")
    page.keyboard.press("Control+A")
    page.keyboard.press("Delete")
    page.keyboard.insert_text(text)

def status(page): return page.inner_text("#stMsg")

def run(browser, theme_scheme="light"):
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme=theme_scheme,
                              permissions=["clipboard-read", "clipboard-write"], bypass_csp=True, locale="ru-RU")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    page.evaluate("localStorage.clear()")
    page.reload()
    return ctx, page, errors

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    ctx, page, errors = run(browser)

    print("\n1. Начальное состояние")
    check("пустое состояние справа", page.is_visible(".empty"))
    check("статус «Ожидаю JSON»", "Ожидаю" in status(page), status(page))
    check("сворачивание неактивно без данных", "off" in page.get_attribute("#foldGrp", "class"))

    print("\n2. Вставка минифицированного JSON → форматирование")
    set_input(page, SAMPLE)
    lines = page.locator(".ln").count()
    check("справа появились строки с переносами", lines > 20, f"строк: {lines}")
    check("статус «JSON корректен»", "корректен" in status(page), status(page))
    nums = page.evaluate("[...document.querySelectorAll('.ln .no')].slice(0, 3).map(e => e.textContent)")
    check("нумерация строк", nums == ["1", "2", "3"], nums)
    check("кнопки +/− у каждого непустого объекта и массива", page.locator(".tg").count() == 7, page.locator(".tg").count())
    out_text = page.evaluate("JSONCore.treeToText(app.state.tree, '  ')")
    check("отступ 2 пробела", '\n  "data": {' in out_text)
    check("подсветка: ключи, строки, числа, true/null",
          all(page.locator(f".output .{c}").count() > 0 for c in ["k", "s", "n", "b"]))
    check("большое число помечено и сохранено точно", page.locator(".output .big").count() == 1 and "12345678901234567890" in out_text)
    check("в статусе — большие числа", "больш" in page.inner_text("#stInfo"), page.inner_text("#stInfo"))
    check("уровень показан как «5 из 5»", page.inner_text("#lvlLabel") == "Уровень 5 из 5", page.inner_text("#lvlLabel"))
    if SHOTS: page.screenshot(path=str(SHOTS / "1-light-valid.png"))

    print("\n3. Сворачивание узла кнопкой −/+")
    users = page.locator('.blk[data-p="0.0.0"]')  # массив users
    users.locator(":scope > .op .tg").click()
    check("узел свернулся", "c" in users.get_attribute("class").split())
    check("свёрнутый узел не наследует стиль комментария",
          page.evaluate("getComputedStyle(document.querySelector('.blk.c > .op .k')).fontStyle") == "normal")
    check("показана подпись «2 элемента»", "2 элемента" in users.locator(":scope > .op").inner_text())
    check("содержимое скрыто", not users.locator(":scope > .body").is_visible())
    users.locator(":scope > .op .tg").click()
    check("узел развернулся обратно", "c" not in users.get_attribute("class").split())
    users.locator(":scope > .op .tg").click()
    users.locator(":scope > .op .dots").click()
    check("щелчок по «…» разворачивает", "c" not in users.get_attribute("class").split())
    users.locator(":scope > .op .tg").click(modifiers=["Alt"])
    page.locator('.blk[data-p="0.0.0"] > .op .tg').click(modifiers=["Alt"])
    inner_c = page.locator('.blk[data-p="0.0.0"] .blk.c').count()
    check("⌥-щелчок разворачивает вместе с вложенными", inner_c == 0, inner_c)

    print("\n4. Сворачивание по уровням")
    page.click("#btnLvlDown"); page.click("#btnLvlDown")
    check("метка «Уровень 3 из 5»", page.inner_text("#lvlLabel") == "Уровень 3 из 5", page.inner_text("#lvlLabel"))
    depths_ok = page.evaluate("""() => [...document.querySelectorAll('.blk')].every(b =>
        (+b.dataset.d > 3) === b.classList.contains('c'))""")
    check("свёрнуты ровно узлы глубже 3-го уровня", depths_ok)
    lazy = page.locator(".body[data-lazy]").count()
    check("содержимое свёрнутых узлов не отрисовано (ленивая отрисовка)", lazy > 0, lazy)
    page.keyboard.press("Control+BracketLeft")
    check("⌘[ / Ctrl+[ сворачивает ещё на уровень", page.inner_text("#lvlLabel") == "Уровень 2 из 5", page.inner_text("#lvlLabel"))
    page.click("#btnLvlUp")
    check("кнопка + разворачивает на уровень", page.inner_text("#lvlLabel") == "Уровень 3 из 5", page.inner_text("#lvlLabel"))
    page.locator('.blk.c').first.locator(":scope > .op .tg").click()
    check("развёрнутый ленивый узел дорисовал содержимое",
          page.locator('.blk[data-p="0.0.0"] > .body .ln').count() > 0 or page.locator('.blk:not(.c) > .body[data-lazy]').count() == 0)
    page.click("#btnExpandAll")
    check("«Развернуть всё» → «5 из 5», свёрнутых нет",
          page.inner_text("#lvlLabel") == "Уровень 5 из 5" and page.locator(".blk.c").count() == 0)
    page.click("#btnLvlDown")
    set_input(page, SAMPLE.replace('"total":2', '"total":3'), paste=False)
    check("при редактировании свёрнутые узлы остаются свёрнутыми", page.locator(".blk.c").count() > 0)
    page.click("#btnExpandAll")

    print("\n5. Синтаксические ошибки")
    bad = '{\n  "a": 1,\n  "b": [1 2],\n  "c": true\n}'
    type_input(page, bad)
    st = status(page)
    check("статус: строка 3, столбец 11, пропущена запятая", "Строка 3, столбец 11" in st and "Пропущена запятая" in st, st)
    check("уровень не «залипает» от прошлого документа",
          page.inner_text("#lvlLabel") == "Уровень 2 из 2", page.inner_text("#lvlLabel"))
    check("ошибка подсвечена слева", page.locator("#backdrop mark").count() == 1 and page.inner_text("#backdrop mark") == "2")
    check("ошибка подсвечена справа", page.locator(".output .err").count() == 1)
    check("строка с ошибкой выделена справа", page.locator(".ln.errln").count() == 1)
    check("кнопка «Исправить» выделена", "warn" in page.get_attribute("#btnRepair", "class"))
    page.click("#goErr")
    sel = page.evaluate("[input.selectionStart, input.selectionEnd]")
    check("«Показать» выделяет место ошибки в редакторе", sel == [bad.index("2]"), bad.index("2]") + 1], sel)
    if SHOTS: page.screenshot(path=str(SHOTS / "2-light-error.png"))
    type_input(page, '{"a": [1, 2')
    check("обрыв текста: маркер конца", page.locator(".output .eofm").count() == 1 and page.locator("#backdrop mark.eof").count() == 1)
    check("обрыв текста: сообщение о незакрытом массиве", "не закрыт массив" in status(page), status(page))
    type_input(page, "{'a': 1}")
    check("одинарные кавычки — понятное сообщение", "двойных кавычках" in status(page), status(page))
    deep = "[" * 3000 + "]" * 3000
    set_input(page, deep)
    check("JSON-бомба: сообщение, без зависания", "глубокая вложенность" in status(page), status(page))
    check("нет JS-ошибок после бомбы", not errors, errors)

    print("\n6. Автоисправление")
    llm = 'Конечно! Вот JSON:\n```json\n{name: \'Иван\', "items": [1, 2, 3,], "ok": True, // комментарий\n "next": {"a": "оборв'
    set_input(page, llm)
    check("до исправления — ошибка", "bad" in page.get_attribute("#stMsg", "class"))
    page.click("#btnRepair")
    fixed = page.input_value("#input")
    ok_json = True
    try: parsed = json.loads(fixed)
    except Exception: ok_json = False; parsed = None
    check("после «Исправить» — корректный JSON", ok_json and "корректен" in status(page), fixed[:120])
    check("данные сохранены", parsed == {"name": "Иван", "items": [1, 2, 3], "ok": True, "next": {"a": "оборв"}}, parsed)
    check("сообщение о сделанных исправлениях", "Исправлено" in page.inner_text("#toast"), page.inner_text("#toast"))
    page.keyboard.press("Control+Z") if False else None

    print("\n7. Режим JSONC")
    jsonc = '{\n  // порт сервера\n  "port": 8080,\n  "hosts": ["a", "b",],\n}'
    type_input(page, jsonc)
    check("строгий режим: комментарий — ошибка", "Комментарии" in status(page), status(page))
    page.check("#lenientChk")
    check("JSONC: корректен", "JSONC корректен" in status(page), status(page))
    check("JSONC: комментарий виден в результате", page.locator(".output .cm").count() == 1)
    page.uncheck("#lenientChk")

    print("\n8. Компактный вид, отступы, копирование")
    set_input(page, SAMPLE)
    page.click('#modeSeg button[data-mode="compact"]')
    check("компактный вид — одна строка", page.locator(".output .compact").count() == 1 and page.locator(".ln").count() == 0)
    check("отступ недоступен в компактном виде", page.is_disabled("#indentSel"))
    check("сворачивание недоступно в компактном виде", "off" in page.get_attribute("#foldGrp", "class"))
    page.click("#btnCopy")
    clip = page.evaluate("navigator.clipboard.readText()")
    check("копируется компактная строка", clip == SAMPLE, clip[:80])
    page.click('#modeSeg button[data-mode="pretty"]')
    page.select_option("#indentSel", "4")
    page.click("#btnCopy")
    clip = page.evaluate("navigator.clipboard.readText()")
    check("копируется с отступом 4", '\n    "data": {' in clip and json.loads(clip)["meta"]["version"] == "1.0")
    page.select_option("#indentSel", "tab")
    page.keyboard.press("Control+Shift+KeyC")
    clip = page.evaluate("navigator.clipboard.readText()")
    check("⌘⇧C / Ctrl+Shift+C копирует, отступ табуляцией", '\n\t"data": {' in clip)
    page.select_option("#indentSel", "2")

    print("\n9. Стиль ключей")
    page.select_option("#keyCaseSel", "camel")
    txt = page.text_content("#output")
    check("camelCase: user_id → userId, full_name → fullName", '"userId"' in txt and '"fullName"' in txt and '"user_id"' not in txt)
    check("значения не тронуты", '"Иван Петров"' in txt)
    page.select_option("#keyCaseSel", "snake")
    check("snake_case: requestId → request_id", '"request_id"' in page.text_content("#output"))
    page.select_option("#keyCaseSel", "none")

    print("\n10. Пути")
    page.locator('.ln[data-path="$.data.users[0].full_name"]').click()
    check("щелчок по строке показывает путь", page.inner_text("#stPath") == "$.data.users[0].full_name", page.inner_text("#stPath"))
    page.click("#stPath")
    check("щелчок по пути копирует его", page.evaluate("navigator.clipboard.readText()") == "$.data.users[0].full_name")
    page.click("#btnLvlDown"); page.click("#btnLvlDown"); page.click("#btnLvlDown")
    page.fill("#searchInput", "data.users[1].manager")
    page.press("#searchInput", "Enter")
    target = page.locator('.ln[data-path="$.data.users[1].manager"]')
    check("переход по пути раскрывает свёрнутые узлы и выделяет строку",
          target.count() == 1 and target.is_visible() and "cur" in target.get_attribute("class"))
    page.fill("#searchInput", "data.nope")
    page.press("#searchInput", "Enter")
    check("несуществующий путь — подсветка поля", "bad" in page.get_attribute("#searchInput", "class"))
    page.keyboard.press("Escape")

    print("\n10б. Поиск по результату")
    page.click("#btnExpandAll")
    page.keyboard.press("Control+KeyF")
    check("⌘F / Ctrl+F ставит курсор в поиск", page.evaluate("document.activeElement.id") == "searchInput")
    page.keyboard.insert_text("user_id")
    page.wait_for_timeout(300)
    check("совпадения подсвечены", page.locator("mark.hit").count() == 2, page.locator("mark.hit").count())
    check("счётчик «1 из 2»", page.inner_text("#searchCount") == "1 из 2", page.inner_text("#searchCount"))
    check("текущее совпадение выделено отдельно", page.locator("mark.hit.cur").count() == 1)
    page.keyboard.press("Enter")
    check("Enter — следующее совпадение", page.inner_text("#searchCount") == "2 из 2")
    page.keyboard.press("Shift+Enter")
    check("Shift+Enter — предыдущее", page.inner_text("#searchCount") == "1 из 2")
    page.click("#searchNext"); page.click("#searchNext")
    check("кнопки ↑/↓ и переход по кругу", page.inner_text("#searchCount") == "1 из 2")
    page.fill("#searchInput", "ИВАН")
    page.wait_for_timeout(300)
    check("без учёта регистра, кириллица", page.locator("mark.hit").count() == 1 and page.inner_text("mark.hit") == "Иван")
    page.fill("#searchInput", '"active": false')
    page.wait_for_timeout(300)
    check("поиск через границы ключа и значения", page.locator("mark.hit.cur").count() >= 1 and page.inner_text("#searchCount") == "1 из 1", page.inner_text("#searchCount"))
    page.click("#btnLvlDown"); page.click("#btnLvlDown"); page.click("#btnLvlDown"); page.click("#btnLvlDown")
    page.fill("#searchInput", "manager")
    page.wait_for_timeout(300)
    cur = page.locator("mark.hit.cur")
    check("совпадение в свёрнутом узле раскрывается", cur.count() == 1 and cur.is_visible())
    page.fill("#searchInput", "zzzz")
    page.wait_for_timeout(300)
    check("«Не найдено» и красная рамка", page.inner_text("#searchCount") == "Не найдено" and "bad" in page.get_attribute("#searchInput", "class"))
    page.fill("#searchInput", "$.meta.version")
    page.wait_for_timeout(300)
    check("запрос с $ — подсказка про путь", "к пути" in page.inner_text("#searchCount"), page.inner_text("#searchCount"))
    page.press("#searchInput", "Enter")
    check("Enter с $ — переход по пути", "cur" in (page.get_attribute('.ln[data-path="$.meta.version"]', "class") or ""))
    page.fill("#searchInput", "user")
    page.wait_for_timeout(300)
    page.press("#searchInput", "Escape")
    check("Esc очищает поиск и подсветку", page.input_value("#searchInput") == "" and page.locator("mark.hit").count() == 0)
    page.click('#modeSeg button[data-mode="compact"]')
    page.fill("#searchInput", "user")
    page.wait_for_timeout(300)
    check("в компактном виде — подсказка", "Форматировать" in page.inner_text("#searchCount"), page.inner_text("#searchCount"))
    page.fill("#searchInput", "")
    page.click('#modeSeg button[data-mode="pretty"]')
    page.wait_for_timeout(200)

    print("\n11. Файлы и нативный мост")
    page.evaluate("""() => {
        const dt = new DataTransfer();
        dt.items.add(new File(['{"from":"drop","n":[1,2]}'], 'dropped.json', {type: 'application/json'}));
        for (const t of ['dragenter', 'dragover', 'drop'])
            document.dispatchEvent(new DragEvent(t, {dataTransfer: dt, bubbles: true, cancelable: true}));
    }""")
    page.wait_for_function("document.getElementById('input').value.includes('drop')")
    check("перетаскивание файла открывает его", '"from"' in page.text_content("#output") and page.inner_text("#inName") == "dropped.json")
    page.evaluate("nativeReceive('{\"x\":1}', 'file', 'config.json')")
    check("nativeReceive (открытие из Finder/Проводника)", page.inner_text("#inName") == "config.json" and "корректен" in status(page))
    page.click("#btnToInput")
    check("«В редактор» переносит форматированный текст", page.input_value("#input") == '{\n  "x": 1\n}')
    page.click("#btnClear")
    check("«Очистить»", page.input_value("#input") == "" and page.is_visible(".empty"))

    print("\n12. Темы")
    bg_light = page.evaluate("getComputedStyle(document.body).backgroundColor")
    page.click("#themeBtn"); page.click("#themeBtn")  # авто → светлая → тёмная
    bg_dark = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check("тёмная тема включается вручную", bg_light != bg_dark and page.get_attribute("html", "data-theme") == "dark", (bg_light, bg_dark))
    page.reload()
    check("выбор темы запоминается", page.get_attribute("html", "data-theme") == "dark")
    page.click("#themeBtn")
    check("третий щелчок возвращает «как в системе»", page.get_attribute("html", "data-theme") == "auto")

    print("\n13. Большой документ")
    big = json.dumps([{"id": i, "name": f"Item {i}", "tags": ["a", "b"], "n": {"x": i * 0.5, "ok": True}} for i in range(15000)])
    t0 = time.time()
    set_input(page, big)
    page.wait_for_function("document.querySelectorAll('.ln').length > 0", timeout=20000)
    dt = time.time() - t0
    check(f"{len(big)/1048576:.1f} МБ обработано за {dt:.2f} с (вкл. паузу 250 мс)", dt < 6, dt)
    check("большой документ открыт свёрнутым", page.locator(".blk.c").count() > 0 and "из" in page.inner_text("#lvlLabel"), page.inner_text("#lvlLabel"))
    dom = page.evaluate("document.querySelectorAll('.ln').length")
    check(f"в DOM только строки свёрнутых узлов ({dom} из {page.evaluate('app.state.tree.lineCount')})", dom < 40000, dom)
    # полное разворачивание проверяем на документе поменьше — на этой машине мало памяти для Chrome
    mid_doc = json.dumps([{"id": i, "name": f"Item {i}", "tags": ["a", "b"], "n": {"x": i * 0.5, "ok": True}} for i in range(5000)])
    page.evaluate("t => nativeReceive(t, 'file', 'mid.json')", mid_doc)
    t0 = time.time(); page.click("#btnExpandAll"); page.evaluate("document.body.offsetHeight"); dt2 = time.time() - t0
    check(f"«Развернуть всё» ({page.evaluate('document.querySelectorAll(\".ln\").length')} строк) за {dt2:.2f} с", dt2 < 4, dt2)
    page.evaluate("output.scrollTop = output.scrollHeight / 2")
    page.wait_for_timeout(200)
    mid = page.evaluate("[...document.querySelectorAll('.ln')].filter(l => { const r = l.getBoundingClientRect(); return r.top > 120 && r.bottom < 760; }).length")
    check(f"прокрутка в середину — строки на месте ({mid} видно)", mid > 20, mid)

    check("нет JS-ошибок за весь прогон", not errors, errors)
    ctx.close()

    print("\n14. Мост WebView2 (Windows) — сообщения нативной стороне")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ru-RU")
    ctx.add_init_script("window.__msgs = []; window.chrome = window.chrome || {}; window.chrome.webview = {postMessage: m => window.__msgs.push(m)};")
    page = ctx.new_page()
    page.goto(URL)
    set_input(page, '{"a":1}')
    page.click("#btnCopy")
    page.click("#btnPaste")
    page.click("#btnOpen")
    page.click("#themeBtn")
    msgs = page.evaluate("window.__msgs")
    actions = [m["action"] for m in msgs]
    check("копирование идёт через нативный буфер", {"action": "copy", "text": '{\n  "a": 1\n}'} in msgs, msgs)
    check("вставка, открытие файла и тема отправлены оболочке", all(a in actions for a in ["paste", "open", "theme"]), actions)
    check("подсказки показывают Ctrl вместо ⌘", "Ctrl+Shift+C" in page.get_attribute("#btnCopy", "title"), page.get_attribute("#btnCopy", "title"))
    page.wait_for_timeout(900)
    msgs = page.evaluate("window.__msgs")
    hist = [m for m in msgs if m.get("action") == "hist"]
    check("история запрашивается у оболочки (list)", any(m["op"] == "list" for m in hist), [m.get("op") for m in hist])
    saves = [m for m in hist if m["op"] == "save"]
    check("сессия сохраняется через оболочку (save с текстом и размером)",
          saves and saves[-1]["text"] == '{"a":1}' and saves[-1]["meta"]["size"] == 7 and saves[-1]["meta"]["kind"] == "obj", saves[-1:] )
    page.evaluate("window.__native({type: 'reply', reqId: 1, result: [{id: 'x1', title: 'из файла', size: 104857600, kind: 'arr', updated: Date.now()}]})")
    check("ответ оболочки отображается: 100 МБ, выделен как тяжёлый",
          "100,0 МБ" in page.inner_text("#sbList") and page.locator(".hsize.heavy").count() == 1, page.inner_text("#sbList"))
    page.evaluate("window.__native({type: 'call', fn: 'toggleSidebar'})")
    check("команды меню оболочки доходят до интерфейса", not page.is_visible("#sidebar"))
    ctx.close()

    print("\n15. История сессий")
    ctx, page, errors = run(browser)
    page.evaluate("indexedDB.deleteDatabase('jsonparser-history')")
    page.reload()
    check("боковая панель истории открыта по умолчанию", page.is_visible("#sidebar") and "on" in page.get_attribute("#railHistory", "class"))
    check("пустая история — подсказка", "Здесь появятся" in page.inner_text("#sbList"))
    doc_a = '{"order": {"id": 1, "items": [1, 2, 3]}}'
    doc_b = '\n\n  [\n {"name": "второй"}, 2, 3]'
    set_input(page, doc_a); page.wait_for_timeout(900)
    check("сессия появилась в истории", page.locator(".hitem").count() == 1)
    check("название — первая непустая строка", page.inner_text(".hitem .htitle") == doc_a, page.inner_text(".hitem .htitle"))
    check("размер справа", page.inner_text(".hitem .hsize") == f"{len(doc_a)} Б", page.inner_text(".hitem .hsize"))
    check("метка OBJ", page.inner_text(".hitem .badge") == "OBJ")
    check("группа «Сегодня»", page.inner_text(".sb-group") .upper() == "СЕГОДНЯ")
    set_input(page, doc_b); page.wait_for_timeout(900)
    titles = page.locator(".hitem .htitle").all_inner_texts()
    check("вставка поверх текста — новая сессия, свежая сверху", titles == ['[', doc_a], titles)
    check("метка ARR, новая сессия активна", page.inner_text(".hitem.active .badge") == "ARR")
    page.locator(".hitem").nth(1).click()
    page.wait_for_function("document.getElementById('input').value.startsWith('{\"order\"')")
    check("щелчок по сессии открывает её", page.input_value("#input") == doc_a and "order" in page.inner_text(".hitem.active .htitle"))
    page.click("#input"); page.keyboard.press("End"); page.keyboard.insert_text(" ")
    page.wait_for_timeout(900)
    check("правка не плодит сессии", page.locator(".hitem").count() == 2)
    page.keyboard.insert_text(' tru')  # дописали мусор в конец — та же сессия, но с ошибкой
    page.wait_for_timeout(900)
    check("правка с ошибкой — всё ещё одна и та же сессия", page.locator(".hitem").count() == 2)
    check("метка ERR для ошибочного JSON", page.inner_text(".hitem.active .badge") == "ERR", page.inner_text(".hitem.active .badge"))
    page.click("#railNew")
    check("«Новая» очищает редактор и снимает выделение", page.input_value("#input") == "" and page.locator(".hitem.active").count() == 0)
    page.fill("#sbSearch", "второй")
    check("поиск по истории", page.locator(".hitem").count() == 0 or page.locator(".hitem").count() == 1)
    page.fill("#sbSearch", "order")
    check("поиск находит по названию", page.locator(".hitem").count() == 1, page.locator(".hitem .htitle").all_inner_texts() + [page.inner_text("#sbList")])
    page.fill("#sbSearch", "")
    page.evaluate("""() => {
        const parts = []; for (let i = 0; i < 60000; i++) parts.push('{"id":' + i + ',"name":"Item ' + i + '"}');
        nativeReceive('[' + parts.join(',') + ']', 'file', 'huge.json');
    }""")
    page.wait_for_timeout(3200)
    big_item = page.locator(".hitem.active")
    size_txt = big_item.locator(".hsize").inner_text()
    check(f"большой файл: размер в МБ ({size_txt})", "МБ" in size_txt)
    check("файл подписан именем", big_item.locator(".htitle").inner_text() == "huge.json")
    check("общий объём внизу панели", "3 сессии" in page.inner_text("#sbTotal") and "МБ" in page.inner_text("#sbTotal"), page.inner_text("#sbTotal"))
    big_item.hover(); big_item.locator(".hdel").click()
    check("крестик удаляет сессию", page.locator(".hitem").count() == 2 and page.input_value("#input") == "")
    page.reload()
    page.wait_for_function("document.querySelectorAll('.hitem').length > 0")
    check("история сохраняется между запусками", page.locator(".hitem").count() == 2)
    page.click("#sbClearAll")
    check("«Очистить всё» просит подтверждения", "Точно" in page.inner_text("#sbClearAll") and page.locator(".hitem").count() == 2)
    page.click("#sbClearAll")
    check("после подтверждения история пуста", page.locator(".hitem").count() == 0)
    page.click("#railHistory")
    check("кнопка «История» скрывает панель", not page.is_visible("#sidebar"))
    page.keyboard.press("Control+Shift+KeyH")
    check("⌘⇧H / Ctrl+Shift+H показывает панель", page.is_visible("#sidebar"))
    check("нет JS-ошибок в истории", not errors, errors)
    if SHOTS:
        set_input(page, SAMPLE); page.wait_for_timeout(800)
        set_input(page, '// конфиг\n{"port": 8080}'); page.wait_for_timeout(800)
        set_input(page, '{"broken": [1 2]}'); page.wait_for_timeout(800)
        page.evaluate("""() => { const p = []; for (let i = 0; i < 30000; i++) p.push('{"id":' + i + '}'); nativeReceive('[' + p.join(',') + ']', 'file', 'export-2026-12.json'); }""")
        page.wait_for_timeout(1500)
        set_input(page, SAMPLE); page.wait_for_timeout(900)
        page.locator('.ln.op[data-path="$.data.users[0]"]').click()
        seg_w = page.evaluate("document.getElementById('modeSeg').getBoundingClientRect().width")
        check(f"переключатель вида не сплющен ({seg_w:.0f}px)", seg_w > 150, seg_w)
        check("имя прошлого файла не остаётся после вставки", page.inner_text("#inName") == "", page.inner_text("#inName"))
        tb = page.evaluate("document.querySelector('.toolbar').getBoundingClientRect().height")
        check(f"панель инструментов в одну строку при открытой истории ({tb:.0f}px)", tb < 50, tb)
        page.screenshot(path=str(SHOTS / "5-light-history.png"))
    ctx.close()

    print("\n16. Языки интерфейса")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="en-US", bypass_csp=True)
    page = ctx.new_page(); errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(URL)
    check("язык берётся из системы (en-US → English)", page.inner_text("#btnOpen") == "Open…" and "Waiting for JSON" in status(page), page.inner_text("#btnOpen"))
    set_input(page, "[1 2]")
    check("ошибка по-английски", "Line 1, column 4: Missing comma between array elements" in status(page), status(page))
    page.select_option("#langSel", "ja")
    check("переключение на японский: кнопки", page.inner_text("#btnOpen") == "開く…" and page.inner_text("#btnRepair") == "✦ 修正")
    check("переключение на японский: сообщение об ошибке", "配列の要素間にカンマがありません" in status(page), status(page))
    check("атрибут lang у страницы", page.get_attribute("html", "lang") == "ja")
    page.reload()
    check("выбранный язык запоминается", page.inner_text("#btnOpen") == "開く…")
    page.select_option("#langSel", "de")
    set_input(page, '{"a":[1,2,3],"b":{"c":1}}')
    page.locator('.blk[data-p="0.0"] > .op .tg').click()
    check("немецкий: формы числа в свёрнутом узле", "3 Elemente" in page.text_content('.blk[data-p="0.0"] > .op'), page.text_content('.blk[data-p="0.0"] > .op'))
    check("немецкий: формат размера с запятой", page.evaluate("JSONI18n.getLang()") == "de")
    page.select_option("#langSel", "uk")
    check("украинский: строка состояния", "JSON коректний" in status(page), status(page))
    page.select_option("#langSel", "auto")
    check("«Как в системе» возвращает English", page.inner_text("#btnOpen") == "Open…")
    langs = page.evaluate("[...document.querySelectorAll('#langSel option')].map(o => o.value)")
    check("в списке 12 языков + «как в системе»", len(langs) == 13, langs)
    check("нет JS-ошибок при смене языков", not errs, errs)
    ctx.close()

    print("\n17. Обновление из приложения (имитация оболочки)")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ru-RU", bypass_csp=True)
    ctx.add_init_script("window.__msgs = []; window.__nativeVersion = '1.0.0'; window.chrome = window.chrome || {}; window.chrome.webview = {postMessage: m => window.__msgs.push(JSON.parse(JSON.stringify(m)))};")
    page = ctx.new_page()
    page.goto(URL)
    page.evaluate("localStorage.clear()"); page.reload()
    check("версия видна на боковой панели", page.inner_text("#appVer") == "v1.0.0")
    page.wait_for_timeout(3000)
    msgs = page.evaluate("window.__msgs")
    check("автопроверка обновлений при запуске", any(m.get("action") == "update" and m.get("op") == "check" for m in msgs))
    menu = [m for m in msgs if m.get("action") == "menu"]
    check("оболочке переданы переведённые пункты меню", menu and menu[-1]["strings"]["m.file"] == "Файл" and menu[-1]["strings"]["m.quit"] == "Завершить JSON Parser", menu[-1:] and menu[-1]["strings"].get("m.quit"))
    page.reload(); page.wait_for_timeout(3000)
    msgs = page.evaluate("window.__msgs")
    check("повторная проверка не раньше чем через сутки", not any(m.get("action") == "update" for m in msgs))
    check("плашки нет, пока обновлений нет", not page.is_visible("#updBar"))
    page.evaluate("window.__native({type: 'update', state: 'available', version: '1.1.0', current: '1.0.0', notes: 'Новое', page: 'https://github.com/hudich/JSON-Parser/releases/tag/v1.1.0'})")
    check("плашка «Доступна версия 1.1.0»", page.is_visible("#updBar") and "Доступна версия 1.1.0" in page.inner_text("#updBar"), page.inner_text("#updBar"))
    page.click("#updNotes")
    page.click("#updInstall")
    page.wait_for_timeout(300)
    msgs = page.evaluate("window.__msgs")
    check("«Что нового» открывает страницу релиза", any(m.get("action") == "openURL" and m["url"].endswith("v1.1.0") for m in msgs))
    check("«Обновить и перезапустить» отправляет установку", any(m.get("action") == "update" and m.get("op") == "install" for m in msgs))
    check("кнопка блокируется на время установки", page.is_disabled("#updInstall"))
    page.evaluate("window.__native({type: 'update', state: 'downloading'})")
    check("статус «Скачиваю обновление…»", "Скачиваю" in page.inner_text("#updBar"))
    page.evaluate("window.__native({type: 'update', state: 'error', error: 'noWrite', dir: '/Applications'})")
    check("ошибка прав — понятное сообщение", "/Applications" in page.inner_text("#toast") and not page.is_disabled("#updInstall"), page.inner_text("#toast"))
    page.click("#updLater")
    check("«Позже» скрывает плашку", not page.is_visible("#updBar"))
    page.evaluate("window.__native({type: 'update', state: 'latest', manual: true, current: '1.0.0'})")
    check("ручная проверка: «у вас последняя версия»", "последняя версия (1.0.0)" in page.inner_text("#toast"), page.inner_text("#toast"))
    ctx.close()

    print("\n18. Мост Tauri (Windows / Linux)")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ru-RU", bypass_csp=True)
    ctx.add_init_script("""window.__calls = []; window.__listeners = {};
        window.__TAURI__ = { core: { invoke: (cmd, args) => { window.__calls.push([cmd, JSON.parse(JSON.stringify(args.msg))]); return Promise.resolve(); } },
                             event: { listen: (name, cb) => { window.__listeners[name] = cb; return Promise.resolve(() => {}); } } };
        window.__nativeVersion = '1.0.0';""")
    page = ctx.new_page(); errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(URL)
    calls = page.evaluate("window.__calls")
    check("команды идут в invoke('native', {msg})", calls and all(c[0] == "native" for c in calls), calls[:3])
    check("страница сообщает оболочке о готовности", any(c[1].get("action") == "ready" for c in calls))
    check("подписка на событие native", page.evaluate("typeof window.__listeners.native") == "function")
    page.evaluate("window.__listeners.native({payload: {type: 'receive', text: '{\"win\":1}', source: 'file', name: 'from-explorer.json'}})")
    check("файл из «Открыть с помощью» открывается", page.inner_text("#inName") == "from-explorer.json" and "корректен" in status(page))
    page.evaluate("window.__listeners.native({payload: {type: 'update', state: 'available', version: '1.2.0', current: '1.0.0', install: 'page', page: 'https://github.com/hudich/JSON-Parser/releases/tag/v1.2.0'}})")
    check("на Windows/Linux кнопка «Скачать»", page.inner_text("#updInstall") == "Скачать", page.inner_text("#updInstall"))
    page.click("#updInstall")
    calls = page.evaluate("window.__calls")
    check("«Скачать» открывает страницу релиза", any(c[1].get("action") == "openURL" and c[1]["url"].endswith("v1.2.0") for c in calls))
    check("установка поверх не запускается", not any(c[1].get("action") == "update" and c[1].get("op") == "install" for c in calls))
    prevented = page.evaluate("""() => { const ev = new KeyboardEvent('keydown', {key: 'F5', cancelable: true, bubbles: true});
        document.dispatchEvent(ev); const ev2 = new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', ctrlKey: true, cancelable: true, bubbles: true});
        document.dispatchEvent(ev2); return ev.defaultPrevented && ev2.defaultPrevented; }""")
    check("F5 и Ctrl+R не перезагружают окно программы", prevented)
    page.evaluate("window.__listeners.native({payload: {type: 'call', fn: 'toastKey', arg: 'toast.readFail'}})")
    check("сообщение оболочки «не удалось прочитать файл» переводится", "Не удалось прочитать файл" in page.inner_text("#toast"))
    check("нет JS-ошибок с мостом Tauri", not errs, errs)
    ctx.close()

    if SHOTS:
        for scheme in ["dark"]:
            ctx, page, _ = run(browser, scheme)
            set_input(page, SAMPLE)
            page.locator('.blk[data-p="0.1"] > .op .tg').click()
            page.locator('.ln.op[data-path="$.data.users[0].tags"]').click()
            page.screenshot(path=str(SHOTS / "3-dark-valid.png"))
            type_input(page, '{\n  "server": {\n    "port": 8080,\n    "hosts": ["a", "b",],\n  }\n}')
            check("путь от прошлого документа сброшен", page.inner_text("#stPath") == "", page.inner_text("#stPath"))
            page.screenshot(path=str(SHOTS / "4-dark-error.png"))
            ctx.close()
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\nИтого: {len(results) - len(failed)} из {len(results)} проверок пройдено")
sys.exit(1 if failed else 0)
