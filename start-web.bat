@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 goto usepython
py -3 launch.py %*
set "APA_EXIT=%ERRORLEVEL%"
goto finished
:usepython
where python >nul 2>&1
if errorlevel 1 goto missing
python launch.py %*
set "APA_EXIT=%ERRORLEVEL%"
goto finished
:missing
echo Python was not found. Install Python 3.10 or newer, then try again.
set "APA_EXIT=1"
:finished
if "%APA_EXIT%"=="0" goto done
echo.
echo Startup failed. See startup.log in this folder for details.
pause
:done
endlocal & exit /b %APA_EXIT%
