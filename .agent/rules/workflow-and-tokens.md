---
trigger: always_on
description: Reglas permanentes de economía de tokens, planificación previa, arquitectura Next.js/Shadcn/Supabase/Tauri y control de calidad del workspace.
---

# Reglas Permanentes del Workspace — Flujo y Economía de Tokens

Estas reglas son **obligatorias** para todo agente que opere en este repositorio.

## 1. Economía de Tokens y Contexto

- **Ubicación inicial obligatoria:** Lee primero `docs/PROJECT_CONTEXT.md` al iniciar cualquier tarea para identificar el stack, rutas exactas, tablas SQL, RPCs y reglas de negocio.
- **Prohibición de búsquedas globales innecesarias:** Queda prohibido ejecutar escaneos recursivos o búsquedas globales en todo el repositorio si el usuario o `docs/PROJECT_CONTEXT.md` ya indican el módulo, ruta o archivo afectado.
- **Lectura selectiva:** Lee únicamente los archivos (y rangos de líneas) estrictamente necesarios para resolver la tarea actual.
- **Ediciones puntuales (diffs mínimos):** Aplica siempre ediciones quirúrgicas sobre el bloque o función modificada; **nunca** reescribas archivos completos cuando solo cambia una función, sección o estilo.
- **Comunicación:** Entrega respuestas técnicas directas, precisas y breves, sin introducciones ni explicaciones redundantes.

## 2. Planificación Antes de Programar

- **Umbral de planificación:** Ante cualquier solicitud que modifique **más de 2 archivos**, altere **esquema/RPCs de Base de Datos** o cambie **interfaz de usuario (UI)**, detente antes de editar y presenta un plan corto que incluya:
  1. Lista exacta de archivos a modificar o crear.
  2. Impacto concreto sobre el comportamiento y datos existentes.
  3. Verificación explícita de integración al flujo actual (**prohibido** crear pantallas, modales o rutas paralelas duplicadas).
- **Confirmación previa:** Espera confirmación explícita del usuario antes de aplicar cambios en el código fuente.

## 3. Arquitectura y UI (Next.js + Shadcn UI + Supabase + Tauri 2.0)

- **Separación estricta de capas:**
  - Las consultas, reglas de dominio y servicios deben residir en `services/`, `lib/` (o `src/services/`, `src/lib/`), **nunca** mezclados dentro del JSX de componentes visuales.
  - Los componentes visuales (`components/` o `src/components/`, y primitivas en `components/ui/`) se limitan a presentación, estado de interacción local e invocación de servicios/hooks.
  - Respeta el alias `@/*` configurado en `tsconfig.json` (raíz `./*`).
- **Integridad financiera y contable:** Todos los cálculos financieros, impuestos (Impoconsumo 8% / excluidos 0% / retenciones), redondeos a `\$50 COP`, arqueos X/Z y conciliaciones de caja deben vivir únicamente en **funciones puras verificables** (`lib/`) o **RPCs ACID de PostgreSQL** (`supabase/migrations/`), jamás duplicados ni recalculados ad-hoc en componentes frontend.
- **Regla estricta de Layout y Scroll:**
  - **Nunca** bloquees el scroll vertical usando `h-screen overflow-hidden` (o contenedores fijos equivalentes) sin garantizar un contenedor hijo directo de contenido con `flex-1 min-h-0 overflow-y-auto`.
  - En pantallas con alta densidad operativa o administrativa, organiza el contenido mediante `Tabs` (`components/ui/tabs.tsx`) o vistas modulares en lugar de apilar bloques interminables sin scroll controlado.

## 4. Calidad, Seguridad y Cierre de Hilo

- **Protección de invariantes críticos:** No modifiques lógica tributaria (`impoconsumoCalculator`, `colombianTaxEngine`, RPCs de facturación/cierre), matriz RBAC (`middleware.ts`, `rbacPermissions.ts`, PINs de supervisor) ni elimines módulos compartidos sin auditar primero todas sus referencias e impactos.
- **Validación mínima de cierre:** Al finalizar cualquier modificación de código, ejecuta únicamente la validación mínima indispensable (`npm run typecheck`, `npm run build` o las suites de `vitest` afectadas).
- **Línea obligatoria de impacto de build:** Al cerrar cualquier cambio de código, incluye siempre una sola línea indicando qué recompilar o subir según las rutas modificadas (usando `git status --short` si hace falta):
  `Recompilar/Subir: Desktop (pos:build): SÍ/NO | Vercel: SÍ/NO/LOTE | APK (comandero:build:apk): SÍ/NO | SQL: SÍ/NO`
- **Higiene de contexto:** Al concluir la validación y entregar el resultado, indica explícitamente al usuario si conviene **abrir un hilo nuevo** para la siguiente tarea con el fin de mantener limpio el contexto y ahorrar tokens.
