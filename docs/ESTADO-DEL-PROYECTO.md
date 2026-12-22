# Estado del Proyecto y de la Sesión — SalesHub

Documento de **handoff**: qué se hizo, cómo quedó el repositorio y qué sigue.
Pensado para retomar el trabajo en cualquier momento (o para que otra persona entienda
el punto exacto en el que está el desarrollo).

**Última actualización:** 2026-12-22
**En curso:** **`FEAT-AUTH-003` (Login unificado con avatares, PIN en red local y gestión unificada de usuarios)** y serie **`FEAT-ENTREGAS` (`001`..`007`)** cerrados en `RESOLVED` (**39 suites / 506 tests** en verde), grafo Graphify al día (`3.060` nodos / `6.072` aristas / `153` comunidades; `npm run graph:doctor` OK) y documentación sincronizada. Quedan pendientes `scripts/check-sdd-version.mjs` y deuda técnica priorizada en `docs/FIXES.md`.
**Versión del proyecto:** 0.0.41
**Commit de cierre:** el último de `master` (`git log -1 --oneline`)
**Repositorio:** https://github.com/CharlyZeta/SalesHub (rama `master`)

---

## 1. Resumen ejecutivo

SalesHub es el sistema de **front-office comercial** (ventas, presupuestos AFIP, remitos,
omnicanalidad y seguimiento de envíos) que complementa al ERP de la firma. En esta sesión
el proyecto pasó de un estado funcional pero con deuda acumulada a un estado **ordenado,
documentado, con lint/CI reales y con arquitectura modularizada y optimizada**.

| Área                       | Estado                                                                         |
| :------------------------- | :----------------------------------------------------------------------------- |
| Calidad                    | `npm run lint` (tsc + ESLint): **0 errores / 0 warnings** · Prettier OK        |
| Tests                      | **39 archivos / 506 tests** (Vitest)                                           |
| Rendimiento                | Chunk principal: **~223 kB** + App **~231 kB** (-72% vs. monolito original)    |
| Dependencias               | **0 ciclos circulares** (Madge, 145 archivos analizados)                       |
| Build                      | Producción OK (Code-Splitting y Rollup `manualChunks`)                         |
| CI / Hooks                 | GitHub Actions manual/PR + hook local `pre-push` (lint, formato, mapa y tests) |
| Sincronización WooCommerce | **Funcionando según la configuración** (validado en uso real)                  |
| Encargos y Demanda         | **Módulo entregado (`FEAT-ENCARGOS-001`)**: Tablero + Lista de Compras         |
| Remitos y Entregas         | **Serie completa `FEAT-ENTREGAS-001..007` + `FEAT-REMITOS-001` en `master`**   |
| Repositorio                | Rama `master` al día (`feat/entregas-servidor` eliminada en local y remoto)    |

---

## 2. Qué se entregó en esta sesión

### 2.1 Infraestructura y despliegue

- **`server.js`** (servidor de producción Node) + **`api-handlers.js`** (capa de API
  compartida): sirve el build estático y expone `/api/backup*` y `/api/tracking/andreani/*`
  tanto en desarrollo como en producción.
- Scripts nuevos: `npm start`, `npm run stable` (build + server, **sin recargas**),
  `npm run dev:stable` (dev sin HMR ni watcher).

### 2.2 Seguridad

- PIN **siempre hasheado** (salt `saleshub::`, con verificación retrocompatible del salt
  legacy), **bloqueo progresivo** por intentos fallidos, **Auth Gate al iniciar** y
  validación que impide habilitar la seguridad con el PIN predeterminado.
- **Sistema de cuentas de usuario y autenticación híbrida (FEAT-AUTH-002)** ✅: perfiles `ADMIN`/`OPERADOR` con credenciales hasheadas (SHA-256 + salt individual), PIN rápido personal de 4-6 dígitos (único por usuario activo), modo de autenticación configurable (híbrido PIN+password vs. solo password), forzar cambio de credenciales en primer login, protección BR-AUTH-005 (siempre al menos un ADMIN activo), persistencia de usuarios con respaldo ante JSON corrupto, y no-mutación del array de usuarios en autenticación. Autorización de pestañas sensibles en `ConfigModal`: "Usuarios & Sesión" y "Permisos & Herramientas" solo visibles cuando `currentRole === 'ADMIN'` o `canWrite('seguridad')` es verdadero (fix de acceso no autorizado a gestión de usuarios/permisos).

