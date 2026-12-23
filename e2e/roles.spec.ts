// Cada rol en su navegador: el pedido nuevo le llega a Bodega, Bodega lo prepara y despacha, y Logística recibe el aviso.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const PASSWORD = process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!'
const dbUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'
if (/supabase|pooler/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL debe ser una base local desechable.')
const db = new PrismaClient({ datasourceUrl: dbUrl })
test.afterAll(async () => { await db.$disconnect() })

// Cada rol inicia sesión una sola vez: la aplicación limita los ingresos por minuto desde una misma IP.
const sessions = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>()

async function enter(browser: Browser, role: string): Promise<Page> {
  const saved = sessions.get(role)
  if (saved) {
    const page = await (await browser.newContext({ storageState: saved })).newPage()
    await page.goto(role === 'cliente' ? '/portal' : '/admin/dashboard')
    return page
  }
  // Cada persona entra desde su propia red: el límite por IP sigue activo, pero no se reparte entre todas las pruebas.
  const ip = `10.0.0.${[...role].reduce((n, c) => (n + c.charCodeAt(0)) % 250, 1)}`
  const page = await (await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip } })).newPage()
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill(`${role}@carsystem.com`)
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await page.waitForURL(role === 'cliente' ? /\/portal/ : /\/admin\/dashboard/)
  sessions.set(role, await page.context().storageState())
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

test('el asesor pide un descuento y programa un seguimiento; Coordinación aprueba', async ({ browser }) => {
  const seller = await db.user.findFirstOrThrow({ where: { email: 'asesor@carsystem.com' } })
  const product = await db.product.findFirstOrThrow({ where: { active: true, stockOnHand: { gte: 5 }, cost: { gt: 0, lt: 50_000 } } })
  const customer = await db.customer.create({ data: { code: `C-E2E-${Date.now()}`, name: `Taller Seguimiento ${Date.now()}`, type: 'TALLER', createdById: seller.id } })
  const quote = await db.quotation.create({
    data: {
      number: `COT-DTO-${Date.now()}`, date: new Date(), channel: 'WhatsApp', customerId: customer.id, advisorCode: seller.employeeCode, status: 'ENVIADA', subtotal: 100_000, total: 100_000,
      items: { create: { productId: product.id, description: product.name, quantity: 1, unitPrice: 100_000, lineTotal: 100_000 } },
    },
  })

  const asesor = await enter(browser, 'asesor')
  await asesor.goto('/admin/cotizaciones')
  const row = asesor.locator('tr', { hasText: quote.number })
  await expect(row.getByRole('button', { name: 'Reasignar' })).toHaveCount(0)
  await row.getByRole('button', { name: 'Pedir descuento' }).click()
  let dialog = asesor.getByRole('dialog')
  await dialog.getByLabel('Descuento (%)').fill('5')
  await dialog.getByLabel('Motivo').fill('Compra por volumen')
  await dialog.getByRole('button', { name: 'Enviar solicitud' }).click()
  await expect(row.getByText('Pide 5 % de descuento')).toBeVisible()
  await row.getByRole('button', { name: 'Seguimiento' }).click()
  dialog = asesor.getByRole('dialog')
  await dialog.getByLabel('Fecha').fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()))
  await dialog.getByRole('button', { name: 'Programar' }).click()
  await expect(asesor.locator('[data-sonner-toast]').filter({ hasText: /Seguimiento programado/ })).toBeVisible()

  const coord = await enter(browser, 'coordinacion')
  await coord.getByRole('link', { name: /Descuentos por aprobar/ }).click()
  const pending = coord.locator('tr', { hasText: quote.number })
  await pending.getByRole('button', { name: 'Resolver descuento' }).click()
  await coord.getByRole('dialog').getByLabel('Decisión').selectOption('APROBAR')
  await coord.getByRole('dialog').getByRole('button', { name: 'Guardar decisión' }).click()
  await expect(pending).toHaveCount(0)
  expect(Number((await db.quotation.findUniqueOrThrow({ where: { id: quote.id } })).discount)).toBe(5_000)

  // El asesor recibe la respuesta, y cierra el seguimiento desde la ficha del cliente.
  await asesor.goto('/admin/dashboard')
  await asesor.getByRole('button', { name: /^Notificaciones/ }).click()
  await expect(asesor.getByText(`Descuento de 5 % aprobado en ${quote.number}`)).toBeVisible()
  await asesor.keyboard.press('Escape')
  await asesor.goto('/admin/clientes?vista=agenda')
  await asesor.getByRole('link', { name: new RegExp(customer.name) }).click()
  await expect(asesor.getByRole('heading', { name: customer.name })).toBeVisible()
  await asesor.getByRole('button', { name: 'Cerrar', exact: true }).click()
  dialog = asesor.getByRole('dialog')
  await dialog.getByLabel('Resultado').fill('Acepta el nuevo precio')
  await dialog.getByRole('button', { name: 'Cerrar seguimiento' }).click()
  await expect(asesor.getByText('Resultado: Acepta el nuevo precio')).toBeVisible()
})

