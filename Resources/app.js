/* JSON Parser — интерфейс (общий для macOS и Windows) */
(function () {
  'use strict';

  var C = window.JSONCore;
  var I = window.JSONI18n;
  var t = I.t;
  C.setTranslator(I.t);
  function $(id) { return document.getElementById(id); }

  var input = $('input'), backdrop = $('backdrop'), output = $('output');
  var stMsg = $('stMsg'), stInfo = $('stInfo'), stPath = $('stPath');
  var inMeta = $('inMeta'), outMeta = $('outMeta'), inName = $('inName');
  var lvlLabel = $('lvlLabel'), foldGrp = $('foldGrp'), indentSel = $('indentSel'), wrapChk = $('wrapChk');
  var lenientChk = $('lenientChk'), keyCaseSel = $('keyCaseSel'), themeBtn = $('themeBtn'), pathInput = $('searchInput');
  var btnRepair = $('btnRepair');
  var leftPane = $('leftPane'), splitter = $('splitter'), dropEl = $('drop'), toastEl = $('toast'), fileInput = $('fileInput');

  // ---------- Мост к нативной оболочке ----------
  // macOS: WKWebView (window.webkit.messageHandlers.native), Windows: WebView2 (window.chrome.webview)
  var bridge = null;
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native) {
    bridge = function (m) { window.webkit.messageHandlers.native.postMessage(m); };
  } else if (window.__TAURI__ && window.__TAURI__.core) {
    // Windows / Linux: оболочка на Tauri 2 (команда native, ответы — событием native)
    bridge = function (m) { window.__TAURI__.core.invoke('native', { msg: m }); };
    window.__TAURI__.event.listen('native', function (e) { window.__native(e.payload); });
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
    } else if (msg.type === 'update') {
      handleUpdate(msg);
    } else if (msg.type === 'call' && window.app && typeof window.app[msg.fn] === 'function') {
      window.app[msg.fn](msg.arg);
    }
  };
  if (window.chrome && window.chrome.webview && window.chrome.webview.addEventListener) {
    window.chrome.webview.addEventListener('message', function (e) { window.__native(e.data); });
  }

  var isMac = /Mac/.test(navigator.platform || navigator.userAgent);

  var SYNC_LIMIT = 300000;   // до этого размера пересчёт на каждое нажатие
  var AUTO_FOLD_LINES = 20000; // больше строк — открывать свёрнутым
  var SELECT_ALL_MAX = 5000;    // больше строк — Ctrl+A не выделяет результат, а подсказывает «Копировать»

  // ---------- Настройки ----------
  var prefs = { indent: '2', mode: 'pretty', wrap: false, split: 0.42, lenient: false, keyCase: 'none', theme: 'auto', sidebar: true, lang: 'auto', lastUpdCheck: 0 };
  try {
    var saved = JSON.parse(localStorage.getItem('jsonparser.prefs') || '{}');
    for (var k in saved) if (Object.prototype.hasOwnProperty.call(prefs, k)) prefs[k] = saved[k];
  } catch (e) { /* хранилище недоступно — не страшно */ }
  function savePrefs() {
    try { localStorage.setItem('jsonparser.prefs', JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  var state = { analysis: null, tree: null, collapsed: new Set(), level: null, curPath: '' };

  // ---------- Журнал отладки ----------
  // Последние 500 событий в памяти: замеры времени, ошибки, сочетания клавиш.
  // Ctrl+Alt+Shift+D (на Маке ⌘⌥⇧D) открывает окно журнала с кнопкой «Копировать».
  var debugLog = [];
  function dlog(msg) {
    var d = new Date();
    debugLog.push(d.toISOString().slice(11, 23) + ' ' + msg);
    if (debugLog.length > 500) debugLog.splice(0, debugLog.length - 500);
  }
  function timed(name, fn) {
    var t0 = performance.now();
    try { return fn(); } finally {
      var ms = performance.now() - t0;
      if (ms > 30) dlog(name + ' ' + Math.round(ms) + ' ms');
    }
  }
  window.addEventListener('error', function (e) { dlog('ERROR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  window.addEventListener('unhandledrejection', function (e) { dlog('REJECT ' + (e.reason && e.reason.message || e.reason)); });
  function debugReport() {
    var a = state.analysis, tr = state.tree;
    var head = [
      'JSON Parser ' + (globalThis.__nativeVersion || 'web') + ' · ' + navigator.userAgent,
      'input: ' + input.value.length + ' chars' + (a && a.error ? ' · error line ' + a.error.line : ''),
      'tree: ' + (tr ? tr.lineCount + ' lines, depth ' + tr.maxDepth : 'none') + ' · DOM nodes: ' + output.getElementsByTagName('*').length,
      'prefs: ' + JSON.stringify(prefs),
      '---'
    ];
    return head.concat(debugLog).join('\n');
  }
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
    if (b < 1024) return b + ' ' + t('u.b');
    if (b < 1048576) return fmt1(b / 1024) + ' ' + t('u.kb');
    return fmt1(b / 1048576) + ' ' + t('u.mb');
  }
  function fmtNum(n) {
    try { return new Intl.NumberFormat(I.getLang()).format(n); } catch (e) { return String(n); }
  }
  function fmt1(x) {
    try { return new Intl.NumberFormat(I.getLang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(x); } catch (e) { return x.toFixed(1); }
  }

  function emptyHTML() {
    return '<div class="empty"><div class="big">{ }</div>' +
      '<div>' + esc(t('empty.paste', { keys: '\u0001' })).replace('\u0001', isMac ? '<kbd>⌘</kbd> <kbd>V</kbd>' : '<kbd>Ctrl</kbd> <kbd>V</kbd>') + '</div>' +
      '<div>' + esc(t('empty.drop')) + '</div></div>';
  }

  // ---------- Анализ и отрисовка ----------
  function render(opts) {
    opts = opts || {};
    var text = input.value;
    var a = timed('analyze ' + text.length, function () { return C.analyze(text, { lenient: prefs.lenient }); });
    state.analysis = a;
    if (opts.reset) { state.collapsed = new Set(); state.level = null; setCurPath(''); }
    renderBackdrop(a);

    var lines = text ? text.split('\n').length : 0;
    inMeta.textContent = text ? t('meta.in', { c: fmtNum(text.length), l: fmtNum(lines) }) : '';
    btnRepair.classList.toggle('warn', !!a.error);

    state.tree = null;
    if (!a.empty && prefs.mode === 'pretty') {
      try { state.tree = timed('buildTree', function () { return C.buildTree(a, { keyCase: prefs.keyCase }); }); } catch (e) { state.tree = null; dlog('buildTree failed: ' + e.message); }
    }
    if (opts.reset && state.tree) {
      var L = C.autoLevel(state.tree, AUTO_FOLD_LINES);
      if (L != null) {
        collapseToLevel(L);
        toast(t('toast.bigDoc', { n: fmtNum(state.tree.lineCount), L: L }));
      }
    }
    if (search.q) {
      search.matches = state.tree ? C.searchTree(state.tree, search.q) : [];
      if (search.idx >= search.matches.length) search.idx = search.matches.length - 1;
      if (search.idx < 0 && search.matches.length) search.idx = 0;
    }
    renderOutput();
    updateSearchCount();
    setStatus(a, state.tree);
    scheduleSave();
    if (opts.scrollToError && a.error) revealError(false);
    else if (opts.reset) { output.scrollTop = 0; output.scrollLeft = 0; }
  }

  function renderOutput() {
    var a = state.analysis;
    var keepTop = output.scrollTop, keepLeft = output.scrollLeft;
    if (!a || a.empty) {
      output.innerHTML = emptyHTML();
      outMeta.textContent = '';
      updateFoldUI();
      return;
    }
    if (state.tree) {
      try {
        var r = timed('renderHTML', function () { return C.renderHTML(state.tree, unit(), state.collapsed, null, searchHits()); });
        timed('output DOM ' + r.html.length, function () { output.innerHTML = '<div class="lines">' + r.html + '</div>'; });
        var digits = String(r.lines).length;
        output.style.setProperty('--gw', 'calc(' + (digits * 0.9 + 0.6).toFixed(1) + 'ch + 26px)');
        outMeta.textContent = t('meta.lines', { n: fmtNum(r.lines) });
      } catch (e) {
        state.tree = null;
      }
    }
    if (!state.tree) {
      output.innerHTML = '<div class="compact">' + C.renderCompactHTML(a, { keyCase: prefs.keyCase }) + '</div>';
      outMeta.textContent = t('meta.oneLine');
    }
    output.scrollTop = keepTop;
    output.scrollLeft = keepLeft;
    if (state.curPath) markCurLine(state.curPath);
    updateFoldUI();
  }

  // Подложка дублирует весь текст под textarea, чтобы подчеркнуть место ошибки.
  // Для больших текстов это слишком дорого (раскладка миллионов символов дважды):
  // тогда подложки нет, а место ошибки показывается выделением в самом поле.
  var BACKDROP_MAX = 300000;
  function renderBackdrop(a) {
    if (!a.error || a.text.length > BACKDROP_MAX) {
      if (backdrop.firstChild) backdrop.textContent = '';
      return;
    }
    var src = a.text, e = a.error, html;
    if (e.eof) {
      html = esc(src.slice(0, e.start)) + '<mark class="eof"></mark>' + esc(src.slice(e.start));
    } else {
      var end = Math.max(e.end, e.start + 1);
      html = esc(src.slice(0, e.start)) + '<mark>' + esc(src.slice(e.start, end)) + '</mark>' + esc(src.slice(end));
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
        ? t('st.object', { n: items })
        : t('st.array', { n: items });
    }
    return t('st.value');
  }

  function setStatus(a, tree) {
    if (a.empty) {
      stMsg.className = 'st-msg';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt">' + esc(t('st.waiting')) + '</span>';
      stInfo.textContent = '';
      return;
    }
    var info = [];
    if (a.valid) {
      info.push(rootSummary(a, tree));
      if (tree) info.push(t('st.depth', { n: tree.maxDepth }));
      if (tree && tree.bigCount) info.push(t('st.big', { n: tree.bigCount }));
    }
    info.push(fmtSize(utf8Len(a.text)));
    stInfo.textContent = info.join(' · ');
    if (a.valid) {
      stMsg.className = 'st-msg ok';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt">' + esc(t(a.lenient ? 'st.validJsonc' : 'st.validJson')) + '</span>';
    } else {
      var e = a.error;
      stMsg.className = 'st-msg bad';
      stMsg.innerHTML = '<span class="dot"></span><span class="txt" id="errText">' + esc(t('st.errorAt', { line: e.line, col: e.col, msg: e.message })) +
        '</span><a id="goErr" title="' + esc(t('st.showTitle')) + '">' + esc(t('st.show')) + '</a>';
    }
  }

  // ---------- Сворачивание по узлам и уровням ----------
  // уровни глубже C.FOLD_MAX не сворачиваются поодиночке — дальше счётчик уровней не идёт
  function maxDepth() { return state.tree ? Math.min(state.tree.maxDepth, C.FOLD_MAX) : 0; }

  function updateFoldUI() {
    var on = !!state.tree && state.tree.maxDepth > 0;
    foldGrp.classList.toggle('off', !on);
    if (!on) { lvlLabel.textContent = t('lvl.none'); return; }
    var m = maxDepth();
    if (state.level != null && state.level > m) state.level = null;
    lvlLabel.textContent = t('lvl.of', { l: state.level == null ? m : state.level, m: m });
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
      body.innerHTML = C.renderBlockBody(state.tree, blk.dataset.p, unit(), state.collapsed, searchHits());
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
      body.innerHTML = C.renderBlockBody(state.tree, p, unit(), state.collapsed, searchHits());
      delete body.dataset.lazy;
    }
    setBlock(blk, collapsed);
  }

  output.addEventListener('click', function (e) {
    var tgl = e.target.closest('.tg, .dots');
    if (tgl) {
      var blk = tgl.closest('.blk');
      if (!blk || !state.tree) return;
      var collapse = tgl.classList.contains('tg') ? !blk.classList.contains('c') : false;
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
    copyText(state.curPath).then(function () { toast(t('toast.pathCopied', { p: state.curPath })); });
  });
  function goToPath(str) {
    if (!state.tree) { toast(t('toast.pathNeedsPretty')); return false; }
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
  // ---------- Поиск по результату ----------
  // Обычный текст — поиск с подсветкой (без учёта регистра); запрос с «$» — переход по пути.
  var searchCount = $('searchCount'), searchTimer = null;
  var search = { q: '', matches: [], idx: -1 };
  function isPathQuery(q) { return /^\$/.test(q); }
  function searchHits() {
    if (!search.q || !search.matches.length) return null;
    var byLine = {};
    for (var i = 0; i < search.matches.length; i++) {
      var m = search.matches[i];
      (byLine[m.no] || (byLine[m.no] = [])).push([m.start, m.end]);
    }
    return { byLine: byLine, cur: search.matches[search.idx] || null };
  }
  function updateSearchCount() {
    var q = pathInput.value.trim();
    pathInput.classList.remove('bad');
    if (!q) { searchCount.textContent = ''; return; }
    if (isPathQuery(q)) { searchCount.textContent = t('search.path'); return; }
    if (!state.tree) { searchCount.textContent = t('search.prettyOnly'); return; }
    if (!search.matches.length) { searchCount.textContent = t('search.none'); pathInput.classList.add('bad'); return; }
    searchCount.textContent = t('search.count', { i: fmtNum(search.idx + 1), n: fmtNum(search.matches.length) + (search.matches.length >= 100000 ? '+' : '') });
  }
  /** Пересчитать совпадения (после ввода или изменения документа) */
  function runSearch(reveal) {
    var q = pathInput.value.trim();
    var prevNo = search.matches[search.idx] ? search.matches[search.idx].no : -1;
    search.q = q && !isPathQuery(q) ? q : '';
    search.matches = search.q && state.tree ? C.searchTree(state.tree, search.q) : [];
    search.idx = -1;
    if (search.matches.length) {
      search.idx = 0;
      if (!reveal && prevNo >= 0) { // при правке документа остаёмся около прежнего места
        for (var i = 0; i < search.matches.length; i++) if (search.matches[i].no >= prevNo) { search.idx = i; break; }
      }
    }
    if (reveal && search.idx >= 0) showMatch();
    else if (state.tree) renderOutput();
    updateSearchCount();
  }
  /** Раскрыть узлы с текущим совпадением и прокрутить к нему */
  function showMatch() {
    var m = search.matches[search.idx];
    if (!m) return;
    for (var i = 0; i < m.chain.length; i++) if (state.collapsed.delete(m.chain[i])) state.level = null;
    renderOutput();
    var el = output.querySelector('mark.hit.cur');
    if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    updateSearchCount();
  }
  function stepMatch(dir) {
    if (!search.q) { runSearch(true); return; }
    if (!search.matches.length) return;
    search.idx = (search.idx + dir + search.matches.length) % search.matches.length;
    showMatch();
  }
  function focusSearch() {
      pathInput.focus();
    pathInput.select();
  }
  pathInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    var big = state.tree && state.tree.lineCount > 50000;
    searchTimer = setTimeout(function () { runSearch(true); }, big ? 300 : 120);
  });
  pathInput.addEventListener('keydown', function (e) {
    var q = pathInput.value.trim();
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(searchTimer);
      if (isPathQuery(q) || (q && !search.matches.length && /[.\[]/.test(q))) {
        // путь: $.data.items[0] (или текст, похожий на путь, если совпадений нет)
        var ok = goToPath(q);
        pathInput.classList.toggle('bad', !ok);
        if (!ok) toast(t('toast.pathNotFound', { p: q }));
        return;
      }
      if (search.q !== q) runSearch(true); else stepMatch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      pathInput.value = '';
      runSearch(false);
      output.focus();
    }
  });
  $('searchPrev').addEventListener('click', function () { stepMatch(-1); });
  $('searchNext').addEventListener('click', function () { stepMatch(1); });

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
    } else if (e.line && a.text.length > BACKDROP_MAX) {
      // без подложки: прокрутка по доле строк (строки JSON обычно короче ширины поля)
      var total = a.text.split('\n').length;
      input.scrollTop = Math.max(0, (e.line - 1) / total * input.scrollHeight - input.clientHeight / 3);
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
    if (!src.trim()) { toast(t('toast.nothingToFix')); return; }
    var r = C.repair(src);
    if (!r.text) { toast(t('toast.noJsonFound')); return; }
    if (!r.changes.length && C.analyze(src).valid) { toast(t('toast.alreadyValid')); return; }
    var fixed = C.analyze(r.text);
    var pretty = C.treeToText(C.buildTree(fixed), unit());
    setText(pretty, { undoable: true });
    var list = r.changes.map(function (c) { return c.msg; }).join(', ');
    toast(t('toast.fixed', { list: list || t('toast.fixedFormat') }), 4500);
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
  function copyText(str) {
    if (bridge) { bridge({ action: 'copy', text: str }); return Promise.resolve(); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(str).catch(function () { legacyCopy(str); });
    }
    legacyCopy(str);
    return Promise.resolve();
  }
  function legacyCopy(str) {
    var ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }
  function copyOutput() {
    var out = outputText();
    if (!out) { toast(t('toast.nothingToCopy')); return; }
    copyText(out).then(function () {
      toast(t(state.analysis.valid ? 'toast.copied' : 'toast.copiedWithError'));
    });
  }
  function pasteFromClipboard() {
    if (bridge) { bridge({ action: 'paste' }); return; }
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (str) { setText(str, { undoable: true, name: '', session: 'new' }); })
        .catch(function () { toast(t('toast.noClipboard')); });
    } else {
      toast(t('toast.pasteWithKeys'));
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
    fr.onerror = function () { toast(t('toast.readFail')); };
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
      var tok = a.tokens[i];
      if (tok.type === 'comment') hasComment = true; else if (!first) first = tok;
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
      id: session.id, title: H.firstLine(text, 140, t('h.empty')), size: H.utf8Len(text), kind: sessionKind(a),
      name: session.name || '', created: session.created || Date.now(), updated: Date.now()
    };
    session.savedText = text;
    upsertItem(meta);
    return Promise.resolve(store.save(meta, text)).catch(function () { toast(t('toast.saveFail')); });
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
    search.q = ''; search.matches = []; search.idx = -1;
    updateSearchCount();
    input.focus();
  }
  function openSession(id) {
    if (id === session.id) return;
    flushSave();
    var meta = null;
    for (var i = 0; i < histItems.length; i++) if (histItems[i].id === id) meta = histItems[i];
    if (!meta) return;
    if (meta.size > 20 * 1048576) toast(t('toast.loading', { size: fmtSize(meta.size) }), 1200);
    store.load(id).then(function (text) {
      if (text == null) { toast(t('toast.sessionMissing')); removeSession(id); return; }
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
    toast(t('toast.historyCleared'));
  }

  function renderSidebar() {
    var q = sbSearch.value.trim().toLowerCase();
    var items = histItems.slice().sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
    var total = 0;
    for (var i = 0; i < items.length; i++) total += items[i].size || 0;
    sbTotal.textContent = items.length
      ? t('sb.count', { n: items.length }) + ' · ' + fmtSize(total)
      : '';
    sbClearAll.style.visibility = items.length ? 'visible' : 'hidden';
    if (q) items = items.filter(function (m) { return (m.title + ' ' + (m.name || '')).toLowerCase().indexOf(q) >= 0; });
    if (!items.length) {
      sbList.innerHTML = '<div class="sb-empty">' + (q ? esc(t('sb.noMatch')) : t('sb.empty')) + '</div>';
      return;
    }
    var html = '', group = null, now = Date.now();
    for (var j = 0; j < items.length; j++) {
      var m = items[j];
      var g = H.dateGroup(m.updated || 0, now);
      if (g !== group) { html += '<div class="sb-group">' + esc(t('g.' + g)) + '</div>'; group = g; }
      var when = new Date(m.updated || 0);
      var tip = m.title + (m.name ? '\n' + t('sb.file', { name: m.name }) : '') + '\n' + when.toLocaleString(I.getLang()) + ' · ' + fmtSize(m.size || 0);
      html += '<div class="hitem' + (m.id === session.id ? ' active' : '') + '" data-id="' + esc(m.id) + '" title="' + esc(tip).replace(/"/g, '&quot;') + '">' +
        '<span class="badge ' + (m.kind || 'val') + '">' + (KIND_LABEL[m.kind] || 'VAL') + '</span>' +
        '<span class="htitle">' + esc(m.name ? m.name : m.title) + '</span>' +
        '<span class="hsize' + ((m.size || 0) >= 10 * 1048576 ? ' heavy' : '') + '">' + fmtSize(m.size || 0) + '</span>' +
        '<button class="hdel" title="' + esc(t('sb.delete')) + '">×</button></div>';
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
    if (e.target.closest('.hdel')) { removeSession(item.dataset.id); toast(t('toast.deleted')); return; }
    openSession(item.dataset.id);
  });
  sbSearch.addEventListener('input', renderSidebar);
  var clearArmed = null;
  sbClearAll.addEventListener('click', function () {
    if (!clearArmed) {
      sbClearAll.textContent = t('sb.confirm');
      sbClearAll.classList.add('confirm');
      clearArmed = setTimeout(function () { clearArmed = null; sbClearAll.textContent = t('sb.clearAll'); sbClearAll.classList.remove('confirm'); }, 3000);
      return;
    }
    clearTimeout(clearArmed);
    clearArmed = null;
    sbClearAll.textContent = t('sb.clearAll');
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

  // ---------- Обновления (через оболочку и релизы GitHub) ----------
  var updBar = $('updBar'), updText = $('updText'), updInstall = $('updInstall'), updInfo = null;
  function handleUpdate(m) {
    switch (m.state) {
      case 'checking': toast(t('upd.checking')); break;
      case 'available':
        updInfo = m;
        updText.textContent = t('upd.available', { v: m.version });
        updInstall.textContent = t(m.install === 'page' ? 'upd.download' : 'upd.install');
        $('updNotes').title = m.notes || '';
        updInstall.disabled = false;
        updBar.hidden = false;
        break;
      case 'latest': if (m.manual) toast(t('upd.latest', { v: m.current })); break;
      case 'downloading': updText.textContent = t('upd.downloading'); updInstall.disabled = true; updBar.hidden = false; break;
      case 'installing': updText.textContent = t('upd.installing'); break;
      case 'error':
        updInstall.disabled = false;
        if (updInfo) updText.textContent = t('upd.available', { v: updInfo.version });
        if (m.error === 'noWrite') toast(t('upd.noWrite', { dir: m.dir || '' }), 6000);
        else if (m.error === 'offline') { if (m.manual) toast(t('upd.offline'), 4000); }
        else toast(t('upd.failed', { msg: m.error }), 6000);
        break;
    }
  }
  updInstall.addEventListener('click', function () {
    if (updInfo && updInfo.install === 'page') { // Windows / Linux: установщик со страницы релиза
      if (bridge && updInfo.page) bridge({ action: 'openURL', url: updInfo.page });
      return;
    }
    updInstall.disabled = true;
    flushSave().then(function () { if (bridge) bridge({ action: 'update', op: 'install' }); });
  });
  $('updLater').addEventListener('click', function () { updBar.hidden = true; });
  $('updNotes').addEventListener('click', function () {
    if (updInfo && updInfo.page && bridge) bridge({ action: 'openURL', url: updInfo.page });
  });
  function autoCheckUpdates() {
    if (!bridge) return;
    var now = Date.now();
    if (now - (prefs.lastUpdCheck || 0) < 20 * 3600 * 1000) return;
    prefs.lastUpdCheck = now;
    savePrefs();
    setTimeout(function () { bridge({ action: 'update', op: 'check', manual: false }); }, 2500);
  }

  // ---------- Язык ----------
  var langSel = $('langSel');
  function scLabel(k) { return isMac ? '⌘' + k.replace('Shift+', '⇧') : 'Ctrl+' + k; }
  function menuStrings() {
    var out = {}, en = I.dict.en;
    for (var key in en) if (/^(m|n|upd)\./.test(key)) out[key] = t(key, { app: 'JSON Parser', v: '{v}', msg: '{msg}', dir: '{dir}' });
    return out;
  }
  function fillLangSelect() {
    var html = '<option value="auto">' + esc(t('lang.auto')) + '</option>';
    for (var i = 0; i < I.LANGS.length; i++) html += '<option value="' + I.LANGS[i][0] + '">' + esc(I.LANGS[i][1]) + '</option>';
    langSel.innerHTML = html;
    langSel.value = prefs.lang;
  }
  function applyLanguage(first) {
    I.setLang(I.detect(prefs.lang));
    document.documentElement.lang = I.getLang();
    I.applyDOM(document, scLabel);
    input.placeholder = t('left.placeholder', { paste: isMac ? '⌘V' : 'Ctrl+V' });
    fillLangSelect();
    updateSearchCount();
    if (updInfo && !updBar.hidden) {
      updText.textContent = t('upd.available', { v: updInfo.version });
      updInstall.textContent = t(updInfo.install === 'page' ? 'upd.download' : 'upd.install');
    }
    if (bridge) bridge({ action: 'menu', lang: I.getLang(), strings: menuStrings() });
    if (!first) {
      applyTheme(prefs.theme);
      render();
      renderSidebar();
    }
  }
  langSel.addEventListener('change', function () { prefs.lang = langSel.value; savePrefs(); applyLanguage(false); });

  // ---------- Тема ----------
  var THEMES = ['auto', 'light', 'dark'];
  function themeName(x) { return t('theme.' + x); }
  function applyTheme(th) {
    prefs.theme = THEMES.indexOf(th) >= 0 ? th : 'auto';
    document.documentElement.setAttribute('data-theme', prefs.theme);
    themeBtn.title = t('theme.title', { name: themeName(prefs.theme) });
    if (bridge) bridge({ action: 'theme', value: prefs.theme });
  }
  themeBtn.addEventListener('click', function () {
    applyTheme(THEMES[(THEMES.indexOf(prefs.theme) + 1) % THEMES.length]);
    savePrefs();
    toast(t('theme.toast', { name: themeName(prefs.theme) }));
  });

  // ---------- Панель инструментов ----------
  $('btnOpen').addEventListener('click', openFile);
  $('btnPaste').addEventListener('click', pasteFromClipboard);
  $('btnClear').addEventListener('click', newSession);
  $('btnCopy').addEventListener('click', copyOutput);
  $('btnToInput').addEventListener('click', function () {
    var out = outputText();
    if (!out) return;
    var keep = new Set(state.collapsed), lvl = state.level;
    setText(out, { undoable: true });
    state.collapsed = keep;
    state.level = lvl;
    renderOutput();
  });
  $('btnLvlDown').addEventListener('click', levelDown);
  $('btnLvlUp').addEventListener('click', levelUp);
  $('btnExpandAll').addEventListener('click', expandAll);
  $('btnCollapseAll').addEventListener('click', collapseAll);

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
  // ---------- Окно журнала отладки ----------
  var dbgDlg = $('dbgDlg'), dbgText = $('dbgText');
  function showDebug(on) {
    if (on) { dbgText.textContent = debugReport(); dbgDlg.hidden = false; $('dbgCopy').focus(); }
    else dbgDlg.hidden = true;
  }
  $('dbgCopy').addEventListener('click', function () {
    copyText(debugReport()).then(function () { toast(t('dbg.copied')); });
  });
  $('dbgClose').addEventListener('click', function () { showDebug(false); });
  dbgDlg.addEventListener('click', function (e) { if (e.target === dbgDlg) showDebug(false); });

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.altKey && e.shiftKey && e.code === 'KeyD') { e.preventDefault(); showDebug(dbgDlg.hidden); return; }
    if (e.key === 'Escape' && !dbgDlg.hidden) { e.preventDefault(); showDebug(false); return; }
    if (e.ctrlKey || e.metaKey) dlog('key ' + (e.shiftKey ? 'Shift+' : '') + e.code);
    // перезагрузка страницы в окне программы не нужна (WebView2 слушает F5 и Ctrl+R)
    if (bridge && (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyR' && !e.shiftKey))) { e.preventDefault(); return; }
    if (e.key === 'F3') { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1); return; }
    var mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return;
    var handled = true;
    if (e.code === 'BracketLeft' && e.shiftKey) collapseAll();
    else if (e.code === 'BracketLeft') levelDown();
    else if (e.code === 'BracketRight' && e.shiftKey) expandAll();
    else if (e.code === 'BracketRight') levelUp();
    else if (e.code === 'KeyC' && e.shiftKey) copyOutput();
    else if (e.code === 'KeyR' && e.shiftKey) doRepair();
    else if ((e.code === 'KeyL' || e.code === 'KeyF') && !e.shiftKey) focusSearch();
    else if (e.code === 'KeyG') stepMatch(e.shiftKey ? -1 : 1);
    else if (e.code === 'KeyO' && !e.shiftKey) openFile();
    else if (e.code === 'KeyH' && e.shiftKey) setSidebar(!prefs.sidebar);
    else if (e.code === 'KeyN' && !e.shiftKey) newSession();
    else if (e.code === 'KeyA' && document.activeElement !== input && document.activeElement !== pathInput) {
      // Выделение сотен тысяч строк вешает движок; копировать большой результат — кнопкой
      var big = state.tree ? state.tree.lineCount > SELECT_ALL_MAX : output.textContent.length > 300000;
      dlog('selectAll ' + (big ? 'refused (big)' : 'output'));
      if (big) { toast(t('toast.selectBig', { btn: t('copy'), keys: isMac ? '⌘⇧C' : 'Ctrl+Shift+C' }), 3500); e.preventDefault(); return; }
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
    focusPath: focusSearch, focusSearch: focusSearch, findNext: function () { stepMatch(1); }, findPrev: function () { stepMatch(-1); },
    newSession: newSession, toggleSidebar: function () { setSidebar(!prefs.sidebar); },
    flush: flushSave,
    flushAndQuit: function () { flushSave().then(function () { if (bridge) bridge({ action: 'quitReady' }); }); },
    history: function () { return histItems.slice(); }, session: function () { return session; },
    toastKey: function (key) { toast(t(key)); },
    checkUpdates: function () { if (bridge) bridge({ action: 'update', op: 'check', manual: true }); },
    setLanguage: function (code) { prefs.lang = code || 'auto'; savePrefs(); applyLanguage(false); },
    state: state, prefs: prefs
  };

  // ---------- Старт ----------
  indentSel.value = prefs.indent;
  wrapChk.checked = !!prefs.wrap;
  lenientChk.checked = !!prefs.lenient;
  keyCaseSel.value = prefs.keyCase;
  output.classList.toggle('wrap', !!prefs.wrap);
  applyLanguage(true);
  applyTheme(prefs.theme);
  setSidebar(prefs.sidebar);
  setMode(prefs.mode);
  applySplit();
  loadHistory();
  if (window.__nativeVersion) $('appVer').textContent = 'v' + window.__nativeVersion;
  autoCheckUpdates();
  if (bridge) bridge({ action: 'ready' }); // оболочка может слать сообщения (файл из «Открыть с помощью» и т. п.)
  input.focus();
})();
