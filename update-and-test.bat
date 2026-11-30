@echo off
setlocal

cd /d "%~dp0"
set "PROJECT_DIR=%CD%"
set "NPM_CMD=npm"

if exist "%PROJECT_DIR%\node-portable\npm.cmd" (
  set "NPM_CMD=%PROJECT_DIR%\node-portable\npm.cmd"
)

echo [INFO] Pulling latest changes...
git pull
if errorlevel 1 exit /b %errorlevel%

if exist package-lock.json (
  echo [INFO] Installing dependencies from lockfile...
  call "%NPM_CMD%" ci
) else (
  echo [INFO] Installing dependencies...
  call "%NPM_CMD%" install
)
if errorlevel 1 exit /b %errorlevel%

echo [INFO] Running test suite...
call "%NPM_CMD%" test

endlocal
