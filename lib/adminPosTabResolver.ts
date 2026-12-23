export type AdminPosTab =
  | 'CAJAS'
  | 'DISPOSITIVOS'
  | 'USUARIOS'
  | 'MESAS'
  | 'CLIENTES'
  | 'CATEGORIAS'
  | 'CIERRES_Z';

export const VALID_ADMIN_POS_TABS: readonly AdminPosTab[] = [
  'CAJAS',
  'DISPOSITIVOS',
  'USUARIOS',
  'MESAS',
  'CLIENTES',
  'CATEGORIAS',
  'CIERRES_Z',
];

export interface ResolvedAdminPosTab {
  tab: AdminPosTab;
  shouldCleanUrl: boolean;
}

const LEGACY_REMOVED_TABS = new Set([
  'MONITOREO',
  'TORRE-DE-CONTROL',
  'TORRE_DE_CONTROL',
]);

/**
 * Resuelve la pestaña inicial de /admin-pos desde window.location.search.
 * Normaliza deep-links retirados (MONITOREO / torre-de-control) hacia CAJAS
 * e indica si se debe limpiar el query param con history.replaceState.
 */
export function resolveAdminPosTabFromSearch(search: string): ResolvedAdminPosTab {
  const params = new URLSearchParams(search || '');
  const raw = (params.get('tab') || '').trim().toUpperCase();
  if (!raw) {
    return { tab: 'CAJAS', shouldCleanUrl: false };
  }
  if (LEGACY_REMOVED_TABS.has(raw)) {
    return { tab: 'CAJAS', shouldCleanUrl: true };
  }
  if ((VALID_ADMIN_POS_TABS as readonly string[]).includes(raw)) {
    return { tab: raw as AdminPosTab, shouldCleanUrl: false };
  }
  return { tab: 'CAJAS', shouldCleanUrl: false };
}
