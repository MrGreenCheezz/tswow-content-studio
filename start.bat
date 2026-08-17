@echo off
rem ============================================================
rem  Студия контента tswow — запуск локального приложения.
rem  Node не нужен: используется тот, что идёт в комплекте tswow.
rem ============================================================
setlocal
cd /d "%~dp0"

set "NODE_EXE="

rem 1. Node из комплекта tswow (ищем рядом с этой папкой)
for %%D in ("..\tswow-install" "..\tswow" "." "..") do (
    if not defined NODE_EXE if exist "%%~D\bin\node\node.exe" set "NODE_EXE=%%~D\bin\node\node.exe"
)

rem 2. Путь, сохранённый в настройках прошлого запуска
if not defined NODE_EXE if exist "studio.config.json" (
    for /f "usebackq tokens=2 delims=:" %%A in (`findstr /i "nodePath" studio.config.json`) do (
        set "CANDIDATE=%%~A"
    )
)

rem 3. Системный Node
if not defined NODE_EXE (
    where node >nul 2>nul && set "NODE_EXE=node"
)

if not defined NODE_EXE (
    echo.
    echo  Не найден Node.js.
    echo  Положите эту папку рядом с папкой tswow-install либо установите Node.js 18+.
    echo.
    pause
    exit /b 1
)

"%NODE_EXE%" server\main.mjs %*
if errorlevel 1 pause
endlocal
