# CONTRACT: Ventana configurable de historial en /reparto y soporte "Pendiente de ingreso" para planta Andreani
# ID: FEAT-ENTREGAS-007
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-21T20:02:56.497Z
# Approved-Hash: 98f82bba71db
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001
- FEAT-ENTREGAS-002
- FEAT-ENTREGAS-005
- FEAT-ENTREGAS-006

## Intent
Permitir que `/reparto` muestre por defecto las entregas cerradas (`Entregado` y `Rechazado/Cancelado`) de los últimos 7 días con opción configurable para ampliar o reducir esa ventana (y ordenadas de la más reciente a la más antigua), e incluir en `/reparto` las ventas de `"Transporte propio a planta Andreani"` cuyo `estadoEnvio` sea `"Pendiente de ingreso"` (estado asignado por el tracking de Andreani antes del despacho en planta), manteniendo excluido el método `"Andreani"` estándar (retiro en local).

## User Story
- Como: repartidor y administrador de SalesHub
- Quiero: ver debajo de las pendientes las entregas cerradas de los últimos 7 días (con opción de configurar más días) y que las ventas de `"Transporte propio a planta Andreani"` en estado `"Pendiente de ingreso"` aparezcan como pendientes en `/reparto`
- Para: consultar y corregir entregas recientes sin que desaparezcan al día siguiente y evitar que el tracking previo de Andreani oculte envíos que todavía debe llevar la camioneta a planta

## Use Case
**Actor:** Repartidor / Administrador en `/reparto`
**Goal:** Consultar y gestionar entregas pendientes (incluyendo planta Andreani en `"Pendiente de ingreso"`) y revisar el historial reciente de entregas cerradas con ventana de días configurable

### Main Flow
1. Al abrir `/reparto`, el panel carga `GET /api/reparto/ventas?dias=7` por defecto (o la última ventana configurada por el usuario en ese navegador).
2. El servidor devuelve siempre todas las entregas elegibles en estado efectivo `Pendiente` (sin límite de antigüedad), más las entregas cerradas (`Entregado` o `Rechazado/Cancelado`) gestionadas por reparto cuya fecha en zona `America/Argentina/Buenos_Aires` caiga dentro de la ventana de `dias` solicitada, ordenadas dentro de cerradas de más reciente a más antigua.
3. Si una venta tiene `metodoEnvio` igual a `"Transporte propio a planta Andreani"` (sin distinguir mayúsculas/acentos/espacios) y `estadoEnvio` igual a `"Pendiente"` o `"Pendiente de ingreso"`, el servidor la trata como elegible para reparto propio (`Pendiente`). Las ventas con método `"Andreani"` estándar siguen excluidas aunque estén en `"Pendiente"` o `"Pendiente de ingreso"`.
4. En la cabecera de `/reparto`, el usuario dispone de un selector accesible para cambiar la ventana de historial de cerradas (`Solo hoy`, `Últimos 7 días`, `Últimos 15 días`, `Últimos 30 días`, `Últimos 60 días`, `Últimos 90 días`, `Todas`).
5. Al cambiar la ventana, `/reparto` persiste la preferencia en `localStorage` y vuelve a consultar `GET /api/reparto/ventas?dias=...`, manteniendo el orden visual de `FEAT-ENTREGAS-006` (`Pendiente` arriba en naranja, `Entregado` colapsado en verde, `Rechazado/Cancelado` colapsado en rojo al final).

### Alternative Flows
- AF-01: un cliente llama a `GET /api/reparto/ventas` sin el parámetro `dias` -> el servidor mantiene el comportamiento retrocompatible de 1 día (solo hoy en `America/Argentina/Buenos_Aires`) para no romper integraciones ni pruebas previas.
- AF-02: un cliente envía un parámetro `dias` inválido (por ejemplo `dias=0`, `dias=-5`, `dias=abc`, `dias=500`) -> el servidor responde `400` con mensaje claro sin exponer datos.
- AF-03: el usuario elige `"Todas"` (`?dias=todos`) -> el servidor devuelve todas las entregas cerradas (`Entregado` o `Rechazado/Cancelado`) con `entregaActualizadaEn` de métodos de reparto no eliminadas, sin recorte de días.
- AF-04: el almacenamiento local (`localStorage`) contiene un valor corrupto o no disponible para la ventana de días -> `/reparto` cae de forma segura al valor por defecto de `7` días sin romper la vista.
- AF-05: una venta de `"Transporte propio a planta Andreani"` ya existente en `data/ventas.json` con `estadoEnvio: "Pendiente de ingreso"` y sin `entregaActualizadaEn` es consultada por `/api/reparto/ventas` o `/api/ventas` -> entra como `estadoEntrega: "Pendiente"` en ambas vistas; en cambio, una venta `"Andreani"` estándar con `"Pendiente de ingreso"` permanece excluida de `/reparto` y sin `estadoEntrega` inventado en `/api/ventas`.

