# CONTRACT: Conexión de la app principal con el servidor
# ID: FEAT-ENTREGAS-003
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-19T13:11:04.435Z
# Approved-Hash: db54ada5c338
# Approved-Hash-Format: 2

## Depends On
- FEAT-ENTREGAS-001

## Intent
Conectar la app principal con el servidor para que las ventas del operador lleguen a él automáticamente, sin dejar de funcionar de forma local. Depende de FEAT-ENTREGAS-001.

## User Story
- Como: operador de SalesHub
- Quiero: que la app principal sincronice sus ventas con el servidor
- Para: que las vistas de administración y reparto trabajen con las ventas cargadas en la app

## Use Case
**Actor:** Usuario local ADMIN (primera conexión, desconexión y reconexión), cualquier usuario local (reingreso por sesión vencida), Operador (trabaja con las ventas)
**Goal:** Ventas de la app principal sincronizadas con el servidor

### Main Flow
1. Un usuario local ADMIN abre Configuración y conecta por primera vez con usuario y clave del servidor.
2. La app inicia sesión en el servidor sin guardar la contraseña.
3. La app asigna un `uid` a las ventas existentes que no lo tienen.
4. Al abrirse, la app sincroniza las ventas automáticamente, en tandas.
5. Al guardar (alta, edición, borrado, importación o restauración), la app sincroniza automáticamente.
6. La app envía los borrados pendientes como lápidas `{uid, deleted:true}`.
7. El indicador del encabezado muestra el estado de la sincronización.

### Alternative Flows
- AF-01: la sincronización falla -> la app sigue funcionando en local, muestra el motivo, el indicador muestra "pendiente" y se reintenta al volver la conexión, en el próximo guardado o al abrir.
- AF-02: credenciales rechazadas o cuenta del servidor con rol REPARTO -> la app no queda conectada y sigue funcionando en local.
- AF-03: la sesión venció -> el indicador muestra "requiere ingreso" y cualquier usuario local puede reingresar la clave del servidor desde el indicador del encabezado, sin entrar en Configuración.
- AF-04: el usuario restaura un backup -> la app avisa, si la copia es anterior a `uid` empareja primero por `id` con las ventas locales actuales para conservar sus `uid` (asignando `uid` nuevo solo a las que no existan, con aviso previo al confirmar), sube las ventas de la copia en tandas por el sync normal y al final envía una vez `POST /api/ventas/restaurar {uids:[...]}`; sin conexión o con corte antes de ese envío queda pendiente, no cambia ningún borrado y se reintenta, sin mostrar "al día" hasta completarse.
- AF-05: un ADMIN local usa el botón desconectar (solo un ADMIN local puede reconectar después) -> el indicador muestra "sin conectar", la cola de borrados se conserva y los borrados hechos desconectado se envían al reconectar.

## Business Rules
- BR-001: La contraseña del servidor nunca queda guardada en el dispositivo.
- BR-002: Cada venta tiene un `uid` único no reutilizable, sin cambiar su `id`; desde la primera conexión todo borrado, incluso hecho estando desconectado, permanece en cola hasta enviarse al servidor; los borrados anteriores a la primera conexión no se envían.
- BR-003: Un fallo de sincronización nunca impide usar ni guardar ventas en local.
- BR-004: Un usuario local OPERADOR nunca puede entrar en Configuración, cualquiera sea la matriz de permisos; la conexión, la desconexión y la reconexión tras desconectar existen solo allí y las hace un ADMIN (con la seguridad local desactivada, quien use la app); el reingreso por sesión vencida está fuera de Configuración y lo hace cualquier usuario local; una cuenta REPARTO nunca conecta la app.
- BR-005: Con la app conectada, toda apertura y todo guardado (alta, edición, borrado, importación, restauración) dispara una sincronización en tandas, y una sincronización pendiente también se reintenta al volver la conexión; una restauración termina con un único `POST /api/ventas/restaurar` con los `uid` de la copia, solo después de subidas todas las tandas.
- BR-006: El indicador está en el encabezado y su estado es uno de: "sin conectar", "sincronizando", "al día", "pendiente" o "requiere ingreso"; nunca es "al día" mientras quede algo por llegar al servidor.
- BR-007: La app principal, las vistas y la API se sirven desde el mismo servidor y origen, sin configurar dirección; la app principal no ofrece el rol REPARTO ni recibe datos de entrega.

