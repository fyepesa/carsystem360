import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { clientIp, rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/** Primera palabra del modelo = línea (p. ej. "Spark GT" → "Spark"). Textos genéricos no son línea. */
function lineOf(model: string): string | null {
  const first = model.trim().split(/\s+/)[0] ?? ''
  if (!first || /^\d+\.\d/.test(first) || /^varios$/i.test(first)) return null
  return first
}

function stockState(available: number, min: number): 'DISPONIBLE' | 'POCAS_UNIDADES' | 'AGOTADO' {
  if (available <= 0) return 'AGOTADO'
  return available <= Math.max(min, 3) ? 'POCAS_UNIDADES' : 'DISPONIBLE'
}

/**
 * Catálogo público (sin sesión): productos publicados con precio de lista, existencias disponibles y
 * compatibilidad. Filtros opcionales: ?marca=Chevrolet&linea=Spark&anio=2015&q=pastillas
 * Nunca expone costo, proveedor ni datos internos.
 */
export async function GET(req: Request) {
  const rl = rateLimit(`catalogo:${clientIp(req)}`, 120, 60_000)
  if (!rl.ok) return NextResponse.json({ error: 'Demasiadas consultas. Intente en un momento.' }, { status: 429 })

  const url = new URL(req.url)
  const marca = url.searchParams.get('marca')?.trim().slice(0, 40) || null
  const linea = url.searchParams.get('linea')?.trim().slice(0, 40) || null
  const anioRaw = url.searchParams.get('anio')?.trim() || null
  const q = url.searchParams.get('q')?.trim().slice(0, 60) || null
  const anio = anioRaw && /^\d{4}$/.test(anioRaw) ? Number(anioRaw) : null
  if (anioRaw && anio === null) return NextResponse.json({ error: 'El año debe tener 4 dígitos.' }, { status: 400 })

  try {
    const products = await prisma.product.findMany({
      where: {
        deletedAt: null, active: true, published: true,
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }, { brand: { contains: q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { sku: 'asc' },
      select: {
        sku: true, name: true, brand: true, specification: true, warrantyMonths: true, imageUrl: true,
        price: true, taxRate: true, stockOnHand: true, stockReserved: true, minStock: true,
        category: { select: { name: true } },
        compatibilities: { select: { make: true, model: true, yearFrom: true, yearTo: true, needsConfirmation: true }, orderBy: [{ make: 'asc' }, { model: 'asc' }] },
      },
    })

    // Opciones de filtro a partir de toda la compatibilidad registrada.
    const lines = new Map<string, Set<string>>()
    for (const p of products) for (const c of p.compatibilities) {
      const l = lineOf(c.model)
      if (!lines.has(c.make)) lines.set(c.make, new Set())
      if (l) lines.get(c.make)!.add(l)
    }

    const items = products
      .map((p) => {
        const compat = p.compatibilities.filter((c) => {
          if (marca && c.make.toLowerCase() !== marca.toLowerCase()) return false
          if (linea && lineOf(c.model)?.toLowerCase() !== linea.toLowerCase()) return false
          if (anio !== null && c.yearFrom !== null && c.yearTo !== null && (anio < c.yearFrom || anio > c.yearTo)) return false
          return true
        })
        const available = Math.max(0, p.stockOnHand - p.stockReserved)
        const price = Number(p.price)
        const taxRate = Number(p.taxRate)
        return {
          sku: p.sku, nombre: p.name, marca: p.brand, categoria: p.category?.name ?? null,
          especificacion: p.specification, garantiaMeses: p.warrantyMonths, imagen: p.imageUrl,
          precio: price, iva: taxRate, precioConIva: Math.round(price * (1 + taxRate / 100)),
          disponibles: available, estado: stockState(available, p.minStock),
          compatibilidad: compat.map((c) => ({
            marca: c.make, modelo: c.model,
            anios: c.yearFrom && c.yearTo ? `${c.yearFrom}–${c.yearTo}` : 'Por confirmar',
            porConfirmar: c.needsConfirmation || c.yearFrom === null,
          })),
          coincide: !(marca || linea || anio !== null) || compat.length > 0,
        }
      })
      .filter((i) => i.coincide)
      .map((i) => { const rest: Partial<typeof i> = { ...i }; delete rest.coincide; return rest })

    return NextResponse.json({
      filtros: { marcas: [...lines.keys()].sort().map((m) => ({ marca: m, lineas: [...lines.get(m)!].sort() })) },
      total: items.length,
      productos: items,
      consultado: new Date().toISOString(),
    })
  } catch (e) {
    console.error('Error consultando catálogo público', e)
    return NextResponse.json({ error: 'No se pudo consultar el catálogo.' }, { status: 500 })
  }
}
