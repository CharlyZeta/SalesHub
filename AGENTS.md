# AGENTS.md — Protocolo de trabajo para agentes (SalesHub)

Este archivo lo lee el agente **automáticamente** al iniciar cada sesión. Su objetivo es
doble: que el trabajo sea predecible y que **cada pedido consuma la menor cantidad de
tokens posible**.

---

## 1. Lectura mínima obligatoria (en este orden)

| #   | Archivo                        | Para qué                                                 | Tamaño                                  |
| :-- | :----------------------------- | :------------------------------------------------------- | :-------------------------------------- |
| 1   | `docs/ESTADO-DEL-PROYECTO.md`  | Estado actual, entregado, pendientes y cómo retomar      | ~28 KB                                  |
| 2   | `docs/MAPA-DEL-CODIGO.md`      | Índice: 1 fila por archivo con responsabilidad y exports | ~19 KB                                  |
| 3   | `docs/FIXES.md`                | Registro histórico de incidencias con IDs (A*, B*, W*)   | ~19 KB (leer solo la sección necesaria) |
| 4   | `contracts/*.md`               | Contratos SDD-GL del trabajo en curso o a ejecutar       | ~2 KB por contrato                      |
| 5   | `graphify-out/GRAPH_REPORT.md` | Reporte del grafo: comunidades y nodos centrales         | solo si hace falta el panorama          |

**No leer nunca `graphify-out/graph.json`** (~2,6 MB). Para eso existen
`graphify explain` / `graphify path`.

---

## 2. Reglas de economía de tokens (obligatorias)

1. **Localizar antes de leer**: usar `grep` dirigido o `graphify explain "<Nodo>"` y recién
   después leer **el tramo exacto** (`offset` + `limit`), nunca el archivo completo.
2. **Límite de lectura**: no leer archivos de más de ~300 líneas enteros (`BudgetModal`,
   `SpreadsheetGrid`, `SaleFormModal`, `App.tsx`, `ConfigModal` son grandes).
3. **Salida de comandos digerida**: pedir resúmenes (`--reporter=dot`, `Select-String`,
   `git diff --stat`, `Measure-Object`). **Prohibido** volcar logs completos, reportes de
   lint con cientos de líneas o `git status` de decenas de archivos sin filtrar.
4. **Ediciones quirúrgicas**: usar `edit` con el texto exacto. Evitar reescribir archivos
   completos (reescribir un archivo de 1.500 líneas cuesta miles de tokens).
5. **Trabajo pesado → subagente**: exploraciones amplias, auditorías o búsquedas en todo el
   repo se delegan (`subagent`), que devuelve solo el resumen.
6. **Sin volcados en el chat**: no pegar archivos ni JSON enteros; citar rutas y extractos.
7. **Compactar**: al cerrar cada milestone, sugerir `/compact` para cortar el historial.

---

## 3. Ciclo de trabajo y Metodología SDD-GL

### Metodología de Desarrollo y Fixes (SDD-GL)

Todo desarrollo, refactor o fix en este proyecto se rige obligatoriamente por el framework
**Spec-Driven Development with Gate/Loop (SDD-GL)**:

1. **Contrato formal**: Cada tarea debe contar con su archivo en `contracts/[FEAT|FIX]-XXXX.md`
   conforme a la especificación SDD-GL v0.6.1 (Intent, User Story, Use Case, Business Rules,
   Acceptance Criteria AC-XXX, Entities Affected, Ambiguity Log, Completion Map), validable
   con `npx sdd validate` y `npx sdd review`.
2. **Fase Gate (HO-Gate)**: El contrato nace en `Status: DRAFT` y `Mode: GATE`. Solo el
   humano puede autorizar la transición a `Status: APPROVED` y `Mode: LOOP`. El agente
   **nunca** inicia implementación autónoma sin esta aprobación humana.
3. **Fase Loop**: Ejecución autónoma iterativa guiada por los criterios de completitud
   inferidos (`Main Flow`, `AF-XX`, `BR-XXX`, `AC-XXX`). Actualización atómica del
   `Completion Map` (`❌` → `⏳` → `✅`).
4. **Stack Preset**: TypeScript Node.js / Bun (`presets/typescript-node.md`), usando
   Vitest (`npm test`), TypeScript estricto y cero tolerancia a errores o warnings de lint.

### Routing de agentes y modelos (prioridad: SDD-GL)

SDD-GL tiene prioridad sobre cualquier otra regla de este archivo. Las directivas siguientes
aplican solo fuera de la ejecución de un contrato en `Mode: LOOP`, o cuando el Completion
Map lo permite.

