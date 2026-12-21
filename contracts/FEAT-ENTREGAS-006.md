# CONTRACT: Orden y diseño por estado en /reparto y sincronización de vuelta de entregas a toda la app
# ID: FEAT-ENTREGAS-006
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-21T13:52:29.163Z
# Approved-Hash: c8081c852fa1
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001
- FEAT-ENTREGAS-002
- FEAT-ENTREGAS-003
- FEAT-ENTREGAS-005

## Intent
Mejorar la usabilidad de `/reparto` (ordenando por estado, diferenciando visualmente pendientes, entregadas colapsables en un renglón con fecha de entrega y rechazadas al final con fondo rojo claro legible) y asegurar que todo cambio de estado registrado en `/reparto` se refleje automáticamente tanto en `/vista-entregas` como en la planilla principal de SalesHub (`/`).

## User Story
- Como: repartidor y operador de SalesHub
- Quiero: ver `/reparto` ordenado por estado con filas colapsables diferenciadas por color y que cada entrega marcada se actualice en el resto de las vistas de la app
- Para: operar rápido lo pendiente sin ruido visual y tener el estado de envío al día en toda la aplicación sin doble carga

## Use Case
**Actor:** Repartidor / Administrador en `/reparto`, Administrador / Operador en `/vista-entregas`, Operador / Administrador en la app principal (`/`)
**Goal:** Gestionar entregas en `/reparto` con prioridad visual clara y propagar cada cambio de estado al resto de las vistas de SalesHub

### Main Flow
1. Al abrir `/reparto`, la lista se ordena por defecto por estado: primero `Pendiente`, luego `Entregado` y al final `Rechazado/Cancelado`.
2. Las ventas `Pendiente` se muestran desplegadas con fondo naranja suave; las `Entregado` con fondo verde suave colapsadas en un solo renglón desplegable; las `Rechazado/Cancelado` al final con fondo rojo claro legible colapsadas en un solo renglón desplegable.
3. En cada renglón colapsado (`Entregado` o `Rechazado/Cancelado`) se muestra a simple vista el ícono de estado a la izquierda, el Nº de venta, el cliente, el nombre del producto (o `"Varios"` si tiene más de 1) y la fecha de entrega (`DD/MM/YYYY`, sin hora).
4. Al desplegar un renglón colapsado, se muestran todos los datos operativos de la entrega y los controles para corregir estado u observaciones.
5. Cuando el repartidor cambia el estado en `/reparto`, el servidor guarda la marca (`estadoEntrega`, `observaciones`, `entregaActualizadaEn`, `entregaPor`).
6. En `/vista-entregas`, el usuario puede refrescar al instante con botón `"Actualizar"` y además la vista se actualiza automáticamente al recuperar foco/visibilidad.
7. En la app principal (`/`), al sincronizar, al abrir o al volver a la pestaña, SalesHub consulta los estados de entrega del servidor (`GET /api/ventas/entregas`) y actualiza `estadoEnvio` y los campos de entrega locales sin disparar bucles de re-subida.

### Alternative Flows
- AF-01: una venta de `"Transporte propio a planta Andreani"` se marca como `"Entregado"` en `/reparto` -> al volver a la app principal (`/`), su `estadoEnvio` pasa a `"Enviado"` (no `"Entregado"`), preservando activo el seguimiento automático de Andreani hasta la entrega final al cliente.
- AF-02: una venta marcada como `"Rechazado/Cancelado"` en `/reparto` se sincroniza de vuelta a la app principal (`/`) -> su `estadoEnvio` pasa a `"No entregado"` y se conservan las `observaciones` del repartidor.
- AF-03: el repartidor corrige una entrega y la devuelve de `"Entregado"` o `"Rechazado/Cancelado"` a `"Pendiente"` -> la venta vuelve al bloque naranja superior en `/reparto` y en la app principal su `estadoEnvio` vuelve a `"Pendiente"`.
- AF-04: una venta en `/reparto` no tiene productos cargados o tiene más de 1 producto -> el resumen compacto muestra `"Sin productos"` si tiene 0, el nombre exacto del producto si tiene 1, o `"Varios"` si tiene más de 1.
- AF-05: la app principal intenta consultar `GET /api/ventas/entregas` sin conexión o con sesión vencida -> mantiene el trabajo local sin errores bloqueantes y marca el estado de sincronización correspondiente (`pendiente` o `requiere ingreso`), aplicando los cambios apenas se restablezca la conexión o sesión.

