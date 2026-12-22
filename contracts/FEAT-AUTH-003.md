# CONTRACT: Login unificado local/servidor con selector de avatares, PIN en red local y gestión unificada de usuarios
# ID: FEAT-AUTH-003
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: STRICT
# Approved-By: Gerardo Maidana <gerardomaidana@outlook.com>
# Approved-At: 2026-12-22T13:12:07.699Z
# Approved-Hash: 31dbf5f89f9a
# Approved-Hash-Format: 2

## Depends On
- FEAT-AUTH-002
- FIX-AUTH-003
- FEAT-ENTREGAS-001
- FEAT-ENTREGAS-003
- FEAT-ENTREGAS-004

## Intent
Unificar el acceso diario a SalesHub (`/`) en una única ventana moderna, amigable y segura que permita elegir el perfil mediante un avatar identificador precargado e ingresar con PIN o con contraseña en un solo paso, abriendo simultáneamente la sesión local y la sesión del servidor (`sh_session`) antes de disparar llamadas en segundo plano (eliminando el aviso diario de "Sesión vencida en el servidor" al ingresar), restringiendo el ingreso con PIN al servidor únicamente a la red local (localhost/LAN) y unificando la gestión de usuarios (`ADMIN`/`OPERADOR`) desde Configuración → Usuarios sin necesidad de usar comandos CLI.

## User Story
- Como: administrador y operador de SalesHub en el local
- Quiero: ingresar cada día desde una sola pantalla moderna donde elija mi perfil con su avatar identificador y pueda usar PIN o contraseña para quedar autenticado tanto en la app como en el servidor, y administrar usuarios, avatares y credenciales desde Configuración
- Para: evitar el doble logueo y las alertas diarias de sesión vencida en el servidor al abrir la app, no ingresar credenciales en el usuario equivocado y mantener la seguridad intacta

## Use Case
**Actor:** Administrador / Operador en la app principal (`/`)
**Goal:** Autenticarse una sola vez al iniciar la jornada (con avatar + PIN local o contraseña) obteniendo sesión local y de servidor activas sin alertas, y gestionar usuarios/avatares de forma unificada

### Main Flow
1. Al abrir SalesHub (`/`), la aplicación verifica primero el estado de la sesión del servidor mediante `GET /api/auth/me` manteniendo en espera las llamadas automáticas en segundo plano (WooCommerce, sincronización de ventas y backups de inicio) hasta resolver la compuerta de ingreso.
2. Si la sesión del servidor ya está activa (`200` con rol `ADMIN` u `OPERADOR`) y la app local no está bloqueada, SalesHub entra directamente sin mostrar avisos de sesión vencida.
3. Si se requiere autenticación (sesión local bloqueada o sesión del servidor vencida `401` con servicios de servidor configurados), se presenta la pantalla de **Ingreso Unificado** con las tarjetas de perfiles locales activos (`ADMIN` y `OPERADOR`, nunca `REPARTO`), cada una con su avatar identificador precargado, nombre y `@usuario`, preseleccionando el último usuario usado (o el único perfil activo).
4. El usuario selecciona su tarjeta de perfil (o elige "Otro usuario" para escribir un nombre manualmente) y opta en la misma ventana entre **PIN** o **Contraseña** (según `modoAutenticacion` configurado).
5. Al enviar credenciales:
   - Con **PIN** (para el perfil seleccionado): se valida contra `POST /api/auth/login` (`{ usuario, pin }`, habilitado solo desde localhost/LAN y para roles `ADMIN`/`OPERADOR`, con hash `scrypt` + bloqueo progresivo) y contra la sesión local, emitiendo la cookie `sh_session` y desbloqueando la app en un único paso.
   - Con **Contraseña**: se autentica contra `POST /api/auth/login` (`{ usuario, password }`) emitiendo `sh_session` y desbloqueando la sesión local correspondiente (sin persistir jamás contraseñas ni PINs en texto plano).
6. Una vez resuelto el ingreso, la compuerta se abre, el encabezado muestra el avatar y nombre del usuario activo, y los servicios del servidor (WooCommerce, sincronización de ventas, backups) arrancan silenciosamente sin banners de sesión vencida.
7. En Configuración → Usuarios, un `ADMIN` con sesión activa puede elegir el avatar precargado de cada usuario y crear, editar (nombre, rol `ADMIN`/`OPERADOR`, avatar, contraseña y/o PIN) o eliminar usuarios sincronizando automáticamente los cambios con `data/usuarios.json` vía endpoints autenticados exclusivos de `ADMIN`.