### 2.3 Robustez y UX

- **Anti-parpadeo (FOUC)** del tema: el modo oscuro se aplica antes del primer pintado.
- **Borrador autoguardado** del formulario de venta: si la página se recarga, al reabrir se
  recupera la venta a medio cargar (con aviso y opción de descartar).
- **Auto-bloqueo consciente de visibilidad**: cambiar de ventana ya no bloquea la app.
- **Rotación de backups**: 30 copias / mínimo 7 días (disco e IndexedDB), configurable.

### 2.4 Sincronización WooCommerce (Fix A + Fix C + Fix E + Fix D) ✅

- **Fix A**: la programación depende solo de `autoSync` + URL + credenciales; el flag de
  seguridad pasó a restringir únicamente la edición de claves a Operadores.
- **Fix C**: **backoff exponencial** (1 → 30 min) ante fallos, con motivo en el log de
  auditoría y **banner en pantalla** con el próximo reintento.
- **Fix E (W2)**: la sincronización ahora corre **en el servidor** (`server-woo.js` +
  temporizador en `server.js`), así que **funciona con la app cerrada** y **sin CORS**. La
  app publica la configuración, importa el snapshot automáticamente y, si no hay servidor,
  mantiene el modo navegador como respaldo.
- **Fix D (W5)**: la sincronización **combina (merge) en lugar de reemplazar** — conserva
  productos manuales e historial de clientes; y el **modo demo dejó de simular**: ante un
  fallo de la API el error se propaga (el demo requiere `VITE_WOO_DEMO=true`).
- **Validado en uso real:** la sincronización se ejecuta según el intervalo configurado
  (W1 y W4 verificados por el usuario con los logs).

### 2.5 Neutralización de marca y autoría

- Sin rastro de datos del cliente en archivos versionados; defaults neutros; producto
  renombrado a **SalesHub**; autoría **Gerardo Maidana** (`LICENSE` MIT, `package.json`,
  README) e identidad git del repositorio actualizada.

### 2.6 Documentación

- `docs/FIXES.md`: tablero de incidencias (A1–A5, B1–B9, W1–W6) con síntoma, causa,
  solución, verificación y estado.
- `README.md`: badges reales, cobertura al día, modos de ejecución, comportamiento de la
  sincronización y notas de despliegue.
- `CHANGELOG.txt`: entradas `[0.0.10]` a `[0.0.19]` con todo lo anterior.

### 2.7 Commits de la sesión

| Commit    | Contenido                                                                                              |
| :-------- | :----------------------------------------------------------------------------------------------------- |
| `c19abc5` | Servidor de producción, endurecimiento de PIN, refactor de UI, lint y neutralización de marca          |
| `928c756` | Fixes pendientes (CI lint, hooks del mapa, copiado de tracking, retención de backups, datos demo)      |
| `cc0bd74` | Sincronización WooCommerce: respeta la configuración y los fallos dejan de ser silenciosos (Fix A + C) |
| `5989c8c` | Documento de estado del proyecto y de la sesión (handoff)                                              |
| `b00f84a` | Infraestructura automática de ahorro de tokens (AGENTS.md, mapa del código, hooks, chequeos CI)        |
| `0ea7ba2` | Ajuste del diagnóstico del grafo y corrección de un `&` literal en JSX                                 |
| `9f06645` | **W2 / Fix E paso 1**: sincronización de WooCommerce del lado del servidor                             |
| `7d11d9e` | **W2 / Fix E paso 2**: programación en el servidor + importación del snapshot en la app                |
| `d0bdbec` | **W5 / Fix D**: merge en lugar de reemplazo y fin del catálogo demo como falso éxito                   |

### 2.8 Modernización Arquitectónica, Code-Splitting y Descomposición Modular (FEAT-ARCH-001) ✅