## Business Rules
- BR-001: El orden por defecto en `/reparto` agrupa estrictamente en tres bloques: 1) `Pendiente`, 2) `Entregado`, 3) `Rechazado/Cancelado`, preservando dentro de cada bloque el orden estable recibido del servidor.
- BR-002: En `/reparto`, las entregas `Pendiente` usan fondo naranja suave; las `Entregado` usan fondo verde suave y arrancan colapsadas en un solo renglón desplegable; las `Rechazado/Cancelado` van al final con fondo rojo claro legible y arrancan colapsadas en un solo renglón desplegable.
- BR-003: Todo renglón colapsado en `/reparto` muestra a simple vista: ícono de estado a la izquierda, Nº de venta (`id`), cliente, producto (nombre si hay 1, `"Varios"` si hay >1) y fecha de entrega formateada (`DD/MM/YYYY` en zona `America/Argentina/Buenos_Aires`, sin exponer hora ni el timestamp ISO crudo `entregaActualizadaEn` ni datos comerciales). Al desplegarlo muestra todos los datos completos y los controles de edición.
- BR-004: El servidor expone `GET /api/ventas/entregas` (solo `ADMIN` y `OPERADOR`, `401` sin sesión, `403` para `REPARTO`) devolviendo la lista compacta de marcas registradas por reparto (`uid`, `estadoEntrega`, `observaciones`, `entregaActualizadaEn`, `entregaPor`) para ventas no eliminadas con `entregaActualizadaEn` presente.
- BR-005: Al aplicar marcas del servidor en la app principal (`/`), el mapeo a `estadoEnvio` es determinístico: `Entregado` + `"Transporte propio"` -> `"Entregado"`; `Entregado` + `"Transporte propio a planta Andreani"` -> `"Enviado"`; `Rechazado/Cancelado` -> `"No entregado"`; `Pendiente` -> `"Pendiente"`. Solo se actualiza la venta local cuando la marca del servidor es más nueva que la última aplicada (`entregaActualizadaEn`) o difiere de los campos locales, sin disparar una nueva subida innecesaria.
- BR-006: La app principal consulta `GET /api/ventas/entregas` cuando está conectada: al sincronizar/abrir, al recuperar visibilidad la pestaña (`visibilitychange`) y al pulsar reintentar/actualizar en el indicador de cabecera; el cambio se persiste en `localStorage` y se refleja de inmediato en la planilla.
- BR-007: `/vista-entregas` incluye un botón accesible `"Actualizar"` (respetando la restricción de solo lectura sin `<select>` ni controles de edición) y refresca automáticamente la vista activa (mes o búsqueda) al recuperar visibilidad la pestaña.

## Acceptance Criteria
- AC-001: GIVEN `/reparto` con ventas en los tres estados mezclados (`Entregado`, `Rechazado/Cancelado`, `Pendiente`) WHEN se renderiza la lista THEN aparecen primero `Pendiente`, luego `Entregado` y al final `Rechazado/Cancelado`.
- AC-002: GIVEN `/reparto` con una venta `Pendiente`, una `Entregado` y una `Rechazado/Cancelado` WHEN se renderiza en estado inicial THEN la `Pendiente` muestra fondo naranja suave y detalle completo, la `Entregado` muestra fondo verde suave en un renglón colapsado, y la `Rechazado/Cancelado` aparece al final con fondo rojo claro legible en un renglón colapsado.
- AC-003: GIVEN una entrega marcada como `Entregado` con 1 producto y otra con 2 productos WHEN se renderizan colapsadas en `/reparto` THEN muestran ícono de entregado a la izquierda, Nº de venta, cliente, el nombre del producto (para 1) o `"Varios"` (para >1) y la fecha `DD/MM/YYYY` sin hora ni precios, y al expandirse muestran el detalle completo y los controles de corrección.
- AC-004: GIVEN un servidor con ventas marcadas por reparto WHEN un `ADMIN` u `OPERADOR` consulta `GET /api/ventas/entregas` THEN recibe únicamente ventas no eliminadas con `entregaActualizadaEn`, mientras que sin sesión responde `401` y con rol `REPARTO` responde `403`.
- AC-005: GIVEN una venta de `"Transporte propio"` y otra de `"Transporte propio a planta Andreani"` marcadas `"Entregado"` en `/reparto` WHEN la app principal sincroniza desde el servidor THEN la primera actualiza su `estadoEnvio` local a `"Entregado"` y la segunda a `"Enviado"`.
- AC-006: GIVEN una venta marcada `"Rechazado/Cancelado"` con observación en `/reparto` y luego corregida a `"Pendiente"` WHEN la app principal sincroniza en cada paso THEN primero pasa a `estadoEnvio: "No entregado"` con la observación y luego vuelve a `estadoEnvio: "Pendiente"`.
- AC-007: GIVEN una app principal conectada que recibe actualizaciones desde `GET /api/ventas/entregas` WHEN las aplica sobre las ventas locales THEN actualiza el estado local sin provocar un bucle infinito de `PUT /api/ventas/sync` y ante `401` o fallo de red degrada limpiamente a `requiere ingreso` o `pendiente`.
- AC-008: GIVEN `/vista-entregas` montada WHEN se renderiza THEN incluye el botón `"Actualizar"` manteniendo solo lectura (sin `<select>` ni botones de edición) y recarga los datos vigentes al actualizarse o recuperar visibilidad.

