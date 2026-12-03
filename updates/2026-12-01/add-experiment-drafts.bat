@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix add experiment drafts
echo.
echo  Add 13 experiment strategy drafts (research round 3, 2026-12-01)
echo  ----------------------------------------------------------------
echo  New logics: RSI2_REVERSION_BOTH_V1, INDEX_OPEN_DRIVE_V1,
echo              MONDAY_GAP_FADE_V1, SQUEEZE_BREAKOUT_D1_V1
echo  All are added with run mode OFF: nothing trades, paper or live.
echo  Existing configs are not changed.
echo  backup: data\trading\symbol_customs.db.bak-*-experiment-drafts
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Adding the drafts...
"%NODE_EXE%" scripts\add-experiment-drafts-20261201.js --apply --confirm=ADD_EXPERIMENT_DRAFTS
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000, press Ctrl+F5, then the SymbolCustom page.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  The step failed (see the message above). QuantMatrix was not started.
echo  If it says the server is running, close the QuantMatrix window and run this file again.
pause
exit /b 1