### Alternative Flows
- AF-01: intento de ingreso con PIN al servidor desde una IP externa/pública (no localhost ni LAN privada, o con `x-forwarded-for` público) -> `POST /api/auth/login` responde HTTP `403` y la interfaz cambia automáticamente a Contraseña sin revelar si el usuario tiene PIN; si desde red local el PIN aún no está registrado en el servidor (`401`), la pantalla guía al usuario para ingresar con contraseña y vincular su PIN.
- AF-02: servidor apagado o sin respuesta al iniciar la app -> si la seguridad local está habilitada, el Ingreso Unificado valida localmente (PIN o contraseña del perfil seleccionado) y permite operar en modo local con aviso discreto; si la seguridad local está desactivada, permite continuar en modo local sin bloquear la operación del comercio.
- AF-03: usuario con rol `REPARTO` intenta autenticarse en la pantalla unificada de `/` (por PIN o contraseña) -> por PIN el servidor responde `401` sin cookie; por contraseña la app principal rechaza el acceso, revoca la cookie con `POST /api/auth/logout` y muestra un mensaje indicando que el perfil `REPARTO` solo accede por `/reparto`.
- AF-04: sesión del servidor vence durante la jornada (>12 h con la pestaña abierta o reinicio del servidor en medio del día) -> `ServerSessionBanner` y `VentasSyncIndicator` siguen funcionando como respaldo no bloqueante permitiendo reingresar sin perder trabajo en curso.
- AF-05: solicitud a `/api/auth/users` o `/api/auth/users/:usuario` sin cookie `sh_session` válida -> responde `401`; solicitud con sesión `OPERADOR` o `REPARTO` -> responde `403`; intento de eliminar al último `ADMIN` del servidor o al propio usuario `ADMIN` en sesión -> responde `400` sin modificar `data/usuarios.json`.

## Business Rules
- BR-001: La lista de perfiles con avatares en la pantalla de Ingreso Unificado de `/` se obtiene exclusivamente del almacenamiento local (`AppUser` activos con rol distinto de `REPARTO`); nunca se expone un endpoint HTTP público sin autenticación que liste usuarios del servidor.
- BR-002: Cada usuario local (`AppUser`) cuenta con un identificador de avatar precargado (`avatarId`) elegido de un catálogo offline de avatares distintivos (ícono + color + iniciales); los usuarios sin `avatarId` reciben uno determinista automáticamente, y el perfil seleccionado debe mostrarse visiblemente junto al formulario para impedir el ingreso cruzado de credenciales entre cuentas.
- BR-003: `POST /api/auth/login` acepta `{ usuario, pin }` (PIN de 4 a 6 dígitos) además de `{ usuario, password }`, verificando el PIN con `scrypt` + salt aleatorio y `timingSafeEqual` contra `data/usuarios.json`, aplicando el mismo bloqueo progresivo (`429`) y rechazando con HTTP `403` cualquier intento con PIN proveniente de una dirección que no sea loopback ni red LAN privada (evaluando `x-forwarded-for` si está presente). Las cuentas con rol `REPARTO` nunca pueden autenticarse con PIN en el servidor.
- BR-004: Las llamadas automáticas al servidor al montar `/` (WooCommerce status/snapshot, sync inicial de ventas y backup automático de inicio) permanecen en espera hasta que se resuelva la compuerta de inicio (`GET /api/auth/me` válido, ingreso unificado exitoso o elección explícita de modo local), evitando falsos avisos diarios de "Sesión vencida en el servidor" al abrir la app.
- BR-005: Al autenticarse en el Ingreso Unificado de `/`, nunca se persisten contraseñas ni PINs en texto plano en `localStorage` ni `sessionStorage`; la sesión del servidor mantiene cookie `sh_session` `HttpOnly` + `SameSite=Strict` + duración fija de 12 horas sin renovación por actividad (`FEAT-ENTREGAS-001`), y las cuentas `REPARTO` siguen bloqueadas para `/`.
- BR-006: Los endpoints de gestión de usuarios del servidor (`GET /api/auth/users`, `PUT /api/auth/users/:usuario`, `DELETE /api/auth/users/:usuario`) requieren sesión `sh_session` válida con rol `ADMIN` (`401` sin sesión, `403` para `OPERADOR`/`REPARTO`), jamás devuelven hashes ni salts, escriben `data/usuarios.json` de forma atómica con permisos restrictivos (`0o600`), e impiden eliminar al último `ADMIN` o al propio usuario en sesión (`400`).
- BR-007: Desde Configuración → Usuarios (accesible solo a `ADMIN`), crear, editar (rol `ADMIN`/`OPERADOR`, contraseña, PIN o avatar) o eliminar un usuario actualiza el perfil local y sincroniza automáticamente el usuario/credenciales con el servidor cuando hay sesión `ADMIN` activa, manteniendo la restricción de no ofrecer rol `REPARTO` en dicho formulario (`FEAT-ENTREGAS-003`).

