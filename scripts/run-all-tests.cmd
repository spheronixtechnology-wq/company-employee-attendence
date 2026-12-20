@echo off
rem Runs every automated check on this computer: API tests, lint, the three web builds and the browser tests.
rem Uses a temporary database each time; nothing real is touched. Full output goes to the logs folder.
rem Double-click this file, or run it from the project folder: scripts\run-all-tests.cmd

cd /d "%~dp0.."
if not exist logs mkdir logs

echo [1/4] API tests (unit + API, about 3-5 minutes)...
call npm test --prefix apps/api > logs\api-tests.log 2>&1
set API=%errorlevel%
findstr /b /c:"Tests:" /c:"Test Suites:" logs\api-tests.log

echo [2/4] Lint...
call npm run lint > logs\lint.log 2>&1
set LINT=%errorlevel%

echo [3/4] Building the three portals...
call npm run build:all > logs\build.log 2>&1
set BUILD=%errorlevel%

echo [4/4] Browser tests (opens nothing; uses your installed Chrome in the background)...
call npm run test:e2e > logs\e2e.log 2>&1
set E2E=%errorlevel%
findstr /r /c:"passed" /c:"failed" /c:"flaky" logs\e2e.log

echo.
echo Results (0 = passed):  API %API%   Lint %LINT%   Build %BUILD%   Browser %E2E%
echo Details: logs\api-tests.log, logs\lint.log, logs\build.log, logs\e2e.log
echo %API% %LINT% %BUILD% %E2E% > logs\summary.txt
pause
