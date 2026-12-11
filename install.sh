#!/bin/bash
# Сборка и установка JSON Parser для macOS.
# Запуск:  bash install.sh            — собрать и установить в «Программы»
#          bash install.sh --build    — только собрать в ./build
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="JSON Parser"
EXE="JSONParser"
BUILD="build"
APP="$BUILD/$APP_NAME.app"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Этот скрипт работает только на macOS." >&2; exit 1
fi
if ! xcode-select -p >/dev/null 2>&1 || ! xcrun --find swiftc >/dev/null 2>&1; then
  echo "Нужны инструменты командной строки Xcode. Установите их командой:"
  echo "    xcode-select --install"
  echo "и запустите этот скрипт ещё раз."
  exit 1
fi

echo "→ Компилирую…"
rm -rf "$BUILD"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
compile() { # $1 — архитектура
  xcrun swiftc -O -parse-as-library -swift-version 5 \
    -target "$1-apple-macos11.0" \
    Sources/JSONParser.swift \
    -o "$2" \
    -framework Cocoa -framework WebKit
}
if [[ "${UNIVERSAL:-0}" == "1" ]]; then
  # универсальная сборка для Apple Silicon и Intel (используется в GitHub Actions)
  compile arm64 "$BUILD/$EXE-arm64"
  compile x86_64 "$BUILD/$EXE-x86_64"
  lipo -create "$BUILD/$EXE-arm64" "$BUILD/$EXE-x86_64" -output "$APP/Contents/MacOS/$EXE"
  rm "$BUILD/$EXE-arm64" "$BUILD/$EXE-x86_64"
else
  compile "$(uname -m)" "$APP/Contents/MacOS/$EXE"
fi

cp Info.plist "$APP/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"
cp Resources/index.html Resources/style.css Resources/core.js Resources/history.js Resources/app.js \
   Resources/AppIcon.icns "$APP/Contents/Resources/"

# Файлы из скачанного архива помечены карантином — снимаем его со своей сборки
xattr -cr "$APP" 2>/dev/null || true
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || echo "  (подпись пропущена — не страшно)"
echo "✓ Собрано: $APP"

if [[ "${1:-}" == "--build" ]]; then exit 0; fi

DEST="/Applications"
if [[ ! -w "$DEST" ]]; then DEST="$HOME/Applications"; mkdir -p "$DEST"; fi

# если программа открыта — закрываем, чтобы заменить
osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
sleep 1

rm -rf "$DEST/$APP_NAME.app"
ditto "$APP" "$DEST/$APP_NAME.app"

# регистрируем в системе и в индексе Spotlight
touch "$DEST/$APP_NAME.app"
LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
[[ -x "$LSREG" ]] && "$LSREG" -f -R "$DEST/$APP_NAME.app" || true
mdimport "$DEST/$APP_NAME.app" >/dev/null 2>&1 || true

echo "✓ Установлено: $DEST/$APP_NAME.app"
sleep 2
KIND="$(mdls -raw -name kMDItemContentType "$DEST/$APP_NAME.app" 2>/dev/null || true)"
if [[ "$KIND" == "com.apple.application-bundle" ]]; then
  echo "✓ Spotlight видит программу — ищите по ⌘Пробел → «JSON Parser»."
else
  echo "! Spotlight пока не проиндексировал программу (kMDItemContentType: ${KIND:-нет})."
  echo "  Проверьте: Системные настройки → Spotlight → «Программы» включены,"
  echo "  а папка $DEST не добавлена в исключения («Конфиденциальность»)."
  echo "  Переиндексировать вручную: mdimport \"$DEST/$APP_NAME.app\""
fi
open "$DEST/$APP_NAME.app"