## Acceptance Criteria
- AC-001: GIVEN el servidor con sesión vencida (`GET /api/auth/me` responde `401`) y un usuario `ADMIN` configurado con PIN y contraseña WHEN se abre `/` desde red local THEN no se disparan llamadas previas a `/api/woo/status`, `/api/ventas/sync` ni `/api/backup` antes del login, se muestra la pantalla de Ingreso Unificado con tarjetas de avatares, y al elegir su perfil e ingresar su PIN o contraseña se abre `sh_session` y se accede a la app sin mostrar el banner de sesión vencida.
- AC-002: GIVEN una solicitud `POST /api/auth/login` con `{ usuario, pin }` válidos para un usuario `ADMIN` u `OPERADOR` WHEN proviene de localhost (`127.0.0.1`/`::1`) o red LAN privada (`192.168.x.x`, `10.x.x.x`, `172.16.x.x`) THEN responde `200` con cookie `sh_session`; WHEN proviene de una IP pública o con `x-forwarded-for` público THEN responde `403` sin emitir cookie; WHEN se envían PINs incorrectos repetidos desde red local THEN aplica bloqueo progresivo `429`.
- AC-003: GIVEN una cuenta con rol `REPARTO` en `data/usuarios.json` WHEN intenta autenticarse por PIN en `POST /api/auth/login` desde localhost THEN responde `401` sin emitir cookie; WHEN intenta autenticarse por contraseña desde el Ingreso Unificado de `/` THEN se rechaza el acceso y se ejecuta `POST /api/auth/logout`.
- AC-004: GIVEN múltiples usuarios locales activos (`ADMIN` y `OPERADOR`) con distintos avatares precargados WHEN el usuario selecciona el perfil A en la pantalla de Ingreso Unificado e ingresa el PIN perteneciente al perfil B THEN el acceso se rechaza (no desbloquea la cuenta B) y el selector mantiene visible qué perfil está seleccionado.
- AC-005: GIVEN un usuario autenticado con rol `ADMIN` en `sh_session` WHEN llama a `PUT /api/auth/users/:usuario` creando/actualizando contraseña y PIN, luego consulta `GET /api/auth/users` y finalmente elimina un usuario secundario con `DELETE /api/auth/users/:usuario` THEN `GET` devuelve `{ usuario, rol, hasPin }` sin exponer hashes ni salts, el nuevo usuario puede ingresar con su contraseña y PIN en red local, y `DELETE` rechaza con `400` si intenta borrar al propio `ADMIN` o al último `ADMIN`; WHEN `OPERADOR`, `REPARTO` o un cliente sin cookie llama a `/api/auth/users` THEN recibe `403` o `401` respectivamente.
- AC-006: GIVEN un usuario local sin `avatarId` previo y un usuario creado desde Configuración → Usuarios WHEN se renderiza el selector de perfiles, el encabezado y la pestaña de Usuarios THEN todos muestran un avatar identificador precargado distintivo y el `ADMIN` puede cambiar el avatar desde el catálogo precargado persistiendo la elección en `localStorage`.
- AC-007: GIVEN el servidor apagado o inaccesible al abrir `/` con seguridad local habilitada WHEN el usuario selecciona su perfil e ingresa su PIN o contraseña local válida THEN accede a SalesHub en modo local sin quedar bloqueado.

