/* Carga inicial CARSYSTEM 360° desde los 9 CSV del expediente (incluye ventas.csv), aplicando las correcciones aprobadas.
   Idempotente: todo se hace con upsert / ids deterministas; se puede volver a ejecutar sin duplicar. */
import bcrypt from 'bcryptjs';
import { CustomerType, QuotationStatus, CountLineStatus, Priority, Prisma } from '@prisma/client';
import { prisma } from '../lib/db';
import { ROLES, ROLE_CODES, PERMISSIONS, PERMISSION_CODES, ROLE_PERMISSIONS, MODULE_KEYS, type RoleCode } from '../lib/rbac';
import { readCsv, v, num, int, day, addDays, parseCompatibility, parseVehicle, slug, type Row } from './seed-utils';

interface Stat { file: string; entity: string; total: number; before: number; after: number; skipped: number; warnings: string[]; errors: string[] }
const stats: Stat[] = [];
const D = (n: number | null | undefined) => new Prisma.Decimal(n ?? 0);

async function track(file: string, entity: string, total: number, count: () => Promise<number>, run: (s: Stat) => Promise<void>) {
  const s: Stat = { file, entity, total, before: await count(), after: 0, skipped: 0, warnings: [], errors: [] };
  await run(s);
  s.after = await count();
  stats.push(s);
  const inserted = s.after - s.before;
  console.log(`✔ ${file.padEnd(20)} ${entity.padEnd(16)} filas=${total} nuevas=${inserted} actualizadas=${total - inserted - s.skipped} omitidas=${s.skipped} avisos=${s.warnings.length}`);
}

