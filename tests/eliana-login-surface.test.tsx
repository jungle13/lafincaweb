import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ElianaLoginSurface from '@/components/auth/ElianaLoginSurface';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('WP-REB-05 — ElianaLoginSurface unificado (Web + Desktop)', () => {
  it('renderiza tarjeta única minimalista #F8FAFC / #FFFFFF, marca, toggle de contraseña y slots', () => {
    const html = renderToStaticMarkup(
      React.createElement(ElianaLoginSurface, {
        username: 'admin',
        password: 'secret',
        onUsernameChange: () => {},
        onPasswordChange: () => {},
        onSubmit: () => {},
        terminalLabel: 'CAJA PRINCIPAL (Principal)',
        error: 'Credenciales inválidas',
        windowControlsSlot: React.createElement('button', { type: 'button', 'aria-label': 'Minimizar' }, '_'),
        footerSlot: React.createElement('span', null, 'Servidor nube: http://localhost:3000'),
      })
    );

    expect(html).toContain('bg-[#F8FAFC]');
    expect(html).toContain('bg-[#FFFFFF]');
    expect(html).toContain('max-w-md');
    expect(html).toContain('Choclos y Asados La Finca');
    expect(html).toContain('CAJA PRINCIPAL (Principal)');
    expect(html).toContain('Iniciar sesión');
    expect(html).toContain('Ingresar');
    expect(html).toContain('aria-label="Mostrar contraseña"');
    expect(html).toContain('aria-label="Minimizar"');
    expect(html).toContain('Servidor nube: http://localhost:3000');
    expect(html).toContain('Credenciales inválidas');
    expect(html).not.toContain('Caja y Salón en Tiempo Real');
    expect(html).not.toContain('Operación Continua LAN + Nube');
    expect(html).not.toContain('Control de Inventario y Tesorería');
    expect(html).not.toContain('Plataforma Operativa POS');
    expect(html).not.toContain('Ingresa tus credenciales autorizadas para continuar.');
    expect(html).not.toMatch(/Sistema de Gesti[oó]n y Costeo/i);
  });

  it('cumple invariantes: 0 imports next/* y uso compartido en LoginForm.tsx y pos-desktop/main.tsx', () => {
    const surfaceSrc = readRepoFile('components/auth/ElianaLoginSurface.tsx');
    expect(surfaceSrc).not.toMatch(/from\s+['"]next\//);
    expect(surfaceSrc).toContain('EyeOff');
    expect(surfaceSrc).toContain('windowControlsSlot');
    expect(surfaceSrc).toContain('footerSlot');
    expect(surfaceSrc).toContain('min-h-screen');
    expect(surfaceSrc).toContain('overflow-y-auto');

    const loginFormSrc = readRepoFile('components/auth/LoginForm.tsx');
    expect(loginFormSrc).toContain('ElianaLoginSurface');

    const desktopMainSrc = readRepoFile('pos-desktop/main.tsx');
    expect(desktopMainSrc).toContain('ElianaLoginSurface');
    expect(desktopMainSrc).toContain('windowControlsSlot=');
    expect(desktopMainSrc).toContain('footerSlot=');
  });
});
