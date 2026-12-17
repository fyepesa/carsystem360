// Matriz de roles y permisos de CARSYSTEM 360°.
// Fuente única para: seed (tablas Role, Permission, RolePermission), verificación en servidor
// (lib/authz.ts) y construcción del menú lateral. La UI nunca es la única barrera.

export type RoleCode =
  | 'ADMIN'
  | 'GERENCIA'
  | 'COORDINACION'
  | 'ASESOR'
  | 'BODEGA'
  | 'LOGISTICA'
  | 'MARKETING'
  | 'CLIENTE';

export interface RoleDef {
  name: string;
  description: string;
  isStaff: boolean;
  home: string;
}

export const ROLES: Record<RoleCode, RoleDef> = {
  ADMIN: {
    name: 'Administrador',
    description: 'Configura módulos, usuarios y permisos.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  GERENCIA: {
    name: 'Gerencia',
    description: 'Consulta indicadores, autoriza operaciones relevantes y revisa auditoría.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  COORDINACION: {
    name: 'Coordinación comercial',
    description: 'Administra asesores, cotizaciones y seguimiento.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  ASESOR: {
    name: 'Asesor comercial',
    description: 'Gestiona clientes, solicitudes y cotizaciones autorizadas.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  BODEGA: {
    name: 'Bodega',
    description: 'Administra movimientos, reservas y preparación de pedidos.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  LOGISTICA: {
    name: 'Logística',
    description: 'Gestiona rutas y entregas.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  MARKETING: {
    name: 'Marketing',
    description: 'Administra campañas y estadísticas autorizadas.',
    isStaff: true,
    home: '/admin/dashboard',
  },
  CLIENTE: {
    name: 'Cliente',
    description: 'Consulta exclusivamente su información, cotizaciones y pedidos.',
    isStaff: false,
    home: '/portal',
  },
};

export const ROLE_CODES = Object.keys(ROLES) as RoleCode[];

