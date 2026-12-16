#!/usr/bin/env node
/**
 * Тренажёры IT-квантума — встроенный сервер на Node.js.
 *
 * Запуск:
 *   node tools/serve.js                 # порт 8087, открыть браузер
 *   node tools/serve.js 8090            # другой порт
 *   node tools/serve.js --port 8090 --no-open
 *   node tools/serve.js --check         # диагностика без запуска сервера
 *   node tools/serve.js --root <папка>  # отдать другую папку
 *
 * Работает двумя способами:
 *   1. как обычный скрипт рядом с сайтом — отдаёт папку, где лежит index.html;
 *   2. как собранный .exe (pkg) — если рядом с .exe нет распакованного сайта,
 *      отдаёт копию сайта, вшитую внутрь исполняемого файла.
 *
 * Внешних зависимостей нет: только стандартные модули Node.
 */

'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var net = require('net');
var dns = require('dns');
var url = require('url');
var child_process = require('child_process');

// Сайт, вшитый в исполняемый файл сборщиком tools/build_exe.sh.
// В обычном режиме (node tools/serve.js) файла нет — это нормально.
var EMBEDDED = null;
try {
    // eslint-disable-next-line global-require
    EMBEDDED = require('./site-bundle.js');
} catch (err) {
    EMBEDDED = null;
}

var DEFAULT_PORT = 8087;
var LOG_PREFIX = '';

var MIME = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.zip': 'application/zip',
    '.wasm': 'application/wasm'
};

/* ------------------------------------------------------------------ вывод */

function say(text) {
    if (LOG_PREFIX) {
        process.stdout.write(LOG_PREFIX + text + '\n');
    } else {
        process.stdout.write(text + '\n');
    }
}

/* -------------------------------------------------------------- аргументы */

function parseArgs(argv) {
    var opts = {
        port: DEFAULT_PORT,
        portGiven: false,
        root: '',
        check: false,
        open: true,
        quiet: false,
        help: false
    };

    for (var i = 0; i < argv.length; i++) {
        var arg = argv[i];
        if (arg === '--check' || arg === '-c') {
            opts.check = true;
        } else if (arg === '--no-open' || arg === '-n') {
            opts.open = false;
        } else if (arg === '--quiet' || arg === '-q') {
            opts.quiet = true;
        } else if (arg === '--help' || arg === '-h' || arg === '/?') {
            opts.help = true;
        } else if (arg === '--port' || arg === '-p') {
            var next = argv[++i];
            if (next) {
                opts.port = parseInt(next, 10);
                opts.portGiven = true;
            }
        } else if (arg.indexOf('--port=') === 0) {
            opts.port = parseInt(arg.slice(7), 10);
            opts.portGiven = true;
        } else if (arg === '--root' || arg === '-r') {
            opts.root = argv[++i] || '';
        } else if (arg.indexOf('--root=') === 0) {
            opts.root = arg.slice(7);
        } else if (/^\d+$/.test(arg)) {
            opts.port = parseInt(arg, 10);
            opts.portGiven = true;
        }
    }

    if (!opts.port || opts.port < 1 || opts.port > 65535) {
        opts.port = DEFAULT_PORT;
    }
    return opts;
}

function usage() {
    say('Тренажёры IT-квантума — встроенный сервер на Node.js');
    say('');
    say('  node tools/serve.js              запустить на порту 8087 и открыть браузер');
    say('  node tools/serve.js 8090         другой порт');
    say('  node tools/serve.js --check      диагностика: папка, порт, localhost, прокси');
    say('  node tools/serve.js --no-open    не открывать браузер');
    say('  node tools/serve.js --root DIR   отдать указанную папку');
    say('');
    say('Сайт работает и без сервера: достаточно открыть index.html в браузере.');
}

/* --------------------------------------------------------------- папка сайта */

function hasIndex(dir) {
    try {
        return fs.statSync(path.join(dir, 'index.html')).isFile();
    } catch (err) {
        return false;
    }
}

function hasEmbeddedFile(name) {
    return !!(EMBEDDED && Object.prototype.hasOwnProperty.call(EMBEDDED, name));
}

