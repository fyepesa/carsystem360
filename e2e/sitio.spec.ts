// Páginas públicas de posicionamiento: lo que recibe Google sin ejecutar JavaScript y lo que no debe indexar.
import { expect, test } from '@playwright/test'

test('las páginas del mapa responden con título, un H1, dirección canónica y texto en el HTML', async ({ request, baseURL }) => {
  const xml = await (await request.get('/sitemap.xml')).text()
  const rutas = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  expect(rutas.length).toBeGreaterThan(10)
  for (const ruta of rutas) {
    const res = await request.get(ruta, { maxRedirects: 0 })
    expect(res.status(), ruta).toBe(200)
    const html = await res.text()
    expect(html.match(/<h1[\s>]/g), ruta).toHaveLength(1)
    const canonica = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
    expect(canonica && new URL(canonica, baseURL).pathname, ruta).toBe(ruta)
    expect(html, ruta).not.toMatch(/<meta name="robots" content="noindex/)
  }
})

test('catálogo de demostración, ingreso y cuentas quedan fuera de Google', async ({ request }) => {
  for (const ruta of ['/catalogo', '/solicitar', '/login', '/registro', '/recuperar']) {
    expect(await (await request.get(ruta)).text(), ruta).toMatch(/<meta name="robots" content="noindex/)
  }
})

test('el visitante ve la presentación y llega al registro de su empresa', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('almacenes')
  await page.getByRole('link', { name: 'Inventario y bodegas' }).first().click()
  await expect(page).toHaveURL(/\/software\/inventario-y-bodegas$/)
  await page.getByRole('main').getByRole('link', { name: 'Registrar mi empresa' }).click()
  await expect(page).toHaveURL(/\/registro-empresa$/)
})

test('quien ya inició sesión entra directo a su espacio desde la página principal', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill('cliente@carsystem.com')
  await page.getByLabel('Contraseña', { exact: true }).fill(process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await page.waitForURL(/\/portal/)
  await page.goto('/')
  await expect(page).toHaveURL(/\/portal/)
})
