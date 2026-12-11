/* JSON Parser — интерфейс (общий для macOS и Windows) */
(function () {
  'use strict';

  var C = window.JSONCore;
  function $(id) { return document.getElementById(id); }

  var input = $('input'), backdrop = $('backdrop'), output = $('output');
  var stMsg = $('stMsg'), stInfo = $('stInfo'), stPath = $('stPath');
  var inMeta = $('inMeta'), outMeta = $('outMeta'), inName = $('inName');
  var lvlLabel = $('lvlLabel'), foldGrp = $('foldGrp'), indentSel = $('indentSel'), wrapChk = $('wrapChk');
  var lenientChk = $('lenientChk'), keyCaseSel = $('keyCaseSel'), themeBtn = $('themeBtn'), pathInput = $('pathInput');
  var btnRepair = $('btnRepair');
  var leftPane = $('leftPane'), splitter = $('splitter'), dropEl = $('drop'), toastEl = $('toast'), fileInput = $('fileInput');

  // ---------- Мост к нативной оболочке ----------
  // macOS: WKWebView (window.webkit.messageHandlers.native), Windows: WebView2 (window.chrome.webview)
  var bridge = null;
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native) {
    bridge = function (m) { window.webkit.messageHandlers.native.postMessage(m); };
  } else if (window.chrome && window.chrome.webview) {
    bridge = function (m) { window.chrome.webview.postMessage(m); };
  }
  // Ответы и команды от оболочки приходят в window.__native(msg)
  var pending = {}, reqSeq = 0;
  function nativeRequest(op, payload) {
    return new Promise(function (resolve) {
      var id = ++reqSeq;
      pending[id] = resolve;
      var m = { action: 'hist', op: op, reqId: id };
      for (var k in payload) m[k] = payload[k];
      bridge(m);
      setTimeout(function () { if (pending[id]) { delete pending[id]; resolve(null); } }, 60000);
    });
  }
  window.__native = function (msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'reply') {
      var cb = pending[msg.reqId];
      if (cb) { delete pending[msg.reqId]; cb(msg.result); }
    } else if (msg.type === 'receive') {
      window.nativeReceive(msg.text, msg.source, msg.name);
    } else if (msg.type === 'call' && window.app && typeof window.app[msg.fn] === 'function') {
      window.app[msg.fn](msg.arg);
    }
  };
  if (window.chrome && window.chrome.webview && window.chrome.webview.addEventListener) {
    window.chrome.webview.addEventListener('message', function (e) { window.__native(e.data); });
  }

  var isMac = /Mac/.test(navigator.platform || navigator.userAgent);
  if (!isMac) {
    // Подсказки с ⌘ → Ctrl на Windows
    var titled = document.querySelectorAll('[title]');
    for (var ti = 0; ti < titled.length; ti++) {
      titled[ti].title = titled[ti].title.replace(/⌘[^\s/)]*\s*\/\s*/g, '').replace(/⌘⇧/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+');
    }
    input.placeholder = input.placeholder.replace('⌘V / Ctrl+V', 'Ctrl+V');
  }

  var SYNC_LIMIT = 300000;   // до этого размера пересчёт на каждое нажатие
  var AUTO_FOLD_LINES = 20000; // больше строк — открывать свёрнутым

  // ---------- Настройки ----------
  var prefs = { indent: '2', mode: 'pretty', wrap: false, split: 0.42, lenient: false, keyCase: 'none', theme: 'auto', sidebar: true };
  try {
    var saved = JSON.parse(localStorage.getItem('jsonparser.prefs') || '{}');
    for (var k in saved) if (Object.prototype.hasOwnProperty.call(prefs, k)) prefs[k] = saved[k];
  } catch (e) { /* хранилище недоступно — не страшно */ }
  function savePrefs() {
    try { localStorage.setItem('jsonparser.prefs', JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  var state = { analysis: null, tree: null, collapsed: new Set(), level: null, curPath: '' };
  var suppressInput = false, pasteInfo = null, timer = null;

  function unit() { return prefs.indent === 'tab' ? '\t' : '        '.slice(0, +prefs.indent); }
  function esc(s) { return C.escapeHTML(s); }

  function utf8Len(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }
  function fmtSize(b) {
    if (b < 1024) return b + ' Б';
    if (b < 1048576) return (b / 1024).toFixed(1).replace('.', ',') + ' КБ';
    return (b / 1048576).toFixed(1).replace('.', ',') + ' МБ';
  }
  function fmtNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }

  var EMPTY_HTML =
    '<div class="empty"><div class="big">{ }</div>' +
    '<div>Вставьте JSON слева — ' + (isMac ? '<kbd>⌘</kbd> <kbd>V</kbd>' : '<kbd>Ctrl</kbd> <kbd>V</kbd>') + '</div>' +
    '<div>или перетащите файл .json в окно</div></div>';

  // ---------- Анализ и отрисовка ----------
  function render(opts) {
    opts = opts || {};
    var text = input.value;
    var a = C.analyze(text, { lenient: prefs.lenient });
    state.analysis = a;
    if (opts.reset) { state.collapsed = new Set(); state.level = null; setCurPath(''); }
    renderBackdrop(a);

    var lines = text ? text.split('\n').length : 0;
    inMeta.textContent = text ? fmtNum(text.length) + ' симв. · ' + fmtNum(lines) + ' стр.' : '';
    btnRepair.classList.toggle('warn', !!a.error);

    state.tree = null;
    if (!a.empty && prefs.mode === 'pretty') {
      try { state.tree = C.buildTree(a, { keyCase: prefs.keyCase }); } catch (e) { state.tree = null; }
    }
    if (opts.reset && state.tree) {
      var L = C.autoLevel(state.tree, AUTO_FOLD_LINES);
      if (L != null) {
        collapseToLevel(L);
        toast('Большой документ (' + fmtNum(state.tree.lineCount) + ' строк) — свёрнут до уровня ' + L);
      }
    }
    renderOutput();
    setStatus(a, state.tree);
    scheduleSave();
    if (opts.scrollToError && a.error) revealError(false);
    else if (opts.reset) { output.scrollTop = 0; output.scrollLeft = 0; }
  }

  function renderOutput() {
    var a = state.analysis;
    var keepTop = output.scrollTop, keepLeft = output.scrollLeft;
    if (!a || a.empty) {
      output.innerHTML = EMPTY_HTML;
      outMeta.textContent = '';
      updateFoldUI();
      return;
    }
    if (state.tree) {
      try {
        var r = C.renderHTML(state.tree, unit(), state.collapsed);
        output.innerHTML = '<div class="lines">' + r.html + '</div>';
        var digits = String(r.lines).length;
        output.style.setProperty('--gw', 'calc(' + (digits * 0.9 + 0.6).toFixed(1) + 'ch + 26px)');
        outMeta.textContent = fmtNum(r.lines) + ' стр.';
      } catch (e) {
        state.tree = null;
      }
    }
    if (!state.tree) {
      output.innerHTML = '<div class="compact">' + C.renderCompactHTML(a, { keyCase: prefs.keyCase }) + '</div>';
      outMeta.textContent = 'в одну строку';
    }
    output.scrollTop = keepTop;
    output.scrollLeft = keepLeft;
    if (state.curPath) markCurLine(state.curPath);
    updateFoldUI();
  }

  function renderBackdrop(a) {
    if (!a.error) {
      if (backdrop.firstChild) backdrop.textContent = '';
      return;
    }
    var t = a.text, e = a.error, html;
    if (e.eof) {
      html = esc(t.slice(0, e.start)) + '<mark class="eof"></mark>' + esc(t.slice(e.start));
    } else {
      var end = Math.max(e.end, e.start + 1);
      html = esc(t.slice(0, e.start)) + '<mark>' + esc(t.slice(e.start, end)) + '</mark>' + esc(t.slice(end));
    }
    backdrop.innerHTML = html + '\n​';
    backdrop.scrollTop = input.scrollTop;
  }

  function rootSummary(a, tree) {
    var first = null;
    for (var i = 0; i < a.tokens.length; i++) if (a.tokens[i].type !== 'comment') { first = a.tokens[i]; break; }
    if (first && (first.type === '{' || first.type === '[')) {
      var items = 0;
      if (tree) for (var j = 0; j < tree.items.length; j++) if (tree.items[j].block) { items = tree.items[j].block.items || 0; break; }
      return first.type === '{'
        ? 'Объект · ' + items + ' ' + C.plural(items, 'ключ', 'ключа', 'ключей')
        : 'Массив · ' + items + ' ' + C.plural(items, 'элемент', 'элемента', 'элементов');
    }
    return 'Значение';
  }

  function setStatus(a, tree) {
    if (a.empty) {
      stMsg.className = 'st-msg';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt">Ожидаю JSON</span>';
      stInfo.textContent = '';
      return;
    }
    var info = [];
    if (a.valid) {
      info.push(rootSummary(a, tree));
      if (tree) info.push('глубина ' + tree.maxDepth);
      if (tree && tree.bigCount) info.push(tree.bigCount + ' ' + C.plural(tree.bigCount, 'большое число', 'больших числа', 'больших чисел') + ' (сохранены точно)');
    }
    info.push(fmtSize(utf8Len(a.text)));
    stInfo.textContent = info.join(' · ');
    if (a.valid) {
      stMsg.className = 'st-msg ok';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt">' + (a.lenient ? 'JSONC корректен' : 'JSON корректен') + '</span>';
    } else {
      var e = a.error;
      stMsg.className = 'st-msg bad';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt" id="errText">Строка ' + e.line + ', столбец ' + e.col + ': ' +
        esc(e.message) + '</span><a id="goErr" title="Выделить место ошибки">Показать</a>';
    }
  }

  // ---------- Сворачивание по узлам и уровням ----------
  function maxDepth() { return state.tree ? state.tree.maxDepth : 0; }

  function updateFoldUI() {
    var on = !!state.tree && state.tree.maxDepth > 0;
    foldGrp.classList.toggle('off', !on);
    if (!on) { lvlLabel.textContent = 'Уровень —'; return; }
    var m = maxDepth();
    if (state.level != null && state.level > m) state.level = null;
    lvlLabel.textContent = 'Уровень ' + (state.level == null ? m : state.level) + ' из ' + m;
  }

  function collapseToLevel(L) {
    state.level = L;
    state.collapsed = new Set();
    var bl = state.tree.blocks;
    for (var i = 0; i < bl.length; i++) if (bl[i].depth > L) state.collapsed.add(bl[i].path);
  }

  function applyLevel(L) {
    if (!state.tree) return;
    collapseToLevel(Math.max(0, Math.min(maxDepth(), L)));
    renderOutput();
  }
  function currentLevel() { return state.level == null ? maxDepth() : state.level; }
  function levelDown() { applyLevel(currentLevel() - 1); }
  function levelUp() { applyLevel(currentLevel() + 1); }
  function expandAll() { applyLevel(maxDepth()); }
  function collapseAll() { applyLevel(1); }

  function fillLazy(blk) {
    var body = blk.querySelector(':scope > .body');
    if (body && body.dataset.lazy) {
      body.innerHTML = C.renderBlockBody(state.tree, blk.dataset.p, unit(), state.collapsed);
      delete body.dataset.lazy;
    }
  }
  function setBlock(blk, collapsed) {
    var p = blk.dataset.p;
    if (collapsed) state.collapsed.add(p);
    else { state.collapsed.delete(p); fillLazy(blk); }
    blk.classList.toggle('c', collapsed);
  }
  function setSubtree(blk, collapsed) {
    var p = blk.dataset.p, pre = p + '.';
    var bl = state.tree.blocks;
    for (var i = 0; i < bl.length; i++) {
      if (bl[i].path.indexOf(pre) === 0) {
        if (collapsed) state.collapsed.add(bl[i].path); else state.collapsed.delete(bl[i].path);
      }
    }
    var inner = blk.querySelectorAll('.blk');
    for (var j = 0; j < inner.length; j++) inner[j].classList.toggle('c', collapsed);
    if (!collapsed) {
      // свёрнутые потомки были не отрисованы — перерисуем содержимое блока целиком
      var body = blk.querySelector(':scope > .body');
      body.innerHTML = C.renderBlockBody(state.tree, p, unit(), state.collapsed);
      delete body.dataset.lazy;
    }
    setBlock(blk, collapsed);
  }

  output.addEventListener('click', function (e) {
    var t = e.target.closest('.tg, .dots');
    if (t) {
      var blk = t.closest('.blk');
      if (!blk || !state.tree) return;
      var collapse = t.classList.contains('tg') ? !blk.classList.contains('c') : false;
      if (e.altKey) setSubtree(blk, collapse); else setBlock(blk, collapse);
      state.level = null;
      updateFoldUI();
      e.preventDefault();
      return;
    }
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    var ln = e.target.closest('.ln');
    if (ln && ln.dataset.path) setCurPath(ln.dataset.path, ln);
  });

  // ---------- Пути ----------
  function setCurPath(p, lineEl) {
    state.curPath = p || '';
    stPath.textContent = state.curPath;
    var old = output.querySelector('.ln.cur');
    if (old) old.classList.remove('cur');
    if (lineEl) lineEl.classList.add('cur');
  }
  function lineByPath(p) {
    try { return output.querySelector('.ln[data-path="' + CSS.escape(p) + '"]'); } catch (e) { return null; }
  }
  function markCurLine(p) {
    var el = lineByPath(p);
    if (el) el.classList.add('cur');
    else if (!state.tree || !C.findPath(state.tree, [p])) setCurPath(''); // путь исчез из документа
  }
  stPath.addEventListener('click', function () {
    if (!state.curPath) return;
    copyText(state.curPath).then(function () { toast('Путь скопирован: ' + state.curPath); });
  });
  function goToPath(str) {
    if (!state.tree) { toast('Переход по пути работает в режиме «Форматировать»'); return false; }
    var found = C.findPath(state.tree, C.pathCandidates(str));
    if (!found) return false;
    var changed = false;
    for (var i = 0; i < found.chain.length; i++) if (state.collapsed.delete(found.chain[i])) changed = true;
    if (changed) { state.level = null; renderOutput(); }
    var el = lineByPath(found.path);
    if (el) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      setCurPath(found.path, el);
    }
    return true;
  }
  pathInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      var ok = goToPath(pathInput.value);
      pathInput.classList.toggle('bad', !ok);
      if (!ok) toast('Путь не найден: ' + pathInput.value);
      e.preventDefault();
    } else if (e.key === 'Escape') {
      pathInput.value = '';
      pathInput.classList.remove('bad');
      output.focus();
    }
  });
  pathInput.addEventListener('input', function () { pathInput.classList.remove('bad'); });

  // ---------- Ошибка: показать место ----------
  function revealError(selectInput) {
    var a = state.analysis;
    if (!a || !a.error) return;
    var e = a.error;
    if (state.tree && state.tree.errChain) {
      var changed = false;
      for (var i = 0; i < state.tree.errChain.length; i++) if (state.collapsed.delete(state.tree.errChain[i])) changed = true;
      if (changed) { state.level = null; renderOutput(); }
    }
    var el = output.querySelector('.err');
    if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (selectInput) {
      input.focus();
      input.setSelectionRange(e.start, e.eof ? e.start : Math.max(e.end, e.start + 1));
    }
    var m = backdrop.querySelector('mark');
    if (m) {
      input.scrollTop = Math.max(0, m.offsetTop - input.clientHeight / 3);
      backdrop.scrollTop = input.scrollTop;
    }
  }
  stMsg.addEventListener('click', function (e) {
    if (e.target.id === 'goErr' || e.target.id === 'errText') revealError(true);
  });

  // ---------- Ввод ----------
  input.addEventListener('scroll', function () { backdrop.scrollTop = input.scrollTop; });
  input.addEventListener('paste', function () {
    var whole = input.selectionStart === 0 && input.selectionEnd === input.value.length;
    pasteInfo = { whole: whole };
    if (whole) { flushSave(); detachSession(); inName.textContent = ''; } // вставка поверх всего текста — новая сессия
  });
  input.addEventListener('input', function () {
    if (suppressInput) return;
    var p = pasteInfo;
    pasteInfo = null;
    var opts = p ? { reset: p.whole, scrollToError: true } : {};
    clearTimeout(timer);
    if (input.value.length < SYNC_LIMIT) render(opts);
    else timer = setTimeout(function () { render(opts); }, 250);
  });

  function setText(text, opts) {
    opts = opts || {};
    if (opts.session === 'new') { flushSave(); detachSession(); session.name = opts.name || ''; }
    var ok = false;
    if (opts.undoable && text.length < 2000000) {
      input.focus();
      input.select();
      suppressInput = true;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      suppressInput = false;
    }
    if (!ok || input.value !== text) input.value = text;
    input.setSelectionRange(0, 0);
    input.scrollTop = 0;
    if (opts.name !== undefined) inName.textContent = opts.name || '';
    render({ reset: true, scrollToError: true });
  }

  // ---------- Исправление ----------
  function doRepair() {
    var src = input.value;
    if (!src.trim()) { toast('Нечего исправлять'); return; }
    var r = C.repair(src);
    if (!r.text) { toast('Не удалось найти в тексте JSON'); return; }
    if (!r.changes.length && C.analyze(src).valid) { toast('Исправлять нечего — JSON корректен'); return; }
    var fixed = C.analyze(r.text);
    var pretty = C.treeToText(C.buildTree(fixed), unit());
    setText(pretty, { undoable: true });
    var list = r.changes.map(function (c) { return c.msg; }).join(', ');
    toast('Исправлено: ' + (list || 'форматирование'), 4500);
  }
  btnRepair.addEventListener('click', doRepair);

  // ---------- Буфер обмена ----------
  function outputText() {
    var a = state.analysis;
    if (!a || a.empty) return '';
    if (prefs.mode === 'pretty') {
      var tree = state.tree || C.buildTree(a, { keyCase: prefs.keyCase });
      return C.treeToText(tree, unit());
    }
    return C.minify(a, { keyCase: prefs.keyCase });
  }
  function copyText(t) {
    if (bridge) { bridge({ action: 'copy', text: t }); return Promise.resolve(); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(t).catch(function () { legacyCopy(t); });
    }
    legacyCopy(t);
    return Promise.resolve();
  }
  function legacyCopy(t) {
    var ta = document.createElement('textarea');
    ta.value = t;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }
  function copyOutput() {
    var t = outputText();
    if (!t) { toast('Нечего копировать'); return; }
    copyText(t).then(function () {
      toast(state.analysis.valid ? 'Результат скопирован' : 'Скопировано, но в JSON есть ошибка');
    });
  }
  function pasteFromClipboard() {
    if (bridge) { bridge({ action: 'paste' }); return; }
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) { setText(t, { undoable: true, name: '', session: 'new' }); })
        .catch(function () { toast('Нет доступа к буферу — вставьте сочетанием клавиш в поле слева'); });
    } else {
      toast('Вставьте сочетанием клавиш в поле слева');
    }
  }

  var toastTimer = null;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, ms || 1800);
  }

  // ---------- Файлы ----------
  function openFile() {
    if (bridge) bridge({ action: 'open' });
    else fileInput.click();
  }
  function readFile(file) {
    var fr = new FileReader();
    fr.onload = function () { setText(String(fr.result), { name: file.name, session: 'new' }); };
    fr.onerror = function () { toast('Не удалось прочитать файл'); };
    fr.readAsText(file);
  }
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) readFile(fileInput.files[0]);
    fileInput.value = '';
  });

  var dragDepth = 0;
  function hasFiles(e) {
    var types = e.dataTransfer && e.dataTransfer.types;
    if (!types) return false;
    for (var i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
    return false;
  }
  document.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    dragDepth++;
    dropEl.classList.add('on');
    e.preventDefault();
  });
  document.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', function (e) {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropEl.classList.remove('on');
  });
  document.addEventListener('drop', function (e) {
    dragDepth = 0;
    dropEl.classList.remove('on');
    if (!hasFiles(e)) return;
    e.preventDefault();
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readFile(f);
  });

  // Вызывается из нативной оболочки
  window.nativeReceive = function (text, source, name) {
    setText(String(text == null ? '' : text), {
      undoable: source === 'paste',
      name: source === 'file' ? (name || '') : '',
      session: 'new'
    });
  };

  // ---------- История сессий ----------
  var H = window.JSONHistory;
  var store = H.createStore(bridge ? nativeRequest : null);
  var histItems = [];
  var session = { id: null, created: 0, name: '', savedText: null };
  var saveTimer = null;
  var sidebar = $('sidebar'), sbList = $('sbList'), sbSearch = $('sbSearch'), sbTotal = $('sbTotal'), sbClearAll = $('sbClearAll');

  function detachSession() { clearTimeout(saveTimer); session = { id: null, created: 0, name: '', savedText: null }; markActive(); }
  function sessionKind(a) {
    if (!a || a.empty) return 'val';
    if (a.error) return 'err';
    var hasComment = false, first = null;
    for (var i = 0; i < a.tokens.length; i++) {
      var t = a.tokens[i];
      if (t.type === 'comment') hasComment = true; else if (!first) first = t;
    }
    if (hasComment) return 'jsonc';
    return first && first.type === '{' ? 'obj' : first && first.type === '[' ? 'arr' : 'val';
  }
  var KIND_LABEL = { obj: 'OBJ', arr: 'ARR', val: 'VAL', err: 'ERR', jsonc: 'JSONC' };

  function scheduleSave() {
    clearTimeout(saveTimer);
    var text = input.value;
    if (!text.trim()) {
      // текст стёрт вручную — сессия остаётся в истории, следующий ввод начнёт новую
      if (session.id && session.savedText !== null) detachSession();
      return;
    }
    if (text === session.savedText) return;
    if (!session.id) { session.id = H.newId(); session.created = Date.now(); }
    saveTimer = setTimeout(flushSave, text.length > 2000000 ? 2500 : 700);
  }
  function flushSave() {
    clearTimeout(saveTimer);
    var text = input.value;
    if (!session.id || !text.trim() || text === session.savedText) return Promise.resolve();
    var a = state.analysis && state.analysis.text === text ? state.analysis : C.analyze(text, { lenient: prefs.lenient });
    var meta = {
      id: session.id, title: H.firstLine(text), size: H.utf8Len(text), kind: sessionKind(a),
      name: session.name || '', created: session.created || Date.now(), updated: Date.now()
    };
    session.savedText = text;
    upsertItem(meta);
    return Promise.resolve(store.save(meta, text)).catch(function () { toast('Не удалось сохранить сессию в историю'); });
  }
  function upsertItem(meta) {
    for (var i = 0; i < histItems.length; i++) if (histItems[i].id === meta.id) { histItems.splice(i, 1); break; }
    histItems.unshift(meta);
    renderSidebar();
  }
  function newSession() {
    flushSave();
    detachSession();
    setText('', { undoable: true, name: '' });
    pathInput.value = '';
    input.focus();
  }
  function openSession(id) {
    if (id === session.id) return;
    flushSave();
    var meta = null;
    for (var i = 0; i < histItems.length; i++) if (histItems[i].id === id) meta = histItems[i];
    if (!meta) return;
    if (meta.size > 20 * 1048576) toast('Загружаю ' + fmtSize(meta.size) + '…', 1200);
    store.load(id).then(function (text) {
      if (text == null) { toast('Сессия не найдена на диске'); removeSession(id); return; }
      session = { id: id, created: meta.created, name: meta.name || '', savedText: text };
      setText(text, { name: meta.name || '' });
      markActive();
    });
  }
  function removeSession(id) {
    for (var i = 0; i < histItems.length; i++) if (histItems[i].id === id) { histItems.splice(i, 1); break; }
    store.remove(id);
    if (id === session.id) { detachSession(); setText('', { name: '' }); }
    renderSidebar();
  }
  function clearHistory() {
    histItems = [];
    store.clear();
    session.savedText = null;
    session.id = null;
    renderSidebar();
    toast('История очищена');
  }

  function renderSidebar() {
    var q = sbSearch.value.trim().toLowerCase();
    var items = histItems.slice().sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
    var total = 0;
    for (var i = 0; i < items.length; i++) total += items[i].size || 0;
    sbTotal.textContent = items.length
      ? items.length + ' ' + C.plural(items.length, 'сессия', 'сессии', 'сессий') + ' · ' + fmtSize(total)
      : '';
    sbClearAll.style.visibility = items.length ? 'visible' : 'hidden';
    if (q) items = items.filter(function (m) { return (m.title + ' ' + (m.name || '')).toLowerCase().indexOf(q) >= 0; });
    if (!items.length) {
      sbList.innerHTML = '<div class="sb-empty">' + (q ? 'Ничего не найдено' :
        'Здесь появятся ваши сессии.<br>Вставьте JSON — он сохранится автоматически.') + '</div>';
      return;
    }
    var html = '', group = null, now = Date.now();
    for (var j = 0; j < items.length; j++) {
      var m = items[j];
      var g = H.dateGroup(m.updated || 0, now);
      if (g !== group) { html += '<div class="sb-group">' + g + '</div>'; group = g; }
      var when = new Date(m.updated || 0);
      var tip = m.title + (m.name ? '\nФайл: ' + m.name : '') + '\n' + when.toLocaleString('ru-RU') + ' · ' + fmtSize(m.size || 0);
      html += '<div class="hitem' + (m.id === session.id ? ' active' : '') + '" data-id="' + esc(m.id) + '" title="' + esc(tip).replace(/"/g, '&quot;') + '">' +
        '<span class="badge ' + (m.kind || 'val') + '">' + (KIND_LABEL[m.kind] || 'VAL') + '</span>' +
        '<span class="htitle">' + esc(m.name ? m.name : m.title) + '</span>' +
        '<span class="hsize' + ((m.size || 0) >= 10 * 1048576 ? ' heavy' : '') + '">' + fmtSize(m.size || 0) + '</span>' +
        '<button class="hdel" title="Удалить из истории">×</button></div>';
    }
    sbList.innerHTML = html;
  }
  function markActive() {
    var els = sbList.querySelectorAll('.hitem');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('active', els[i].dataset.id === session.id);
  }
  sbList.addEventListener('click', function (e) {
    var item = e.target.closest('.hitem');
    if (!item) return;
    if (e.target.closest('.hdel')) { removeSession(item.dataset.id); toast('Удалено из истории'); return; }
    openSession(item.dataset.id);
  });
  sbSearch.addEventListener('input', renderSidebar);
  var clearArmed = null;
  sbClearAll.addEventListener('click', function () {
    if (!clearArmed) {
      sbClearAll.textContent = 'Точно удалить всё?';
      sbClearAll.classList.add('confirm');
      clearArmed = setTimeout(function () { clearArmed = null; sbClearAll.textContent = 'Очистить всё'; sbClearAll.classList.remove('confirm'); }, 3000);
      return;
    }
    clearTimeout(clearArmed);
    clearArmed = null;
    sbClearAll.textContent = 'Очистить всё';
    sbClearAll.classList.remove('confirm');
    clearHistory();
  });
  function setSidebar(on) {
    prefs.sidebar = !!on;
    savePrefs();
    sidebar.classList.toggle('on', prefs.sidebar);
    $('railHistory').classList.toggle('on', prefs.sidebar);
    applySplit();
  }
  $('railHistory').addEventListener('click', function () { setSidebar(!prefs.sidebar); });
  $('railNew').addEventListener('click', newSession);
  $('sbNew').addEventListener('click', newSession);
  window.addEventListener('beforeunload', function () { flushSave(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) flushSave(); });
  function loadHistory() {
    return Promise.resolve(store.list()).then(function (items) {
      histItems = items || [];
      renderSidebar();
    }).catch(function () { histItems = []; renderSidebar(); });
  }

  // ---------- Тема ----------
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_NAMES = { auto: 'как в системе', light: 'светлая', dark: 'тёмная' };
  function applyTheme(t) {
    prefs.theme = THEMES.indexOf(t) >= 0 ? t : 'auto';
    document.documentElement.setAttribute('data-theme', prefs.theme);
    themeBtn.title = 'Тема: ' + THEME_NAMES[prefs.theme] + ' (щёлкните, чтобы сменить)';
    if (bridge) bridge({ action: 'theme', value: prefs.theme });
  }
  themeBtn.addEventListener('click', function () {
    applyTheme(THEMES[(THEMES.indexOf(prefs.theme) + 1) % THEMES.length]);
    savePrefs();
    toast('Тема: ' + THEME_NAMES[prefs.theme]);
  });

  // ---------- Панель инструментов ----------
  $('btnOpen').addEventListener('click', openFile);
  $('btnPaste').addEventListener('click', pasteFromClipboard);
  $('btnClear').addEventListener('click', newSession);
  $('btnCopy').addEventListener('click', copyOutput);
  $('btnToInput').addEventListener('click', function () {
    var t = outputText();
    if (!t) return;
    var keep = new Set(state.collapsed), lvl = state.level;
    setText(t, { undoable: true });
    state.collapsed = keep;
    state.level = lvl;
    renderOutput();
  });
  $('btnLvlDown').addEventListener('click', levelDown);
  $('btnLvlUp').addEventListener('click', levelUp);
  $('btnExpandAll').addEventListener('click', expandAll);

  function setMode(mode) {
    prefs.mode = mode === 'compact' ? 'compact' : 'pretty';
    savePrefs();
    var bs = document.querySelectorAll('#modeSeg button');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].dataset.mode === prefs.mode);
    indentSel.disabled = prefs.mode === 'compact';
    render();
  }
  $('modeSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b) setMode(b.dataset.mode);
  });
  indentSel.addEventListener('change', function () { prefs.indent = indentSel.value; savePrefs(); render(); });
  lenientChk.addEventListener('change', function () { prefs.lenient = lenientChk.checked; savePrefs(); render({ scrollToError: true }); });
  keyCaseSel.addEventListener('change', function () { prefs.keyCase = keyCaseSel.value; savePrefs(); render(); });
  wrapChk.addEventListener('change', function () {
    prefs.wrap = wrapChk.checked;
    savePrefs();
    output.classList.toggle('wrap', prefs.wrap);
  });

  // Разделитель панелей
  function applySplit() {
    var total = leftPane.parentElement.clientWidth;
    leftPane.style.width = Math.round(Math.max(200, Math.min(total - 260, total * prefs.split))) + 'px';
  }
  splitter.addEventListener('mousedown', function (e) {
    e.preventDefault();
    splitter.classList.add('drag');
    var total = leftPane.parentElement.clientWidth;
    function move(ev) {
      var rect = leftPane.parentElement.getBoundingClientRect();
      prefs.split = Math.max(0.15, Math.min(0.85, (ev.clientX - rect.left) / total));
      applySplit();
    }
    function up() {
      splitter.classList.remove('drag');
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      savePrefs();
    }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  splitter.addEventListener('dblclick', function () { prefs.split = 0.42; applySplit(); savePrefs(); });
  window.addEventListener('resize', applySplit);

  // ---------- Клавиатура (по физическим клавишам — работает и в русской раскладке) ----------
  document.addEventListener('keydown', function (e) {
    var mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return;
    var handled = true;
    if (e.code === 'BracketLeft' && !e.shiftKey) levelDown();
    else if (e.code === 'BracketRight' && e.shiftKey) expandAll();
    else if (e.code === 'BracketRight') levelUp();
    else if (e.code === 'KeyC' && e.shiftKey) copyOutput();
    else if (e.code === 'KeyR' && e.shiftKey) doRepair();
    else if (e.code === 'KeyL' && !e.shiftKey) { pathInput.focus(); pathInput.select(); }
    else if (e.code === 'KeyO' && !e.shiftKey) openFile();
    else if (e.code === 'KeyH' && e.shiftKey) setSidebar(!prefs.sidebar);
    else if (e.code === 'KeyN' && !e.shiftKey) newSession();
    else if (e.code === 'KeyA' && document.activeElement !== input && document.activeElement !== pathInput) {
      var r = document.createRange();
      r.selectNodeContents(output);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } else handled = false;
    if (handled) e.preventDefault();
  });

  // Контекстное меню вебвью (с пунктом «Перезагрузить») — только там, где есть что копировать
  document.addEventListener('contextmenu', function (e) {
    if (e.target === input || e.target === pathInput) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    e.preventDefault();
  });

  // Для меню нативной оболочки и тестов
  window.app = {
    levelDown: levelDown, levelUp: levelUp, expandAll: expandAll, collapseAll: collapseAll,
    copyOutput: copyOutput, setMode: setMode, open: openFile, repair: doRepair,
    revealError: function () { revealError(true); }, goToPath: goToPath, setTheme: applyTheme,
    focusPath: function () { pathInput.focus(); pathInput.select(); },
    newSession: newSession, toggleSidebar: function () { setSidebar(!prefs.sidebar); },
    flush: flushSave,
    flushAndQuit: function () { flushSave().then(function () { if (bridge) bridge({ action: 'quitReady' }); }); },
    history: function () { return histItems.slice(); }, session: function () { return session; },
    state: state, prefs: prefs
  };

  // ---------- Старт ----------
  indentSel.value = prefs.indent;
  wrapChk.checked = !!prefs.wrap;
  lenientChk.checked = !!prefs.lenient;
  keyCaseSel.value = prefs.keyCase;
  output.classList.toggle('wrap', !!prefs.wrap);
  applyTheme(prefs.theme);
  setSidebar(prefs.sidebar);
  setMode(prefs.mode);
  applySplit();
  loadHistory();
  input.focus();
})();
