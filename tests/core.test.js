// Тесты ядра парсера. Запуск: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const C = require(path.join(__dirname, '..', 'Resources', 'core.js'));
const I = require(path.join(__dirname, '..', 'Resources', 'i18n.js'));
I.setLang('ru');
C.setTranslator(I.t);

const fmt = (s, unit = '  ', opts) => C.treeToText(C.buildTree(C.analyze(s, opts)), unit);
const err = (s, opts) => C.analyze(s, opts).error;

// ---------------------------------------------------------------------------
// 1. Каталог намеренных синтаксических ошибок
// ---------------------------------------------------------------------------
const ERROR_CASES = [
  // [название, вход, фрагмент сообщения, строка, столбец]
  ['хвостовая запятая в объекте', '{"a":1,}', 'Лишняя запятая перед «}»', 1, 7],
  ['хвостовая запятая в массиве', '[1,2,]', 'Лишняя запятая перед «]»', 1, 5],
  ['пропущена запятая в объекте', '{"a":1 "b":2}', 'Пропущена запятая между элементами объекта', 1, 8],
  ['пропущена запятая в массиве', '[1 2]', 'Пропущена запятая между элементами массива', 1, 4],
  ['пропущено двоеточие', '{"a" 1}', 'Ожидалось «:» после ключа «a»', 1, 6],
  ['ключ без кавычек', '{name:"x"}', 'Неизвестное значение «name»', 1, 2],
  ['ключ-число', '{1:2}', 'Ключ должен быть строкой', 1, 2],
  ['одинарные кавычки', "{'a':1}", 'в двойных кавычках', 1, 2],
  ['типографские кавычки', '{"a":“b”}', 'Типографские кавычки', 1, 6],
  ['незакрытая строка', '{"a":"abc', 'Незакрытая строка', 1, 6],
  ['перевод строки в строке', '{"a":"ab\ncd"}', 'перевод строки внутри строки', 1, 6],
  ['табуляция в строке', '{"a":"a\tb"}', 'Табуляция внутри строки', 1, 8],
  ['плохой escape', '{"a":"\\x"}', 'Недопустимая escape-последовательность \\x', 1, 7],
  ['короткий \\u', '{"a":"\\u12G4"}', 'нужны 4 шестнадцатеричные цифры', 1, 7],
  ['ведущий ноль', '[01]', 'Ведущие нули', 1, 2],
  ['точка в конце числа', '[1.]', 'После десятичной точки', 1, 2],
  ['точка в начале числа', '[.5]', 'не может начинаться с точки', 1, 2],
  ['плюс перед числом', '[+1]', 'Знак «+»', 1, 2],
  ['шестнадцатеричное', '[0x1F]', 'Шестнадцатеричные', 1, 2],
  ['неполная экспонента', '[1e]', 'Неполная экспонента', 1, 2],
  ['одинокий минус', '[-]', 'После «-» должно идти число', 1, 2],
  ['NaN', '{"a":NaN}', '«NaN» в JSON недопустимо', 1, 6],
  ['Infinity', '[-Infinity]', 'Infinity и NaN', 1, 2],
  ['undefined', '[undefined]', '«undefined» в JSON недопустимо', 1, 2],
  ['True с заглавной', '[True]', 'строчными буквами', 1, 2],
  ['None из Python', '{"a":None}', 'строчными буквами', 1, 6],
  ['опечатка tru', '{"x":tru}', 'возможно, имелось в виду true', 1, 6],
  ['опечатка nul', '[nul]', 'имелось в виду null', 1, 2],
  ['комментарий //', '{"a":1 // c\n}', 'Комментарии в строгом JSON', 1, 8],
  ['комментарий /* */', '/* c */ {}', 'Комментарии в строгом JSON', 1, 1],
  ['незакрытый объект', '{"a":1', 'не закрыт объект «{» (открыт в строке 1)', 1, 7],
  ['незакрытый массив', '[1,\n2,\n3', 'не закрыт массив «[» (открыт в строке 1)', 3, 2],
  ['оборвано после двоеточия', '{"a":', 'ожидалось значение', 1, 6],
  ['оборвано после ключа', '{"a"', 'ожидалось «:»', 1, 5],
  ['не та скобка в объекте', '{"a":1]', 'Ожидалась «}», а встретилась «]»', 1, 7],
  ['не та скобка в массиве', '[1}', 'Ожидалась «]», а встретилась «}»', 1, 3],
  ['массив закрыт после запятой не той скобкой', '[1,2,}', 'а встретилась «}» — массив открыт в строке 1', 1, 6],
  ['двоеточие в массиве', '[1:2]', 'Двоеточие внутри массива', 1, 3],
  ['две запятые', '[1,,2]', 'Пропущено значение перед «,»', 1, 4],
  ['ведущая запятая в объекте', '{,"a":1}', 'Лишняя запятая', 1, 2],
  ['лишняя закрывающая', '{}}', 'Лишняя закрывающая скобка «}»', 1, 3],
  ['два корня', '{"a":1}{"b":2}', 'Лишние данные после конца JSON', 1, 8],
  ['мусорный символ', '{"a":1;}', 'Недопустимый символ «;»', 1, 7],
  ['неразрывный пробел', '{"a":\u00A01}', 'Недопустимый пробельный символ (U+00A0)', 1, 6],
  ['эмодзи вне строки', '[😀]', 'Недопустимый символ «😀»', 1, 2],
  ['ошибка на 3-й строке', '{\n  "a": 1,\n  "b": [1 2]\n}', 'Пропущена запятая', 3, 11],
  ['число вместо ключа после запятой', '{"a":1, 2:3}', 'Ключ должен быть строкой', 1, 9],
  ['пустая строка без значения', ':', 'Ожидалось значение, а встретилось «:»', 1, 1],
];

