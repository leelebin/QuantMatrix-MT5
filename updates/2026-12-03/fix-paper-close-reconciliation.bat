@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: paper close reconciliation fix (2026-12-03)
echo.
echo  QuantMatrix fix (2026-12-03)
echo  ----------------------------
echo  Problem: log repeated "[PaperTrading] Close reconciliation pending:
echo  BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE" (about 180 times / 15 min).
echo  Cause: 3 paper US30 SELL trades (12-02) were closed by the system 1 second
echo  after opening, because SL/TP were not rounded to the symbol price digits
echo  (broker stored 51357.3, we expected 51357.30032579708). Locally they stayed
echo  "open" and their close could never be booked.
echo.
echo  The code is already changed (backup: backups\paper-close-recon-20261203\).
echo  This file will:
echo    1. run the related tests (about 10 seconds)
echo    2. start QuantMatrix again with start-fast.bat
echo  It does not open or close any order by itself.
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Running tests...
call "%NODE_EXE%" node_modules\jest\bin\jest.js paper-close-entry-anchor-20261203 paper-close-settlement broker-position-lifecycle
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open the dashboard and press Start Paper Trading again.
echo  Within about 1 minute the 3 US30 trades should be booked as closed
echo  (about -0.33, -0.33, -0.43 USD) and the error should stop.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  Tests FAILED - QuantMatrix was not started. Send a screenshot of this window.
echo  To undo the code change run restore-paper-close-fix.bat
pause
exit /b 1
