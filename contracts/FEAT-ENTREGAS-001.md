# CONTRACT: Sincronización de ventas y acceso por sesión en el servidor
# ID: FEAT-ENTREGAS-001
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo
# Approved-At: 2026-12-14T12:19:43.144Z
# Approved-Hash: b53badafb165
# Approved-Hash-Format: 2

## Intent
Guardar las ventas en el servidor, con acceso por sesión y roles, para que las vistas de administración y reparto las lean desde otra PC. Primera parte de FEAT-ENTREGAS (las vistas están en FEAT-ENTREGAS-002, la conexión de la app principal en FEAT-ENTREGAS-003 y la protección de backups y WooCommerce en FEAT-ENTREGAS-004).

## User Story
- Como: operador y administrador de SalesHub
- Quiero: que las ventas se sincronicen al servidor y que cada ruta de datos exija sesión y rol
- Para: que administración y el repartidor vean las ventas desde su propia PC sin que nadie sin permiso acceda a ellas

## Use Case
**Actor:** Operador (sincroniza), Usuario de administración o REPARTO (consulta o registra entrega)
**Goal:** Ventas en el servidor, protegidas por sesión y roles

### Main Flow
1. El usuario inicia sesión (`POST /api/auth/login`), recibe `{usuario, rol}` y la cookie `sh_session`.
2. La app del operador envía sus ventas en tandas con `PUT /api/ventas/sync` y cuerpo `{ventas:[...]}`.
3. El servidor hace upsert por `uid`: reemplaza cada venta, preserva los campos de entrega y conserva las que no llegan.
4. El servidor escribe `data/ventas.json` mediante la cola de escrituras, con archivo temporal y renombrado.
5. Un usuario ADMIN u OPERADOR consulta `GET /api/ventas` con uno de `?mes=AAAA-MM` o `?cliente=texto`.
6. El servidor devuelve las ventas que corresponden a la consulta, sin las eliminadas.
7. Un usuario REPARTO o ADMIN consulta `GET /api/reparto/ventas` y recibe la lista filtrada en el servidor.
8. Registra el estado de una entrega con `PATCH /api/reparto/ventas/:uid`; el servidor valida, aplica solo los campos permitidos y guarda `entregaActualizadaEn` y `entregaPor`.
9. Cada petición a una ruta de datos sin sesión válida recibe 401; con un rol no permitido, 403.

### Alternative Flows
- AF-01: credenciales inválidas o usuario inexistente -> 401; durante un bloqueo -> 429, sin contar ese intento; el bloqueo es de 5 s con 3-4 fallos, 30 s con 5-6 y 60 s con 7 o más; un login correcto reinicia el contador.
- AF-02: `data/ventas.json` dañado -> se respalda el archivo dañado con fecha y se restaura la última copia sana del servidor, con sus datos de entrega; la copia sana se actualiza después de cada cambio correcto; si falta `data/ventas.json` y hay copia sana, también se restaura; sin copia sana se arranca vacío; la app vuelve a subir todas las ventas en la próxima sincronización.
- AF-03: `PATCH` inválido -> 400; `PATCH` sobre venta eliminada o inexistente -> 404; en ambos casos no se modifica ni crea ningún registro.
- AF-04: sesión expirada (12 h desde el login, sin renovación) -> 401 y la vista vuelve a pedir login.
- AF-05: llega la lápida `{uid, deleted:true}`, exista o no la venta -> se acepta, la venta deja de aparecer en las consultas y solo puede recuperarse con `POST /api/ventas/restaurar {uids:[...]}`, enviado una vez después de subir la copia por sync; si el envío se corta antes, ningún borrado cambia.

