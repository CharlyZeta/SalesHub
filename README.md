# 🚀 SalesHub - Sistema Integral de Gestión de Ventas, Presupuestos y Omnicanalidad

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4.1-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vitest](https://img.shields.io/badge/Vitest-4.1-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)](https://vitest.dev/)
[![Code Coverage](https://img.shields.io/badge/Coverage-76%25-yellowgreen?style=for-the-badge&logo=vitest)](./src/__tests__)
[![CI](https://img.shields.io/github/actions/workflow/status/CharlyZeta/SalesHub/ci.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/CharlyZeta/SalesHub/actions)
[![Node](https://img.shields.io/badge/Node-20-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Leaflet](https://img.shields.io/badge/Leaflet-1.9-199900?style=for-the-badge&logo=leaflet&logoColor=white)](https://leafletjs.com/)
[![WooCommerce](https://img.shields.io/badge/WooCommerce-REST_API-96588A?style=for-the-badge&logo=woocommerce&logoColor=white)](https://woocommerce.com/)
[![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](./LICENSE)

Plataforma de alta velocidad para la gestión comercial omnicanal como herramienta de **front-office**. Diseñado bajo estándares de ingeniería de software para administrar ventas físicas e integraciones e-commerce (WooCommerce / MercadoLibre), emisión de presupuestos oficiales AFIP con conversión a venta, generación de remitos de transporte y entrega directa a clientes por **WhatsApp API (`wa.me`)** y **Correo Electrónico**.

---

![Dashboard Preview](./src/assets/images/app_dashboard_preview_1785184210800.jpg)
_Vista de la interfaz del sistema: Panel de analítica, planilla interactiva de ventas y gestor omnicanal de presupuestos y entregas._

---

## 🎯 Objetivo del Proyecto y Visión General

El propósito principal del sistema es dotar al equipo comercial de la empresa de una herramienta unificada y responsiva que elimine la fricción operativa entre la venta en salón, la tienda e-commerce y el despacho logístico.

---

## 🔄 Complemento al ERP de la Firma

Este sistema **no reemplaza al ERP** de la empresa: actúa como su **herramienta comercial complementaria de captura y operación en el punto de venta**, cubriendo la fricción operativa diaria que el ERP central no resuelve:

| Proceso                 | Complemento comercial (este sistema)                                                | ERP central                       |
| :---------------------- | :---------------------------------------------------------------------------------- | :-------------------------------- |
| **Captura de venta**    | Registro inmediato en salón con edición inline, canales múltiples y ticket promedio | Contabilidad y liquidación fiscal |
| **Presupuestos**        | Cotización AFIP (IVA 21%, IIBB), conversión a venta en 1 clic y envío omnicanal     | No es su foco operativo           |
| **Remitos**             | Generación de Remito X (no válido como factura) al momento del despacho             | Emisión de facturación oficial    |
| **Omnicanalidad**       | Sincronización WooCommerce/MercadoLibre, WhatsApp (`wa.me`) y correo                | Backend de tienda online          |
| **Auditoría operativa** | Logs de trazabilidad de altas, modificaciones y conversiones                        | Auditoría contable/financiera     |
| **Analítica comercial** | KPIs diarios, ticket promedio y canales en tiempo real                              | Reportes contables y de stock     |

**Modelo de integración propuesto:** este sistema actúa como capa de front-office que alimenta al ERP mediante sus exportadores de datos (**CSV / JSON**), la **API de WooCommerce** (sincronización de catálogo y clientes) y la **API de WhatsApp / correo** para la distribución inmediata. Los datos transaccionales (ventas, presupuestos, remitos) pueden ser importados al ERP en lotes vía los archivos exportados o mediante la extensión de la capa de servicios.

### Flujo operativo front-office → ERP

```
Salón / Tienda online (venta, presupuesto, remito)
        │
        ▼
Sistema de Gestión Comercial (esta app)   ──►  Exportadores CSV / JSON
        │                                          API WooCommerce (catálogo/clientes)
        ▼
ERP CENTRAL (facturación, contabilidad, stock)
```

---

### Modelo de Datos Principal

Entidades tipadas en `src/types.ts` (Strict Typing Layer) que modelan el dominio comercial:

| Entidad          | Descripción                                                                                                               | Relaciones clave                           |
| :--------------- | :------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------- |
| `Sale`           | Operación de venta con productos, descuentos, montos, canal, facturación condicional, datos de geolocalización y envío    | 1..n `items`; 1 `Customer`                 |
| `Budget`         | Presupuesto oficial AFIP convertible a venta                                                                              | 1..n `items`; 1 `Customer`; → `Sale` (1:1) |
| `Customer`       | Cliente del directorio con CUIT/DNI, teléfono, dirección por defecto (calle, localidad, provincia) e historial de compras | 1..n `Sale` / `Budget`                     |
| `CatalogProduct` | Producto del catálogo (local o WooCommerce)                                                                               | 1..n ventas/presupuestos                   |
| `LogEntry`       | Entrada de auditoría del sistema                                                                                          | eventos de todos los módulos               |
| `ShippingStatus` | Estado de envío (`Pendiente` / `Pendiente de ingreso` / `Enviado` / `Entregado` / `No entregado`, etc.)                   | 1 `Sale`                                   |
| `UserRole`       | Perfiles RBAC (`ADMIN` / `OPERADOR` / `REPARTO`)                                                                          | control de acceso local y servidor         |

**Persistencia:** `localStorage` (claves `app_sales_v1`, `app_catalog_v1`, `app_budgets_v1`, `app_customers_v1`, `app_config_v1`, `app_woo_config_v1`, `app_theme`, `sh_reparto_history_days_v1`) con operación fluida en la PC principal, copias de seguridad en **IndexedDB** y disco (`./backups` vía `server.js`, retención automática de 30 copias / mínimo 7 días), y persistencia JSON en servidor (`./data/ventas.json`, `./data/usuarios.json`, `./data/woo-*.json`, excluidos de git) para las vistas `/vista-entregas`, `/reparto` y la sincronización programada de WooCommerce.

### Principales Problemas Resueltos:

1. **Desfragmentación de Canales**: Agrupa en una sola planilla interactiva las operaciones del local físico, transferencias bancarias, pedidos e-commerce de WooCommerce y ventas de MercadoLibre con badges visuales de color e íconos dinámicos.
2. **Ciclo de Cotización Ágil**: Permite confeccionar presupuestos profesionales con cálculo AFIP de IVA (21%), percepciones de Ingresos Brutos y bonificaciones, con la capacidad de convertirlos en una **Venta Real en 1 Clic** sin reingreso de datos.
3. **Distribución Omnicanal Inmediata**: Integración directa con la **API de WhatsApp (`wa.me`)** adaptada a la numeración argentina (`+54 9`) y cliente de correo electrónico para compartir presupuestos y ubicaciones geográficas de entrega con detalle de cliente y productos.
4. **Trazabilidad y Auditoría Completa**: Sistema de logs de auditoría en memoria y almacenamiento local que registra cada alta, modificación, conversión y sincronización de API.
5. **Localización y Logística Simplificada**: Geolocalización en mapa interactivo de OpenStreetMap sin costos de API, pin arrastrable para corrección exacta de coordenadas y plantilla de WhatsApp para transportistas y clientes.
6. **Directorio de Clientes de Alto Rendimiento (FIX-C001)**: Indexación $O(1)$ de ventas por cliente mediante `Map`, paginación progresiva en ventana de 40 clientes y búsqueda concurrente no bloqueante (`useDeferredValue`), soportando catálogos de miles de clientes sin saturar la memoria ni congelar la interfaz.
7. **Autoguardado con Debounce de WooCommerce (FIX-W003)**: Persistencia automática tras 900 ms de inactividad y guardado forzado en el desmontaje del componente (`unmount`), impidiendo pérdidas de configuración por cierres accidentales.

---

## 🏗️ Arquitectura de Software y Decisiones de Diseño

El sistema ha sido estructurado siguiendo los principios **SOLID** y una arquitectura por capas desacoplada (_Modular Clean Architecture_), garantizando mantenibilidad, escalabilidad y una alta cobertura de pruebas automatizadas.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        CAPA DE PRESENTACIÓN (UI)                        │
│   React 19 + Tailwind CSS v4 + Lucide Icons + Recharts Analytics        │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │
┌────────────────────────────────────▼────────────────────────────────────┐
│                  CAPA DE ESTADO & REACTIVIDAD LOCAL                     │
│    App.tsx (State Orchestrator) + LocalStorage Cache Persistence        │
└──────────────────┬─────────────────┬──────────────────┬─────────────────┘
                   │                 │                  │
┌──────────────────▼──────┐  ┌───────▼──────────┐  ┌────▼────────────────┐
│   LOGICA DE NEGOCIO     │  │ MÓDULO INTEGRACIÓN│  │ LOGS Y AUDITORÍA    │
│  • Presupuestos & AFIP  │  │ • WooCommerce API│  │ • Logger Engine     │
│  • Remitos de Despacho  │  │ • WhatsApp wa.me │  │ • Custom Event Bus  │
│  • Formateadores ARS    │  │ • Mailto RFC 6068│  │ • Exporter CSV/JSON │
│  • Mapas & Leaflet/OSM  │  │ • Geocoder API   │  │ • Backups Engine    │
└─────────────────────────┘  └──────────────────┘  └─────────────────────┘
```

### Principales Patrones Implementados:

- **Single Responsibility Principle (SRP)**: Cada componente modal (`BudgetModal`, `RemitoModal`, `SendBudgetModal`, `WooCommerceModal`, `SaleLocationMap`) y módulo de utilidad (`formatters.ts`, `budgetDelivery.ts`, `logger.ts`) posee una responsabilidad única y delimitada.
- **Fail-Safe & Graceful Degradation**: Manejo explícito de fallos de red/sesión con backoff exponencial en WooCommerce, cola offline persistente FIFO en `/reparto`, pausa coordinada de servicios del servidor ante sesión vencida (`serverSessionPause.ts`) y red de contención de errores no controlados (`ErrorBoundary` + `logs/server-error.log`).
- **Strict Typing Layer (`src/types.ts`)**: Tipado exhaustivo con interfaces explícitas para `Sale`, `Budget`, `Customer`, `CatalogProduct`, `LogEntry` y `ShippingStatus`.
- **Pure Functional Helpers**: Las funciones de cálculo financiero y formateo de texto (`numberToWords.ts`, `formatCurrency`, `formatWhatsAppPhone`) son puras y 100% probadas unitariamente.

---

## 🌟 Módulos y Funcionalidades del Sistema

### 1. 📊 Planilla Interactiva de Ventas (`SpreadsheetGrid`)

- Tabla de alta densidad inspirada en hojas de cálculo profesionales.
- Badges visuales con colores e íconos específicos por canal de comercialización (Local, WhatsApp, WooCommerce, MercadoLibre, Instagram, etc.) y método de pago (Efectivo, Transferencia, Débito, Crédito, MercadoPago, etc.).
- Edición _inline_ en tiempo real para métodos de pago, canales de venta y estado del envío.
- Filtros dinámicos por mes de emisión y canal de comercialización.
- Acceso instantáneo a emisión de remitos y modificación de operaciones.

### 2. 📝 Registro Rápido de Ventas (`SaleFormModal`)

- Descuento individual (%) por línea de producto con recálculo dinámico en tiempo real del subtotal y total de venta.
- Facturación condicional: bloqueo automático para comprobantes "Sin Factura" y sugerencia de numeración correlativa (`A-0003-00000xxx` y `B-0003-0000xxxx`).
- Buscador interactivo de clientes existentes con despliegue al hacer foco y autocompletado de nombre, apellido, DNI/CUIT, teléfono y domicilio por defecto.
- Opción colapsable para envíos a domicilios alternativos y panel desplegable de mapa.

### 3. 🗺️ Localizador Geográfico y Mapas Interactivos (`SaleLocationMap`)

- Mapa interactivo con **Leaflet + OpenStreetMap** y geocodificación mediante **Google Maps Geocoding API** (`FEAT-GEO-001..003`, `FIX-GEO-004`) con botón de prueba de clave y limitador de cuota mensual configurable.
- Soporte para **pegar coordenadas directamente** sin consumir cuota de API y **Pin Arrastrable (Draggable Marker)** para ajustar con precisión la ubicación de entrega.
- **Compartir por WhatsApp**: Botón directo para enviar la ubicación en formato Google Maps (`https://www.google.com/maps?q=lat,lng`) junto con el nombre del cliente, domicilio, teléfono y lista de productos de la venta.

### 4. 💼 Gestor de Presupuestos & Cotizaciones (`BudgetModal`)

- Creación de presupuestos A/B con numeración correlativa (`PRES-0001-XXXXXX`).
- Buscador autocompletable de productos del catálogo y clientes agendados.
- Desglose oficial con IVA (21%), percepciones y descuentos globales.
- **Conversión en 1-Clic a Venta Real**: Transforma el presupuesto en una venta registrada asociando la factura B/A correspondiente.
- Vista previa e impresión en formato oficial PDF / A4.

### 5. 📱 Envíos Directos por WhatsApp & Correo Electrónico (`SendBudgetModal` & `budgetDelivery.ts`)

- **Procesamiento de Números Argentinos**: Normaliza automáticamente celulares locales (ej. `0342 154883135` → `5493424883135`) cumpliendo los estándares de la API internacional de WhatsApp (`wa.me`).
- Generación de mensajes enriquecidos con emojis, detalle ítem por ítem, importes y datos de la empresa configurada.
- Plantilla de Correo Electrónico lista con asunto oficial y cuerpo estructurado para envío vía `mailto:`.

### 6. 🚚 Remitos de Transporte & Remitos Parciales (`RemitoModal` & `RemitoParcialModal`)

- Generación e impresión de **Remito X - Documento No Válido como Factura**.
- **Remitos parciales (`FEAT-REMITOS-001`)**: control de cantidades pedidas, remitidas y pendientes por ítem con modal de entregas pendientes y aviso en cabecera.
- Incluye datos del transporte/flete, dirección de entrega, desglose de bultos y espacio para firma de conformidad del receptor.

### 7. 🛒 Sincronizador WooCommerce (`WooCommerceModal` & `wooCommerceApi.ts`)

- Configuración de credenciales de API (Consumer Key / Consumer Secret).
- Sincronización bidireccional del catálogo de productos (precios, stock y SKUs).
- Importación automática de clientes de la tienda online al directorio local con extracción proactiva de CUIT/DNI y teléfonos secundarios desde `meta_data`.
- **Combina en lugar de reemplazar**: si un producto coincide por SKU (o nombre) se
  actualizan precio y stock conservando su id local, y los productos manuales o que ya no
  están en la tienda **se conservan**; los clientes mantienen su historial de compras.
- **Sin datos ficticios**: el modo demo está desactivado por defecto (`VITE_WOO_DEMO=true`
  para demos offline); ante un fallo de la API el error se informa en lugar de simular una
  sincronización exitosa.

#### Sincronización automática programada

- **Frecuencia configurable** (1, 2, 4, 6, 12 o 24 h) desde el modal de WooCommerce;
  se persiste con **"Guardar Ajustes"** (el indicador del modal muestra si está
  `Activa cada N h` o `Inactiva`).
- **La programación corre en el servidor** (`server.js`): sincroniza **aunque la aplicación
  esté cerrada** y sin problemas de CORS, porque consulta la API desde Node. La app, al
  abrirse, importa el snapshot resultante. Controlable con `WOO_TICK_MS` y
  `WOO_SCHEDULER=off` (ver `.env.example`).
- **Si no hay servidor** (build estático servido de otra forma), la app mantiene su propio
  programador en el navegador como respaldo.
- **Depende solo de la configuración de WooCommerce** (`autoSync` + URL + credenciales).
  El interruptor _"Bloquear edición de API Keys a Operadores"_ restringe únicamente la
  edición de las claves (perfil Operador); **no** desactiva la automatización.
- **Backoff ante fallos** (navegador y servidor): reintentos a 1, 2, 4, 8, 16 y hasta 30
  minutos, con el motivo registrado en el log de auditoría y un **banner en pantalla** con
  el error y la hora del próximo intento.

### 8. 📈 Panel de Analítica Comercial (`AnalyticsModal` & `KpiSummary`)

- Métricas clave en tiempo real: Facturación mensual total, ticket promedio, total de ventas y canales destacados.
- Gráficos interactivos construidos con **Recharts**: Tendencia de ventas acumuladas y distribución porcentual por canal.

### 9. 📋 Auditoría y Registros de Sistema (`SystemLogsModal` & `logger.ts`)

- Registro cronológico de todos los eventos del sistema (`INFO`, `WARN`, `ERROR`, `SYNC`, `API`, `SALE`, `BUDGET`).
- Filtrado dinámico por nivel de log, categoría, fechas y cuadro de búsqueda en tiempo real.
- Exportación de auditoría en formato JSON y CSV.

### 10. 💳 Cobros Parciales, Cuenta Corriente y Recibos (`FEAT-PAY-001..004`)

- Libro de pagos parciales por venta (`Sale.pagos`) con saldo y estado de pago derivados en tiempo real.
- Listado global de **Cobros Pendientes** cross-mes (con detalle rápido de productos al pasar el puntero/Tab y exportación PDF) y **Cuenta Corriente por Cliente** con antigüedad de deuda.
- Emisión e impresión/PDF de **Recibo de Pago** determinístico (`REC-<venta>-<pago>`) desde el libro de pagos.

### 11. 📦 Encargos y Lista de Compras (`FEAT-ENCARGOS-001`)

- Tablero de pedidos/encargos de clientes con backlog de demanda y generación de **Lista de Compras** para reposición, integrado en las copias de seguridad y restauración segura (`FIX-BACKUP-001`).

### 12. 🚛 Entregas y Panel de Reparto (`/vista-entregas` y `/reparto`, `FEAT-ENTREGAS-001..007`)

- **Sincronización bidireccional con el servidor (`server-ventas.js`)**: la app principal sincroniza ventas por `uid` (`PUT /api/ventas/sync`) y recupera cambios de reparto (`GET /api/ventas/entregas`) actualizando `estadoEnvio` automáticamente sin bucles.
- **Vista de Administración (`/vista-entregas`, roles `ADMIN`/`OPERADOR`)**: solo lectura, navegación por mes o búsqueda global por cliente, KPI mensual y filtro por estado de entrega (`Todos`, `Pendiente`, `Entregado`, `Rechazado/Cancelado`, `Sin entrega`), con botón `"Actualizar"` y refresco automático al volver a la pestaña.
- **Vista de Reparto (`/reparto`, roles `REPARTO`/`ADMIN`)**: optimizada para móvil y escritorio, sin exponer precios ni datos comerciales. Incluye `"Transporte propio"` (`Pendiente`) y envío híbrido `"Transporte propio a planta Andreani"` (`Pendiente` y `Pendiente de ingreso`, con badge `"A planta Andreani"`), dejando afuera `"Andreani"` estándar (retiro en local). Ordena por estado (`Pendiente` arriba en naranja, `Entregado` colapsable en verde, `Rechazado/Cancelado` colapsable en rojo al final), muestra por defecto cerradas de los **últimos 7 días** con selector configurable (`Solo hoy`, `7`, `15`, `30`, `60`, `90` días, `Todas`) y mantiene cola offline FIFO por usuario ante cortes de red.
- **Sesión y seguridad en servidor**: autenticación por cookie `HttpOnly` (`sh_session`), cuentas creadas con `node scripts/crear-usuario.mjs <usuario> <ADMIN|OPERADOR|REPARTO>`, y protección de todas las rutas `/api/*`.

### 13. 🔐 Login Unificado, Avatares, RBAC y Permisos (`FEAT-AUTH-002`, `FEAT-AUTH-003`, `FEAT-RBAC-001`)

- **Ingreso Unificado sin alertas diarias (`FEAT-AUTH-003`)**: compuerta de inicio en `/` que valida `GET /api/auth/me` antes de disparar llamadas automáticas al servidor, selector visual de perfiles locales activos (`ADMIN`/`OPERADOR`, nunca `REPARTO`, sin exponer listados públicos en el servidor) con **12 avatares precargados offline** (ícono + color distintivo + iniciales), pestañas **PIN rápido** y **Contraseña** juntas en la misma ventana y visualización del avatar activo en la cabecera.
- **PIN seguro en red local y gestión unificada**: `POST /api/auth/login` acepta `{ usuario, pin }` (`scrypt` + salt + bloqueo `429`) únicamente desde `localhost`/LAN privada (`403` desde red externa; `REPARTO` bloqueado). Desde **Configuración → Usuarios**, `ADMIN` gestiona avatares y credenciales sincronizando automáticamente con `data/usuarios.json` vía endpoints autenticados (`/api/auth/users`), junto a la matriz de permisos granulares por herramienta (`FEAT-RBAC-001`).

---

## 🧪 Pruebas Automatizadas y Cobertura de Código

El proyecto cuenta con una suite de **39 archivos / 506 tests** implementada con **Vitest** y **V8 Coverage Engine**, cubriendo lógica pura (`src/utils`), servicios de autenticación unificada, sincronización y pagos (`src/services`), servidor HTTP y API (`server-ventas.js`, `api-handlers.js`, `server-woo.js`) y renderizado SSR de vistas clave (`AuthModal`, `RepartoView`, `VistaEntregasView`, etc.).

### Ejecución de Pruebas:

```bash
# Ejecutar todas las pruebas (39 suites / 506 tests)
npm test

# Ejecutar pruebas con reporte de cobertura (Vitest + V8)
npm run test:coverage
```

---

## 🚀 Guía de Instalación y Ejecución Local

### Prerrequisitos:

- **Node.js**: v20.0.0 o superior (LTS recomendado)
- **npm**: v10.0.0 o superior

### Pasos de Instalación:

1. **Clonar el repositorio e instalar dependencias**:

   ```bash
   git clone https://github.com/CharlyZeta/SalesHub.git
   cd SalesHub
   npm install
   ```

2. **Iniciar el Servidor de Desarrollo**:

   ```bash
   npm run dev
   ```

   La aplicación se ejecutará automáticamente en `http://localhost:3000`.

   > **Modos de ejecución y recargas:** el dev server de Vite recarga la página cuando
   > detecta que se cortó su WebSocket (pestaña en segundo plano, suspensión de la PC o
   > reinicio del server) y también al aplicar cambios en archivos. Para carga de datos
   > real sin recargas:
   >
   > - `npm run dev:stable` → levanta el dev server sin HMR ni watcher (menos recargas,
   >   pero el cliente de Vite sigue conectado),
   > - `npm run stable` → **compila y sirve el build de producción** (`server.js`), sin
   >   cliente de Vite: **cero recargas automáticas** (recomendado para operar).
   >
   > Además, el formulario de venta autoguarda un borrador: si la página se recarga igual,
   > al reabrir el modal se recupera la venta a medio cargar (con aviso y opción de descartar).
   >
   > **Datos de demostración:** por defecto una instalación nueva arranca **vacía** (sin
   > ventas/clientes de ejemplo). Para cargar los datos de ejemplo: `VITE_SEED_DEMO=true`
   > (ver `.env.example`).

3. **Verificar Calidad de Código (TypeScript Linter)**:

   ```bash
   npm run lint
   ```

4. **Compilar para Producción**:

   ```bash
   npm run build
   ```

5. **Servir en Producción (Node.js standalone)**:
   ```bash
   npm start   # node server.js  →  http://0.0.0.0:3000
   ```
   `server.js` sirve el build estático (`dist/`) **y** la capa de servicios protegida por sesión
   (`/api/auth/*`, `/api/ventas/*`, `/api/reparto/*`, `/api/backup*`, `/api/woo/*` y
   `/api/tracking/andreani/*`), además de las vistas `/vista-entregas` y `/reparto`.
   Configurable vía variables de entorno: `PORT`, `HOST`, `DIST_DIR` y `DATA_DIR`.
   Para crear cuentas del servidor: `node scripts/crear-usuario.mjs <usuario> <ADMIN|OPERADOR|REPARTO>`.
   La lógica de API es compartida con el dev server a través de `api-handlers.js`.

---

## 📁 Estructura del Proyecto

```
SalesHub/
├── .github/workflows/ci.yml  # Pipeline CI (PR y manual): typecheck + lint, tests, build, mapa y ciclos
├── AGENTS.md                 # Protocolo de sesión para agentes (lectura mínima + SDD-GL v0.6.1)
├── contracts/                # 41 contratos ejecutables bajo protocolo SDD-GL v0.6.1 (Gate/Loop)
│   ├── README.md
│   ├── FEAT-AUTH-002..003.md     # Cuentas locales, login unificado, avatares y PIN en red local
│   ├── FEAT-ENTREGAS-001..007.md # Servidor de ventas, vistas /vista-entregas y /reparto, sync bidireccional
│   ├── FEAT-PAY-001..004.md      # Pagos parciales, cobros pendientes, cuenta corriente y recibos
│   ├── FEAT-REMITOS-001.md       # Remitos parciales y control de entrega pendiente
│   └── ...                       # Encargos, RBAC, Geo, Arch y fixes (ver `npx sdd status`)
├── src/
│   ├── __tests__/            # Suite Vitest (39 suites / 506 tests: utils, servicios, API y vistas)
│   ├── assets/images/        # Capturas e imágenes promocionales
│   ├── components/           # Componentes UI modularizados por dominio
│   │   ├── budget/           # Subcomponentes de presupuestos AFIP
│   │   ├── common/           # ErrorBoundary y piezas compartidas
│   │   ├── entregas/         # /vista-entregas, /reparto, auth shell y helpers
│   │   ├── grid/             # Filas memoizadas y celdas de la planilla
│   │   ├── payments/         # Libro de pagos, cobros pendientes, cuenta corriente y recibo
│   │   ├── sales/            # Subcomponentes del formulario de venta
│   │   └── *.tsx             # Modales, cabecera, KPIs, configuración, encargos y remitos
│   ├── hooks/                # Custom hooks (ventas, catálogo, sync servidor/WooCommerce, seguridad)
│   ├── services/             # Capa de servicios (unifiedAuthService, entregasApi, ventasSyncService, repartoQueue, RBAC)
│   ├── utils/                # Utilidades puras (userAvatars, pagos, remitos, formatters, geo, Andreani, backups, logger)
│   ├── App.tsx               # Orquestador principal de estado
│   ├── main.tsx              # Router de entrada (/, /vista-entregas, /reparto) con React.lazy
│   └── types.ts              # Contratos e interfaces de TypeScript
├── api-handlers.js           # Handlers de API compartidos (dev server + server.js)
├── server-ventas.js          # Sesiones, PIN local, CRUD /api/auth/users, data/ventas.json y API de entregas/reparto
├── server-woo.js             # Sincronización de WooCommerce del lado del servidor (W2/Fix E)
├── server-error-log.js       # Registro seguro de errores no controlados del servidor
├── server.js                 # Servidor de producción Node.js (dist/ + APIs /api/*)
├── docs/ESTADO-DEL-PROYECTO.md # Estado de la sesión: entregado, pendientes y cómo retomar
├── docs/MAPA-DEL-CODIGO.md   # Índice autogenerado del código (npm run map, 106 archivos)
├── docs/FIXES.md             # Registro de correcciones aplicadas y deuda pendiente
├── scripts/                  # Automatización: mapa, diagnóstico, crear-usuario, check SDD y hooks
└── package.json              # Dependencias y scripts
```

---

## 🧠 Flujo de trabajo y ahorro de tokens

El proyecto incluye infraestructura para que **trabajar con agentes de IA cueste menos**:
en lugar de explorar el repositorio leyendo archivos completos, el agente lee índices
compactos y consulta el grafo de conocimiento.

| Mecanismo                            | Qué aporta                                                                                                       | Comando                                       |
| :----------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- |
| **`AGENTS.md`**                      | Protocolo que el agente lee automáticamente al iniciar: orden de lectura, límites y reglas de economía de tokens | — (automático)                                |
| **Mapa del código**                  | Índice con 1 fila por archivo (responsabilidad + exports): ~5 KB en lugar de abrir decenas de archivos           | `npm run map` · `npm run map:check`           |
| **Grafo de conocimiento** (Graphify) | Grafo del código y reporte de arquitectura; permite preguntar por relaciones sin leer archivos                   | `npm run graph:doctor`                        |
| **Hooks de git**                     | `pre-commit` regenera y agrega el mapa; `post-commit` (Graphify) reconstruye el grafo en segundo plano           | se instalan solos en `npm install`            |
| **Chequeos en CI sin costo de IA**   | Verifica que el mapa esté al día y que no haya dependencias circulares                                           | `npm run map:check` · `npm run deps:circular` |
| **Compactación de sesión**           | El harness resume el historial para no reenviarlo en cada pedido                                                 | `/compact`                                    |

**Reglas de oro** (detalladas en `AGENTS.md`): localizar con `grep`/grafo antes de leer,
leer solo el tramo necesario, editar de forma quirúrgica, no volcar logs completos en el
chat y cerrar cada milestone con `/compact` + actualización de `docs/ESTADO-DEL-PROYECTO.md`.

---

## 🔒 Guía Completa de Seguridad y Despliegue en VPS (Subdominio WooCommerce)

Para poner este sistema en producción en el subdominio **`gestion.miempresa.com.ar`** en el mismo VPS donde reside la tienda principal **`miempresa.com.ar`** (WooCommerce / WordPress), se presentan **4 niveles de seguridad integrados**:

### 1. 🛡️ Capa de Aplicación: PIN de Bloqueo y Control de Roles (RBAC)

El sistema incluye un gestor de seguridad integrado en el cliente React:

- **Pantalla de Bloqueo (Auth Gate)**: Exige el PIN configurado para desbloquear la aplicación. Al habilitar la seguridad por primera vez se debe fijar un PIN propio (el PIN predeterminado `1234` de fábrica no es admitido).
- **Perfiles de Acceso (RBAC)**:
  - **Operador**: Registro de ventas, confección de presupuestos, remitos e historial de clientes.
  - **Administrador**: Acceso completo, edición de API Keys de WooCommerce, purga de logs de auditoría y cambio de parámetros.
- **Auto-Bloqueo por Inactividad**: Temporizador configurable (5, 15, 30 o 60 min) que bloquea la sesión automáticamente tras detectar inactividad.
- **Auth Gate al iniciar la aplicación**: con la seguridad habilitada, la app arranca bloqueada pidiendo el PIN (no solo ante bloqueos manuales o por inactividad).
- **Bloqueo progresivo ante intentos fallidos**: tras 3 intentos fallidos el login se bloquea 5 s, tras 5 por 30 s y desde 7 por 60 s (contador persistente en `sessionStorage`).
- **PIN nunca en claro**: solo se persiste el hash (SHA-256). Al habilitar la seguridad no se admite el PIN predeterminado `1234`: se exige fijar un PIN nuevo.

---

### 2. 🔑 Capa Nginx VPS: Autenticación HTTP Basic Auth

Para impedir que usuarios no autorizados descarguen el paquete de la aplicación antes de autenticarse:

```nginx
# En el archivo de configuración de Nginx (/etc/nginx/sites-available/gestion.miempresa.com.ar)
server {
    server_name gestion.miempresa.com.ar;

    location / {
        proxy_pass http://127.0.0.1:3000; # server.js (npm start): sirve dist/ y las APIs /api/*
        auth_basic "Acceso Restringido";
        auth_basic_user_file /etc/nginx/.htpasswd;
    }
}
```

_Para crear las credenciales en el VPS:_ `sudo htpasswd -c /etc/nginx/.htpasswd admin`

---

### 3. 🌐 Capa SSL/TLS & Encabezados de Seguridad (Certbot + HSTS)

Asegura la comunicación cifrada con la tienda WooCommerce en el mismo servidor:

```nginx
# Cifrado SSL mediante Let's Encrypt Certbot
server {
    listen 443 ssl http2;
    server_name gestion.miempresa.com.ar;

    ssl_certificate /etc/letsencrypt/live/gestion.miempresa.com.ar/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/gestion.miempresa.com.ar/privkey.pem;

    # Headers de Seguridad Estricta
    add_header X-Frame-Options "SAMEORIGIN";
    add_header X-XSS-Protection "1; mode=block";
    add_header X-Content-Type-Options "nosniff";
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}
```

---

### 4. 🎯 Capa de Red: Restricción por Dirección IP en Nginx

Permite limitar el acceso al subdominio únicamente desde las IPs estáticas del local u oficinas de la empresa:

```nginx
location / {
    allow 200.55.120.45; # IP Fija Oficina
    allow 190.210.88.12; # IP Fija Depósito
    deny all;
}
```

---

## 🔒 Licencia y Autor

Desarrollado por **Gerardo Maidana** — gerardomaidana@outlook.com

Licencia MIT © 2026 Gerardo Maidana — ver [`LICENSE`](./LICENSE).
