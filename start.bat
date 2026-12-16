@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

rem ===========================================================================
rem  Тренажёры IT-квантума — запуск на Windows.
rem
rem  start.bat            локальный сервер на 8087 + браузер
rem  start.bat 8090       то же на другом порту
rem  start.bat file       без сервера: открыть index.html как файл
rem  start.bat --check    диагностика (результат в start-log.txt)
rem
rem  Порядок: готовый sim-it-server.exe (внутри Node.js и весь сайт)
rem           -> node tools\serve.js -> py -3 -> python -> PowerShell.
rem  pushd вместо cd /d: работает и с локального диска, и с сетевой шары
rem  вида \\server\share\... (cd /d по UNC не работает вообще).
rem  В конце всегда пауза, шаги пишутся в start-log.txt.
rem ===========================================================================

set "ORIG=%~dp0"
pushd "%~dp0"
if errorlevel 1 (
  echo Не удалось перейти в папку скрипта: %~dp0
  echo Проверьте, что папка доступна и имя не содержит лишних символов.
  pause
  exit /b 1
)

set "ROOT=%CD%\"
set "LOG=%ROOT%start-log.txt"
set "PORT=%1"
if "%PORT%"=="" set "PORT=8087"

if /i "%PORT%"=="file" goto openfile
if "%PORT%"=="--check" goto check
if "%PORT%"=="-c" goto check

echo ============================================================
echo   Тренажёры IT-квантума
echo   папка: %ROOT%
echo   порт:  %PORT%
echo ============================================================
echo.

call :log "=== %DATE% %TIME% ==="
call :log "папка: %ROOT%"
call :log "порт: %PORT%"

rem --- 0. проверка, что архив распакован и файлы на месте ---------------
if not exist "%ROOT%index.html" (
  echo [ОШИБКА] В этой папке нет index.html.
  echo          Похоже, архив открыт внутри программы-просмотрщика,
  echo          а не распакован. Щёлкните по ZIP правой кнопкой -
  echo          "Извлечь все", затем запустите start.bat из распакованной папки.
  call :log "нет index.html в %ROOT%"
  goto fail
)

rem --- 1. Готовый sim-it-server.exe: Node.js и сайт уже внутри ----------
if exist "%ORIG%sim-it-server.exe" goto use_exe

:detect_node
where node >nul 2>nul
if not %errorlevel%==0 goto detect_py
node -e "process.exit(0)" >nul 2>&1
if not !errorlevel!==0 goto detect_py
goto use_node

:detect_py
where py >nul 2>nul
if not %errorlevel%==0 goto detect_python
py -3 -c "import sys" >nul 2>&1
if !errorlevel!==0 goto use_py

:detect_python
where python >nul 2>nul
if not %errorlevel%==0 goto use_powershell
python -c "import sys" >nul 2>&1
if !errorlevel!==0 goto use_python
goto use_powershell

:use_exe
call :log "сервер: sim-it-server.exe (встроенный Node.js)"
"%ORIG%sim-it-server.exe" %PORT%
set "RC=!errorlevel!"
call :log "sim-it-server.exe завершился с кодом !RC!"
if "!RC!"=="0" goto end
echo.
echo Встроенный сервер не запустился (код !RC!), пробую Node.js / Python / PowerShell.
goto detect_node

:use_node
call :log "сервер: node tools\serve.js"
node "%ROOT%tools\serve.js" %PORT%
set "RC=!errorlevel!"
call :log "serve.js завершился с кодом !RC!"
if not "!RC!"=="0" goto hint
goto end

:use_py
call :log "сервер: py -3 tools\serve.py"
py -3 "%ROOT%tools\serve.py" %PORT%
set "RC=!errorlevel!"
call :log "serve.py завершился с кодом !RC!"
if not "!RC!"=="0" goto hint
goto end

:use_python
call :log "сервер: python tools\serve.py"
python "%ROOT%tools\serve.py" %PORT%
set "RC=!errorlevel!"
call :log "serve.py завершился с кодом !RC!"
if not "!RC!"=="0" goto hint
goto end

:use_powershell
echo Ни .exe, ни Node.js, ни Python не найдены — поднимаю сервер на PowerShell.
call :log "сервер: powershell tools\serve.ps1 -Port %PORT%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\serve.ps1" -Port %PORT%
set "RC=!errorlevel!"
call :log "serve.ps1 завершился с кодом !RC!"
if not "!RC!"=="0" goto psfail
goto end

:psfail
echo.
echo [ОШИБКА] Сервер на PowerShell не запустился (код !RC!).
echo          Тренажёры всё равно работают: открываю каталог как обычный файл.
echo          Подробности: %LOG%
echo.
echo Если выше были строки вида "Unexpected token" и кракозябры
echo (РѕРїСЂРµРґРµР»РёС‚СЊ) — файл tools\serve.ps1 сохранён без BOM.
echo Возьмите свежий архив с сайта или запустите open.bat (без сервера).
call :log "powershell-сервер не запустился"
goto openfile

:hint
echo.
echo [ВНИМАНИЕ] Сервер завершился с кодом !RC!.
echo            Не хватает прав на порт? Запустите: start.bat 8090
echo            Диагностика: start.bat --check. Совсем без сервера: open.bat
goto end

:check
echo Диагностика окружения…
echo.
echo Диагностика >> "%LOG%"
if exist "%ORIG%sim-it-server.exe" (
  "%ORIG%sim-it-server.exe" --check --port %PORT%
  goto checkdone
)
where node >nul 2>nul
if %errorlevel%==0 (
  node -e "process.exit(0)" >nul 2>&1
  if !errorlevel!==0 (
    node "%ROOT%tools\serve.js" --check --port %PORT%
    goto checkdone
  )
)
if exist "%ROOT%tools\serve.py" (
  where py >nul 2>nul
  if !errorlevel!==0 (
    py -3 "%ROOT%tools\serve.py" --check
    goto checkdone
  )
  where python >nul 2>nul
  if !errorlevel!==0 (
    python "%ROOT%tools\serve.py" --check
    goto checkdone
  )
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\serve.ps1" -Check
:checkdone
goto end

:openfile
echo.
echo ============================================================
echo   Открываю каталог тренажёров как файл: index.html
echo   Сервер и интернет не нужны — всё работает локально.
echo ============================================================
if exist "%ROOT%index.html" (
  start "" "%ORIG%index.html"
) else (
  echo [ОШИБКА] index.html не найден. Соберите сайт: python3 build_site.py
  goto fail
)
goto end

:fail
echo.
echo Готово с ошибкой. Строки выше и файл start-log.txt помогут разобраться.
goto end

:end
echo.
echo Окно можно закрыть. Если что-то не открылось — пришлите start-log.txt.
pause
popd
endlocal
exit /b 0

:log
>> "%LOG%" echo %~1 2>nul
exit /b 0
