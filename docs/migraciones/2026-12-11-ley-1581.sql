-- Ley 1581 de 2012: registro de autorizaciones (DataConsent) y solicitudes de titulares (HabeasRequest).
-- Cambio ADITIVO (criterio aprobado por Fredy): crea 2 tablas, no toca columnas ni datos existentes.
-- Se puede ejecutar dos veces sin error.
--
-- Migración de datos (sección 2): pasa al historial las autorizaciones que ya existían en Customer
-- (dataConsent = 'Sí' y las cláusulas de commPreferences), con canal «Registro anterior» y versión
-- «anterior-1.0», para que el estado vigente no cambie. Ids deterministas: no se duplican al repetir.

BEGIN;

-- 1. Esquema
CREATE TABLE IF NOT EXISTS "DataConsent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "evidence" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "recordedById" TEXT,
    "recordedByName" TEXT,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DataConsent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "HabeasRequest" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECIBIDA',
    "channel" TEXT NOT NULL,
    "customerId" TEXT,
    "requesterName" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "relation" TEXT NOT NULL DEFAULT 'TITULAR',
    "description" TEXT NOT NULL,
    "identityVerified" BOOLEAN NOT NULL DEFAULT false,
    "identityNote" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "termStartAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3),
    "incompleteAt" TIMESTAMP(3),
    "extendedAt" TIMESTAMP(3),
    "extensionReason" TEXT,
    "response" TEXT,
    "actionTaken" TEXT,
    "respondedAt" TIMESTAMP(3),
    "responsibleId" TEXT,
    "responsibleName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HabeasRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "DataConsent_customerId_purpose_createdAt_idx" ON "DataConsent"("customerId", "purpose", "createdAt");
CREATE INDEX IF NOT EXISTS "DataConsent_createdAt_idx" ON "DataConsent"("createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "HabeasRequest_code_key" ON "HabeasRequest"("code");
CREATE INDEX IF NOT EXISTS "HabeasRequest_status_dueAt_idx" ON "HabeasRequest"("status", "dueAt");
CREATE INDEX IF NOT EXISTS "HabeasRequest_customerId_idx" ON "HabeasRequest"("customerId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DataConsent_customerId_fkey') THEN
    ALTER TABLE "DataConsent" ADD CONSTRAINT "DataConsent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DataConsent_requestId_fkey') THEN
    ALTER TABLE "DataConsent" ADD CONSTRAINT "DataConsent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "HabeasRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'HabeasRequest_customerId_fkey') THEN
    ALTER TABLE "HabeasRequest" ADD CONSTRAINT "HabeasRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Igual que las demás tablas: RLS activado sin políticas (la app entra con el rol postgres por Prisma;
-- la API pública de Supabase no puede leer estos datos).
ALTER TABLE "DataConsent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HabeasRequest" ENABLE ROW LEVEL SECURITY;

-- 2. Datos: autorizaciones que ya existían
INSERT INTO "DataConsent" ("id", "customerId", "purpose", "status", "policyVersion", "channel", "evidence", "createdAt")
SELECT 'migr-' || c."id" || '-TRATAMIENTO', c."id", 'TRATAMIENTO', 'OTORGADA', 'anterior-1.0', 'Registro anterior',
       'Customer.dataConsent = Sí (fuente: ' || COALESCE(c."sourceFile", 'sin dato') || ')', COALESCE(c."registeredAt", c."createdAt")
FROM "Customer" c
WHERE c."dataConsent" = 'Sí'
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "DataConsent" ("id", "customerId", "purpose", "status", "policyVersion", "channel", "evidence", "createdAt")
SELECT 'migr-' || c."id" || '-' || x.purpose, c."id", x.purpose,
       CASE WHEN lower(x.valor) LIKE 'retirado%' THEN 'REVOCADA' WHEN lower(x.valor) LIKE 'no autorizado%' THEN 'NEGADA' ELSE 'OTORGADA' END,
       'anterior-1.0', 'Registro anterior', left(x.clausula, 300), c."updatedAt"
FROM "Customer" c
CROSS JOIN LATERAL (
  SELECT trim(cl) AS clausula,
         CASE WHEN lower(trim(cl)) LIKE 'seguimiento comercial:%' THEN 'SEGUIMIENTO' ELSE 'PROMOCIONES' END AS purpose,
         trim(split_part(trim(cl), ':', 2)) AS valor
  FROM unnest(string_to_array(c."commPreferences", ';')) AS cl
  WHERE lower(trim(cl)) LIKE 'seguimiento comercial:%' OR lower(trim(cl)) LIKE 'promociones por correo:%'
) x
WHERE c."commPreferences" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;

COMMIT;

-- 3. Verificación
-- SELECT purpose, status, count(*) FROM "DataConsent" GROUP BY 1, 2 ORDER BY 1, 2;
