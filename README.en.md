<p align="center"><img src="docs/icon.png" width="128" alt="JSON Parser"></p>

<h1 align="center">JSON Parser</h1>

<p align="center">
  A local JSON viewer, formatter and fixer for macOS, Windows and Linux.<br>
  Paste text on the left — get a formatted, highlighted, collapsible, searchable version on the right, with errors you can actually understand.<br>
  Everything runs on your machine; nothing is sent anywhere.
</p>

<p align="center">
  <a href="https://github.com/hudich/JSON-Parser/releases/latest"><img src="https://img.shields.io/github/v/release/hudich/JSON-Parser" alt="Latest release"></a>
  <a href="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml"><img src="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml/badge.svg" alt="Build and tests"></a>
  <img src="https://img.shields.io/badge/macOS-11%2B-black?logo=apple" alt="macOS 11+">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows" alt="Windows 10/11">
  <img src="https://img.shields.io/badge/Linux-AppImage%20%7C%20deb%20%7C%20rpm-FCC624?logo=linux&logoColor=black" alt="Linux">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/hudich/JSON-Parser" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">Русский</a> · <b>English</b></p>

<p align="center"><img src="docs/screenshot-en.png" alt="JSON Parser: session history, source text and result with search matches highlighted"></p>

## Download

| System | File |
|---|---|
| macOS 11+ (Apple Silicon and Intel) | [JSON-Parser-macOS.zip](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-macOS.zip) |
| Windows 10 / 11 — x64 (most PCs) | [JSON-Parser-Windows-x64-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x64-setup.exe) |
| Windows 10 / 11 — ARM64 (Surface, Snapdragon) | [JSON-Parser-Windows-arm64-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-arm64-setup.exe) |
| Windows 10 — 32-bit | [JSON-Parser-Windows-x86-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x86-setup.exe) |
| Windows — portable, no install (zip) | [x64](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x64-portable.zip) · [ARM64](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-arm64-portable.zip) · [x86](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x86-portable.zip) |
| Linux — any distribution (AppImage) | x86_64: [JSON-Parser-Linux-x86_64.AppImage](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-x86_64.AppImage) · ARM64: [JSON-Parser-Linux-aarch64.AppImage](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-aarch64.AppImage) |
| Linux — Debian / Ubuntu / Mint (deb) | amd64: [JSON-Parser-Linux-amd64.deb](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-amd64.deb) · arm64: [JSON-Parser-Linux-arm64.deb](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-arm64.deb) |
| Linux — Fedora (rpm) | x86_64: [JSON-Parser-Linux-x86_64.rpm](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-x86_64.rpm) · aarch64: [JSON-Parser-Linux-aarch64.rpm](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-aarch64.rpm) |