## Acceptance Criteria
- AC-001: GIVEN un usuario local ADMIN y credenciales válidas WHEN conecta desde Configuración THEN la app queda conectada y la contraseña no está en el almacenamiento del dispositivo.
- AC-002: GIVEN una app conectada con sesión válida WHEN se abre THEN envía sus ventas con `PUT /api/ventas/sync`.
- AC-003: GIVEN una app conectada con sesión válida WHEN el operador guarda una venta THEN esa venta llega al servidor sin acción adicional.
- AC-004: GIVEN una venta ya sincronizada WHEN el operador la borra y la sincronización se completa THEN el servidor recibe su `uid` con `deleted: true`.
- AC-005: GIVEN el servidor inaccesible WHEN el operador guarda una venta THEN la venta queda guardada en local, se muestra el motivo y el indicador muestra "pendiente".
- AC-006: GIVEN una app conectada con la sesión vencida, el indicador en "requiere ingreso" y un usuario local OPERADOR WHEN selecciona el indicador THEN puede reingresar la clave del servidor sin entrar en Configuración.
- AC-007: GIVEN seguridad local activada y un usuario local OPERADOR con permiso `configuracion` en la matriz WHEN usa la app THEN no puede entrar en Configuración.
- AC-008: GIVEN una app desconectada tras haber estado conectada, con una venta borrada estando desconectada WHEN se reconecta THEN el servidor recibe esa venta con `deleted: true`.

## Technical Decisions
- App, vistas y API en el mismo servidor y origen, sin configurar dirección.
- El usuario local OPERADOR no puede entrar en Configuración. Hoy el acceso depende del permiso `configuracion` de la matriz (por defecto `none` para OPERADOR, `src/config/toolRegistry.ts`), que puede cambiarse; la restricción debe ser fija.
- Configurar y desconectar están solo en Configuración. El reingreso por sesión vencida está fuera, en el indicador del encabezado.
- La primera conexión la configura un ADMIN local. Solo ADMIN desconecta y reconecta tras desconectar. El reingreso por sesión vencida lo hace cualquier usuario local. Con la seguridad local desactivada configura quien use la app.
- Restaurar sin conexión o con corte entre tandas queda pendiente y se completa al reconectar; no se muestra "al día" hasta que llegue todo.
- No se puede conectar la app con una cuenta REPARTO. La app principal no ofrece el rol REPARTO.
- La contraseña no se guarda.
- Cada venta lleva un `uid` interno único no reutilizable; el `id` V-AAAA-NNNNN no cambia. A las existentes se les asigna la primera vez. Una sola PC carga ventas.
- "Guardar" comprende alta, edición, borrado, importación y restauración.
- Sincronización automática al abrir y al guardar, en tandas; si falla se muestra el motivo. Reintentos al volver la conexión, en el próximo guardado o al abrir.
- Tras recuperarse el servidor de un archivo dañado, la app vuelve a subir todas las ventas en la próxima sincronización.
- Los borrados quedan en cola hasta enviarse. La cola se conserva al desconectar y los borrados hechos desconectado se envían al reconectar. Los anteriores a la primera conexión no se envían.
- Restaurar un backup: la app avisa, sube las ventas de la copia en tandas por el sync normal y al final envía una vez `POST /api/ventas/restaurar {uids:[...]}` (ver FEAT-ENTREGAS-001). Si la copia es anterior a la asignación de `uid` (ventas sin `uid`), empareja por `id` (`V-AAAA-NNNNN`) con las ventas locales actuales para reutilizar su `uid` y conservar `estadoEntrega` y `observaciones` en el servidor, asigna `uid` nuevo solo a las ventas que no existan localmente y avisa antes de confirmar. Si se corta antes, ningún borrado cambia y la app reintenta.
- Indicador en el encabezado: sin conectar, sincronizando, al día, pendiente, requiere ingreso.
- Hay un botón para desconectar.
- Las entregas no vuelven a la app principal: fuera de alcance.
- El contrato de la API está en FEAT-ENTREGAS-001.

