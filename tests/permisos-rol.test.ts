import { afterEach, describe, expect, it } from 'vitest'
import {
  applyRoleOverrides,
  defaultPermissionsFor,
  hasPermission,
  isEditableRole,
  navForRole,
  sanitizeRoleOverrides,
  validateRolePermissions,
} from '../lib/rbac'

afterEach(() => applyRoleOverrides({}))

describe('permisos editables por rol', () => {
  it('solo se editan los roles internos distintos del Administrador', () => {
    expect(isEditableRole('MARKETING')).toBe(true)
    expect(isEditableRole('GERENCIA')).toBe(true)
    expect(isEditableRole('ADMIN')).toBe(false)
    expect(isEditableRole('CLIENTE')).toBe(false)
    expect(isEditableRole('OTRO')).toBe(false)
  })

  it('valida la lista: permisos conocidos, sin portal del cliente y con el dashboard', () => {
    expect(validateRolePermissions('MARKETING', ['dashboard.view', 'bi.view'])).toBeNull()
    expect(validateRolePermissions('MARKETING', ['bi.view'])).toMatch(/dashboard/)
    expect(validateRolePermissions('MARKETING', ['dashboard.view', 'portal.own'])).toMatch(/no reconocidos/)
    expect(validateRolePermissions('MARKETING', ['dashboard.view', 'inventado.x'])).toMatch(/no reconocidos/)
    expect(validateRolePermissions('ADMIN', ['dashboard.view'])).toMatch(/no se puede editar/)
    expect(validateRolePermissions('MARKETING', 'dashboard.view')).toMatch(/no es válida/)
  })

  it('limpia lo guardado: ignora el Administrador, el Cliente y listas inválidas', () => {
    const o = sanitizeRoleOverrides({
      ADMIN: ['dashboard.view'],
      CLIENTE: ['dashboard.view'],
      MARKETING: ['dashboard.view', 'pricing.promotions'],
      BODEGA: ['inventory.view'],
    })
    expect(Object.keys(o)).toEqual(['MARKETING'])
    expect(sanitizeRoleOverrides('no-json')).toEqual({})
    expect(sanitizeRoleOverrides(null)).toEqual({})
  })

  it('los permisos personalizados reemplazan a los predeterminados en las verificaciones y el menú', () => {
    expect(hasPermission('MARKETING', 'pricing.promotions')).toBe(false)
    expect(hasPermission('MARKETING', 'marketing.manage')).toBe(true)
    applyRoleOverrides(sanitizeRoleOverrides({ MARKETING: ['dashboard.view', 'marketing.view', 'pricing.promotions'] }))
    expect(hasPermission('MARKETING', 'pricing.promotions')).toBe(true)
    expect(hasPermission('MARKETING', 'marketing.manage')).toBe(false)
    expect(navForRole('MARKETING').map((s) => s.key)).toEqual(['dashboard', 'marketing'])
    // El Administrador conserva siempre la gestión de usuarios y roles.
    expect(hasPermission('ADMIN', 'users.manage')).toBe(true)
    expect(defaultPermissionsFor('MARKETING')).toContain('marketing.manage')
    applyRoleOverrides({})
    expect(hasPermission('MARKETING', 'marketing.manage')).toBe(true)
  })
})
