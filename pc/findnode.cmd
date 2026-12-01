@echo off
rem Sets NODE (node.exe) and NPM (npm.cmd). Asks to install Node.js LTS with winget if it is missing or too old.
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if defined NODE (
  "%NODE%" -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)" >nul 2>nul
  if errorlevel 1 (echo Node.js is too old. Hanjip needs Node.js 22 or newer. & set "NODE=")
)
if defined NODE goto found
echo.
echo Hanjip needs Node.js 22 or newer.
where winget >nul 2>nul
if errorlevel 1 goto manual
choice /c YN /m "Install Node.js LTS now with winget"
if errorlevel 2 goto manual
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if exist "%ProgramFiles%\nodejs\node.exe" (set "NODE=%ProgramFiles%\nodejs\node.exe" & goto found)
:manual
echo Please install Node.js LTS from https://nodejs.org and run this file again.
start "" https://nodejs.org
exit /b 1
:found
for %%d in ("%NODE%") do set "NPM=%%~dpdnpm.cmd"
exit /b 0
