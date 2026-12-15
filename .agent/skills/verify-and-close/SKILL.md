---
name: verify-and-close
description: >-
  Ejecuta la verificación técnica mínima (TypeScript, Vitest, UI/scroll),
  resume el cierre en 3 viñetas y sugiere mensaje Conventional Commits antes
  de dar por terminada una tarea y cerrar el hilo.
---

# Skill: Verificación y Cierre de Tarea (`verify-and-close`)

## Cuándo usar
Antes de dar por terminada una tarea de implementación/corrección y recomendar el cierre del hilo.

## Procedimiento

1. **Validación estática e imports:**
   - Ejecuta `npm run typecheck` (`tsc --noEmit`) —o `npm run build` si cambiaron rutas/configuración de Next.js— y confirma cero errores de tipos o imports rotos.
2. **Pruebas unitarias focalizadas:**
   - Si existen suites en `tests/` relacionadas con el módulo tocado, ejecuta únicamente esas pruebas con Vitest (`npx vitest run tests/<archivo>.test.ts`).
3. **Auditoría rápida de UI (si se modificaron componentes/vistas):**
   - Confirma que ningún contenedor con `h-screen overflow-hidden` bloquee el scroll vertical (debe existir hijo `flex-1 min-h-0 overflow-y-auto`).
   - Confirma que no se duplicaron botones, modales ni barras de navegación existentes.
4. **Entrega de cierre estandarizada:**
   - Resume lo realizado en **exactamente 3 viñetas** concisas (cambio aplicado, validación ejecutada, estado/recomendación de abrir hilo nuevo).
   - Sugiere el mensaje de commit en formato **Conventional Commits** (`feat: ...`, `fix: ...` o `refactor: ...`).
