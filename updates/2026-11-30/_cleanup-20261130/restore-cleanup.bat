@echo off
setlocal
cd /d "%~dp0..\..\.."
title QuantMatrix cleanup restore
echo.
echo  This puts back every file from before the 2026-11-30 cleanup.
echo  (Momentum GBPUSD stays live=off.)
echo  FIRST close the window that is running QuantMatrix.
echo.
pause
netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul
if not errorlevel 1 (
  echo  QuantMatrix is still running on port 5000. Close it and run this file again.
  pause
  exit /b 1
)
set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"
"%NODE_EXE%" updates\2026-11-30\_cleanup-20261130\apply-cleanup.js restore
pause
