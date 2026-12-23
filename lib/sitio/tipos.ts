// Contenido de las páginas públicas de posicionamiento. Los textos viven en soluciones.ts y guias.ts.
export interface Seccion {
  titulo: string
  parrafos?: string[]
  lista?: string[]
  pasos?: string[]
  tabla?: { columnas: string[]; filas: string[][] }
}

export interface Pagina {
  slug: string
  /** Búsqueda principal que atiende la página: una sola por página, para que no compitan entre sí. */
  busqueda: string
  /** Título de Google (hasta 60 caracteres). */
  title: string
  /** Descripción de Google (hasta 160 caracteres). */
  description: string
  h1: string
  nombre: string
  entrada: string
  secciones: Seccion[]
  preguntas: { p: string; r: string }[]
  relacionadas: string[]
  imagen?: { src: string; alt: string; ancho: number; alto: number }
  publicado: string
  actualizado: string
}