- **Code-Splitting y Chunks Diferidos**: Los 10 modales se cargan con `React.lazy()` y `<Suspense>`. Se configuraron `manualChunks` en `vite.config.ts`, logrando una reducción del 74% en el chunk inicial (`301.87 kB` vs `1.16 MB`).
- **Descomposición de Monolitos ("God Components")**: `BudgetModal.tsx`, `SaleFormModal.tsx` y `SpreadsheetGrid.tsx` modularizados en submódulos especializados (`src/components/budget/`, `src/components/sales/`, `src/components/grid/`).
- **Custom Hooks de Dominio**: `useSalesState`, `useWooCommerceSync`, `useCatalogState`, `useSecurityRole` y `useBudgetCalculation` encapsulan el ciclo de vida y reducen `App.tsx` a un orquestador conciso.
- **Storage Repository Pattern**: `src/services/storageRepository.ts` (`IStorageRepository`) unifica y desacopla la persistencia.
- **Grilla Reactiva Aislada**: `GridRow` memoizado con `React.memo` aísla los re-renderizados de edición de celda.

### 2.9 Botón de Validación y Prueba de Google Maps API (FEAT-GEO-002) ✅

- **Prueba en Vivo**: Botón "Probar Clave" con spinner de carga y diagnóstico en tiempo real en la pestaña General & Ventas (`ConfigGeneralTab.tsx`).
- **Servicio de Validación**: `src/utils/googleMapsService.ts` ejecuta geocodificación de prueba contra Google Geocoding API y reporta estados (`OK`, `REQUEST_DENIED`, `OVER_QUERY_LIMIT`, etc.).
- **Toggle de Visibilidad**: Revelar/ocultar caracteres de la clave mediante icono de ojo.
- **Tests Unitarios**: 7 casos de prueba en `src/__tests__/googleMapsService.test.ts` (140 tests totales).

### 2.10 Cobros: libro de pagos parciales, cuenta corriente y recibo de pago ✅

Cuatro contratos SDD-GL entregados y verificados en uso real:

- **FEAT-PAY-001 — libro de pagos.** `Sale.pagos` como libro de movimientos (fecha, monto, medio,
  nota, quién lo registró). `pagado`, `saldo` y `estadoPago` se **derivan** y nunca se persisten.
  Retrocompatible sin migrar datos: `pagos === undefined` ⇒ venta histórica ⇒ pagada; `pagos === []`
  ⇒ venta nueva ⇒ pendiente. Altas y bajas de pago quedan en auditoría.
- **FEAT-PAY-002 — cobros pendientes.** Filtro por estado de pago en la planilla y listado de deuda
  **cross-mes** (ignora el mes en curso) con totales y exportación a PDF vectorial.
- **FEAT-PAY-003 — cuenta corriente.** Extracto por cliente con deuda total, antigüedad, ventas con
  saldo y pagos; PDF sin datos de contacto. Agrupa ventas viejas sin `clienteId` por nombre.
- **FEAT-PAY-004 — recibo de pago.** Comprobante de un pago concreto: cliente, productos, condición
  de pago, parcialidad ("pago 2 de 3"), pagado acumulado y saldo. Numeración determinística
  `REC-<venta>-<pago>`, impresión y PDF (FIX-UI-002 lo dejó **sólo** desde el libro de pagos, no
  desde la fila del registro).

También en esta tanda: **FIX-AUTH-003** (el panel de usuarios quedaba inalcanzable porque el gate
leía `rolActual`, un campo que nadie escribía), **FIX-CI-001/002** (CI manual + hook `pre-push`) y
**FIX-UI-001/002**.

**Metodología:** SDD-GL pasó de v0.3.0 a **v0.6.1**. Los contratos nuevos usan el formato vigente
(`## User Story` con un solo objetivo, presupuesto 7 BR / 8 AC / 5 AF / 9 pasos, `## Inferred
Assumptions`, mapa por capas) y se validan/aprueban con el CLI: `sdd validate`, `sdd approve`,
`sdd review`. `.sdd/config.json` declara `test_dirs: ["src/__tests__"]` para que la cobertura
encuentre los tests.

---

### 2.11 Copias, horario WooCommerce y detalle rápido de cobros (2026-11-18)

- **FIX-BACKUP-001:** las copias nuevas incluyen Encargos. Antes de restaurar se valida la copia;
  una copia antigua sin reservas avisa de la omisión y conserva las actuales. Si ambos destinos
  de guardado fallan, no se avanza la fecha de la última copia exitosa.
- **FIX-WOO-HORA-001:** el próximo intento que informa el servidor usa el mismo cálculo que el
  temporizador (intervalo o espera tras fallo). Se muestra en hora de Buenos Aires.
