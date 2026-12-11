/*
 * JSON Parser — хранилище истории сессий.
 * В приложении данные лежат файлами на диске (через нативную оболочку),
 * в браузере — в IndexedDB. Интерфейс одинаковый, всё асинхронно:
 *   list() → [meta], save(meta, text), load(id) → text, remove(id), clear()
 * meta = { id, title, size, kind, name, created, updated }
 */
(function (root) {
  'use strict';

  function firstLine(text, max, emptyLabel) {
    max = max || 140;
    var i = 0, n = text.length;
    if (text.charCodeAt(0) === 0xFEFF) i = 1;
    while (i < n) {
      var nl = text.indexOf('\n', i);
      var end = nl < 0 ? n : nl;
      // смотрим только начало строки — минифицированный JSON может быть одной строкой на 100 МБ
      var line = text.slice(i, Math.min(end, i + max * 4)).replace(/\s+/g, ' ').trim();
      if (line) return line.length > max ? line.slice(0, max) + '…' : line;
      if (nl < 0) break;
      i = nl + 1;
    }
    return emptyLabel || '';
  }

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

  function newId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  // ---------- Нативное хранилище (macOS / Windows) ----------
  function nativeStore(request) {
    return {
      kind: 'native',
      list: function () { return request('list', {}).then(function (r) { return Array.isArray(r) ? r : []; }); },
      save: function (meta, text) { return request('save', { meta: meta, text: text }); },
      load: function (id) { return request('load', { id: id }).then(function (r) { return typeof r === 'string' ? r : null; }); },
      remove: function (id) { return request('delete', { id: id }); },
      clear: function () { return request('clear', {}); }
    };
  }

  // ---------- IndexedDB (браузер) ----------
  function idbStore() {
    var dbp = null;
    function db() {
      if (!dbp) {
        dbp = new Promise(function (res, rej) {
          var rq = indexedDB.open('jsonparser-history', 1);
          rq.onupgradeneeded = function () {
            var d = rq.result;
            if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
            if (!d.objectStoreNames.contains('text')) d.createObjectStore('text');
          };
          rq.onsuccess = function () { res(rq.result); };
          rq.onerror = function () { rej(rq.error); };
        });
      }
      return dbp;
    }
    function tx(stores, mode, fn) {
      return db().then(function (d) {
        return new Promise(function (res, rej) {
          var t = d.transaction(stores, mode);
          var out;
          t.oncomplete = function () { res(out); };
          t.onerror = function () { rej(t.error); };
          t.onabort = function () { rej(t.error); };
          out = fn(t);
        });
      });
    }
    function reqP(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
    return {
      kind: 'indexeddb',
      list: function () {
        return db().then(function (d) {
          return reqP(d.transaction('meta').objectStore('meta').getAll());
        });
      },
      save: function (meta, text) {
        return tx(['meta', 'text'], 'readwrite', function (t) {
          t.objectStore('meta').put(meta);
          t.objectStore('text').put(text, meta.id);
        });
      },
      load: function (id) {
        return db().then(function (d) { return reqP(d.transaction('text').objectStore('text').get(id)); })
          .then(function (r) { return typeof r === 'string' ? r : null; });
      },
      remove: function (id) {
        return tx(['meta', 'text'], 'readwrite', function (t) {
          t.objectStore('meta').delete(id);
          t.objectStore('text').delete(id);
        });
      },
      clear: function () {
        return tx(['meta', 'text'], 'readwrite', function (t) {
          t.objectStore('meta').clear();
          t.objectStore('text').clear();
        });
      }
    };
  }

  // ---------- Запасной вариант: только в памяти ----------
  function memoryStore() {
    var meta = {}, texts = {};
    return {
      kind: 'memory',
      list: function () { return Promise.resolve(Object.keys(meta).map(function (k) { return meta[k]; })); },
      save: function (m, t) { meta[m.id] = m; texts[m.id] = t; return Promise.resolve(); },
      load: function (id) { return Promise.resolve(texts[id] == null ? null : texts[id]); },
      remove: function (id) { delete meta[id]; delete texts[id]; return Promise.resolve(); },
      clear: function () { meta = {}; texts = {}; return Promise.resolve(); }
    };
  }

  function createStore(nativeRequest) {
    if (nativeRequest) return nativeStore(nativeRequest);
    try { if (root.indexedDB) return idbStore(); } catch (e) { /* нет доступа */ }
    return memoryStore();
  }

  /** Группа по дате: today / yesterday / week / month / earlier (подписи — в i18n.js, ключи g.*) */
  function dateGroup(ts, now) {
    now = now || Date.now();
    var d0 = new Date(now); d0.setHours(0, 0, 0, 0);
    var day = 86400000;
    if (ts >= d0.getTime()) return 'today';
    if (ts >= d0.getTime() - day) return 'yesterday';
    if (ts >= d0.getTime() - 6 * day) return 'week';
    if (ts >= d0.getTime() - 29 * day) return 'month';
    return 'earlier';
  }

  var api = { createStore: createStore, firstLine: firstLine, utf8Len: utf8Len, newId: newId, dateGroup: dateGroup, memoryStore: memoryStore };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JSONHistory = api;
})(typeof window !== 'undefined' ? window : this);
