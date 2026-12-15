import {
  canUserAccessHub,
  canUserAccessPath,
  isBodegaRestrictedUser,
  type CargoPermissions,
} from '@/lib/rbacPermissions';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';

export type PosModuleKey =
  | 'POS'
  | 'LIBRO_CAJA'
  | 'COMPRAS'
  | 'VENTAS'
  | 'PROVEEDORES'
  | 'INFORMES'
  | 'CATALOGO'
  | 'PRODUCTOS_VENTA'
  | 'RECETAS'
  | 'COSTEO_DIARIO'
  | 'INVENTARIO_CONSOLIDADO'
  | 'AUDITORIA_COCINA'
  | 'OPERARIOS'
  | 'PERIODOS'
  | 'ADMIN_POS'
  | 'CRM'
  | 'NOTIFICACIONES';

export type SuiteCategoryGroup =
  | 'OPERACIÓN Y CAJA'
  | 'COSTOS E INVENTARIO'
  | 'COMPRAS Y COMERCIAL'
  | 'ADMINISTRACIÓN';

export type SuiteExecutionMode = 'LOCAL_POS' | 'WEB_SUITE';

export interface PosModuleManifestItem {
  title: string;
  brandPrefix: string;
  brandAccent: string;
  subtitle: string;
  categoryGroup: SuiteCategoryGroup;
  areaBadge: string;
  href: string;
  executionMode: SuiteExecutionMode;
  cashierAllowed: boolean;
  version: string;
  updatedAt: string;
  description: string;
  changelog: string;
}

export interface PosReleaseManifest {
  appVersion: string;
  publishedAt: string;
  releaseNotes: string[];
  modules: Record<PosModuleKey, PosModuleManifestItem>;
}

export interface ComputedModuleCardState {
  key: PosModuleKey;
  title: string;
  brandPrefix: string;
  brandAccent: string;
  subtitle: string;
  categoryGroup: SuiteCategoryGroup;
  areaBadge: string;
  href: string;
  executionMode: SuiteExecutionMode;
  cashierAllowed: boolean;
  localVersion: string;
  remoteVersion: string;
  updatedAt: string;
  description: string;
  changelog: string;
  hasModuleUpdate: boolean;
}

export interface HubUpdateState {
  localAppVersion: string;
  targetVersion: string;
  hasAppUpdate: boolean;
  updatedModulesCount: number;
  releaseNotes: string[];
  publishedAt: string;
  modules: ComputedModuleCardState[];
}

export const SUITE_MODULE_ORDER: PosModuleKey[] = [
  'POS',
  'LIBRO_CAJA',
  'COMPRAS',
  'VENTAS',
  'PROVEEDORES',
  'INFORMES',
  'CATALOGO',
  'PRODUCTOS_VENTA',
  'RECETAS',
  'COSTEO_DIARIO',
  'INVENTARIO_CONSOLIDADO',
  'AUDITORIA_COCINA',
  'OPERARIOS',
  'PERIODOS',
  'ADMIN_POS',
  'CRM',
  'NOTIFICACIONES',
];

const SYNCED_WEB_MODULES_KEY = 'eliana_synced_web_modules_v1';

export function getSyncedWebModuleVersions(): Partial<Record<PosModuleKey, string>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SYNCED_WEB_MODULES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function acknowledgeWebSuiteModulesUpdate(
  modules: Array<{ key: PosModuleKey; remoteVersion: string; executionMode: SuiteExecutionMode }>
): Partial<Record<PosModuleKey, string>> {
  const current = getSyncedWebModuleVersions();
  for (const mod of modules) {
    if (mod.executionMode === 'WEB_SUITE' && mod.remoteVersion) {
      const prev = current[mod.key];
      if (!prev || isRemoteNewer(prev, mod.remoteVersion)) {
        current[mod.key] = mod.remoteVersion;
      }
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SYNCED_WEB_MODULES_KEY, JSON.stringify(current));
    } catch {
      // ignore storage quota errors
    }
  }
  return current;
}

function parseSemverParts(raw: string): [number, number, number] {
  const cleaned = String(raw || '0.0.0').trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => {
    const num = Number.parseInt(n, 10);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  });
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function isRemoteNewer(localVer: string, remoteVer: string): boolean {
  return compareSemver(remoteVer, localVer) > 0;
}

