@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: US30 scalper live -^> paper + instruments fix (2026-11-30)
echo.
echo  QuantMatrix change (2026-11-30)
echo  -------------------------------
echo  This will:
echo    1. US30_PROBABILITY_RANGE_SCALPER_V1: run mode live -^> paper,
echo       spreadPointSize 0.01 -^> 0.1 (Elev8 point). No other config is changed.
echo       backup: data\trading\symbol_customs.db.bak-*-us30-to-paper
echo    2. Restart QuantMatrix so it also loads the corrected src\config\instruments.js
echo       (already edited; backup in backups\instruments.js.bak-20261130-verify).
echo  It does not trade, open, close or change any order or position.
echo  (Checked 2026-11-30 09:30 UTC: no open live position, no pending order on Elev8.)
echo.
echo  FIRST close the window that is running QuantMatrix (start.bat / start-fast.bat).
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Changing US30_PROBABILITY_RANGE_SCALPER_V1 ...
"%NODE_EXE%" scripts\set-us30-scalper-paper-20261130.js --apply --confirm=US30_SCALPER_TO_PAPER
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000, press Ctrl+F5, and check that US30 scalper shows "paper".
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  FAILED - nothing was started. If it says the server is still running, close it and run this again.
echo  The record is unchanged unless "verified": true was printed above.
pause
exit /b 1