for (const [name, input, msg, line, col] of ERROR_CASES) {
  test('ошибка: ' + name, () => {
    const a = C.analyze(input);
    assert.equal(a.valid, false, 'должно быть невалидно');
    assert.ok(a.error, 'должна быть ошибка');
    assert.ok(a.error.message.includes(msg), `сообщение «${a.error.message}» должно содержать «${msg}»`);
    assert.equal(a.error.line, line, 'строка');
    assert.equal(a.error.col, col, 'столбец');
    // ошибочный JSON всё равно форматируется и подсвечивается
    const tree = C.buildTree(a);
    const html = C.renderHTML(tree, '  ').html;
    assert.ok(html.includes(' err'), 'место ошибки помечено в результате');
    // и JSON.parse с нами согласен
    assert.throws(() => JSON.parse(input));
  });
}

test('пустой ввод — не ошибка', () => {
  for (const s of ['', '   ', '\n\t\r\n']) {
    const a = C.analyze(s);
    assert.equal(a.empty, true);
    assert.equal(a.error, null);
  }
});

// ---------------------------------------------------------------------------
// 2. Форматирование корректного JSON
// ---------------------------------------------------------------------------
const VALID = [
  '{}', '[]', '0', '-0.5e-10', '"строка"', 'true', 'null',
  '{"a":1,"b":[1,2,{"c":null}],"d":{},"e":[],"f":"x"}',
  '[[[[[]]]],{"a":{"b":{"c":[1,{"d":false}]}}}]',
  '{"имя":"Иван","город":"Москва","теги":["a","b"],"возраст":30}',
  '[1,-2,3.25,4e10,-5E-3,0]',
  '{"emoji":"😀","esc":"\\n\\t\\\\\\"","u":"\\u0041"}',
  ' \n {"spaced" : [ 1 , 2 ] } \n ',
];

test('форматирование совпадает с JSON.stringify(…, null, 2)', () => {
  for (const s of VALID) {
    const a = C.analyze(s);
    assert.ok(a.valid, s);
    const out = fmt(s);
    // escape-последовательности мы сохраняем как есть, поэтому сравниваем по смыслу
    assert.deepEqual(JSON.parse(out), JSON.parse(s));
    // числа сохраняются в исходной записи (-0.5e-10 не превращается в -5e-11)
    if (!/\\|\d[eE]/.test(s)) assert.equal(out, JSON.stringify(JSON.parse(s), null, 2), s);
  }
});

