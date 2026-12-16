#!/usr/bin/env node
/**
 * Собирает site-bundle.js — копию сайта в одном JS-модуле.
 *
 * Формат: module.exports = { "путь/файл.html": "<base64>", ... }
 *
 * Зачем: pkg (сборщик .exe) надёжно включает в исполняемый файл только
 * JS-модули, до которых дотягивается require(). Каталог ассетов через
 * package.json он у нас проигнорировал, поэтому сайт кладём в модуль.
 *
 * Запуск:  node tools/make_site_bundle.js <папка-сайта> <файл-на-выходе>
 */

'use strict';

var fs = require('fs');
var path = require('path');

// Что попадает в .exe: только то, что видит ученик. Хаб, тренажёры, общие стили.
var SITE_ITEMS = [
    'index.html', 'START-HERE.txt', 'README.md',
    'shared', 'python', 'cpp', 'pyplay', 'cppplay',
    'terminal', 'network', 'web', 'sql', 'security', 'ai',
    'python-class', 'products'
];

var SKIP_DIRS = ['.git', 'node_modules', '__pycache__', '.build', 'dist', 'qa', 'docs', 'scripts', 'tools', 'moodle-plugin'];
var SKIP_EXT = ['.zip', '.exe', '.log', '.pyc'];

function shouldSkip(name, isDir) {
    if (name.charAt(0) === '.') {
        return true; // .git, .pkg-cache, .DS_Store и прочий служебный мусор
    }
    if (SKIP_DIRS.indexOf(name) !== -1 && isDir) {
        return true;
    }
    if (name === '.DS_Store' || name === 'Thumbs.db') {
        return true;
    }
    var ext = path.extname(name).toLowerCase();
    return SKIP_EXT.indexOf(ext) !== -1;
}

function collect(root, dir, result, stats) {
    var entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort(function (a, b) {
        return a.name.localeCompare(b.name);
    });
    entries.forEach(function (entry) {
        var full = path.join(dir, entry.name);
        if (shouldSkip(entry.name, entry.isDirectory())) {
            return;
        }
        if (entry.isDirectory()) {
            collect(root, full, result, stats);
            return;
        }
        var relative = path.relative(root, full).split(path.sep).join('/');
        var data = fs.readFileSync(full);
        result[relative] = data.toString('base64');
        stats.files += 1;
        stats.bytes += data.length;
    });
}

function main() {
    var rootArg = process.argv[2];
    var outArg = process.argv[3];

    if (!rootArg || !outArg) {
        console.error('использование: node tools/make_site_bundle.js <папка-сайта> <выходной-js>');
        process.exit(1);
    }

    var root = path.resolve(rootArg);
    if (!fs.existsSync(path.join(root, 'index.html'))) {
        console.error('в папке нет index.html: ' + root);
        process.exit(1);
    }

    var result = {};
    var stats = { files: 0, bytes: 0 };
    SITE_ITEMS.forEach(function (item) {
        var full = path.join(root, item);
        if (!fs.existsSync(full)) {
            console.warn('  [пропуск] нет ' + item);
            return;
        }
        if (fs.statSync(full).isDirectory()) {
            collect(root, full, result, stats);
        } else {
            var data = fs.readFileSync(full);
            result[item] = data.toString('base64');
            stats.files += 1;
            stats.bytes += data.length;
        }
    });

    if (!result['index.html']) {
        console.error('index.html не попал в набор');
        process.exit(1);
    }

    var keys = Object.keys(result);
    var lines = keys.map(function (key) {
        return '    ' + JSON.stringify(key) + ': ' + JSON.stringify(result[key]);
    });

    var code = '/* Автоматически собрано tools/make_site_bundle.js — не редактировать. */\n' +
        "'use strict';\n\nmodule.exports = {\n" + lines.join(',\n') + '\n};\n';

    fs.writeFileSync(outArg, code);
    var sizeMb = fs.statSync(outArg).size / (1024 * 1024);
    console.log('  вшито файлов: ' + stats.files + ' (' + (stats.bytes / 1024).toFixed(0) + ' КБ исходно)');
    console.log('  site-bundle.js: ' + sizeMb.toFixed(1) + ' МБ');
}

main();
