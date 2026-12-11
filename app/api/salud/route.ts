import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'
export const maxDuration = 15

/**
 * Chequeo de salud público para el monitoreo de disponibilidad (GitHub Actions cada 30 min): responde 200
 * si la aplicación y la base contestan, 503 si la base no responde en 5 s. No expone datos ni secretos.
 */
export async function GET() {
  const inicio = Date.now()
  let bd: 'ok' | 'error' = 'ok'
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error('Tiempo de espera agotado')), 5000)),
    ])
  } catch (e) {
    console.error('Salud: la base de datos no responde', e)
    bd = 'error'
  }
  const body = {
    estado: bd === 'ok' ? 'ok' : 'degradado',
    bd,
    latenciaMs: Date.now() - inicio,
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
    hora: new Date().toISOString(),
  }
  return NextResponse.json(body, { status: bd === 'ok' ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