test('отступ 4 пробела и табуляция', () => {
  const s = '{"a":[1,{"b":2}]}';
  assert.equal(fmt(s, '    '), JSON.stringify(JSON.parse(s), null, 4));
  assert.equal(fmt(s, '\t'), JSON.stringify(JSON.parse(s), null, '\t'));
});

test('форматирование идемпотентно', () => {
  for (const s of VALID) {
    const once = fmt(s);
    assert.equal(fmt(once), once);
  }
});

test('компактный вид', () => {
  for (const s of VALID) {
    const m = C.minify(C.analyze(s));
    assert.deepEqual(JSON.parse(m), JSON.parse(s));
    if (!/\\|\d[eE]/.test(s)) assert.equal(m, JSON.stringify(JSON.parse(s)));
  }
});

test('большие числа сохраняются точно', () => {
  const s = '{"id":12345678901234567890,"price":0.10000000000000000555,"small":42}';
  assert.equal(C.minify(C.analyze(s)), s);
  assert.ok(fmt(s).includes('12345678901234567890'));
  const tree = C.buildTree(C.analyze(s));
  assert.equal(tree.bigCount, 2);
  assert.equal(C.isBigNumber('9007199254740991'), false);
  assert.equal(C.isBigNumber('9007199254740992'), true);
  assert.equal(C.isBigNumber('-12345678901234567890'), true);
  assert.equal(C.isBigNumber('1.5'), false);
  assert.equal(C.isBigNumber('1.000000000000000000'), false);
});

// ---------------------------------------------------------------------------
// 3. Сворачивание: структура блоков, уровни, подписи
// ---------------------------------------------------------------------------
test('блоки, глубина и подписи для свёрнутых узлов', () => {
  const s = '{"a":[1,2,3],"b":{"c":{"d":1}},"e":{}}';
  const tree = C.buildTree(C.analyze(s));
  assert.equal(tree.maxDepth, 3);
  assert.equal(tree.blocks.length, 4); // корень, a, b, c ("e":{} пустой — без блока)
  const byDepth = tree.blocks.map((b) => b.depth);
  assert.deepEqual(byDepth, [1, 2, 2, 3]);
  assert.equal(tree.blocks[0].items, 3);
  assert.equal(tree.blocks[1].items, 3);
  const html = C.renderHTML(tree, '  ', new Set(['0.0'])).html;
  assert.ok(html.includes('3 ключа'));
  assert.ok(html.includes('3 элемента'));
  assert.ok(html.includes('class="blk c" data-d="2" data-p="0.0"'), 'свёрнутый блок помечен классом c');
  assert.equal((html.match(/class="tg"/g) || []).length, 4, 'у каждого блока своя кнопка +/−');
});

test('русские окончания', () => {
  const p = (n) => C.plural(n, 'ключ', 'ключа', 'ключей');
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 101, 111].map(p),
    ['ключ', 'ключа', 'ключей', 'ключей', 'ключей', 'ключ', 'ключа', 'ключей', 'ключ', 'ключей']);
});

