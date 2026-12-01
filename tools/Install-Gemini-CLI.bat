@echo off
chcp 65001 >nul
title Install Gemini CLI
call "%~dp0..\pc\findnode.cmd" || (pause & exit /b 1)
echo Installing Gemini CLI (official npm package @google/gemini-cli)...
call "%NPM%" install -g @google/gemini-cli
echo.
if not exist "%APPDATA%\npm\gemini.cmd" (echo Install did not finish. Ask in the Hanjip Forum tab with "Copy status". & pause & exit /b 1)
echo Starting Gemini CLI once to log in with Google. After login, type /quit and press Enter.
call "%APPDATA%\npm\gemini.cmd"
echo.
echo Done. Go back to Hanjip and add the member again.
pause
