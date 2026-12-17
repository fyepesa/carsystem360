-- Fase 1 de canales de venta en línea (Shopify y WooCommerce).
-- Cambio ADITIVO: crea 4 tablas y una columna opcional (Order.channelId). No toca datos existentes.
-- Se puede ejecutar dos veces sin error. Debe aplicarse en Supabase ANTES de desplegar el código.
-- APLICADA en Supabase el 2026-12-17 (migración canales_venta_fase_1) con autorización de Fredy: 4 tablas, 7 llaves foráneas, RLS activo.

BEGIN;

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "channelId" TEXT;

CREATE TABLE IF NOT EXISTS "SalesChannel" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVO',
    "storeUrl" TEXT NOT NULL,
    "warehouseId" TEXT,
    "stockBuffer" INTEGER NOT NULL DEFAULT 0,
    "syncPrices" BOOLEAN NOT NULL DEFAULT true,
    "pricesIncludeTax" BOOLEAN NOT NULL DEFAULT true,
    "credentials" TEXT,
    "webhookSecret" TEXT,
    "credentialHint" TEXT,
    "accessToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncNote" TEXT,
    "lastPullAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesChannel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChannelProductLink" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "externalProductId" TEXT NOT NULL,
    "externalVariantId" TEXT NOT NULL,
    "externalInventoryId" TEXT,
    "externalSku" TEXT NOT NULL,
    "lastPushedQty" INTEGER,
    "lastPushedPrice" DECIMAL(14,2),
    "lastPushedAt" TIMESTAMP(3),
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelProductLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChannelOrderLink" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "externalOrderId" TEXT NOT NULL,
    "externalNumber" TEXT,
    "orderId" TEXT NOT NULL,
    "externalStatus" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "fulfillError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelOrderLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "WebhookInbox" (
    "id" TEXT NOT NULL,
    "channelId" TEXT,
    "source" TEXT NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "signatureOk" BOOLEAN NOT NULL DEFAULT false,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'RECIBIDO',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "orderId" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookInbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SalesChannel_code_key" ON "SalesChannel"("code");

CREATE INDEX IF NOT EXISTS "ChannelProductLink_productId_idx" ON "ChannelProductLink"("productId");

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelProductLink_channelId_productId_key" ON "ChannelProductLink"("channelId", "productId");

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelProductLink_channelId_externalVariantId_key" ON "ChannelProductLink"("channelId", "externalVariantId");

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelOrderLink_orderId_key" ON "ChannelOrderLink"("orderId");

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelOrderLink_channelId_externalOrderId_key" ON "ChannelOrderLink"("channelId", "externalOrderId");

CREATE INDEX IF NOT EXISTS "WebhookInbox_channelId_createdAt_idx" ON "WebhookInbox"("channelId", "createdAt");

CREATE INDEX IF NOT EXISTS "WebhookInbox_status_idx" ON "WebhookInbox"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "WebhookInbox_source_externalEventId_key" ON "WebhookInbox"("source", "externalEventId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Order_channelId_fkey') THEN
    ALTER TABLE "Order" ADD CONSTRAINT "Order_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "SalesChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SalesChannel_warehouseId_fkey') THEN
    ALTER TABLE "SalesChannel" ADD CONSTRAINT "SalesChannel_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelProductLink_channelId_fkey') THEN
    ALTER TABLE "ChannelProductLink" ADD CONSTRAINT "ChannelProductLink_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "SalesChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelProductLink_productId_fkey') THEN
    ALTER TABLE "ChannelProductLink" ADD CONSTRAINT "ChannelProductLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelOrderLink_channelId_fkey') THEN
    ALTER TABLE "ChannelOrderLink" ADD CONSTRAINT "ChannelOrderLink_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "SalesChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelOrderLink_orderId_fkey') THEN
    ALTER TABLE "ChannelOrderLink" ADD CONSTRAINT "ChannelOrderLink_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WebhookInbox_channelId_fkey') THEN
    ALTER TABLE "WebhookInbox" ADD CONSTRAINT "WebhookInbox_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "SalesChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Igual que las demás tablas: RLS activado sin políticas (la app entra con el rol postgres por Prisma).
ALTER TABLE "SalesChannel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChannelProductLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChannelOrderLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WebhookInbox" ENABLE ROW LEVEL SECURITY;

COMMIT;

-- Verificación
-- SELECT count(*) FROM "SalesChannel"; SELECT column_name FROM information_schema.columns WHERE table_name = 'Order' AND column_name = 'channelId';
