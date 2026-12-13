#!/usr/bin/env python3
"""Проверка ZIP-сборки плагина ровно так, как её проверяет Moodle.

Скрипт повторяет логику установщика Moodle
(admin/tool/installaddon/classes/installer.php + lib/classes/update/code_manager.php),
поэтому ловит именно те случаи, когда Moodle пишет
«Не удается определить тип плагина. Пожалуйста, выберите тип плагина вручную.»

Что проверяется:
  1. В архиве ровно одна корневая папка (get_plugin_zip_root_dir).
  2. В корне есть version.php на втором уровне, непустой (extract_versionphp_file).
  3. В version.php ровно одна строка $plugin->component = 'тип_имя'; (регулярка Moodle).
  4. Имя корневой папки совпадает с именем плагина из component — иначе
     распаковка в mod/<имя> положит файлы не туда.
  5. Обязательный минимум файлов внутри.
  6. Нет мусора, который ломает разбор: __MACOSX, обратные слэши, пустые имена.

Запуск:  python3 tools/check_zip.py [путь к zip]
Код возврата 0 — архив годен, 1 — Moodle его не примет.
"""
from __future__ import annotations

import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ZIP = ROOT / "dist" / "mod_simquantum.zip"

# Регулярка из moodle/admin/tool/installaddon/classes/installer.php
COMPONENT_RE = re.compile(r"^\s*\$plugin->component\s*=\s*(['\"])(.+?_.+?)\1\s*;", re.MULTILINE)
VERSION_RE = re.compile(r"^\s*\$plugin->version\s*=\s*(\d+)\s*;", re.MULTILINE)

REQUIRED_FILES = [
    "version.php",
    "lib.php",
    "mod_form.php",
    "view.php",
    "db/install.xml",
    "db/access.php",
    "lang/ru/simquantum.php",
    "lang/en/simquantum.php",
    "assets/python.html",
]


def fail(message: str) -> None:
    print(f"  [ОШИБКА] {message}")


def main(argv: list[str]) -> int:
    path = Path(argv[1]) if len(argv) > 1 else DEFAULT_ZIP
    print(f"Проверка архива по правилам Moodle: {path}")
    if not path.exists():
        fail(f"файла нет: {path} — соберите его: bash tools/pack.sh")
        return 1

    errors = 0
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        if not infos:
            fail("архив пустой")
            return 1
        print(f"  файлов в архиве: {len(infos)}, размер: {path.stat().st_size / 1024:.0f} КБ")

        # 1-2. Одна корневая папка, version.php на втором уровне.
        roots: set[str] = set()
        version_entry = None
        for info in infos:
            name = info.filename
            if "\\" in name:
                fail(f"в имени файла обратный слэш (Moodle их не понимает): {name}")
                errors += 1
            if name.startswith("__MACOSX") or "/.DS_Store" in name or name.startswith("."):
                fail(f"мусор в архиве: {name}")
                errors += 1
            parts = name.split("/")
            if not parts or not parts[0]:
                fail(f"пустое имя записи: {name!r}")
                errors += 1
                continue
            roots.add(parts[0])
            if len(parts) == 2 and parts[1] == "version.php" and not info.is_dir() and info.file_size > 0:
                version_entry = info
        if len(roots) != 1:
            fail(f"корневых папок несколько ({sorted(roots)}) — Moodle ждёт ровно одну")
            errors += 1
            return 1
        rootdir = roots.pop()
        print(f"  корневая папка: {rootdir}/")
        if version_entry is None:
            fail("нет непустого version.php на втором уровне — Moodle не определит тип плагина")
            errors += 1
            return 1
        print(f"  version.php найден: {version_entry.filename} ({version_entry.file_size} Б)")

        # 3. $plugin->component.
        code = archive.read(version_entry).decode("utf-8", "replace")
        matches = COMPONENT_RE.findall(code)
        if len(matches) != 1:
            fail(f"в version.php не найдена ровно одна строка $plugin->component = 'тип_имя'; (найдено {len(matches)})")
            errors += 1
            return 1
        component = matches[0][1]
        print(f"  component: {component}")

        version = VERSION_RE.findall(code)
        print(f"  version: {version[0] if version else 'НЕ УКАЗАНА'}")

        # 4. Имя папки = имя плагина.
        plugintype, _, pluginname = component.partition("_")
        if rootdir != pluginname:
            fail(f"корневая папка «{rootdir}» не совпадает с именем плагина «{pluginname}»")
            errors += 1
        expected_prefix = f"{plugintype}/{pluginname}"
        print(f"  Moodle распакует в: {expected_prefix}/")

        # 5. Обязательный минимум.
        names = {info.filename for info in infos}
        for required in REQUIRED_FILES:
            full = f"{rootdir}/{required}"
            if full not in names:
                fail(f"в архиве нет {full}")
                errors += 1

        # 6. Проверка, что архив не «архив ветки» и не вложенный.
        if any(n.count("/") > 3 for n in names):
            fail("похоже, это архив ветки целиком, а не папка плагина")
            errors += 1

    if errors:
        print(f"\nИтог: архив НЕ ГОДИТСЯ ({errors} проблем). Moodle покажет «не удается определить тип плагина».")
        return 1

    print("\nИтог: архив годен — Moodle определит тип сам (элемент курса, mod_simquantum).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
