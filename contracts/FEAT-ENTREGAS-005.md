# CONTRACT: Filtro por estado de entrega, exclusión de ventas ya entregadas y envío híbrido a planta Andreani
# ID: FEAT-ENTREGAS-005
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-19T15:55:53.301Z
# Approved-Hash: 17ac8506df97
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001
- FEAT-ENTREGAS-002

## Intent
Refinar el circuito de entregas para que solo las ventas pendientes de reparto propio (a domicilio o a planta Andreani) generen entregas pendientes, evitando mostrar como pendientes las ventas ya cargadas como entregadas o sin reparto, sumando filtro por estado de entrega en `/vista-entregas` y distintivo visual en `/reparto` para envíos a planta Andreani.

## User Story
- Como: administrador y repartidor de SalesHub
- Quiero: que las vistas de entregas distingan ventas ya entregadas o sin reparto, incluyan envíos híbridos a planta Andreani y permitan filtrar por estado de entrega
- Para: gestionar solo los envíos realmente pendientes de camioneta propia sin ruido de ventas entregadas en el local

## Use Case
**Actor:** Administrador / Operador en `/vista-entregas`, Repartidor / Administrador en `/reparto`, Servidor de ventas al sincronizar desde SalesHub
**Goal:** Ver y gestionar únicamente entregas reales de reparto propio (domicilio y planta Andreani) y filtrar ventas por estado de entrega en administración

### Main Flow
1. SalesHub sincroniza ventas con el servidor mediante `PUT /api/ventas/sync`.
2. El servidor determina si cada venta requiere reparto propio: método `"Transporte propio"` o `"Transporte propio a planta Andreani"` con `estadoEnvio` igual a `"Pendiente"`.
3. Si la venta requiere reparto propio y nunca fue gestionada por reparto, el servidor la inicializa con `estadoEntrega = "Pendiente"`.
4. Si la venta fue cargada como entregada (o cualquier `estadoEnvio` distinto de `"Pendiente"`) o usa otro método de envío y nunca fue gestionada por reparto, el servidor no le asigna `estadoEntrega`.
5. Al abrir `/reparto`, el repartidor ve únicamente las ventas de `"Transporte propio"` y `"Transporte propio a planta Andreani"` con entrega pendiente o marcadas hoy; las de planta Andreani muestran la etiqueta visual `"A planta Andreani"`.
6. El repartidor marca cada entrega como `"Pendiente"`, `"Entregado"` o `"Rechazado/Cancelado"` igual que en reparto común.
7. Al abrir `/vista-entregas`, el usuario ve las ventas del mes sin mostrar `"Pendiente"` en las ventas sin reparto (muestra `"Entregado en local / sin reparto"` o `"Sin reparto"`) y puede filtrar por estado de entrega (`Todos`, `Pendiente`, `Entregado`, `Rechazado/Cancelado`, `Sin entrega`).

### Alternative Flows
- AF-01: una venta de `"Transporte propio"` o `"Transporte propio a planta Andreani"` ya existía en `data/ventas.json` con `estadoEntrega = "Pendiente"` sin haber sido marcada nunca por reparto (`entregaActualizadaEn` ausente), pero su `estadoEnvio` en SalesHub es distinto de `"Pendiente"` (p. ej. `"Entregado"`) -> no aparece en `/reparto` y en `/vista-entregas` se muestra sin entrega pendiente, incluso antes de una nueva sincronización.
- AF-02: una venta de reparto propio fue marcada por el repartidor (`entregaActualizadaEn` presente) y luego SalesHub vuelve a sincronizarla -> el servidor conserva intactos `estadoEntrega`, `observaciones`, `entregaActualizadaEn` y `entregaPor`; si fue marcada hoy (hora de Buenos Aires), sigue visible hoy en `/reparto`.
- AF-03: una venta inicialmente cargada en SalesHub como `"Pendiente"` con `"Transporte propio"` pasa en SalesHub a `"Entregado"` antes de que reparto la marque -> al sincronizarse, deja de figurar como pendiente en `/reparto` y en `/vista-entregas` deja de mostrar `"Pendiente"`.
- AF-04: el usuario aplica un filtro de estado de entrega en `/vista-entregas` que no tiene coincidencias en el mes o búsqueda activa -> la vista muestra un aviso claro de ausencia de resultados para ese filtro y un botón para volver a `"Todos"`, conservando el acumulado total del período.
- AF-05: el repartidor intenta marcar una venta de `"Transporte propio a planta Andreani"` como `"Rechazado/Cancelado"` sin observaciones -> rige la misma validación que en reparto común y se exige ingresar una observación antes de enviar.

