@echo off
chcp 65001 >nul
call "%~dp0..\pc\findnode.cmd" || (pause & exit /b 1)
"%NODE%" "%~dp0..\pc\process.cjs" autostart-off
pause
