@echo off
rem ============================================================
rem  Распаковка ассетов клиента (иконки, текстуры, FrameXML)
rem  отдельным процессом — студию запускать не нужно.
rem
rem    unpack.bat              иконки
rem    unpack.bat ui           текстуры интерфейса и шрифты
rem    unpack.bat framexml     исходники FrameXML
rem    unpack.bat all          всё сразу
rem ============================================================
setlocal
cd /d "%~dp0"

set "NODE_EXE="

rem 1. Node из комплекта tswow (ищем рядом с этой папкой)
for %%D in ("..\tswow-install" "..\tswow" "." "..") do (
    if not defined NODE_EXE if exist "%%~D\bin\node\node.exe" set "NODE_EXE=%%~D\bin\node\node.exe"
)

rem 2. Системный Node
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

"%NODE_EXE%" unpack.mjs %*
if errorlevel 1 pause
endlocal
