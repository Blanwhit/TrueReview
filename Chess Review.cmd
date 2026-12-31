@echo off
cd /d "%~dp0"
title Chess Review
where node >nul 2>nul || (echo Node.js 22 or newer is needed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --no-audit --no-fund
node server.js --open
if errorlevel 1 pause
