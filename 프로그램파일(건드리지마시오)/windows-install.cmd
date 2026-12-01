@echo off
cd /d "%~dp0"
call :find_npm
if errorlevel 1 call :install_node
call :find_npm
if errorlevel 1 goto :no_npm
echo [1/2] npm install
call npm install
if errorlevel 1 goto :fail
echo [2/2] npm run setup
call npm run setup
if errorlevel 1 goto :fail
echo.
echo Install completed.
goto :done

:find_npm
where npm >nul 2>nul
if not errorlevel 1 exit /b 0
rem Node.js installed in this session is not on PATH yet.
if not exist "%ProgramFiles%\nodejs\npm.cmd" exit /b 1
set "PATH=%ProgramFiles%\nodejs;%PATH%"
exit /b 0

:install_node
echo.
echo Node.js was not found. Installing Node.js LTS automatically.
echo This needs the internet and takes a few minutes.
echo If Windows asks for permission, click "Yes".
echo.
where winget >nul 2>nul
if errorlevel 1 goto :install_node_msi
winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements
call :find_npm
if not errorlevel 1 exit /b 0

:install_node_msi
echo Downloading the Node.js installer from nodejs.org...
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\scripts\install-node-windows.ps1"
exit /b 0

:fail
echo.
echo Install failed.
goto :pause_and_fail

:no_npm
echo.
echo Node.js could not be installed automatically.
echo Check the internet connection and run this file again,
echo or install the LTS version from https://nodejs.org and run this file again.
goto :pause_and_fail

:done
if "%WRAPPED_LAUNCH%"=="1" exit /b 0
pause
exit /b 0

:pause_and_fail
if "%WRAPPED_LAUNCH%"=="1" exit /b 1
pause
exit /b 1
