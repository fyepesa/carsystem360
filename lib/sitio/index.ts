import { GUIAS } from './guias'
import { SOLUCIONES } from './soluciones'
import type { Pagina } from './tipos'

export { GUIAS, SOLUCIONES }
export type { Pagina, Seccion } from './tipos'

export const HOME = {
  title: 'Software de inventario y logística para almacenes en Colombia',
  description: 'Inventario por bodega, cotizaciones, ventas, rutas de entrega, cartera y contabilidad de su almacén o distribuidora en una sola plataforma en línea.',
}
export const GUIAS_INDICE = {
  title: 'Guías para administrar un almacén o bodega | CarSystem360',
  description: 'Guías prácticas con fórmulas y ejemplos para fijar precios, comprar a tiempo y mantener el inventario al día en su almacén.',
}

const RUTAS: [string, Pagina][] = [...SOLUCIONES.map((p): [string, Pagina] => [`/software/${p.slug}`, p]), ...GUIAS.map((p): [string, Pagina] => [`/guias/${p.slug}`, p])]
const PAGINAS = new Map(RUTAS)

export const paginaPorRuta = (path: string) => PAGINAS.get(path)

/** Todo lo que va al mapa del sitio: solo páginas que deben aparecer en Google. */
export function rutasIndexables(): { path: string; actualizado?: string }[] {
  const ultima = RUTAS.map(([, p]) => p.actualizado).sort().at(-1)
  return [
    { path: '/', actualizado: ultima },
    { path: '/guias', actualizado: GUIAS.map((g) => g.actualizado).sort().at(-1) },
    ...RUTAS.map(([path, p]) => ({ path, actualizado: p.actualizado })),
    { path: '/registro-empresa' },
    { path: '/privacidad' },
  ]
}
