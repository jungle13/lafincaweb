import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-UX-01 — Pulido UI/UX de Login, Corte, Barra Superior y Atajos', () => {
  it('1) Toggle funcional de showButtonShortcuts persiste en localStorage y condiciona los badges eliana-kbd', () => {
    const shell = readRepoFile('components/pos/PosAppShell.tsx');
    const editorialCss = readRepoFile('styles/eliana-pos-editorial.css');

    expect(shell).toContain("const [showButtonShortcuts, setShowButtonShortcuts] = useState<boolean>");
    expect(shell).toContain('eliana_pos_show_button_shortcuts');
    expect(shell).toContain('data-hide-shortcuts={showButtonShortcuts ? undefined : \'true\'}');
    expect(shell).toContain('checked={showButtonShortcuts}');
    expect(shell).toContain('onChange={handleToggleButtonShortcuts}');
    expect(shell).toContain('showButtonShortcuts && tab.fKey');
    expect(shell).toContain('showButtonShortcuts && mod.fKey');
    expect(shell).toContain('SHIFT+F7');
    expect(editorialCss).toContain('[data-hide-shortcuts="true"] .eliana-kbd');

    // Ningún badge eliana-kbd visible debe quedar sin condicionar a showButtonShortcuts en PosAppShell
    const lines = shell.split('\n');
    const kbdLines = lines
      .map((line, i) => ({ line, idx: i + 1 }))
      .filter(({ line }) => line.includes('className="eliana-kbd') || line.includes('className={`eliana-kbd'));
    expect(kbdLines.length).toBeGreaterThanOrEqual(8);
    for (const { idx } of kbdLines) {
      const prevContext = lines.slice(Math.max(0, idx - 4), idx).join('\n');
      expect(prevContext).toContain('showButtonShortcuts');
    }
  });

  it('2) Elimina Leer Gramera, Mostrar panel derecho y Cartera duplicado en barra de Ventas', () => {
    const shell = readRepoFile('components/pos/PosAppShell.tsx');

    expect(shell).not.toContain('Leer Gramera');
    expect(shell).not.toContain('Mostrar panel derecho');
    expect(shell).not.toContain('Ocultar panel derecho');
    expect(shell).not.toContain("key: 'CARTERA', badge: 'Shift+F5'");
    expect(shell).toContain("key: 'CARTERA', fKey: 'SHIFT+F5', label: 'Cartera'");
  });

  it('3) Barra superior consolidada: Cerrar sesión solo icono+atajo, menú ⋮ sin texto Más, Sincronizar real y Shift+F7 en Catálogo', () => {
    const shell = readRepoFile('components/pos/PosAppShell.tsx');
    const kbHook = readRepoFile('hooks/pos/usePosKeyboardNavigation.ts');

    expect(shell).toContain('aria-label="Cerrar sesión"');
    expect(shell).toContain('aria-label="Más opciones"');
    expect(shell).not.toContain('<span className="hidden xl:inline text-xs">Más</span>');
    expect(shell).not.toContain('<span className="hidden xl:inline text-xs">Cerrar Sesión</span>');
    expect(shell).toContain('data-testid="pos-more-menu-dot"');
    expect(shell).toContain('Sincronizar');
    expect(shell).toContain("void syncBidirectionalWithCloud({ forceNow: true });");
    expect(shell).toContain('Modo oscuro');
    expect(shell).toContain('Modo claro');
    expect(shell).toContain('Filtro de tickets');

    expect(kbHook).toContain('onToggleCatalog?: () => void;');
    expect(kbHook).toContain("if (e.key === 'F7' && e.shiftKey)");
    expect(kbHook).toContain('ctx.onToggleCatalog?.();');
  });

  it('4) Cero imports next/* y finales de línea LF en todos los archivos tocados', () => {
    const files = [
      'components/auth/ElianaLoginSurface.tsx',
      'pos-desktop/main.tsx',
      'components/pos/PosCashCutView.tsx',
      'components/pos/PosCashCloseReceiptModal.tsx',
      'components/pos/PosAppShell.tsx',
      'hooks/pos/usePosKeyboardNavigation.ts',
    ];
    for (const f of files) {
      const src = readRepoFile(f);
      expect(src, `${f} no debe tener CRLF`).not.toContain('\r\n');
      expect(src, `${f} no debe importar next/*`).not.toMatch(/from\s+['"]next\//);
    }
  });
});