function readEmbedded(relative) {
    if (!EMBEDDED) {
        return null;
    }
    var key = relative.split(path.sep).join('/').replace(/^\.\//, '');
    if (!Object.prototype.hasOwnProperty.call(EMBEDDED, key)) {
        return null;
    }
    return Buffer.from(EMBEDDED[key], 'base64');
}

function isDirectory(dir) {
    try {
        return fs.statSync(dir).isDirectory();
    } catch (err) {
        return false;
    }
}

/**
 * Порядок поиска сайта:
 *   1. --root
 *   2. папка, где лежит сам .exe (рядом можно положить свежую копию сайта)
 *   3. текущая папка запуска
 *   4. папка скрипта и её родитель (обычный запуск из репозитория)
 *   5. сайт, вшитый в .exe
 */
function resolveSite(opts) {
    var exeDir = path.dirname(process.execPath);
    var scriptDir = __dirname;
    var candidates = [];

    if (opts.root) {
        var abs = path.resolve(opts.root);
        if (hasIndex(abs)) {
            return { dir: abs, embedded: false, source: 'параметр --root' };
        }
        return null;
    }

    candidates.push({ dir: exeDir, source: 'папка рядом с .exe' });
    candidates.push({ dir: process.cwd(), source: 'текущая папка' });
    candidates.push({ dir: scriptDir, source: 'папка скрипта' });
    candidates.push({ dir: path.join(scriptDir, '..'), source: 'корень репозитория' });

    // Один и тот же путь не проверяем дважды.
    var seen = {};
    for (var i = 0; i < candidates.length; i++) {
        var item = candidates[i];
        var key = path.resolve(item.dir).toLowerCase();
        if (seen[key]) {
            continue;
        }
        seen[key] = true;
        if (hasIndex(item.dir)) {
            return { dir: path.resolve(item.dir), embedded: false, source: item.source };
        }
    }

    if (EMBEDDED && hasEmbeddedFile('index.html')) {
        return { dir: scriptDir, embedded: true, source: 'вшито в исполняемый файл' };
    }
    return null;
}

/* ------------------------------------------------------------------- порты */

function portFree(port, callback) {
    var probe = net.createServer();
    var done = false;
    probe.once('error', function () {
        if (!done) {
            done = true;
            callback(false);
        }
    });
    probe.once('listening', function () {
        if (!done) {
            done = true;
            probe.close(function () {
                callback(true);
            });
        }
    });
    probe.listen(port, '0.0.0.0');
}

function probeUrl(target, callback) {
    var started = Date.now();
    var request = http.get(target, function (response) {
        response.resume();
        response.on('end', function () {
            callback({
                ok: response.statusCode === 200,
                text: response.statusCode + ' (' + (Date.now() - started) + ' мс)'
            });
        });
    });
    request.setTimeout(3000, function () {
        request.destroy();
        callback({ ok: false, text: 'нет ответа за 3 с' });
    });
    request.on('error', function (err) {
        callback({ ok: false, text: err.code || err.message });
    });
}

/* ------------------------------------------------------------------- статика */

function contentType(file) {
    var ext = path.extname(file).toLowerCase();
    return MIME[ext] || 'application/octet-stream';
}

function safeJoin(root, relative) {
    var target = path.join(root, relative);
    if (target !== root && target.indexOf(root + path.sep) !== 0) {
        return null; // попытка выйти за пределы папки сайта
    }
    return target;
}

function readFile(file) {
    try {
        return fs.readFileSync(file);
    } catch (err) {
        return null;
    }
}

// Читает файл сайта: с диска или из вшитой в .exe копии.
function readRelative(site, relative) {
    if (site.embedded) {
        return readEmbedded(relative);
    }
    var target = safeJoin(site.dir, relative);
    if (!target) {
        return null;
    }
    return readFile(target);
}

function send(response, status, headers, body) {
    var allHeaders = { 'Cache-Control': 'no-store', Connection: 'close' };
    for (var name in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, name)) {
            allHeaders[name] = headers[name];
        }
    }
    allHeaders['Content-Length'] = body ? body.length : 0;
    response.writeHead(status, allHeaders);
    if (body) {
        response.end(body);
    } else {
        response.end();
    }
}