- **FEAT-COBROS-ITEMS-001:** el número de factura en Cobros pendientes muestra nombres y
  cantidades de los productos de la venta al pasar el puntero o llegar con Tab.

---

### 2.12 Análisis SonarQube a pedido — en pausa para reinicio (2026-11-24)

- Contrato creado y validado: `contracts/FEAT-SONAR-001.md`, actualmente **DRAFT / GATE**. Falta
  aprobación humana explícita para pasar a **APPROVED / LOOP** e implementar archivos.
- Opción elegida: **SonarQube Community Build con Docker**, comando manual `npm run analyze`, sin
  integración automática al pre-commit ni al CI. Alcance: solo código propio; excluir backups,
  `data`, logs, `dist`, `coverage`, `node_modules`, `graphify-out` y mirror de Andreani.
- Cambio previo disponible en el árbol: etiqueta del estado de envío cambió de “Pendiente de
  ingreso” a **“Pendiente”** en [andreaniStatusMapper.ts](../src/utils/andreaniStatusMapper.ts).
  Mapper tests, lint y build estaban en verde; no se hizo commit ni push.
- Estado detectado antes del reinicio: Docker CLI instalado pero daemon apagado; WSL no
  disponible; RAM libre aproximada 1,7 GB sobre 13,9 GB totales. Tras reiniciar, verificar:
  `docker info --format '{{.ServerVersion}}'`, `wsl --status` y memoria disponible. No iniciar
  Docker Desktop ni consumir recursos hasta confirmar capacidad.
- Prompt sugerido al retomar: **“Retomamos SalesHub. Leé AGENTS.md, docs/ESTADO-DEL-PROYECTO.md
  y contracts/FEAT-SONAR-001.md. Confirmá Docker/WSL/RAM y seguimos con FEAT-SONAR-001.”**

---

### 2.13 Servidor de entregas, remitos parciales y puesta al día (2026-12-18)

- **FEAT-ENTREGAS-001 (`RESOLVED`, 24/24):** capa de servidor `server-ventas.js` + `scripts/crear-usuario.mjs` con usuarios propios, login por cookie `sh_session`, roles (`ADMIN`/`OPERADOR`/`REPARTO`), sync/restauración de ventas por `uid`, endpoints de reparto y copia de `data/` en backups.
- **FEAT-REMITOS-001 (`RESOLVED`, 19/19):** remitos parciales (`RemitoParcialModal`, `EntregasPendientesModal`, `remitosParciales.ts`) con control de cantidades pedidas/remitidas/pendientes y aviso en cabecera.
- **Mejoras de UI, geo y accesibilidad:** estado de pago compacto con saldo en la grilla (`PaymentStatusBadge`), `FIX-GEO-004` (coordenadas pegadas sin red y clasificación de respuestas sin consumir cuota), refactor SonarQube de coordenadas y fix a11y en `RemitoParcialModal`.
- **Ordenamiento de ramas y contratos:** integración fast-forward de `feat/entregas-servidor` en `master`, cierre a `RESOLVED` de los contratos ya completados y archivo/cierre de los obsoletos (`01-FIX-0001`, `FIX-SEC-001`).

### 2.14 Protección de API y pausa de servicios por sesión (`FEAT-ENTREGAS-004`, 2026-12-18)

- **FEAT-ENTREGAS-004 (`RESOLVED`, 22/22):** `server-ventas.js` expone `verificarAcceso(req, roles)` y `api-handlers.js` exige sesión (`sh_session`) y rol en todas las rutas `/api/backup*`, `/api/woo*` y `/api/tracking/andreani/*` (`401` sin sesión, `403` sin rol, copia de `data/` no descargable por HTTP, temporizador WooCommerce del servidor independiente de la sesión HTTP).
- **Pausa con aviso en frontend:** coordinador `serverSessionPause.ts` + `useServerSession.ts` + `ServerSessionBanner.tsx` integrados en `backupService.ts`, `useWooCommerceSync.ts`, `WooCommerceModal.tsx`, `andreaniSyncService.ts`, `SpreadsheetGrid.tsx` y `App.tsx`; pausa backups automáticos, WooCommerce y seguimiento Andreani ante sesión vencida o falta de conexión y los reanuda al reingresar.
- **Limpieza de ramas:** eliminada la rama ya integrada `feat/entregas-servidor` en local y remoto.

