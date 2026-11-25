@echo off
cd /d %~dp0
where node >nul 2>nul || (echo Zainstaluj Node.js 18+ z https://nodejs.org & pause & exit /b)
if not exist node_modules (echo Instaluje zaleznosci... & call npm install --omit=dev)
start "" http://localhost:3777
node server/index.js
pause
