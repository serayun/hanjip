@echo off
chcp 65001 >nul
call "%~dp0pc\findnode.cmd" || (pause & exit /b 1)
"%NODE%" "%~dp0pc\process.cjs" stop
rem 창이 남아 있으면 한집 폴더를 지울 수 없어서(깨끗한 PC 시험 11-17) 몇 초 뒤 스스로 닫는다
timeout /t 4 >nul
