@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix B+D $1000 plan 1
echo.
echo  $1,000 plan 1 for strategies B + D (2026-11-30)
echo  ---------------------------------------------
echo  This will:
echo    - keep on paper with 0.01-lot minimum: XAUUSD, XAGUSD (B), SPX500 (D)
echo    - set US30 and NAS100 (D) to off
echo    - skip any signal whose 0.01-lot stop would lose more than 15%% of balance
echo    - risk profile: stop new trades after 10%% daily loss, stop all after 35%% drawdown
echo  backups: data\trading\symbol_customs.db.bak-*  data\config\risk_profiles.db.bak-*
echo  Nothing is sent to the broker by this script.
echo.
echo  FIRST close the window that is running QuantMatrix (start.bat).
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Applying plan 1...
"%NODE_EXE%" scripts\apply-bd-minlot-plan-20261130.js --plan=1 --apply --confirm=APPLY_BD_MINLOT
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. You can close this window.
pause
exit /b 0

:fail
echo.
echo  The step failed (see the message above). QuantMatrix was not started.
echo  If it says the server is running, close the QuantMatrix window and run this file again.
pause
exit /b 1
