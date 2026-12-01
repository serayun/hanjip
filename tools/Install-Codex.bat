@echo off
chcp 65001 >nul
title Install Codex CLI
call "%~dp0..\pc\findnode.cmd" || (pause & exit /b 1)
echo Installing Codex CLI (official npm package @openai/codex)...
call "%NPM%" install -g @openai/codex
echo.
if not exist "%APPDATA%\npm\codex.cmd" (echo Install did not finish. Ask in the Hanjip Forum tab with "Copy status". & pause & exit /b 1)
echo Logging in. A browser opens: choose "Sign in with ChatGPT".
call "%APPDATA%\npm\codex.cmd" login
echo.
echo Done. Go back to Hanjip and add the member again.
pause
