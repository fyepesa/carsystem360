# Posicionamiento orgánico (SEO)

Público: empresas que guardan, venden y entregan su propia mercancía (almacenes, bodegas y distribuidoras), con una página
especializada para almacenes de repuestos. Decisión de Fredy del 2026-12-22 (hora de Colombia).

## Qué se indexa

| Páginas | ¿En Google? | Por qué |
|---|---|---|
| `/`, `/software/*`, `/guias`, `/guias/*`, `/registro-empresa`, `/privacidad` | Sí, están en `/sitemap.xml` | Presentan la plataforma |
| `/catalogo`, `/solicitar` | No (`noindex`) | Son referencias de demostración: traerían compradores que no se pueden atender |
| `/login`, `/registro`, `/recuperar`, `/restablecer`, `/baja` | No (`noindex`) | No aportan a una búsqueda |
| `/e/<empresa>/…` | No (cabecera `X-Robots-Tag`) | Sus enlaces internos dependen de una cookie que Google no usa |
| `/admin`, `/portal`, `/api` | Bloqueadas en `robots.txt` | Privadas |

Una página con `noindex` no se debe bloquear en `robots.txt`: Google tiene que abrirla para leer la orden.

## Dónde está cada cosa

- `lib/seo.ts`: dirección oficial, metadatos y datos estructurados.
- `lib/sitio/soluciones.ts` y `lib/sitio/guias.ts`: textos. Cada página atiende una sola búsqueda (`busqueda`).
- `app/sitemap.ts` y `app/robots.ts`: se generan de esos textos.
- `tests/seo.test.ts` y `e2e/sitio.spec.ts`: longitudes, repetidos, enlaces, cálculos de las guías e indexación.

Para agregar una guía: añada un objeto en `guias.ts`, enlácela desde otra página en `relacionadas` y suba el cambio. Al editar
un texto de forma importante, actualice `actualizado`.

## Variables (opcionales)

| Variable | Uso |
|---|---|
| `GOOGLE_SITE_VERIFICATION` | Código de Search Console (método «Etiqueta HTML», solo el valor de `content`). Requiere volver a desplegar |
| `SITE_URL` | Fija la dirección oficial. Sin ella se usa el dominio de producción de Vercel |

## Reglas

- No publicar funciones que no existen. Hoy no hay lotes, vencimientos, seriales, código de barras, inventario por dueño,
  cobro de almacenamiento, manifiestos de carga ni GPS.
- La factura electrónica necesita un proveedor tecnológico contratado; las páginas lo dicen.
- No declarar calificaciones, clientes ni precios que no sean reales.
- No usar `FAQPage` para buscar resultados enriquecidos: Google los retiró. Las preguntas quedan como texto útil.
