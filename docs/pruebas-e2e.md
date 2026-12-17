# Pruebas de punta a punta y verificación de migraciones

## 1. Verificación de esquema antes de cada despliegue

`scripts/verificar-esquema.mjs` compara lo que el código necesita (`prisma/schema.prisma`) con la base real, **solo lectura** (consultas a `information_schema` y `pg_catalog`). Falla si falta en la base:

- una tabla o columna que el código usa,
- un valor de enum,
- un índice único (los `upsert` / `ON CONFLICT` lo requieren),
- o si hay una columna NOT NULL sin valor por defecto que el código no llena.

Lo que sobra en la base (tablas o columnas viejas, RLS, índices extra) solo se informa como aviso.

**Dónde corre:** en Vercel, dentro de `yarn build` (antes de `next build`). Si falta una migración, el build falla y **producción sigue con la versión anterior**. Así se evita lo del 2026-12-11: código fusionado que requería una migración no aplicada.

Flujo correcto: aplicar en Supabase la migración de `docs/migraciones/` → luego fusionar el PR. Si la vista previa (Preview) del PR falla en este paso, la migración aún no está aplicada.

| Variable | Efecto |
|---|---|
| `OMITIR_VERIFICACION_ESQUEMA=1` | Salta la verificación (solo emergencias). |
| `ESQUEMA_ESTRICTO=1` | También falla si no hay conexión a la base (por defecto, sin conexión advierte y continúa). |

Manual: `DIRECT_URL=... yarn verificar-esquema` (salida 0 al día, 1 faltan cambios, 3 sin conexión).

## 2. Pruebas de punta a punta (Playwright)

`e2e/flujo-comercial.spec.ts` usa un navegador real contra la app compilada:

1. Ingreso: credenciales incorrectas, cliente → portal (sin acceso al panel), sin sesión → login.
2. Flujo comercial por la interfaz: crear cotización → cerrarla como ganada (pedido + reserva) → despachar → pago total → orden de compra → recepción. Tras cada paso se verifica stock, reservas, stock por bodega, estado del pedido y de la orden en la base.

Corren en GitHub Actions (job `e2e` de `.github/workflows/pruebas.yml`) sobre un PostgreSQL desechable del runner. **Nunca contra Supabase**: `e2e/preparar-base.mjs` se niega si la URL no es local.

Local:

```bash
export E2E_DATABASE_URL=postgresql://postgres@localhost:5432/cs360_e2e
yarn e2e:preparar          # recrea la base, carga el seed y verifica el esquema
DATABASE_URL=$E2E_DATABASE_URL DIRECT_URL=$E2E_DATABASE_URL yarn build
yarn e2e
```

## 3. Que las pruebas bloqueen el despliegue

Vercel despliega `main` por su cuenta, sin esperar a GitHub Actions. Para que un fallo de pruebas detenga producción:
Vercel → proyecto → Settings → Deployment Checks → agregar los checks de GitHub Actions `pruebas` y `e2e`. Así el despliegue de producción no se publica hasta que pasen.