## Business Rules
- BR-001: Cada venta se identifica en el servidor por un `uid` único no reutilizable (el `id` V-AAAA-NNNNN no cambia); la sincronización reemplaza la venta salvo sus campos de entrega, que se ignoran también en el alta, y conserva las ventas ausentes; un lote con una venta sin `uid` se rechaza completo (400) y un cuerpo mayor a 10 MB se rechaza (413).
- BR-002: `estadoEntrega`, `observaciones`, `entregaActualizadaEn` y `entregaPor` solo cambian mediante `PATCH /api/reparto/ventas/:uid`; toda venta nueva queda en `Pendiente`; los dos últimos son campos técnicos internos y no representan una fecha de entrega visible.
- BR-003: El `PATCH` es parcial y acepta solo `estadoEntrega` (`Pendiente`, `Entregado` o `Rechazado/Cancelado`) y `observaciones` (máximo 1000 caracteres); se valida el resultado combinado con lo guardado (`Rechazado/Cancelado` exige observación); el estado puede corregirse y vale el último recibido.
- BR-004: Una venta eliminada no aparece en consultas ni revive, con la única excepción de `POST /api/ventas/restaurar`, que marca eliminadas las ventas cuyo `uid` no está en la lista y recupera las que sí, conservando su `estadoEntrega` y `observaciones`; `GET /api/reparto/ventas` contiene solo ventas "Transporte propio" (sin distinguir mayúsculas) en `Pendiente` o marcadas hoy (hora de Buenos Aires), con todos los datos del cliente (incluido DNI/CUIT), productos y cantidades, envío, notas, método de pago y número y tipo de factura, sin precios de mercadería, descuento, total, pagos, saldo, canal de venta ni imágenes de productos.
- BR-005: Toda ruta `/api/ventas*` y `/api/reparto*` exige una sesión válida (si no, 401), obtenida con usuario y contraseña de `data/usuarios.json` (ausente o corrupto: login 401), representada por la cookie `sh_session` que vence a las 12 h; `GET /api/auth/me` informa la sesión actual.
- BR-006: `PUT /api/ventas/sync`, `POST /api/ventas/restaurar` y `GET /api/ventas` se permiten solo a OPERADOR y ADMIN; `GET` y `PATCH /api/reparto*` solo a REPARTO y ADMIN; cualquier otro rol recibe 403.
- BR-007: Las escrituras de `data/ventas.json` se serializan en una cola y son atómicas; `data/ventas.json` y `data/usuarios.json` están fuera de git e incluidos en los backups, y la copia de `data/` queda en el servidor sin descarga HTTP; si esa copia falla, el backup entero responde error.

## Acceptance Criteria
- AC-001: GIVEN ventas guardadas con uid X e Y WHEN llega `PUT /api/ventas/sync` solo con X, con monto distinto y sin un campo que antes tenía THEN X queda reemplazada, conserva sus campos de entrega e Y permanece sin cambios.
- AC-002: GIVEN una venta con `estadoEntrega: Entregado` WHEN la sync la envía con `estadoEntrega: Pendiente` THEN el servidor conserva `Entregado`.
- AC-003: GIVEN sesión REPARTO y una venta existente WHEN `PATCH` envía `montoTotal`, `estadoEntrega: Rechazado/Cancelado` y una observación THEN `montoTotal` se descarta y el estado y la observación se guardan.
- AC-004: GIVEN una venta X eliminada con `estadoEntrega: Entregado` y observaciones, y una venta Y activa del mismo mes WHEN `POST /api/ventas/restaurar {uids:[X]}` y luego `GET /api/ventas?mes=AAAA-MM` de ese mes THEN aparece X con su estado y observaciones y no aparece Y.
- AC-005: GIVEN una petición sin cookie de sesión WHEN `GET /api/ventas?mes=AAAA-MM` THEN la respuesta es 401.
- AC-006: GIVEN sesión REPARTO WHEN `GET /api/ventas?mes=AAAA-MM` THEN la respuesta es 403.
- AC-007: GIVEN dos escrituras simultáneas sobre ventas distintas WHEN ambas terminan THEN `data/ventas.json` contiene JSON válido con los dos cambios.
- AC-008: GIVEN credenciales válidas WHEN `POST /api/auth/login` y luego `POST /api/auth/logout` THEN el login devuelve `{usuario, rol}` y la cookie `sh_session` HttpOnly y SameSite=Strict, y tras el logout esa cookie recibe 401.

## Technical Decisions

### Usuarios y contraseñas
- Los usuarios se guardan en `data/usuarios.json` en el servidor.
- La contraseña se guarda con scrypt y salt aleatorio.
- Los usuarios se crean con un script que se ejecuta en el servidor.
- El acceso es con usuario y contraseña, sin PIN.
- El usuario de login distingue mayúsculas.
- El script de usuarios no cambia la contraseña de un usuario existente.
- Los roles son fijos. No se copia la matriz RBAC del navegador.
- `usuarios.json` ausente o corrupto: el login responde 401.

### Sesión y bloqueo
- Cookie `sh_session`: HttpOnly, SameSite=Strict, Secure cuando hay HTTPS, 12 h desde el login, sin renovación por actividad.
- Login devuelve `{usuario, rol}`. Existe `GET /api/auth/me`.
- Bloqueo por usuario: 3-4 fallos 5 s, 5-6 fallos 30 s, 7 o más 60 s, con 429. Los intentos bloqueados no cuentan. Un usuario inexistente se trata igual. Un login correcto reinicia el contador.

