@echo off
chcp 65001 >nul
cd /d "%~dp0"
call "%~dp0pc\findnode.cmd" || (pause & exit /b 1)
"%NODE%" "%~dp0pc\process.cjs" stop >nul
"%NODE%" "%~dp0pc\process.cjs" start >nul
timeout /t 2 /nobreak >nul
"%NODE%" "%~dp0pc\process.cjs" window