## Entities Affected
- Sale (`uid`; lectura para sincronizar; borrados enviados como lápidas)
- Configuración de la app (estado de la conexión con el servidor, sin contraseña)
- Cola de borrados pendientes de envío
- Session (ver FEAT-ENTREGAS-001)

## Inferred Assumptions
- [x] Ninguno

## Ambiguity Log
- [x] Main Flow (dirección y origen). Resuelta por el humano en el chat (2026-12-03): app, vistas y API en el mismo servidor y origen, sin configurar dirección.
- [x] AF-01 (sesión vencida). Resuelta por el humano en el chat (2026-12-03): el indicador pide reconectar.
- [x] AF-01 (reintentos). Resuelta por el humano en el chat (2026-12-03): al volver la conexión, en el próximo guardado o al abrir.
- [x] BR-002 (borrados). Resuelta por el humano en el chat (2026-12-03): en cola hasta enviarse; los anteriores a conectar no se envían (precisada el 2026-12-04).
- [x] Main Flow (indicador). Resuelta por el humano en el chat (2026-12-03): en el encabezado, con los estados sin conectar, sincronizando, al día, pendiente y requiere ingreso.
- [x] Main Flow ("guardar"). Resuelta por el humano en el chat (2026-12-03): alta, edición, borrado, importación y restauración.
- [x] Main Flow (desconectar). Resuelta por el humano en el chat (2026-12-03): hay un botón desconectar.
- [x] Main Flow (usuarios locales). Resuelta por el humano en el chat (2026-12-03): solo un usuario local ADMIN configura (ampliada el 2026-12-04).
- [x] AF-02 (credenciales rechazadas). Resuelta por el humano en el chat (2026-12-03): la app no queda conectada.
- [x] AF-05 (borrados al desconectar). Resuelta por el humano en el chat (2026-12-04): la cola se conserva y los borrados hechos desconectado se envían al reconectar; los previos a la primera conexión siguen sin enviarse.
- [x] Revisión de spec. Resuelta por el humano en el chat (2026-12-04): `uid`, restauración, reingreso de clave, sync en tandas con motivo, cuenta REPARTO no conecta, entregas fuera de alcance.
- [x] AF-05 (quién desconecta). Resuelta por el humano en el chat (2026-12-04): solo ADMIN desconecta y reconecta tras desconectar; el reingreso por sesión vencida lo hace cualquiera.
- [x] AF-04 (restauración incompleta). Resuelta por el humano en el chat (2026-12-04): queda pendiente, se completa al reconectar y no dice "al día" hasta que llegue todo.

- [x] BR-004 (acceso a Configuración y reingreso). Resuelta por el humano en el chat (2026-12-04): el OPERADOR local no puede entrar en Configuración; configurar y desconectar quedan solo allí; el reingreso por sesión vencida queda fuera.

- [x] AF-04 (mecanismo de restauración). Resuelta por el humano en el chat (2026-12-12): sync normal en tandas y al final `POST /api/ventas/restaurar {uids:[...]}`.
- [x] AF-04 (copia antigua sin `uid`). Resuelta por el humano en el chat (2026-12-19): al restaurar una copia anterior a la asignación de `uid`, emparejar por `id` (`V-AAAA-NNNNN`) con las ventas locales actuales para conservar su `uid` (y así mantener `estadoEntrega` y `observaciones` en el servidor); asignar `uid` nuevo solo a las que no existan en local y avisar antes de confirmar.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-003-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-003-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-003-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-003-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-003-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-003-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-003-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-003-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-003-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-003-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-003-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-003-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-003-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-003-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-003-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-003-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-003-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-003-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-003-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-003-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-003-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-003-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-003-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-003-ac008 | tester | ✅