### Identidad y sincronización
- `uid`: interno, único, no reutilizable; es el que usa el servidor. El `id` V-AAAA-NNNNN no cambia. A las ventas existentes se les asigna la primera vez. Una sola PC carga ventas.
- `PUT /api/ventas/sync` recibe `{ventas:[...]}` en tandas, con un máximo de 10 MB (413).
- La sync reemplaza la venta salvo los campos de entrega, ignorados también en el alta.
- Lo que no llega se conserva. Una venta sin `uid` rechaza el lote (400).
- La lápida mínima `{uid, deleted:true}` es válida aunque la venta no exista.
- Restauración: la app sube las ventas de la copia en tandas por el sync normal y al final envía una vez `POST /api/ventas/restaurar {uids:[...]}` con los `uid` de la copia. El servidor marca eliminadas las que no están en la lista y recupera las que sí, conservando `estadoEntrega` y `observaciones`. Roles OPERADOR y ADMIN. Sin `uids`, con la lista vacía o mal formada: 400 y no se modifica nada.
- Si el envío se corta antes de ese `POST`, ningún borrado cambia y la app reintenta.
- Esa ruta es la única excepción a "eliminada no revive".

### Consultas
- `?mes=AAAA-MM` se evalúa según el campo `fecha` de la venta.
- `?cliente=texto` busca en todo el historial sobre nombre más apellido: coincidencia parcial, sin distinguir mayúsculas ni acentos, con las palabras en cualquier orden.
- `GET /api/ventas` exige `mes` o `cliente`, uno solo y válido; en otro caso responde 400.
- `GET /api/reparto/ventas`: método "Transporte propio", no eliminadas, todas las `Pendiente` más las marcadas hoy según `entregaActualizadaEn` (hora de Buenos Aires).
- Respuesta de reparto: `uid`, `id`, `fecha`, todos los datos del cliente (incluido DNI/CUIT), productos y cantidades, envío, notas, método de pago, número y tipo de factura y campos de entrega. Sin precios de mercadería, descuento, total, pagos, saldo, canal de venta ni imágenes de productos.
- El monto a cobrar en contrareembolso queda fuera de alcance (a futuro).
- Nombre del cliente: nombre más apellido. Dirección: la de entrega si `envioDomicilioDiferente`, si no la del cliente, con localidad y provincia.

### Entrega y escritura
- El repartidor no carga fecha ni hora de entrega: se elimina `fechaEntrega` y su validación.
- `estadoEntrega` reemplaza a `controlada`: `Pendiente`, `Entregado` o `Rechazado/Cancelado`; este último exige observación. Se puede corregir.
- `PATCH` es parcial, valida el resultado combinado y conserva las observaciones no enviadas. Inválido: 400. Venta eliminada o inexistente: 404.
- `observaciones`: máximo 1000 caracteres.
- Las escrituras se serializan en una cola, además de usar archivo temporal y renombrado.
- La copia de `data/` queda en el servidor, sin descarga HTTP.
- La copia sana se actualiza después de cada cambio correcto.
- Si falta `data/ventas.json` y hay copia sana, se restaura.
- Si falla la copia de `data/`, el backup entero responde error.

### Código existente a ajustar
- `src/types.ts` ya tiene `controlada` y `fechaEntrega` en `Sale`: deben ajustarse (se reemplazan por `estadoEntrega`, se elimina `fechaEntrega`) y falta `uid`. Por este cambio de spec se reinicia el Completion Map.

## Entities Affected
- Sale: `uid`, `estadoEntrega?`, `observaciones?`, `entregaActualizadaEn?`, `entregaPor?`, `deleted?`; se eliminan `controlada` y `fechaEntrega`
- UserRole: `REPARTO` (usuarios del servidor; la app principal no lo ofrece)
- User (servidor): usuario, hash scrypt, salt y rol en `data/usuarios.json`
- Session: token en memoria del servidor, asociado a usuario y rol

## Inferred Assumptions
- [x] La sesión del servidor vive en memoria; si el servidor se reinicia, hay que volver a iniciar sesión.
- [x] El operador sube su copia completa en cada sync; no hay sincronización incremental en esta etapa.
- [x] CONFIRMED El usuario de login distingue mayúsculas.
- [x] CONFIRMED El script de usuarios no cambia la contraseña de un usuario existente.
- [x] CONFIRMED Reparto no ve el canal de venta ni las imágenes de productos.
- [x] CONFIRMED Si falta `data/ventas.json` y hay copia sana, se restaura.
- [x] CONFIRMED Si falla la copia de `data/`, el backup entero responde error.