function textBody(text) {
    return Buffer.from(text, 'utf8');
}

function createHandler(site, opts) {
    return function (request, response) {
        var method = request.method || 'GET';
        var rawPath = (url.parse(request.url || '/').pathname) || '/';
        var decoded;
        try {
            decoded = decodeURIComponent(rawPath);
        } catch (err) {
            decoded = rawPath;
        }

        var rel = decoded.replace(/^\/+/, '');
        if (!rel) {
            rel = 'index.html';
        }
        // Windows-пути: приводим к системному разделителю.
        rel = rel.split('/').join(path.sep);

        if (method !== 'GET' && method !== 'HEAD') {
            send(response, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' },
                textBody('405 — поддерживается только GET'));
            log(opts, 405, rel);
            return;
        }

        // Сначала как файл, потом как папку (папка -> её index.html).
        var body = readRelative(site, rel);
        if (!body) {
            var asDir = rel.replace(/[\\/]+$/, '');
            var candidate = asDir ? path.join(asDir, 'index.html') : 'index.html';
            body = readRelative(site, candidate);
            if (body) {
                rel = candidate;
            }
        }

        if (!body && rel.indexOf('..') !== -1) {
            send(response, 403, { 'Content-Type': 'text/plain; charset=utf-8' },
                textBody('403 — выход за пределы папки сайта'));
            log(opts, 403, rel);
            return;
        }

        if (!body) {
            send(response, 404, { 'Content-Type': 'text/plain; charset=utf-8' },
                textBody('404 — файл не найден: ' + rel));
            log(opts, 404, rel);
            return;
        }

        send(response, 200, { 'Content-Type': contentType(rel) }, body);
        log(opts, 200, rel);
    };
}

function log(opts, status, rel) {
    if (opts.quiet) {
        return;
    }
    var stamp = new Date().toLocaleTimeString('ru-RU');
    say('  ' + stamp + '  ' + status + '  ' + rel);
}

/* ------------------------------------------------------------------ браузер */

function openBrowser(target) {
    try {
        if (process.platform === 'win32') {
            child_process.spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore' }).unref();
        } else if (process.platform === 'darwin') {
            child_process.spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
        } else {
            child_process.spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
        }
        return true;
    } catch (err) {
        return false;
    }
}

/* --------------------------------------------------------------- диагностика */

function runCheck(opts, site) {
    say('Проверка окружения для встроенного сервера (Node.js)');
    say('============================================================');
    say('  Node.js:        ' + process.version + '  (' + process.platform + '/' + process.arch + ')');
    say('  режим:          ' + (process.pkg ? 'собранный .exe' : 'скрипт node tools/serve.js'));
    say('  папка запуска:  ' + process.cwd());
    if (site && site.embedded) {
        say('  папка сайта:    вшита в исполняемый файл (' + site.source + ')');
        say('  index.html:     есть');
        say('  вшитый сайт:    да');
    } else if (site) {
        say('  папка сайта:    ' + site.dir + '  (' + site.source + ')');
        say('  index.html:     есть');
        say('  вшитый сайт:    ' + (site.embedded ? 'да' : 'нет, отдаются файлы с диска'));
    } else {
        say('  папка сайта:    НЕ НАЙДЕНА (нет index.html рядом с сервером)');
    }

    dns.lookup('localhost', { all: true }, function (err, addresses) {
        var text = 'не разрешается';
        if (!err && addresses && addresses.length) {
            text = addresses.map(function (item) {
                return item.address;
            }).join(', ');
        }
        say('  localhost ->    ' + text);

        var proxyEnv = process.env.HTTP_PROXY || process.env.http_proxy ||
            process.env.HTTPS_PROXY || process.env.https_proxy || '';
        say('  прокси:         ' + (proxyEnv ? proxyEnv + ' (localhost обычно в исключениях)' : 'не задан'));

        portFree(opts.port, function (free) {
            say('  порт ' + opts.port + ':       ' + (free ? 'свободен' : 'занят — сервер возьмёт следующий'));
            say('');
            say('Адреса (имеют смысл, когда сервер уже запущен):');
            var targets = [
                'http://localhost:' + opts.port + '/',
                'http://127.0.0.1:' + opts.port + '/'
            ];
            var pending = targets.length;
            targets.forEach(function (target) {
                probeUrl(target, function (result) {
                    say('  ' + target + '  ' + result.text);
                    pending--;
                    if (pending === 0) {
                        say('');
                        say('Если все адреса молчат — сервер не запущен или слушает другой порт.');
                        say('Тренажёры работают и без сервера: откройте index.html из папки сайта.');
                    }
                });
            });
        });
    });
}