### 2.15 Interfaces de administración y reparto (`FEAT-ENTREGAS-002`, 2026-12-18)

- **FEAT-ENTREGAS-002 (`RESOLVED`, 24/24):** vistas separadas `/vista-entregas` (`ADMIN`/`OPERADOR`, solo lectura con navegación mensual, acumulado `montoTotal` idéntico a `KpiSummary`, estado vacío y búsqueda global `?cliente=`) y `/reparto` (`REPARTO`/`ADMIN`, lista filtrada por servidor sin precios/totales/pagos/saldo/fecha-hora de entrega, dirección con fallback `"sin dirección cargada"`, observaciones obligatorias en `Rechazado/Cancelado` y cola persistente FIFO por usuario ante fallos de red/5xx/401 y rechazos `400/403/404`).
- **Aislamiento y carga diferida:** `src/main.tsx` resuelve `pathname` (`resolveEntryRoute`) con `React.lazy` sin montar `App` en `/vista-entregas` ni `/reparto`, preservando cualquier otra ruta sin cambios; diseño responsivo `< 768 px` tarjetas / `>= 768 px` tabla.
- **Tests:** 24 pruebas nuevas en `src/__tests__/featEntregas002.test.tsx` (total: 34 suites / 411 tests; `sdd review` 100% 15/15 BR/AC).

### 2.16 Conexión de la app principal con el servidor (`FEAT-ENTREGAS-003`, 2026-12-19)

- **FEAT-ENTREGAS-003 (`RESOLVED`, 24/24):** cierra la serie `FEAT-ENTREGAS` (`001`..`004`). Nuevo servicio `ventasSyncService.ts` + hook `useVentasSync.ts` con asignación/emparejamiento de `uid`, sincronización automática en tandas (`PUT /api/ventas/sync`) al abrir y en cada guardado (alta, edición, pagos, remitos, borrado, importación, restauración), cola persistente de lápidas `{ uid, deleted: true }` que sobrevive a desconexiones, cierre único `POST /api/ventas/restaurar` tras subir tandas (emparejando por `id` en backups antiguos sin `uid` para preservar entregas) y coordinación bidireccional con `serverSessionPause.ts`.
- **UI y seguridad:** indicador `VentasSyncIndicator` en cabecera (`sin conectar` / `sincronizando` / `al día` / `pendiente` / `requiere ingreso`) con reingreso de clave fuera de Configuración para cualquier usuario local, pestaña `ConfigServidorTab` exclusiva en Configuración (rechaza cuentas `REPARTO`, sin guardar clave), y bloqueo fijo de Configuración para `OPERADOR` (`canOpenConfig` + `permissionService`).
- **Tests:** 16 pruebas nuevas en `src/__tests__/featEntregas003.test.tsx` (total: 35 suites / 427 tests; `sdd review` 100% 15/15 BR/AC).

### 2.17 Filtro por estado, exclusión de entregadas y envío híbrido a planta Andreani (`FEAT-ENTREGAS-005`, 2026-12-19)

- **FEAT-ENTREGAS-005 (`RESOLVED`, 24/24):** `server-ventas.js` restringe las entregas pendientes a `"Transporte propio"` y `"Transporte propio a planta Andreani"` con `estadoEnvio === "Pendiente"`, evitando marcar como pendientes ventas ya entregadas en SalesHub o de otros métodos (con limpieza al vuelo para registros legados sin `entregaActualizadaEn` y preservación intacta de marcas ya hechas por reparto).
- **UI (`/vista-entregas` y `/reparto`):** badges neutros (`"Entregado en local / sin reparto"` / `"Sin reparto"`), barra de filtro accesible por estado de entrega (`Todos`, `Pendiente`, `Entregado`, `Rechazado/Cancelado`, `Sin entrega`) preservando el acumulado mensual, estado vacío por filtro con `"Ver todas"` y etiqueta `"A planta Andreani"` en tarjetas y tabla de `/reparto`.
- **Tests:** 21 pruebas nuevas en `src/__tests__/featEntregas005.test.tsx` (total: 36 suites / 448 tests; `sdd review` 100% 15/15 BR/AC).

### 2.18 Orden/diseño colapsable en `/reparto` y retorno de entregas a SalesHub (`FEAT-ENTREGAS-006`, 2026-12-21)

