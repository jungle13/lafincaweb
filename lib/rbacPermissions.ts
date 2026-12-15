export interface CargoPermissions {
  acceso_admin_total: boolean;
  acceso_pos_caja: boolean;
  acceso_comandas: boolean;
  acceso_libro_caja: boolean;
  acceso_costeo: boolean;
  acceso_ingreso_rapido: boolean;
  es_domiciliario: boolean;
  aplica_consumo_personal: boolean;
}

export interface PosCargoRecord extends CargoPermissions {
  id: string;
  nombre: string;
  es_sistema: boolean;
  orden: number;
}

export const FULL_ADMIN_PERMISSIONS: CargoPermissions = {
  acceso_admin_total: true,
  acceso_pos_caja: true,
  acceso_comandas: true,
  acceso_libro_caja: true,
  acceso_costeo: true,
  acceso_ingreso_rapido: true,
  es_domiciliario: false,
  aplica_consumo_personal: true,
};

export const BODEGA_DEFAULT_PERMISSIONS: CargoPermissions = {
  acceso_admin_total: false,
  acceso_pos_caja: true,
  acceso_comandas: true,
  acceso_libro_caja: false,
  acceso_costeo: true,
  acceso_ingreso_rapido: true,
  es_domiciliario: false,
  aplica_consumo_personal: true,
};

export const SERVICIO_DEFAULT_PERMISSIONS: CargoPermissions = {
  acceso_admin_total: false,
  acceso_pos_caja: true,
  acceso_comandas: true,
  acceso_libro_caja: true,
  acceso_costeo: false,
  acceso_ingreso_rapido: false,
  es_domiciliario: false,
  aplica_consumo_personal: true,
};

export const NO_LOGIN_DEFAULT_PERMISSIONS: CargoPermissions = {
  acceso_admin_total: false,
  acceso_pos_caja: false,
  acceso_comandas: false,
  acceso_libro_caja: false,
  acceso_costeo: false,
  acceso_ingreso_rapido: false,
  es_domiciliario: false,
  aplica_consumo_personal: true,
};

export const SUPER_ADMIN_USERNAMES = ['admin', 'eliana', 'arturo', 'jackeline'] as const;

export function getDefaultPermissionsForCargo(cargoArea?: string | null): CargoPermissions {
  const c = String(cargoArea || '').trim().toLowerCase();
  if (c === 'administración' || c === 'administracion' || c.includes('admin') || c.includes('gerencia')) {
    return { ...FULL_ADMIN_PERMISSIONS };
  }
  if (c === 'bodega') {
    return { ...BODEGA_DEFAULT_PERMISSIONS };
  }
  if (c === 'servicio' || c === 'mesero' || c.includes('servicio') || c.includes('caja')) {
    return { ...SERVICIO_DEFAULT_PERMISSIONS };
  }
  if (c === 'domiciliario') {
    return { ...NO_LOGIN_DEFAULT_PERMISSIONS, es_domiciliario: true };
  }
  return { ...NO_LOGIN_DEFAULT_PERMISSIONS };
}

