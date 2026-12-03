@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix memory fix
echo.
echo  QuantMatrix memory fix (2026-11-30)
echo  -----------------------------------
echo  Cause: data\history\decision_audit.db had grown to about 1 GB
echo  (1.07 million old scan records since May). The server loads the
echo  whole file into memory a few minutes after start, which is why
echo  memory went from about 250 MB to 1.6 GB and later 4.5 GB.
echo.
echo  This file will:
echo    1. keep only the last 7 days of decision_audit.db
echo       (the old file is MOVED to data\history\archive\, not deleted)
echo    2. start QuantMatrix again with start-fast.bat
echo  The new code (already in place) keeps 7 days automatically from now on
echo  and writes a [memory] line to logs\system.log every 30 minutes.
echo  It does not trade, open, close or change any order or setting.
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Trimming decision_audit.db (takes about 10-30 seconds)...
"%NODE_EXE%" scripts\trim-decision-audit.js --apply
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open the dashboard and press Start Paper Trading again (it does not resume by itself).
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  Nothing was changed (see the message above). QuantMatrix was not started.
pause
exit /b 1
