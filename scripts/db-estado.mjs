// Comprueba que la base responde (salida 0; 2 si el servidor responde pero la base aún no existe)
// y, con --contar, imprime usuarios=N.
// Lo usa scripts/iniciar.mjs. Lee DATABASE_URL del entorno.
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
try {
  await prisma.$queryRaw`SELECT 1`
  if (process.argv.includes('--contar')) {
    let usuarios = 0
    try {
      usuarios = await prisma.user.count()
    } catch {
      usuarios = 0 // tabla aún no creada
    }
    console.log(`usuarios=${usuarios}`)
  }
  process.exit(0)
} catch (e) {
  const msg = String(e?.message ?? e)
  console.error(msg.slice(0, 300))
  process.exit(/does not exist/i.test(msg) ? 2 : 1)
} finally {
  await prisma.$disconnect().catch(() => {})
}
