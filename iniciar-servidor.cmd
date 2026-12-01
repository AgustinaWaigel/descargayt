@echo off
title Bajada - servidor
rem Levanta el backend en esta computadora para que lo use la app publicada en Vercel.
rem El tunel (Tailscale Funnel) queda configurado en segundo plano y no hace falta abrirlo.

set FRONTEND_URL=https://descargayt.vercel.app
cd /d "%~dp0backend"

if not exist node_modules (
  echo Instalando dependencias del backend...
  call npm install
)

echo.
echo Servidor encendido. Dejá esta ventana abierta mientras uses la app.
echo Para apagarlo, cerrá la ventana.
echo.
call npx tsx src/index.ts
pause