- **FEAT-ENTREGAS-006 (`RESOLVED`, 24/24):** `/reparto` ordena por defecto `Pendiente` (naranja suave, desplegadas) → `Entregado` (verde suave, renglón colapsable con ícono, Nº de venta, cliente, producto o `"Varios"` y fecha `DD/MM/YYYY`) → `Rechazado/Cancelado` (al final, rojo claro legible, colapsable). Al desplegar muestra datos completos y edición.
- **Sincronización de vuelta y refresco:** nuevo `GET /api/ventas/entregas` (`ADMIN`/`OPERADOR`), pull automático en `useVentasSync` (`ventasSyncService.ts`) al abrir, tras sincronizar y al recuperar visibilidad/foco sin bucles de re-subida (`Transporte propio` → `Entregado`, `Transporte propio a planta Andreani` → `Enviado`, `Rechazado/Cancelado` → `No entregado`, `Pendiente` → `Pendiente`); `/vista-entregas` suma botón `"Actualizar"` y refresco automático al recuperar visibilidad.
- **Tests:** 21 pruebas nuevas en `src/__tests__/featEntregas006.test.tsx` (total: 37 suites / 469 tests; `sdd review` 100% 15/15 BR/AC).

### 2.19 Ventana configurable de historial en `/reparto` y `"Pendiente de ingreso"` (`FEAT-ENTREGAS-007`, 2026-12-21)

- **FEAT-ENTREGAS-007 (`RESOLVED`, 20/20):** `GET /api/reparto/ventas?dias=<1..365|todos>` filtra entregas cerradas (`Entregado` / `Rechazado/Cancelado`) por días calendario en zona `America/Argentina/Buenos_Aires`, ordenadas de más reciente a más antigua (las `Pendiente` aparecen siempre sin límite; omitir `dias` mantiene retrocompatibilidad de 1 día; valores inválidos responden `400`).
- **UI y envío híbrido:** selector accesible en la cabecera de `/reparto` con **`Últimos 7 días`** por defecto (`1`, `7`, `15`, `30`, `60`, `90`, `Todas`), persistido en `localStorage` (`sh_reparto_history_days_v1`). `"Transporte propio a planta Andreani"` ingresa a `/reparto` tanto en `"Pendiente"` como en **`"Pendiente de ingreso"`**; `"Andreani"` estándar (retiro en local) sigue excluido.
- **Tests:** 17 pruebas nuevas en `src/__tests__/featEntregas007.test.tsx` (total: 38 suites / 486 tests; `sdd review` 100% 11/11 BR/AC).

### 2.20 Login unificado local/servidor con avatares y PIN en red local (`FEAT-AUTH-003`, 2026-12-22)

- **FEAT-AUTH-003 (`RESOLVED`, 23/23):** compuerta de inicio en `App.tsx` (`resolveStartupGateDecision`) que consulta `GET /api/auth/me` antes de disparar WooCommerce, sync de ventas y backups de inicio, eliminando el banner diario de sesión vencida al ingresar.
- **UI moderna y avatares (`AuthModal.tsx`, `UserAvatar.tsx`, `userAvatars.ts`, `Header.tsx`):** selector visual de perfiles locales activos (`ADMIN`/`OPERADOR`, nunca `REPARTO`, sin exponer listado público en servidor) con 12 avatares precargados offline, banner persistente del perfil seleccionado (`authenticateUserWithPin` acotado al perfil), pestañas `PIN rápido` / `Contraseña` en la misma ventana, respaldo offline en modo local y avatar + nombre del usuario activo en el encabezado.
- **PIN seguro en red local y gestión unificada (`server-ventas.js`, `ConfigUsersTab.tsx`, `unifiedAuthService.ts`):** `POST /api/auth/login` soporta `{ usuario, pin }` (scrypt + salt + `timingSafeEqual` + `429`) solo desde localhost/LAN privada (`403` si externo; `REPARTO` bloqueado). Endpoints `ADMIN`-only (`/api/auth/users` `GET`/`PUT`/`DELETE`, escritura atómica `0o600`, protección último `ADMIN` y usuario propio) sincronizados automáticamente desde Configuración → Usuarios junto al selector de avatares.
- **Tests:** 20 pruebas nuevas en `src/__tests__/featAuth003.test.tsx` (total: 39 suites / 506 tests; `sdd review` 100% 14/14 BR/AC).

