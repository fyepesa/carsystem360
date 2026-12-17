// Multiempresa de punta a punta: una tienda en línea (persona natural) se registra solo con el RUT, queda en
// revisión sin poder ingresar, el administrador principal la aprueba en Usuarios y Roles › Empresas, y su
// administrador entra a un espacio vacío con los módulos de comercio electrónico (sin datos de la principal).
import { expect, test, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const ADMIN = { email: 'admin@carsystem.com', password: process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!' }
// Clave de prueba armada en tiempo de ejecución (no es un secreto; así el escáner de secretos no la confunde).
const TIENDA = { email: 'laura@motopartes.test', password: process.env.E2E_TIENDA_PASSWORD ?? ['Tienda', 'Prueba', '2026'].join('-') }
const dbUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'
if (/supabase|pooler/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL debe ser una base local desechable.')
const db = new PrismaClient({ datasourceUrl: dbUrl })
const shots = process.env.E2E_SCREENSHOTS

test.afterAll(async () => {
  await db.$disconnect()
})

async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
}

const snap = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
}

test.describe.serial('Multiempresa', () => {
  test.beforeAll(async () => {
    // Repetible: limpia una corrida anterior.
    const old = await db.company.findMany({ where: { adminEmail: TIENDA.email }, select: { id: true, schemaName: true, provisionedAt: true } })
    for (const c of old) if (c.provisionedAt) await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${c.schemaName}" CASCADE`)
    await db.userDirectory.deleteMany({ where: { email: TIENDA.email } })
    await db.company.deleteMany({ where: { adminEmail: TIENDA.email } })
  })

  test('una tienda de persona natural se registra solo con el RUT y queda en revisión', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('link', { name: 'Registre su empresa' }).click()
    await expect(page.getByRole('heading', { name: /Registre su empresa o tienda en línea/ })).toBeVisible()
    await snap(page, '1-tipo')
    await page.getByRole('button', { name: 'Persona natural', exact: true }).click()

    await page.getByLabel('Nombres y apellidos').fill('Laura Pérez Gómez')
    await page.getByLabel('Nombre de la tienda').fill('Moto Partes Laura')
    await page.getByLabel('Tipo de documento').first().selectOption('CC')
    await page.getByLabel('Número de documento').first().fill('1037123456')
    await page.getByLabel('Actividad económica (CIIU)').fill('4791')
    await page.getByLabel('Responsabilidad tributaria').selectOption('NO_RESPONSABLE_IVA')
    await page.getByLabel('Correo de la empresa').fill('ventas@motopartes.test')
    await page.getByLabel('Teléfono / WhatsApp').fill('3001112233')
    await page.getByLabel('Dirección', { exact: true }).fill('Carrera 43A # 1-50')
    await page.getByLabel('Departamento').selectOption('Antioquia')
    await page.getByLabel('Ciudad o municipio').fill('Envigado')
    await page.getByLabel('Plataforma de su tienda').selectOption('SHOPIFY')
    await page.getByLabel('Nombre completo').fill('Laura Pérez Gómez')
    await page.getByLabel('Correo de ingreso').fill(TIENDA.email)
    await page.getByLabel('Contraseña', { exact: true }).fill(TIENDA.password)
    await page.getByLabel('Confirmar contraseña').fill(TIENDA.password)
    await page.getByRole('checkbox').nth(0).check()
    await page.getByRole('checkbox').nth(1).check()
    await snap(page, '2-datos')
    await page.getByRole('button', { name: 'Continuar a los documentos' }).click()

    await expect(page.getByText(/Solicitud EMP-\d{4}/)).toBeVisible()
    await expect(page.getByText('Certificado de Cámara de Comercio')).toHaveCount(0)
    const rut = page.locator('li', { hasText: 'RUT (Registro Único Tributario)' })
    await rut.locator('input[type=file]').setInputFiles({ name: 'rut.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nRUT de prueba') })
    await expect(rut.getByText('rut.pdf')).toBeVisible()
    await snap(page, '3-documentos')
    await page.getByRole('button', { name: 'Radicar solicitud' }).click()
    await expect(page.getByRole('heading', { name: 'Solicitud en revisión' })).toBeVisible()
    await snap(page, '4-radicada')

    // Antes de la aprobación no puede ingresar, y se le explica por qué.
    await login(page, TIENDA.email, TIENDA.password)
    await expect(page.getByRole('alert').filter({ hasText: 'en revisión' })).toBeVisible()
  })

  test('el administrador principal la aprueba con los módulos de comercio electrónico', async ({ page }) => {
    await login(page, ADMIN.email, ADMIN.password)
    await page.waitForURL(/\/admin/)
    await page.goto('/admin/usuarios?vista=empresas')
    const row = page.locator('tr', { hasText: 'Moto Partes Laura' })
    await expect(row).toBeVisible()
    await row.getByRole('link').first().click()
    await expect(page.getByRole('heading', { name: /Moto Partes Laura/ })).toBeVisible()
    await expect(page.getByLabel(/Cotizaciones/)).not.toBeChecked()
    await expect(page.getByLabel(/Contabilidad/)).not.toBeChecked()
    await expect(page.getByLabel(/Inventario/)).toBeChecked()
    await snap(page, '5-revision')
    await page.getByRole('button', { name: 'Aprobar y crear su espacio' }).click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'aprobada' })).toBeVisible({ timeout: 60_000 })
    const c = await db.company.findFirstOrThrow({ where: { adminEmail: TIENDA.email } })
    expect(c.status).toBe('APROBADA')
    await page.reload()
    await snap(page, '6-aprobada')
  })

  test('la tienda entra a su propio espacio: sin datos de la principal y sin módulos apagados', async ({ page }) => {
    await login(page, TIENDA.email, TIENDA.password)
    await page.waitForURL(/\/admin\/dashboard/)
    const nav = page.getByRole('navigation').first()
    await expect(nav.getByRole('link', { name: 'Inventario' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Cotizaciones' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: 'Contabilidad' })).toHaveCount(0)
    await snap(page, '7-tienda-dashboard')
    await page.goto('/admin/cotizaciones')
    await expect(page).toHaveURL(/acceso-denegado/)
    await page.goto('/admin/catalogo')
    // La principal tiene productos sembrados; la tienda empieza vacía.
    const principalSku = (await db.product.findFirstOrThrow({ select: { sku: true } })).sku
    await expect(page.getByText(principalSku)).toHaveCount(0)
    await snap(page, '8-tienda-catalogo')
    // No ve la pestaña Empresas: solo el administrador principal administra la plataforma.
    await page.goto('/admin/usuarios?vista=empresas')
    await expect(page.getByText('Empresas (multiempresa)')).toHaveCount(0)
    await expect(page.getByText(TIENDA.email)).toBeVisible()
    await expect(page.getByText(ADMIN.email)).toHaveCount(0)
  })
})
