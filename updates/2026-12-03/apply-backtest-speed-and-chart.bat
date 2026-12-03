@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: faster backtest + smooth backtest chart (2026-12-03)
echo.
echo  QuantMatrix update (2026-12-03)
echo  -------------------------------
echo  1. US30 range scalper backtest: about 6x faster, same trades and results.
echo  2. Backtest candle chart: new canvas chart (Lightweight Charts),
echo     smooth drag and zoom over the full raw candle history.
echo.
echo  The code is already changed (backup: backups\backtest-speed-20261203\).
echo  This file will:
echo    1. run the related tests (about 20 seconds)
echo    2. start QuantMatrix again with start-fast.bat
echo  It does not open or close any order.
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Running tests...
call "%NODE_EXE%" node_modules\jest\bin\jest.js backtest-lw-chart us30-probability-range-scalper backtest-page-utils backtest-history-frontend-contract symbol-custom-backtest-queue-frontend-contract symbol-custom-backtest-runner-service us30-real-logic-backtest-parity
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. In the browser press Ctrl+F5 once on the Backtest page so it loads
echo  the new chart. Paper trading: press Start Paper Trading again if needed.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  Tests FAILED - QuantMatrix was not started. Send a screenshot of this window.
echo  To undo the change run restore-backtest-speed-and-chart.bat
pause
exit /b 1
