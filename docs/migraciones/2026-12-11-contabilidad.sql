-- Fase B: contabilidad propia, factura electrónica y cuentas por pagar. Aprobado por Fredy el 2026-12-11.
-- 100 % ADITIVO: crea 11 tablas nuevas con sus índices y llaves foráneas. No borra ni modifica columnas ni datos
-- existentes (las llaves foráneas nuevas viven en las tablas nuevas). Se puede ejecutar dos veces sin error.
-- El plan de cuentas (PUC) y las tarifas de impuestos los carga la aplicación la primera vez que se abre Contabilidad.
-- Tablas: LedgerAccount, ThirdParty, JournalEntry, JournalLine, AccountingPeriod, TaxRule, InvoiceResolution, SalesInvoice, SalesInvoiceLine, PurchaseInvoice, SupplierPayment

BEGIN;

-- CreateTable
CREATE TABLE IF NOT EXISTS "LedgerAccount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nature" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "parentCode" TEXT,
    "requiresThirdParty" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ThirdParty" (
    "id" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "dv" TEXT,
    "name" TEXT NOT NULL,
    "personType" TEXT NOT NULL DEFAULT 'JURIDICA',
    "vatRegime" TEXT NOT NULL DEFAULT 'RESPONSABLE_IVA',
    "isDeclarant" BOOLEAN NOT NULL DEFAULT true,
    "isWithholdingAgent" BOOLEAN NOT NULL DEFAULT false,
    "isSelfWithholder" BOOLEAN NOT NULL DEFAULT false,
    "isLargeTaxpayer" BOOLEAN NOT NULL DEFAULT false,
    "isSimpleRegime" BOOLEAN NOT NULL DEFAULT false,
    "fiscalResponsibilities" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "city" TEXT,
    "cityCode" TEXT,
    "roles" TEXT NOT NULL DEFAULT '',
    "customerId" TEXT,
    "supplierId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThirdParty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JournalEntry" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "period" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONTABILIZADO',
    "sourceType" TEXT,
    "sourceId" TEXT,
    "sourceKey" TEXT,
    "documentRef" TEXT,
    "totalDebit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "totalCredit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "userName" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "JournalLine" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "thirdPartyId" TEXT,
    "description" TEXT,
    "debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "taxBase" DECIMAL(16,2),
    "costCenter" TEXT,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AccountingPeriod" (
    "period" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ABIERTO',
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("period")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaxRule" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rate" DECIMAL(9,4) NOT NULL,
    "rateNonDeclarant" DECIMAL(9,4),
    "baseUvt" DECIMAL(9,2) NOT NULL DEFAULT 0,
    "concept" TEXT NOT NULL DEFAULT 'COMPRAS',
    "accountCode" TEXT NOT NULL,
    "legalRef" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaxRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InvoiceResolution" (
    "id" TEXT NOT NULL,
    "documentKind" TEXT NOT NULL,
    "resolutionNumber" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "rangeFrom" INTEGER NOT NULL,
    "rangeTo" INTEGER NOT NULL,
    "nextNumber" INTEGER NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3) NOT NULL,
    "environment" TEXT NOT NULL DEFAULT 'PRUEBAS',
    "technicalKey" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceResolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SalesInvoice" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'FACTURA',
    "prefix" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "fullNumber" TEXT NOT NULL,
    "resolutionId" TEXT,
    "orderId" TEXT,
    "thirdPartyId" TEXT NOT NULL,
    "referenceId" TEXT,
    "noteConcept" TEXT,
    "noteReason" TEXT,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3),
    "paymentForm" TEXT NOT NULL DEFAULT 'CONTADO',
    "paymentMeans" TEXT,
    "subtotal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "taxBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "vat" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "withholdings" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'EMITIDA',
    "environment" TEXT NOT NULL DEFAULT 'PRUEBAS',
    "provider" TEXT NOT NULL DEFAULT 'simulado',
    "providerRef" TEXT,
    "cufe" TEXT,
    "qrData" TEXT,
    "dianStatus" TEXT,
    "dianMessage" TEXT,
    "payload" JSONB,
    "sentAt" TIMESTAMP(3),
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SalesInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,2) NOT NULL,
    "unitPrice" DECIMAL(16,2) NOT NULL,
    "discountPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "base" DECIMAL(16,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(16,2),

    CONSTRAINT "SalesInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PurchaseInvoice" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "thirdPartyId" TEXT NOT NULL,
    "purchaseOrderId" TEXT,
    "supplierNumber" TEXT NOT NULL,
    "concept" TEXT NOT NULL DEFAULT 'INVENTARIO',
    "expenseAccount" TEXT,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3),
    "subtotal" DECIMAL(16,2) NOT NULL,
    "vat" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "retefuente" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reteiva" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "reteica" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL,
    "paidAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "notes" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SupplierPayment" (
    "id" TEXT NOT NULL,
    "purchaseInvoiceId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "journalEntryId" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "LedgerAccount_code_key" ON "LedgerAccount"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LedgerAccount_parentCode_idx" ON "LedgerAccount"("parentCode");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ThirdParty_customerId_key" ON "ThirdParty"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ThirdParty_supplierId_key" ON "ThirdParty"("supplierId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ThirdParty_name_idx" ON "ThirdParty"("name");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ThirdParty_documentType_documentNumber_key" ON "ThirdParty"("documentType", "documentNumber");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_sourceKey_key" ON "JournalEntry"("sourceKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_period_idx" ON "JournalEntry"("period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_date_idx" ON "JournalEntry"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalEntry_sourceType_sourceId_idx" ON "JournalEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_type_number_key" ON "JournalEntry"("type", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "JournalLine_thirdPartyId_idx" ON "JournalLine"("thirdPartyId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "TaxRule_code_key" ON "TaxRule"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InvoiceResolution_documentKind_active_idx" ON "InvoiceResolution"("documentKind", "active");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SalesInvoice_fullNumber_key" ON "SalesInvoice"("fullNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalesInvoice_orderId_idx" ON "SalesInvoice"("orderId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalesInvoice_thirdPartyId_idx" ON "SalesInvoice"("thirdPartyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalesInvoice_issueDate_idx" ON "SalesInvoice"("issueDate");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SalesInvoice_prefix_number_key" ON "SalesInvoice"("prefix", "number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalesInvoiceLine_invoiceId_idx" ON "SalesInvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseInvoice_status_idx" ON "PurchaseInvoice"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseInvoice_purchaseOrderId_idx" ON "PurchaseInvoice"("purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseInvoice_supplierId_supplierNumber_key" ON "PurchaseInvoice"("supplierId", "supplierNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SupplierPayment_purchaseInvoiceId_idx" ON "SupplierPayment"("purchaseInvoiceId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ThirdParty" ADD CONSTRAINT "ThirdParty_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ThirdParty" ADD CONSTRAINT "ThirdParty_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_thirdPartyId_fkey" FOREIGN KEY ("thirdPartyId") REFERENCES "ThirdParty"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_resolutionId_fkey" FOREIGN KEY ("resolutionId") REFERENCES "InvoiceResolution"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_thirdPartyId_fkey" FOREIGN KEY ("thirdPartyId") REFERENCES "ThirdParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "SalesInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SalesInvoiceLine" ADD CONSTRAINT "SalesInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PurchaseInvoice" ADD CONSTRAINT "PurchaseInvoice_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PurchaseInvoice" ADD CONSTRAINT "PurchaseInvoice_thirdPartyId_fkey" FOREIGN KEY ("thirdPartyId") REFERENCES "ThirdParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PurchaseInvoice" ADD CONSTRAINT "PurchaseInvoice_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "PurchaseInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Mismo criterio que las 44 tablas existentes: RLS activo sin políticas (Prisma usa el rol postgres; la API pública de Supabase no las expone).
ALTER TABLE "LedgerAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ThirdParty" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JournalEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JournalLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AccountingPeriod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaxRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceResolution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesInvoiceLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchaseInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplierPayment" ENABLE ROW LEVEL SECURITY;

COMMIT;
