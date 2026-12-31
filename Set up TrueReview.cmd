@echo off
cd /d "%~dp0"
title TrueReview
if not exist server.js echo This is still inside the ZIP. Right-click the ZIP, choose "Extract All", and open this file in the new folder. & echo. & pause & exit /b 1
where node >nul 2>nul || (echo Node.js is missing. Install it from https://nodejs.org and open this file again. & start "" https://nodejs.org & echo. & pause & exit /b 1)
node -e "process.exit(parseInt(process.versions.node) < 22 ? 1 : 0)" || (echo Your Node.js is too old. Install the newest one from https://nodejs.org and open this file again. & start "" https://nodejs.org & echo. & pause & exit /b 1)
if not exist node_modules echo Downloading what the app needs. This takes a moment... & call npm install --no-audit --no-fund --loglevel=error || (echo. & echo The download failed. Check your internet connection and open this file again. & echo. & pause & exit /b 1)
node firefox\starter\setup.mjs || (echo. & echo Setup failed. Send a picture of this window to whoever gave you the app. & echo. & pause & exit /b 1)
echo Press any key to close this window.
pause >nul