---

## 3. Estado técnico actual

- **Stack:** React 19 · TypeScript 5.8 · Vite 6 · Tailwind CSS 4.1 · Recharts · Leaflet ·
  Lucide · Motion. Tooling: Vitest 4.1 · ESLint 10 · Prettier 3.9.
- **Tamaño:** 106 archivos / ~32.565 líneas organizadas y desacopladas (detalle en `docs/MAPA-DEL-CODIGO.md`).
- **Persistencia:** `localStorage` (estado de la app vía `storageRepository`) + IndexedDB y disco (`backups/`), más persistencia en servidor (`data/ventas.json`, `data/usuarios.json`, `data/woo-*.json`) para las vistas de entregas (`/vista-entregas`, `/reparto`), sesiones por cookie (`sh_session`) y sincronización programada de WooCommerce.
- **Datos demo:** desactivados por defecto (`VITE_SEED_DEMO`); una instalación nueva arranca
  vacía.
- **API externas:** WooCommerce REST (catálogo/clientes), Google Maps Geocoding API (geocoding con limitador de cuota mensual),
  Andreani (tracking), WhatsApp `wa.me` y `mailto:`.

---

## 4. Pendientes priorizados

Detalle completo, con causa y plan, en `docs/FIXES.md`.

| Prioridad | ID                     | Pendiente                                                                                                     |
| :-------: | :--------------------- | :------------------------------------------------------------------------------------------------------------ |
|   Media   | **Verificaciones SDD** | Cerrar los tildes `humano` / UI pendientes en 9 contratos `APPROVED/LOOP` ya entregados (`sdd status`)        |
|   Media   | **B8**                 | Endurecimiento: no precargar claves en el modal + revisar defaults de seguridad                               |
|   Media   | **B3 (resto)**         | Tests de componentes UI (requiere `@testing-library/react` + jsdom) y completar cobertura de `wooCommerceApi` |
|   Baja    | **Tooling local**      | Revisar `scripts/check-sdd-version.mjs` (`sdd:check` reporta `vdesconocida`; Graphify ya restaurado y al día) |
|   Baja    | **B2**                 | Migrar los 53 `any` explícitos (regla hoy desactivada en el baseline)                                         |
|   Baja    | **B7**                 | Reemplazar 24 `console.*` por el logger propio o silenciarlos por entorno                                     |
|   Baja    | **B9**                 | Quitar residuos del entorno original (`metadata.json`, `.agents/`, `.superpowers/`, `graphify-out/`)          |
|   Baja    | **W6**                 | Mostrar la "próxima corrida" también cuando todo funciona (hoy se informa en el log)                          |
|  Pausado  | **FEAT-SONAR-001**     | Análisis SonarQube local con Docker bajo demanda (DRAFT/GATE)                                                 |
|  Aparte   | **Carril 1 UI**        | Esc/foco accesible en modales + toasts en lugar de `alert()` (pausado a pedido del usuario)                   |

> **Cerrado y probado:** W1 y W4 (validados en uso real), **W2 / Fix E** (sincronización
> programada en el servidor, con prueba real del temporizador), **W5 / Fix D** (merge sin
> borrados + fin del catálogo demo como falso éxito), **W3 / FIX-W003** (autoguardado con
> debounce y unmount seguro), **B4 / FEAT-ARCH-001** (modernización modular de `BudgetModal`,
> `SaleFormModal`, `SpreadsheetGrid`, `App.tsx`, code-splitting de bundle y tests unitarios).

---

## 5. Comandos útiles

```bash
npm run dev           # desarrollo (Vite, HMR)
npm run dev:stable    # desarrollo sin HMR ni watcher (menos recargas)
npm run stable        # build + servidor de producción (cero recargas automáticas)
npm start             # servir el build ya compilado
npm run lint          # tsc --noEmit + ESLint
npm test              # 39 suites / 506 tests
npm run test:coverage # cobertura (utils + capa de API)
npm run build         # bundle de producción
```

---

## 6. Ahorro de tokens (infraestructura automática)

Objetivo: que cada pedido cueste menos, evitando que el agente "relea" el repositorio.

