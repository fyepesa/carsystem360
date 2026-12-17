#!/usr/bin/env bash
# CarSystem360 · respaldo de la base PostgreSQL (control 7).
# Uso: scripts/respaldo.sh [carpeta_destino]        (por defecto ./respaldos)
# Toma la conexión de RESPALDO_DATABASE_URL, DIRECT_URL o DATABASE_URL (en ese orden), del entorno o de .env.
# En Supabase use la conexión de sesión (puerto 5432), no el pooler de transacción (6543).
# Requiere pg_dump de la misma versión mayor del servidor o superior (Supabase: PostgreSQL 17).
set -euo pipefail
cd "$(dirname "$0")/.."

leer_env() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
URL="${RESPALDO_DATABASE_URL:-${DIRECT_URL:-$(leer_env DIRECT_URL)}}"
[ -z "$URL" ] && URL="${DATABASE_URL:-$(leer_env DATABASE_URL)}"
[ -z "$URL" ] && { echo "No hay cadena de conexión (DIRECT_URL o DATABASE_URL)." >&2; exit 1; }
# pg_dump no entiende los parámetros propios de Prisma/pgbouncer.
URL="$(printf '%s' "$URL" | sed -E 's/[?&](pgbouncer|connection_limit|pool_timeout|schema)=[^&]*//g; s/\?&/?/; s/[?&]$//')"
command -v pg_dump >/dev/null || { echo "Falta pg_dump (cliente de PostgreSQL)." >&2; exit 1; }

DEST="${1:-respaldos}"
mkdir -p "$DEST"
ARCHIVO="$DEST/carsystem360-$(date +%Y%m%d-%H%M%S).dump"
HOST="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@]*@)?([^:/?]+).*#\2#')"
echo "Respaldando esquemas public y t_* (empresas) de $HOST → $ARCHIVO"
trap 'rm -f "$ARCHIVO"' ERR
pg_dump "$URL" --schema=public --schema='t_*' --format=custom --no-owner --no-privileges --file="$ARCHIVO"

trap - ERR
TABLAS=$(pg_restore --list "$ARCHIVO" | grep -c ' TABLE DATA ' || true)
if command -v sha256sum >/dev/null; then SUMA=$(sha256sum "$ARCHIVO" | cut -d' ' -f1); else SUMA=$(shasum -a 256 "$ARCHIVO" | cut -d' ' -f1); fi
printf '%s  %s\n' "$SUMA" "$(basename "$ARCHIVO")" > "$ARCHIVO.sha256"
echo "✔ Respaldo listo: $(du -h "$ARCHIVO" | cut -f1), $TABLAS tablas con datos, SHA-256 $SUMA"
echo "  Guárdelo fuera del repositorio: contiene datos personales (Ley 1581)."
