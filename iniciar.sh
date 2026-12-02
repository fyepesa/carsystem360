#!/usr/bin/env bash
# CarSystem360 · arranque en un solo comando (Linux / macOS / Git Bash).
# Uso: ./iniciar.sh            → prepara todo y levanta la app en http://localhost:3000
#      ./iniciar.sh --produccion | --sin-arrancar
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Falta Node.js 20 o superior: https://nodejs.org" >&2
  exit 1
fi
exec node scripts/iniciar.mjs "$@"
