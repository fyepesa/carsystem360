#!/usr/bin/env bash
# CarSystem360 · restauración de un respaldo hecho con scripts/respaldo.sh (control 7).
# Uso: scripts/restaurar.sh <archivo.dump> [cadena_destino]
# Destino: el segundo argumento, RESTAURAR_DATABASE_URL o DATABASE_URL de .env.
# Por seguridad se niega a restaurar sobre Supabase salvo con PERMITIR_PRODUCCION=si,
# y siempre pide escribir el nombre de la base antes de borrar y recrear sus tablas.
set -euo pipefail
cd "$(dirname "$0")/.."

ARCHIVO="${1:-}"
[ -f "$ARCHIVO" ] || { echo "Uso: scripts/restaurar.sh <archivo.dump> [cadena_destino]" >&2; exit 1; }
leer_env() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
URL="${2:-${RESTAURAR_DATABASE_URL:-$(leer_env DIRECT_URL)}}"
[ -z "$URL" ] && URL="$(leer_env DATABASE_URL)"
[ -z "$URL" ] && { echo "No hay base de destino." >&2; exit 1; }
URL="$(printf '%s' "$URL" | sed -E 's/[?&](pgbouncer|connection_limit|pool_timeout|schema)=[^&]*//g; s/\?&/?/; s/[?&]$//')"
command -v pg_restore >/dev/null || { echo "Falta pg_restore (cliente de PostgreSQL)." >&2; exit 1; }

# Verifica la integridad si existe el .sha256 del respaldo.
if [ -f "$ARCHIVO.sha256" ]; then
  if command -v sha256sum >/dev/null; then ACT=$(sha256sum "$ARCHIVO" | cut -d' ' -f1); else ACT=$(shasum -a 256 "$ARCHIVO" | cut -d' ' -f1); fi
  [ "$ACT" = "$(cut -d' ' -f1 "$ARCHIVO.sha256")" ] || { echo "✖ El SHA-256 no coincide: el respaldo está dañado o fue modificado." >&2; exit 1; }
  echo "✔ Integridad verificada (SHA-256)."
fi

HOST="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://([^@]*@)?([^:/?]+).*#\2#')"
BASE="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://[^/]*/([^?]*).*#\1#')"
if printf '%s' "$HOST" | grep -qi supabase && [ "${PERMITIR_PRODUCCION:-}" != "si" ]; then
  echo "✖ El destino es Supabase ($HOST). Restaure primero en una base de prueba." >&2
  echo "  Si de verdad quiere restaurar producción: PERMITIR_PRODUCCION=si scripts/restaurar.sh ..." >&2
  exit 1
fi
echo "Se borrarán y recrearán las tablas de la base «$BASE» en $HOST con el contenido de $(basename "$ARCHIVO")."
if [ "${CONFIRMAR:-}" != "$BASE" ]; then
  read -r -p "Escriba el nombre de la base para confirmar: " RESP
  [ "$RESP" = "$BASE" ] || { echo "Cancelado."; exit 1; }
fi

pg_restore --dbname="$URL" --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error "$ARCHIVO"
echo "✔ Restauración terminada. Conteo de control:"
psql "$URL" -At -F ' ' -c "SELECT 'Usuarios', count(*) FROM \"User\" UNION ALL SELECT 'Clientes', count(*) FROM \"Customer\" UNION ALL SELECT 'Productos', count(*) FROM \"Product\" UNION ALL SELECT 'Cotizaciones', count(*) FROM \"Quotation\" UNION ALL SELECT 'Auditoría', count(*) FROM \"AuditLog\"" 2>/dev/null | sed 's/^/  /' || true
