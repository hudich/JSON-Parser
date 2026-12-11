# JSON Parser: для разработчиков

[← README](README.md) · [English](DEVELOPMENT.en.md)

## Сборка на macOS

Нужны инструменты командной строки Xcode - один раз: `xcode-select --install`. Затем:

```bash
git clone https://github.com/hudich/JSON-Parser.git
cd JSON-Parser
bash install.sh
```

Скрипт соберёт программу под ваш процессор, установит её в «Программы» и зарегистрирует в Spotlight. `bash install.sh --build` только собирает, `UNIVERSAL=1` собирает для Apple Silicon и Intel сразу.

## Сборка на Windows и Linux

Нужны [Rust](https://rustup.rs) и Node.js, на Linux ещё пакеты WebKitGTK 4.1 (см. [требования Tauri](https://tauri.app/start/prerequisites/)). Затем:

```bash
npx @tauri-apps/cli@2 build
```

## Как это устроено

Интерфейс — обычная веб-страница без зависимостей. На macOS она живёт в нативном окне на Swift + WKWebView, на Windows и Linux — в оболочке на [Tauri 2](https://tauri.app) с системным движком (WebView2 / WebKitGTK). Обе оболочки говорят со страницей по одному протоколу. Свой парсер не использует `JSON.parse`: так он сохраняет исходную запись чисел, точно указывает место ошибки и умеет форматировать даже сломанный текст.

```
Resources/                 интерфейс — общий для всех систем
  core.js                  ядро: лексер, валидатор, терпимый к ошибкам форматтер, исправление, поиск, пути
  i18n.js                  переводы на 12 языков
  history.js               хранилище истории (через оболочку; в браузере — IndexedDB)
  app.js, index.html, style.css
Sources/JSONParser.swift   оболочка macOS: окно, меню, буфер обмена, файлы, история, обновления
src-tauri/                 оболочка Windows и Linux на Tauri 2 (Rust)
install.sh                 сборка и установка на macOS
tests/core.test.js         модульные тесты ядра
tests/e2e_test.py          функциональные тесты интерфейса в Chrome (Playwright)
```

Для отладки интерфейс можно открыть прямо в браузере: `Resources/index.html`.

## Тесты

```bash
node --test tests/core.test.js
pip install playwright && python3 tests/e2e_test.py
```

- **86 модульных тестов**: каталог из 48 синтаксических ошибок с проверкой сообщения, строки и столбца; сверка с `JSON.parse` на 20 000 случайно испорченных документов; «Исправить» на 10 000 мусорных входах всегда даёт корректный JSON; пути, большие числа, полнота всех 12 словарей.
- **155 функциональных проверок** интерфейса в Chrome: сворачивание, уровни, поиск, ошибки, исправление, история, языки, темы, обновления, мосты к оболочкам macOS и Windows/Linux.

Оба набора запускаются в GitHub Actions при каждом пуше; там же собираются версии для всех систем.

## Выпуск новой версии

Создайте релиз на странице [Releases → Draft a new release](https://github.com/hudich/JSON-Parser/releases/new) с новым тегом (например, `v1.1.0`) или из терминала:

```bash
git tag v1.1.0 && git push origin v1.1.0
```

GitHub Actions прогонит тесты, соберёт версии для macOS, Windows (x64, x86, ARM64) и Linux (x86_64, ARM64 — AppImage, deb, rpm) с номером из тега и прикрепит их к релизу. Установленные копии увидят его при следующей проверке обновлений.
