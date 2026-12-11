#!/usr/bin/env bash
# CarSystem360 · simulacro de restauración: respalda la base de ORIGEN (solo lectura), restaura el respaldo
# en una base DESECHABLE y compara tabla por tabla. Lo usa el flujo «Respaldo diario» de GitHub Actions.
#
# Uso: ORIGEN_URL=... DESTINO_URL=... scripts/simulacro-restauracion.sh [carpeta]
#   ORIGEN_URL  base a respaldar (en Supabase: conexión de sesión, puerto 5432). Solo se lee.
#   DESTINO_URL base de prueba vacía. Nunca Supabase: restaurar.sh lo bloquea.
# Deja en la carpeta (por defecto ./respaldos): el .dump, su .sha256, resultado.json y resumen.md.
# Sale con código 1 si alguna verificación falla.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${ORIGEN_URL:?Falta ORIGEN_URL}"
: "${DESTINO_URL:?Falta DESTINO_URL}"
DEST="${1:-respaldos}"
mkdir -p "$DEST"
INICIO=$(date +%s)
limpiar() { printf '%s' "$1" | sed -E 's/[?&](pgbouncer|connection_limit|pool_timeout|schema)=[^&]*//g; s/\?&/?/; s/[?&]$//'; }
ORIGEN="$(limpiar "$ORIGEN_URL")"
DESTINO="$(limpiar "$DESTINO_URL")"

# Conteo exacto por tabla del esquema public (una consulta, solo lectura).
CONTEO_SQL="SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
ESTRUCTURA_SQL="SELECT 'tablas ' || count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'
UNION ALL SELECT 'llaves_foraneas ' || count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='f'
UNION ALL SELECT 'llaves_primarias ' || count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='p'
UNION ALL SELECT 'unicos ' || count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='u'
UNION ALL SELECT 'indices ' || count(*) FROM pg_indexes WHERE schemaname='public'
UNION ALL SELECT 'enums ' || count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e'"

contar() { psql "$1" -X -At -v ON_ERROR_STOP=1 -c "SET default_transaction_read_only = on" -c "$CONTEO_SQL" | grep -v '^SET$'; }
estructura() { psql "$1" -X -At -v ON_ERROR_STOP=1 -c "$ESTRUCTURA_SQL"; }

echo "1/5 Conteo en origen (antes del respaldo)"
contar "$ORIGEN" > "$DEST/antes.txt"
estructura "$ORIGEN" > "$DEST/estructura-origen.txt"

echo "2/5 Respaldo (pg_dump)"
RESPALDO_DATABASE_URL="$ORIGEN" scripts/respaldo.sh "$DEST" | tee "$DEST/respaldo.log"
DUMP="$(ls -t "$DEST"/carsystem360-*.dump | head -1)"

echo "3/5 Conteo en origen (después del respaldo)"
contar "$ORIGEN" > "$DEST/despues.txt"

echo "4/5 Restauración en la base desechable"
BASE="$(printf '%s' "$DESTINO" | sed -E 's#^[a-z]+://[^/]*/([^?]*).*#\1#')"
CONFIRMAR="$BASE" scripts/restaurar.sh "$DUMP" "$DESTINO" > "$DEST/restauracion.log" 2>&1 || { cat "$DEST/restauracion.log"; echo "✖ La restauración falló."; exit 1; }
cat "$DEST/restauracion.log"

echo "5/5 Comparación"
contar "$DESTINO" > "$DEST/restaurado.txt"
estructura "$DESTINO" > "$DEST/estructura-destino.txt"

FALLAS=0
TABLAS=0
FILAS=0
{
  echo "| Tabla | Origen | Restaurado | Resultado |"
  echo "|---|---:|---:|---|"
} > "$DEST/tabla.md"
while read -r TABLA ANTES; do
  DESPUES=$(awk -v t="$TABLA" '$1==t{print $2}' "$DEST/despues.txt")
  RESTAURADO=$(awk -v t="$TABLA" '$1==t{print $2}' "$DEST/restaurado.txt")
  TABLAS=$((TABLAS + 1))
  [ -z "$DESPUES" ] && DESPUES=$ANTES
  MIN=$(( ANTES < DESPUES ? ANTES : DESPUES )); MAX=$(( ANTES > DESPUES ? ANTES : DESPUES ))
  if [ -z "$RESTAURADO" ]; then
    RES="✖ falta la tabla"; FALLAS=$((FALLAS + 1)); RESTAURADO="—"
  elif [ "$RESTAURADO" -ge "$MIN" ] && [ "$RESTAURADO" -le "$MAX" ]; then
    FILAS=$((FILAS + RESTAURADO))
    if [ "$MIN" = "$MAX" ]; then RES="✔ idéntico"; else RES="✔ dentro del rango ($MIN–$MAX, hubo escrituras durante el respaldo)"; fi
  else
    RES="✖ diferente"; FALLAS=$((FALLAS + 1))
  fi
  echo "| $TABLA | $ANTES | $RESTAURADO | $RES |" >> "$DEST/tabla.md"
done < "$DEST/antes.txt"

if diff -q "$DEST/estructura-origen.txt" "$DEST/estructura-destino.txt" > /dev/null; then
  EST="✔ Estructura idéntica: $(tr '\n' ' ' < "$DEST/estructura-origen.txt")"
else
  EST="✖ La estructura difiere: origen [$(tr '\n' ' ' < "$DEST/estructura-origen.txt")] destino [$(tr '\n' ' ' < "$DEST/estructura-destino.txt")]"
  FALLAS=$((FALLAS + 1))
fi

DURACION=$(( $(date +%s) - INICIO ))
TAMANO=$(stat -c %s "$DUMP" 2>/dev/null || stat -f %z "$DUMP")
SUMA=$(cut -d' ' -f1 "$DUMP.sha256")
if [ "$FALLAS" -eq 0 ]; then ESTADO=OK; DETALLE="Restaurado y verificado: $TABLAS tablas, $FILAS filas, estructura idéntica."; else ESTADO=FALLIDO; DETALLE="$FALLAS verificación(es) fallaron de $TABLAS tablas. $EST"; fi

{
  echo "## Simulacro de restauración: $([ "$ESTADO" = OK ] && echo '✔ correcto' || echo '✖ falló')"
  echo
  echo "- Respaldo: \`$(basename "$DUMP")\`, $((TAMANO / 1024)) KB, SHA-256 \`$SUMA\`"
  echo "- Tablas: $TABLAS · Filas restauradas: $FILAS · Duración: ${DURACION} s"
  echo "- $EST"
  echo
  cat "$DEST/tabla.md"
} > "$DEST/resumen.md"

DETALLE_JSON=$(printf '%s' "$DETALLE" | cut -c1-480 | sed 's/\\/\\\\/g; s/"/\\"/g')
printf '{"estado":"%s","tablas":%d,"filas":%d,"tamanoBytes":%d,"duracionSeg":%d,"detalle":"%s"}\n' \
  "$ESTADO" "$TABLAS" "$FILAS" "$TAMANO" "$DURACION" "$DETALLE_JSON" > "$DEST/resultado.json"

echo
echo "$DETALLE"
[ "$ESTADO" = OK ]
