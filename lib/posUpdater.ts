import { canUserAccessPath, type CargoPermissions } from '@/lib/rbacPermissions';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';

export type PosModuleKey =
  | 'POS'
  | 'LIBRO_CAJA'
  | 'COMPRAS'
  | 'VENTAS'
  | 'PROVEEDORES'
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
  installedAppVersionOverride?: string | null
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

  const modules: ComputedModuleCardState[] = SUITE_MODULE_ORDER.map((key) => {
    const localMod = localManifest.modules[key];
    const remoteMod = remoteManifest?.modules?.[key];
    const localVer = localMod.version;
    const remoteVer = remoteMod?.version || localVer;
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
      updatedAt: (hasModuleUpdate ? remoteMod?.updatedAt : localMod.updatedAt) || localMod.updatedAt,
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
  if (hasFullSuiteAccess(user)) {
    return modules;
  }
  return modules.filter((m) => canUserAccessPath(user, m.href));
}
