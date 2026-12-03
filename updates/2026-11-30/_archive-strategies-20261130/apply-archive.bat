@echo off
setlocal
cd /d "%~dp0..\..\.."
title QuantMatrix strategy archive
echo.
echo  QuantMatrix strategy archive (2026-11-30)
echo  -----------------------------------------
echo  This will:
echo    1. back up everything it touches to updates\2026-11-30\_archive-strategies-20261130\backup
echo    2. move the 37 SymbolCustom configs that failed re-verification out of
echo       symbol_customs.db into symbol_customs.archived-20261130.db
echo    3. move their logic, research scripts and tests to archive\strategies-20261130
echo    4. keep US30 scalper, XAGUSD vol target, XAUUSD M15 squeeze, NAS100 ORM V4
echo    5. start QuantMatrix again with start-fast.bat
echo  It does not trade, open, close or change any order.
echo  To undo: run updates\2026-11-30\_archive-strategies-20261130\restore-archive.bat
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

"%NODE_EXE%" updates\2026-11-30\_archive-strategies-20261130\apply-archive.js apply
if errorlevel 1 goto :fail

echo.
echo  Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000 and press Ctrl+F5.
pause
exit /b 0

:fail
echo.
echo  Nothing was started. See the message above.
pause
exit /b 1
