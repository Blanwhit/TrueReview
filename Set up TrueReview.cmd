@echo off
cd /d "%~dp0"
title TrueReview
where node >nul 2>nul || (echo Node.js 22 or newer is needed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --no-audit --no-fund
node firefox\starter\setup.mjs
pause