async function main() {
  console.log('— CARSYSTEM 360° · carga inicial —');

  // 1) Roles y permisos (espejo de lib/rbac.ts)
  for (const code of ROLE_CODES) {
    const r = ROLES[code];
    await prisma.role.upsert({ where: { code }, update: { name: r.name, description: r.description, isStaff: r.isStaff }, create: { code, name: r.name, description: r.description, isStaff: r.isStaff } });
  }
  for (const code of PERMISSION_CODES) {
    const p = PERMISSIONS[code];
    await prisma.permission.upsert({ where: { code }, update: { module: p.module, description: p.description }, create: { code, module: p.module, description: p.description } });
  }
  const rp = ROLE_CODES.flatMap((role: RoleCode) => (ROLE_PERMISSIONS[role] ?? []).map((permissionCode) => ({ roleCode: role, permissionCode })));
  await prisma.rolePermission.createMany({ data: rp, skipDuplicates: true });
  console.log(`✔ roles=${ROLE_CODES.length} permisos=${PERMISSION_CODES.length} asignaciones=${rp.length}`);

  const clientes = readCsv('clientes.csv');
  const productos = readCsv('productos.csv');
  const inventario = readCsv('inventario.csv');
  const campanas = readCsv('campanas.csv');
  const publicaciones = readCsv('publicaciones.csv');
  const cotizaciones = readCsv('cotizaciones.csv');
  const interacciones = readCsv('interacciones.csv');
  const pqr = readCsv('pqr.csv');
  const ventas = readCsv('ventas.csv');

  // 2) Colaboradores E02…E08 — Corrección 7: identificador genérico (sin nombres en el origen)
  const empCodes = new Set<string>();
  interacciones.forEach((r: Row) => { const c = v(r.asesor_id); if (c) empCodes.add(c); });
  pqr.forEach((r: Row) => { const c = v(r.responsable); if (c) empCodes.add(c); });
  for (let i = 2; i <= 8; i++) empCodes.add(`E0${i}`);
  for (const code of Array.from(empCodes).sort()) {
    await prisma.employee.upsert({ where: { code }, update: {}, create: { code, label: `Colaborador ${code}`, sourceFile: 'interacciones.csv / pqr.csv' } });
  }

  // 3) Clientes — Correcciones 2 (C009 sin fecha) y 3 (C012 ciudad Medellín, zona no registrada)
  const customerId = new Map<string, string>();
  await track('clientes.csv', 'Customer', clientes.length, () => prisma.customer.count(), async (s) => {
    for (const r of clientes) {
      const code = v(r.cliente_id);
      if (!code || !v(r.nombre)) { s.skipped++; s.errors.push(`Fila sin código o nombre: ${JSON.stringify(r)}`); continue; }
      let city = v(r.ciudad);
      let zone = v(r.zona);
      if (!city) { city = 'Medellín'; s.warnings.push(`${code}: ciudad vacía → asignada "Medellín" (corrección aprobada)`); }
      if (!zone) { zone = 'No registrada'; s.warnings.push(`${code}: zona vacía → "No registrada"`); }
      const registeredAt = day(r.fecha_registro);
      if (!registeredAt) s.warnings.push(`${code}: fecha de registro vacía → se muestra "No registrada"`);
      const [contactName, contactRole] = (v(r.contacto) ?? '').split('·').map((x: string) => x.trim());
      const type = r.segmento === 'Taller' ? CustomerType.TALLER : CustomerType.PARTICULAR;
      const credit = (v(r.condicion_pago) ?? '').match(/(\d+)\s*días/);
      const data = {
        name: v(r.nombre) ?? code, type, contactName: contactName || null, contactRole: contactRole || null,
        phone: v(r.telefono), city, zone, preferredChannel: v(r.canal_preferido),
        specialty: type === CustomerType.TALLER ? v(r.vehiculo_o_especialidad) : null,
        paymentTerms: v(r.condicion_pago), creditDays: credit ? Number(credit[1]) : null,
        dataConsent: v(r.autoriza_tratamiento_datos) ?? 'No registrado', registeredAt, sourceFile: 'clientes.csv',
      };
      const c = await prisma.customer.upsert({ where: { code }, update: data, create: { code, ...data } });
      customerId.set(code, c.id);
      if (type === CustomerType.PARTICULAR) {
        const veh = parseVehicle(r.vehiculo_o_especialidad);
        if (veh) await prisma.customerVehicle.upsert({ where: { id: `veh-${code}` }, update: veh, create: { id: `veh-${code}`, customerId: c.id, ...veh, sourceFile: 'clientes.csv' } });
      }
    }
  });

  // 4) Catálogo: proveedores, categorías, ubicaciones, productos (+ datos de inventario)
  const invBySku = new Map<string, Row>(inventario.map((r: Row) => [r.sku ?? '', r]));
  const productId = new Map<string, string>();
  const productPrice = new Map<string, number>();
  const productSupplier = new Map<string, string | null>();
  await track('productos.csv', 'Product', productos.length, () => prisma.product.count(), async (s) => {
    for (const r of productos) {
      const sku = v(r.sku);
      const price = num(r.precio_cop);
      if (!sku || price === null) { s.skipped++; s.errors.push(`Producto sin SKU o precio: ${JSON.stringify(r)}`); continue; }
      const inv = invBySku.get(sku);
      if (!inv) s.warnings.push(`${sku}: sin fila en inventario.csv`);
      const cat = await prisma.productCategory.upsert({ where: { name: v(r.categoria) ?? 'Sin categoría' }, update: {}, create: { name: v(r.categoria) ?? 'Sin categoría' } });
      const supName = v(r.proveedor);
      const sup = supName ? await prisma.supplier.upsert({ where: { name: supName }, update: {}, create: { name: supName, sourceFile: 'productos.csv' } }) : null;
      const locName = v(inv?.ubicacion);
      const loc = locName ? await prisma.inventoryLocation.upsert({ where: { code: slug(locName) }, update: { name: locName }, create: { code: slug(locName), name: locName } }) : null;
      const compat = v(r.compatibilidad);
      const needsConf = /confirmar/i.test(compat ?? '');
      const data = {
        name: v(r.producto) ?? sku, categoryId: cat.id, brand: v(r.marca), manufacturerRef: v(r.referencia_fabricante),
        specification: v(r.especificacion), compatibilityText: compat, compatibilityNeedsConfirmation: needsConf,
        price: D(price), cost: inv ? D(num(inv.costo_promedio_cop)) : null, warrantyMonths: int(r.garantia_meses),
        supplierId: sup?.id ?? null, locationId: loc?.id ?? null,
        // Corrección 1: se conserva el stock del sistema; nunca se ajusta automáticamente al conteo físico
        stockOnHand: int(inv?.stock_registrado) ?? 0, minStock: int(inv?.stock_minimo) ?? 0, reorderDays: int(inv?.tiempo_reposicion_dias),
        sourceFile: 'productos.csv + inventario.csv',
      };
      const p = await prisma.product.upsert({ where: { sku }, update: data, create: { sku, ...data } });
      productId.set(sku, p.id);
      productPrice.set(sku, price);
      productSupplier.set(sku, sup?.id ?? null);
      const rows = parseCompatibility(compat);
      for (let i = 0; i < rows.length; i++) {
        const c = rows[i];
        if (!c) continue;
        const id = `vc-${sku}-${i + 1}`;
        const cdata = { make: c.make, model: c.model, yearFrom: c.yearFrom, yearTo: c.yearTo, engine: c.engine, notes: c.notes, needsConfirmation: c.needsConfirmation, source: 'CSV' };
        await prisma.vehicleCompatibility.upsert({ where: { id }, update: cdata, create: { id, productId: p.id, ...cdata } });
      }
      if (rows.length === 0) s.warnings.push(`${sku}: compatibilidad no estructurable ("${compat ?? ''}") → requiere confirmación del asesor`);
    }
  });

  // 5) Inventario: saldo inicial + conteo físico — Corrección 1: diferencias "pendiente de investigación"
  await track('inventario.csv', 'InventoryCountLine', inventario.length, () => prisma.inventoryCountLine.count(), async (s) => {
    const count = await prisma.inventoryCount.upsert({
      where: { code: 'CF-2026-09-30' },
      update: {},
      create: { code: 'CF-2026-09-30', countDate: day('2026-09-30') ?? new Date(), status: 'EN_INVESTIGACION', sourceFile: 'inventario.csv', notes: 'Conteo físico del expediente. Las diferencias no ajustan el stock: quedan pendientes de investigación y requieren autorización de Gerencia o Administración.' },
    });
    let sys = 0; let phys = 0;
    for (const r of inventario) {
      const sku = v(r.sku) ?? '';
      const pid = productId.get(sku);
      if (!pid) { s.skipped++; s.errors.push(`${sku}: producto no existe en catálogo`); continue; }
      const systemQty = int(r.stock_registrado) ?? 0;
      const physicalQty = int(r.stock_fisico) ?? 0;
      const difference = physicalQty - systemQty;
      sys += systemQty; phys += physicalQty;
      if (int(r.diferencia) !== null && int(r.diferencia) !== difference) s.warnings.push(`${sku}: diferencia del archivo (${r.diferencia}) no coincide con el cálculo (${difference})`);
      const status = difference === 0 ? CountLineStatus.SIN_DIFERENCIA : CountLineStatus.PENDIENTE_INVESTIGACION;
      await prisma.inventoryCountLine.upsert({
        where: { countId_productId: { countId: count.id, productId: pid } },
        update: { systemQty, physicalQty, difference, sheetUpdatedAt: day(r.ultima_actualizacion_hoja) },
        create: { countId: count.id, productId: pid, systemQty, physicalQty, difference, status, sheetUpdatedAt: day(r.ultima_actualizacion_hoja) },
      });
      await prisma.inventoryMovement.upsert({
        where: { id: `mov-saldo-${sku}` }, update: {},
        create: { id: `mov-saldo-${sku}`, productId: pid, type: 'SALDO_INICIAL', quantity: systemQty, onHandAfter: systemQty, reservedAfter: 0, reason: 'Saldo inicial según hoja de inventario (stock registrado)', documentRef: 'inventario.csv', sourceFile: 'inventario.csv', createdAt: day(r.ultima_actualizacion_hoja) ?? new Date() },
      });
      if (difference !== 0) s.warnings.push(`${sku}: sistema ${systemQty} vs físico ${physicalQty} (dif. ${difference}) → pendiente de investigación`);
    }
    console.log(`  Inventario: sistema=${sys} físico=${phys} diferencia=${phys - sys} (sin ajuste automático)`);
  });

  // 6) Campañas y publicaciones
  const campaignId = new Map<string, string>();
  await track('campanas.csv', 'Campaign', campanas.length, () => prisma.campaign.count(), async () => {
    for (const r of campanas) {
      const code = v(r.campana_id) ?? '';
      const data = {
        name: v(r.nombre) ?? code, channel: v(r.canal) ?? 'No registrado', type: v(r.tipo) ?? 'No registrado',
        startDate: day(r.fecha_inicio) ?? new Date(), endDate: day(r.fecha_fin), objective: v(r.objetivo_declarado),
        investment: D(num(r.inversion_cop)), publicationsCount: int(r.publicaciones), reach: int(r.alcance), interactionsCount: int(r.interacciones),
        clicks: int(r.clics), platformMessages: int(r.mensajes_recibidos_plataforma), contactsRegistered: int(r.contactos_registrados),
        quotationsAttributed: int(r.cotizaciones_con_origen), salesAttributed: int(r.ventas_con_origen),
        salesValueAttributed: num(r.valor_ventas_con_origen_cop) === null ? null : D(num(r.valor_ventas_con_origen_cop)),
        measurementNote: v(r.nota_medicion), sourceFile: 'campanas.csv',
      };
      const c = await prisma.campaign.upsert({ where: { code }, update: data, create: { code, ...data } });
      campaignId.set(code, c.id);
    }
  });
  await track('publicaciones.csv', 'Publication', publicaciones.length, () => prisma.publication.count(), async (s) => {
    for (const r of publicaciones) {
      const code = v(r.post_id) ?? '';
      const camp = v(r.campana_id);
      if (camp && !campaignId.get(camp)) s.warnings.push(`${code}: campaña ${camp} inexistente`);
      if (v(r.clics_enlace) === null) s.warnings.push(`${code}: sin dato de clics en la exportación`);
      const data = {
        date: day(r.fecha) ?? new Date(), network: v(r.red) ?? '', format: v(r.formato) ?? '', topic: v(r.tema) ?? '', text: v(r.texto) ?? '',
        campaignId: camp ? campaignId.get(camp) ?? null : null, paid: r.pagada === 'Sí', reach: int(r.alcance), likes: int(r.me_gusta),
        comments: int(r.comentarios), shares: int(r.compartidos), saves: int(r.guardados), interactions: int(r.interacciones),
        linkClicks: int(r.clics_enlace), directMessages: int(r.mensajes_directos), sourceFile: 'publicaciones.csv',
      };
      await prisma.publication.upsert({ where: { code }, update: data, create: { code, ...data } });
    }
  });

  // 7) Cotizaciones — Corrección 6: asesor cruzado desde interacciones
  const advisorByQuote = new Map<string, string>();
  [...interacciones].sort((a: Row, b: Row) => `${a.fecha}${a.hora_entrada}`.localeCompare(`${b.fecha}${b.hora_entrada}`)).forEach((r: Row) => {
    const q = v(r.cotizacion_id); const a = v(r.asesor_id);
    if (q && a && !advisorByQuote.has(q)) advisorByQuote.set(q, a);
  });
  const quotationId = new Map<string, string>();
  const quoteRow = new Map<string, Row>();
  const wonQuotes = new Set<string>();
  await track('cotizaciones.csv', 'Quotation', cotizaciones.length, () => prisma.quotation.count(), async (s) => {
    for (const r of cotizaciones) {
      const number = v(r.cotizacion_id) ?? '';
      const sku = v(r.sku) ?? '';
      const pid = productId.get(sku);
      const qty = int(r.cantidad) ?? 1;
      if (!pid) { s.skipped++; s.errors.push(`${number}: SKU ${sku} no existe`); continue; }
      const cust = v(r.cliente_id);
      if (cust && !customerId.get(cust)) s.warnings.push(`${number}: cliente ${cust} no existe`);
      const price = productPrice.get(sku) ?? 0;
      const total = price * qty;
      const isWon = r.estado === 'Ganada';
      const status = isWon ? QuotationStatus.CONVERTIDA : QuotationStatus.RECHAZADA;
      const advisorCode = advisorByQuote.get(number) ?? null;
      if (!advisorCode) s.warnings.push(`${number}: sin asesor identificable en interacciones → queda sin asignar`);
      const date = day(r.fecha) ?? new Date();
      const data = {
        date, customerId: cust ? customerId.get(cust) ?? null : null, advisorCode, channel: v(r.canal) ?? 'No registrado', status,
        originalStatus: v(r.estado), responseHours: num(r.horas_respuesta) === null ? null : D(num(r.horas_respuesta)),
        validUntil: addDays(date, 15), lossReason: isWon ? null : v(r.motivo_perdida) ?? 'No registrado',
        subtotal: D(total), tax: D(0), total: D(total), isHistorical: true, sourceFile: 'cotizaciones.csv',
        notes: 'Valor calculado con el precio actual de catálogo, sin IVA (el archivo no trae valores).',
      };
      const q = await prisma.quotation.upsert({ where: { number }, update: data, create: { number, ...data } });
      quotationId.set(number, q.id);
      await prisma.quotationItem.upsert({
        where: { id: `qi-${number}` }, update: { quantity: qty, unitPrice: D(price), lineTotal: D(total) },
        create: { id: `qi-${number}`, quotationId: q.id, productId: pid, description: sku, quantity: qty, unitPrice: D(price), lineTotal: D(total), compatibilityStatus: 'NO_REGISTRADA' },
      });
      await prisma.quotationStatusHistory.upsert({
        where: { id: `qh-${number}-import` }, update: {},
        create: { id: `qh-${number}-import`, quotationId: q.id, toStatus: status, note: `Importada desde cotizaciones.csv (estado original: ${r.estado})`, userName: 'Carga inicial', createdAt: date },
      });
      quoteRow.set(number, r);
      if (isWon) wonQuotes.add(number);
    }
  });

  // 8) Ventas históricas V001…V044 — fuente oficial: ventas.csv (reemplaza la derivación desde cotizaciones ganadas).
  //    Se valida cada venta contra su cotización (cliente, SKU, cantidad, fecha, estado Ganada) y contra el precio de catálogo.
  //    Importar historia NO descuenta inventario, NO crea entregas ni envía mensajes.
  const orderId = new Map<string, string>();
  const orderQuote = new Map<string, string>();
  await track('ventas.csv', 'Order', ventas.length, () => prisma.order.count(), async (s) => {
    let sum = 0;
    const seenQuotes = new Set<string>();
    for (const r of ventas) {
      const number = v(r.venta_id);
      const qNumber = v(r.cotizacion_id);
      const sku = v(r.sku) ?? '';
      const qty = int(r.cantidad);
      const value = num(r.valor_cop);
      const pid = productId.get(sku);
      if (!number || !pid || !qty || qty <= 0 || value === null) { s.skipped++; s.errors.push(`Venta inválida (id, SKU, cantidad o valor): ${JSON.stringify(r)}`); continue; }
      const cust = v(r.cliente_id);
      if (cust && !customerId.get(cust)) s.warnings.push(`${number}: cliente ${cust} no existe en clientes.csv`);
      const q = qNumber ? quoteRow.get(qNumber) : undefined;
      if (!qNumber) s.warnings.push(`${number}: sin cotización asociada`);
      else if (!q) s.warnings.push(`${number}: cotización ${qNumber} no existe en cotizaciones.csv`);
      else {
        if (!wonQuotes.has(qNumber)) s.warnings.push(`${number}: cotización ${qNumber} no figura como Ganada (estado: ${q.estado})`);
        if (seenQuotes.has(qNumber)) s.warnings.push(`${number}: cotización ${qNumber} ya tiene otra venta en el archivo`);
        for (const f of ['fecha', 'cliente_id', 'sku', 'cantidad'] as const) {
          if ((v(q[f]) ?? '') !== (v(r[f]) ?? '')) s.warnings.push(`${number}: ${f} difiere de ${qNumber} (cotización "${q[f] ?? ''}" vs venta "${r[f] ?? ''}")`);
        }
        seenQuotes.add(qNumber);
      }
      const catalog = (productPrice.get(sku) ?? 0) * qty;
      if (catalog !== value) s.warnings.push(`${number}: valor del archivo ${value} ≠ cantidad × precio de catálogo ${catalog}; se conserva el valor del archivo`);
      const unit = value / qty;
      const date = day(r.fecha) ?? new Date();
      const data = {
        date, quotationId: qNumber ? quotationId.get(qNumber) ?? null : null, customerId: cust ? customerId.get(cust) ?? null : null,
        status: 'HISTORICO' as const, channel: q ? v(q.canal) : null, subtotal: D(value), tax: D(0), total: D(value),
        paymentStatus: 'NO_REGISTRADO', isHistorical: true, sourceRef: qNumber, sourceFile: 'ventas.csv',
        notes: 'Venta histórica importada de ventas.csv. Valor tal como figura en el archivo (sin IVA discriminado). No afecta inventario ni genera entregas.',
      };
      const o = await prisma.order.upsert({ where: { number }, update: data, create: { number, ...data } });
      orderId.set(number, o.id);
      if (qNumber) orderQuote.set(number, qNumber);
      const item = { productId: pid, description: sku, quantity: qty, unitPrice: D(unit), lineTotal: D(value), quantityDelivered: qty };
      await prisma.orderItem.upsert({ where: { id: `oi-${number}` }, update: item, create: { id: `oi-${number}`, orderId: o.id, ...item } });
      const note = `Importada desde ventas.csv${qNumber ? ` (cotización ${qNumber})` : ''}`;
      await prisma.orderStatusHistory.upsert({
        where: { id: `oh-${number}-import` }, update: { note },
        create: { id: `oh-${number}-import`, orderId: o.id, toStatus: 'HISTORICO', note, userName: 'Carga inicial', createdAt: date },
      });
      sum += value;
    }
    const missing = Array.from(wonQuotes).filter((qn) => !seenQuotes.has(qn)).sort();
    if (missing.length) s.warnings.push(`Cotizaciones Ganadas sin venta en ventas.csv: ${missing.join(', ')}`);
    console.log(`  Ventas importadas: ${orderId.size} · total $${sum.toLocaleString('es-CO')} COP · ganadas sin venta: ${missing.length} · avisos: ${s.warnings.length}`);
  });
  // El lote anterior (pedidos derivados de cotizaciones.csv) queda marcado como reemplazado por ventas.csv.
  await prisma.importBatch.updateMany({
    where: { id: 'seed-cotizaciones-csv-order' },
    data: { status: 'REEMPLAZADO', issues: { avisos: ['Lote reemplazado: los pedidos V001–V044 ahora se importan directamente desde ventas.csv con los mismos números.'] } },
  });

  await seedRest({ interacciones, pqr, customerId, productId, productSupplier, campaignId, quotationId, orderId, orderQuote });
}