test('el cliente acepta su cotización, el asesor la convierte y el cliente sigue el pedido', async ({ browser }) => {
  const seller = await db.user.findFirstOrThrow({ where: { email: 'asesor@carsystem.com' } })
  const buyer = await db.user.findFirstOrThrow({ where: { email: 'cliente@carsystem.com' } })
  const product = await db.product.findFirstOrThrow({ where: { active: true, stockOnHand: { gte: 5 } }, orderBy: { stockOnHand: 'desc' } })
  const quote = await db.quotation.create({
    data: {
      number: `COT-CLI-${Date.now()}`, date: new Date(), channel: 'WhatsApp', customerId: buyer.customerId, advisorCode: seller.employeeCode, status: 'ENVIADA', subtotal: 100_000, total: 100_000,
      items: { create: { productId: product.id, description: product.name, quantity: 1, unitPrice: 100_000, lineTotal: 100_000 } },
    },
  })

  const cliente = await enter(browser, 'cliente')
  const item = cliente.locator('li', { hasText: quote.number })
  await item.getByRole('button', { name: 'Ver' }).click()
  await expect(cliente.getByRole('dialog').getByText(product.sku)).toBeVisible()
  await cliente.keyboard.press('Escape')
  await item.getByRole('button', { name: 'Aceptar' }).click()
  await cliente.getByRole('dialog').getByRole('button', { name: 'Aceptar cotización' }).click()
  await expect(item.getByText('Aceptada', { exact: true })).toBeVisible()
  await expect(item.getByRole('button', { name: 'Rechazar' })).toHaveCount(0)

  const asesor = await enter(browser, 'asesor')
  await asesor.getByRole('button', { name: /^Notificaciones/ }).click()
  await expect(asesor.getByText(new RegExp(`aceptó ${quote.number}`))).toBeVisible()
  await asesor.keyboard.press('Escape')
  await asesor.goto('/admin/cotizaciones?filtro=aceptadas')
  await asesor.locator('tr', { hasText: quote.number }).getByRole('button', { name: 'Convertir' }).click()
  const convert = asesor.getByRole('dialog')
  await convert.getByRole('button', { name: 'Convertir en pedido' }).click()
  // El cliente de demostración puede tener cartera vencida: el asesor confirma el aviso de crédito.
  const done = asesor.locator('[data-sonner-toast]').filter({ hasText: /Pedido .* generado/ })
  const risk = convert.getByRole('button', { name: 'Confirmar y continuar' })
  await expect(done.or(risk)).toBeVisible()
  if (await risk.isVisible()) await risk.click()
  await expect(done).toBeVisible()
  const order = await db.order.findFirstOrThrow({ where: { quotationId: quote.id } })

  await cliente.reload()
  const tracked = cliente.locator('li', { hasText: order.number }).filter({ has: cliente.getByRole('button', { name: 'Ver' }) })
  await expect(tracked.getByRole('list', { name: 'Avance: Confirmado' })).toBeVisible()
  await expect(tracked.getByText(/saldo/)).toBeVisible()
})

