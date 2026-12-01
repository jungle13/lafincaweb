import { canUserAccessPath, SUPER_ADMIN_USERNAMES, type CargoPermissions } from '@/lib/rbacPermissions';

export const FULL_SUITE_USERNAMES = SUPER_ADMIN_USERNAMES;

export function hasFullSuiteAccess(
  user?: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null
): boolean {
  if (!user) return false;
  if (user.permissions?.acceso_admin_total) return true;
  const uname = String(user.username || '').trim().toLowerCase();
  const role = String(user.role || '').trim().toUpperCase();
  return (
    role === 'ADMIN' ||
    role === 'GESTOR' ||
    (FULL_SUITE_USERNAMES as readonly string[]).includes(uname)
  );
}

export function isCashierAllowedPath(
  pathname: string,
  user?: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null
): boolean {
  if (user) return canUserAccessPath(user, pathname);
  return (
    pathname === '/' ||
    pathname === '/pos' ||
    pathname.startsWith('/pos/') ||
    pathname === '/libros-apoyo' ||
    pathname.startsWith('/libros-apoyo/')
  );
}