## Business Rules
- BR-001: Una venta requiere reparto propio (`requiereRepartoPropio`) si y solo si: a) `metodoEnvio` normalizado es `"transporte propio"` con `estadoEnvio` vacío/omitido o `"pendiente"`, O b) `metodoEnvio` normalizado es `"transporte propio a planta andreani"` con `estadoEnvio` vacío/omitido, `"pendiente"` o `"pendiente de ingreso"`. El método `"Andreani"` estándar nunca entra a reparto propio.
- BR-002: `GET /api/reparto/ventas` acepta el query param opcional `dias`: un entero entre `1` y `365`, o `"todos"` (insensible a mayúsculas). Si se omite, equivale a `1` (retrocompatibilidad). Cualquier otro valor responde HTTP `400`.
- BR-003: El filtro de ventana `dias` en `GET /api/reparto/ventas` aplica únicamente a entregas cerradas (`estadoEntrega` distinto de `"Pendiente"` con `entregaActualizadaEn` válido), calculando días calendario completos en zona `America/Argentina/Buenos_Aires` (un valor numérico `N` incluye hoy y los `N - 1` días calendario previos; `"todos"` incluye cualquier fecha). Las entregas `Pendiente` aparecen siempre sin límite de antigüedad.
- BR-004: Dentro del resultado de `GET /api/reparto/ventas`, las entregas cerradas (`Entregado` y `Rechazado/Cancelado`) se devuelven ordenadas por `entregaActualizadaEn` descendente (más recientes primero), manteniendo intacta la proyección sin precios ni datos comerciales (`FEAT-ENTREGAS-001` BR-004).
- BR-005: La vista `/reparto` usa `7` días como ventana por defecto al cargar, expone un selector accesible de ventana de historial (`1`, `7`, `15`, `30`, `60`, `90`, `todos`), persiste la elección en `localStorage` bajo una clave dedicada y recarga la lista desde el servidor cuando cambia la selección.

## Acceptance Criteria
- AC-001: GIVEN una venta `"Transporte propio a planta Andreani"` con `estadoEnvio: "Pendiente de ingreso"` y otra venta `"Andreani"` estándar con `estadoEnvio: "Pendiente de ingreso"` WHEN se sincronizan y se consulta `GET /api/reparto/ventas` THEN la primera aparece en `/reparto` como `Pendiente` y la segunda no aparece.
- AC-002: GIVEN entregas marcadas `"Entregado"` hace 0 días (hoy), hace 4 días, hace 6 días y hace 10 días (en zona `America/Argentina/Buenos_Aires`) WHEN se consulta `GET /api/reparto/ventas?dias=7` THEN se incluyen las de 0, 4 y 6 días y se excluye la de 10 días; WHEN se consulta con `?dias=15` o `?dias=todos` THEN también se incluye la de 10 días.
- AC-003: GIVEN entregas cerradas hace 1 día y hace 5 días WHEN se consulta `GET /api/reparto/ventas` sin `dias` THEN se mantiene retrocompatibilidad (`dias=1`, ninguna de días previos); WHEN se consulta con `?dias=0`, `?dias=-2`, `?dias=abc` o `?dias=400` THEN responde HTTP `400`.
- AC-004: GIVEN múltiples entregas marcadas `"Entregado"` en fechas distintas dentro de la ventana WHEN el servidor responde `GET /api/reparto/ventas?dias=30` y `/reparto` las renderiza THEN aparecen debajo de las pendientes ordenadas de la más reciente a la más antigua.
- AC-005: GIVEN una venta `"Pendiente"` de hace 20 días y una `"Entregado"` de hace 20 días WHEN se consulta `GET /api/reparto/ventas?dias=7` THEN la `"Pendiente"` sigue apareciendo y la `"Entregado"` queda fuera de la ventana de 7 días.
- AC-006: GIVEN el componente `/reparto` renderizado en su estado inicial WHEN no hay preferencia previa en `localStorage` THEN selecciona `"Últimos 7 días"` por defecto, muestra el selector de historial con las opciones previstas (`1`, `7`, `15`, `30`, `60`, `90`, `todos`) y al cambiar la preferencia la persiste en `localStorage` y solicita el parámetro `dias` correspondiente.