export function resolveEffectivePermissions(params: {
  username?: string | null;
  role?: string | null;
  cargoArea?: string | null;
  cargoRecord?: Partial<CargoPermissions> | null;
  override?: Partial<CargoPermissions> | null;
}): CargoPermissions {
  const uname = String(params.username || '').trim().toLowerCase();
  const role = String(params.role || '').trim().toUpperCase();

  if (
    role === 'ADMIN' ||
    role === 'GESTOR' ||
    (SUPER_ADMIN_USERNAMES as readonly string[]).includes(uname)
  ) {
    return { ...FULL_ADMIN_PERMISSIONS };
  }

  const base = params.cargoRecord
    ? {
        acceso_admin_total: Boolean(params.cargoRecord.acceso_admin_total),
        acceso_pos_caja: Boolean(params.cargoRecord.acceso_pos_caja),
        acceso_comandas: Boolean(params.cargoRecord.acceso_comandas),
        acceso_libro_caja: Boolean(params.cargoRecord.acceso_libro_caja),
        acceso_costeo: Boolean(params.cargoRecord.acceso_costeo),
        acceso_ingreso_rapido: Boolean(params.cargoRecord.acceso_ingreso_rapido),
        es_domiciliario: Boolean(params.cargoRecord.es_domiciliario),
        aplica_consumo_personal: params.cargoRecord.aplica_consumo_personal !== false,
      }
    : role === 'BODEGA'
      ? { ...BODEGA_DEFAULT_PERMISSIONS }
      : role === 'OPERATIVO_POS' && !params.cargoArea
        ? { ...SERVICIO_DEFAULT_PERMISSIONS }
        : getDefaultPermissionsForCargo(params.cargoArea);

  if (params.override && typeof params.override === 'object') {
    for (const key of Object.keys(base) as Array<keyof CargoPermissions>) {
      if (typeof params.override[key] === 'boolean') {
        base[key] = Boolean(params.override[key]);
      }
    }
  }

  if (base.acceso_admin_total) {
    return { ...FULL_ADMIN_PERMISSIONS };
  }
  if (role === 'BODEGA' && !base.acceso_admin_total) {
    base.acceso_libro_caja = false;
  }
  return base;
}

export function hasAnyInteractiveAccess(perms: CargoPermissions): boolean {
  return (
    perms.acceso_admin_total ||
    perms.acceso_pos_caja ||
    perms.acceso_comandas ||
    perms.acceso_libro_caja ||
    perms.acceso_costeo ||
    perms.acceso_ingreso_rapido
  );
}

export function canUserAccessPath(
  user: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null | undefined,
  pathname: string
): boolean {
  if (!user) return false;
  const perms = resolveEffectivePermissions({
    username: user.username,
    role: user.role,
    cargoRecord: user.permissions || undefined,
  });

  if (perms.acceso_admin_total) return true;
  if (pathname === '/' || pathname === '') return canUserAccessHub(user);

  if (isBodegaRestrictedUser(user)) {
    if (pathname === '/pos' || pathname.startsWith('/pos/')) return perms.acceso_pos_caja;
    if (pathname === '/comandero' || pathname.startsWith('/comandero/')) return perms.acceso_comandas;
    if (
      pathname === '/costeo-diario' ||
      pathname.startsWith('/costeo-diario/') ||
      pathname === '/inventario-consolidado' ||
      pathname.startsWith('/inventario-consolidado/') ||
      pathname === '/kardex' ||
      pathname.startsWith('/kardex/')
    ) {
      return perms.acceso_costeo || perms.acceso_ingreso_rapido;
    }
    return false;
  }

  if (pathname === '/pos' || pathname.startsWith('/pos/')) return perms.acceso_pos_caja;
  if (pathname === '/comandero' || pathname.startsWith('/comandero/')) return perms.acceso_comandas;
  if (pathname === '/libros-apoyo' || pathname.startsWith('/libros-apoyo/')) return perms.acceso_libro_caja;
  return false;
}

export function isBodegaRestrictedUser(
  user: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null | undefined
): boolean {
  if (!user) return false;
  const perms = resolveEffectivePermissions({
    username: user.username,
    role: user.role,
    cargoRecord: user.permissions || undefined,
  });
  return !perms.acceso_admin_total && String(user.role || '').trim().toUpperCase() === 'BODEGA';
}

export function resolvePostLoginDestination(
  user: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null | undefined
): 'HUB' | 'POS' {
  if (!user) return 'POS';
  const perms = resolveEffectivePermissions({
    username: user.username,
    role: user.role,
    cargoRecord: user.permissions || undefined,
  });
  if (perms.acceso_admin_total || isBodegaRestrictedUser(user)) {
    return 'HUB';
  }
  return 'POS';
}

export function canUserAccessHub(
  user: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null | undefined
): boolean {
  return Boolean(user) && resolvePostLoginDestination(user) === 'HUB';
}
