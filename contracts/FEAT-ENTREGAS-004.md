# CONTRACT: Sesión obligatoria en las rutas de backup y WooCommerce
# ID: FEAT-ENTREGAS-004
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-18T21:53:41.718Z
# Approved-Hash: 956b1c012765
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001

## Intent
Impedir que las rutas `/api/backup*`, `/api/woo*` y `/api/tracking/andreani/*` queden accesibles sin sesión y rol en el servidor desplegado. La app no debe exponerse hasta tener este contrato resuelto.

## User Story
- Como: administrador de SalesHub
- Quiero: que las rutas de backup, WooCommerce y Andreani exijan sesión y rol en el servidor desplegado
- Para: que nadie sin permiso acceda a esas funciones al exponer la app

## Use Case
**Actor:** Usuario ADMIN u OPERADOR de la app principal
**Goal:** Rutas de backup, WooCommerce y Andreani protegidas por sesión y rol

### Main Flow
1. Un usuario inicia sesión en el servidor desplegado.
2. La app llama a una ruta `/api/backup*`, `/api/woo*` o `/api/tracking/andreani/*` con esa sesión.
3. El servidor valida la sesión y el rol, y atiende la petición.

### Alternative Flows
- AF-01: petición sin sesión válida -> 401, sin ejecutar la operación.
- AF-02: rol sin permiso para la operación -> 403, sin ejecutarla.
- AF-03: sin conexión o con sesión vencida -> los backups automáticos, WooCommerce y el seguimiento Andreani se pausan con aviso y siguen al reingresar; el resto de la app funciona.

## Business Rules
- BR-001: En el servidor desplegado, ninguna ruta `/api/backup*`, `/api/woo*` ni `/api/tracking/andreani/*` se atiende sin sesión válida; las de Andreani se permiten a OPERADOR y ADMIN.
- BR-002: La copia de `data/` permanece en el servidor y ninguna ruta HTTP permite descargarla.
- BR-003: La app no se expone mientras este contrato no esté resuelto.
- BR-004: Los backups se descargan y suben solo con rol OPERADOR o ADMIN, y se restauran solo con ADMIN.
- BR-005: WooCommerce se configura (incluido borrar su configuración) solo con ADMIN; consultar estado y snapshot y sincronizar se permite a OPERADOR y ADMIN.
- BR-006: El rol REPARTO no puede usar ninguna ruta `/api/backup*`, `/api/woo*` ni `/api/tracking/andreani/*`.
- BR-007: La falta de conexión o de sesión pausa solo los backups automáticos, WooCommerce y el seguimiento Andreani en la app, siempre con aviso, y los reanuda al reingresar; el temporizador WooCommerce del servidor sigue corriendo aunque venza la sesión.

## Acceptance Criteria
- AC-001: GIVEN el servidor desplegado y una petición sin sesión WHEN llama a una ruta `/api/backup*` THEN la respuesta es 401 y no se ejecuta la operación.
- AC-002: GIVEN el servidor desplegado y una petición sin sesión WHEN llama a una ruta `/api/woo*` o `/api/tracking/andreani/*` THEN la respuesta es 401 y no se ejecuta la operación.
- AC-003: GIVEN el servidor desplegado y una sesión válida WHEN intenta descargar por HTTP la copia de `data/` THEN no obtiene su contenido.
- AC-004: GIVEN sesión OPERADOR WHEN `POST /api/backup/restore` THEN la respuesta es 403.
- AC-005: GIVEN sesión OPERADOR WHEN `POST /api/woo/config` THEN la respuesta es 403 y la configuración no cambia.
- AC-006: GIVEN sesión REPARTO WHEN `GET /api/backup/list` THEN la respuesta es 403.
- AC-007: GIVEN sesión OPERADOR WHEN `POST /api/woo/sync` THEN la sincronización se ejecuta.
- AC-008: GIVEN la app con la sesión vencida y los backups automáticos activos WHEN corresponde un backup automático THEN se pausa con aviso y se ejecuta al reingresar.

## Technical Decisions
- OPERADOR y ADMIN descargan y suben backups. Solo ADMIN restaura o configura WooCommerce. REPARTO no accede a nada de esto.
- Rutas actuales en `api-handlers.js`:

| Ruta | Roles |
|---|---|
| `GET /api/backup/list` | OPERADOR, ADMIN |
| `POST /api/backup*` (subida) | OPERADOR, ADMIN |
| `POST /api/backup/restore` | ADMIN |
| `POST` y `DELETE /api/woo/config` | ADMIN |
| `GET /api/woo/status`, `GET /api/woo/snapshot` (lectura) | OPERADOR, ADMIN |
| `POST /api/woo/sync` (sincronización) | OPERADOR, ADMIN |
| `/api/tracking/andreani/*` | OPERADOR, ADMIN |

- Sin conexión o con sesión vencida, los backups automáticos, WooCommerce y el seguimiento Andreani se pausan con aviso y siguen al reingresar. Lo demás funciona.
- El temporizador WooCommerce del servidor sigue corriendo aunque venza la sesión.
- La copia de `data/` queda en el servidor sin descarga HTTP.

## Entities Affected
- Rutas `/api/backup*`, `/api/woo*` y `/api/tracking/andreani/*`
- Session (ver FEAT-ENTREGAS-001)
- Copia de `data/` en el servidor

## Inferred Assumptions
- [x] Ninguno

## Ambiguity Log
- [x] Alcance. Resuelta por el humano en el chat (2026-12-04): contrato propio, dependiente de FEAT-ENTREGAS-001; no exponer la app hasta tenerlo; la copia de `data/` queda en el servidor sin descarga HTTP.
- [x] BR-001 (roles). Resuelta por el humano en el chat (2026-12-04): OPERADOR y ADMIN descargan y suben backups; solo ADMIN restaura o configura WooCommerce; REPARTO nada. Para las demás rutas woo, el humano indicó asumir OPERADOR y ADMIN si son de lectura o sincronización.
- [x] Main Flow (sin conexión o sesión vencida). Resuelta por el humano en el chat (2026-12-04): backups automáticos y WooCommerce se pausan con aviso y siguen al reingresar; lo demás funciona.
- [x] BR-003 (Andreani). Resuelta por el humano en el chat (2026-12-04): `/api/tracking/andreani/*` exige sesión, roles OPERADOR y ADMIN. El temporizador WooCommerce del servidor sigue corriendo y los backups quedan como estaban.
- [x] BR-007 (Andreani sin sesión/conexión). Resuelta por el humano en el chat (2026-12-18): el seguimiento Andreani (chequeo automático y botón manual) se pausa con aviso igual que backups automáticos y WooCommerce, evitando 401 repetidos en la grilla, y se reanuda al reingresar.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-004-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-004-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-004-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-004-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-004-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-004-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-004-af03 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-004-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-004-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-004-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-004-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-004-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-004-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-004-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-004-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-004-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-004-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-004-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-004-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-004-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-004-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-004-ac008 | tester | ✅
