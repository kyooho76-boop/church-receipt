@echo off
cd /d "%~dp0"
call :find_npm
if errorlevel 1 goto :no_npm
if not exist "node_modules" goto :not_installed
call npm run run
if errorlevel 1 goto :fail
echo.
echo Run completed.
goto :done

:find_npm
where npm >nul 2>nul
if not errorlevel 1 exit /b 0
if not exist "%ProgramFiles%\nodejs\npm.cmd" exit /b 1
set "PATH=%ProgramFiles%\nodejs;%PATH%"
exit /b 0

:fail
echo.
echo Run failed.
goto :pause_and_fail

:no_npm
echo.
echo Node.js was not found.
echo Run file number 1 (first-time install) first. It installs Node.js automatically.
goto :pause_and_fail

:not_installed
echo.
echo The program is not installed yet.
echo Run file number 1 (first-time install) first.
goto :pause_and_fail

:done
if "%WRAPPED_LAUNCH%"=="1" exit /b 0
pause
exit /b 0

:pause_and_fail
if "%WRAPPED_LAUNCH%"=="1" exit /b 1
pause
exit /b 1
