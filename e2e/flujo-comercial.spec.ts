// Flujo comercial completo en un navegador real, contra la app compilada y una base DESECHABLE (ver playwright.config.ts):
// ingreso → cotización → cierre ganado (pedido + reserva) → despacho → pago total → orden de compra → recepción.
// Cada paso se hace por la interfaz, igual que un usuario, y al final se verifican stock y saldos en la base.
import { expect, test, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const ADMIN = { email: 'admin@carsystem.com', password: process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!' }
const dbUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'
if (/supabase|pooler/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL debe ser una base local desechable.')
const db = new PrismaClient({ datasourceUrl: dbUrl })

test.afterAll(async () => {
  await db.$disconnect()
})

async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
}

/** Espera el aviso (toast) de éxito y devuelve su texto. */
async function toastText(page: Page, pattern: RegExp) {
  const t = page.locator('[data-sonner-toast]').filter({ hasText: pattern }).last()
  await expect(t).toBeVisible()
  return (await t.textContent()) ?? ''
}

/** Abre la acción de una fila de tabla identificada por su número (COT-…, PED-…, OC-…). */
async function rowAction(page: Page, number: string, action: string) {
  const row = page.locator('tr', { hasText: number })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: action, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

const productSelect = (page: Page) => page.getByRole('dialog').locator('select').filter({ has: page.locator('option', { hasText: 'Seleccione producto…' }) }).first()

test.describe('Ingreso', () => {
  test('rechaza credenciales incorrectas', async ({ page }) => {
    await login(page, 'gerencia@carsystem.com', 'clave-incorrecta')
    // (Next.js también pone un role=alert propio, el anunciador de rutas: se filtra por texto.)
    await expect(page.getByRole('alert').filter({ hasText: 'Correo o contraseña incorrectos' })).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })

  test('el cliente entra al portal y no puede abrir el panel interno', async ({ page }) => {
    await login(page, 'cliente@carsystem.com', ADMIN.password)
    await page.waitForURL(/\/portal/)
    await page.goto('/admin/pedidos')
    await expect(page).not.toHaveURL(/\/admin\/pedidos$/)
  })

  test('sin sesión, el panel redirige al ingreso', async ({ page }) => {
    await page.goto('/admin/cotizaciones')
    await expect(page).toHaveURL(/\/login/)
  })
})

test.describe.serial('Flujo comercial: cotización → pedido → despacho → pago → compra → recepción', () => {
  let page: Page
  let product: { id: string; sku: string; onHand: number; reserved: number }
  let quoteNumber = ''
  let orderNumber = ''
  let poNumber = ''
  const QTY = 2
  const PO_QTY = 5

  test.beforeAll(async ({ browser }) => {
    const p = await db.product.findFirst({
      where: { deletedAt: null, active: true, stockOnHand: { gte: 10 } },
      orderBy: { sku: 'asc' },
      select: { id: true, sku: true, stockOnHand: true, stockReserved: true },
    })
    if (!p) throw new Error('El seed no dejó productos con stock suficiente para la prueba.')
    product = { id: p.id, sku: p.sku, onHand: p.stockOnHand, reserved: p.stockReserved }
    page = await browser.newPage()
  })

  test.afterAll(async () => {
    await page?.close()
  })

  test('1. ingreso del administrador', async () => {
    await login(page, ADMIN.email, ADMIN.password)
    await page.waitForURL(/\/admin/)
    await expect(page.getByRole('alert').filter({ hasText: /incorrectos|No fue posible/ })).toHaveCount(0)
  })

  test('2. crear cotización', async () => {
    await page.goto('/admin/cotizaciones')
    await page.getByRole('button', { name: 'Nueva cotización' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Canal').selectOption('Mostrador')
    await productSelect(page).selectOption(product.id)
    await dialog.getByLabel('Cant.').fill(String(QTY))
    await dialog.getByRole('button', { name: 'Crear cotización' }).click()
    const msg = await toastText(page, /Cotización .+ creada/)
    quoteNumber = msg.match(/Cotización (\S+) creada/)![1]
    await expect(page.locator('tr', { hasText: quoteNumber })).toContainText('Cotizada')
  })

  test('3. cerrar la cotización como ganada: genera pedido y reserva stock', async () => {
    const dialog = await rowAction(page, quoteNumber, 'Cerrar')
    await dialog.getByLabel('Resultado').selectOption('GANADA')
    await dialog.getByRole('button', { name: 'Cerrar cotización' }).click()
    const msg = await toastText(page, /pedido .+ generado/)
    orderNumber = msg.match(/pedido (\S+) generado/)![1]
    await expect(page.locator('tr', { hasText: quoteNumber })).toContainText(`Pedido ${orderNumber}`)

    const p = await db.product.findUniqueOrThrow({ where: { id: product.id } })
    expect(p.stockOnHand).toBe(product.onHand)
    expect(p.stockReserved).toBe(product.reserved + QTY)
  })

  test('4. despachar el pedido: descuenta existencias y consume la reserva', async () => {
    await page.goto('/admin/pedidos')
    const dialog = await rowAction(page, orderNumber, 'Despachar')
    await dialog.getByRole('button', { name: 'Confirmar despacho' }).click()
    await toastText(page, new RegExp(`Pedido ${orderNumber} despachado`))

    const p = await db.product.findUniqueOrThrow({ where: { id: product.id } })
    expect(p.stockOnHand).toBe(product.onHand - QTY)
    expect(p.stockReserved).toBe(product.reserved)
    const o = await db.order.findUniqueOrThrow({ where: { number: orderNumber } })
    expect(o.status).toBe('DESPACHADO')
    // El stock por bodega cuadra con el total del producto.
    const byWh = await db.warehouseStock.aggregate({ where: { productId: product.id }, _sum: { onHand: true } })
    expect(byWh._sum.onHand).toBe(p.stockOnHand)
  })

  test('5. registrar el pago total: el pedido queda pagado', async () => {
    const o = await db.order.findUniqueOrThrow({ where: { number: orderNumber }, select: { total: true, paidAmount: true } })
    const balance = Number(o.total) - Number(o.paidAmount ?? 0)
    expect(balance).toBeGreaterThan(0)
    const dialog = await rowAction(page, orderNumber, 'Pago')
    await dialog.getByLabel('Monto').fill(String(balance))
    await dialog.getByLabel('Medio de pago').selectOption('Transferencia')
    await dialog.getByRole('button', { name: 'Registrar pago' }).click()
    await toastText(page, new RegExp(`Pago de .+ registrado en ${orderNumber}`))

    const after = await db.order.findUniqueOrThrow({ where: { number: orderNumber }, select: { paidAmount: true, total: true, paymentStatus: true } })
    expect(Number(after.paidAmount)).toBe(Number(after.total))
    expect(after.paymentStatus).toBe('PAGADO')
    await expect(page.locator('tr', { hasText: orderNumber }).getByRole('button', { name: 'Pago', exact: true })).toHaveCount(0)
  })

  test('6. crear orden de compra', async () => {
    await page.goto('/admin/compras')
    await page.getByRole('button', { name: 'Nueva orden de compra' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Proveedor').selectOption({ index: 1 })
    await productSelect(page).selectOption(product.id)
    await dialog.getByLabel('Cant.').fill(String(PO_QTY))
    await dialog.getByLabel('Precio unitario').fill('50000')
    await dialog.getByRole('button', { name: 'Crear orden' }).click()
    const msg = await toastText(page, /Orden de compra .+ creada/)
    poNumber = msg.match(/Orden de compra (\S+) creada/)![1]
  })

  test('7. recibir la orden de compra: suma existencias y la orden queda recibida', async () => {
    const before = await db.product.findUniqueOrThrow({ where: { id: product.id } })
    const dialog = await rowAction(page, poNumber, 'Recibir')
    await dialog.getByRole('button', { name: 'Confirmar recepción' }).click()
    await toastText(page, new RegExp(`Orden ${poNumber} recibida`))

    const p = await db.product.findUniqueOrThrow({ where: { id: product.id } })
    expect(p.stockOnHand).toBe(before.stockOnHand + PO_QTY)
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { number: poNumber } })
    expect(po.status).toBe('RECIBIDA')
    // Una segunda recepción ya no se ofrece.
    await expect(page.locator('tr', { hasText: poNumber }).getByRole('button', { name: 'Recibir', exact: true })).toHaveCount(0)
  })
})
