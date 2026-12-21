import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveAdminPosTabFromSearch,
  VALID_ADMIN_POS_TABS,
} from '@/lib/adminPosTabResolver';

const readProjectFile = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

describe('WP-CAT-04 — Retiro de Torre de Control y renombre a Administración POS', () => {
  it('resolveAdminPosTabFromSearch resuelve deep-links válidos y normaliza tabs retirados', () => {
    expect(resolveAdminPosTabFromSearch('')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: false,
    });

    for (const validTab of VALID_ADMIN_POS_TABS) {
      expect(resolveAdminPosTabFromSearch(`?tab=${validTab}`)).toEqual({
        tab: validTab,
        shouldCleanUrl: false,
      });
      expect(resolveAdminPosTabFromSearch(`?tab=${validTab.toLowerCase()}`)).toEqual({
        tab: validTab,
        shouldCleanUrl: false,
      });
    }

    expect(resolveAdminPosTabFromSearch('?tab=MONITOREO')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: true,
    });
    expect(resolveAdminPosTabFromSearch('?tab=monitoreo')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: true,
    });
    expect(resolveAdminPosTabFromSearch('?tab=torre-de-control')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: true,
    });
    expect(resolveAdminPosTabFromSearch('?tab=TORRE-DE-CONTROL')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: true,
    });
    expect(resolveAdminPosTabFromSearch('?tab=INEXISTENTE')).toEqual({
      tab: 'CAJAS',
      shouldCleanUrl: false,
    });
  });

  it('app/admin-pos/page.tsx retira MONITOREO/Torre de Control/PosMonitoringDashboard y fija Administración POS', () => {
    const src = readProjectFile('app/admin-pos/page.tsx');
    expect(src).not.toContain("'MONITOREO'");
    expect(src).not.toContain('Torre de Control');
    expect(src).not.toContain('PosMonitoringDashboard');
    expect(src).not.toContain('useSearchParams');
    expect(src).toContain('>Administración POS<');
    expect(src).toContain('resolveAdminPosTabFromSearch');
    expect(src).toContain("window.history.replaceState(null, '', '/admin-pos')");
  });

  it('Sidebar.tsx y TopHeader.tsx renombran a Administración POS sin referencias a Tributaria ni Torre de Control', () => {
    const sidebar = readProjectFile('components/layout/Sidebar.tsx');
    expect(sidebar).not.toContain('Administración POS y Tributaria');
    expect(sidebar).not.toContain('Torre de Control');
    expect(sidebar).not.toContain('Tributaria');
    expect(sidebar).toContain("'Administración POS'");

    const topHeader = readProjectFile('components/layout/TopHeader.tsx');
    expect(topHeader).not.toContain('Administración POS y Tributaria');
    expect(topHeader).toContain("'/admin-pos': 'Administración POS'");
  });

  it('next.config.mjs declara redirecciones seguras desde /torre-de-control y /monitoreo hacia /admin-pos', () => {
    const nextConfig = readProjectFile('next.config.mjs');
    expect(nextConfig).toMatch(
      /source:\s*'\/torre-de-control'[\s\S]*?destination:\s*'\/admin-pos'[\s\S]*?permanent:\s*false/
    );
    expect(nextConfig).toMatch(
      /source:\s*'\/monitoreo'[\s\S]*?destination:\s*'\/admin-pos'[\s\S]*?permanent:\s*false/
    );
  });

  it('config/pos-release-manifest.json no menciona monitoreo en ADMIN_POS', () => {
    const manifest = JSON.parse(readProjectFile('config/pos-release-manifest.json')) as {
      modules: { ADMIN_POS: { subtitle: string; description: string } };
    };
    const adminPos = manifest.modules.ADMIN_POS;
    expect(adminPos.subtitle).toBe('Cajas, impresoras, usuarios, zonas, mesas y clientes');
    expect(adminPos.subtitle.toLowerCase()).not.toContain('monitoreo');
    expect(adminPos.description.toLowerCase()).not.toContain('monitoreo');
  });

  it('lib/adminPosTabResolver.ts no importa next/*', () => {
    const helper = readProjectFile('lib/adminPosTabResolver.ts');
    expect(helper).not.toMatch(/from\s+['"]next\//);
  });
});