## Ambiguity Log
- [x] Main Flow: BR-004/AF-05: no esta definido el mecanismo de restauracion de backup (como se senala, tandas, quien elimina las ausentes, campos de entrega, rol). Resuelta por el humano en el chat (2026-12-12): sync normal en tandas y al final `POST /api/ventas/restaurar {uids:[...]}`; el servidor elimina las ausentes y recupera las presentes conservando `estadoEntrega` y `observaciones`; roles OPERADOR y ADMIN; si se corta antes del POST no cambia ningún borrado y la app reintenta.
- [x] Main Flow: Ambigüedad 1 (fuente de usuarios y verificación de contraseña). Resuelta por el humano en el chat (2026-12-03): `data/usuarios.json` en el servidor, scrypt con salt aleatorio, creación por script en el servidor, usuario y contraseña sin PIN.
- [x] Main Flow: Entrada registrada por error del agente al liberar un ítem con `sdd loop --blocked`. No era una ambigüedad de la spec. Se marcó como resuelta sin decisión humana explícita; corregido en la revisión posterior.
- [x] Main Flow: Ambigüedad 2 (permiso de lectura en GET /api/ventas). Resuelta por el humano en el chat (2026-12-03): no se copia la matriz RBAC del navegador; con roles fijos, `GET /api/ventas` es para OPERADOR y ADMIN.
- [x] Main Flow: Ambigüedad 3 (quién puede usar cada ruta). Resuelta por el humano en el chat (2026-12-03): `PUT /api/ventas/sync` y `GET /api/ventas` para OPERADOR y ADMIN; `GET` y `PATCH /api/reparto*` para REPARTO y ADMIN; el resto 403, sin sesión 401.
- [x] Main Flow: Ambigüedad 4 (parámetros). Resuelta por el humano en el chat (2026-12-03): cookie `sh_session` (HttpOnly, SameSite=Strict, Secure si hay HTTPS, 12 h); bloqueo por usuario con 429; `?mes` según el campo `fecha`; cuerpo `{ventas:[...]}` de máximo 10 MB.
- [x] BR-004 (campos de reparto). Resuelta por el humano en el chat (2026-12-03): reparto recibe también `id` y `fecha`.
- [x] BR-004 ("marcadas hoy"). Resuelta por el humano en el chat (2026-12-03): se compara `entregaActualizadaEn`.
- [x] BR-003 (PATCH parcial). Resuelta por el humano en el chat (2026-12-03): valida el resultado combinado y conserva lo no enviado (la parte de fecha quedó reemplazada el 2026-12-04).
- [x] Main Flow (`?cliente=`). Resuelta por el humano en el chat (2026-12-03): parcial, sin distinguir mayúsculas ni acentos.
- [x] Main Flow (parámetros de `GET /api/ventas`). Resuelta por el humano en el chat (2026-12-03): exige `mes` o `cliente`, uno solo y válido; si no, 400.
- [x] AF-01 (contador). Resuelta por el humano en el chat (2026-12-03): un login correcto reinicia el contador.
- [x] AF-04 (duración). Resuelta por el humano en el chat (2026-12-03): 12 h desde el login, sin renovación.
- [x] AF-05 (eliminadas). Resuelta por el humano en el chat (2026-12-03): una venta eliminada no revive (excepción por restauración agregada el 2026-12-04).
- [x] BR-007 (`data/usuarios.json`). Resuelta por el humano en el chat (2026-12-03): fuera de git y en los backups.
- [x] Revisión de spec. Resuelta por el humano en el chat (2026-12-04): `uid`; restauración; datos de reparto; `{usuario, rol}` y `/api/auth/me`; sync en tandas con reemplazo y lápida; `estadoEntrega` en lugar de `controlada` y `fechaEntrega`; recuperación de archivo dañado; escala de bloqueo. Reemplaza lo anterior donde choque.
- [x] BR-004 (datos de reparto). Resuelta por el humano en el chat (2026-12-04): ve todos los datos del cliente (incluido DNI/CUIT), productos y cantidades, envío, notas, método de pago y número y tipo de factura; no ve precios de mercadería, descuento, total, pagos ni saldo. Reemplaza toda exclusión de datos fiscales. El monto de contrareembolso queda fuera de alcance.
- [x] AF-02 (copia sana). Resuelta por el humano en el chat (2026-12-04): se actualiza después de cada cambio correcto.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-ENTREGAS-001-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-ENTREGAS-001-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-ENTREGAS-001-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-ENTREGAS-001-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-ENTREGAS-001-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-ENTREGAS-001-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-ENTREGAS-001-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-ENTREGAS-001-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-ENTREGAS-001-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-ENTREGAS-001-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-ENTREGAS-001-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-ENTREGAS-001-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-ENTREGAS-001-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-ENTREGAS-001-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-ENTREGAS-001-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-ENTREGAS-001-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-ENTREGAS-001-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-ENTREGAS-001-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-ENTREGAS-001-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-ENTREGAS-001-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-ENTREGAS-001-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-ENTREGAS-001-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-ENTREGAS-001-ac007 | tester | ✅
# AC-008 | functional | assertion:FEAT-ENTREGAS-001-ac008 | tester | ✅