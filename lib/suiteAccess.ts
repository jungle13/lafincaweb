export const FULL_SUITE_USERNAMES = ['admin', 'eliana', 'arturo'] as const;

export function hasFullSuiteAccess(
  user?: { username?: string | null; role?: string | null } | null
): boolean {
  if (!user) return false;
  const uname = String(user.username || '').trim().toLowerCase();
  const role = String(user.role || '').trim().toUpperCase();
  return (
    role === 'ADMIN' ||
    (FULL_SUITE_USERNAMES as readonly string[]).includes(uname)
  );
}

export function isCashierAllowedPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/pos' ||
    pathname.startsWith('/pos/') ||
    pathname === '/libros-apoyo' ||
    pathname.startsWith('/libros-apoyo/')
  );
}
