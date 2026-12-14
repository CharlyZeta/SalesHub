# CONTRACT: Ver los productos de una factura desde Cobros pendientes
# ID: FEAT-COBROS-ITEMS-001
# Status: APPROVED
# Mode: LOOP
# Gate-Mode: EXPRESS

## Intent
Mostrar los productos incluidos en la venta sin salir de Cobros pendientes.

## User Story
- Como operador, quiero consultar los productos pasando el puntero o enfocando el número de factura para identificar la venta antes de cobrar.

## Use Case

### Main Flow

1. Abrir Cobros pendientes.
2. Pasar el puntero por el número de factura o alcanzarlo con Tab.
3. Leer la etiqueta flotante y cerrar con Escape o al salir del área de consulta.

### Alternative Flows

- AF-01: La venta no tiene ítems; se muestra «Sin productos registrados».

## Business Rules
- BR-001: Mostrar nombres y cantidades de los productos registrados en esa venta, usando sus datos históricos, no el catálogo actual.
- BR-002: Para ventas sin productos disponibles, indicar «Sin productos registrados». Mantener el identificador alternativo actual cuando no hay número de factura.
- BR-003: La etiqueta no altera cobros, saldos ni exportaciones. Debe estar disponible con teclado y no quedar recortada por la tabla.

## Acceptance Criteria
- AC-001: Una factura de uno o varios productos muestra los nombres y cantidades de esa venta y no de otra fila.
- AC-002: El puntero y Tab permiten consultar la etiqueta; Escape la cierra sin cerrar el listado.
- AC-003: La etiqueta es legible cerca de los bordes de la tabla y en modo claro/oscuro.
- AC-004: Una venta sin productos muestra el mensaje previsto y no altera las acciones de cobro.

## Entities Affected
Listado de Cobros pendientes y datos históricos de `Sale.productos`.

## Ambiguity Log
- Se propone mostrar nombre y cantidad, sin precios, porque el objetivo es identificar los productos.

## Completion Map
# AC-001|functional|ventas de uno y varios productos|tester|✅
# AC-002|functional|puntero, teclado y Escape|tester|❌
# AC-003|functional|bordes de tabla y temas|humano|❌
# AC-004|functional|venta histórica y acciones de cobro|tester|✅