interface Ctx {
  interacciones: Row[]; pqr: Row[];
  customerId: Map<string, string>; productId: Map<string, string>; productSupplier: Map<string, string | null>;
  campaignId: Map<string, string>; quotationId: Map<string, string>; orderId: Map<string, string>; orderQuote: Map<string, string>;
}

async function seedRest(ctx: Ctx) {
  const { interacciones, pqr, customerId, productId, productSupplier, campaignId, quotationId, orderId, orderQuote } = ctx;

  // 9) Interacciones — Corrección 4: sin cliente → contacto no identificado (customerId null)
  await track('interacciones.csv', 'Interaction', interacciones.length, () => prisma.interaction.count(), async (s) => {
    let unidentified = 0;
    for (const r of interacciones) {
      const code = v(r.interaccion_id) ?? '';
      const cust = v(r.cliente_id);
      if (!cust) unidentified++;
      const camp = v(r.campana_id); const q = v(r.cotizacion_id); const sku = v(r.sku_consultado);
      if (q && !quotationId.get(q)) s.warnings.push(`${code}: cotización ${q} no existe`);
      const data = {
        occurredAt: day(r.fecha, r.hora_entrada) ?? new Date(), channel: v(r.canal) ?? 'No registrado',
        customerId: cust ? customerId.get(cust) ?? null : null, contactOrigin: v(r.origen_contacto),
        campaignId: camp ? campaignId.get(camp) ?? null : null, advisorCode: v(r.asesor_id), reason: v(r.motivo) ?? 'No registrado',
        quotationId: q ? quotationId.get(q) ?? null : null, productId: sku ? productId.get(sku) ?? null : null,
        firstResponseMinutes: int(r.minutos_primera_respuesta), priceSentMinutes: int(r.minutos_envio_precio), result: v(r.resultado),
        tags: cust ? null : 'contacto-no-identificado', sourceFile: 'interacciones.csv',
      };
      const it = await prisma.interaction.upsert({ where: { code }, update: data, create: { code, ...data } });
      if (data.campaignId) {
        await prisma.campaignAttribution.upsert({
          where: { interactionId: it.id }, update: {},
          create: { campaignId: data.campaignId, interactionId: it.id, quotationId: data.quotationId, customerId: data.customerId, method: 'ORIGEN_REGISTRADO_EN_INTERACCION' },
        });
      }
    }
    s.warnings.push(`${unidentified} interacciones sin cliente → registradas como contactos no identificados`);
    console.log(`  Interacciones sin cliente (contactos no identificados): ${unidentified}`);
  });

  // 10) PQR y garantías
  await track('pqr.csv', 'CustomerRequest', pqr.length, () => prisma.customerRequest.count(), async (s) => {
    for (const r of pqr) {
      const code = v(r.pqr_id) ?? '';
      const cust = v(r.cliente_id); const sale = v(r.venta_id); const q = v(r.cotizacion_id); const sku = v(r.sku);
      if (sale && !orderId.get(sale)) s.warnings.push(`${code}: venta ${sale} no encontrada en ventas.csv`);
      if (sale && q && orderQuote.get(sale) && orderQuote.get(sale) !== q) s.warnings.push(`${code}: la venta ${sale} corresponde a ${orderQuote.get(sale)}, no a ${q}`);
      if (!v(r.responsable)) s.warnings.push(`${code}: sin responsable asignado`);
      const type = v(r.tipo) ?? 'Petición';
      const date = day(r.fecha) ?? new Date();
      const closed = (v(r.estado) ?? '').toLowerCase() === 'cerrada';
      const days = int(r.dias_resolucion);
      const data = {
        date, customerId: cust ? customerId.get(cust) ?? null : null, orderId: sale ? orderId.get(sale) ?? null : null, saleRef: sale,
        quotationId: q ? quotationId.get(q) ?? null : null, productId: sku ? productId.get(sku) ?? null : null,
        type, channel: v(r.canal) ?? 'No registrado', description: v(r.descripcion) ?? '',
        priority: type === 'Garantía' || type === 'Reclamo' ? Priority.ALTA : Priority.MEDIA,
        status: closed ? 'CERRADA' : 'ABIERTA', resolutionDays: days, responsibleCode: v(r.responsable),
        closedAt: closed && days !== null ? addDays(date, days) : null, dueDate: addDays(date, 15), sourceFile: 'pqr.csv',
      };
      const req = await prisma.customerRequest.upsert({ where: { code }, update: data, create: { code, ...data } });
      if (type === 'Garantía') {
        await prisma.warranty.upsert({
          where: { requestId: req.id }, update: {},
          create: { requestId: req.id, productId: data.productId, supplierId: sku ? productSupplier.get(sku) ?? null : null, status: closed ? 'RESUELTA' : 'EN_REVISION' },
        });
      }
    }
  });

  await seedUsersAndSystem(customerId);
}

