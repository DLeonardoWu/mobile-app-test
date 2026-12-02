@echo off
setlocal
node "%~dp0src\cli.ts" %*
exit /b %ERRORLEVEL%