// ───────────── Permisos granulares ─────────────
export const PERMISSIONS = {
  'dashboard.view': { module: 'Dashboard general', description: 'Ver el dashboard e indicadores' },
  'dashboard.export': { module: 'Dashboard general', description: 'Exportar indicadores (CSV/PDF)' },

  'crm.view': { module: 'CRM y clientes', description: 'Ver clientes asignados' },
  'crm.view_all': { module: 'CRM y clientes', description: 'Ver todos los clientes' },
  'crm.create': { module: 'CRM y clientes', description: 'Registrar clientes, vehículos y notas' },
  'crm.edit': { module: 'CRM y clientes', description: 'Editar clientes' },
  'crm.delete': { module: 'CRM y clientes', description: 'Desactivar clientes (borrado lógico)' },
  'tasks.assign': { module: 'CRM y clientes', description: 'Asignar tareas de seguimiento a asesores' },

  'catalog.view': { module: 'Catálogo y productos', description: 'Consultar catálogo y compatibilidad' },
  'catalog.manage': { module: 'Catálogo y productos', description: 'Crear y editar productos y compatibilidades' },
  'catalog.price': { module: 'Catálogo y productos', description: 'Cambiar precios de lista (solo gerencia)' },

  'inventory.view': { module: 'Inventario', description: 'Consultar existencias y movimientos' },
  'inventory.move': { module: 'Inventario', description: 'Registrar entradas y salidas' },
  'inventory.reserve': { module: 'Inventario', description: 'Crear y liberar reservas' },
  'inventory.count': { module: 'Inventario', description: 'Registrar conteos físicos' },
  'inventory.adjust_approve': {
    module: 'Inventario',
    description: 'Autorizar ajustes tras investigación de diferencias',
  },

  'quotes.view': { module: 'Cotizaciones', description: 'Ver cotizaciones propias' },
  'quotes.view_all': { module: 'Cotizaciones', description: 'Ver todas las cotizaciones' },
  'quotes.create': { module: 'Cotizaciones', description: 'Crear cotizaciones' },
  'quotes.edit': { module: 'Cotizaciones', description: 'Editar y cambiar estado de cotizaciones' },
  'quotes.approve_discount': { module: 'Cotizaciones', description: 'Aprobar descuentos' },
  'quotes.convert': {
    module: 'Cotizaciones',
    description: 'Convertir cotización aceptada en pedido (el asesor solo sobre sus propias cotizaciones)',
  },

  'orders.view': { module: 'Ventas y pedidos', description: 'Ver pedidos propios' },
  'orders.view_all': { module: 'Ventas y pedidos', description: 'Ver todos los pedidos' },
  'orders.manage': { module: 'Ventas y pedidos', description: 'Cambiar estado de pedidos' },
  'orders.prepare': { module: 'Ventas y pedidos', description: 'Preparar y despachar pedidos (salida de bodega)' },
  'orders.cancel': { module: 'Ventas y pedidos', description: 'Cancelar pedidos y liberar reservas' },
  'payments.register': { module: 'Ventas y pedidos', description: 'Registrar pagos' },
  'credit.manage': { module: 'Ventas y pedidos', description: 'Definir cupo y plazo de crédito de los clientes' },
  'invoicing.issue': { module: 'Ventas y pedidos', description: 'Emitir facturas electrónicas y notas crédito, y registrar retenciones del cliente' },
  'channels.operate': { module: 'Ventas y pedidos', description: 'Ver los pedidos de las tiendas en línea, reintentar avisos y sincronizar stock' },

  'logistics.view': { module: 'Entregas y logística', description: 'Ver rutas y entregas' },
  'logistics.manage': { module: 'Entregas y logística', description: 'Gestionar rutas y entregas' },

  'comms.view': { module: 'Atención y comunicaciones', description: 'Ver interacciones' },
  'comms.manage': { module: 'Atención y comunicaciones', description: 'Registrar interacciones' },

  'marketing.view': { module: 'Marketing y campañas', description: 'Ver campañas y publicaciones' },
  'marketing.manage': { module: 'Marketing y campañas', description: 'Gestionar campañas y publicaciones' },
  'marketing.rfm': { module: 'Marketing y campañas', description: 'Ver la cartera RFM de clientes (solo gerencia)' },
  'pricing.promotions': { module: 'Marketing y campañas', description: 'Cambiar el descuento por segmento y la oferta de inauguración (gerencia y administración)' },

  'pqr.view': { module: 'PQR y garantías', description: 'Ver PQR y garantías' },
  'pqr.manage': { module: 'PQR y garantías', description: 'Registrar y gestionar PQR' },

  'purchasing.view': { module: 'Proveedores y compras', description: 'Ver proveedores y órdenes de compra' },
  'purchasing.manage': { module: 'Proveedores y compras', description: 'Gestionar órdenes de compra' },
  'payables.manage': { module: 'Proveedores y compras', description: 'Registrar facturas de proveedores y pagos (cuentas por pagar)' },

  'accounting.view': { module: 'Contabilidad', description: 'Consultar comprobantes, libros e informes contables' },
  'accounting.manage': { module: 'Contabilidad', description: 'Registrar notas contables, plan de cuentas, terceros, impuestos y parametrización' },
  'accounting.close': { module: 'Contabilidad', description: 'Cerrar y reabrir periodos contables y hacer el cierre anual' },

  'bi.view': { module: 'Inteligencia de negocios', description: 'Consultar análisis de negocio' },
  'kpi.goals': { module: 'Inteligencia de negocios', description: 'Fijar las metas de los indicadores' },

  'ai.view': { module: 'IA y automatizaciones', description: 'Ver automatizaciones' },
  'ai.use': { module: 'IA y automatizaciones', description: 'Usar asistentes de IA' },

  'users.view': { module: 'Usuarios y roles', description: 'Ver usuarios y roles' },
  'users.manage': { module: 'Usuarios y roles', description: 'Crear, editar y desactivar usuarios' },

  'settings.view': { module: 'Configuración y auditoría', description: 'Ver configuración' },
  'settings.manage': { module: 'Configuración y auditoría', description: 'Modificar configuración' },
  'audit.view': { module: 'Configuración y auditoría', description: 'Consultar registro de auditoría' },
  'import.run': { module: 'Configuración y auditoría', description: 'Importar archivos CSV' },
  'channels.manage': { module: 'Configuración y auditoría', description: 'Conectar tiendas en línea (Shopify, WooCommerce) y administrar sus credenciales' },

  'portal.own': { module: 'Portal del cliente', description: 'Consultar sus propios datos, cotizaciones y pedidos' },
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

// El administrador técnico no cambia precios: es una decisión exclusiva de gerencia (control 2 del reto).
// La cartera RFM (valor de cada cliente) también es solo de gerencia.
const STAFF_PERMISSIONS = PERMISSION_CODES.filter((p: PermissionCode) => p !== 'portal.own' && p !== 'catalog.price' && p !== 'marketing.rfm');

export const ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  ADMIN: STAFF_PERMISSIONS,
  GERENCIA: [
    'dashboard.view', 'dashboard.export',
    'crm.view', 'crm.view_all',
    'catalog.view', 'catalog.price',
    'inventory.view', 'inventory.adjust_approve',
    'quotes.view', 'quotes.view_all', 'quotes.approve_discount',
    'orders.view', 'orders.view_all', 'orders.cancel', 'credit.manage',
    'accounting.view', 'accounting.close',
    'logistics.view', 'comms.view', 'marketing.view', 'marketing.rfm', 'pricing.promotions', 'pqr.view', 'purchasing.view',
    'bi.view', 'kpi.goals', 'ai.view', 'ai.use',
    'users.view', 'settings.view', 'audit.view',
  ],
  COORDINACION: [
    'dashboard.view', 'dashboard.export',
    'crm.view', 'crm.view_all', 'crm.create', 'crm.edit', 'tasks.assign',
    'catalog.view', 'inventory.view', 'inventory.reserve',
    'quotes.view', 'quotes.view_all', 'quotes.create', 'quotes.edit', 'quotes.approve_discount', 'quotes.convert',
    'orders.view', 'orders.view_all', 'orders.manage', 'orders.cancel', 'payments.register', 'invoicing.issue', 'channels.operate',
    'comms.view', 'comms.manage', 'pqr.view', 'pqr.manage',
    'bi.view', 'ai.view', 'ai.use',
    'users.view',
  ],
  // Decisión confirmada por el cliente: el asesor SÍ convierte cotizaciones aceptadas en pedidos.
  ASESOR: [
    'dashboard.view',
    'crm.view', 'crm.create', 'crm.edit',
    'catalog.view', 'inventory.view', 'inventory.reserve',
    'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.convert',
    'orders.view', 'payments.register',
    'comms.view', 'comms.manage', 'pqr.view', 'pqr.manage',
    'ai.use',
  ],
  BODEGA: [
    'dashboard.view',
    'catalog.view',
    'inventory.view', 'inventory.move', 'inventory.reserve', 'inventory.count',
    'orders.view', 'orders.view_all', 'orders.prepare',
    'logistics.view', 'purchasing.view',
  ],
  LOGISTICA: [
    'dashboard.view',
    'orders.view', 'orders.view_all',
    'logistics.view', 'logistics.manage',
    'pqr.view',
  ],
  MARKETING: [
    'dashboard.view',
    'catalog.view',
    'comms.view',
    'marketing.view', 'marketing.manage',
    'bi.view', 'ai.use',
  ],
  CLIENTE: ['portal.own'],
};

