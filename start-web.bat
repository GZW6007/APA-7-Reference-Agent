@echo off
setlocal
cd /d "%~dp0"
set "APA_EXIT=1"
set "APA_BOOT_LOG=%~dp0startup-bootstrap.log"
set "APA_MAIN_LOG=%~dp0startup.log"
>"%APA_BOOT_LOG%" echo [Batch] APA 7 startup began: %DATE% %TIME%
if errorlevel 1 goto readonly
>"%APA_MAIN_LOG%" echo [Batch] Python has not started yet. See startup-bootstrap.log for details.
>>"%APA_BOOT_LOG%" echo [Batch] Project folder: "%CD%"
echo Starting APA 7 Reference Agent. Keep this window open.
echo Early errors: "%APA_BOOT_LOG%"
if not exist "launch.py" goto incomplete
if not exist ".venv\Scripts\python.exe" goto trypy
.venv\Scripts\python.exe -c "import sys, operator; print(sys.executable); raise SystemExit(operator.lt(sys.version_info[:2],(3,10)))" >>"%APA_BOOT_LOG%" 2>&1
if errorlevel 1 goto trypy
echo Using the existing Python environment.
.venv\Scripts\python.exe launch.py %* 2>>"%APA_BOOT_LOG%"
set "APA_EXIT=%ERRORLEVEL%"
goto finished
:trypy
where py >>"%APA_BOOT_LOG%" 2>&1
if errorlevel 1 goto usepython
py -3 -c "import sys, operator; print(sys.executable); raise SystemExit(operator.lt(sys.version_info[:2],(3,10)))" >>"%APA_BOOT_LOG%" 2>&1
if errorlevel 1 goto usepython
py -3 launch.py %* 2>>"%APA_BOOT_LOG%"
set "APA_EXIT=%ERRORLEVEL%"
goto finished
:usepython
where python >>"%APA_BOOT_LOG%" 2>&1
if errorlevel 1 goto missing
python -c "import sys, operator; print(sys.executable); raise SystemExit(operator.lt(sys.version_info[:2],(3,10)))" >>"%APA_BOOT_LOG%" 2>&1
if errorlevel 1 goto missing
python launch.py %* 2>>"%APA_BOOT_LOG%"
set "APA_EXIT=%ERRORLEVEL%"
goto finished
:missing
>>"%APA_BOOT_LOG%" echo [Batch] No working Python 3.10 or newer was found.
echo Python could not be started. Install Python 3.10 or newer, or repair your Python launcher.
goto finished
:incomplete
>>"%APA_BOOT_LOG%" echo [Batch] launch.py was not found. Extract the complete project before running this file.
echo launch.py was not found. Extract the complete project before running this file.
goto finished
:readonly
echo Cannot create a log in this folder. Extract the project into a folder you can write to, such as Desktop.
goto failurepause
:finished
if "%APA_EXIT%"=="0" goto done
echo.
echo Startup failed before or during Python execution.
type "%APA_BOOT_LOG%"
echo.
echo Please share startup-bootstrap.log and startup.log, or a screenshot of this window.
:failurepause
if "%APA7_NO_PAUSE%"=="1" goto done
pause
:done
endlocal & exit /b %APA_EXIT%
