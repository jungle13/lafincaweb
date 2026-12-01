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

  it('grants Juan David (Bodega) access to POS, Libro de Caja, Costeo and Ingreso Rápido only', () => {
    const perms = resolveEffectivePermissions({ username: 'juan', role: 'BODEGA', cargoArea: 'Bodega' });
    const u = { username: 'juan', role: 'BODEGA', permissions: perms };
    expect(canUserAccessPath(u, '/pos')).toBe(true);
    expect(canUserAccessPath(u, '/comandero')).toBe(true);
    expect(canUserAccessPath(u, '/libros-apoyo')).toBe(true);
    expect(canUserAccessPath(u, '/costeo-diario')).toBe(true);
    expect(canUserAccessPath(u, '/costeo-diario/pos')).toBe(true);
    expect(canUserAccessPath(u, '/admin-pos')).toBe(false);
    expect(canUserAccessPath(u, '/compras')).toBe(false);
  });

  it('restricts Servicio to POS, Comandas and Libro de Caja', () => {
    const perms = resolveEffectivePermissions({ username: 'maria', role: 'OPERATIVO_POS', cargoArea: 'Servicio' });
    const u = { username: 'maria', role: 'OPERATIVO_POS', permissions: perms };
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
