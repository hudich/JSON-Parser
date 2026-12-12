/*
 * JSON Parser — ядро: лексер, валидатор с понятными ошибками, терпимый
 * к ошибкам форматтер, автоисправление, пути к узлам.
 * Работает локально и без JSON.parse: исходный текст чисел и строк
 * сохраняется как есть, поэтому большие числа не теряют точность.
 */
(function (root) {
  'use strict';

  var MAX_DEPTH = 2000;
  // Глубже этого уровня блоки рисуются без собственных обёрток (и не сворачиваются поодиночке):
  // HTML-парсер браузеров ограничивает вложенность элементов 512 уровнями, а на уровень нужно два div.
  var FOLD_MAX = 200;
  var WS = { ' ': 1, '\t': 1, '\n': 1, '\r': 1 };
  var PUNCT = { '{': 1, '}': 1, '[': 1, ']': 1, ':': 1, ',': 1 };
  var ESC = { '"': 1, '\\': 1, '/': 1, b: 1, f: 1, n: 1, r: 1, t: 1 };
  var NUM_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  var NUM_FULL_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
  var NUM_TAIL_RE = /[0-9A-Za-z_.+\-]*/y;
  var WORD_RE = /[\p{L}\p{N}_$]+/uy;
  var TYPO_QUOTES = '“”„«»‘’';
  var MAX_SAFE = typeof BigInt === 'function' ? BigInt('9007199254740991') : null;

  var translate = null;
  /** Перевод сообщения по ключу (словарь — в i18n.js). Без словаря возвращает ключ. */
  function T(key, p) { return translate ? translate(key, p) : key; }
  function setTranslator(fn) { translate = fn; }
  function short(s, n) {
    n = n || 24;
    s = String(s).replace(/\s+/g, ' ');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  function lev(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) d[i] = [i];
    for (j = 1; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return d[m][n];
  }
  function closeLiteral(w) {
    if (w.length < 3 || w.length > 7) return null;
    var lw = w.toLowerCase(), c = ['true', 'false', 'null'];
    for (var k = 0; k < c.length; k++) if (lev(lw, c[k]) <= 2) return c[k];
    return null;
  }
  var WORD_LITERALS = {
    True: 'true', TRUE: 'true', False: 'false', FALSE: 'false',
    Null: 'null', NULL: 'null', None: 'null', nil: 'null', Nil: 'null',
    NaN: 'null', Infinity: 'null', undefined: 'null'
  };

  function invalid(start, end, msg, errStart, errEnd, cls) {
    return {
      type: 'invalid', start: start, end: end, msg: msg,
      errStart: errStart == null ? start : errStart,
      errEnd: errEnd == null ? end : errEnd,
      cls: cls || ''
    };
  }

  // =====================================================================
  // Лексер
  // =====================================================================

  function lexString(text, s) {
    var n = text.length, j = s + 1, err = null;
    for (;;) {
      if (j >= n) return invalid(s, j, T('e.unterminated'), s, j, 's');
      var ch = text.charCodeAt(j);
      if (ch === 34) { j++; break; }
      if (ch === 10 || ch === 13) {
        return invalid(s, j, T('e.unterminatedNl'), s, j, 's');
      }
      if (ch === 92) {
        var e = text[j + 1];
        if (e === undefined) { j++; continue; }
        if (e === 'u') {
          var m = /^[0-9a-fA-F]*/.exec(text.substr(j + 2, 4))[0].length;
          if (m < 4) {
            if (!err) err = { msg: T('e.badU'), s: j, e: j + 2 + m };
            j += 2 + m;
            continue;
          }
          j += 6;
          continue;
        }
        if (ESC[e]) { j += 2; continue; }
        if (e === '\n' || e === '\r') {
          if (!err) err = { msg: T('e.bsNl'), s: j, e: j + 1 };
          j += 1;
          continue;
        }
        if (!err) err = { msg: T('e.badEsc', { e: e }), s: j, e: j + 2 };
        j += 2;
        continue;
      }
      if (ch < 0x20) {
        if (!err) err = { msg: T(ch === 9 ? 'e.tabInStr' : 'e.ctrlInStr'), s: j, e: j + 1 };
        j++;
        continue;
      }
      j++;
    }
    if (err) return invalid(s, j, err.msg, err.s, err.e, 's');
    return { type: 'string', start: s, end: j };
  }

  function lexNumber(text, s) {
    NUM_RE.lastIndex = s;
    var m = NUM_RE.exec(text);
    var end = m ? s + m[0].length : s;
    NUM_TAIL_RE.lastIndex = end;
    var tail = NUM_TAIL_RE.exec(text)[0];
    if (m && tail === '') return { type: 'number', start: s, end: end };
    var fend = end + tail.length;
    var full = text.slice(s, fend);
    var msg;
    if (/^-?0[xX]/.test(full)) msg = T('e.hexNum');
    else if (/^-?0[0-9]/.test(full)) msg = T('e.leadZero');
    else if (/^-?(Infinity|NaN)/.test(full)) msg = T('e.infNanNum');
    else if (/^-$/.test(full)) msg = T('e.minusAlone');
    else if (/^-?[0-9]+\.(?![0-9])/.test(full)) msg = T('e.dotEnd');
    else if (/^-?[0-9.]+[eE][+-]?$/.test(full)) msg = T('e.expIncomplete');
    else msg = T('e.badNum', { v: short(full) });
    return invalid(s, fend, msg, s, fend, 'n');
  }

  function tokenize(text) {
    var toks = [];
    var n = text.length;
    var i = 0, t, end;
    if (text.charCodeAt(0) === 0xFEFF) i = 1; // BOM
    while (i < n) {
      var c = text[i];
      if (WS[c]) { i++; continue; }
      if (PUNCT[c]) { toks.push({ type: c, start: i, end: i + 1 }); i++; continue; }
      if (c === '"') { t = lexString(text, i); toks.push(t); i = t.end; continue; }
      if (c === '-' || (c >= '0' && c <= '9')) { t = lexNumber(text, i); toks.push(t); i = t.end; continue; }
      if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
        var line = text[i + 1] === '/';
        if (line) {
          end = text.indexOf('\n', i);
          if (end < 0) end = n;
          if (text[end - 1] === '\r') end--;
        } else {
          end = text.indexOf('*/', i + 2);
          end = end < 0 ? n : end + 2;
        }
        toks.push({ type: 'comment', start: i, end: end, line: line });
        i = end;
        continue;
      }
      if (c === '.' || c === '+') {
        NUM_TAIL_RE.lastIndex = i + 1;
        end = i + 1 + NUM_TAIL_RE.exec(text)[0].length;
        if (c === '+') toks.push(invalid(i, end, T('e.plusNum'), i, end, 'n'));
        else if (end > i + 1) toks.push(invalid(i, end, T('e.dotStart'), i, end, 'n'));
        else toks.push(invalid(i, end, T('e.badChar', { c: '.' })));
        i = end;
        continue;
      }
      if (c === "'") {
        var j = i + 1;
        while (j < n && text[j] !== "'" && text[j] !== '\n' && text[j] !== '\r') j += text[j] === '\\' ? 2 : 1;
        if (j < n && text[j] === "'") j++;
        if (j > n) j = n;
        toks.push(invalid(i, j, T('e.singleQuotes'), i, j, 's'));
        i = j;
        continue;
      }
      if (TYPO_QUOTES.indexOf(c) >= 0) {
        var k = i + 1;
        while (k < n && TYPO_QUOTES.indexOf(text[k]) < 0 && text[k] !== '\n' && text[k] !== '"') k++;
        if (k < n && TYPO_QUOTES.indexOf(text[k]) >= 0) k++;
        toks.push(invalid(i, k, T('e.typoQuotes'), i, i + 1, 's'));
        i = k;
        continue;
      }
      WORD_RE.lastIndex = i;
      var wm = WORD_RE.exec(text);
      if (wm) {
        var w = wm[0];
        end = i + w.length;
        if (w === 'true' || w === 'false' || w === 'null') {
          toks.push({ type: 'literal', start: i, end: end });
        } else {
          var msg;
          if (/^(True|TRUE|False|FALSE|Null|NULL|None|nil|Nil)$/.test(w)) msg = T('e.literalCase', { w: w });
          else if (/^(NaN|Infinity|undefined)$/.test(w)) msg = T('e.notAllowed', { w: w });
          else {
            var guess = closeLiteral(w);
            msg = guess
              ? T('e.unknownGuess', { w: short(w), g: guess })
              : T('e.unknown', { w: short(w) });
          }
          var wt = invalid(i, end, msg);
          wt.word = true;
          toks.push(wt);
        }
        i = end;
        continue;
      }
      var cp = text.codePointAt(i);
      var len = cp > 0xFFFF ? 2 : 1;
      var hexcp = 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
      var isSpace = /[\s​﻿]/.test(String.fromCodePoint(cp));
      var bad = invalid(i, i + len, isSpace
        ? T('e.badSpace', { cp: hexcp })
        : T('e.badCharCp', { c: String.fromCodePoint(cp), cp: hexcp }));
      bad.junk = true;
      toks.push(bad);
      i += len;
    }
    return toks;
  }

  // =====================================================================
  // Валидатор
  // =====================================================================

  function lineCol(text, offset) {
    var line = 1, last = -1;
    for (var i = 0; i < offset && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) { line++; last = i; }
    }
    return { line: line, col: offset - last };
  }

  function sym(t) { return t.type.length === 1 ? t.type : t.type === 'eof' ? T('sym.eof') : T('sym.value'); }


  function validate(text, allToks, lenient) {
    // toks — значимые токены; idx — их номера в общем списке
    var toks = [], idx = [];
    for (var a = 0; a < allToks.length; a++) {
      var tk = allToks[a];
      if (tk.type === 'comment') {
        if (lenient) continue;
        tk = { type: 'invalid', start: tk.start, end: tk.end, msg: T('e.comment'), errStart: tk.start, errEnd: tk.end };
      }
      toks.push(tk);
      idx.push(a);
    }
    var i = 0, depth = 0;
    var EOF = { type: 'eof' };
    function at(k) { return toks[k] || EOF; }
    function Fail(pos, msg) { this.idx = pos; this.msg = msg; }
    function fail(pos, msg) { throw new Fail(pos, msg); }
    function lineOf(k) { return lineCol(text, toks[k].start).line; }
    function unclosed(kind, openIdx) {
      return T(kind === '{' ? 'e.unclosedObj' : 'e.unclosedArr', { line: lineOf(openIdx) });
    }
    function isValueStart(t) {
      return t.type === 'string' || t.type === 'number' || t.type === 'literal' || t.type === '{' || t.type === '[';
    }
    function enter() {
      if (++depth > MAX_DEPTH) fail(i, T('e.tooDeep', { n: MAX_DEPTH }));
    }

    function value() {
      var t = at(i);
      switch (t.type) {
        case '{': object(); return;
        case '[': array(); return;
        case 'string': case 'number': case 'literal': i++; return;
        case 'invalid': fail(i, t.msg); return;
        case 'eof': fail(i, T('e.expectedValueEof')); return;
        default: fail(i, T('e.expectedValueGot', { t: sym(t) }));
      }
    }

    function object() {
      var openIdx = i;
      enter();
      i++;
      if (at(i).type === '}') { i++; depth--; return; }
      for (;;) {
        var t = at(i);
        if (t.type !== 'string') {
          if (t.type === 'invalid') fail(i, t.msg);
          if (t.type === 'eof') fail(i, unclosed('{', openIdx));
          if (t.type === '}' && at(i - 1).type === ',') {
            if (lenient) { i++; depth--; return; }
            fail(i - 1, T('e.objTrailingComma'));
          }
          if (t.type === ',') fail(i, T('e.objExtraComma'));
          if (t.type === ']') fail(i, T('e.objWrongBracketKey', { line: lineOf(openIdx) }));
          if (t.type === 'number' || t.type === 'literal') fail(i, T('e.keyNotString'));
          fail(i, T('e.expectedKeyGot', { t: sym(t) }));
        }
        var keyTok = t;
        i++;
        t = at(i);
        if (t.type !== ':') {
          if (t.type === 'eof') fail(i, T('e.expectedColonEof'));
          fail(i, T('e.expectedColon', { k: short(text.slice(keyTok.start + 1, keyTok.end - 1)) }));
        }
        i++;
        value();
        t = at(i);
        if (t.type === ',') { i++; continue; }
        if (t.type === '}') { i++; depth--; return; }
        if (t.type === 'eof') fail(i, unclosed('{', openIdx));
        if (t.type === 'invalid') fail(i, t.msg);
        if (t.type === ']') fail(i, T('e.objWrongClose', { line: lineOf(openIdx) }));
        if (isValueStart(t)) fail(i, T('e.missingCommaObj'));
        fail(i, T('e.expectedCommaBrace'));
      }
    }

    function array() {
      var openIdx = i;
      enter();
      i++;
      if (at(i).type === ']') { i++; depth--; return; }
      for (;;) {
        var t = at(i);
        if (t.type === ']' && at(i - 1).type === ',') {
          if (lenient) { i++; depth--; return; }
          fail(i - 1, T('e.arrTrailingComma'));
        }
        if (t.type === ',') fail(i, T('e.arrMissingValue'));
        if (t.type === 'eof') fail(i, unclosed('[', openIdx));
        if (t.type === '}') fail(i, T('e.arrWrongCloseStart', { line: lineOf(openIdx) }));
        value();
        var u = at(i);
        if (u.type === ',') { i++; continue; }
        if (u.type === ']') { i++; depth--; return; }
        if (u.type === 'eof') fail(i, unclosed('[', openIdx));
        if (u.type === 'invalid') fail(i, u.msg);
        if (u.type === '}') fail(i, T('e.arrWrongClose', { line: lineOf(openIdx) }));
        if (u.type === ':') fail(i, T('e.colonInArray'));
        if (isValueStart(u)) fail(i, T('e.missingCommaArr'));
        fail(i, T('e.expectedCommaBracket'));
      }
    }

    try {
      if (!toks.length) return null;
      value();
      if (i < toks.length) {
        var t = toks[i];
        if (t.type === 'invalid') fail(i, t.msg);
        if (t.type === '}' || t.type === ']') fail(i, T('e.extraClose', { t: t.type }));
        fail(i, T('e.trailingData'));
      }
      return null;
    } catch (e) {
      if (e instanceof Fail) {
        var tok = toks[e.idx];
        var start, end;
        if (tok) {
          start = tok.errStart != null ? tok.errStart : tok.start;
          end = tok.errEnd != null ? tok.errEnd : tok.end;
        } else {
          start = end = allToks.length ? allToks[allToks.length - 1].end : 0;
        }
        var lc = lineCol(text, start);
        return { message: e.msg, tokIndex: tok ? idx[e.idx] : -1, eof: !tok, start: start, end: end, line: lc.line, col: lc.col };
      }
      if (e instanceof RangeError) {
        return { message: T('e.tooDeepRec'), tokIndex: -1, eof: true, start: 0, end: 0, line: 1, col: 1 };
      }
      throw e;
    }
  }

  function analyze(text, opts) {
    opts = opts || {};
    var lenient = !!opts.lenient;
    var tokens = tokenize(text);
    var sig = 0;
    for (var i = 0; i < tokens.length; i++) if (tokens[i].type !== 'comment') sig++;
    var empty = tokens.length === 0 || (lenient && sig === 0);
    var error = empty ? null : validate(text, tokens, lenient);
    return { text: text, tokens: tokens, error: error, empty: empty, valid: !empty && !error, lenient: lenient };
  }

  // =====================================================================
  // Ключи, числа, пути
  // =====================================================================

  function splitWords(s) {
    return s
      .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
      .split(/[\s_\-]+/)
      .filter(Boolean);
  }
  function convertKeyName(name, mode) {
    if (!mode || mode === 'none' || name.indexOf('\\') >= 0) return name;
    var lead = /^_*/.exec(name)[0];
    var words = splitWords(name.slice(lead.length));
    if (!words.length) return name;
    if (mode === 'snake') return lead + words.map(function (w) { return w.toLowerCase(); }).join('_');
    if (mode === 'camel') {
      return lead + words.map(function (w, i) {
        var lw = w.toLowerCase();
        return i === 0 ? lw : lw.charAt(0).toUpperCase() + lw.slice(1);
      }).join('');
    }
    return name;
  }
  function convertKeyRaw(raw, mode) {
    if (!mode || mode === 'none' || raw.length < 2 || raw[0] !== '"' || raw[raw.length - 1] !== '"') return raw;
    return '"' + convertKeyName(raw.slice(1, -1), mode) + '"';
  }

  function isBigNumber(raw) {
    var m = /^-?([0-9]+)$/.exec(raw);
    if (m) {
      if (m[1].length < 16) return false;
      return MAX_SAFE ? BigInt(m[1]) > MAX_SAFE : m[1].length > 16;
    }
    var mant = raw.replace(/^-/, '').replace(/[eE].*$/, '');
    if (mant.indexOf('.') >= 0) mant = mant.replace(/0+$/, '');
    var digits = mant.replace('.', '').replace(/^0+/, '');
    if (digits.length > 17) return true;
    // за пределами double: 1e400 превратится в Infinity, 1e-400 — в 0
    var v = Number(raw);
    return !isFinite(v) || (v === 0 && /[1-9]/.test(mant));
  }

  function decodeKey(raw) {
    try { return JSON.parse(raw); } catch (e) { return raw.replace(/^["']|["']$/g, ''); }
  }
  function pathSeg(key) {
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
  }

  /** Разбирает путь, введённый пользователем: data.items[0].name, $.a["b c"], items.3 */
  function parsePath(s) {
    s = String(s).trim();
    if (s === '' || s === '$') return [];
    if (s[0] === '$') s = s.slice(1);
    var segs = [], i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === '.') { i++; continue; }
      if (c === '[') {
        var j = i + 1;
        while (j < n && s[j] === ' ') j++;
        if (s[j] === '"' || s[j] === "'") {
          var qch = s[j], k = j + 1, buf = '';
          while (k < n && s[k] !== qch) {
            if (s[k] === '\\' && k + 1 < n) { buf += s[k + 1]; k += 2; } else buf += s[k++];
          }
          segs.push({ key: buf });
          i = s.indexOf(']', k);
          i = i < 0 ? n : i + 1;
        } else {
          var close = s.indexOf(']', j);
          if (close < 0) close = n;
          var inner = s.slice(j, close).trim();
          segs.push(/^\d+$/.test(inner) ? { index: +inner } : { key: inner });
          i = close + 1;
        }
        continue;
      }
      var m = /^[^.[]+/.exec(s.slice(i))[0];
      segs.push(/^\d+$/.test(m) ? { index: +m, alt: m } : { key: m });
      i += m.length;
    }
    return segs;
  }
  /** Канонические варианты пути (сегмент «3» может быть индексом или ключом) */
  function pathCandidates(s) {
    var segs = parsePath(s);
    var res = ['$'];
    for (var k = 0; k < segs.length; k++) {
      var sg = segs[k], next = [];
      for (var r = 0; r < res.length; r++) {
        if (sg.index != null) {
          next.push(res[r] + '[' + sg.index + ']');
          if (sg.alt != null) next.push(res[r] + pathSeg(sg.alt));
        } else next.push(res[r] + pathSeg(sg.key));
      }
      res = next.slice(0, 64);
    }
    return res;
  }

  // =====================================================================
  // Форматтер (терпимый к ошибкам) — дерево строк для сворачивания
  // =====================================================================

  function nextSig(toks, i) {
    for (var k = i + 1; k < toks.length; k++) if (toks[k].type !== 'comment') return toks[k];
    return null;
  }

  function partClass(tok, next) {
    switch (tok.type) {
      case 'string': return next && next.type === ':' ? 'k' : 's';
      case 'number': return 'n';
      case 'literal': return 'b';
      case 'comment': return 'cm';
      case 'invalid': return 'x' + (tok.cls ? ' x' + tok.cls : '');
      default: return 'p';
    }
  }

  function buildTree(analysis, opts) {
    opts = opts || {};
    var keyCase = opts.keyCase || 'none';
    var text = analysis.text, toks = analysis.tokens, error = analysis.error;
    var lenient = analysis.lenient;
    var errIdx = error ? error.tokIndex : -2;
    var rootCtx = { children: [], depth: 0, path: '', nblocks: 0, jpath: '$', isRoot: true };
    var stack = [rootCtx];
    var blocks = [];
    var cur = null, lastLine = null, maxDepth = 0, bigCount = 0, prevTok = null;

    function top() { return stack[stack.length - 1]; }
    function ensure() {
      if (!cur) {
        cur = { parts: [], indent: stack.length - 1 };
        top().children.push({ line: cur });
      }
      return cur;
    }
    function add(line, cls, s, err, title) {
      var p = { cls: cls, text: s };
      if (err) { p.err = true; line.err = true; }
      if (title) p.title = title;
      line.parts.push(p);
      lastLine = line;
      return p;
    }
    function lastPart(line) {
      for (var k = line.parts.length - 1; k >= 0; k--) if (line.parts[k].cls !== 'sp') return line.parts[k];
      return null;
    }
    function needsSpace(line) {
      var lp = lastPart(line);
      if (!lp) return false;
      if (lp.cls === 'p') return /[}\]]$/.test(lp.text);
      return true;
    }
    function valuePath() {
      var t = top();
      if (t.isRoot) return '$';
      if (t.type === '[') return t.jpath + '[' + t.commas + ']';
      return t.member || t.jpath;
    }
    function markContent() { var t = top(); if (!t.isRoot) t.hasContent = true; }

    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      var raw = text.slice(t.start, t.end);
      var isErr = i === errIdx;
      var ty = t.type;

      if (ty === 'comment') {
        var sameLine = prevTok && lastLine && text.slice(prevTok.end, t.start).indexOf('\n') < 0;
        var target = sameLine ? lastLine : ensure();
        if (target.parts.length) add(target, 'sp', ' ');
        add(target, lenient ? 'cm' : 'cm x', raw, isErr);
        if (t.line || raw.indexOf('\n') >= 0) cur = null; // после // строка закончена
        prevTok = t;
        continue;
      }
      prevTok = t;

      if (ty === '{' || ty === '[') {
        var closer = ty === '{' ? '}' : ']';
        markContent();
        if (cur && cur.isClose) cur = null; // «}{» без запятой — новый блок с новой строки
        var vp = valuePath();
        var line = ensure();
        if (needsSpace(line)) add(line, 'sp', ' ');
        if (!line.jpath) line.jpath = vp;
        var nx = toks[i + 1];
        if (nx && nx.type === closer && i + 1 !== errIdx) {
          add(line, 'p', raw + closer, isErr);
          i++;
          prevTok = nx;
          continue;
        }
        add(line, 'p', raw, isErr);
        var parent = top();
        var b = {
          type: ty, open: line, close: null, children: [], depth: stack.length,
          path: parent.path === '' ? String(parent.nblocks) : parent.path + '.' + parent.nblocks,
          nblocks: 0, commas: 0, hasContent: false, jpath: vp, member: null
        };
        parent.nblocks++;
        var pc = parent.children;
        if (pc.length && pc[pc.length - 1].line === line) pc.pop();
        pc.push({ block: b });
        blocks.push(b);
        if (b.depth > maxDepth) maxDepth = b.depth;
        stack.push(b);
        cur = null;
      } else if (ty === '}' || ty === ']') {
        if (stack.length > 1) {
          var bb = stack.pop();
          bb.items = bb.hasContent ? bb.commas + 1 : 0;
          cur = { parts: [], indent: stack.length - 1, isClose: true, jpath: bb.jpath };
          bb.close = cur;
          add(cur, 'p', raw, isErr);
        } else {
          add(ensure(), 'p', raw, isErr);
        }
      } else if (ty === ',') {
        add(ensure(), 'p', ',', isErr);
        var tp = top();
        if (!tp.isRoot) { tp.commas++; tp.member = null; }
        cur = null;
      } else if (ty === ':') {
        var l3 = ensure();
        add(l3, 'p', ':', isErr);
        add(l3, 'sp', ' ');
      } else {
        var cls = partClass(t, nextSig(toks, i));
        var l4;
        if (cls === 'k') {
          var tk = top();
          var mp = (tk.isRoot ? '$' : tk.jpath) + pathSeg(decodeKey(raw));
          if (!tk.isRoot && tk.type === '{') tk.member = mp;
          markContent();
          l4 = ensure();
          if (needsSpace(l4)) add(l4, 'sp', ' ');
          if (!l4.jpath) l4.jpath = mp;
          add(l4, 'k', convertKeyRaw(raw, keyCase), isErr);
        } else {
          var vp2 = valuePath();
          markContent();
          l4 = ensure();
          if (needsSpace(l4)) add(l4, 'sp', ' ');
          if (!l4.jpath) l4.jpath = vp2;
          var big = cls === 'n' && isBigNumber(raw);
          if (big) bigCount++;
          add(l4, big ? 'n big' : cls, raw, isErr,
            big ? T('t.bigNumber') : (t.type === 'invalid' ? t.msg : null));
        }
      }
    }
    for (var s = stack.length - 1; s >= 1; s--) {
      stack[s].items = stack[s].hasContent ? stack[s].commas + 1 : 0;
    }
    if (error && error.eof) add(lastLine || ensure(), 'eofm', '', true);
    return finalizeTree({ items: rootCtx.children, blocks: blocks, maxDepth: maxDepth, bigCount: bigCount });
  }

  /** Нумерует строки, считает видимые строки на каждом уровне, запоминает цепочку блоков до ошибки. */
  function finalizeTree(tree) {
    var no = 0, counts = [], chain = [], byPath = {};
    tree.errChain = null;
    function bump(need, line) {
      counts[need] = (counts[need] || 0) + 1;
      if (line.err && !tree.errChain) tree.errChain = chain.slice();
    }
    (function walk(items, enc) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.line) { it.line.no = ++no; bump(enc, it.line); continue; }
        var b = it.block;
        byPath[b.path] = b;
        b.open.no = ++no;
        bump(enc, b.open);
        chain.push(b.path);
        walk(b.children, b.depth);
        if (b.close) { b.close.no = ++no; bump(b.depth, b.close); }
        chain.pop();
      }
    })(tree.items, 0);
    var cum = [], acc = 0;
    for (var L = 0; L <= tree.maxDepth; L++) { acc += counts[L] || 0; cum[L] = acc; }
    tree.lineCount = no;
    tree.visibleAt = cum; // visibleAt[L] — сколько строк видно, если раскрыты уровни 1..L
    tree.byPath = byPath;
    return tree;
  }

  /** Наибольший уровень, при котором видно не больше limit строк; null — сворачивать не нужно. */
  function autoLevel(tree, limit) {
    if (!tree.maxDepth || tree.lineCount <= limit) return null;
    for (var L = tree.maxDepth - 1; L >= 1; L--) if (tree.visibleAt[L] <= limit) return L;
    return 1;
  }

  /** Ищет строку по пути: { path, chain } — chain = блоки, которые нужно раскрыть. */
  function findPath(tree, candidates) {
    var want = {}, chain = [], found = null;
    for (var c = 0; c < candidates.length; c++) want[candidates[c]] = c + 1;
    var best = Infinity;
    (function walk(items) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var line = it.line || it.block.open;
        var rank = line.jpath && want[line.jpath];
        if (rank && rank < best) { best = rank; found = { path: line.jpath, chain: chain.slice() }; }
        if (it.block) { chain.push(it.block.path); walk(it.block.children); chain.pop(); }
      }
    })(tree.items);
    return found;
  }

  var indentCache = {};
  function indentStr(unit, n) {
    var key = unit + n, s = indentCache[key];
    if (s !== undefined) return s;
    s = '';
    for (var i = 0; i < n; i++) s += unit;
    if (n < 256) indentCache[key] = s;
    return s;
  }

  function lineText(line, unit) {
    var s = indentStr(unit, line.indent);
    for (var i = 0; i < line.parts.length; i++) s += line.parts[i].text;
    return s;
  }

  function treeToText(tree, unit) {
    var out = [];
    (function walk(items) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.line) out.push(lineText(it.line, unit));
        else {
          out.push(lineText(it.block.open, unit));
          walk(it.block.children);
          if (it.block.close) out.push(lineText(it.block.close, unit));
        }
      }
    })(tree.items);
    return out.join('\n');
  }

  /** Компактная строка. Комментарии отбрасываются (// сломал бы однострочный вывод). */
  function minify(analysis, opts) {
    var keyCase = (opts && opts.keyCase) || 'none';
    var text = analysis.text, toks = analysis.tokens, out = '', prevValue = false;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.type === 'comment') continue;
      var isValue = t.type.length > 1;
      if (isValue && prevValue) out += ' ';
      var raw = text.slice(t.start, t.end);
      if (t.type === 'string' && keyCase !== 'none') {
        var nx = nextSig(toks, i);
        if (nx && nx.type === ':') raw = convertKeyRaw(raw, keyCase);
      }
      out += raw;
      prevValue = isValue || t.type === '}' || t.type === ']';
    }
    return out;
  }

  // =====================================================================
  // HTML
  // =====================================================================

  var ESC_RE = /[&<>]/, ESC_ATTR_RE = /[&<>"]/;
  function esc(s) {
    if (!ESC_RE.test(s)) return s;
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) { return ESC_ATTR_RE.test(s) ? esc(s).replace(/"/g, '&quot;') : s; }

  function partText(p) { return p.cls === 'sp' ? ' ' : p.cls === 'eofm' ? '' : p.text; }

  /** Текст строки без отступа — в нём ищутся совпадения */
  function lineFlat(line) {
    var s = '';
    for (var i = 0; i < line.parts.length; i++) s += partText(line.parts[i]);
    return s;
  }

  /** Части строки с подсветкой совпадений: ranges = [[start, end], …] в координатах lineFlat */
  function partsHTMLHits(parts, ranges, curStart) {
    var out = '', pos = 0;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.cls === 'eofm') { out += '<span class="eofm err"></span>'; continue; }
      var t = partText(p), a = pos, b = pos + t.length, inner = '', cursor = a;
      if (t.length > CLIP) { cursor = b; inner = clipHTML(t); } // совпадения внутри гигантского значения не размечаем
      else for (var k = 0; k < ranges.length; k++) {
        var r = ranges[k];
        if (r[1] <= a || r[0] >= b) continue;
        var st = Math.max(r[0], a), en = Math.min(r[1], b);
        inner += esc(t.slice(cursor - a, st - a)) + '<mark class="hit' + (r[0] === curStart ? ' cur' : '') + '">' + esc(t.slice(st - a, en - a)) + '</mark>';
        cursor = en;
      }
      if (cursor < b) inner += esc(t.slice(cursor - a));
      out += p.cls === 'sp' ? inner
        : '<span class="' + p.cls + (p.err ? ' err' : '') + '"' + (p.title ? ' title="' + escAttr(p.title) + '"' : '') + '>' + inner + '</span>';
      pos = b;
    }
    return out;
  }

  /**
   * Ищет текст во всём дереве, включая свёрнутые узлы (без учёта регистра).
   * Возвращает [{ no, start, end, chain }], chain — блоки, которые нужно раскрыть.
   */
  function searchTree(tree, query, limit) {
    var q = String(query || '').toLowerCase();
    var res = [];
    if (!q) return res;
    limit = limit || 100000;
    var chain = [];
    function scan(line, ch) {
      if (res.length >= limit) return;
      var flat = lineFlat(line).toLowerCase(), from = 0, at;
      while ((at = flat.indexOf(q, from)) >= 0) {
        res.push({ no: line.no, start: at, end: at + q.length, chain: ch });
        if (res.length >= limit) return;
        from = at + q.length;
      }
    }
    (function walk(items) {
      for (var i = 0; i < items.length && res.length < limit; i++) {
        var it = items[i];
        if (it.line) { scan(it.line, chain.slice()); continue; }
        var b = it.block;
        scan(b.open, chain.slice());
        chain.push(b.path);
        walk(b.children);
        if (b.close) scan(b.close, chain.slice());
        chain.pop();
      }
    })(tree.items);
    return res;
  }

  // Очень длинные значения (строка на мегабайты) движок не может отрисовать одной строкой:
  // в WebView2 пропадают и соседние строки. Показываем начало и конец, остальное — пометкой.
  // Копирование и «В редактор» берут текст из дерева, а не с экрана, — там значение целиком.
  var CLIP = 10000;
  function clipHTML(text) {
    if (text.length <= CLIP) return esc(text);
    var hidden = text.length - CLIP - 1;
    var n = String(hidden).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
    return esc(text.slice(0, CLIP)) + '<span class="clip">' + esc(T('t.clipped', { n: n })) + '</span>' + esc(text.slice(-1));
  }

  function partsHTML(parts) {
    var s = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.cls === 'sp') { s += ' '; continue; }
      if (p.cls === 'eofm') { s += '<span class="eofm err" title="' + escAttr(T('t.eofHere')) + '"></span>'; continue; }
      s += '<span class="' + p.cls + (p.err ? ' err' : '') + '"' + (p.title ? ' title="' + escAttr(p.title) + '"' : '') + '>' + clipHTML(p.text) + '</span>';
    }
    return s;
  }

  function countLabel(b) {
    var n = b.items || 0;
    return b.type === '{'
      ? T('n.keys', { n: n })
      : T('n.items', { n: n });
  }

  function renderHTML(tree, unit, collapsed, root, hits) {
    var out = [];
    var byLine = hits && hits.byLine, curNo = hits && hits.cur ? hits.cur.no : -1, curStart = hits && hits.cur ? hits.cur.start : -1;
    function partsFor(line) {
      var r = byLine && byLine[line.no];
      return r ? partsHTMLHits(line.parts, r, line.no === curNo ? curStart : -1) : partsHTML(line.parts);
    }
    var TOGGLE_TITLE = escAttr(T('t.toggle')), EXPAND_TITLE = escAttr(T('t.expand'));
    function lineDiv(line, kind, b) {
      var no = line.no;
      var cls = 'ln' + (kind ? ' ' + kind : '') + (line.err ? ' errln' : '');
      var s = '<div class="' + cls + '"' + (line.jpath ? ' data-path="' + escAttr(line.jpath) + '"' : '') +
        '><span class="g"><span class="no">' + no + '</span>' +
        (kind === 'op' ? '<span class="tg" title="' + TOGGLE_TITLE + '"></span>' : '<span class="tg0"></span>') +
        '</span><span class="tx">' + esc(indentStr(unit, line.indent)) + partsFor(line);
      if (kind === 'op') {
        var closeTxt = b.close ? partsHTML(b.close.parts) : '';
        s += '<span class="sum"><span class="dots" title="' + EXPAND_TITLE + '">…</span>' + closeTxt + '<span class="cnt">' + countLabel(b) + '</span></span>';
      }
      return s + '</span></div>';
    }
    function walk(items) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.line) { out.push(lineDiv(it.line)); continue; }
        var b = it.block;
        if (b.depth > FOLD_MAX) { // плоско: строки идут подряд внутри предка
          out.push(lineDiv(b.open));
          walk(b.children);
          if (b.close) out.push(lineDiv(b.close));
          continue;
        }
        var c = collapsed && collapsed.has(b.path);
        var span = b.close ? b.close.no - b.open.no + 1 : 1;
        out.push('<div class="blk' + (c ? ' c' : '') + (span >= 6 ? ' cv' : '') + '" data-d="' + b.depth + '" data-p="' + b.path + '"' +
          (span >= 6 ? ' style="--n:' + span + '"' : '') + '>');
        out.push(lineDiv(b.open, 'op', b));
        if (c) out.push('<div class="body" data-lazy="1"></div>'); // содержимое — при разворачивании
        else { out.push('<div class="body">'); walk(b.children); out.push('</div>'); }
        if (b.close) out.push(lineDiv(b.close, 'cl'));
        out.push('</div>');
      }
    }
    walk(root ? root.children : tree.items);
    return { html: out.join(''), lines: tree.lineCount };
  }

  /** HTML содержимого одного блока — для ленивого разворачивания. */
  function renderBlockBody(tree, path, unit, collapsed) {
    var b = tree.byPath[path];
    return b ? renderHTML(tree, unit, collapsed, b, arguments[4]).html : '';
  }

  function renderCompactHTML(analysis, opts) {
    var keyCase = (opts && opts.keyCase) || 'none';
    var text = analysis.text, toks = analysis.tokens, err = analysis.error;
    var errIdx = err ? err.tokIndex : -2;
    var s = '', prevValue = false;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.type === 'comment' && i !== errIdx) continue;
      var isValue = t.type.length > 1;
      if (isValue && prevValue) s += ' ';
      var cls = partClass(t, nextSig(toks, i));
      var raw = text.slice(t.start, t.end);
      if (cls === 'k') raw = convertKeyRaw(raw, keyCase);
      if (cls === 'n' && isBigNumber(raw)) cls = 'n big';
      s += '<span class="' + cls + (i === errIdx ? ' err' : '') + '">' + clipHTML(raw) + '</span>';
      prevValue = isValue || t.type === '}' || t.type === ']';
    }
    if (err && err.eof) s += '<span class="eofm err"></span>';
    return s;
  }

  // =====================================================================
  // Автоисправление
  // =====================================================================

  function fixStringRaw(raw) {
    var q0 = raw[0];
    var body;
    if (q0 === '"' || q0 === "'") {
      var closed = raw.length > 1 && raw[raw.length - 1] === q0 && !/(^|[^\\])(\\\\)*\\$/.test(raw.slice(1, -1));
      body = closed ? raw.slice(1, -1) : raw.slice(1);
    } else {
      body = raw.length > 1 && TYPO_QUOTES.indexOf(raw[raw.length - 1]) >= 0 ? raw.slice(1, -1) : raw.slice(1);
    }
    var out = '';
    for (var i = 0; i < body.length; i++) {
      var c = body[i], code = body.charCodeAt(i);
      if (c === '\\') {
        var e = body[i + 1];
        if (e === undefined) { out += '\\\\'; continue; }
        if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(body.substr(i + 2, 4))) { out += body.substr(i, 6); i += 5; continue; }
        if (ESC[e]) { out += '\\' + e; i++; continue; }
        if (e === "'") { out += "'"; i++; continue; }
        out += '\\\\';
        continue;
      }
      if (c === '"') { out += '\\"'; continue; }
      if (code < 0x20) {
        out += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : c === '\b' ? '\\b' : c === '\f' ? '\\f'
          : '\\u' + code.toString(16).padStart(4, '0');
        continue;
      }
      out += c;
    }
    return '"' + out + '"';
  }

  function fixNumberRaw(raw) {
    var s = raw;
    if (/^[-+]?(Infinity|NaN)$/.test(s)) return { kind: 'val', s: 'null' };
    s = s.replace(/^\+/, '');
    var hx = /^(-?)0[xX]([0-9a-fA-F]+)$/.exec(s);
    if (hx) {
      var v = typeof BigInt === 'function' ? BigInt('0x' + hx[2]).toString() : String(parseInt(hx[2], 16));
      return { kind: 'val', s: hx[1] + v };
    }
    s = s.replace(/^(-?)0+(?=\d)/, '$1');
    s = s.replace(/^(-?)\./, '$10.');
    s = s.replace(/\.(?=[eE]|$)/, '');
    s = s.replace(/[eE][+-]?$/, '');
    if (NUM_FULL_RE.test(s)) return { kind: 'val', s: s };
    return { kind: 'str', s: JSON.stringify(raw) };
  }

  /**
   * Переводы строк внутри строк "…" (частая беда ответов нейросетей) заменяются на \\n.
   * Если следующая строка похожа на продолжение JSON, строка считается незакрытой.
   */
  function escapeNewlinesInStrings(text) {
    var out = '', inStr = false, n = text.length;
    var CONT = /^("(?:[^"\\]|\\.)*"\s*:|[}\]]\s*(,|$|[}\]]))/;
    for (var i = 0; i < n; i++) {
      var c = text[i];
      if (!inStr) {
        if (c === '/' && text[i + 1] === '/') {
          var e1 = text.indexOf('\n', i); if (e1 < 0) e1 = n;
          out += text.slice(i, e1); i = e1 - 1; continue;
        }
        if (c === '/' && text[i + 1] === '*') {
          var e2 = text.indexOf('*/', i + 2); e2 = e2 < 0 ? n : e2 + 2;
          out += text.slice(i, e2); i = e2 - 1; continue;
        }
        if (c === '"') inStr = true;
        out += c;
        continue;
      }
      if (c === '\\') { out += c + (i + 1 < n ? text[i + 1] : ''); i++; continue; }
      if (c === '"') { inStr = false; out += c; continue; }
      if (c === '\n' || c === '\r') {
        var nl = text.indexOf('\n', i + 1);
        var nextLine = text.slice(c === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1, nl < 0 ? n : nl).trim();
        if (CONT.test(nextLine)) { inStr = false; out += c; continue; }
        if (c === '\r' && text[i + 1] === '\n') i++;
        out += '\\n';
        continue;
      }
      out += c;
    }
    return out;
  }

  /** Превращает битый JSON в корректный. Возвращает { text, changes: [{msg, count}] }. */
  function repair(text) {
    var changes = {};
    function note(msg) { changes[msg] = (changes[msg] || 0) + 1; }

    // ```json … ``` из ответов нейросетей
    var fence = /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?```/.exec(text) ||
      /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*)$/.exec(text);
    if (fence) { text = fence[1]; note('r.fence'); }
    var ml = escapeNewlinesInStrings(text);
    if (ml !== text) { text = ml; note('r.newlines'); }

    var toks = tokenize(text);
    var norm = [];
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i], raw = text.slice(t.start, t.end);
      switch (t.type) {
        case 'comment': note('r.comments'); break;
        case 'string': norm.push({ kind: 'str', s: raw }); break;
        case 'number': case 'literal': norm.push({ kind: 'val', s: raw }); break;
        case 'invalid':
          if (t.cls === 's') {
            note(raw[0] === "'" ? 'r.singleQuotes' : raw[0] === '"' ? 'r.strings' : 'r.typoQuotes');
            norm.push({ kind: 'str', s: fixStringRaw(raw) });
          } else if (t.cls === 'n') {
            note('r.numbers');
            norm.push(fixNumberRaw(raw));
          } else if (t.word) {
            if (WORD_LITERALS[raw]) { note('r.literals'); norm.push({ kind: 'val', s: WORD_LITERALS[raw] }); }
            else norm.push({ kind: 'word', s: JSON.stringify(raw) });
          } else {
            note('r.junk');
          }
          break;
        default: norm.push({ kind: t.type });
      }
    }

    // Текст перед JSON («Вот ваш JSON: {…}»)
    var firstStruct = -1;
    for (var f = 0; f < norm.length; f++) if (norm[f].kind === '{' || norm[f].kind === '[') { firstStruct = f; break; }
    if (firstStruct > 0) {
      var prose = false;
      for (var g = 0; g < firstStruct; g++) if (norm[g].kind === 'word') { prose = true; break; }
      if (prose) { norm = norm.slice(firstStruct); note('r.proseBefore'); }
    }

    var out = [];
    var stack = [];
    var rootValues = 0, stop = false;
    function last() { return out[out.length - 1]; }
    function emit(s) { out.push(s); }
    function topC() { return stack[stack.length - 1]; }
    function afterValue() { var tc = topC(); if (tc) tc.state = 'comma'; }
    // Готовит позицию для значения: 'key' | 'value' | false (значение надо отбросить)
    function prepValue(isWord) {
      var tc = topC();
      if (!tc) {
        if (rootValues === 0) { rootValues = 1; return 'value'; }
        if (isWord) { stop = true; return false; }
        emit(',');
        rootValues++;
        return 'value';
      }
      if (tc.type === '{') {
        if (tc.state === 'comma') { emit(','); note('r.addedCommas'); tc.state = 'key'; }
        if (tc.state === 'key') return 'key';
        if (tc.state === 'colon') { emit(':'); note('r.addedColons'); tc.state = 'val'; }
        return 'value';
      }
      if (tc.state === 'comma') { emit(','); note('r.addedCommas'); }
      return 'value';
    }
    function closeTop(why) {
      var tc = stack.pop();
      if (tc.type === '{') {
        if (tc.state === 'colon') { emit(':'); emit('null'); note('r.filledValues'); }
        else if (tc.state === 'val') { emit('null'); note('r.filledValues'); }
      }
      if (last() === ',') { out.pop(); note('r.removedCommas'); }
      emit(tc.type === '{' ? '}' : ']');
      if (why) note(why);
      afterValue();
    }

    for (var k = 0; k < norm.length && !stop; k++) {
      var n = norm[k];
      var tc = topC();
      if (n.kind === '{' || n.kind === '[') {
        var pos = prepValue(false);
        if (!pos) break;
        if (pos === 'key') { emit('"key' + (tc.keys || 0) + '"'); emit(':'); note('r.addedKeys'); }
        if (tc && tc.type === '{') tc.keys = (tc.keys || 0) + 1;
        if (stack.length >= MAX_DEPTH) { note('r.depthCut'); emit('null'); afterValue(); stop = true; break; }
        emit(n.kind);
        stack.push({ type: n.kind, state: n.kind === '{' ? 'key' : 'value' });
      } else if (n.kind === '}' || n.kind === ']') {
        var want = n.kind === '}' ? '{' : '[';
        var at = -1;
        for (var s2 = stack.length - 1; s2 >= 0; s2--) if (stack[s2].type === want) { at = s2; break; }
        if (at < 0) { note('r.removedBrackets'); continue; }
        while (stack.length - 1 > at) closeTop('r.closedBrackets');
        closeTop();
      } else if (n.kind === ',') {
        if (!tc) continue;
        if (tc.state === 'comma') { emit(','); tc.state = tc.type === '{' ? 'key' : 'value'; }
        else if (tc.type === '{' && tc.state === 'colon') { emit(':'); emit('null'); emit(','); tc.state = 'key'; note('r.filledValues'); }
        else if (tc.type === '{' && tc.state === 'val') { emit('null'); emit(','); tc.state = 'key'; note('r.filledValues'); }
        else note('r.removedCommas');
      } else if (n.kind === ':') {
        if (tc && tc.type === '{' && tc.state === 'colon') { emit(':'); tc.state = 'val'; }
        else note('r.removedColons');
      } else {
        // str | val | word
        var p = prepValue(n.kind === 'word');
        if (!p) { note('r.proseAfter'); break; }
        if (p === 'key') {
          if (n.kind !== 'str') note('r.quotedKeys');
          emit(n.kind === 'val' ? JSON.stringify(n.s) : n.s);
          tc.state = 'colon';
          tc.keys = (tc.keys || 0) + 1;
        } else {
          if (n.kind === 'word') note('r.quotedValues');
          emit(n.s);
          afterValue();
        }
      }
    }
    if (stack.length) {
      while (stack.length) closeTop();
      note('r.appendedClosers');
    }
    if (rootValues > 1) { out.unshift('['); out.push(']'); note('r.wrappedArray'); }
    var list = [];
    for (var m in changes) list.push({ key: m, msg: T(m), count: changes[m] });
    return { text: out.join(''), changes: list };
  }

  var api = {
    MAX_DEPTH: MAX_DEPTH,
    FOLD_MAX: FOLD_MAX,
    tokenize: tokenize,
    validate: validate,
    analyze: analyze,
    buildTree: buildTree,
    treeToText: treeToText,
    minify: minify,
    renderHTML: renderHTML,
    renderCompactHTML: renderCompactHTML,
    renderBlockBody: renderBlockBody,
    searchTree: searchTree,
    autoLevel: autoLevel,
    findPath: findPath,
    repair: repair,
    setTranslator: setTranslator,
    convertKeyName: convertKeyName,
    isBigNumber: isBigNumber,
    parsePath: parsePath,
    pathCandidates: pathCandidates,
    lineCol: lineCol,
    escapeHTML: esc,
    plural: plural
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JSONCore = api;
})(typeof window !== 'undefined' ? window : this);
