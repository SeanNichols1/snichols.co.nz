@echo off
rem Builds the site and puts it live on Firebase Hosting.
rem Double-click it, or run it from any folder. It stops at the first step that fails.
rem "call" is needed because npm and firebase are batch files themselves.
setlocal
cd /d "%~dp0"
if not "%errorlevel%"=="0" goto failed

echo.
echo === 1 of 3: npm install ===
call npm install
if not "%errorlevel%"=="0" goto failed

echo.
echo === 2 of 3: npm run build ===
call npm run build
if not "%errorlevel%"=="0" goto failed

echo.
echo === 3 of 3: firebase deploy ===
call firebase deploy
if not "%errorlevel%"=="0" goto failed

echo.
echo Done. The new version of the site is live.
pause
exit /b 0

:failed
echo.
echo Stopped. The step above failed, so the steps after it were not run.
pause
exit /b 1
