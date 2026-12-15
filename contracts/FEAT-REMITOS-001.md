# CONTRACT: Remitos parciales y control de entrega pendiente
# ID: FEAT-REMITOS-001
# Status: APPROVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo
# Approved-At: 2026-12-15T15:01:31.064Z
# Approved-Hash: 152e70a12c83
# Approved-Hash-Format: 2

## Intent
Los pedidos grandes llegan por partes y se entregan al cliente a medida que llega la mercadería.
Hoy el remito es uno solo por venta y siempre lista todo. Se agrega la posibilidad de emitir
**remitos parciales** (cantidades por producto), llevar por cada venta lo pedido, lo remitado y lo
pendiente, y avisar en la cabecera cuántas ventas tienen mercadería sin entregar, igual que
Encargos y Cobros.

## User Story
- Como: operador de ventas
- Quiero: emitir remitos con solo una parte de las cantidades vendidas y ver qué falta entregar
- Para: controlar lo entregado contra lo pendiente en pedidos que llegan por partes

## Use Case
**Actor:** Operador / Administrador con acceso a `ventas`
**Goal:** entregar un pedido en varias tandas sin perder el control de lo que falta.

### Main Flow
1. Desde una venta (grilla o remito) el usuario elige "Nuevo remito parcial".
2. El modal muestra cada producto con cantidad vendida, ya remitida y pendiente, y un campo
   "a remitir ahora" (por defecto 0; botón "Remitir todo lo pendiente").
3. Al confirmar se guarda el remito (número correlativo global, fecha, ítems, nota opcional, usuario)
   dentro de la venta; la venta pasa a estar bajo control de entrega.
4. El remito se imprime/descarga en PDF con **solo** las cantidades de esa tanda, y una
   columna/resumen de pedido, remitido acumulado y pendiente.
5. La cabecera muestra el botón "Entregas" con la cantidad de ventas con unidades pendientes.
6. El botón abre un listado (ventas con unidades pedidas / remitidas / pendientes, con detalle por producto y sus remitos).
7. Al completarse el 100 % de las unidades, la venta sale del aviso y su estado de envío pasa a "Entregado" sola.

### Alternative Flows
- AF-01 (Venta sin remitos): las ventas existentes y las de entrega única no cambian ni cuentan en el aviso hasta emitir su primer remito parcial; el remito completo actual sigue disponible.
- AF-02 (Anulación): ADMIN/OPERADOR anulan un remito con motivo; queda visible como anulado y sus unidades vuelven a pendientes.
- AF-03 (Exceso): no se acepta remitir más que lo pendiente de un producto.
- AF-04 (Edición de la venta): no se puede bajar la cantidad de un producto por debajo de lo ya remitido, ni eliminar una venta con remitos vigentes.
- AF-05 (Sin pendientes): el listado muestra estado vacío explícito.

## Business Rules
- BR-001: Pendiente de un producto = cantidad vendida − suma de lo remitido en remitos no anulados; nunca negativo.
- BR-002: Un remito debe tener al menos una unidad y ninguna cantidad mayor a su pendiente.
- BR-003: El número de remito es correlativo global (R0001-NNNNNNNN), nunca se reutiliza, ni tras anular o eliminar.
- BR-004: Una venta entra al aviso solo si tiene al menos un remito vigente y unidades pendientes > 0.
- BR-005: Los remitos anulados se conservan con motivo, usuario y momento; no cuentan en lo remitido.
- BR-006: Emitir y anular remitos exige permiso de escritura sobre `ventas`; el aviso y el listado, lectura.
- BR-007: Al llegar a 0 pendientes la venta pasa a estado de envío "Entregado"; si se anula un remito y vuelve a haber pendientes, regresa a su estado anterior.

## Acceptance Criteria
- AC-001: GIVEN venta de 10 unidades WHEN emito remito de 4 THEN pendiente = 6, el remito imprime 4 y el botón de cabecera cuenta esa venta.
- AC-002: GIVEN pendiente 6 WHEN intento remitir 7 THEN se rechaza con mensaje y no se guarda nada.
- AC-003: GIVEN dos remitos emitidos WHEN veo sus números THEN son consecutivos globales y no se repiten tras anular uno.
- AC-004: GIVEN un remito vigente WHEN lo anulo con motivo THEN sus unidades vuelven a pendientes y el remito queda visible como anulado.
- AC-005: GIVEN remitos que suman el total WHEN guardo THEN la venta sale del aviso y queda "Entregado".
- AC-006: GIVEN una venta sin remitos parciales WHEN miro la cabecera THEN no cuenta en el aviso.
- AC-007: GIVEN una venta con remitos vigentes WHEN intento bajar la cantidad bajo lo remitido o eliminarla THEN se bloquea.
- AC-008: GIVEN `npm test` WHEN corre THEN hay pruebas de cálculo de pendientes, validación, numeración, anulación y conteo del aviso.

## Entities Affected
- `Sale` (`src/types.ts`): `remitos?: SaleRemito[]` (id, número, fecha, ítems {productoId, cantidad}, nota, creadoPor, anulado {motivo, por, en}).
- `src/utils/remitosParciales.ts` (nuevo): funciones puras de pendiente, validación, numeración y conteo.
- `src/components/RemitoModal.tsx`, nuevo `RemitoParcialModal`, nuevo listado `EntregasPendientesModal`.
- `src/components/Header.tsx`, `src/App.tsx`: botón "Entregas" con contador.
- Backup: el campo viaja con la venta; el contador global se persiste con la configuración.

## Inferred Assumptions
- [x] AS-01: Los remitos viven solo en la app principal; el servidor de entregas los guarda dentro de la venta, pero la vista de reparto no cambia.
- [x] AS-02: El contador global se guarda aparte y vale max(contador, mayor número existente)+1, para no repetir aunque se borre una venta.
- [x] AS-03: Los remitos solo se emiten sobre cantidades de productos de la venta; no hay stock ni precios en el remito.
- [x] AS-04: El remito completo actual (sin partes) sigue funcionando igual para ventas sin control de entrega.
- [x] AS-05: Al cerrar automáticamente la venta se guarda su estado de envío anterior; si se anula un remito y reaparecen pendientes, se restaura ese estado.

## Ambiguity Log
- [x] ¿Qué ventas cuentan en el aviso? → Solo las que tienen remito parcial vigente (decisión humana, chat).
- [x] ¿Numeración? → Correlativo global (decisión humana, chat).
- [x] ¿Qué muestra el aviso? → Cantidad de ventas con entrega pendiente (decisión humana, chat).
- [x] ¿Anulación y cierre? → Anular con motivo; cierre automático (decisión humana, chat).

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-REMITOS-001-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-REMITOS-001-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-REMITOS-001-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-REMITOS-001-main | verifier | ✅
# BR-001 | functional | unit-test:FEAT-REMITOS-001-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-REMITOS-001-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-REMITOS-001-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-REMITOS-001-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-REMITOS-001-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-REMITOS-001-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-REMITOS-001-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-REMITOS-001-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-REMITOS-001-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-REMITOS-001-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-REMITOS-001-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-REMITOS-001-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-REMITOS-001-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-REMITOS-001-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-REMITOS-001-ac008 | tester | ✅