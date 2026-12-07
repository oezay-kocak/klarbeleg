@echo off
setlocal
set "KB_BROWSER_OPTION="
if /i "%~1"=="--headless" set "KB_BROWSER_OPTION=-NoBrowser"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0local.ps1" ui %KB_BROWSER_OPTION%
if errorlevel 1 (
    echo.
    echo Klarbeleg konnte nicht gestartet werden.
    echo Standardadresse: http://127.0.0.1:8765
    if not defined KB_BROWSER_OPTION pause
    exit /b 1
)
exit /b 0