## Business Rules
- BR-001: Los métodos elegibles para reparto propio son exactamente `"Transporte propio"` y `"Transporte propio a planta Andreani"` (comparados sin distinguir mayúsculas, minúsculas, tildes ni espacios laterales); ningún otro método (incluido `"Andreani"` común o `"Retiro en Local"`) entra en `/reparto`.
- BR-002: Una venta solo genera `estadoEntrega = "Pendiente"` si usa un método elegible de reparto propio y su `estadoEnvio` de SalesHub es `"Pendiente"` (o viene omitido para retrocompatibilidad); si `estadoEnvio` es `"Entregado"`, `"Enviado"`, `"En camino"`, `"Listo para retirar"`, `"No entregado"`, `"No Requiere"` u otro valor distinto de `"Pendiente"`, no genera registro de entrega pendiente.
- BR-003: Si reparto ya registró una marca en una venta (`entregaActualizadaEn` presente), ninguna sincronización posterior modifica ni borra `estadoEntrega`, `observaciones`, `entregaActualizadaEn` ni `entregaPor`.
- BR-004: `GET /api/reparto/ventas` devuelve únicamente ventas no eliminadas de métodos elegibles de reparto propio que tengan entrega pendiente efectiva (BR-001 y BR-002) o que hayan sido marcadas por reparto en el día actual (hora de Buenos Aires).
- BR-005: En `GET /api/ventas` y `/vista-entregas`, una venta sin gestión de reparto que no cumple BR-001 y BR-002 se expone sin `estadoEntrega` y se muestra como `"Entregado en local / sin reparto"` (si su `estadoEnvio` es `"Entregado"`) o `"Sin reparto"` (en otros estados), nunca con etiqueta `"Pendiente"`.
- BR-006: `/vista-entregas` ofrece un filtro de estado de entrega con las opciones `Todos`, `Pendiente`, `Entregado`, `Rechazado/Cancelado` y `Sin entrega`, aplicable tanto a la vista mensual como a la búsqueda por cliente; la facturación acumulada del período (`data-total`) refleja siempre el total de las ventas cargadas del mes/búsqueda, indicando además la cantidad filtrada cuando hay filtro activo.
- BR-007: `/reparto` muestra una etiqueta visual `"A planta Andreani"` en toda tarjeta y fila cuyo `metodoEnvio` sea `"Transporte propio a planta Andreani"`, manteniendo los mismos estados (`Pendiente`, `Entregado`, `Rechazado/Cancelado`) y la misma proyección sin datos comerciales de `FEAT-ENTREGAS-002`.

## Acceptance Criteria
- AC-001: GIVEN una venta sincronizada con `metodoEnvio: "Transporte propio"` y `estadoEnvio: "Entregado"` (sin marca previa de reparto) WHEN se consulta `GET /api/reparto/ventas` y `GET /api/ventas` THEN no aparece en `/api/reparto/ventas` y en `/api/ventas` no tiene `estadoEntrega: "Pendiente"`.
- AC-002: GIVEN una venta sincronizada con `metodoEnvio: "Retiro en Local"` y `estadoEnvio: "Pendiente"` WHEN se consulta `GET /api/reparto/ventas` y `GET /api/ventas` THEN no aparece en `/api/reparto/ventas` y en `/api/ventas` llega sin `estadoEntrega`.
- AC-003: GIVEN una venta sincronizada con `metodoEnvio: "Transporte propio a planta Andreani"` y `estadoEnvio: "Pendiente"` WHEN se consulta `GET /api/reparto/ventas` THEN aparece en el listado con `estadoEntrega: "Pendiente"` y se puede actualizar mediante `PATCH /api/reparto/ventas/:uid`.
- AC-004: GIVEN una venta sincronizada con `metodoEnvio: "Andreani"` común y `estadoEnvio: "Pendiente"` WHEN se consulta `GET /api/reparto/ventas` THEN no aparece en `/api/reparto/ventas`.
- AC-005: GIVEN un archivo `data/ventas.json` preexistente con ventas marcadas con `estadoEntrega: "Pendiente"` pero sin `entregaActualizadaEn` y con `estadoEnvio: "Entregado"` WHEN se consultan `/api/reparto/ventas` y `/api/ventas` THEN esas ventas no aparecen en `/api/reparto/ventas` y se devuelven sin `estadoEntrega` en `/api/ventas`.
- AC-006: GIVEN una venta de reparto propio ya marcada hoy por reparto como `"Entregado"` WHEN SalesHub vuelve a sincronizarla con `estadoEnvio: "Entregado"` THEN conserva `estadoEntrega: "Entregado"`, `entregaPor` y `entregaActualizadaEn`, y sigue visible hoy en `/api/reparto/ventas`.
- AC-007: GIVEN `/vista-entregas` con ventas en distintos estados (Pendiente, Entregado, Rechazado/Cancelado y sin reparto) WHEN el usuario selecciona cada opción del filtro de estado de entrega THEN solo se listan las ventas que coinciden con el filtro y las ventas sin reparto nunca muestran el badge `"Pendiente"`.
- AC-008: GIVEN `/reparto` con una venta de `"Transporte propio"` y otra de `"Transporte propio a planta Andreani"` WHEN se renderiza la vista móvil y de escritorio THEN solo la venta de planta Andreani muestra la etiqueta visual `"A planta Andreani"`, manteniendo ocultos precios, totales, pagos y saldo.

