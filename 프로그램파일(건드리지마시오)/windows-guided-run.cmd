@echo off
cd /d "%~dp0"
call npm run run
if errorlevel 1 goto :fail
echo.
echo 실행이 완료되었습니다.
pause
exit /b 0

:fail
echo.
echo 실행 중 오류가 발생했습니다.
pause
exit /b 1
