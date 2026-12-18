# CONTRACT: Vista de administración y de reparto de entregas
# ID: FEAT-ENTREGAS-002
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-18T22:23:48.900Z
# Approved-Hash: a2223240c716
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001

## Intent
Dos interfaces aparte del app principal: una de administración, solo lectura, y otra de reparto para registrar el estado y las observaciones de cada entrega. Segunda parte de FEAT-ENTREGAS; depende de FEAT-ENTREGAS-001.

## User Story
- Como: administración y repartidor
- Quiero: ver las ventas por mes y registrar la entrega desde interfaces separadas
- Para: que administración controle las ventas sin poder editarlas y el repartidor documente cada entrega

## Use Case
**Actor:** Usuario ADMIN u OPERADOR (lee), Usuario REPARTO o ADMIN (registra entrega)
**Goal:** Ver ventas por mes, buscar clientes y documentar entregas

### Main Flow
1. Un usuario ADMIN u OPERADOR abre `/vista-entregas`, inicia sesión contra el servidor y ve el mes actual con su acumulado.
2. Cambia de mes con el selector o los botones anterior y siguiente.
3. Busca un cliente en todo el historial (`?cliente=`) y ve todos los datos de sus ventas.
4. Un usuario REPARTO o ADMIN abre `/reparto` e inicia sesión contra el servidor.
5. Ve la lista que entrega el servidor: las entregas `Pendiente` más las marcadas hoy.
6. Elige el estado de la entrega, agrega observaciones y guarda.
7. El usuario de `/vista-entregas` ve el registro actualizado, sin poder editarlo.

### Alternative Flows
- AF-01: sin sesión, o después de "Cerrar sesión" -> la vista muestra el formulario de login, sin datos.
- AF-02: el rol del usuario no permite la vista -> pantalla de acceso denegado.
- AF-03: venta sin dirección -> el reparto la muestra con la leyenda "sin dirección cargada".
- AF-04: el guardado falla por red o 5xx -> queda "pendiente de envío" en una cola persistente del dispositivo y sale en orden de creación; con sesión vencida se pide login y se envía solo cuando ingresa el mismo usuario que lo creó; un 400, 403 o 404 lo deja como rechazado visible con el motivo, para corregirlo o descartarlo.
- AF-05: mes sin ventas -> acumulado en cero y mensaje "sin ventas en el mes".

## Business Rules
- BR-001: La vista `/vista-entregas` es solo lectura: no tiene ningún control que modifique una venta.
- BR-002: La lista de `/reparto` contiene las ventas que devuelve `GET /api/reparto/ventas`; el filtro ("Transporte propio", `Pendiente` más las marcadas hoy) lo aplica el servidor.
- BR-003: `/reparto` muestra todos los datos del cliente (incluido DNI/CUIT), con nombre y apellido y la dirección de entrega (si `envioDomicilioDiferente`) o la del cliente, con localidad y provincia, productos y cantidades, envío, notas, método de pago y número y tipo de factura, sin precios de mercadería, descuento, total, pagos ni saldo; solo permite elegir `estadoEntrega` (`Pendiente`, `Entregado`, `Rechazado/Cancelado`) y escribir observaciones, obligatorias para `Rechazado/Cancelado`, y no pide ni muestra fecha u hora de entrega.
- BR-004: El acumulado mensual suma `montoTotal` de las ventas del mes seleccionado, con la misma lógica que `KpiSummary`.
- BR-005: El buscador consulta todo el historial mediante `?cliente=`, coincide con nombre y apellido con las palabras en cualquier orden, sin distinguir mayúsculas ni acentos, y muestra las ventas con sus datos completos y su estado de entrega.
- BR-006: En pantallas menores a 768 px las listas se muestran como tarjetas; desde 768 px, como tabla.
- BR-007: `/vista-entregas` (roles ADMIN u OPERADOR) y `/reparto` (roles REPARTO o ADMIN) exigen sesión del servidor, ofrecen "Cerrar sesión", se resuelven por `pathname` en `main.tsx` y no montan `App`.

## Acceptance Criteria
- AC-001: GIVEN un usuario ADMIN u OPERADOR con sesión WHEN abre `/vista-entregas` THEN no aparece ningún control que modifique una venta.
- AC-002: GIVEN ventas de dos meses WHEN cambia el mes en el selector THEN el listado y el acumulado muestran solo ese mes.
- AC-003: GIVEN el repartidor con sesión y una venta con DNI/CUIT, factura, método de pago, descuento y pagos WHEN abre `/reparto` THEN ve DNI/CUIT, número y tipo de factura y método de pago, y no ve precios, descuento, total, pagos ni saldo.
- AC-004: GIVEN una entrega en `/reparto` con conexión WHEN el repartidor elige `Entregado`, escribe observaciones y guarda THEN `/vista-entregas` muestra ese estado y esas observaciones tras recargar.
- AC-005: GIVEN el cliente "José Pérez" con ventas en dos meses WHEN se escribe "perez jose" en el buscador THEN se listan las ventas de ambos meses con sus datos completos.
- AC-006: GIVEN un ancho de 375 px WHEN se muestra cualquiera de las dos vistas THEN las listas se ven como tarjetas sin desbordar la pantalla.
- AC-007: GIVEN una URL distinta de `/vista-entregas` o `/reparto` WHEN se abre la app THEN se muestra la app principal sin cambios.
- AC-008: GIVEN una venta con método distinto de "Transporte propio" WHEN se abre `/reparto` THEN esa venta no aparece.

