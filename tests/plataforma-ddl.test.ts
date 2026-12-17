// El SQL con que se crea el esquema de una empresa nueva debe corresponder a prisma/schema.prisma.
// Si falla: node scripts/generar-ddl-empresa.mjs  (y suba el archivo regenerado).
import { describe, expect, it } from 'vitest'
import { SCHEMA_HASH, TENANT_DDL } from '../lib/plataforma/ddl.generated'

describe('DDL de las empresas', () => {
  it('está al día con prisma/schema.prisma', async () => {
    const { generarDdl } = (await import('../scripts/generar-ddl-empresa.mjs')) as unknown as { generarDdl: () => { statements: string[]; hash: string } }
    const { statements, hash } = generarDdl()
    expect(hash, 'Corra: node scripts/generar-ddl-empresa.mjs').toBe(SCHEMA_HASH)
    expect(TENANT_DDL).toEqual(statements)
  }, 60_000)

  it('no califica tablas con public (se ejecuta en el esquema de la empresa)', () => {
    expect(TENANT_DDL.some((s) => /"public"\./.test(s))).toBe(false)
    expect(TENANT_DDL.filter((s) => s.startsWith('CREATE TABLE')).length).toBeGreaterThan(60)
  })
})
