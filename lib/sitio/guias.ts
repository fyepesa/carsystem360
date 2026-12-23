import type { Pagina } from './tipos'

const FECHA = { publicado: '2026-12-22', actualizado: '2026-12-22' }

// Los ejemplos numéricos se comprueban en tests/seo.test.ts.
export const GUIAS: Pagina[] = [
  {
    ...FECHA,
    slug: 'calcular-precio-de-venta',
    busqueda: 'cómo calcular el precio de venta de un producto',
    title: 'Cómo calcular el precio de venta de un producto',
    description: 'La diferencia entre margen y recargo, la fórmula correcta, un ejemplo en pesos con IVA y cuánto margen se pierde con cada descuento.',
    h1: 'Cómo calcular el precio de venta de un producto sin perder margen',
    nombre: 'Calcular el precio de venta',
    entrada: 'Sumarle 30 % al costo no deja 30 % de ganancia. Es una confusión común y, multiplicada por cientos de referencias, cuesta mucho dinero al mes.',
    secciones: [
      {
        titulo: 'Margen y recargo no son lo mismo',
        parrafos: ['El recargo se calcula sobre el costo. El margen se calcula sobre el precio de venta, y es el que dice cuánto queda de cada peso vendido.'],
        tabla: {
          columnas: ['Costo sin IVA', 'Cálculo', 'Precio sin IVA', 'Margen real'],
          filas: [
            ['$60.000', 'Recargo del 30 %: 60.000 × 1,30', '$78.000', '23,1 %'],
            ['$60.000', 'Margen del 30 %: 60.000 ÷ 0,70', '$85.714', '30,0 %'],
          ],
        },
      },
      {
        titulo: 'La fórmula',
        pasos: ['Tome el costo sin IVA e incluya el flete de compra.', 'Defina el margen que necesita, por ejemplo 30 %.', 'Divida el costo entre 1 menos el margen: 60.000 ÷ (1 − 0,30) = 85.714.', 'Sume el IVA al final: 85.714 × 1,19 = 102.000.'],
      },
      {
        titulo: 'Lo que hace un descuento',
        parrafos: ['El descuento sale completo de su ganancia. Con el precio de $85.714 y un descuento de 10 %, la venta queda en $77.143 y el margen baja de 30 % a 22,2 %.', 'Por eso conviene fijar un margen mínimo y revisar el descuento contra ese límite, no contra la costumbre.'],
      },
      {
        titulo: 'Qué revisar antes de fijar el precio',
        lista: ['El costo actual, no el de la compra anterior.', 'La garantía que ofrece y su costo cuando se cobra.', 'La rotación: un producto que se vende una vez al año ocupa espacio y dinero.', 'El precio del mercado para la misma marca y calidad.'],
      },
    ],
    preguntas: [
      { p: '¿El margen se calcula con IVA o sin IVA?', r: 'Si su negocio es responsable de IVA, sin IVA. Ese impuesto se recauda para la DIAN y no es ingreso suyo.' },
      { p: '¿Qué margen debe tener un producto?', r: 'No hay un valor único. Depende de la rotación, la competencia y sus gastos fijos; lo útil es definir un mínimo por categoría y respetarlo.' },
    ],
    relacionadas: ['/software/cotizaciones-y-ventas', '/guias/punto-de-reorden', '/software/facturacion-y-contabilidad'],
  },
  {
    ...FECHA,
    slug: 'punto-de-reorden',
    busqueda: 'punto de reorden',
    title: 'Punto de reorden: fórmula y ejemplo resuelto',
    description: 'Aprenda a calcular el punto de reorden y el stock de seguridad de un producto con un ejemplo completo, y evite agotados y compras de más.',
    h1: 'Punto de reorden: cómo calcularlo en su almacén',
    nombre: 'Punto de reorden',
    entrada: 'El punto de reorden es la cantidad que le avisa que debe comprar ya, para que la mercancía llegue antes de quedarse sin unidades.',
    secciones: [
      {
        titulo: 'La fórmula',
        parrafos: ['Punto de reorden = (venta diaria promedio × días que tarda el proveedor) + stock de seguridad.', 'Stock de seguridad = (venta diaria máxima × días máximos de entrega) − (venta diaria promedio × días promedio de entrega).'],
      },
      {
        titulo: 'Ejemplo con unas pastillas de freno',
        tabla: {
          columnas: ['Dato', 'Valor'],
          filas: [
            ['Venta de los últimos 96 días', '48 juegos'],
            ['Venta diaria promedio', '0,5 juegos'],
            ['Venta diaria máxima', '1 juego'],
            ['Entrega promedio del proveedor', '8 días'],
            ['Entrega más demorada', '12 días'],
            ['Stock de seguridad', '(1 × 12) − (0,5 × 8) = 8 juegos'],
            ['Punto de reorden', '(0,5 × 8) + 8 = 12 juegos'],
          ],
        },
        parrafos: ['Con estos datos, hay que pedir cuando queden 12 juegos disponibles.'],
      },
      {
        titulo: 'Errores frecuentes',
        lista: ['Contar las unidades reservadas como si estuvieran disponibles.', 'Olvidar lo que ya está pedido y comprar dos veces.', 'Usar el mismo mínimo para todas las referencias.', 'No recalcular cuando cambia el proveedor o la temporada.'],
      },
      {
        titulo: 'Cómo empezar sin complicarse',
        pasos: ['Ordene las referencias por ventas y tome las 20 primeras.', 'Calcule el punto de reorden solo para esas.', 'Revíselas cada semana durante un mes y corrija los mínimos.', 'Siga con el siguiente grupo.'],
      },
    ],
    preguntas: [
      { p: '¿Sirve para productos que casi no se venden?', r: 'No mucho. En los productos de baja rotación suele ser mejor comprar contra pedido que mantener existencias.' },
      { p: '¿Cada cuánto debo recalcularlo?', r: 'Como guía, cada tres meses, y siempre que cambie el tiempo de entrega o la demanda.' },
    ],
    relacionadas: ['/software/inventario-y-bodegas', '/guias/conteo-fisico-de-inventario', '/guias/calcular-precio-de-venta'],
  },
  {
    ...FECHA,
    slug: 'conteo-fisico-de-inventario',
    busqueda: 'cómo hacer un conteo físico de inventario',
    title: 'Cómo hacer un conteo físico de inventario paso a paso',
    description: 'Pasos para contar la bodega sin cerrar, cómo medir la exactitud del inventario con un ejemplo y qué hacer con las diferencias.',
    h1: 'Cómo hacer un conteo físico de inventario paso a paso',
    nombre: 'Conteo físico de inventario',
    entrada: 'Contar todo una vez al año detecta los errores cuando ya nadie recuerda qué pasó. Contar un grupo pequeño cada semana los encuentra a tiempo y no obliga a cerrar.',
    secciones: [
      {
        titulo: 'Los pasos',
        pasos: [
          'Elija el grupo que va a contar: una estantería, una categoría o los productos que más se venden.',
          'Registre primero las entradas, salidas y devoluciones pendientes de ese grupo.',
          'Cuente sin mostrar la cantidad del sistema a quien cuenta, para no influir en el resultado.',
          'Compare y vuelva a contar solo las referencias con diferencia, con otra persona.',
          'Busque la causa antes de ajustar: una venta sin registrar, un traslado a medias, un código cambiado o una pérdida.',
          'Haga el ajuste con motivo y responsable.',
        ],
      },
      {
        titulo: 'Cómo medir si va mejorando',
        parrafos: ['Exactitud del inventario = referencias sin diferencia ÷ referencias contadas × 100.', 'Si contó 50 referencias y 46 coincidieron, la exactitud es de 92 %. Anótela en cada conteo: la tendencia dice más que un número aislado.'],
      },
      {
        titulo: 'Con qué frecuencia contar',
        tabla: {
          columnas: ['Grupo', 'Qué incluye', 'Frecuencia sugerida'],
          filas: [
            ['A', 'Lo que más pesa en sus ventas', 'Cada mes'],
            ['B', 'Rotación media', 'Cada tres meses'],
            ['C', 'Lo que casi no se mueve', 'Una o dos veces al año'],
          ],
        },
      },
      {
        titulo: 'Errores frecuentes',
        lista: ['Contar mientras se despacha del mismo estante.', 'Ajustar sin averiguar la causa.', 'Olvidar la mercancía reservada, averiada o en tránsito entre bodegas.', 'Dejar que la misma persona custodie, cuente y ajuste.'],
      },
    ],
    preguntas: [
      { p: '¿El conteo por grupos reemplaza el inventario de fin de año?', r: 'Ayuda a llegar con pocas diferencias, pero no siempre lo reemplaza. Consulte con su contador qué soporte necesita para el cierre.' },
      { p: '¿Cuántas personas se necesitan?', r: 'Dos por grupo funcionan bien: una cuenta y otra registra. El recuento de las diferencias debe hacerlo alguien distinto.' },
    ],
    relacionadas: ['/software/inventario-y-bodegas', '/guias/punto-de-reorden', '/software/logistica-y-entregas'],
  },
  {
    ...FECHA,
    slug: 'compatibilidad-de-repuestos',
    busqueda: 'cómo saber si un repuesto es compatible con un carro',
    title: 'Cómo saber si un repuesto es compatible con un carro',
    description: 'Los datos que debe pedir antes de vender o comprar un repuesto, cómo registrar la compatibilidad y cómo reducir las devoluciones.',
    h1: 'Cómo saber si un repuesto es compatible con un vehículo',
    nombre: 'Compatibilidad de repuestos',
    entrada: 'Dos carros de la misma línea y el mismo año pueden usar piezas distintas. Confirmar la compatibilidad antes de despachar evita una devolución, un segundo envío y un cliente molesto.',
    secciones: [
      {
        titulo: 'Los datos que hay que pedir',
        lista: ['Marca, línea y año modelo, como aparecen en la tarjeta de propiedad.', 'Cilindraje y versión.', 'Número de identificación del vehículo (VIN), cuando la pieza cambia dentro del mismo año.', 'Referencia grabada en la pieza usada o una foto de ella.'],
      },
      {
        titulo: 'Qué revisar según la pieza',
        tabla: {
          columnas: ['Pieza', 'Dato que suele marcar la diferencia'],
          filas: [
            ['Pastillas de freno', 'Forma del respaldo, sensor y sistema de freno'],
            ['Disco de freno', 'Diámetro, espesor y número de agujeros'],
            ['Filtro de aceite', 'Rosca, diámetro del sello y válvula'],
            ['Batería', 'Tamaño de caja, polaridad, borne y capacidad de arranque'],
            ['Amortiguador', 'Eje delantero o trasero, lado y tipo de montaje'],
          ],
        },
      },
      {
        titulo: 'Cómo registrarla en su inventario',
        pasos: ['Use campos separados para marca, línea, año inicial y año final. Un texto libre no se puede filtrar.', 'Guarde la referencia del fabricante y las equivalentes que haya comprobado.', 'Marque «por confirmar» lo que no esté verificado.', 'Cuando haya una devolución por incompatibilidad, corrija la ficha ese mismo día.'],
      },
    ],
    preguntas: [
      { p: '¿Basta con la marca, la línea y el año?', r: 'Para muchas piezas sí, pero no para todas. Si hubo un cambio de versión o de motor en ese año, pida el cilindraje, el VIN o la referencia de la pieza usada.' },
      { p: '¿Un repuesto homologado sirve igual que el original?', r: 'Puede servir si cumple las mismas medidas y especificaciones. Compare la ficha técnica y la garantía del fabricante, no solo el precio.' },
    ],
    relacionadas: ['/software/almacenes-de-repuestos', '/guias/punto-de-reorden', '/guias/conteo-fisico-de-inventario'],
  },
]