All versions are on the [releases page](https://github.com/hudich/JSON-Parser/releases). Installation details are [below](#installation).

## Why

Online formatters are handy, but you don't want to paste production API responses, exports with personal data or configs with secrets into a random website. JSON Parser is just as quick, but it's a real app: it shows up in your system search (Spotlight, Start menu, app launcher), opens files and keeps its history on your disk.

## Features

### Formatting and viewing
- **Instant result** — minified JSON becomes readable with 2 or 4 spaces or tabs; there's also a Compact mode.
- **Folding** — −/+ buttons on every object and array (⌥/Alt-click folds nested ones too), fold by level, Expand all. Collapsed nodes show how many keys or items they contain.
- **Search the result** (`⌘F` / `Ctrl+F`) — matches are highlighted, a counter shows “3 of 17”, `Enter` and `Shift+Enter` move between them, collapsed nodes with matches expand automatically. Case-insensitive, and works across key and value (`"active": false`).
- **Paths** — click a line to see its path like `$.data.users[0].id`; click the path to copy it. A search query starting with `$` jumps to that path.
- **Large files** — rendered lazily: documents over 20,000 lines open collapsed, node contents are built when expanded. A 60,000-line file expands fully in about a second.
- **Big numbers stay exact** — numbers never go through `double`, so `12345678901234567890` is kept as is (such numbers are underlined). This matters for IDs and money.
- **camelCase ↔ snake_case** — rename keys in the result with one switch.

### Errors you understand at a glance

Instead of `SyntaxError at position 8492` you get “Line 5, column 19: Missing comma between array elements”. The error is highlighted both in the source and in the result, and “Show” selects it in the editor. There are specific hints for common cases: trailing commas, single quotes, Python's `True`/`None`, typos like `tru`, comments, non-breaking spaces, unclosed brackets with the line where they were opened.

### ✦ Fix

One button repairs broken JSON: trailing and missing commas, single and typographic quotes, unquoted keys, comments, unclosed brackets and strings, `NaN`, leading zeros, ```` ```json ```` wrappers and surrounding text. Especially handy for LLM output cut off mid-way. After fixing, it tells you exactly what was changed.

### More
- **JSONC mode** — `//` and `/* */` comments and trailing commas are allowed (like `tsconfig.json` and VS Code's `settings.json`).
- **Session history** — every pasted JSON or opened file is saved as a session. The list shows a badge (OBJ / ARR / ERR / JSONC), the first line and the size; there's search, delete and Clear all. Stored as files on disk, so 100 MB files are fine.
- **12 languages** — English, Русский, Українська, 中文, 日本語, 한국어, Deutsch, Français, Español, Português, Italiano, Türkçe: UI, error messages and menus. The system language is used by default; you can switch manually.
- **Light and dark themes** — follow the system or pick one.
- **Updates** — once a day the app checks GitHub releases. "Update and restart" downloads and installs the new version by itself - on macOS, Windows and the Linux AppImage. deb and rpm packages are updated from the release page.
- **“JSON bomb” protection** — nesting deeper than 2000 levels produces a clear error instead of a hang.
- Open files with the button, `⌘O` / `Ctrl+O`, drag and drop, or “Open With” in Finder / Explorer / your file manager.

<p align="center"><img src="docs/screenshot-dark.png" alt="Dark theme, folding by level"></p>

## Installation

### macOS

Download `JSON-Parser-macOS.zip`, unzip it and move "JSON Parser" to Applications. The build isn't signed with an Apple certificate, so macOS will block the first launch. Open it via right-click → Open, or run in Terminal:

```bash
xattr -dr com.apple.quarantine "/Applications/JSON Parser.app"
```

The app offers new versions by itself.

You can also build it from source on your Mac - then macOS won't block it. See [DEVELOPMENT.en.md](DEVELOPMENT.en.md#building-on-macos).

### Windows 10 / 11

Download the installer for your CPU (x64 — nearly all PCs, ARM64 — Snapdragon laptops and Surface Pro X, x86 — 32-bit Windows 10) and run it. No admin rights needed: it installs for the current user and appears in the Start menu and Windows search.

- The installer isn't signed, so SmartScreen may say “Windows protected your PC” — click “More info” → “Run anyway”.
- The app needs WebView2. It's built into Windows 11 and nearly all Windows 10 machines; if it's missing, the installer downloads it.
- The app offers new versions by itself: Help → Check for Updates, or the daily automatic check.
- Uninstall via Settings → Apps.

**The portable version** needs no installation: unzip it into any folder, a USB stick for example, and run `JSON Parser.exe`. History and settings are kept in the `data` folder next to the app, nothing is left in the system; to remove it, just delete the folder. It has no Start menu shortcut and no one-click updates: download the new version and unzip it over the old one, leaving `data` alone. If the app says WebView2 is required, install it from the link in the message (Windows 11 already has it).

### Linux

**AppImage** — a single file that runs on most distributions without installation:

```bash
chmod +x JSON-Parser-Linux-x86_64.AppImage
./JSON-Parser-Linux-x86_64.AppImage
```

**deb** (Debian, Ubuntu, Mint, …) — a small package that uses the system WebKitGTK and adds the app to your launcher:

```bash
sudo apt install ./JSON-Parser-Linux-amd64.deb
```

**rpm** (Fedora):

```bash
sudo dnf install ./JSON-Parser-Linux-x86_64.rpm
```

deb needs Ubuntu 22.04 or Debian 12 and newer, rpm needs Fedora 37 and newer. On other distributions (RHEL, Rocky, Alma, openSUSE, …) use the AppImage. For ARM64 pick the files with `aarch64` / `arm64` in the name.

### Where history is stored

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/JSON Parser/History` |
| Windows | `%APPDATA%\io.github.hudich.jsonparser\History` |
| Windows, portable | `data\History` next to `JSON Parser.exe` |
| Linux | `~/.local/share/io.github.hudich.jsonparser/History` |

Uninstalling the app keeps the history — delete it manually or with Clear all.

## Keyboard shortcuts

| Action | macOS | Windows / Linux |
|---|---|---|
| New session | `⌘N` | `Ctrl+N` |
| Open file | `⌘O` | `Ctrl+O` |
| Find in result | `⌘F` | `Ctrl+F` |
| Next / previous match | `⌘G` / `⌘⇧G` | `F3` / `Shift+F3` |
| Show or hide history | `⌘⇧H` | `Ctrl+Shift+H` |
| Copy result | `⌘⇧C` | `Ctrl+Shift+C` |
| Fix JSON | `⌘⇧R` | `Ctrl+Shift+R` |
| Collapse / expand one level | `⌘[` / `⌘]` | `Ctrl+[` / `Ctrl+]` |
| Expand all | `⌘⇧]` | `Ctrl+Shift+]` |
| Select the whole result | `⌘A` outside the input | `Ctrl+A` outside the input |
| Debug log (attach to a bug report) | `⌘⌥⇧D` | `Ctrl+Alt+Shift+D` |

Shortcuts work with any keyboard layout.

## For developers

How the app is built, how to run the tests and how to cut a release - see [DEVELOPMENT.en.md](DEVELOPMENT.en.md).

## Roadmap

- faster and leaner on files of hundreds of megabytes;
- Arabic and other right-to-left languages.

## License

[MIT](LICENSE) © 2026 Aleksey Hudič
