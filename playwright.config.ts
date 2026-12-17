// Pruebas de punta a punta (navegador real contra la app compilada) sobre una base PostgreSQL DESECHABLE.
// Preparar la base:  yarn e2e:preparar   (borra y recrea E2E_DATABASE_URL con el seed de demostración)
// Ejecutar:          yarn build && yarn e2e
// Nunca apunte E2E_DATABASE_URL a Supabase ni a otra base con datos: e2e/preparar-base.mjs lo impide.
import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 3100)
const dbUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `yarn start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      DATABASE_URL: dbUrl,
      DIRECT_URL: dbUrl,
      AUTH_SECRET: process.env.AUTH_SECRET ?? 'solo-para-pruebas-e2e-0000000000000000',
      AUTH_TRUST_HOST: 'true',
      NEXTAUTH_URL: `http://localhost:${PORT}`,
      // Sin integraciones externas durante las pruebas.
      RESEND_API_KEY: '', MAKE_WEBHOOK_URL: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', ORS_API_KEY: '', GEOCODER: 'off',
    },
  },
})
