@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix Telegram upgrade
echo.
echo  QuantMatrix Telegram upgrade (2026-11-30)
echo  -----------------------------------------
echo  The new code is already in place. This file will:
echo    1. turn on the Telegram bot commands in .env
echo       (/status /positions /today /stop; only your own chat can use them)
echo       backup: backups\.env.bak-*-telegram
echo    2. start QuantMatrix again with start-fast.bat
echo  It does not trade, open, close or change any order.
echo.
echo  FIRST close the window that is running QuantMatrix.
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/2] Updating .env...
"%NODE_EXE%" scripts\enable-telegram-commands.js
if errorlevel 1 goto :fail

echo.
echo [2/2] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. About 2 minutes after start Telegram gets one startup summary.
echo  Then send /menu to the bot to try the buttons.
echo  You can close this window.
pause
exit /b 0

:fail
echo.
echo  .env was not changed (see the message above). QuantMatrix was not started.
pause
exit /b 1
