# JSON Parser: for developers

[← README](README.en.md) · [Русский](DEVELOPMENT.md)

## Building on macOS

You need the Xcode command line tools - once: `xcode-select --install`. Then:

```bash
git clone https://github.com/hudich/JSON-Parser.git
cd JSON-Parser
bash install.sh
```

The script builds the app for your CPU, installs it into Applications and registers it with Spotlight. `bash install.sh --build` only builds; `UNIVERSAL=1` builds for Apple Silicon and Intel at once.

## Building on Windows and Linux

You need [Rust](https://rustup.rs) and Node.js, plus WebKitGTK 4.1 packages on Linux (see [Tauri prerequisites](https://tauri.app/start/prerequisites/)). Then:

```bash
npx @tauri-apps/cli@2 build
```

## How it works

The UI is a dependency-free web page. On macOS it lives in a native Swift + WKWebView window; on Windows and Linux in a [Tauri 2](https://tauri.app) shell using the system engine (WebView2 / WebKitGTK). Both shells talk to the page with the same protocol. The parser doesn't use `JSON.parse`: that's how it keeps numbers exactly as written, pinpoints errors and formats even broken text.

```
Resources/                 UI — shared by all systems
  core.js                  core: lexer, validator, error-tolerant formatter, fixer, search, paths
  i18n.js                  translations for 12 languages
  history.js               history storage (via the shell; IndexedDB in a browser)
  app.js, index.html, style.css
Sources/JSONParser.swift   macOS shell: window, menus, clipboard, files, history, updates
src-tauri/                 Windows and Linux shell on Tauri 2 (Rust)
install.sh                 build and install on macOS
tests/core.test.js         core unit tests
tests/e2e_test.py          UI tests in Chrome (Playwright)
```

For debugging you can open the UI directly in a browser: `Resources/index.html`.

## Tests

```bash
node --test tests/core.test.js tests/tools.test.js
pip install playwright && python3 tests/e2e_test.py
```

- **89 unit tests** of the core and 4 source fingerprint tests: a catalog of 48 syntax errors checking message, line and column; a cross-check against `JSON.parse` on 20,000 randomly corrupted documents; Fix always produces valid JSON on 10,000 garbage inputs; paths, big numbers, completeness of all 12 dictionaries.
- **155 UI checks** in Chrome: folding, levels, search, errors, fixing, history, languages, themes, updates, the bridges to the macOS and Windows/Linux shells.

Both run in GitHub Actions on every push, which also builds the apps for all systems.

## Releasing

Create a release at [Releases → Draft a new release](https://github.com/hudich/JSON-Parser/releases/new) with a new tag (e.g. `v1.1.0`), or from a terminal:

```bash
git tag v1.1.0 && git push origin v1.1.0
```

GitHub Actions runs the tests, builds macOS, Windows (x64, x86, ARM64) and Linux (x86_64, ARM64 — AppImage, deb, rpm) versions with the version from the tag and attaches them to the release. Installed copies pick it up on the next update check.

### Who gets offered an update

The version number is shared by the whole project, but an update is offered only to the systems whose build actually changed. `tools/src-hash.js` computes a fingerprint (SHA-256) of the files each shell is built from:

- macOS: `Resources/`, `Sources/`, `Info.plist`, `install.sh`;
- Windows and Linux: `Resources/`, `src-tauri/`.

CI embeds the fingerprint into the built app and attaches `platforms.json` with all fingerprints to the release. If the release fingerprint for the app's system matches its own, the app treats itself as up to date. Edits to the README, tests or workflow bother nobody, edits to the Swift shell only the Mac, edits to `Resources/` every system. Locally built copies have no fingerprint and compare version numbers only.

## Core roadmap

Ideas borrowed from [buger/jsonparser](https://github.com/buger/jsonparser) and [json-parser/json-parser](https://github.com/json-parser/json-parser). To be done after measuring on files of hundreds of MB, covered by the unit tests.

- **Non-recursive validation.** Move the validator from recursive descent to an explicit stack. This removes the risk of stack overflow, and the nesting limit (2000 now) becomes a plain setting.
- **Compact tokens.** Keep tokens in typed arrays (`Int32Array` for positions, `Uint8Array` for types) instead of one JS object per token: several times less memory and faster on large files.

