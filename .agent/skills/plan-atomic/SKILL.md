---
name: plan-atomic
description: >-
  Planifica mejoras o correcciones de forma atómica antes de editar código.
  Úsalo al recibir una solicitud de feature, refactor o fix que requiera diseño
  previo o afecte múltiples archivos/capas (BD, Web, Tauri, Móvil).
---

# Skill: Planificación Atómica (`plan-atomic`)

## Cuándo usar
Al recibir una solicitud de mejora, nueva funcionalidad o corrección para planear antes de ejecutar cambios en el código.

## Procedimiento

1. **Ubicación acotada:**
   - Lee `docs/PROJECT_CONTEXT.md` para localizar rutas, tablas, RPCs y reglas del dominio.
   - Inspecciona **únicamente** los archivos del módulo afectado (evita búsquedas globales).
2. **Descomposición por capas:**
   - Si la solicitud mezcla capas distintas (**BD/Supabase**, **Web/Next.js**, **Desktop/Tauri Rust**, **Móvil/Capacitor**), divídela en **sub-tareas atómicas** ordenadas por dependencia (ej. 1º SQL/RPC → 2º Servicio/API → 3º UI/Hardware).
   - Verifica que los cambios se integren en las vistas y flujos existentes sin duplicar pantallas ni cálculos financieros.
3. **Entrega del plan ejecutable (apto para modelos ágiles como Hydrogen Medium):**
   Entrega un documento o respuesta compacta con esta estructura exacta por tarea/sub-tarea:
   - **Objetivo:** 1–2 líneas con el resultado funcional esperado.
   - **Archivos exactos a tocar:** Rutas relativas precisas (`[MODIFICAR]` / `[NUEVO]`).
   - **Cambios precisos por archivo:** Función, RPC, estado o bloque UI puntual a editar.
   - **Riesgos de regresión:** Impacto potencial en impuestos, arqueos X/Z, RBAC, comandas o scroll/layout.
   - **3 pasos de verificación:** Comandos o comprobaciones concretas para validar el cambio.
