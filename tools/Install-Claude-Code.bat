@echo off
chcp 65001 >nul
title Install Claude Code
echo Installing Claude Code (official installer)...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
echo.
if not exist "%USERPROFILE%\.local\bin\claude.exe" (echo Install did not finish. Ask in the Hanjip Forum tab with "Copy status". & pause & exit /b 1)
echo Starting Claude Code once to log in with your Claude account. After login, type /exit and press Enter.
"%USERPROFILE%\.local\bin\claude.exe"
echo.
echo Done. Go back to Hanjip and add the member again.
pause
