# CONTRACT: Cobrar desde el listado de deuda sin modales apilados y con los medios configurados
# ID: FIX-UI-003
# Status: APPROVED
# Mode: LOOP
# Gate-Mode: EXPRESS
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-11-10T15:05:18.948Z
# Approved-Hash: bf525a53c5a3
# Depends On: FEAT-PAY-002

## Intent

Al cobrar una venta desde el listado de cobros pendientes, el modal "Pagos de la venta" se abre
**detrás** del listado (que tiene mayor z-index), así que el operador tiene que cerrar el listado a
mano para poder ver y usar el formulario de pago. Además, el selector de forma de pago del modal de
pagos ignora los medios configurados en la aplicación y muestra una lista fija escrita en el código.

## User Story

- Como: operador de mostrador
- Quiero: registrar el pago de una venta desde el listado de cobros con el formulario visible y los medios de pago configurados
- Para: cobrar sin cerrar modales a mano ni escribir el medio de pago de memoria

## Use Case

**Actor:** Operador de mostrador
**Goal:** registrar el pago de una venta pendiente desde el listado de deuda

### Main Flow

1. El operador abre "Cobros pendientes" y pulsa el botón de pagos de una venta.
2. El listado se cierra y queda visible el modal "Pagos de la venta".
3. El selector de medio de pago muestra los medios configurados en la app.
4. Registra el monto, el medio y la nota; el saldo y el estado se recalculan.
5. Cierra el modal de pagos y continúa en la planilla.

### Alternative Flows

- AF-01: la cuenta corriente se abre desde el listado de cobros y desde ahí se piden los pagos → se
  aplica el mismo cierre del modal contenedor.
- AF-02: la app no tiene medios de pago configurados → el selector cae a la lista sugerida por
  defecto y nunca queda vacío.

## Business Rules

- BR-001: al abrir "Pagos de la venta" desde el listado de cobros o desde la cuenta corriente, el
  modal contenedor se cierra; nunca quedan dos modales donde el de pagos esté detrás.
- BR-002: el selector de medio de pago lista los medios configurados en la aplicación, en el orden
  configurado.
- BR-003: si no hay medios configurados, se usa la lista sugerida por defecto (Efectivo,
  Transferencia, etc.).
- BR-004: el medio preseleccionado es el primero de la lista efectiva.
- BR-005: no cambia nada del cálculo de saldo, del estado de pago ni del recibo: es un arreglo de
  presentación y de fuente de datos del selector.

## Acceptance Criteria

- AC-001: GIVEN el listado de cobros pendientes WHEN pulso el botón de pagos de una venta THEN el
  listado se cierra y el modal "Pagos de la venta" queda visible.
- AC-002: GIVEN la cuenta corriente abierta desde el listado WHEN pido los pagos de una venta THEN el
  modal contenedor se cierra y el de pagos queda visible.
- AC-003: GIVEN medios de pago configurados en la app WHEN abro el modal de pagos THEN el selector
  muestra exactamente esos medios, en ese orden.
- AC-004: GIVEN la app sin medios configurados WHEN abro el modal de pagos THEN el selector muestra
  la lista sugerida por defecto y no queda vacío.
- AC-005: GIVEN la lista efectiva de medios WHEN abro el modal de pagos THEN el medio preseleccionado
  es el primero de esa lista.
- AC-006: GIVEN un monto válido WHEN registro el pago THEN el saldo de la venta se recalcula y el
  pago queda en el historial.

## Entities Affected

- `src/utils/paymentMethods.ts` (nuevo) — resolución de la lista efectiva de medios y del valor por
  defecto (funciones puras, testeables).
- `src/components/payments/SalePaymentsModal.tsx` — usa los medios recibidos; selector en vez de
  texto libre.
- `src/App.tsx` — cierra el modal contenedor al abrir pagos y pasa `config.metodosPago`.
- `src/components/SpreadsheetGrid.tsx` — pasa sus `metodosPago` al modal de pagos.
- `src/__tests__/paymentMethods.test.ts` (nuevo).

## Inferred Assumptions

- [x] CONFIRMED AS-01: al cerrar el modal de pagos **no** se reabre el listado de cobros → el
      operador vuelve a la planilla y reabre el listado cuando quiera. **Decisión del dueño
      (2026-11-10): cerrar el contenedor y abrir pagos, sin reapertura automática.**

## Ambiguity Log

- [x] ¿Volver al listado al cerrar el pago? → **No**: se cierra y se abre pagos; al cerrar pagos se
      vuelve a la planilla (decisión del dueño, 2026-11-10).

## Completion Map

# generated: 2026-11-10T12:10:00-03:00
# AC-001|functional|verificacion manual: cobros cierra y abre pagos|humano|❌
# AC-002|functional|verificacion manual: cuenta corriente igual|humano|❌
# AC-003|functional|paymentMethods.test.ts::AC-003 medios configurados|tester|✅
# AC-004|functional|paymentMethods.test.ts::AC-004 sin configurar usa sugeridos|tester|✅
# AC-005|functional|paymentMethods.test.ts::AC-005 medio por defecto|tester|✅
# AC-006|functional|paymentMethods.test.ts::AC-006 no altera la lógica de pagos|tester|✅
# static|static|npm run lint|verifier|✅
