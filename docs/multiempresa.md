# Multiempresa

## Cómo se aíslan los datos
Cada empresa aprobada tiene su propio **esquema de PostgreSQL** (`t_<slug>`) con todas las tablas del negocio.
La empresa principal (CarSystem360) sigue en `public`, junto con las tablas de la plataforma (`Company`,
`CompanyDocument`, `CompanyEvent`, `UserDirectory`).

- `prisma` (lib/db.ts) despacha cada consulta al esquema de la empresa de la petición (lib/plataforma/tenancy.ts).
  Prisma califica cada tabla con el esquema, así que olvidar un filtro no expone datos de otra empresa.
- El SQL manual (`$queryRaw`) se ejecuta en una transacción con `SET LOCAL search_path` (compatible con el pooler).
- La empresa sale de la sesión (el token firmado lleva `companyId`). Visitantes sin sesión: `/e/<slug>/...` (proxy.ts).
- Tareas programadas: `forEachCompany` recorre cada empresa activa con el módulo correspondiente.
- Permisos: sin estado global; `CurrentUser.permissions` = rol + personalización de la empresa + módulos habilitados.

## Registro y aprobación
1. `/registro-empresa`: tipo (Empresa o Comercio electrónico; persona natural o jurídica), datos del RUT y usuario administrador.
2. Documentos (PDF/JPG/PNG, máx. 4 MB c/u, validados por firma, guardados en la base):
   - Empresa / jurídica: RUT, Cámara de Comercio (≤ 30 días) y cédula del representante o titular.
   - Comercio electrónico persona natural: solo RUT (cédula opcional).
3. Radicar → queda **Por revisar** y no puede ingresar (el login explica que está en revisión).
4. El Administrador de la empresa principal revisa en **Usuarios y Roles › Empresas**: aprueba (crea el esquema,
   roles, parámetros, datos del emisor y el usuario administrador), pide corrección (enlace de 72 h), rechaza
   (borra los documentos) o suspende/reactiva. También ajusta los módulos.

## Migraciones
- Aplicar `docs/migraciones/2026-12-17-multiempresa.sql` en `public` antes de desplegar.
- Cada cambio de `schema.prisma`: `node scripts/generar-ddl-empresa.mjs` (la prueba lo exige) y, en producción,
  `node scripts/migrar-empresas.mjs docs/migraciones/<archivo>.sql --aplicar` para las empresas ya creadas.
- `scripts/verificar-esquema.mjs` (build de Vercel) revisa `public` y todos los `t_*`.
- `scripts/respaldo.sh` respalda `public` y `t_*`.
