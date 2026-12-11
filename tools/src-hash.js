#!/usr/bin/env node
// Отпечаток исходников одной оболочки: SHA-256 по файлам, из которых она собирается.
// Нужен, чтобы программа предлагала обновление, только когда в новом релизе
// изменилось что-то для её системы (правка README или Windows-оболочки не тревожит Мак).
//
//   node tools/src-hash.js macos   — Resources/, Sources/, Info.plist, install.sh
//   node tools/src-hash.js tauri   — Resources/, src-tauri/ (Windows и Linux)
//
// Список файлов берётся из git (без сборочных папок). Символы \r выбрасываются,
// чтобы отпечаток не зависел от перевода строк при checkout на Windows.
'use strict';
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SETS = {
  macos: ['Resources', 'Sources', 'Info.plist', 'install.sh'],
  tauri: ['Resources', 'src-tauri'],
};

function sourceHash(kind, root) {
  const paths = SETS[kind];
  if (!paths) throw new Error('unknown kind: ' + kind);
  root = root || path.join(__dirname, '..');
  const out = execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: root });
  const files = out.toString('utf8').split('\0').filter(Boolean).sort();
  if (!files.length) throw new Error('no files for ' + kind);
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const data = fs.readFileSync(path.join(root, f)).filter((b) => b !== 13);
    h.update(f + '\0');
    h.update(data);
    h.update('\0');
  }
  return h.digest('hex').slice(0, 32);
}

module.exports = { sourceHash, SETS };

if (require.main === module) {
  const kind = process.argv[2];
  if (kind === 'json') {
    // файл platforms.json для релиза
    const tauri = sourceHash('tauri');
    process.stdout.write(JSON.stringify({ macos: sourceHash('macos'), windows: tauri, linux: tauri }, null, 2) + '\n');
  } else {
    process.stdout.write(sourceHash(kind) + '\n');
  }
}
