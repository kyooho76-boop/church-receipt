@echo off
cd /d "%~dp0"
call :find_program_dir
if errorlevel 1 goto :missing
echo [1/2] Starting installer...
set WRAPPED_LAUNCH=1
call "%PROGRAM_DIR%\windows-install.cmd"
set WRAPPED_LAUNCH=
if errorlevel 1 goto :fail
echo.
echo Install completed.
echo Next time, double-click file number 2 (monthly run).
pause
exit /b 0

:find_program_dir
rem Finds the program folder without spelling its (Korean) name in this file.
set "PROGRAM_DIR="
for /d %%D in (*) do if exist "%%~fD\windows-install.cmd" set "PROGRAM_DIR=%%~fD"
if not defined PROGRAM_DIR exit /b 1
exit /b 0

:missing
echo.
echo The program folder was not found. Unzip the whole zip file first.
pause
exit /b 1

:fail
echo.
echo Install failed.
pause
exit /b 1