## Technical Decisions
- El login de ambas vistas es contra el servidor; devuelve `{usuario, rol}` y existe `GET /api/auth/me` (ver FEAT-ENTREGAS-001). Las vistas tienen "Cerrar sesión".
- Acceso por rol: `/vista-entregas` para ADMIN u OPERADOR; `/reparto` para REPARTO o ADMIN.
- El buscador usa `?cliente=` sobre todo el historial: nombre más apellido, parcial, palabras en cualquier orden, sin distinguir mayúsculas ni acentos.
- El filtro de reparto lo hace el servidor: todas las `Pendiente` más las marcadas hoy.
- El repartidor no carga ni ve fecha u hora de entrega. Solo elige `estadoEntrega` y escribe observaciones. `Rechazado/Cancelado` exige observación. Se puede corregir.
- Cola persistente en el dispositivo (sobrevive a una recarga). Los pendientes salen en orden de creación y gana el último recibido.
- Errores de red y 5xx quedan pendientes. 400, 403 y 404 quedan rechazados y visibles.
- Cada pendiente se envía solo cuando ingresa el mismo usuario que lo creó.
- `/reparto` no necesita abrir sin conexión: solo conserva la cola.
- "Transporte propio" no está en la lista por defecto de métodos de envío: el operador lo agrega en Configuración.
- Las entregas no vuelven a la app principal: fuera de alcance.
- El monto a cobrar en contrareembolso queda fuera de alcance (a futuro).

## Entities Affected
- Sale (lectura en ambas vistas; escritura de `estadoEntrega` y `observaciones` desde `/reparto`)
- Customer (lectura para el buscador)
- Session (validada por el servidor, ver FEAT-ENTREGAS-001)
- Cola de envíos pendientes (persistida en el dispositivo de reparto)

## Inferred Assumptions
- [x] REFUTED — La fecha de entrega ya no se carga ni se muestra (decisión humana 2026-12-04).
- [x] Administración y reparto usan la misma API de FEAT-ENTREGAS-001; esta etapa no cambia el servidor.

## Ambiguity Log
- [x] Decisiones previas tomadas en el chat y aprobadas por el usuario antes de crear el contrato.
- [x] Resuelta por el humano en el chat (2026-12-03): búsqueda con `?cliente=`, filtro de reparto en el servidor, cola sin conexión, login y roles, y alta manual de "Transporte propio" (reglas de fecha y contenido de la lista reemplazadas el 2026-12-04).
- [x] Encabezado. Resuelta por el humano en el chat (2026-12-03): el contrato vuelve a `Status: DRAFT` y `Mode: GATE` para re-aprobarse; ya está aplicado.
- [x] AF-04 (envío rechazado). Resuelta por el humano en el chat (2026-12-03): queda visible con el motivo para corregir o descartar.
- [x] AF-04 (apertura sin conexión). Resuelta por el humano en el chat (2026-12-03): no necesita abrir sin conexión, solo conserva la cola.
- [x] AF-04 (otro usuario). Resuelta por el humano en el chat (2026-12-03): cada pendiente se envía solo cuando ingresa el mismo usuario que lo creó.
- [x] BR-005 (dependencias de 001). Resuelta por el humano en el chat (2026-12-03): coincidencia sin mayúsculas ni acentos; reparto recibe `id` y `fecha`.
- [x] Revisión de spec. Resuelta por el humano en el chat (2026-12-04): datos de reparto sin importes y con notas; dirección y nombre; "Cerrar sesión"; orden y errores de la cola; `estadoEntrega` sin fecha ni hora; entregas fuera de la app principal.
- [x] BR-003 (datos de reparto). Resuelta por el humano en el chat (2026-12-04): ve datos del cliente (incluido DNI/CUIT), productos y cantidades, envío, notas, método de pago y número y tipo de factura; no ve precios, descuento, total, pagos ni saldo. Reemplaza toda exclusión de datos fiscales.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-002-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-002-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-002-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-002-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-002-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-002-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-002-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-002-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-002-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-002-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-002-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-002-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-002-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-002-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-002-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-002-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-002-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-002-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-002-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-002-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-002-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-002-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-002-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-002-ac008 | tester | ✅
