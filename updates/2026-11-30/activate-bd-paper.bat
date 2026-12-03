@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix B+D paper activation
echo.
echo  Put the new strategies B + D on paper (Elev8-Demo2), 2026-11-30
echo  ----------------------------------------------------------------
echo  This will create (if missing) and set to PAPER, 0.5%% risk per trade:
echo    XAUUSD_METALS_SQUEEZE_BREAKOUT_V1   (H1)
echo    XAGUSD_METALS_SQUEEZE_BREAKOUT_V1   (H1)
echo    US30_INDEX_RSI2_PULLBACK_V1         (D1)
echo    NAS100_INDEX_RSI2_PULLBACK_V1       (D1)
echo    SPX500_INDEX_RSI2_PULLBACK_V1       (D1)
echo  backup: data\trading\symbol_customs.db.bak-*
echo  Nothing is sent to the live account. Other configs are not changed.
echo.
echo  FIRST close the window that is running QuantMatrix (start.bat).
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Creating and enabling the five paper configs...
"%NODE_EXE%" scripts\activate-bd-paper-20261130.js --apply --confirm=ACTIVATE_BD_PAPER
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000 and press Ctrl+F5.
echo  The five configs show run mode "paper" in the SymbolCustom page.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  The step failed (see the message above). QuantMatrix was not started.
echo  If it says the server is running, close the QuantMatrix window and run this file again.
pause
exit /b 1
