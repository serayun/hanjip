@echo off
chcp 65001 >nul
cd /d "%~dp0"
call "%~dp0pc\findnode.cmd" || (pause & exit /b 1)
"%NODE%" "%~dp0pc\process.cjs" window-now
timeout /t 3 >nul
