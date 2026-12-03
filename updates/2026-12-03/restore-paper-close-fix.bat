@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: undo paper close reconciliation fix (2026-12-03)
echo.
echo  This puts back the 7 code files from backups\paper-close-recon-20261203\
echo  (state before the 2026-12-03 fix). Close QuantMatrix first.
echo.
pause
set "B=backups\paper-close-recon-20261203"
copy /y "%B%\brokerSettlementContract.js.bak-20261203" "src\utils\brokerSettlementContract.js" || goto :fail
copy /y "%B%\riskAccountingJournal.js.bak-20261203" "src\services\riskAccountingJournal.js" || goto :fail
copy /y "%B%\positionCloseCoordinator.js.bak-20261203" "src\services\positionCloseCoordinator.js" || goto :fail
copy /y "%B%\paperTradingService.js.bak-20261203" "src\services\paperTradingService.js" || goto :fail
copy /y "%B%\tradeExecutor.js.bak-20261203" "src\services\tradeExecutor.js" || goto :fail
copy /y "%B%\mt5Service.js.bak-20261203" "src\services\mt5Service.js" || goto :fail
copy /y "%B%\mt5_bridge.py.bak-20261203" "mt5_bridge.py" || goto :fail
echo.
echo  Restored. Start QuantMatrix with start-fast.bat.
pause
exit /b 0
:fail
echo  Copy failed - nothing else was changed.
pause
exit /b 1
