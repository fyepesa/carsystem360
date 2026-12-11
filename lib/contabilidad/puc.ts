// Plan Único de Cuentas para comerciantes (Decreto 2650 de 1993) — base inicial editable.
// Se cargan clases, grupos, las cuentas de uso frecuente en un comercio de autopartes y solo las subcuentas
// que el PUC define de forma estándar. Regla del sistema: una cuenta recibe movimiento solo si no tiene
// subcuentas; así, si el contador crea auxiliares (p. ej. 41350101), la cuenta padre deja de aceptar movimiento
// y la parametrización contable debe apuntar al auxiliar. El plan debe validarlo el contador de la empresa.

export type PucSeed = { code: string; name: string; thirdParty?: boolean; description?: string }

export const PUC_BASE: PucSeed[] = [
  // Clases
  { code: '1', name: 'Activo' }, { code: '2', name: 'Pasivo' }, { code: '3', name: 'Patrimonio' }, { code: '4', name: 'Ingresos' },
  { code: '5', name: 'Gastos' }, { code: '6', name: 'Costos de ventas' }, { code: '7', name: 'Costos de producción o de operación' },
  { code: '8', name: 'Cuentas de orden deudoras' }, { code: '9', name: 'Cuentas de orden acreedoras' },
  // Grupos
  { code: '11', name: 'Disponible' }, { code: '12', name: 'Inversiones' }, { code: '13', name: 'Deudores' }, { code: '14', name: 'Inventarios' },
  { code: '15', name: 'Propiedades, planta y equipo' }, { code: '16', name: 'Intangibles' }, { code: '17', name: 'Diferidos' }, { code: '18', name: 'Otros activos' },
  { code: '21', name: 'Obligaciones financieras' }, { code: '22', name: 'Proveedores' }, { code: '23', name: 'Cuentas por pagar' },
  { code: '24', name: 'Impuestos, gravámenes y tasas' }, { code: '25', name: 'Obligaciones laborales' }, { code: '26', name: 'Pasivos estimados y provisiones' },
  { code: '27', name: 'Diferidos' }, { code: '28', name: 'Otros pasivos' },
  { code: '31', name: 'Capital social' }, { code: '32', name: 'Superávit de capital' }, { code: '33', name: 'Reservas' },
  { code: '36', name: 'Resultados del ejercicio' }, { code: '37', name: 'Resultados de ejercicios anteriores' },
  { code: '41', name: 'Operacionales' }, { code: '42', name: 'No operacionales' },
  { code: '51', name: 'Operacionales de administración' }, { code: '52', name: 'Operacionales de ventas' }, { code: '53', name: 'No operacionales' },
  { code: '54', name: 'Impuesto de renta y complementarios' }, { code: '59', name: 'Ganancias y pérdidas' },
  { code: '61', name: 'Costo de ventas y de prestación de servicios' }, { code: '62', name: 'Compras' },
  { code: '81', name: 'Derechos contingentes' }, { code: '82', name: 'Deudoras fiscales' }, { code: '83', name: 'Deudoras de control' },
  { code: '91', name: 'Responsabilidades contingentes' }, { code: '92', name: 'Acreedoras fiscales' }, { code: '93', name: 'Acreedoras de control' },
  // Cuentas
  { code: '1105', name: 'Caja' }, { code: '1110', name: 'Bancos' }, { code: '1120', name: 'Cuentas de ahorro' },
  { code: '1305', name: 'Clientes' }, { code: '1330', name: 'Anticipos y avances', thirdParty: true },
  { code: '1355', name: 'Anticipo de impuestos y contribuciones o saldos a favor' }, { code: '1380', name: 'Deudores varios', thirdParty: true },
  { code: '1399', name: 'Provisiones' },
  { code: '1435', name: 'Mercancías no fabricadas por la empresa' }, { code: '1465', name: 'Inventarios en tránsito' }, { code: '1499', name: 'Provisiones' },
  { code: '1524', name: 'Equipo de oficina' }, { code: '1528', name: 'Equipo de computación y comunicación' },
  { code: '1540', name: 'Flota y equipo de transporte' }, { code: '1592', name: 'Depreciación acumulada' },
  { code: '2105', name: 'Bancos nacionales', thirdParty: true },
  { code: '2205', name: 'Nacionales' },
  { code: '2335', name: 'Costos y gastos por pagar', thirdParty: true }, { code: '2365', name: 'Retención en la fuente' },
  { code: '2367', name: 'Impuesto a las ventas retenido', thirdParty: true }, { code: '2368', name: 'Impuesto de industria y comercio retenido', thirdParty: true },
  { code: '2370', name: 'Retenciones y aportes de nómina', thirdParty: true }, { code: '2380', name: 'Acreedores varios', thirdParty: true },
  { code: '2404', name: 'De renta y complementarios' }, { code: '2408', name: 'Impuesto sobre las ventas por pagar' }, { code: '2412', name: 'De industria y comercio' },
  { code: '2505', name: 'Salarios por pagar', thirdParty: true },
  { code: '2805', name: 'Anticipos y avances recibidos' },
  { code: '3105', name: 'Capital suscrito y pagado' }, { code: '3115', name: 'Aportes sociales' }, { code: '3305', name: 'Reservas obligatorias' },
  { code: '3605', name: 'Utilidad del ejercicio' }, { code: '3610', name: 'Pérdida del ejercicio' },
  { code: '3705', name: 'Utilidades acumuladas' }, { code: '3710', name: 'Pérdidas acumuladas' },
  { code: '4135', name: 'Comercio al por mayor y al por menor' }, { code: '4175', name: 'Devoluciones en ventas (DB)' },
  { code: '4210', name: 'Financieros' }, { code: '4250', name: 'Recuperaciones' }, { code: '4295', name: 'Diversos' },
  { code: '5105', name: 'Gastos de personal' }, { code: '5110', name: 'Honorarios', thirdParty: true }, { code: '5115', name: 'Impuestos' },
  { code: '5120', name: 'Arrendamientos', thirdParty: true }, { code: '5130', name: 'Seguros' }, { code: '5135', name: 'Servicios', thirdParty: true },
  { code: '5145', name: 'Mantenimiento y reparaciones' }, { code: '5160', name: 'Depreciaciones' }, { code: '5195', name: 'Diversos' },
  { code: '5205', name: 'Gastos de personal' }, { code: '5235', name: 'Servicios' }, { code: '5295', name: 'Diversos' },
  { code: '5305', name: 'Financieros' }, { code: '5315', name: 'Gastos extraordinarios' }, { code: '5395', name: 'Gastos diversos' },
  { code: '5405', name: 'Impuesto de renta y complementarios' }, { code: '5905', name: 'Ganancias y pérdidas' },
  { code: '6135', name: 'Comercio al por mayor y al por menor' }, { code: '6205', name: 'De mercancías' },
  // Subcuentas estándar
  { code: '110505', name: 'Caja general' }, { code: '110510', name: 'Cajas menores' }, { code: '111005', name: 'Moneda nacional' },
  { code: '130505', name: 'Nacionales', thirdParty: true },
  { code: '135515', name: 'Retención en la fuente', thirdParty: true }, { code: '135517', name: 'Impuesto a las ventas retenido', thirdParty: true },
  { code: '135518', name: 'Impuesto de industria y comercio retenido', thirdParty: true },
  { code: '220505', name: 'Nacionales', thirdParty: true },
  { code: '236515', name: 'Honorarios', thirdParty: true }, { code: '236525', name: 'Servicios', thirdParty: true },
  { code: '236530', name: 'Arrendamientos', thirdParty: true }, { code: '236540', name: 'Compras', thirdParty: true },
  { code: '280505', name: 'De clientes', thirdParty: true },
  { code: '530505', name: 'Gastos bancarios' }, { code: '530515', name: 'Comisiones' }, { code: '530520', name: 'Intereses' },
]

/** Naturaleza por defecto según la clase, con las excepciones de cuentas correctoras. */
export function natureFor(code: string): 'DEBITO' | 'CREDITO' {
  if (['1399', '1499', '1592'].some((c) => code.startsWith(c))) return 'CREDITO'
  if (['4175', '3610', '3710'].some((c) => code.startsWith(c))) return 'DEBITO'
  return ['1', '5', '6', '7', '8'].includes(code[0]) ? 'DEBITO' : 'CREDITO'
}

/** Código del padre inmediato según la estructura del PUC (1, 2, 4, 6, 8, 10 dígitos). */
export function parentOf(code: string): string | null {
  if (code.length <= 1) return null
  if (code.length === 2) return code.slice(0, 1)
  if (code.length <= 4) return code.slice(0, 2)
  if (code.length <= 6) return code.slice(0, 4)
  if (code.length <= 8) return code.slice(0, 6)
  return code.slice(0, 8)
}