test('Bodega recibe una compra por partes; el mensajero entrega y Bodega registra una devolución', async ({ browser }) => {
  const product = await db.product.findFirstOrThrow({ where: { active: true, stockOnHand: { gte: 5 } }, orderBy: { sku: 'asc' } })
  const supplier = await db.supplier.findFirstOrThrow()
  const stamp = Date.now()
  await db.purchaseOrder.create({ data: { number: `OC-E2E-${stamp}`, supplierId: supplier.id, status: 'ENVIADA', items: { create: { productId: product.id, quantity: 10, unitCost: product.cost ?? 10_000 } } } })
  const order = await db.order.create({
    data: {
      number: `PED-E2E-${stamp}`, date: new Date(), status: 'DESPACHADO', total: 200_000,
      items: { create: { productId: product.id, description: product.name, quantity: 2, unitPrice: 100_000, lineTotal: 200_000 } },
      deliveries: { create: { scheduledFor: new Date(), address: 'Calle 30 # 65-20', city: 'Medellín' } },
    },
  })

  const bodega = await enter(browser, 'bodega')
  await bodega.goto('/admin/compras')
  const po = bodega.locator('tr', { hasText: `OC-E2E-${stamp}` })
  await po.getByRole('button', { name: 'Recibir' }).click()
  let dialog = bodega.getByRole('dialog')
  await dialog.getByLabel(new RegExp(product.sku)).fill('4')
  await dialog.getByRole('button', { name: 'Confirmar recepción' }).click()
  await expect(po.getByText('Recibida en parte')).toBeVisible()
  await expect(po.getByText('4 / 10')).toBeVisible()

  const logistica = await enter(browser, 'logistica')
  await logistica.setViewportSize({ width: 390, height: 844 })
  await logistica.goto('/admin/logistica?vista=reparto')
  const stop = logistica.locator('li', { hasText: order.number })
  await expect(stop.getByRole('link', { name: 'Cómo llegar' })).toHaveAttribute('href', /google\.com\/maps/)
  await stop.getByRole('button', { name: 'Entregada' }).click()
  await stop.getByLabel('Quién recibe').fill('Portería')
  await stop.getByRole('button', { name: 'Confirmar entrega' }).click()
  await expect(logistica.getByText(/Recibió: Portería/)).toBeVisible()

  await bodega.goto('/admin/pedidos')
  const row = bodega.locator('tr', { hasText: order.number })
  await row.getByRole('button', { name: 'Devolución' }).click()
  dialog = bodega.getByRole('dialog')
  await dialog.getByLabel(new RegExp(product.sku)).fill('2')
  await dialog.getByLabel('Estado del producto').selectOption('BUENO')
  await dialog.getByLabel('Motivo').fill('Referencia equivocada')
  await dialog.getByRole('button', { name: 'Registrar devolución' }).click()
  await expect(row.getByText('Devuelto')).toBeVisible()
  await expect.poll(async () => (await db.product.findUniqueOrThrow({ where: { id: product.id } })).stockOnHand).toBe(product.stockOnHand + 6)

  await bodega.goto('/admin/pedidos/alistamiento')
  await expect(bodega.getByRole('heading', { name: 'Lista de alistamiento' })).toBeVisible()
})

