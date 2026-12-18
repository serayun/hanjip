@echo off
chcp 65001 >nul
title Hanjip - link to GitHub for updates
cd /d "%~dp0..\"
where git >nul 2>nul || (echo Git is not installed. Ask in the Hanjip Forum tab (Copy status info). & pause & exit /b 1)
if exist ".git" (echo This folder is already linked. & goto status)
echo.
echo Linking this Hanjip folder to GitHub (serayun/hanjip).
echo If a GitHub sign-in window opens, sign in with your GitHub account and allow it.
echo Your settings and data in .local are not touched.
echo.
rem A clone from an earlier try is reused (Git hides .git, so unhide it before moving).
if exist ".hanjip-link-tmp\.git\HEAD" goto move
if exist ".hanjip-link-tmp" rmdir /s /q ".hanjip-link-tmp"
git clone --quiet --no-checkout --branch main https://github.com/serayun/hanjip.git ".hanjip-link-tmp" || (echo Could not reach GitHub or sign-in failed. Ask in the Hanjip Forum tab (Copy status info). & pause & exit /b 1)
:move
attrib -h ".hanjip-link-tmp\.git" >nul 2>nul
move ".hanjip-link-tmp\.git" ".git" >nul || (echo Could not move the link folder. Ask in the Hanjip Forum tab (Copy status info). & pause & exit /b 1)
attrib +h ".git" >nul 2>nul
rmdir ".hanjip-link-tmp"
git reset --quiet --mixed HEAD
rem Files you changed by hand are kept first, so linking never erases them: git stash saves every file that differs.
git diff --quiet || git -c user.name=Hanjip -c user.email=hanjip@localhost stash push --quiet -m "Hanjip: this folder before linking" || (echo Could not keep your changed files, so nothing was replaced. Ask in the Hanjip Forum tab - Copy status info. & pause & exit /b 1)
git diff --quiet || (echo Changed files are still here, so nothing was replaced. Ask in the Hanjip Forum tab - Copy status info. & pause & exit /b 1)
git stash list | findstr /c:"this folder before linking" >nul && echo Files that differed from GitHub were kept. To see them: git stash show -p
git checkout --quiet -- .
:status
echo.
git log -1 --format="Linked. Current version: %%h %%s"
git status --short --untracked-files=no
echo.
echo Done. From now on: Hanjip settings - Update - Check, then Get.
pause
