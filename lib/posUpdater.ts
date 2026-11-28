export type PosModuleKey =
  | 'VENTAS'
  | 'MESAS'
  | 'DOMICILIOS'
  | 'PRODUCTOS'
  | 'INVENTARIO'
  | 'VENTAS_DIA'
  | 'CORTE'
  | 'MONITOREO';

export interface PosModuleManifestItem {
  title: string;
  category: string;
  shortcut: string;
  version: string;
  updatedAt: string;
  description: string;
  changelog: string;
  adminOnly?: boolean;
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
  category: string;
  shortcut: string;
  localVersion: string;
  remoteVersion: string;
  updatedAt: string;
  description: string;
  changelog: string;
  adminOnly: boolean;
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

const MODULE_ORDER: PosModuleKey[] = [
  'VENTAS',
  'MESAS',
  'DOMICILIOS',
  'PRODUCTOS',
  'INVENTARIO',
  'VENTAS_DIA',
  'CORTE',
  'MONITOREO',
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

  const modules: ComputedModuleCardState[] = MODULE_ORDER.map((key) => {
    const localMod = localManifest.modules[key];
    const remoteMod = remoteManifest?.modules?.[key];
    const localVer = localMod.version;
    const remoteVer = remoteMod?.version || localVer;
    const hasModuleUpdate = isRemoteNewer(localVer, remoteVer);

    return {
      key,
      title: remoteMod?.title || localMod.title,
      category: remoteMod?.category || localMod.category,
      shortcut: remoteMod?.shortcut || localMod.shortcut,
      localVersion: localVer,
      remoteVersion: hasModuleUpdate ? remoteVer : localVer,
      updatedAt: (hasModuleUpdate ? remoteMod?.updatedAt : localMod.updatedAt) || localMod.updatedAt,
      description: remoteMod?.description || localMod.description,
      changelog: (hasModuleUpdate ? remoteMod?.changelog : localMod.changelog) || localMod.changelog,
      adminOnly: Boolean(remoteMod?.adminOnly ?? localMod.adminOnly),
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
