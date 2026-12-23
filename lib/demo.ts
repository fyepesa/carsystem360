// Cuentas de demostración: su contraseña es pública mientras el panel del inicio de sesión esté activo
// (NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS). En ese caso nadie puede cambiarles la contraseña, el correo ni el rol: un visitante
// dejaría la demostración sin acceso. Al quitar una cuenta de esta lista, o apagar el panel, vuelve a ser normal.
export const DEMO_ACCOUNTS: { role: string; email: string }[] = [
  { role: 'Administrador', email: 'admin@carsystem.com' },
  { role: 'Gerencia', email: 'gerencia@carsystem.com' },
  { role: 'Coordinación comercial', email: 'coordinacion@carsystem.com' },
  { role: 'Asesor comercial', email: 'asesor@carsystem.com' },
  { role: 'Bodega', email: 'bodega@carsystem.com' },
  { role: 'Logística', email: 'logistica@carsystem.com' },
  { role: 'Marketing', email: 'marketing@carsystem.com' },
  { role: 'Cliente (portal)', email: 'cliente@carsystem.com' },
]
export const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? ''
/** El panel solo aparece si se activa explícitamente (nunca en producción con datos reales). */
export const demoVisible = () => process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS === 'true' && (process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? '') !== ''

export const isLockedDemo = (email: string) => demoVisible() && DEMO_ACCOUNTS.some((a) => a.email === email.trim().toLowerCase())
export const DEMO_LOCKED = 'Es una cuenta de demostración: su contraseña, su correo y su rol no se cambian mientras el panel de demostración esté activo.'