export function computeHubUpdateState(
  localManifest: PosReleaseManifest,
  remoteManifest: PosReleaseManifest | null,
  nativeUpdateVersion?: string | null,
  installedAppVersionOverride?: string | null,
  syncedWebModulesOverride?: Partial<Record<PosModuleKey, string>> | null
): HubUpdateState {
  const localAppVersion = installedAppVersionOverride?.trim() || localManifest.appVersion;
  const remoteAppVersion = remoteManifest?.appVersion || localAppVersion;
  const effectiveRemoteApp =
    nativeUpdateVersion && isRemoteNewer(remoteAppVersion, nativeUpdateVersion)
      ? nativeUpdateVersion
      : remoteAppVersion;

  const hasAppUpdate =
    Boolean(nativeUpdateVersion && isRemoteNewer(localAppVersion, nativeUpdateVersion)) ||
    isRemoteNewer(localAppVersion, effectiveRemoteApp);

  const syncedMap = syncedWebModulesOverride ?? getSyncedWebModuleVersions();

  const modules: ComputedModuleCardState[] = SUITE_MODULE_ORDER.map((key) => {
    const localMod = localManifest.modules[key];
    const remoteMod = remoteManifest?.modules?.[key];
    const isLocalPos = localMod.executionMode === 'LOCAL_POS';
    const baseLocalVer = isLocalPos ? localAppVersion : localMod.version;
    const syncedVer = localMod.executionMode === 'WEB_SUITE' ? syncedMap[key] : undefined;
    const localVer =
      syncedVer && isRemoteNewer(baseLocalVer, syncedVer) ? syncedVer : baseLocalVer;
    const remoteVer = isLocalPos ? effectiveRemoteApp : remoteMod?.version || localVer;
    const hasModuleUpdate = isRemoteNewer(localVer, remoteVer);

    return {
      key,
      title: remoteMod?.title || localMod.title,
      brandPrefix: remoteMod?.brandPrefix || localMod.brandPrefix,
      brandAccent: remoteMod?.brandAccent || localMod.brandAccent,
      subtitle: remoteMod?.subtitle || localMod.subtitle,
      categoryGroup: remoteMod?.categoryGroup || localMod.categoryGroup,
      areaBadge: remoteMod?.areaBadge || localMod.areaBadge,
      href: remoteMod?.href || localMod.href,
      executionMode: remoteMod?.executionMode || localMod.executionMode,
      cashierAllowed: Boolean(remoteMod?.cashierAllowed ?? localMod.cashierAllowed),
      localVersion: localVer,
      remoteVersion: hasModuleUpdate ? remoteVer : localVer,
      updatedAt:
        (isLocalPos
          ? (hasModuleUpdate ? remoteManifest?.publishedAt : localManifest.publishedAt)
          : hasModuleUpdate
            ? remoteMod?.updatedAt
            : localMod.updatedAt) || localMod.updatedAt,
      description: remoteMod?.description || localMod.description,
      changelog: (hasModuleUpdate ? remoteMod?.changelog : localMod.changelog) || localMod.changelog,
      hasModuleUpdate,
    };
  });

  const updatedModulesCount = modules.filter((m) => m.hasModuleUpdate).length;

  return {
    localAppVersion,
    targetVersion: hasAppUpdate ? effectiveRemoteApp : localAppVersion,
    hasAppUpdate,
    updatedModulesCount,
    releaseNotes:
      hasAppUpdate && remoteManifest?.releaseNotes?.length
        ? remoteManifest.releaseNotes
        : localManifest.releaseNotes,
    publishedAt:
      hasAppUpdate && remoteManifest?.publishedAt
        ? remoteManifest.publishedAt
        : localManifest.publishedAt,
    modules,
  };
}

export function filterSuiteModulesForUser(
  modules: ComputedModuleCardState[],
  user?: {
    username?: string | null;
    role?: string | null;
    permissions?: Partial<CargoPermissions> | null;
  } | null
): ComputedModuleCardState[] {
  if (!user) {
    return [];
  }
  if (hasFullSuiteAccess(user)) {
    return modules;
  }
  if (!canUserAccessHub(user)) {
    return [];
  }
  if (isBodegaRestrictedUser(user)) {
    return modules.filter(
      (m) =>
        (m.key === 'POS' || m.key === 'COSTEO_DIARIO' || m.key === 'INVENTARIO_CONSOLIDADO') &&
        canUserAccessPath(user, m.href)
    );
  }
  return modules.filter((m) => canUserAccessPath(user, m.href));
}
