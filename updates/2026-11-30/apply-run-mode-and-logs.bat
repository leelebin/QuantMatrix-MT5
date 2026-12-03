@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix run mode + log cleanup
echo.
echo  QuantMatrix run mode + log cleanup (2026-11-30)
echo  -----------------------------------------------
echo  This will:
echo    1. set every SymbolCustom config to one run mode (off / paper / live):
echo         US30_PROBABILITY_RANGE_SCALPER_V1 = live
echo         XAUUSD_EMA50_PULLBACK_TREND_V1    = paper
echo         all others                        = off  (records are kept)
echo       backup: data\trading\symbol_customs.db.bak-*
echo    2. move old log files into logs\archive (nothing is deleted)
echo    3. start QuantMatrix again with start-fast.bat
echo  It does not trade, open, close or change any order.
echo.
echo  FIRST close the window that is running QuantMatrix (start.bat).
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/3] Migrating SymbolCustom run modes...
"%NODE_EXE%" scripts\migrate-symbol-custom-run-mode.js --apply --confirm=MIGRATE_SYMBOL_CUSTOM_RUN_MODE
if errorlevel 1 goto :fail

echo.
echo [2/3] Moving old logs to logs\archive...
if not exist "logs\archive" mkdir "logs\archive"
for %%F in (logs\*.log.1 logs\*.log.2 logs\*.log.3 logs\*.log.4 logs\*.log.5) do move /y "%%F" "logs\archive\" >nul
for %%F in (logs\codex-*.log logs\local-server-*.log logs\missed-signal-restart-*.log logs\ngrok.*.log logs\server-*.log) do move /y "%%F" "logs\archive\" >nul
if exist "logs\error.log" move /y "logs\error.log" "logs\archive\error-before-20261130.log" >nul
if exist "logs\signal_audit.log" move /y "logs\signal_audit.log" "logs\archive\signal_audit-before-20261130.log" >nul
if exist "logs\execution_audit.log" move /y "logs\execution_audit.log" "logs\archive\execution_audit-before-20261130.log" >nul
echo   done.

echo.
echo [3/3] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000 and press Ctrl+F5.
echo  In SymbolCustom, open a config to see its run mode and pre-trade checklist.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  A step failed (see the message above). Logs were not moved and QuantMatrix was not started.
echo  If it says the server is running, close the QuantMatrix window and run this file again.
pause
exit /b 1
