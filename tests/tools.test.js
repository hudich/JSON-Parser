// Тесты вспомогательных скриптов сборки.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { sourceHash } = require('../tools/src-hash.js');

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srchash-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  git('add', '-A');
  return dir;
}

const base = {
  'Resources/app.js': 'a();\nb();\n',
  'Sources/JSONParser.swift': 'let x = 1\n',
  'Info.plist': '<plist/>\n',
  'install.sh': 'echo\n',
  'src-tauri/src/main.rs': 'fn main() {}\n',
  'README.md': 'readme\n',
  'tests/x.test.js': 'test\n',
};

test('отпечаток: одинаковые файлы — одинаковый отпечаток, CRLF не влияет', () => {
  const a = repo(base);
  const b = repo({ ...base, 'Resources/app.js': 'a();\r\nb();\r\n' });
  assert.strictEqual(sourceHash('macos', a), sourceHash('macos', b));
  assert.strictEqual(sourceHash('tauri', a), sourceHash('tauri', b));
  assert.match(sourceHash('macos', a), /^[0-9a-f]{32}$/);
});

test('отпечаток: README и тесты не влияют ни на одну платформу', () => {
  const a = repo(base);
  const b = repo({ ...base, 'README.md': 'другой текст\n', 'tests/x.test.js': 'другой тест\n' });
  assert.strictEqual(sourceHash('macos', a), sourceHash('macos', b));
  assert.strictEqual(sourceHash('tauri', a), sourceHash('tauri', b));
});

test('отпечаток: правка оболочки меняет только свою платформу', () => {
  const a = repo(base);
  const mac = repo({ ...base, 'Sources/JSONParser.swift': 'let x = 2\n' });
  const win = repo({ ...base, 'src-tauri/src/main.rs': 'fn main() { }\n' });
  assert.notStrictEqual(sourceHash('macos', a), sourceHash('macos', mac));
  assert.strictEqual(sourceHash('tauri', a), sourceHash('tauri', mac));
  assert.strictEqual(sourceHash('macos', a), sourceHash('macos', win));
  assert.notStrictEqual(sourceHash('tauri', a), sourceHash('tauri', win));
});

test('отпечаток: правка общего интерфейса меняет все платформы', () => {
  const a = repo(base);
  const b = repo({ ...base, 'Resources/app.js': 'a();\nc();\n' });
  assert.notStrictEqual(sourceHash('macos', a), sourceHash('macos', b));
  assert.notStrictEqual(sourceHash('tauri', a), sourceHash('tauri', b));
});
