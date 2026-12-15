import { describe, expect, it } from 'vitest';
import { canUserAccessPath, hasAnyInteractiveAccess, resolveEffectivePermissions } from '@/lib/rbacPermissions';

describe('rbacPermissions', () => {
  it('grants full suite access to admin, eliana, arturo and jackeline', () => {
    for (const uname of ['admin', 'eliana', 'arturo', 'jackeline']) {
      const perms = resolveEffectivePermissions({ username: uname });
      expect(perms.acceso_admin_total).toBe(true);
      expect(canUserAccessPath({ username: uname, permissions: perms }, '/admin-pos')).toBe(true);
      expect(canUserAccessPath({ username: uname, permissions: perms }, '/costeo-diario')).toBe(true);
      expect(canUserAccessPath({ username: uname, permissions: perms }, '/pos')).toBe(true);
    }
  });

  it('grants Juan David (Bodega) access to Hub (POS, Costeo, Inventario/Kardex) and blocks Libro de Caja and Admin', () => {
    const perms = resolveEffectivePermissions({ username: 'juan', role: 'BODEGA', cargoArea: 'Bodega' });
    const u = { username: 'juan', role: 'BODEGA', permissions: perms };
    expect(canUserAccessPath(u, '/')).toBe(true);
    expect(canUserAccessPath(u, '/pos')).toBe(true);
    expect(canUserAccessPath(u, '/costeo-diario')).toBe(true);
    expect(canUserAccessPath(u, '/costeo-diario/pos')).toBe(true);
    expect(canUserAccessPath(u, '/inventario-consolidado')).toBe(true);
    expect(canUserAccessPath(u, '/kardex')).toBe(true);
    expect(canUserAccessPath(u, '/libros-apoyo')).toBe(false);
    expect(canUserAccessPath(u, '/informes')).toBe(false);
    expect(canUserAccessPath(u, '/admin-pos')).toBe(false);
    expect(canUserAccessPath(u, '/compras')).toBe(false);
    expect(canUserAccessPath(u, '/ventas')).toBe(false);
    expect(canUserAccessPath(u, '/crm')).toBe(false);
    expect(canUserAccessPath(u, '/notificaciones')).toBe(false);
  });

  it('restricts Servicio (OPERATIVO_POS) to POS/Comandas/Libro de Caja without Hub access', () => {
    const perms = resolveEffectivePermissions({ username: 'maria', role: 'OPERATIVO_POS', cargoArea: 'Servicio' });
    const u = { username: 'maria', role: 'OPERATIVO_POS', permissions: perms };
    expect(canUserAccessPath(u, '/')).toBe(false);
    expect(canUserAccessPath(u, '/pos')).toBe(true);
    expect(canUserAccessPath(u, '/comandero')).toBe(true);
    expect(canUserAccessPath(u, '/libros-apoyo')).toBe(true);
    expect(canUserAccessPath(u, '/costeo-diario')).toBe(false);
    expect(canUserAccessPath(u, '/admin-pos')).toBe(false);
  });

  it('blocks login for Cocinero/Vigilante/Domiciliario while keeping Consumos enabled', () => {
    for (const cargo of ['Cocinero', 'Vigilante', 'Domiciliario']) {
      const perms = resolveEffectivePermissions({ username: 'x', cargoArea: cargo });
      expect(hasAnyInteractiveAccess(perms)).toBe(false);
      expect(perms.aplica_consumo_personal).toBe(true);
      if (cargo === 'Domiciliario') expect(perms.es_domiciliario).toBe(true);
    }
  });
});
