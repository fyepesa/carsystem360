-- Costo real en cada línea de venta (margen del BI). Aprobado por Fredy el 2026-12-11.
-- Solo agrega una columna opcional y la llena en las líneas que aún no la tienen: no borra ni cambia otros datos.
-- Aplicar en Supabase ANTES de desplegar el código que la usa. Se puede ejecutar dos veces sin error.

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "unitCost" DECIMAL(14,2);

-- Backfill de los históricos: no se conoce el costo de la fecha de venta, se toma el costo actual del producto
-- (el mismo supuesto que usaba el BI hasta ahora). Las ventas nuevas guardan el costo del momento.
UPDATE "OrderItem" oi
SET "unitCost" = p."cost"
FROM "Product" p
WHERE oi."productId" = p."id"
  AND oi."unitCost" IS NULL
  AND p."cost" IS NOT NULL;
