import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PosExitConfirmModal } from '@/components/pos/PosShiftGateModal';

const ROOT = path.resolve(__dirname, '..');

describe('WP-UX-02: botones _ y X, modal simple de salida y cierre total sin cerrar caja', () => {
  it('PosExitConfirmModal muestra únicamente título, texto informativo y 2 botones (Cancelar / Sí, cerrar)', () => {
    const html = renderToStaticMarkup(
      React.createElement(PosExitConfirmModal, {
        onClose: () => {},
        onConfirmExit: () => {},
      })
    );

    expect(html).toContain('¿Está seguro que desea salir?');
    expect(html).toContain(
      'No se cierra caja y cuando vuelva a ingresar le pedirá credenciales de esta sesión.'
    );
    expect(html).toContain('Cancelar');
    expect(html).toContain('Sí, cerrar');

    // Las 3 opciones antiguas deben haber sido eliminadas
    expect(html).not.toContain('Ir a Corte de Caja y Cerrar Turno');
    expect(html).not.toContain('Dejar Turno Abierto y Salir al Panel');
    expect(html).not.toContain('Cerrar Sesión de Usuario (Dejar Caja Abierta)');
  });

  it('PosAppShell ordena ALT+L -> _ (Minimizar solo Desktop) -> X (Salir solo icono) y maneja cierre sin cerrar caja', () => {
    const shell = fs.readFileSync(path.join(ROOT, 'components/pos/PosAppShell.tsx'), 'utf8');

    const altLIdx = shell.indexOf('title="Cerrar sesión (Alt+L)"');
    const minIdx = shell.indexOf('title="Minimizar"');
    const exitIdx = shell.indexOf('title="Salir"', minIdx);

    expect(altLIdx).toBeGreaterThan(-1);
    expect(minIdx).toBeGreaterThan(altLIdx);
    expect(exitIdx).toBeGreaterThan(minIdx);

    // El botón Minimizar usa Minus y solo se renderiza en Desktop
    const minBlock = shell.slice(Math.max(0, minIdx - 180), minIdx + 320);
    expect(minBlock).toContain('isStandaloneDesktop');
    expect(minBlock).toContain('<Minus');
    expect(minBlock).toContain('aria-label="Minimizar"');

    // El botón Salir es solo icono X (sin texto "Salir")
    const exitBlock = shell.slice(Math.max(0, exitIdx - 120), exitIdx + 360);
    expect(exitBlock).toContain('<X');
    expect(exitBlock).toContain('aria-label="Salir"');
    expect(exitBlock).not.toContain('<span>Salir</span>');

    // Acción Sí, cerrar: limpia sesión y cierra app en Desktop o redirige a '/' en Web
    expect(shell).toContain('clearDesktopAuthSession();');
    expect(shell).toContain('void closeDesktopApp();');
    expect(shell).toContain("window.location.href = '/';");

    // Escucha la X nativa de Tauri y abre el modal simple
    expect(shell).toContain("listen('eliana-close-requested'");
    expect(shell).toContain('setShowExitModal(true);');
    expect(shell).toContain("invokeFn('set_open_shift_state'");

    // Restricción existente de dueño del turno abierto preservada
    expect(shell).toContain('const isShiftOwner =');
    expect(shell).toContain('est\u00e1 abierta por {sesionActiva.cajero_nombre}');
  });

  it('Tauri allow_close_app desactiva OpenShiftState antes de cerrar la ventana (sin bucle en CloseRequested)', () => {
    const mainRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/main.rs'), 'utf8');
    const fnIdx = mainRs.indexOf('fn allow_close_app(');
    expect(fnIdx).toBeGreaterThan(-1);
    const fnBody = mainRs.slice(fnIdx, fnIdx + 200);
    const storeFalseIdx = fnBody.indexOf('state.0.store(false, Ordering::SeqCst);');
    const closeIdx = fnBody.indexOf('window.close()');
    expect(storeFalseIdx).toBeGreaterThan(-1);
    expect(closeIdx).toBeGreaterThan(storeFalseIdx);
  });
});