## Technical Decisions
- **Backend (`server-ventas.js`):**
  - Agregar helper puro `esOrigenRedLocal(req)` que inspecciona `x-forwarded-for` (si existe, toma el primer salto y verifica que sea loopback/LAN) y `req.socket?.remoteAddress` (normalizando prefijo `::ffff:`), aceptando solo loopback (`127.0.0.0/8`, `::1`) y rangos privados RFC1918 / ULA / link-local (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10`).
  - Extender registros en `data/usuarios.json` con campos opcionales `pinSalt` y `pinHash` (scrypt 64 bytes + salt 16 bytes, `timingSafeEqual` y dummy scrypt si falta).
  - En `POST /api/auth/login`: si `pin` viene definido (y `password` vacío), validar `esOrigenRedLocal(req)` (`403` si externo), validar formato 4–6 dígitos y bloquear `REPARTO` (respondiendo `401` tras dummy scrypt), compartiendo `cubetaDe(usuario)` para bloqueo `429`.
  - Agregar endpoints `ADMIN`-only bajo `/api/auth/users`: `GET /api/auth/users`, `PUT /api/auth/users/:usuario` (upsert seguro con `rol`, `password?`, `pin?`, `clearPin?`), `DELETE /api/auth/users/:usuario` (protegiendo último ADMIN y usuario propio), escribiendo `data/usuarios.json` de forma atómica con modo `0o600`. Mantener `404` para cualquier otra subruta desconocida bajo `/api/auth/*`.
- **Avatares (`src/utils/userAvatars.ts`, `src/components/UserAvatar.tsx`, `src/types.ts`):**
  - Agregar `avatarId?: string` en `AppUser` (`src/types.ts`).
  - Definir catálogo de 12 avatares precargados (íconos Lucide + paleta accesible claro/oscuro + fallback de iniciales) con asignación determinista para usuarios existentes y selección automática no repetida al crear nuevos usuarios.
- **Servicio de autenticación unificada (`src/services/unifiedAuthService.ts` + `src/services/userService.ts`):**
  - Exportar helpers testeables para: `checkServerAuthMe`, `loginWithServerPassword`, `loginWithServerPin`, `unifiedAuthenticate`, `listServerUsers`, `syncServerUserUpsert`, `syncServerUserDelete`, más `authenticateUserWithPin(userId, pin)` en `userService.ts` (validación de PIN estrictamente acotada al usuario seleccionado, conservando `authenticateWithPin` por retrocompatibilidad).
  - Recordar únicamente `lastSelectedUsername` en `localStorage` (nunca contraseñas ni PINs).
- **Compuerta de inicio y UI (`src/App.tsx`, `src/components/AuthModal.tsx`, `src/components/Header.tsx`, `src/components/ConfigUsersTab.tsx`, `src/hooks/useWooCommerceSync.ts`, `src/hooks/useVentasSync.ts`):**
  - `App.tsx` mantiene `startupAuthReady` (`false` mientras resuelve `GET /api/auth/me` o mientras el Ingreso Unificado esté abierto al arrancar). `useWooCommerceSync`, `useVentasSync` (sync inicial) y el chequeo de backup de inicio esperan `startupAuthReady === true` antes de disparar peticiones al servidor.
  - Rediseñar `AuthModal.tsx` como pantalla/modal moderno de Ingreso Unificado con: grilla de tarjetas de perfiles con `<UserAvatar>`, banner del perfil activo seleccionado, pestañas `PIN` / `Contraseña` juntas en la misma ventana, toggle "Otro usuario", opción discreta "Continuar solo en modo local" cuando la seguridad local está desactivada o el servidor no responde, y estados claros de carga/error/bloqueo.
  - Conectar `onUnlockSession={handleUnlockSession}` en `App.tsx` y mostrar `<UserAvatar>` + nombre del usuario activo en `Header.tsx`.
  - Extender `ConfigUsersTab.tsx` con selector visual de avatares precargados y sincronización automática con `/api/auth/users` para `ADMIN`.

## Entities Affected
- `server-ventas.js`: `esOrigenRedLocal`, soporte `pinSalt`/`pinHash` en `data/usuarios.json`, `login` con PIN local, endpoints `ADMIN` `/api/auth/users` (`GET`/`PUT`/`DELETE`).
- `src/types.ts`: campo opcional `avatarId?: string` en `AppUser`.
- `src/utils/userAvatars.ts` (nuevo): catálogo de avatares precargados y asignación determinista/sugerida.
- `src/components/UserAvatar.tsx` (nuevo): componente visual reutilizable de avatar identificador.
- `src/services/userService.ts`: persistencia de `avatarId`, `authenticateUserWithPin(userId, pin)`, asignación de avatar al crear/cargar usuarios.
- `src/services/unifiedAuthService.ts` (nuevo): cliente unificado de verificación `me`, login por PIN/contraseña en servidor y CRUD `ADMIN` `/api/auth/users`.
- `src/components/AuthModal.tsx`: pantalla moderna de Ingreso Unificado (selector de perfiles con avatares + PIN y Contraseña integrados).
- `src/components/ConfigUsersTab.tsx`: selector de avatares precargados y sincronización automática con el servidor para `ADMIN`.
- `src/components/Header.tsx`: visualización del avatar y nombre del usuario activo.
- `src/hooks/useWooCommerceSync.ts`, `src/hooks/useVentasSync.ts`, `src/App.tsx`: compuerta de inicio `startupAuthReady` para diferir llamadas automáticas al servidor hasta completar el ingreso y conectar `onUnlockSession` + `currentUser`.
- `src/__tests__/featAuth003.test.tsx` (nuevo): suite completa para Main Flow, AF-01..AF-05, BR-001..BR-007 y AC-001..AC-007.

## Ambiguity Log
- [x] Alcance del ingreso con PIN contra el servidor. Resuelta por el humano en el chat (2026-12-22): habilitado únicamente desde la PC/red local (`localhost`/LAN), exigiendo contraseña completa desde fuera de la red local y con bloqueo progresivo ante fallos.
- [x] Administración de usuarios locales vs servidor. Resuelta por el humano en el chat (2026-12-22): gestión unificada desde Configuración → Usuarios sincronizando automáticamente con el servidor para `ADMIN` sin requerir comandos CLI.
- [x] Estilo de avatares identificadores. Resuelta por el humano en el chat (2026-12-22): catálogo de avatares precargados (íconos + colores distintivos + iniciales) asignados automáticamente y elegibles desde Configuración → Usuarios.

## Completion Map
# [item-id]|[layer]|[test-id]|[agente]|[status]
# Main Flow | functional | functional-tests:FEAT-AUTH-003-main | tester | ✅
# Main Flow | static | static-analysis:FEAT-AUTH-003-main | verifier | ✅
# Main Flow | security | security-scan:FEAT-AUTH-003-main | verifier | ✅
# Main Flow | arch | arch-guard:FEAT-AUTH-003-main | verifier | ✅
# AF-01 | functional | unit-test:FEAT-AUTH-003-af01 | tester | ✅
# AF-02 | functional | unit-test:FEAT-AUTH-003-af02 | tester | ✅
# AF-03 | functional | unit-test:FEAT-AUTH-003-af03 | tester | ✅
# AF-04 | functional | unit-test:FEAT-AUTH-003-af04 | tester | ✅
# AF-05 | functional | unit-test:FEAT-AUTH-003-af05 | tester | ✅
# BR-001 | functional | unit-test:FEAT-AUTH-003-br001 | tester | ✅
# BR-002 | functional | unit-test:FEAT-AUTH-003-br002 | tester | ✅
# BR-003 | functional | unit-test:FEAT-AUTH-003-br003 | tester | ✅
# BR-004 | functional | unit-test:FEAT-AUTH-003-br004 | tester | ✅
# BR-005 | functional | unit-test:FEAT-AUTH-003-br005 | tester | ✅
# BR-006 | functional | unit-test:FEAT-AUTH-003-br006 | tester | ✅
# BR-007 | functional | unit-test:FEAT-AUTH-003-br007 | tester | ✅
# AC-001 | functional | assertion:FEAT-AUTH-003-ac001 | tester | ✅
# AC-002 | functional | assertion:FEAT-AUTH-003-ac002 | tester | ✅
# AC-003 | functional | assertion:FEAT-AUTH-003-ac003 | tester | ✅
# AC-004 | functional | assertion:FEAT-AUTH-003-ac004 | tester | ✅
# AC-005 | functional | assertion:FEAT-AUTH-003-ac005 | tester | ✅
# AC-006 | functional | assertion:FEAT-AUTH-003-ac006 | tester | ✅
# AC-007 | functional | assertion:FEAT-AUTH-003-ac007 | tester | ✅