// ───────────── Menú lateral (15 secciones del documento de requisitos + Contabilidad, Fase B) ─────────────
// status: 'funcional' = construido y probado; 'estructura' = navegación + página base (en construcción).
export interface NavSection {
  key: string;
  label: string;
  href: string;
  icon: string; // nombre del ícono lucide-react
  permission: PermissionCode;
  status: 'funcional' | 'estructura';
}

export const NAV_SECTIONS: NavSection[] = [
  { key: 'dashboard', label: 'Dashboard', href: '/admin/dashboard', icon: 'LayoutDashboard', permission: 'dashboard.view', status: 'funcional' },
  { key: 'crm', label: 'CRM y Clientes', href: '/admin/clientes', icon: 'Users', permission: 'crm.view', status: 'funcional' },
  { key: 'catalog', label: 'Catálogo y Productos', href: '/admin/catalogo', icon: 'Package', permission: 'catalog.view', status: 'funcional' },
  { key: 'inventory', label: 'Inventario', href: '/admin/inventario', icon: 'Warehouse', permission: 'inventory.view', status: 'funcional' },
  { key: 'quotes', label: 'Cotizaciones', href: '/admin/cotizaciones', icon: 'FileText', permission: 'quotes.view', status: 'funcional' },
  { key: 'orders', label: 'Ventas y Pedidos', href: '/admin/pedidos', icon: 'ShoppingCart', permission: 'orders.view', status: 'funcional' },
  { key: 'logistics', label: 'Entregas y Logística', href: '/admin/logistica', icon: 'Truck', permission: 'logistics.view', status: 'funcional' },
  { key: 'comms', label: 'Atención y Comunicaciones', href: '/admin/atencion', icon: 'MessageSquare', permission: 'comms.view', status: 'funcional' },
  { key: 'marketing', label: 'Marketing y Campañas', href: '/admin/marketing', icon: 'Megaphone', permission: 'marketing.view', status: 'funcional' },
  { key: 'pqr', label: 'PQR y Garantías', href: '/admin/pqr', icon: 'AlertCircle', permission: 'pqr.view', status: 'funcional' },
  { key: 'purchasing', label: 'Proveedores y Compras', href: '/admin/compras', icon: 'Building', permission: 'purchasing.view', status: 'funcional' },
  { key: 'accounting', label: 'Contabilidad', href: '/admin/contabilidad', icon: 'Calculator', permission: 'accounting.view', status: 'funcional' },
  { key: 'bi', label: 'Inteligencia de Negocios', href: '/admin/bi', icon: 'BarChart3', permission: 'bi.view', status: 'funcional' },
  { key: 'ai', label: 'IA y Automatizaciones', href: '/admin/ia', icon: 'Bot', permission: 'ai.use', status: 'funcional' },
  { key: 'users', label: 'Usuarios y Roles', href: '/admin/usuarios', icon: 'Shield', permission: 'users.view', status: 'funcional' },
  { key: 'settings', label: 'Configuración y Auditoría', href: '/admin/configuracion', icon: 'Settings', permission: 'settings.view', status: 'funcional' },
];

