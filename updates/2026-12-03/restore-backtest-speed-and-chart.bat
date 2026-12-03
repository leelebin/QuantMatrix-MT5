@echo off
setlocal
cd /d "%~dp0..\.."
title QuantMatrix: undo faster backtest + new chart (2026-12-03)
echo.
echo  This puts back public\index.html and the US30 strategy file from
echo  backups\backtest-speed-20261203\ (state before the 2026-12-03 change).
echo  Close QuantMatrix first, then start it again with start-fast.bat.
echo.
pause
set "B=backups\backtest-speed-20261203"
copy /y "%B%\index.html.bak-20261203" "public\index.html" || goto :fail
copy /y "%B%\Us30ProbabilityRangeScalperV1.js.bak-20261203" "src\symbolCustom\logics\Us30ProbabilityRangeScalperV1.js" || goto :fail
echo.
echo  Restored. Start QuantMatrix again with start-fast.bat and press Ctrl+F5 in the browser.
pause
exit /b 0

:fail
echo  Restore FAILED. Send a screenshot of this window.
pause
exit /b 1
