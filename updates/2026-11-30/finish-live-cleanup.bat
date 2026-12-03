@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix live cleanup
echo.
echo  QuantMatrix live-trading cleanup (2026-11-30)
echo  -------------------------------------------
echo  This will:
echo    1. archive the old Pepperstone GBPUSD position (#315047794)
echo    2. archive the old scope-only risk state rows (live, paper)
echo    3. add 3 settings to .env (backup in backups\.env.bak-20261130-cleanup)
echo    4. start QuantMatrix again with start-fast.bat
echo  It does not trade, open, close or change any order.
echo.
echo  FIRST close the window that is running QuantMatrix (start.bat).
echo.
pause

set "NODE_EXE=node"
if exist "%CD%\node-portable\node.exe" set "NODE_EXE=%CD%\node-portable\node.exe"

echo.
echo [1/4] Archiving positions from other accounts...
"%NODE_EXE%" scripts\archive-other-account-positions.js --keepLogin=44938841 --apply --confirm=ARCHIVE_OTHER_ACCOUNT_POSITIONS
if errorlevel 1 goto :fail

echo.
echo [2/4] Archiving legacy risk state rows...
"%NODE_EXE%" scripts\archive-legacy-risk-state.js --apply --confirm=ARCHIVE_LEGACY_RISK_STATE
if errorlevel 1 goto :fail

echo.
echo [3/4] Updating .env...
if not exist ".env" goto :noenv
if not exist "backups" mkdir "backups"
copy /y ".env" "backups\.env.bak-20261130-cleanup" >nul
if errorlevel 1 goto :fail
set "NEED_NEWLINE=1"
call :addenv TRADING_OPERATOR_USER_IDS IFjeGA2SdThy5lDB
call :addenv RISK_ACCOUNTING_ENTRY_MODE local_ledger
call :addenv MT5_BROKER_TIMEZONE Europe/Athens
echo   Now in .env:
findstr /b /c:"TRADING_OPERATOR_USER_IDS=" /c:"RISK_ACCOUNTING_ENTRY_MODE=" /c:"MT5_BROKER_TIMEZONE=" ".env"

echo.
echo [4/4] Starting QuantMatrix in a new window...
start "QuantMatrix MT5" cmd /k start-fast.bat
echo.
echo  Done. Open http://localhost:5000 and press Ctrl+F5.
echo  You can close this window.
pause
exit /b 0

:addenv
findstr /b /c:"%~1=" ".env" >nul
if not errorlevel 1 (
  echo   %~1 is already set, left unchanged.
  goto :eof
)
if defined NEED_NEWLINE (
  >>".env" echo.
  set "NEED_NEWLINE="
)
>>".env" echo %~1=%~2
echo   added %~1
goto :eof

:noenv
echo.
echo  .env was not found in this folder. Nothing in .env was changed.
pause
exit /b 1

:fail
echo.
echo  A step failed (see the message above). Later steps were not run.
echo  If it says the server is running, close the QuantMatrix window and run this file again.
pause
exit /b 1