## Technical Decisions
- En `entregasHelpers.ts`, `projectRepartoDisplayItem` agrega `fechaEntrega: string | null` (solo fecha `DD/MM/YYYY` formateada en `America/Argentina/Buenos_Aires` cuando existe `entregaActualizadaEn`) y `productoResumen: string`, manteniendo `entregaActualizadaEn` ausente del objeto proyectado para preservar la privacidad de horario y la compatibilidad con `FEAT-ENTREGAS-002` BR-003.
- El ordenamiento de `/reparto` se implementa en una función pura `sortRepartoDisplayItems(items)` y el resumen de producto en `formatRepartoProductSummary(productos)`.
- En `RepartoView.tsx`, el estado de expansión (`expandedUids`) controla qué ítems colapsables (`Entregado` y `Rechazado/Cancelado`) están abiertos; para testing SSR (`renderToStaticMarkup`), `RepartoContentProps` acepta `expandedUids?: Record<string, boolean>` opcional y `onToggleExpand?: (uid: string) => void`.
- En `server-ventas.js`, `GET /api/ventas/entregas` se agrega junto a `GET /api/ventas` con los mismos roles (`ADMIN`, `OPERADOR`).
- En `ventasSyncService.ts` y `useVentasSync.ts`, `fetchServerDeliveryUpdates` + `applyServerDeliveryUpdates(sales, updates)` devuelven `{ sales, changedCount }`; cuando `changedCount > 0`, `useVentasSync` invoca un callback `onApplyDeliveryUpdates(updatedSales)` que actualiza el estado y `localStorage` en `App.tsx` / `useSalesState.ts` sin disparar `notifySalesChanged`.
- En `useVentasSync.ts`, además de ejecutar el pull de entregas tras cada sync y al abrir la app, se escucha `document.visibilitychange` (al volver a `visible`) y `window.focus` (con throttle mínimo) para refrescar cambios hechos en `/reparto` en otra pestaña o dispositivo.

## Entities Affected
- `server-ventas.js`: nuevo endpoint `GET /api/ventas/entregas`.
- `src/components/entregas/entregasHelpers.ts`: `formatDeliveryDateOnly`, `formatRepartoProductSummary`, `sortRepartoDisplayItems`, `fechaEntrega` y `productoResumen` en `RepartoDisplayItem`.
- `src/components/entregas/RepartoView.tsx`: ordenamiento por estado, fondos diferenciados (naranja suave / verde suave / rojo claro legible) y renglón colapsable/desplegable en móvil y escritorio.
- `src/components/entregas/VistaEntregasView.tsx`: botón `"Actualizar"` y refresco automático al recuperar visibilidad.
- `src/services/ventasSyncService.ts`, `src/hooks/useVentasSync.ts`, `src/hooks/useSalesState.ts`, `src/App.tsx`, `src/components/VentasSyncIndicator.tsx`: pull de entregas del servidor y aplicación limpia a `Sale` local (`estadoEnvio` + campos de entrega).

## Inferred Assumptions
- [x] Si una venta de `"Transporte propio a planta Andreani"` ya tiene tracking de Andreani que avanza luego a `"Entregado"`, la lógica de `applyServerDeliveryUpdates` solo aplica cambios cuando `entregaActualizadaEn` del servidor es más reciente que la última ya aplicada en la venta local, evitando pisar actualizaciones posteriores del seguimiento de Andreani.

## Ambiguity Log
- [x] Mapeo de `Entregado` en `/reparto` hacia SalesHub para envío híbrido. Resuelta por el humano en el chat (2026-12-21): `"Transporte propio"` pasa a `"Entregado"` y `"Transporte propio a planta Andreani"` pasa a `"Enviado"` para mantener activo el tracking de Andreani.
- [x] Ubicación y estilo de `"Rechazado/Cancelado"` en `/reparto`. Resuelta por el humano en el chat (2026-12-21): al final de la lista, con fondo rojo claro legible (colapsadas en un renglón desplegable igual que las entregadas).
- [x] Cierre de entregas pendientes anteriores al 15/12/2026. Resuelta por el humano en el chat (2026-12-21): marcadas como `"Entregado"` en `data/ventas.json` con fecha `14/12/2026` (`V-2026-00125`, `V-2026-00134`, `V-2026-00217`).

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-006-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-006-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-006-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-006-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-006-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-006-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-006-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-006-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-006-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-006-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-006-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-006-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-006-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-006-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-006-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-006-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-006-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-006-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-006-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-006-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-006-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-006-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-006-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-006-ac008 | tester | ✅
