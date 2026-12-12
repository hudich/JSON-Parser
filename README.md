<p align="center"><img src="docs/icon.png" width="128" alt="JSON Parser"></p>

<h1 align="center">JSON Parser</h1>

<p align="center">
  Локальный просмотрщик, форматтер и «ремонтник» JSON для macOS, Windows и Linux.<br>
  Вставили текст слева — справа сразу форматированная версия с подсветкой, сворачиванием, поиском и понятными ошибками.<br>
  Всё работает на вашем компьютере, данные никуда не отправляются.
</p>

<p align="center">
  <a href="https://github.com/hudich/JSON-Parser/releases/latest"><img src="https://img.shields.io/github/v/release/hudich/JSON-Parser?label=%D0%B2%D0%B5%D1%80%D1%81%D0%B8%D1%8F" alt="Последняя версия"></a>
  <a href="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml"><img src="https://github.com/hudich/JSON-Parser/actions/workflows/build.yml/badge.svg" alt="Сборка и тесты"></a>
  <img src="https://img.shields.io/badge/macOS-11%2B-black?logo=apple" alt="macOS 11+">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows" alt="Windows 10/11">
  <img src="https://img.shields.io/badge/Linux-AppImage%20%7C%20deb%20%7C%20rpm-FCC624?logo=linux&logoColor=black" alt="Linux">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/hudich/JSON-Parser" alt="MIT"></a>
</p>

<p align="center"><b>Русский</b> · <a href="README.en.md">English</a></p>

<p align="center"><img src="docs/screenshot-light.png" alt="JSON Parser: история сессий, исходный текст, результат с подсветкой найденного"></p>

## Скачать

