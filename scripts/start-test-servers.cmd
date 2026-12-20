@echo off
rem Starts the whole Ops Portal on this computer with a temporary database and sample accounts.
rem Nothing real is touched. Close the windows it opens to stop everything.
rem Double-click this file, or run it from the project folder: scripts\start-test-servers.cmd

cd /d "%~dp0.."

rem Fixed authenticator secret for the sample manager, so you can log in without a phone (see docs/qa/manual-testing.md)
set TEST_MANAGER_MFA_SECRET=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP
rem Port 5050, so it never clashes with a normal "npm run dev:api" on port 5000
set PORT=5050
set VITE_BACKEND_URL=http://localhost:5050
rem Also lets the plain-http employee portal on 3012 talk to the API (see below)
set FRONTEND_EMPLOYEE_LOCAL_URL=http://localhost:3012
rem Use apps\api\local-test.env (real Jira, GitHub, Slack) and scripts\local-test-team.json if they exist
set USE_LOCAL_TEST_ENV=1

start "API (port 5050)" cmd /k "cd apps\api && node scripts\local_test_server.js"
timeout /t 8 /nobreak >nul
start "Admin portal (3000)" cmd /k "cd apps\admin && npx vite --port 3000 --strictPort"
start "Manager portal (3001)" cmd /k "cd apps\manager && npx vite --port 3001 --strictPort"
start "Employee portal (3002)" cmd /k "cd apps\employee && npx vite --port 3002 --strictPort"
rem Same employee portal on plain http, for a browser that refuses the self-signed certificate of https://localhost:3002
start "Employee portal, http (3012)" cmd /k "cd apps\employee && set EMPLOYEE_HTTP=1&& npx vite --port 3012 --strictPort"

echo.
echo Wait until the API window shows "Sample accounts", then open:
echo   Admin     http://localhost:3000    admin@test.local
echo   Manager   http://localhost:3001    manager@test.local
echo   Employee  https://localhost:3002   employee@test.local   (or http://localhost:3012)
echo Password for all: Test@1234
echo.
pause