## Technical Decisions
- El emparejamiento de métodos de reparto normaliza diacríticos, mayúsculas y espacios laterales (`transporte propio` y `transporte propio a planta andreani`).
- El seguimiento automático de Andreani en `SpreadsheetGrid.tsx` ya utiliza `metodoEnvio.toLowerCase().includes('andreani')`, por lo que `"Transporte propio a planta Andreani"` mantiene compatibilidad automática con el tracking si la venta tiene `numeroSeguimiento`.
- No se modifican las reglas de autenticación ni los roles de `FEAT-ENTREGAS-001` y `FEAT-ENTREGAS-004`.
- En `VistaEntregasView.tsx` el filtrado por estado de entrega es en cliente sobre el conjunto cargado (mes o búsqueda), evitando romper la validación estricta de un solo parámetro (`mes` o `cliente`) en `GET /api/ventas`.
- En `RepartoView.tsx` y `entregasHelpers.ts`, la proyección defensiva `projectRepartoDisplayItem` conserva `metodoEnvio` únicamente para identificar si corresponde mostrar la etiqueta `"A planta Andreani"`.

## Entities Affected
- `server-ventas.js`: `combinarVenta`, `enListaReparto`, proyección de `GET /api/ventas` y `CAMPOS_REPARTO` (incluye `metodoEnvio` para distinguir destino en `/reparto`).
- `src/services/entregasApi.ts` y `src/components/entregas/entregasHelpers.ts`: helpers de clasificación de estado de entrega efectivo, filtrado y detección de envío a planta Andreani.
- `src/components/entregas/VistaEntregasView.tsx`: etiqueta neutra para ventas sin reparto y control de filtro por estado de entrega.
- `src/components/entregas/RepartoView.tsx`: etiqueta visual `"A planta Andreani"` en tarjetas móviles y filas de escritorio.

## Inferred Assumptions
- [x] Si una venta de reparto propio no trae el campo `estadoEnvio` en payloads sintéticos o legados (como fixtures previos de `FEAT-ENTREGAS-001`), se trata como pendiente para mantener retrocompatibilidad con el contrato base.

## Ambiguity Log
- [x] Métodos de reparto elegibles. Resuelta por el humano en el chat (2026-12-19): solo `"Transporte propio"` y `"Transporte propio a planta Andreani"` cuando en SalesHub tienen `estadoEnvio = "Pendiente"`.
- [x] Ventas ya entregadas o sin reparto. Resuelta por el humano en el chat (2026-12-19): no generar entrega pendiente; no aparecen en `/reparto` y en `/vista-entregas` muestran `"Entregado en local / sin reparto"` (o `"Sin reparto"`), nunca `"Pendiente"`.
- [x] Alcance de filtros. Resuelta por el humano en el chat (2026-12-19): filtro por Estado de entrega en `/vista-entregas` (`Todos`, `Pendiente`, `Entregado`, `Rechazado/Cancelado`, `Sin entrega`).
- [x] Marcación en `/reparto` para planta Andreani. Resuelta por el humano en el chat (2026-12-19): mismos estados que reparto común (`Pendiente`, `Entregado`, `Rechazado/Cancelado`) con etiqueta visual `"A planta Andreani"`.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-005-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-005-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-005-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-005-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-005-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-005-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-005-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-005-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-005-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-005-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-005-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-005-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-005-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-005-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-005-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-005-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-005-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-005-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-005-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-005-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-005-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-005-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-005-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-005-ac008 | tester | ✅
