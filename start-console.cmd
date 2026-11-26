@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not defined CW_PORT set "CW_PORT=17323"

if /i "%~1"=="status" goto status
if /i "%~1"=="check" goto status
if /i "%~1"=="url" goto address
if /i "%~1"=="address" goto address

where.exe node >nul 2>nul
if errorlevel 1 (
  echo Not found: Node.js. Install Node.js 20.11 or newer with npm.
  goto prepare_failed
)
node tools/prepare-console.mjs
if errorlevel 1 goto prepare_failed

rem ???????????????????????????????????????????
node tools/mitm-ca.mjs status
if errorlevel 1 echo Warning: capture CA check failed; capture may need certificate setup.
echo Local console: http://127.0.0.1:%CW_PORT%/
node src/app.mjs console
set "code=%ERRORLEVEL%"
popd
exit /b %code%

:prepare_failed
pause
popd
exit /b 1

:address
echo http://127.0.0.1:%CW_PORT%/
:hold
pause >nul
goto hold

:status
node tools/mitm-ca.mjs status
set "code=%ERRORLEVEL%"
popd
exit /b %code%