// ---------------------------------------------------------------------------
// 4. Пути к узлам
// ---------------------------------------------------------------------------
test('пути строк в формате $.a.b[0]', () => {
  const s = '{"data":{"users":[{"id":1,"full name":"A"},{"id":2}]},"n":5}';
  const html = C.renderHTML(C.buildTree(C.analyze(s)), '  ').html;
  for (const p of ['$', '$.data', '$.data.users', '$.data.users[0]', '$.data.users[0].id',
    '$.data.users[0]["full name"]', '$.data.users[1].id', '$.n']) {
    assert.ok(html.includes('data-path="' + p.replace(/"/g, '&quot;') + '"'), 'нет пути ' + p);
  }
});

test('разбор введённого пути', () => {
  assert.deepEqual(C.pathCandidates('data.users[0].id'), ['$.data.users[0].id']);
  assert.deepEqual(C.pathCandidates('$.a["b c"]'), ['$.a["b c"]']);
  assert.deepEqual(C.pathCandidates("a['x.y']"), ['$.a["x.y"]']);
  assert.deepEqual(C.pathCandidates('items.3'), ['$.items[3]', '$.items["3"]']);
  assert.deepEqual(C.pathCandidates('$'), ['$']);
});

// ---------------------------------------------------------------------------
// 5. Режим JSONC и преобразование ключей
// ---------------------------------------------------------------------------
test('JSONC: комментарии и хвостовые запятые допустимы', () => {
  const s = '// настройки\n{\n  "a": 1, // первый\n  /* блок */ "b": [1, 2,],\n}';
  assert.equal(C.analyze(s).valid, false);
  const a = C.analyze(s, { lenient: true });
  assert.equal(a.valid, true, a.error && a.error.message);
  const out = fmt(s, '  ', { lenient: true });
  assert.ok(out.includes('// первый'), 'комментарий сохранён в результате');
  assert.ok(out.startsWith('// настройки\n{'));
  assert.ok(/"a": 1, \/\/ первый/.test(out), 'комментарий остаётся на своей строке');
  assert.ok(!C.minify(a).includes('//'), 'компактный вид без комментариев');
  assert.equal(C.analyze('// только комментарий', { lenient: true }).empty, true);
});

test('camelCase и snake_case', () => {
  const k = C.convertKeyName;
  assert.equal(k('user_id', 'camel'), 'userId');
  assert.equal(k('USER_ID', 'camel'), 'userId');
  assert.equal(k('first-name', 'camel'), 'firstName');
  assert.equal(k('userId', 'snake'), 'user_id');
  assert.equal(k('HTTPServerError', 'snake'), 'http_server_error');
  assert.equal(k('_private_field', 'camel'), '_privateField');
  assert.equal(k('имяПользователя', 'snake'), 'имя_пользователя');
  const s = '{"user_id":1,"nested":{"first_name":"A"},"list":["not_a_key"]}';
  const out = C.minify(C.analyze(s), { keyCase: 'camel' });
  assert.equal(out, '{"userId":1,"nested":{"firstName":"A"},"list":["not_a_key"]}');
});

// ---------------------------------------------------------------------------
// 6. Защита от глубокой вложенности
// ---------------------------------------------------------------------------
test('JSON-бомба из 10 000 скобок не роняет парсер', () => {
  const bomb = '['.repeat(10000) + ']'.repeat(10000);
  const a = C.analyze(bomb);
  assert.equal(a.valid, false);
  assert.ok(a.error.message.includes('глубокая вложенность'));
  const r = C.repair(bomb);
  JSON.parse(r.text);
  const ok = '['.repeat(1500) + ']'.repeat(1500);
  assert.equal(C.analyze(ok).valid, true);
  assert.ok(C.renderHTML(C.buildTree(C.analyze(ok)), ' ').lines > 0);
});

// ---------------------------------------------------------------------------
// 7. Автоисправление
// ---------------------------------------------------------------------------
const REPAIR_CASES = [
  ['хвостовые запятые', '{"a":1,"b":[1,2,],}', { a: 1, b: [1, 2] }],
  ['JS-объект', "{a:1, b:'hi', c:True, d:None}", { a: 1, b: 'hi', c: true, d: null }],
  ['комментарии', '// cfg\n{"x": 1, /* c */ "y": 2}', { x: 1, y: 2 }],
  ['оборванный ответ нейросети в ```json', 'Вот ответ:\n```json\n{"name": "Иван", "items": [1, 2, {"z": "hel', { name: 'Иван', items: [1, 2, { z: 'hel' }] }],
  ['закрытая обёртка ```', '```json\n{"ok": true}\n```', { ok: true }],
  ['пропущенные запятые', '{"a":1 "b":2}', { a: 1, b: 2 }],
  ['пропущенные двоеточия и значения', '{"a" 1, "b"}', { a: 1, b: null }],
  ['числа', '{"a":01,"b":.5,"c":+3,"d":0x1F,"e":1.,"f":NaN}', { a: 1, b: 0.5, c: 3, d: 31, e: 1, f: null }],
  ['несколько корней', '{"a":1}{"b":2}', [{ a: 1 }, { b: 2 }]],
  ['не та скобка', '{"a": [1, 2}', { a: [1, 2] }],
  ['перевод строки в строке', '{"s":"line1\nline2"}', { s: 'line1\nline2' }],
  ['незакрытая строка посреди документа', '{"a": "x,\n  "b": 2\n}', { a: 'x,', b: 2 }],
  ['типографские кавычки', '{"a": “text”}', { a: 'text' }],
  ['двойные кавычки внутри одинарных', "{'q': 'say \"hi\"'}", { q: 'say "hi"' }],
  ['плохой escape', '{"p":"C:\\dir"}', { p: 'C:\\dir' }],
  ['текст после JSON', '{"a":1} надеюсь, помог', { a: 1 }],
];
for (const [name, input, expected] of REPAIR_CASES) {
  test('исправление: ' + name, () => {
    const r = C.repair(input);
    assert.deepEqual(JSON.parse(r.text), expected, r.text);
    assert.ok(r.changes.length > 0, 'описаны изменения');
  });
}
test('исправление не меняет корректный JSON по смыслу', () => {
  for (const s of VALID) {
    const r = C.repair(s);
    assert.deepEqual(JSON.parse(r.text), JSON.parse(s));
    assert.equal(r.changes.length, 0, s);
  }
});

// ---------------------------------------------------------------------------
// 8. Фаззинг: сверка с JSON.parse на тысячах испорченных документов
// ---------------------------------------------------------------------------
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
function genValue(r, depth) {
  const k = r();
  if (depth > 4 || k < 0.35) {
    const c = r();
    if (c < 0.25) return Math.floor(r() * 2000 - 1000);
    if (c < 0.4) return +(r() * 100).toFixed(3);
    if (c < 0.7) return ['', 'abc', 'Привет', 'tab\tq"uote\\', 'emoji😀', 'line\nbreak'][Math.floor(r() * 6)];
    if (c < 0.85) return r() < 0.5;
    return null;
  }
  if (k < 0.65) {
    const n = Math.floor(r() * 4);
    const a = [];
    for (let i = 0; i < n; i++) a.push(genValue(r, depth + 1));
    return a;
  }
  const n = Math.floor(r() * 4);
  const o = {};
  for (let i = 0; i < n; i++) o[['a', 'b', 'ключ', 'x y', 'id'][Math.floor(r() * 5)] + i] = genValue(r, depth + 1);
  return o;
}
const NOISE = ['{', '}', '[', ']', ':', ',', '"', "'", ' ', '\n', '\t', '0', '1', '-', '.', 'e', '+', 't', 'n', 'x', '\\', '/', '*', 'u', 'é', '\u00A0'];
function mutate(r, s) {
  const ops = 1 + Math.floor(r() * 3);
  for (let k = 0; k < ops; k++) {
    const i = Math.floor(r() * (s.length + 1));
    const op = r();
    if (op < 0.35 && s.length) s = s.slice(0, i) + s.slice(i + 1);
    else if (op < 0.7) s = s.slice(0, i) + NOISE[Math.floor(r() * NOISE.length)] + s.slice(i);
    else if (op < 0.85 && s.length > 2) { const j = Math.floor(r() * s.length); s = s.slice(0, i) + s[j] + s.slice(i); }
    else s = s.slice(0, i);
  }
  return s;
}
function jsonParseOk(s) { try { JSON.parse(s); return true; } catch (e) { return false; } }

test('фаззинг: вердикт совпадает с JSON.parse (20 000 случаев)', () => {
  const r = rng(12345);
  let mismatches = [], invalidCount = 0;
  for (let n = 0; n < 20000; n++) {
    const v = genValue(r, 0);
    const pretty = r() < 0.5;
    let s = JSON.stringify(v, null, pretty ? 2 : undefined);
    if (r() < 0.85) s = mutate(r, s);
    const a = C.analyze(s);
    const ours = a.valid || (a.empty && false);
    const theirs = jsonParseOk(s);
    if (!theirs) invalidCount++;
    if (ours !== theirs && !(a.empty && !theirs)) mismatches.push(s);
    if (a.error) {
      assert.ok(a.error.start >= 0 && a.error.start <= s.length, 'позиция ошибки в пределах текста');
      assert.ok(a.error.line >= 1 && a.error.col >= 1);
    }
  }
  assert.equal(mismatches.length, 0, 'расхождения: ' + JSON.stringify(mismatches.slice(0, 5)));
  assert.ok(invalidCount > 8000, 'среди случаев много невалидных: ' + invalidCount);
});

test('фаззинг: форматтер не падает и не теряет токены', () => {
  const r = rng(777);
  for (let n = 0; n < 5000; n++) {
    let s = mutate(r, JSON.stringify(genValue(r, 0)));
    if (r() < 0.2) s = Array.from({ length: Math.floor(r() * 40) }, () => NOISE[Math.floor(r() * NOISE.length)]).join('');
    const a = C.analyze(s);
    const tree = C.buildTree(a);
    const text = C.treeToText(tree, '  ');
    C.renderHTML(tree, '  ', new Set(['0', '0.1']));
    C.renderCompactHTML(a);
    const fragile = a.tokens.some((t) => t.cls === 's' || t.type === 'comment');
    if (!fragile) {
      const raws = (x) => C.tokenize(x).map((t) => x.slice(t.start, t.end)).join('\u0001');
      assert.equal(raws(text), raws(s), 'форматирование изменило токены: ' + JSON.stringify(s));
    }
  }
});

test('фаззинг: «Исправить» всегда даёт корректный JSON', () => {
  const r = rng(4242);
  for (let n = 0; n < 10000; n++) {
    let s = mutate(r, JSON.stringify(genValue(r, 0), null, r() < 0.5 ? 2 : undefined));
    if (r() < 0.15) s = Array.from({ length: Math.floor(r() * 60) }, () => NOISE[Math.floor(r() * NOISE.length)]).join('');
    const out = C.repair(s).text;
    if (out === '') continue;
    assert.ok(jsonParseOk(out), 'не исправилось: ' + JSON.stringify(s) + ' → ' + out);
    assert.equal(C.analyze(out).valid, true);
  }
});

// ---------------------------------------------------------------------------
// 9. Производительность
// ---------------------------------------------------------------------------
test('документ ~5 МБ обрабатывается за разумное время', () => {
  const r = rng(99);
  const arr = [];
  for (let i = 0; i < 20000; i++) arr.push({ id: i, name: 'Item ' + i, tags: ['a', 'b', 'c'], nested: { x: r(), y: [1, 2, 3], ok: true } });
  const s = JSON.stringify(arr);
  const t0 = Date.now();
  const a = C.analyze(s);
  const tree = C.buildTree(a);
  const html = C.renderHTML(tree, '  ').html;
  const ms = Date.now() - t0;
  assert.ok(a.valid);
  assert.ok(html.length > s.length);
  console.log(`    ${(s.length / 1048576).toFixed(1)} МБ, ${tree.blocks.length} блоков: ${ms} мс`);
  assert.ok(ms < 8000, 'слишком медленно: ' + ms + ' мс');
});

// ---------------------------------------------------------------------------
// 10. Переводы
// ---------------------------------------------------------------------------
test('во всех языках есть все ключи, плейсхолдеры совпадают', () => {
  const en = I.dict.en;
  const ph = (v) => {
    const s = typeof v === 'object' ? Object.values(v).join(' ') : v;
    return [...new Set((s.match(/\{(\w+)\}/g) || []).filter((x) => /^\{[a-zA-Z]+\}$/.test(x)))].sort().join(',');
  };
  assert.equal(I.LANGS.length, 12);
  for (const [code] of I.LANGS) {
    const d = I.dict[code];
    assert.ok(d, 'нет словаря ' + code);
    for (const key of Object.keys(en)) {
      assert.ok(d[key] != null, `${code}: нет ключа ${key}`);
      if (typeof en[key] === 'object') assert.ok(d[key].other, `${code}: у ${key} нет формы other`);
      // в шаблонах из JSON-примеров ({"name":…}) фигурные скобки не плейсхолдеры — сравниваем только {word}
      if (key !== 'left.placeholder') assert.equal(ph(d[key]), ph(en[key]), `${code}: плейсхолдеры ${key}`);
    }
    for (const key of Object.keys(d)) assert.ok(en[key] != null, `${code}: лишний ключ ${key}`);
  }
});

test('каждое сообщение ядра переведено (нет «сырых» ключей)', () => {
  const bad = ['{"a":1,}', '[1 2]', "{'a':1}", '{"a"', '[01]', '{"x":tru}', '// c\n{}', '[1:2]', '{}}', '"\\q"', '[\u00A0]'];
  for (const [code] of I.LANGS) {
    I.setLang(code);
    for (const s of bad) {
      const m = C.analyze(s).error.message;
      assert.ok(!/^e\.[a-zA-Z]+$/.test(m) && !/\{\w+\}/.test(m), `${code}: ${s} → ${m}`);
    }
    const r = C.repair("{a:1,}");
    assert.ok(r.changes.every((c) => !/^r\./.test(c.msg)), code);
  }
  I.setLang('ru');
});

test('формы множественного числа', () => {
  I.setLang('ru');
  assert.equal(I.t('n.keys', { n: 1 }), '1 ключ');
  assert.equal(I.t('n.keys', { n: 3 }), '3 ключа');
  assert.equal(I.t('n.keys', { n: 25 }), '25 ключей');
  I.setLang('uk');
  assert.equal(I.t('n.items', { n: 22 }), '22 елементи');
  I.setLang('en');
  assert.equal(I.t('n.keys', { n: 1 }), '1 key');
  assert.equal(I.t('n.keys', { n: 2 }), '2 keys');
  assert.equal(C.analyze('[1 2]').error.message, 'Missing comma between array elements');
  I.setLang('ja');
  assert.equal(I.t('n.items', { n: 5 }), '5 個の要素');
  I.setLang('ru');
});

test('автоопределение языка', () => {
  assert.equal(I.detect('de'), 'de');
  const setNav = (v) => Object.defineProperty(globalThis, 'navigator', { value: v, configurable: true, writable: true });
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  setNav({ languages: ['pt-BR', 'en-US'] });
  assert.equal(I.detect('auto'), 'pt');
  setNav({ languages: ['sw-KE'] });
  assert.equal(I.detect('auto'), 'en');
  globalThis.__nativeLang = 'zh-Hans-CN';
  assert.equal(I.detect('auto'), 'zh');
  delete globalThis.__nativeLang;
  if (saved) Object.defineProperty(globalThis, 'navigator', saved); else delete globalThis.navigator;
});

test('очень длинное значение на экране обрезается, а копируется целиком', () => {
  const blob = 'x'.repeat(50000);
  const text = JSON.stringify({ blob, after: 'конец' });
  const a = C.analyze(text, {});
  const tree = C.buildTree(a, {});
  const r = C.renderHTML(tree, '  ', new Set(), null, null);
  assert.ok(r.html.length < 20000, 'html ' + r.html.length);
  assert.ok(r.html.includes('class="clip"'));
  assert.ok(r.html.includes('after'), 'соседние строки на месте');
  assert.strictEqual(JSON.parse(C.treeToText(tree, '  ')).blob.length, 50000);
  assert.ok(C.renderCompactHTML(a, {}).length < 20000);
});

test('очень глубокие блоки рисуются без лишней вложенности DOM', () => {
  const text = '['.repeat(1500) + '"дно"' + ']'.repeat(1500);
  const tree = C.buildTree(C.analyze(text, {}), {});
  const html = C.renderHTML(tree, '  ', new Set(), null, null).html;
  const blocks = (html.match(/class="blk/g) || []).length;
  assert.equal(blocks, C.FOLD_MAX);
  assert.ok(html.includes('дно'));
  assert.equal((html.match(/class="ln/g) || []).length, 3001);
});

test('числа за пределами double помечаются', () => {
  assert.equal(C.isBigNumber('1e-400'), true);
  assert.equal(C.isBigNumber('1.7976931348623157e309'), true);
  assert.equal(C.isBigNumber('-0'), false);
  assert.equal(C.isBigNumber('0.0e5'), false);
  assert.equal(C.isBigNumber('-0.5e-10'), false);
});