/* -------------------------------------------------------------------- запуск */

function listen(server, port, callback) {
    // '::' даёт сразу IPv4 и IPv6 (Node слушает двойным стеком).
    server.once('error', function (err) {
        if (err && (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL')) {
            server.listen(port, '0.0.0.0', function () {
                callback('ipv4');
            });
            return;
        }
        callback(null, err);
    });
    server.listen(port, '::', function () {
        callback('ipv4+ipv6');
    });
}

function main() {
    var opts = parseArgs(process.argv.slice(2));

    if (opts.help) {
        usage();
        return;
    }

    var site = resolveSite(opts);

    if (opts.check) {
        runCheck(opts, site);
        return;
    }

    if (!site) {
        say('Не найден index.html — похоже, сервер запущен не рядом с сайтом.');
        say('Положите сервер в папку с сайтом или укажите её: --root "C:\\путь\\к\\сайту"');
        say('Тренажёры при этом всё равно открываются как обычный файл: index.html.');
        process.exitCode = 1;
        return;
    }

    var handler = createHandler(site, opts);
    var server = http.createServer(handler);

    var port = opts.port;
    var attempts = 0;

    function tryListen() {
        var fresh = http.createServer(handler);
        listen(fresh, port, function (stack, err) {
            if (err) {
                if (err.code === 'EADDRINUSE' && attempts < 20) {
                    say('Порт ' + port + ' занят, пробую ' + (port + 1) + '…');
                    port++;
                    attempts++;
                    tryListen();
                    return;
                }
                say('Не удалось запустить сервер: ' + (err.code || err.message));
                say('Попробуйте другой порт: serve 8090');
                process.exitCode = 1;
                return;
            }

            var target = 'http://localhost:' + port + '/';
            var addresses = [];
            try {
                var network = require('os').networkInterfaces();
                Object.keys(network).forEach(function (name) {
                    (network[name] || []).forEach(function (item) {
                        if (item.family === 'IPv4' && !item.internal && item.address.indexOf('169.254.') !== 0) {
                            addresses.push(item.address);
                        }
                    });
                });
            } catch (e) {
                addresses = [];
            }

            say('============================================================');
            say('  Тренажёры IT-квантума · встроенный сервер (Node.js ' + process.version + ')');
            if (site.embedded) {
                say('  папка: сайт вшит внутрь исполняемого файла');
            } else {
                say('  папка: ' + site.dir);
            }
            say('  слушает: ' + stack + ', порт ' + port);
            say('  открыть: ' + target);
            say('  запасной: http://127.0.0.1:' + port + '/');
            addresses.forEach(function (address) {
                say('  в локальной сети: http://' + address + ':' + port + '/');
            });
            say('  остановить: Ctrl+C в этом окне');
            say('  (тот же сайт открывается и без сервера: index.html в папке сайта)');
            say('============================================================');

            if (opts.open) {
                openBrowser(target);
            }
        });
    }

    tryListen();

    process.on('SIGINT', function () {
        say('');
        say('Сервер остановлен.');
        process.exit(0);
    });
}

if (require.main === module) {
    main();
}

module.exports = {
    parseArgs: parseArgs,
    resolveSite: resolveSite,
    createHandler: createHandler,
    contentType: contentType,
    safeJoin: safeJoin
};
