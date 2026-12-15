---
name: update-context
description: >-
  Actualiza el mapa vivo docs/PROJECT_CONTEXT.md tras completar una funcionalidad
  importante, migración SQL/RPC o refactorización estructural, manteniéndolo
  por debajo de 350 líneas.
---

# Skill: Actualización de Mapa de Contexto (`update-context`)

## Cuándo usar
Al terminar una funcionalidad importante, cambio en esquema/RPCs de Base de Datos, nuevo endpoint/módulo o refactorización de rutas.

## Procedimiento

1. **Detectar alcance real del cambio:**
   - Ejecuta `git diff --stat` (o `git status --short`) para identificar exactamente los archivos nuevos, renombrados, eliminados o modificados.
2. **Edición quirúrgica de `docs/PROJECT_CONTEXT.md`:**
   - Actualiza **únicamente** las secciones impactadas (Stack, Mapa de carpetas/archivos, Esquema SQL/RPCs o Reglas de negocio) usando diffs puntuales.
   - Actualiza el campo `Última actualización` en el encabezado con la fecha vigente (`YYYY-MM-DD`).
3. **Control estricto de tamaño:**
   - Verifica el conteo total de líneas de `docs/PROJECT_CONTEXT.md`.
   - Mantén el archivo **siempre por debajo de 350 líneas**; si se acerca al límite, sintetiza descripciones redundantes sin borrar rutas ni reglas críticas.
