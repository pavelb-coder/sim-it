#!/usr/bin/env bash
# Собрать портативный исполняемый файл: встроенный сервер на Node.js + сайт внутри.
#
#   bash tools/build_exe.sh                             → dist/sim-it-server.exe (Windows x64)
#   TARGET=node20-linux-x64 bash tools/build_exe.sh      → linux-бинарник (для проверки в CI)
#
# Что получается: ОДИН файл ~45 МБ. Внутри — Node.js 20, сервер и копия всего сайта
# (583 задачи, 10 тренажёров). На машине ученика не нужно ни Node, ни Python, ни установки.
#
# Сервер сначала смотрит на диск: если рядом с .exe лежит распакованный сайт
# (папка с index.html), отдаются его файлы — так обновления подхватываются без пересборки.
# Если рядом пусто — отдаётся вшитая копия.
#
# Нужен Node.js 18+ и интернет при первой сборке (pkg скачивает базу Node).
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=".build"
OUT_DIR="dist"
NAME="sim-it-server"
TARGET="${TARGET:-node20-win-x64}"

# Кэш скачанных баз Node держим вне проекта: он весит ~55 МБ.
export PKG_CACHE_PATH="${PKG_CACHE_PATH:-/tmp/pkg-cache}"

echo "== сборка $NAME ($TARGET)"
rm -rf "$BUILD"
mkdir -p "$BUILD" "$OUT_DIR"

# 1. Сайт в один модуль (pkg включает JS-модули надёжнее, чем каталоги ассетов).
node tools/make_site_bundle.js . "$BUILD/site-bundle.js"

# 2. Сам сервер.
cp tools/serve.js "$BUILD/serve.js"

cat > "$BUILD/package.json" <<JSON
{
  "name": "${NAME}",
  "version": "1.0.0",
  "private": true,
  "bin": "serve.js"
}
JSON

# 3. Сборка.
OUT_FILE="$OUT_DIR/${NAME}"
case "$TARGET" in
    *win*) OUT_FILE="$OUT_DIR/${NAME}.exe" ;;
esac

npx --yes @yao-pkg/pkg@5 "$BUILD/serve.js" \
    --targets "$TARGET" \
    --output "$OUT_FILE" \
    --compress GZip

SIZE=$(du -h "$OUT_FILE" | cut -f1)
echo
echo "готово: $OUT_FILE ($SIZE)"

if [ "${OUT_FILE##*.}" = "exe" ]; then
    HEAD=$(head -c 2 "$OUT_FILE")
    if [ "$HEAD" = "MZ" ]; then
        echo "  заголовок PE: MZ — Windows-исполняемый файл"
    else
        echo "  [ОШИБКА] у файла нет заголовка MZ" >&2
        exit 1
    fi
    echo "  на Windows: положить рядом с сайтом или в пустую папку и запустить двойным щелчком"
    echo "  проверка:  dist\\${NAME}.exe --check"
else
    echo "  проверка: $OUT_FILE --check"
fi
