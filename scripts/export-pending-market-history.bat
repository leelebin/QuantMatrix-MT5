@echo off
setlocal
set "QM_HISTORY_PYTHON=%LOCALAPPDATA%\Python\pythoncore-3.14-64\python.exe"
if not exist "%QM_HISTORY_PYTHON%" (
    echo The project Python installation could not be found.
    pause
    exit /b 1
)
"%QM_HISTORY_PYTHON%" -B "%~dp0export-pending-market-history.py"
set "QM_HISTORY_EXIT=%ERRORLEVEL%"
echo Export exit code: %QM_HISTORY_EXIT%
pause
exit /b %QM_HISTORY_EXIT%