async function seedUsersAndSystem(customerId: Map<string, string>) {
  // 11) Usuarios: uno por rol (contraseña demo) + cuenta administradora configurable por variables de entorno
  const demo = process.env.DEMO_USERS_PASSWORD;
  if (!demo) throw new Error('Defina DEMO_USERS_PASSWORD antes de ejecutar el seed.');
  const adminEmail = (process.env.ADMIN_EMAIL?.trim() || 'admin@carsystem.com').toLowerCase();
  const users: { email: string; name: string; role: RoleCode; password: string; employeeCode?: string; customerCode?: string; forcePassword?: boolean }[] = [
    { email: adminEmail, name: 'Administrador del sistema', role: 'ADMIN', password: process.env.ADMIN_PASSWORD?.trim() || demo },
    { email: 'gerencia@carsystem.com', name: 'Gerencia general', role: 'GERENCIA', password: demo },
    { email: 'coordinacion@carsystem.com', name: 'Coordinación comercial', role: 'COORDINACION', password: demo },
    { email: 'asesor@carsystem.com', name: 'Asesor comercial E04', role: 'ASESOR', password: demo, employeeCode: 'E04' },
    { email: 'bodega@carsystem.com', name: 'Responsable de bodega', role: 'BODEGA', password: demo },
    { email: 'logistica@carsystem.com', name: 'Coordinación de logística', role: 'LOGISTICA', password: demo },
    { email: 'marketing@carsystem.com', name: 'Equipo de marketing', role: 'MARKETING', password: demo },
    { email: 'cliente@carsystem.com', name: 'Wilson Restrepo (Taller La 80)', role: 'CLIENTE', password: demo, customerCode: 'C001' },
  ];
  const userIds: Record<string, string> = {};
  for (const u of users) {
    const hash = await bcrypt.hash(u.password, 10);
    const link = { employeeCode: u.employeeCode ?? null, customerId: u.customerCode ? customerId.get(u.customerCode) ?? null : null };
    const created = await prisma.user.upsert({
      where: { email: u.email },
      update: { roleCode: u.role, active: true, ...link, ...(u.forcePassword ? { password: hash } : {}) },
      create: { email: u.email, name: u.name, password: hash, roleCode: u.role, ...link },
    });
    userIds[u.email] = created.id;
  }
  console.log(`✔ usuarios por rol: ${users.length - 1} (+ cuenta de verificación)`);

  // 12) Notificaciones iniciales (por usuario, según rol)
  const pendingLines = await prisma.inventoryCountLine.count({ where: { status: 'PENDIENTE_INVESTIGACION' } });
  const lines = await prisma.inventoryCountLine.findMany({ include: { product: { select: { minStock: true } } } });
  const belowMin = lines.filter((l) => l.physicalQty < (l.product?.minStock ?? 0)).length;
  const openPqr = await prisma.customerRequest.count({ where: { status: 'ABIERTA' } });
  const unidentified = await prisma.interaction.count({ where: { customerId: null } });
  const unassigned = await prisma.quotation.count({ where: { advisorCode: null } });
  const defs: { key: string; roles: RoleCode[]; type: string; title: string; message: string; link: string }[] = [
    { key: 'inv-dif', roles: ['ADMIN', 'GERENCIA', 'BODEGA'], type: 'ALERTA', title: 'Diferencias de inventario', message: `${pendingLines} productos con diferencia entre sistema y conteo físico, pendientes de investigación.`, link: '/admin/inventario' },
    { key: 'inv-min', roles: ['ADMIN', 'GERENCIA', 'BODEGA', 'COORDINACION'], type: 'ALERTA', title: 'Productos bajo mínimo', message: `${belowMin} productos están por debajo del stock mínimo según el conteo físico.`, link: '/admin/inventario' },
    { key: 'pqr', roles: ['ADMIN', 'GERENCIA', 'COORDINACION', 'ASESOR', 'LOGISTICA'], type: 'PQR', title: 'PQR abiertas', message: `${openPqr} solicitudes abiertas; una no tiene responsable asignado.`, link: '/admin/pqr' },
    { key: 'int', roles: ['ADMIN', 'GERENCIA', 'COORDINACION', 'MARKETING'], type: 'INFO', title: 'Contactos no identificados', message: `${unidentified} interacciones no tienen cliente vinculado.`, link: '/admin/atencion' },
    { key: 'quo', roles: ['ADMIN', 'COORDINACION'], type: 'INFO', title: 'Cotizaciones sin asesor', message: `${unassigned} cotizaciones históricas quedaron sin asesor identificable.`, link: '/admin/cotizaciones' },
    { key: 'portal', roles: ['CLIENTE'], type: 'INFO', title: 'Bienvenido al portal', message: 'Aquí puede consultar sus datos, cotizaciones y pedidos.', link: '/portal' },
  ];
  for (const u of users) {
    const uid = userIds[u.email];
    if (!uid) continue;
    for (const d of defs.filter((x) => x.roles.includes(u.role))) {
      const id = `ntf-${slug(u.email)}-${d.key}`;
      await prisma.notification.upsert({ where: { id }, update: { message: d.message }, create: { id, userId: uid, type: d.type, title: d.title, message: d.message, link: d.link } });
    }
  }

  // 13) Configuración del sistema
  const settings: [string, string, string][] = [
    ['empresa.nombre', 'Carsystem Repuestos S.A.S.', 'Razón social'],
    ['empresa.ciudad', 'Medellín (Guayabal)', 'Sede principal'],
    ['moneda', 'COP', 'Moneda del sistema'],
    ['zona_horaria', 'America/Bogota', 'Zona horaria'],
    ['impuestos.iva', '19', 'Tarifa de IVA (%)'],
    ['cotizaciones.vigencia_dias', '15', 'Vigencia por defecto de una cotización'],
  ];
  for (const [key, value, description] of settings) await prisma.systemSetting.upsert({ where: { key }, update: {}, create: { key, value, description } });

  // 13b) Multiempresa: fila de la empresa principal (sus datos viven en el esquema public).
  await prisma.company.upsert({
    where: { id: 'principal' },
    update: {},
    create: {
      id: 'principal', code: 'EMP-0000', slug: 'principal', schemaName: 'public', kind: 'EMPRESA', personType: 'JURIDICA', status: 'APROBADA', isPrincipal: true,
      legalName: 'Carsystem Repuestos S.A.S.', tradeName: 'CarSystem360', documentType: 'NIT', documentNumber: 'por-configurar', email: 'por-configurar',
      phone: 'por-configurar', address: 'Guayabal', city: 'Medellín', department: 'Antioquia', modules: MODULE_KEYS, adminName: 'Administrador',
      adminEmail: 'por-configurar', provisionedAt: new Date(), reviewedAt: new Date(),
    },
  });

  // 14) Registro de importación y auditoría
  const adminId = userIds[(process.env.ADMIN_EMAIL?.trim() || 'admin@carsystem.com').toLowerCase()] ?? null;
  for (const s of stats) {
    const id = `seed-${slug(s.file)}-${slug(s.entity)}`;
    const inserted = s.after - s.before;
    const data = {
      fileName: s.file, entity: s.entity, origin: 'SEED', status: s.errors.length ? 'CON_ERRORES' : s.warnings.length ? 'CON_AVISOS' : 'COMPLETADO',
      totalRows: s.total, inserted, updated: s.total - inserted - s.skipped, skipped: s.skipped, errorCount: s.errors.length, warningCount: s.warnings.length,
      issues: { errores: s.errors, avisos: s.warnings }, createdById: adminId,
    };
    await prisma.importBatch.upsert({ where: { id }, update: data, create: { id, ...data } });
  }
  await prisma.auditLog.create({ data: { userId: adminId, userName: 'Carga inicial', action: 'IMPORTACION_CSV', entity: 'Sistema', details: { archivos: stats.map((s) => ({ archivo: s.file, entidad: s.entity, filas: s.total, avisos: s.warnings.length, errores: s.errors.length })) } } });
  console.log('— Carga finalizada —');
}

main()
  .catch((e) => { console.error('Error en la carga:', e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