// ───────────── Utilidades (usables en servidor y cliente) ─────────────
export function isRoleCode(value?: string | null): value is RoleCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLES, value);
}

// ───────────── Permisos editables por el administrador ─────────────
// El administrador puede cambiar los permisos de los demás roles internos desde Usuarios y Roles.
// Los cambios se guardan en el parámetro RBAC_SETTING_KEY (solo los roles modificados) y se aplican
// en el servidor: lib/authz.ts los carga en cada petición antes de verificar cualquier permiso.
// El rol Administrador y el rol Cliente no se editan: así nadie se queda sin acceso a esta pantalla
// y el portal del cliente sigue aislado.
export const RBAC_SETTING_KEY = 'rbac.permisos_por_rol';
export const EDITABLE_ROLES: RoleCode[] = ROLE_CODES.filter((r: RoleCode) => r !== 'ADMIN' && r !== 'CLIENTE');
/** Permisos que se pueden asignar a un rol interno (el portal del cliente queda fuera). */
export const ASSIGNABLE_PERMISSIONS: PermissionCode[] = PERMISSION_CODES.filter((p: PermissionCode) => p !== 'portal.own');

export type RoleOverrides = Partial<Record<RoleCode, PermissionCode[]>>;
let roleOverrides: RoleOverrides = {};

export function isEditableRole(role?: string | null): role is RoleCode {
  return isRoleCode(role) && EDITABLE_ROLES.includes(role);
}

/** Valida la lista de permisos para un rol editable. Devuelve el mensaje de error o null. */
export function validateRolePermissions(role: string, perms: unknown): string | null {
  if (!isEditableRole(role)) return 'Ese rol no se puede editar.';
  if (!Array.isArray(perms)) return 'La lista de permisos no es válida.';
  const bad = perms.filter((p) => typeof p !== 'string' || !(ASSIGNABLE_PERMISSIONS as string[]).includes(p));
  if (bad.length) return `Permisos no reconocidos: ${bad.slice(0, 5).join(', ')}.`;
  if (!perms.includes('dashboard.view')) return 'Todo rol interno debe conservar "Ver el dashboard" (es su página de inicio).';
  return null;
}

/** Limpia lo leído de la base de datos: ignora roles no editables y permisos desconocidos. */
export function sanitizeRoleOverrides(raw: unknown): RoleOverrides {
  const out: RoleOverrides = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [role, perms] of Object.entries(raw as Record<string, unknown>)) {
    if (validateRolePermissions(role, perms)) continue;
    out[role as RoleCode] = ASSIGNABLE_PERMISSIONS.filter((p) => (perms as string[]).includes(p));
  }
  return out;
}

/** Reemplaza los permisos personalizados vigentes (lo llama lib/authz.ts al validar la sesión). */
export function applyRoleOverrides(o: RoleOverrides): void {
  roleOverrides = o;
}

export function defaultPermissionsFor(role?: string | null): PermissionCode[] {
  if (!isRoleCode(role)) return [];
  return ROLE_PERMISSIONS?.[role] ?? [];
}

export function isCustomized(role: RoleCode): boolean {
  return Boolean(roleOverrides[role]);
}

export function permissionsFor(role?: string | null): PermissionCode[] {
  if (!isRoleCode(role)) return [];
  return roleOverrides[role] ?? defaultPermissionsFor(role);
}

export function hasPermission(role: string | null | undefined, permission: PermissionCode): boolean {
  return permissionsFor(role).includes(permission);
}

export function hasAnyPermission(role: string | null | undefined, list: PermissionCode[]): boolean {
  const own = permissionsFor(role);
  return (list ?? []).some((p: PermissionCode) => own.includes(p));
}

export function isStaffRole(role?: string | null): boolean {
  return isRoleCode(role) ? ROLES[role]?.isStaff ?? false : false;
}

export function roleName(role?: string | null): string {
  return isRoleCode(role) ? ROLES[role]?.name ?? 'Sin rol' : 'Sin rol';
}

export function homeFor(role?: string | null): string {
  return isRoleCode(role) ? ROLES[role]?.home ?? '/' : '/';
}

export function navForRole(role?: string | null): NavSection[] {
  return NAV_SECTIONS.filter((s: NavSection) => hasPermission(role, s.permission));
}