| Mecanismo                   | Qué hace                                                               | Se activa                                                    |
| :-------------------------- | :--------------------------------------------------------------------- | :----------------------------------------------------------- |
| `AGENTS.md`                 | Protocolo de sesión (orden de lectura, límites, reglas de economía)    | automático: el harness lo carga en cada sesión               |
| `docs/MAPA-DEL-CODIGO.md`   | Índice de 1 fila por archivo (responsabilidad + exports, ~19 KB)       | `npm run map` (se regenera y agrega en cada commit vía hook) |
| Graphify (`graphify-out/`)  | Grafo del código + `GRAPH_REPORT.md` para relaciones y panorama        | `post-commit` reconstruye en segundo plano                   |
| `scripts/graph-doctor.mjs`  | Diagnóstico: grafo, hooks, artefactos, CLI                             | `npm run graph:doctor` (inicio de sesión)                    |
| `scripts/install-hooks.mjs` | Instala los hooks de git (idempotente)                                 | automático en `npm install` (`prepare`)                      |
| CI                          | Verifica mapa al día (`map:check`) y dependencias circulares (`madge`) | en cada push/PR                                              |
| `/compact`                  | Resume el historial para no reenviarlo en cada pedido                  | manual, al cerrar cada milestone                             |

**Reglas de oro para el agente** (están en `AGENTS.md`): localizar antes de leer (grep o
`graphify explain`), no abrir archivos de más de ~300 líneas completos, pedir salidas de
comandos digeridas, editar de forma quirúrgica, delegar exploraciones amplias a subagentes
y no volcar archivos ni JSON enteros en el chat.

---

## 7. Notas operativas (cosas que conviene recordar)

- **Recargas en desarrollo:** el cliente de Vite recarga la página al reconectar su
  WebSocket (pestaña en segundo plano, suspensión de la PC o reinicio del server). Para
  carga de datos sin interrupciones usar `npm run stable`. El borrador de venta evita
  perder lo cargado en cualquier caso.
- **Sincronización WooCommerce:** corre en el **servidor** (`server-woo.js` más el
  temporizador de `server.js`), así que sincroniza con la app cerrada y sin CORS. La app
  publica la configuración al guardar y **importa el snapshot** al abrirse; si el servidor no
  está disponible, sigue el modo navegador. Estado en el modal ("Servidor: sincroniza solo ·
  próxima HH:MM") y errores en el banner + log de auditoría (categoría `WooCommerce`).
- **La sincronización no borra nada (merge):** los productos manuales se conservan, los que
  coinciden por SKU se actualizan manteniendo su id local, y los clientes conservan su
  historial de compras. Los datos del servidor viven en `data/` (config, estado y snapshot),
  **excluido de git**.
- **Verificación sin tienda real:** `node scripts/mock-woo-server.mjs` levanta una API falsa
  de WooCommerce en `http://127.0.0.1:4141` para probar el merge de punta a punta.
- **Backups:** se rotan solos (30 copias / 7 días). `BACKUP_MAX_FILES=0` desactiva la
  rotación.
- **PIN:** si una instalación tenía un PIN en texto plano, se migra a hash al guardar la
  configuración. Los hashes viejos siguen siendo válidos (salt legacy).
- **Datos por defecto:** la empresa arranca como "Mi Empresa" y sin datos fiscales: se
  configuran desde **Configuración → Empresa / Firma**.

---

## 8. Cómo retomar

1. `git pull` y `npm install` (los hooks se reinstalan solos con el script `prepare`).
2. `npm run graph:doctor` → estado del grafo, hooks y artefactos (sin costo de tokens).
3. `npm run lint && npm test` para confirmar que el punto de partida está sano.
4. Elegir el próximo objetivo con `sdd status` o un pendiente de `docs/FIXES.md`
   (tooling local: `graphify` / `sdd:check`, o deuda técnica `B8`, `B3`, `B2`, `B7`, `B9`, `W6`).
5. Al terminar: `npm run map` (o lo hace el hook), actualizar este documento,
   `CHANGELOG.txt`, commitear, pushear y verificar el CI. Cerrar con **`/compact`**.

### Prompt sugerido para la próxima sesión

> “Retomamos SalesHub. Leé `AGENTS.md`, `docs/ESTADO-DEL-PROYECTO.md` y
> `docs/MAPA-DEL-CODIGO.md`, verificá `sdd status` y seguimos con
> **deuda técnica (`B8`, `B3`, `W6`), cierre de checks `humano` SDD o `check-sdd-version.mjs`**.”
