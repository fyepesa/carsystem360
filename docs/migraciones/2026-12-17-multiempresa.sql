-- Multiempresa (2026-12-17): registro de empresas, aprobación por el administrador de la plataforma y
-- APLICADA en Supabase de producción el 2026-12-17 (migración multiempresa_fase_1) con OK de Fredy.
-- directorio de inicio de sesión. Cambio ADITIVO en el esquema public: 3 enums, 4 tablas y la fila de la
-- empresa principal. No toca ninguna tabla ni dato existente. Se puede ejecutar dos veces sin error.
-- Debe aplicarse en Supabase ANTES de desplegar el código (la verificación de esquema del build lo exige).
--
-- Las empresas nuevas NO usan estas tablas para sus datos: al aprobarlas se crea su propio esquema t_<slug>
-- con todas las tablas (lib/plataforma/aprovisionar.ts). Las migraciones futuras se aplican en public como
-- siempre y en las empresas con: node scripts/migrar-empresas.mjs <archivo.sql> --aplicar

BEGIN;

DO $$ BEGIN
  CREATE TYPE "CompanyKind" AS ENUM ('EMPRESA', 'COMERCIO_ELECTRONICO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PersonType" AS ENUM ('JURIDICA', 'NATURAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "CompanyStatus" AS ENUM ('BORRADOR', 'PENDIENTE', 'EN_CORRECCION', 'APROBADA', 'RECHAZADA', 'SUSPENDIDA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "Company" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "schemaName" TEXT NOT NULL,
    "kind" "CompanyKind" NOT NULL,
    "personType" "PersonType" NOT NULL,
    "status" "CompanyStatus" NOT NULL DEFAULT 'BORRADOR',
    "isPrincipal" BOOLEAN NOT NULL DEFAULT false,
    "legalName" TEXT NOT NULL,
    "tradeName" TEXT,
    "documentType" TEXT NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "verificationDigit" TEXT,
    "ciiu" TEXT,
    "taxResponsibility" TEXT,
    "mercantileRegistry" TEXT,
    "chamberIssuedAt" TIMESTAMP(3),
    "legalRepName" TEXT,
    "legalRepDocType" TEXT,
    "legalRepDocNumber" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "website" TEXT,
    "storePlatform" TEXT,
    "modules" TEXT[],
    "adminName" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "adminPasswordHash" TEXT,
    "privacyVersion" TEXT,
    "acceptedTermsAt" TIMESTAMP(3),
    "requestIp" TEXT,
    "uploadTokenHash" TEXT,
    "uploadTokenExpires" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "statusReason" TEXT,
    "reviewedById" TEXT,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "provisionedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CompanyDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "note" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

CONSTRAINT "CompanyDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CompanyEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "CompanyEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UserDirectory" (
    "email" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "UserDirectory_pkey" PRIMARY KEY ("email")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Company_code_key" ON "Company"("code");

CREATE UNIQUE INDEX IF NOT EXISTS "Company_slug_key" ON "Company"("slug");

CREATE UNIQUE INDEX IF NOT EXISTS "Company_schemaName_key" ON "Company"("schemaName");

CREATE INDEX IF NOT EXISTS "Company_documentType_documentNumber_idx" ON "Company"("documentType", "documentNumber");

CREATE INDEX IF NOT EXISTS "Company_status_idx" ON "Company"("status");

CREATE INDEX IF NOT EXISTS "Company_adminEmail_idx" ON "Company"("adminEmail");

CREATE INDEX IF NOT EXISTS "CompanyDocument_companyId_kind_idx" ON "CompanyDocument"("companyId", "kind");

CREATE INDEX IF NOT EXISTS "CompanyEvent_companyId_createdAt_idx" ON "CompanyEvent"("companyId", "createdAt");

CREATE INDEX IF NOT EXISTS "UserDirectory_companyId_idx" ON "UserDirectory"("companyId");

DO $$ BEGIN
  ALTER TABLE "CompanyDocument" ADD CONSTRAINT "CompanyDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "CompanyEvent" ADD CONSTRAINT "CompanyEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- RLS activo como en las demás tablas (Prisma usa el rol postgres; la API pública de Supabase queda sin acceso).
ALTER TABLE "Company" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserDirectory" ENABLE ROW LEVEL SECURITY;

-- Empresa principal (CarSystem360): sus datos siguen en public. NIT y contacto se completan después
-- (los datos reales del emisor están en Contabilidad › Parametrización).
INSERT INTO "Company" ("id", "code", "slug", "schemaName", "kind", "personType", "status", "isPrincipal", "legalName", "tradeName",
  "documentType", "documentNumber", "email", "phone", "address", "city", "department", "modules", "adminName", "adminEmail",
  "provisionedAt", "reviewedAt", "createdAt", "updatedAt")
VALUES ('principal', 'EMP-0000', 'principal', 'public', 'EMPRESA', 'JURIDICA', 'APROBADA', true, 'Carsystem Repuestos S.A.S.', 'CarSystem360',
  'NIT', 'por-configurar', 'por-configurar', 'por-configurar', 'Guayabal', 'Medellín', 'Antioquia', ARRAY['dashboard','crm','catalog','inventory','quotes','orders','logistics','comms','marketing','pqr','purchasing','accounting','bi','ai','users','settings'], 'Administrador', 'por-configurar',
  now(), now(), now(), now())
ON CONFLICT ("id") DO NOTHING;

COMMIT;
