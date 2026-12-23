import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';

interface MockRect {
  top: number;
  bottom: number;
  height: number;
}

function setupScrollMocks(options: {
  containerRect: MockRect;
  elRect: MockRect;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  overflowY?: string;
  withScrollTo?: boolean;
}) {
  const container = {
    parentElement: null as HTMLElement | null,
    scrollTop: options.scrollTop,
    scrollHeight: options.scrollHeight,
    clientHeight: options.clientHeight,
    getBoundingClientRect: () => ({
      top: options.containerRect.top,
      bottom: options.containerRect.bottom,
      height: options.containerRect.height,
      left: 0,
      right: 300,
      width: 300,
      x: 0,
      y: options.containerRect.top,
      toJSON: () => ({}),
    }),
    scrollTo: options.withScrollTo
      ? vi.fn(({ top }: { top?: number }) => {
          if (typeof top === 'number') container.scrollTop = top;
        })
      : undefined,
  } as unknown as HTMLElement;

  const el = {
    parentElement: container,
    getBoundingClientRect: () => ({
      top: options.elRect.top,
      bottom: options.elRect.bottom,
      height: options.elRect.height,
      left: 0,
      right: 300,
      width: 300,
      x: 0,
      y: options.elRect.top,
      toJSON: () => ({}),
    }),
  } as unknown as HTMLElement;

  const overflowY = options.overflowY ?? 'auto';
  vi.stubGlobal('window', {
    getComputedStyle: (node: HTMLElement) =>
      node === container ? { overflowY } : { overflowY: 'visible' },
  });

  return { container, el };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WP-UX-04: ensureElementVisibleInScrollContainer', () => {
  it('no mueve scrollTop cuando el elemento ya está completamente visible con su margen', () => {
    const { container, el } = setupScrollMocks({
      containerRect: { top: 100, bottom: 400, height: 300 },
      elRect: { top: 150, bottom: 220, height: 70 },
      scrollTop: 80,
      scrollHeight: 900,
      clientHeight: 300,
      withScrollTo: true,
    });

    const moved = ensureElementVisibleInScrollContainer(el, { behavior: 'smooth', marginPx: 10 });
    expect(moved).toBe(false);
    expect(container.scrollTop).toBe(80);
  });

  it('avanza scrollTop lo exacto + margen cuando el elemento está recortado abajo', () => {
    // visibleBottom = 400 - 10 = 390; el.bottom = 435 => delta = +45 => scrollTop = 80 + 45 = 125
    const { container, el } = setupScrollMocks({
      containerRect: { top: 100, bottom: 400, height: 300 },
      elRect: { top: 365, bottom: 435, height: 70 },
      scrollTop: 80,
      scrollHeight: 900,
      clientHeight: 300,
      withScrollTo: false,
    });

    const moved = ensureElementVisibleInScrollContainer(el, { behavior: 'smooth', marginPx: 10 });
    expect(moved).toBe(true);
    expect(container.scrollTop).toBe(125);
  });

  it('retrocede scrollTop lo exacto + margen cuando el elemento está recortado arriba', () => {
    // visibleTop = 100 + 10 = 110; el.top = 75 => delta = -35 => scrollTop = 120 - 35 = 85
    const { container, el } = setupScrollMocks({
      containerRect: { top: 100, bottom: 400, height: 300 },
      elRect: { top: 75, bottom: 145, height: 70 },
      scrollTop: 120,
      scrollHeight: 900,
      clientHeight: 300,
      withScrollTo: true,
    });

    const moved = ensureElementVisibleInScrollContainer(el, { behavior: 'smooth', marginPx: 10 });
    expect(moved).toBe(true);
    expect(container.scrollTop).toBe(85);
  });

  it('es seguro en entornos sin scrollIntoView ni contenedor desplazable y no importa next/* ni react', () => {
    expect(ensureElementVisibleInScrollContainer(null)).toBe(false);

    vi.stubGlobal('window', {
      getComputedStyle: () => ({ overflowY: 'visible' }),
    });
    const orphanEl = {
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0, bottom: 50, height: 50 }),
    } as unknown as HTMLElement;

    expect(() => ensureElementVisibleInScrollContainer(orphanEl)).not.toThrow();
    expect(ensureElementVisibleInScrollContainer(orphanEl)).toBe(false);

    const helperSrc = fs.readFileSync(path.join(process.cwd(), 'lib/posScrollVisibility.ts'), 'utf8');
    expect(helperSrc).not.toMatch(/from\s+['"]next\//);
    expect(helperSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(helperSrc).not.toContain('\r\n');
  });

  it('integra auto-scroll por teclado y hover en los selectores de Comandero y listas clave del POS', () => {
    const root = process.cwd();

    const waiterGate = fs.readFileSync(path.join(root, 'components/pos/PosWaiterPinGate.tsx'), 'utf8');
    expect(waiterGate).toContain('ensureElementVisibleInScrollContainer');
    expect(waiterGate).toContain('waiterCardRefs');
    expect(waiterGate).toContain('onMouseEnter');
    expect(waiterGate).toContain('data-scroll-item-index={idx}');
    expect(waiterGate).not.toMatch(/from\s+['"]next\//);
    expect(waiterGate).not.toContain('\r\n');

    const cmdPin = fs.readFileSync(path.join(root, 'components/comandero/ComanderoPinScreen.tsx'), 'utf8');
    expect(cmdPin).toContain('ensureElementVisibleInScrollContainer');
    expect(cmdPin).toContain('waiterCardRefs');
    expect(cmdPin).toContain('onMouseEnter');
    expect(cmdPin).toContain("e.key === 'ArrowDown'");
    expect(cmdPin).not.toMatch(/from\s+['"]next\//);
    expect(cmdPin).not.toContain('\r\n');

    const posShell = fs.readFileSync(path.join(root, 'components/pos/PosAppShell.tsx'), 'utf8');
    expect(posShell).toContain('smartSuggestionRefs');
    expect(posShell).toContain('meseroOptionRefs');
    expect(posShell).toContain('ensureElementVisibleInScrollContainer');
    expect(posShell).not.toMatch(/from\s+['"]next\//);
    expect(posShell).not.toContain('\r\n');

    const principioModal = fs.readFileSync(path.join(root, 'components/pos/PosPrincipioSelectorModal.tsx'), 'utf8');
    expect(principioModal).toContain('ensureElementVisibleInScrollContainer');
    expect(principioModal).not.toContain('\r\n');

    const productsModule = fs.readFileSync(path.join(root, 'components/pos/PosProductsModule.tsx'), 'utf8');
    expect(productsModule).toContain('ensureElementVisibleInScrollContainer');
    expect(productsModule).not.toContain('\r\n');

    const tablesScreen = fs.readFileSync(path.join(root, 'components/comandero/ComanderoTablesScreen.tsx'), 'utf8');
    expect(tablesScreen).toContain('ensureElementVisibleInScrollContainer');
    expect(tablesScreen).not.toContain('\r\n');
  });
});
