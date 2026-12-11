<p align="center"><img src="docs/icon.png" width="128" alt="JSON Parser"></p>

<h1 align="center">JSON Parser</h1>

<p align="center">
  A local JSON viewer, formatter and fixer for macOS.<br>
  Paste text on the left — get a formatted, highlighted, collapsible version on the right, with errors you can actually understand.<br>
  Everything runs on your machine; nothing is sent anywhere.
</p>

<p align="center">
  <a href="https://github.com/hudich/JSON-Parser/releases/latest"><img src="https://img.shields.io/github/v/release/hudich/JSON-Parser" alt="Latest release"></a>
  <a href="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml"><img src="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml/badge.svg" alt="Build and tests"></a>
  <img src="https://img.shields.io/badge/macOS-11%2B-black?logo=apple" alt="macOS 11+">
  <img src="https://img.shields.io/badge/Apple%20Silicon%20%2B%20Intel-universal-blue" alt="Universal">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/hudich/JSON-Parser" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">Русский</a> · <b>English</b></p>

<p align="center"><img src="docs/screenshot-en.png" alt="JSON Parser: session history, source text and formatted result"></p>

## Why

Online formatters are handy, but you don't want to paste production API responses, exports with personal data or configs with secrets into a random website. JSON Parser is just as quick, but it's a real app: it lives in Applications, shows up in Spotlight, opens files from Finder and keeps its history on your disk.

## Features

### Formatting and viewing
- **Instant result** — minified JSON becomes readable with 2 or 4 spaces or tabs; there's also a Compact mode.
- **Folding** — −/+ buttons on every object and array (⌥-click folds nested ones too), fold by level with `⌘[` / `⌘]`, Expand all. Collapsed nodes show how many keys or items they contain.
- **Paths** — click a line to see its path like `$.data.users[0].id`; click the path to copy it. The “Go to path” field (`⌘L`) expands the right nodes and scrolls to the line.
- **Large files** — rendered lazily: documents over 20,000 lines open collapsed, node contents are built when expanded. A 60,000-line file expands fully in about a second.
- **Big numbers stay exact** — numbers never go through `double`, so `12345678901234567890` is kept as is (such numbers are underlined). This matters for IDs and money.
- **camelCase ↔ snake_case** — rename keys in the result with one switch.

### Errors you understand at a glance

Instead of `SyntaxError at position 8492` you get “Line 5, column 19: Missing comma between array elements”. The error is highlighted both in the source and in the result, and “Show” selects it in the editor. There are specific hints for common cases: trailing commas, single quotes, Python's `True`/`None`, typos like `tru`, comments, non-breaking spaces, unclosed brackets with the line where they were opened.

### ✦ Fix

One button repairs broken JSON: trailing and missing commas, single and typographic quotes, unquoted keys, comments, unclosed brackets and strings, `NaN`, leading zeros, ```` ```json ```` wrappers and surrounding text. Especially handy for LLM output cut off mid-way. After fixing, it tells you exactly what was changed.

### More
- **JSONC mode** — `//` and `/* */` comments and trailing commas are allowed (like `tsconfig.json` and VS Code's `settings.json`).
- **Session history** — every pasted JSON or opened file is saved as a session. The list shows a badge (OBJ / ARR / ERR / JSONC), the first line and the size; there's search, delete and Clear all. Stored in `~/Library/Application Support/JSON Parser/History`, so 100 MB files are fine.
- **12 languages** — English, Русский, Українська, 中文, 日本語, 한국어, Deutsch, Français, Español, Português, Italiano, Türkçe: UI, error messages and macOS menus. The system language is used by default; you can switch manually.
- **Light and dark themes** — follow the system or pick one.
- **In-app updates** — once a day it checks GitHub releases and offers to update; one click downloads the new version, replaces the app and relaunches it.
- **“JSON bomb” protection** — nesting deeper than 2000 levels produces a clear error instead of a hang.
- Open files with the button, `⌘O`, drag and drop, Finder's “Open With” → JSON Parser, or by dropping them on the Dock icon.

<p align="center"><img src="docs/screenshot-dark.png" alt="Dark theme, folding by level"></p>

## Installation

### Build from source (recommended)

You need the Xcode command line tools — once:

```bash
xcode-select --install
```

Then:

```bash
git clone https://github.com/hudich/JSON-Parser.git
cd JSON-Parser
bash install.sh
```

The script builds the app for your CPU, installs it into Applications and registers it with Spotlight — then find it with `⌘Space` → “JSON Parser”. New versions are offered by the app itself.

### Prebuilt app

Download [`JSON-Parser-macOS.zip`](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-macOS.zip) from the [latest release](https://github.com/hudich/JSON-Parser/releases/latest), unzip it and move it to Applications. The build isn't signed with an Apple certificate, so macOS blocks it on first launch — open it via right-click → Open, or run:

```bash
xattr -dr com.apple.quarantine "/Applications/JSON Parser.app"
```

### Uninstall

Drag the app from Applications to the Trash. History is kept separately in `~/Library/Application Support/JSON Parser` (JSON Parser menu → “Show History Folder in Finder”).

## Keyboard shortcuts

| Action | Keys |
|---|---|
| New session | `⌘N` |
| Open file | `⌘O` |
| Show or hide history | `⌘⇧H` |
| Copy result | `⌘⇧C` |
| Fix JSON | `⌘⇧R` |
| Go to path | `⌘L` |
| Collapse / expand one level | `⌘[` / `⌘]` |
| Expand all / collapse to first level | `⌘⇧]` / `⌘⇧[` |
| Select the whole result | `⌘A` outside the input |

Shortcuts work with any keyboard layout.

## How it works

The UI is a dependency-free web page wrapped in a native Swift + WKWebView window. The parser doesn't use `JSON.parse`: that's how it keeps numbers exactly as written, pinpoints errors and formats even broken text.

```
Sources/JSONParser.swift   macOS shell: window, menus, clipboard, files, on-disk history, updates
Resources/core.js          core: lexer, validator, error-tolerant formatter, fixer, paths
Resources/i18n.js          translations for 12 languages
Resources/history.js       history storage (via the shell; IndexedDB in a browser)
Resources/app.js           UI
Resources/index.html, style.css
tests/core.test.js         core unit tests
tests/e2e_test.py          UI tests in Chrome (Playwright)
install.sh                 build and install
```

For debugging you can open the UI directly in a browser: `Resources/index.html`.

## Tests

```bash
node --test tests/core.test.js
pip install playwright && python3 tests/e2e_test.py
```

- **86 unit tests**: a catalog of 48 syntax errors checking message, line and column; a cross-check against `JSON.parse` on 20,000 randomly corrupted documents; Fix always produces valid JSON on 10,000 garbage inputs; paths, big numbers, completeness of all 12 dictionaries.
- **134 UI checks** in Chrome: folding, levels, errors, fixing, history, languages, themes, the update flow.

Both run in GitHub Actions on every push, which also builds a universal app for Apple Silicon and Intel.

## Releasing

```bash
git tag v1.0.1 && git push origin v1.0.1
```

GitHub Actions runs the tests, builds the app with the version from the tag and publishes a release with `JSON-Parser-macOS.zip`. Installed copies pick it up on the next update check.

## Roadmap

- Windows 10/11 version (the web part is already WebView2-compatible);
- Arabic and other right-to-left languages.

## License

[MIT](LICENSE) © 2026 Aleksey Hudič
