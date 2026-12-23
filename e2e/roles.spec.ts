// Cada rol en su navegador: el pedido nuevo le llega a Bodega, Bodega lo prepara y despacha, y Logística recibe el aviso.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const PASSWORD = process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!'
const dbUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'
if (/supabase|pooler/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL debe ser una base local desechable.')
const db = new PrismaClient({ datasourceUrl: dbUrl })
test.afterAll(async () => { await db.$disconnect() })

async function enter(browser: Browser, role: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill(`${role}@carsystem.com`)
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await page.waitForURL(/\/admin\/dashboard/)
  return page
}

test('del pedido nuevo al despacho: Coordinación → Bodega → Logística', async ({ browser }) => {
  // Coordinación crea el pedido desde una cotización aceptada.
  const customer = await db.customer.findFirstOrThrow({ where: { deletedAt: null } })
  const product = await db.product.findFirstOrThrow({ where: { active: true, stockOnHand: { gte: 5 } }, orderBy: { stockOnHand: 'desc' } })
  const quote = await db.quotation.create({
    data: {
      number: `COT-E2E-${Date.now()}`, date: new Date(), channel: 'WhatsApp', customerId: customer.id, status: 'ACEPTADA', total: 100_000,
      items: { create: { productId: product.id, description: product.name, quantity: 1, unitPrice: 100_000, lineTotal: 100_000 } },
    },
  })
  const coord = await enter(browser, 'coordinacion')
  await coord.getByRole('link', { name: /Cotizaciones aceptadas sin pedido/ }).click()
  await coord.locator('tr', { hasText: quote.number }).getByRole('button', { name: 'Convertir' }).click()
  const convert = coord.getByRole('dialog')
  await convert.getByRole('button', { name: 'Convertir en pedido' }).click()
  await expect(coord.locator('[data-sonner-toast]').filter({ hasText: /Pedido .* generado/ })).toBeVisible()
  const order = await db.order.findFirstOrThrow({ where: { quotationId: quote.id } })

  // Bodega: tarea en «Mi día», aviso en la campana, detalle sin valores, preparar y despachar.
  const bodega = await enter(browser, 'bodega')
  await expect(bodega.getByRole('heading', { name: 'Mi día' })).toBeVisible()
  await expect(bodega.getByText('Tasa de cierre')).toHaveCount(0)
  await bodega.getByRole('button', { name: /^Notificaciones/ }).click()
  await expect(bodega.getByText(`Pedido ${order.number} por preparar`)).toBeVisible()
  await bodega.keyboard.press('Escape')
  await bodega.getByRole('link', { name: /Pedidos por preparar y despachar/ }).click()
  const row = bodega.locator('tr', { hasText: order.number })
  await row.getByRole('button', { name: 'Ver' }).click()
  const detail = bodega.getByRole('dialog')
  await expect(detail.getByText(product.sku)).toBeVisible()
  await expect(detail.getByText('Total línea')).toHaveCount(0)
  await bodega.keyboard.press('Escape')
  await row.getByRole('button', { name: 'Preparar' }).click()
  await bodega.getByRole('dialog').getByRole('button', { name: 'Iniciar preparación' }).click()
  await expect(row.getByText('En preparación')).toBeVisible()
  await row.getByRole('button', { name: 'Despachar' }).click()
  await bodega.getByRole('dialog').getByRole('button', { name: 'Confirmar despacho' }).click()
  await expect(row).toHaveCount(0) // ya no está «Por despachar»

  // Logística: aviso y tarea para programar la entrega.
  const logistica = await enter(browser, 'logistica')
  await expect(logistica.getByRole('heading', { name: 'Despachados sin entrega programada' })).toBeVisible()
  await logistica.getByRole('button', { name: /^Notificaciones/ }).click()
  await expect(logistica.getByText(`Pedido ${order.number} despachado`)).toBeVisible()
})
