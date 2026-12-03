@echo off
setlocal
cd /d "%~dp0..\..\.."
title QuantMatrix legacy cleanup
echo.
echo  QuantMatrix legacy cleanup (2026-11-30)
echo  ---------------------------------------
echo  This will:
echo    1. back up every file it touches to updates\2026-11-30\_cleanup-20261130\backup
echo    2. remove the old classic strategies, old paper scanning,
echo       old backtest engine and optimizer (92 files)
echo    3. update 37 files and add 1 (SymbolCustom live/paper/backtest keep working)
echo    4. switch the old Momentum GBPUSD live flag off
echo    5. start QuantMatrix again with start-fast.bat
echo  It does not trade, open, close or change any order.
echo  To undo: run updates\2026-11-30\_cleanup-20261130\restore-cleanup.bat
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo  QuantMatrix is still running on port 5000. Close it and run this file again.
  pause
  exit /b 1
)

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

"%NODE_EXE%" updates\2026-11-30\_cleanup-20261130\apply-cleanup.js apply
if errorlevel 1 goto :fail

echo.
echo  Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000 and press Ctrl+F5.
echo  The Strategies and Optimizer pages are gone; use SymbolCustom and Backtest.
pause
exit /b 0

:fail
echo.
echo  Nothing was started. See the message above.
pause
exit /b 1