| Система | Файл |
|---|---|
| macOS 11+ (Apple Silicon и Intel) | [JSON-Parser-macOS.zip](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-macOS.zip) |
| Windows 10 / 11 — x64 (большинство компьютеров) | [JSON-Parser-Windows-x64-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x64-setup.exe) |
| Windows 10 / 11 — ARM64 (Surface, Snapdragon) | [JSON-Parser-Windows-arm64-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-arm64-setup.exe) |
| Windows 10 — 32 бита | [JSON-Parser-Windows-x86-setup.exe](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x86-setup.exe) |
| Windows — портативная версия, без установки (zip) | [x64](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x64-portable.zip) · [ARM64](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-arm64-portable.zip) · [x86](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Windows-x86-portable.zip) |
| Linux — любой дистрибутив (AppImage) | x86_64: [JSON-Parser-Linux-x86_64.AppImage](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-x86_64.AppImage) · ARM64: [JSON-Parser-Linux-aarch64.AppImage](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-aarch64.AppImage) |
| Linux — Debian / Ubuntu / Mint (deb) | amd64: [JSON-Parser-Linux-amd64.deb](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-amd64.deb) · arm64: [JSON-Parser-Linux-arm64.deb](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-arm64.deb) |
| Linux — Fedora (rpm) | x86_64: [JSON-Parser-Linux-x86_64.rpm](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-x86_64.rpm) · aarch64: [JSON-Parser-Linux-aarch64.rpm](https://github.com/hudich/JSON-Parser/releases/latest/download/JSON-Parser-Linux-aarch64.rpm) |

Все версии — на странице [релизов](https://github.com/hudich/JSON-Parser/releases). Подробности установки — [ниже](#установка).

## Зачем

Онлайн-форматтеры удобны, но в них не хочется вставлять ответы рабочих API, выгрузки с персональными данными или конфиги с ключами. JSON Parser — такой же быстрый инструмент, но настоящая программа: находится через поиск системы (Spotlight, «Пуск», меню приложений), открывает файлы и хранит историю у вас на диске.

## Возможности

### Форматирование и просмотр
- **Мгновенный результат** — минифицированный JSON превращается в читаемый с отступом 2 или 4 пробела либо табуляцией; есть и обратный режим «Компактно».
- **Сворачивание** — кнопки −/+ у каждого объекта и массива (⌥/Alt-щелчок — вместе с вложенными), сворачивание по уровням, «Развернуть всё». У свёрнутого узла видно, сколько в нём ключей или элементов.
- **Поиск по результату** (`⌘F` / `Ctrl+F`) — совпадения подсвечиваются, счётчик показывает «3 из 17», `Enter` и `Shift+Enter` переходят между ними, свёрнутые узлы с совпадениями раскрываются сами. Поиск без учёта регистра и работает через границу ключа и значения (`"active": false`).
- **Пути** — щелчок по строке показывает путь вида `$.data.users[0].id`, щелчок по пути копирует его. Запрос в поиске, начинающийся с `$`, — переход к этому пути.
- **Большие файлы** — отрисовываются лениво: документ больше 20 000 строк открывается свёрнутым, содержимое узла строится при разворачивании. Файл на 60 000 строк полностью разворачивается примерно за секунду.
- **Большие числа без потерь** — числа не проходят через `double`, поэтому `12345678901234567890` остаётся как есть (такие числа подчёркнуты). Важно для идентификаторов и денежных сумм.
- **camelCase ↔ snake_case** — переименование ключей в результате одним переключателем.

### Ошибки, которые понятны с первого взгляда

<p align="center"><img src="docs/screenshot-error.png" width="85%" alt="Подсветка ошибки"></p>

Вместо `SyntaxError at position 8492` — «Строка 5, столбец 19: Пропущена запятая между элементами массива». Место ошибки подсвечено и в исходном тексте, и в результате, кнопка «Показать» выделяет его в редакторе. Отдельные подсказки есть для типичных случаев: хвостовые запятые, одинарные кавычки, `True`/`None` из Python, опечатки вроде `tru`, комментарии, неразрывные пробелы, незакрытые скобки с указанием, где скобка открыта.

### ✦ Исправить

<p align="center"><img src="docs/repair-before.png" width="85%" alt="До исправления"><br><img src="docs/repair-after.png" width="85%" alt="После исправления"></p>

Чинит битый JSON одной кнопкой: хвостовые и пропущенные запятые, одинарные и типографские кавычки, ключи без кавычек, комментарии, незакрытые скобки и строки, `NaN`, ведущие нули, обёртку ```` ```json ```` и текст вокруг. Особенно удобно для ответов нейросетей, оборванных на середине. После исправления показывается, что именно было изменено.

### Ещё
- **Режим JSONC** — комментарии `//`, `/* */` и хвостовые запятые не считаются ошибкой (как в `tsconfig.json` и `settings.json` VS Code).
- **История сессий** — каждый вставленный JSON или открытый файл сохраняется как сессия. В списке видны метка (OBJ / ARR / ERR / JSONC), первая строка и размер; есть поиск, удаление и «Очистить всё». Хранится файлами на диске, поэтому вмещает и файлы по 100 МБ.
- **12 языков** — English, русский, українська, 中文, 日本語, 한국어, Deutsch, Français, Español, Português, Italiano, Türkçe: интерфейс, сообщения об ошибках и меню. Язык берётся из системы, его можно сменить вручную.
- **Светлая и тёмная тема** — по системе или вручную.
- **Обновления** — раз в сутки программа проверяет релизы на GitHub. По кнопке «Обновить и перезапустить» новая версия скачивается и ставится сама - на macOS, Windows и в Linux-версии AppImage. Пакеты deb и rpm обновляются через страницу релиза.
- **Защита от «JSON-бомб»** — вложенность больше 2000 уровней даёт понятную ошибку, а не зависание.
- Открытие файлов кнопкой, `⌘O` / `Ctrl+O`, перетаскиванием в окно или через «Открыть с помощью» в Finder / Проводнике / файловом менеджере.

<p align="center"><img src="docs/screenshot-dark.png" alt="Тёмная тема, сворачивание по уровням"></p>

## Установка

### macOS

Скачайте `JSON-Parser-macOS.zip`, распакуйте и перенесите «JSON Parser» в «Программы». Сборка не подписана сертификатом Apple, поэтому при первом запуске macOS её заблокирует. Откройте её через правый щелчок → «Открыть» или выполните в Терминале:

```bash
xattr -dr com.apple.quarantine "/Applications/JSON Parser.app"
```

Новые версии программа предложит установить сама.

Можно и собрать программу у себя из исходников - тогда macOS не будет её блокировать. Как это сделать, описано в [DEVELOPMENT.md](DEVELOPMENT.md#сборка-на-macos).

### Windows 10 / 11

Скачайте установщик для своего процессора (x64 — почти все компьютеры, ARM64 — ноутбуки на Snapdragon и Surface Pro X, x86 — 32-битная Windows 10) и запустите его. Права администратора не нужны: программа ставится для текущего пользователя и появляется в «Пуске» и поиске Windows.

- Установщик не подписан, поэтому SmartScreen может показать «Windows защитила ваш компьютер» — нажмите «Подробнее» → «Выполнить в любом случае».
- Программе нужен компонент WebView2. В Windows 11 и почти во всех Windows 10 он уже есть; если нет, установщик скачает его сам.
- Новые версии программа предложит установить сама: меню «Справка → Проверить обновления» или автоматическая проверка раз в сутки.
- Удаление — через «Параметры → Приложения».

**Портативная версия** не требует установки: распакуйте zip в любую папку, например на флешку, и запустите `JSON Parser.exe`. История и настройки хранятся в папке `data` рядом с программой, в системе ничего не остаётся. Удалить - значит просто удалить папку. Ярлыков в «Пуске» и обновления в один клик у портативной версии нет: новую версию скачайте и распакуйте поверх старой, папку `data` не трогайте. Если программа сообщает, что нужен WebView2, установите его по ссылке из сообщения (на Windows 11 он уже есть).

### Linux

**AppImage** — один файл, работает в большинстве дистрибутивов без установки:

```bash
chmod +x JSON-Parser-Linux-x86_64.AppImage
./JSON-Parser-Linux-x86_64.AppImage
```

**deb** (Debian, Ubuntu, Mint и др.) — маленький пакет, использует системный WebKitGTK и добавляет программу в меню приложений:

```bash
sudo apt install ./JSON-Parser-Linux-amd64.deb
```

**rpm** (Fedora):

```bash
sudo dnf install ./JSON-Parser-Linux-x86_64.rpm
```

Для deb нужны Ubuntu 22.04 или Debian 12 и новее, для rpm - Fedora 37 и новее. В остальных дистрибутивах (RHEL, Rocky, Alma, openSUSE и др.) используйте AppImage. Для ARM64 берите файлы с `aarch64` / `arm64` в имени.

### Где хранится история

| Система | Папка |
|---|---|
| macOS | `~/Library/Application Support/JSON Parser/History` |
| Windows | `%APPDATA%\io.github.hudich.jsonparser\History` |
| Windows, портативная версия | папка `data\History` рядом с `JSON Parser.exe` |
| Linux | `~/.local/share/io.github.hudich.jsonparser/History` |

При удалении программы история остаётся — её можно удалить вручную или кнопкой «Очистить всё».

## Горячие клавиши

| Действие | macOS | Windows / Linux |
|---|---|---|
| Новая сессия | `⌘N` | `Ctrl+N` |
| Открыть файл | `⌘O` | `Ctrl+O` |
| Найти в результате | `⌘F` | `Ctrl+F` |
| Следующее / предыдущее совпадение | `⌘G` / `⌘⇧G` | `F3` / `Shift+F3` |
| Показать или скрыть историю | `⌘⇧H` | `Ctrl+Shift+H` |
| Копировать результат | `⌘⇧C` | `Ctrl+Shift+C` |
| Исправить JSON | `⌘⇧R` | `Ctrl+Shift+R` |
| Свернуть / развернуть на уровень | `⌘[` / `⌘]` | `Ctrl+[` / `Ctrl+]` |
| Развернуть всё | `⌘⇧]` | `Ctrl+Shift+]` |
| Выделить весь результат | `⌘A` вне поля ввода | `Ctrl+A` вне поля ввода |
| Журнал отладки (приложить к сообщению об ошибке) | `⌘⌥⇧D` | `Ctrl+Alt+Shift+D` |

Сочетания работают в любой раскладке.

## Для разработчиков

Как устроена программа, как запустить тесты и выпустить новую версию - в [DEVELOPMENT.md](DEVELOPMENT.md).

## Планы

- ещё быстрее и экономнее по памяти с файлами в сотни мегабайт;
- арабский и другие языки с письмом справа налево.

## Лицензия

[MIT](LICENSE) © 2026 Aleksey Hudič
