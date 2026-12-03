@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: apply 2026-12-03 fix (unattended)
set "LOG=%CD%\logs\fix-20261203-run.log"
echo [%date% %time%] start > "%LOG%"
set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo Stopping the running QuantMatrix server (port 5000)...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":5000 .*LISTENING"') do (
  echo killing PID %%p >> "%LOG%"
  taskkill /PID %%p /F >> "%LOG%" 2>&1
  powershell -NoProfile -Command "Stop-Process -Id %%p -Force -ErrorAction SilentlyContinue" >> "%LOG%" 2>&1
)
timeout /t 8 /nobreak >nul
netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul
if not errorlevel 1 (
  echo SERVER STILL RUNNING - not continuing >> "%LOG%"
  echo The old server could not be stopped. Nothing was changed.
  timeout /t 30
  exit /b 1
)
echo SERVER STOPPED >> "%LOG%"

echo Running tests...
call "%NODE_EXE%" node_modules\jest\bin\jest.js paper-close-entry-anchor-20261203 paper-close-settlement broker-position-lifecycle >> "%LOG%" 2>&1
if errorlevel 1 (
  echo TESTS FAILED >> "%LOG%"
  echo Tests failed - not starting. See logs\fix-20261203-run.log
  timeout /t 30
  exit /b 1
)
echo TESTS OK >> "%LOG%"

echo Starting QuantMatrix...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo [%date% %time%] started >> "%LOG%"
timeout /t 10
exit /b 0
