@echo off
REM CarSystem360 - arranque en un solo comando (Windows).
REM Uso: iniciar.bat            (prepara todo y levanta la app en http://localhost:3000)
REM      iniciar.bat --produccion ^| --sin-arrancar
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js 20 o superior: https://nodejs.org
  exit /b 1
)
node scripts\iniciar.mjs %*