| Tarea                                                                                     | Agente                                                                      | Modelo                          |
| :---------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- | :------------------------------ |
| Leer, buscar, localizar y resumir código o docs                                           | `explore` (`.claude/agents/explore.md`)                                     | Haiku                           |
| Implementar ítems del Completion Map de un contrato en LOOP (y código fuera de contratos) | `coder-agent` de SDD-GL (`.claude/agents/coder-agent.md`)                   | Sonnet (fijo en el frontmatter) |
| Tests, verificación no funcional, correcciones acotadas, revisión                         | `tester-agent`, `verifier-agent`, `solve-agent`, `reviewer-agent` de SDD-GL | Sonnet                          |
| Redactar o refinar contratos en GATE                                                      | `requirements-agent` de SDD-GL                                              | Sonnet                          |

Reglas:

- **Escritura siempre con `coder-agent`:** toda escritura de código pasa por `coder-agent` de
  SDD-GL, que usa Sonnet de forma automática por su frontmatter.
- **Lectura siempre con `explore`:** es el único agente para exploración amplia, con Haiku.
- El agente `coder` de este proyecto se eliminó: quedó duplicado con `coder-agent`.
- El agente principal coordina y no escribe código directamente, salvo cambios de
  documentación pequeños.

**Al iniciar la sesión**

```bash
npm run sdd:check        # verificar versión activa de SDD-GL y detectar nuevas versiones
npm run graph:doctor     # estado del grafo, hooks y artefactos (sin costo de tokens)
npm run lint && npm test # confirmar que el punto de partida está sano
```

**Durante**

- Un pedido = un contrato SDD-GL o lote coordinado de contratos.
- Cada cambio de comportamiento se acompaña de su entrada en `docs/FIXES.md` (o `contracts/`)
  y en `CHANGELOG.txt`.
- Antes de commitear: `npm run lint` (tsc + ESLint), `npm test`, `npm run build` cuando
  aplique.

**Al cerrar**

```bash
npm run map              # (o lo hace el hook pre-commit automáticamente)
# actualizar docs/ESTADO-DEL-PROYECTO.md (versión, commit, pendientes)
git add -A && git commit -m "…" && git push origin master
```

Luego verificar el CI en GitHub Actions y reportar el resultado. Los mensajes de commit
siguen _Conventional Commits_ en español (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`).

---

## 4. Automatización ya instalada

| Mecanismo                          | Qué hace                                                          | Cuándo corre                             |
| :--------------------------------- | :---------------------------------------------------------------- | :--------------------------------------- |
| `npm run sdd:check`                | Chequea versión instalada y actualizaciones de SDD-GL             | al iniciar sesión / a demanda            |
| `hooks:install` (script `prepare`) | Instala los hooks de git                                          | automático en `npm install` / `npm ci`   |
| Hook `pre-commit`                  | Regenera y agrega `docs/MAPA-DEL-CODIGO.md`                       | en cada commit                           |
| Hook `post-commit` (Graphify)      | Reconstruye el grafo de conocimiento en segundo plano             | en cada commit                           |
| `npm run map:check`                | Falla si el mapa quedó desactualizado                             | en CI                                    |
| `npm run graph:doctor`             | Diagnóstico del grafo/hooks/artefactos                            | a demanda / inicio de sesión             |
| Hook `pre-push`                    | Corre lint, formato, `map:check` y suite Vitest completa          | en cada push                             |
| CI (`.github/workflows/ci.yml`)    | Typecheck + ESLint, tests, build, mapa al día y ciclos de imports | en PRs y a demanda (`workflow_dispatch`) |

---

## 5. Contexto del proyecto que hay que respetar

- **Dominio**: front-office comercial (ventas, presupuestos AFIP, remitos, envíos) para un
  comercio; **no** reemplaza al ERP.
- **Metodología**: SDD-GL v0.6.1 en `contracts/` para cualquier desarrollo y fix (`npx sdd status`).
- **Persistencia**: `localStorage` + IndexedDB en la PC principal del local, más persistencia JSON en servidor (`data/`, excluido de git) gestionada por `server.js` / `server-ventas.js` / `server-woo.js` (`/api/auth/*`, `/api/ventas/*`, `/api/reparto/*`, `/api/backup*`, `/api/woo/*`, `/api/tracking/andreani/*`, todas protegidas por sesión `sh_session`).
- **Uso real**: una PC principal en el local (operadores con teclado) más accesos web de administración (`/vista-entregas`) y reparto móvil/escritorio (`/reparto`). Priorizar claridad y velocidad.
- **Datos sensibles**: `backups/` y `data/` (PII, ventas y credenciales de usuarios), claves de WooCommerce y hash de Andreani viven fuera de git. **Nunca** commitear `backups/`, `data/`, `.env`, logs ni el mirror `andreani-shipping/`.
- **Trabajo pendiente**: se gestiona por contratos en `contracts/` y IDs en `docs/FIXES.md`.
- **Infra de tokens**: Graphify (grafo + hook), mapa del código, este archivo y `/compact`.
