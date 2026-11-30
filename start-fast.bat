@echo off
setlocal

cd /d "%~dp0"
set "PROJECT_DIR=%CD%"
set "NODE_EXE=node"

if exist "%PROJECT_DIR%\node-portable\node.exe" (
  set "NODE_EXE=%PROJECT_DIR%\node-portable\node.exe"
)

echo [INFO] Fast start: skipping git pull, npm install, npm test, and build steps.
echo [INFO] Starting QuantMatrix server...
"%NODE_EXE%" src\server.js

endlocal