test('Gerencia fija metas y exporta; el asesor ve la suya; Marketing programa una publicación', async ({ browser }) => {
  const gerencia = await enter(browser, 'gerencia')
  await gerencia.getByRole('link', { name: /^Aprobaciones/ }).click()
  await expect(gerencia.getByRole('heading', { name: 'Aprobaciones', exact: true })).toBeVisible()
  await gerencia.goto('/admin/dashboard')
  const download = gerencia.waitForEvent('download')
  await gerencia.getByRole('link', { name: 'Descargar CSV' }).click()
  expect((await download).suggestedFilename()).toMatch(/^tablero-\d{4}-\d{2}-\d{2}\.csv$/)

  const advisor = await db.user.findFirstOrThrow({ where: { email: 'asesor@carsystem.com' } })
  await gerencia.goto('/admin/bi?vista=metas')
  await gerencia.getByRole('button', { name: 'Fijar metas' }).click()
  await gerencia.locator(`#f-meta_${advisor.employeeCode}`).fill('900000000')
  await gerencia.getByRole('dialog').getByRole('button', { name: 'Guardar metas' }).click()
  await expect(gerencia.locator('tr', { hasText: advisor.name ?? '' }).getByText(/900\.000\.000/)).toBeVisible()

  const asesor = await enter(browser, 'asesor')
  await expect(asesor.getByRole('region', { name: 'Mi meta del mes' }).getByText(/Faltan/)).toBeVisible()

  const marketing = await enter(browser, 'marketing')
  await marketing.goto('/admin/marketing?vista=publicaciones')
  const topic = `Frenos ${Date.now()}`
  await marketing.getByRole('button', { name: 'Programar publicación' }).click()
  const dialog = marketing.getByRole('dialog')
  await dialog.getByLabel('Red').selectOption('Instagram')
  await dialog.getByLabel('Formato').selectOption('Reel')
  await dialog.getByLabel('Tema').fill(topic)
  await dialog.getByLabel('Texto').fill('Revise sus frenos antes de viajar.')
  await dialog.getByRole('button', { name: 'Agregar al calendario' }).click()
  await expect(marketing.locator('tr', { hasText: topic })).toBeVisible()

  await marketing.goto('/admin/marketing')
  await marketing.locator('tr').getByRole('button', { name: 'Editar' }).first().click()
  await marketing.getByRole('dialog').getByLabel('Alcance').fill('4321')
  await marketing.getByRole('dialog').getByRole('button', { name: 'Guardar campaña' }).click()
  await expect.poll(() => db.campaign.count({ where: { reach: 4321 } })).toBe(1)
})

test('el Administrador edita un usuario y le da un enlace de contraseña; la persona entra y la cambia', async ({ browser }) => {
  const email = `persona-${Date.now()}@cs360.test`
  const persona = await db.user.create({ data: { email, name: 'Persona Nueva', roleCode: 'BODEGA' } })
  const admin = await enter(browser, 'admin')
  await admin.goto(`/admin/usuarios?q=${encodeURIComponent(email)}`)
  const row = admin.locator('tr', { hasText: email })
  await row.getByRole('button', { name: 'Editar' }).click()
  const edit = admin.getByRole('dialog')
  await edit.getByLabel(/^Rol/).selectOption('LOGISTICA')
  await edit.getByRole('button', { name: 'Guardar' }).click()
  await expect(row.getByText('Logística', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: 'Contraseña' }).click()
  await admin.getByRole('dialog').getByRole('button', { name: 'Generar enlace' }).click()
  const link = await admin.getByLabel('Enlace para definir la contraseña').inputValue()

  // La persona define su contraseña con el enlace, entra y luego la cambia desde su perfil.
  const primera = `primera-${Date.now()}`
  const segunda = `segunda-${Date.now()}`
  const page = await (await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '10.0.1.7' } })).newPage()
  await page.goto(`/restablecer#${link.split('#')[1]}`)
  await page.getByLabel('Contraseña nueva').fill(primera)
  await page.getByLabel('Repita la contraseña').fill(primera)
  await page.getByRole('button', { name: 'Guardar contraseña' }).click()
  await expect(page.getByText('Contraseña actualizada.')).toBeVisible()
  const login = async (password: string) => {
    await page.getByLabel('Correo electrónico').fill(email)
    await page.getByLabel('Contraseña', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  }
  await login(primera)
  await page.waitForURL(/\/admin\/dashboard/)
  await page.getByRole('button', { name: 'Menú de perfil' }).click()
  await page.getByRole('menuitem', { name: 'Cambiar mi contraseña' }).click()
  await page.getByLabel('Contraseña actual').fill(primera)
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(segunda)
  await page.getByLabel('Repita la contraseña nueva').fill(segunda)
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click()
  await page.waitForURL(/\/login\?motivo=clave/)
  await login(primera)
  await expect(page.getByText(/Correo o contraseña incorrectos/)).toBeVisible()
  await login(segunda)
  await page.waitForURL(/\/admin\/dashboard/)

  // Todo queda en la auditoría, que se filtra por persona y acción.
  await admin.goto(`/admin/configuracion?vista=auditoria&usuario=Persona+Nueva&accion=CAMBIAR_CLAVE`)
  await expect(admin.getByRole('heading', { name: /Bitácora de auditoría/ })).toBeVisible()
  await expect(admin.locator('tbody tr').filter({ hasText: persona.id })).toHaveCount(1)
})
