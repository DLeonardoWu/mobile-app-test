@echo off
setlocal
pushd "%~dp0" || exit /b 1
node --experimental-strip-types "%~dp0src\cli.ts" %*
set "rc=%ERRORLEVEL%"
popd
exit /b %rc%
