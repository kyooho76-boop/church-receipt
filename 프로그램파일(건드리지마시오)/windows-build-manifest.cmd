@echo off
cd /d "%~dp0"
set MONTH_NAME=
set /p MONTH_NAME=월 폴더 이름을 입력하세요. 예: 26년 4월 : 
if "%MONTH_NAME%"=="" goto :fail
call npm run build:manifest -- --month-dir "receipts/%MONTH_NAME%"
if errorlevel 1 goto :fail
echo.
echo 매니페스트 생성이 완료되었습니다.
pause
exit /b 0

:fail
echo.
echo 매니페스트 생성 중 오류가 발생했습니다.
pause
exit /b 1