## Technical Decisions
- En `server-ventas.js`:
  - `estadoEnvioEsPendiente(estadoEnvio, metodoEnvio)` acepta `"pendiente de ingreso"` cuando `normalizar(metodoEnvio).trim() === 'transporte propio a planta andreani'`.
  - Se agrega `parsearDiasReparto(params)` que valida `dias` (`1..365` o `'todos'`, default `1` cuando falta, `ErrorHttp(400, ...)` si es inválido).
  - `enListaReparto(venta, hoy, dias)` usa diferencia de días calendario en `America/Argentina/Buenos_Aires` vía fecha `YYYY-MM-DD` convertida a UTC medianoche (`0 <= diffDias < dias`, o sin límite para `'todos'`).
  - `GET /api/reparto/ventas` ordena los ítems cerrados (`entregaActualizadaEn` presente y `estadoEntrega !== 'Pendiente'`) por `Date.parse(entregaActualizadaEn)` descendente antes de proyectar con `vistaReparto`.
- En `src/services/entregasApi.ts`:
  - `RepartoHistoryDays = number | 'todos'`.
  - `fetchRepartoVentas(fetchImpl?: FetchLike, dias?: RepartoHistoryDays)` llama a `/api/reparto/ventas` si `dias === undefined` y a `/api/reparto/ventas?dias=${encodeURIComponent(String(dias))}` cuando se indica.
- En `src/components/entregas/entregasHelpers.ts` y `src/components/entregas/RepartoView.tsx`:
  - Se exportan `DEFAULT_REPARTO_HISTORY_DAYS = 7`, `REPARTO_HISTORY_OPTIONS`, `REPARTO_HISTORY_STORAGE_KEY`, `parseRepartoHistoryDays`, `loadRepartoHistoryDays`, `saveRepartoHistoryDays`.
  - `RepartoContent` recibe `historyDays?: RepartoHistoryDays` (default `7`) y `onHistoryDaysChange?: (days: RepartoHistoryDays) => void` para renderizar el selector accesible y ajustar el texto del estado vacío.

## Entities Affected
- `server-ventas.js`: `estadoEnvioEsPendiente`, `requiereRepartoPropio`, `parsearDiasReparto`, `enListaReparto`, handler `GET /api/reparto/ventas`.
- `src/services/entregasApi.ts`: `RepartoHistoryDays`, `fetchRepartoVentas`.
- `src/components/entregas/entregasHelpers.ts`: constantes y helpers de preferencia de ventana de historial.
- `src/components/entregas/RepartoView.tsx`: selector configurable de días, persistencia en `localStorage`, recarga automática al cambiar días.
- `src/__tests__/featEntregas007.test.tsx`: suite completa para Main Flow, AF-01..AF-05, BR-001..BR-005 y AC-001..AC-006.

## Ambiguity Log
- [x] Inclusión de `"Andreani"` estándar en `/reparto`. Resuelta por el humano en el chat (2026-12-21): `"Andreani"` se retira del local con estado `"Enviado"` y seguimiento propio, por lo que queda excluido de `/reparto`; solo `"Transporte propio a planta Andreani"` va en la camioneta a planta y debe contemplar `"Pendiente"` y `"Pendiente de ingreso"`.
- [x] Ventana de historial de entregadas y canceladas en `/reparto`. Resuelta por el humano en el chat (2026-12-21): mostrar por defecto los últimos 7 días y permitir configurar más días desde la interfaz.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-007-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-007-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-007-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-007-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-007-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-007-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-007-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-007-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-007-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-007-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-007-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-007-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-007-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-007-br005 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-007-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-007-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-007-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-007-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-007-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-007-ac006 | tester | ✅
