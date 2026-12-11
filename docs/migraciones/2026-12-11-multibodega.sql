-- Fase C: multibodega y costo promedio ponderado. Criterio aprobado por Fredy en la fase B: cambios ADITIVOS.
-- No borra tablas, columnas ni datos. Crea 4 tablas (Warehouse, WarehouseStock, StockTransfer, StockTransferItem),
-- agrega columnas opcionales (warehouseId, unitCost, avgCostAfter, warehouseOnHandAfter, transferId) y 2 valores
-- al enum MovementType. Se puede ejecutar dos veces sin error.
--
-- Migración de datos (sección 3):
--   * Crea la bodega PRINCIPAL y le asigna TODO el stock actual: WarehouseStock.onHand/reserved = Product.stockOnHand/stockReserved.
--   * Marca reservas, conteos, pedidos, órdenes de compra y movimientos existentes con la bodega principal.
--   * Product.cost pasa a ser el costo promedio ponderado: su valor actual es el punto de partida (no cambia).
--   Product.stockOnHand y stockReserved se conservan como totales de todas las bodegas.
--
-- Verificación (sección 4): la suma por bodega debe ser igual al total de cada producto (0 filas = cuadra).

-- 1. Valores nuevos del enum (fuera de la transacción: PostgreSQL no deja usarlos en la misma transacción).
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'TRASLADO_SALIDA';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'TRASLADO_ENTRADA';

BEGIN;

-- 2. Esquema
-- AlterTable
ALTER TABLE "InventoryMovement" ADD COLUMN IF NOT EXISTS "avgCostAfter" DECIMAL(14,2),
ADD COLUMN IF NOT EXISTS "transferId" TEXT,
ADD COLUMN IF NOT EXISTS "unitCost" DECIMAL(14,2),
ADD COLUMN IF NOT EXISTS "warehouseId" TEXT,
ADD COLUMN IF NOT EXISTS "warehouseOnHandAfter" INTEGER;

-- AlterTable
ALTER TABLE "InventoryCount" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- AlterTable
ALTER TABLE "StockReservation" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Warehouse" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WarehouseStock" (
    "id" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "onHand" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WarehouseStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockTransfer" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "fromWarehouseId" TEXT NOT NULL,
    "toWarehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETADO',
    "notes" TEXT,
    "userId" TEXT,
    "userName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockTransferItem" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "StockTransferItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Warehouse_code_key" ON "Warehouse"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WarehouseStock_productId_idx" ON "WarehouseStock"("productId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "WarehouseStock_warehouseId_productId_key" ON "WarehouseStock"("warehouseId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockTransfer_number_key" ON "StockTransfer"("number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockTransfer_fromWarehouseId_idx" ON "StockTransfer"("fromWarehouseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockTransfer_toWarehouseId_idx" ON "StockTransfer"("toWarehouseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockTransfer_createdAt_idx" ON "StockTransfer"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockTransferItem_transferId_idx" ON "StockTransferItem"("transferId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockTransferItem_productId_idx" ON "StockTransferItem"("productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryMovement_warehouseId_createdAt_idx" ON "InventoryMovement"("warehouseId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "WarehouseStock" ADD CONSTRAINT "WarehouseStock_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_toWarehouseId_fkey" FOREIGN KEY ("toWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InventoryCount" ADD CONSTRAINT "InventoryCount_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "Order" ADD CONSTRAINT "Order_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Mismo criterio que las tablas existentes: RLS activo sin políticas (Prisma usa el rol postgres; la API pública de Supabase no las expone).
ALTER TABLE "Warehouse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WarehouseStock" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockTransferItem" ENABLE ROW LEVEL SECURITY;

-- 3. Datos: bodega principal con todo el stock actual
INSERT INTO "Warehouse" (id, code, name, "isMain", active, notes, "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'PRINCIPAL', 'Bodega principal', true, true, 'Creada por la migración multibodega con el stock existente.', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "Warehouse" WHERE "isMain")
ON CONFLICT (code) DO NOTHING;

INSERT INTO "WarehouseStock" (id, "warehouseId", "productId", "onHand", reserved, "updatedAt")
SELECT gen_random_uuid()::text, w.id, p.id, p."stockOnHand", p."stockReserved", now()
FROM "Product" p CROSS JOIN (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) w
WHERE NOT EXISTS (SELECT 1 FROM "WarehouseStock" s WHERE s."productId" = p.id)
ON CONFLICT ("warehouseId", "productId") DO NOTHING;

UPDATE "StockReservation" SET "warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) WHERE "warehouseId" IS NULL;
UPDATE "InventoryCount"   SET "warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) WHERE "warehouseId" IS NULL;
UPDATE "Order"            SET "warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) WHERE "warehouseId" IS NULL AND NOT "isHistorical";
UPDATE "PurchaseOrder"    SET "warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) WHERE "warehouseId" IS NULL;
UPDATE "InventoryMovement" SET "warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) WHERE "warehouseId" IS NULL;

COMMIT;

-- 4. Verificación (debe devolver 0 filas)
SELECT p.sku, p."stockOnHand", p."stockReserved", coalesce(sum(s."onHand"), 0) AS bodegas_on_hand, coalesce(sum(s.reserved), 0) AS bodegas_reserved
FROM "Product" p LEFT JOIN "WarehouseStock" s ON s."productId" = p.id
GROUP BY p.id, p.sku, p."stockOnHand", p."stockReserved"
HAVING p."stockOnHand" <> coalesce(sum(s."onHand"), 0) OR p."stockReserved" <> coalesce(sum(s.reserved), 0);

-- 5. Conciliación (solo si la verificación devuelve filas, p. ej. por ventas hechas con la versión anterior entre la
--    migración y el despliegue): lleva la diferencia a la bodega principal. Idempotente.
-- UPDATE "WarehouseStock" s SET "onHand" = s."onHand" + d.don, reserved = s.reserved + d.dres, "updatedAt" = now()
-- FROM (
--   SELECT p.id AS pid, p."stockOnHand" - coalesce(sum(x."onHand"), 0) AS don, p."stockReserved" - coalesce(sum(x.reserved), 0) AS dres
--   FROM "Product" p LEFT JOIN "WarehouseStock" x ON x."productId" = p.id GROUP BY p.id
-- ) d
-- WHERE s."productId" = d.pid AND s."warehouseId" = (SELECT id FROM "Warehouse" WHERE "isMain" ORDER BY "createdAt" LIMIT 1) AND (d.don <> 0 OR d.dres <> 0);
