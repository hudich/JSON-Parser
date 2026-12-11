// Ставит номер версии в src-tauri/tauri.conf.json (вызывается в CI для тегов v*)
const fs = require('fs');
const path = require('path');
const version = (process.argv[2] || '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+/.test(version)) { console.error('Неверная версия: ' + version); process.exit(1); }
const file = path.join(__dirname, '..', 'src-tauri', 'tauri.conf.json');
const conf = JSON.parse(fs.readFileSync(file, 'utf8'));
conf.version = version;
fs.writeFileSync(file, JSON.stringify(conf, null, 2) + '\n');
console.log('tauri.conf.json → ' + version);
