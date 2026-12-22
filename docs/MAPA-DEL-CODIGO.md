# Mapa del Código — SalesHub

> **Archivo generado automáticamente** por `npm run map` (no editar a mano).
> Es el índice que conviene leer **antes** de abrir archivos: una fila por módulo
> con su responsabilidad y sus exports principales.

**Resumen:** 106 archivos · 32.565 líneas.

| Directorio | Archivos | Líneas |
|:--|--:|--:|
| `scripts/` | 7 | 763 |
| `src/` | 3 | 1.628 |
| `src/components/` | 27 | 11.369 |
| `src/components/budget/` | 3 | 976 |
| `src/components/common/` | 2 | 140 |
| `src/components/config/` | 3 | 1.142 |
| `src/components/encargos/` | 2 | 1.222 |
| `src/components/entregas/` | 4 | 2.920 |
| `src/components/grid/` | 3 | 892 |
| `src/components/payments/` | 5 | 931 |
| `src/components/sales/` | 3 | 706 |
| `src/config/` | 1 | 145 |
| `src/data/` | 1 | 364 |
| `src/hooks/` | 9 | 1.385 |
| `src/services/` | 9 | 3.823 |
| `src/utils/` | 24 | 4.159 |

## `scripts/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `check-sdd-version.mjs` | 79 | 1. Verificar instalación / repositorio local del protocolo | — |
| `crear-usuario.mjs` | 71 | Crea un usuario del servidor en data/usuarios.json (FEAT-ENTREGAS-001). | — |
| `fix-completion-maps.mjs` | 45 | Repara los "Completion Map" de contracts/*.md dejando las tareas en líneas | — |
| `generate-code-map.mjs` | 204 | Generador de este mapa (npm run map / map:check) | — |
| `graph-doctor.mjs` | 116 | Diagnóstico del grafo de conocimiento y de los hooks (npm run graph:doctor) | — |
| `install-hooks.mjs` | 183 | Instalación automática de hooks de git (npm install / npm run hooks:install) | — |
| `mock-woo-server.mjs` | 65 | Servidor falso que imita la API REST de WooCommerce (solo para probar el merge). | — |

## `src/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `App.tsx` | 1202 | Orquestador principal: estado global, persistencia, efectos de sync y montaje de modales | (default) |
| `main.tsx` | 56 | Punto de entrada de React (render del árbol en #root) | — |
| `types.ts` | 370 | Modelo de dominio tipado (Sale, Budget, Customer, CatalogProduct, AppConfig, seguridad) | SaleProductItem, SalePayment, SaleRemito, Sale, Customer, CatalogProduct, WooCommerceConfig, ColumnMapping, DateFilterRange, BudgetItem, Budget, AppUser, RolePermissions, SecurityPolicyConfig, SecurityConfig, BackupConfig, CompanyConfig, GoogleMapsUsage, AppConfig, EncargoItem, SaleChannel, PaymentMethod, ShippingMethod, ShippingStatus, InvoiceType, PaymentStatus, DeliveryStatus, UserRole, AuthMode, PermissionLevel, ToolResourceId, ResourcePermissionMap, EncargoTipo, EncargoEstado |

## `src/components/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `AnalyticsModal.tsx` | 319 | Panel de analítica con gráficos Recharts (tendencia y distribución por canal) | AnalyticsModal |
| `AuthModal.tsx` | 710 | Auth Gate: PIN, selección de rol (RBAC) y bloqueo progresivo por intentos | AuthModal, AuthModalProps |
| `BudgetModal.tsx` | 709 | Presupuestos AFIP: ítems, IVA/percepciones, PDF y conversión a venta | BudgetModal |
| `CobrosPendientesModal.tsx` | 239 | — | CobrosPendientesModal, CobrosPendientesModalProps |
| `ConfigBackupsTab.tsx` | 242 | Pestaña Copias de seguridad: backup automático, copia manual y restauración | ConfigBackupsTab, ConfigBackupsTabProps |
| `ConfigEmpresaTab.tsx` | 351 | Pestaña Empresa / Firma: identidad, logo, datos fiscales y puntos de venta | ConfigEmpresaTab, ConfigEmpresaTabProps |
| `ConfigGeneralTab.tsx` | 795 | Pestaña General & Ventas: canales, pagos, envíos, Andreani, numeración e importación | ConfigGeneralTab, ConfigGeneralTabProps |
| `ConfigModal.tsx` | 660 | Configuración del sistema: shell del modal, estado compartido, guardado y pestañas | ConfigModal, ConfigModalVentasSyncProps |
| `ConfigSecurityTab.tsx` | 165 | Pestaña Seguridad & PIN: control de acceso, inactividad y restricciones por rol | ConfigSecurityTab, ConfigSecurityTabProps |
| `CustomerDirectoryModal.tsx` | 507 | Directorio de clientes: búsqueda, historial de compras y alta de clientes | CustomerDirectoryModal |
| `EntregasPendientesModal.tsx` | 222 | — | EntregasPendientesModal, EntregasPendientesModalProps |
| `ExportModal.tsx` | 125 | Exportador de ventas a CSV por rango y canal | ExportModal |
| `Header.tsx` | 349 | Barra superior: marca, KPIs rápidos, accesos a modales, tema y bloqueo de sesión | Header |
| `ImportModal.tsx` | 583 | Importador CSV / pegado desde Google Sheets con mapeo de columnas | ImportModal |
| `KpiSummary.tsx` | 327 | Banner de KPIs mensuales, filtro por mes/canal y configuración de tarjetas visibles | KpiSummary |
| `ProductSearchPicker.tsx` | 238 | Buscador autocompletable de productos del catálogo | ProductSearchPicker, ProductSearchPickerProps |
| `RemitoModal.tsx` | 609 | Remito de entrega/despacho: datos de empresa, transporte, PDF e impresión | RemitoModal |
| `RemitoParcialModal.tsx` | 154 | — | RemitoParcialModal, RemitoParcialModalProps |
| `SaleFormModal.tsx` | 700 | Alta/edición de ventas: cliente, ítems con descuento, facturación, envío y borrador autoguardado | SaleFormModal |
| `SaleLocationMap.tsx` | 316 | Mapa Leaflet/OSM con geocodificación Nominatim y pin arrastrable | SaleLocationMap |
| `SendBudgetModal.tsx` | 373 | Envío omnicanal de presupuestos por WhatsApp (wa.me) y correo (mailto) | SendBudgetModal |
| `ServerSessionBanner.tsx` | 232 | — | ServerSessionBanner |
| `SpreadsheetGrid.tsx` | 596 | Planilla interactiva de ventas: edición inline, filtros, paginación y tracking Andreani | SpreadsheetGrid |
| `SystemLogsModal.tsx` | 425 | Consola de auditoría: filtros por nivel/categoría/fecha y exportación | SystemLogsModal |
| `UserAvatar.tsx` | 106 | — | UserAvatar, UserAvatarProps, UserAvatarSize |
| `VentasSyncIndicator.tsx` | 407 | — | VentasSyncBadge, VentasSyncIndicator, VentasSyncBadgeProps, VentasSyncIndicatorProps |
| `WooCommerceModal.tsx` | 910 | Sincronización WooCommerce: credenciales, catálogo, clientes y programación | WooCommerceModal |

## `src/components/budget/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `BudgetEditorTab.tsx` | 529 | — | BudgetEditorTab, BudgetEditorTabProps |
| `BudgetListTab.tsx` | 143 | — | BudgetListTab, BudgetListTabProps |
| `BudgetPrintPreview.tsx` | 304 | — | BudgetPrintPreview, BudgetPrintPreviewProps |

## `src/components/common/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `ErrorBoundary.tsx` | 105 | El proyecto no tiene `@types/react` instalado, así que `React.Component` llega | ErrorBoundary |
| `PermissionGate.tsx` | 35 | — | PermissionGate, PermissionGateProps |

## `src/components/config/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `ConfigPermissionsTab.tsx` | 259 | — | ConfigPermissionsTab |
| `ConfigServidorTab.tsx` | 302 | — | ConfigServidorTab, ConfigServidorTabProps |
| `ConfigUsersTab.tsx` | 581 | — | ConfigUsersTab, ConfigUsersTabProps |

## `src/components/encargos/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `EncargoFormModal.tsx` | 482 | — | EncargoFormModal |
| `EncargosModal.tsx` | 740 | — | EncargosModal |

## `src/components/entregas/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `EntregasAuthShell.tsx` | 263 | — | EntregasLoginView, EntregasAccessDeniedView, EntregasHeader, EntregasLoginViewProps, EntregasAccessDeniedViewProps, EntregasHeaderProps |
| `entregasHelpers.ts` | 356 | — | DELIVERY_STATUS_OPTIONS, DELIVERY_FILTER_OPTIONS, MAX_OBSERVACIONES_LENGTH, DEFAULT_REPARTO_HISTORY_DAYS, REPARTO_HISTORY_STORAGE_KEY, REPARTO_HISTORY_OPTIONS, parseRepartoHistoryDays, loadRepartoHistoryDays, saveRepartoHistoryDays, formatRepartoHistoryLabel, normalizeDeliveryText, isPlantaAndreaniMethod, isRepartoMethod, getVistaDeliveryBadge, filterVistaEntregasSales, formatDeliveryDateOnly, formatRepartoProductSummary, sortRepartoDisplayItems, resolveEntryRoute, shiftMonthISO, calculateMonthlyTotal, formatCustomerFullName, formatDeliveryAddress, validateRepartoUpdate, projectRepartoDisplayItem, VistaDeliveryBadge, DeliveryAddressSource, RepartoDisplayProduct, RepartoDisplayItem, EntryRoute, DeliveryStatusFilter |
| `RepartoView.tsx` | 1595 | — | RepartoContent, RepartoView, RepartoDraft, RepartoContentProps |
| `VistaEntregasView.tsx` | 706 | — | VistaEntregasContent, VistaEntregasView, VistaEntregasContentProps |

## `src/components/grid/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `GridPagination.tsx` | 82 | — | GridPagination, GridPaginationProps |
| `GridRow.tsx` | 541 | Helper badge color for sales channel | GridRow, GridVisibleColumns, GridRowProps |
| `GridToolbar.tsx` | 269 | — | GridToolbar, GridToolbarProps |

## `src/components/payments/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `CuentaCorrienteModal.tsx` | 208 | — | CuentaCorrienteModal, CuentaCorrienteModalProps |
| `InvoiceProductsTooltip.tsx` | 129 | — | InvoiceProductsTooltip |
| `PaymentStatusBadge.tsx` | 74 | — | PaymentStatusBadge |
| `ReciboPagoModal.tsx` | 267 | — | ReciboPagoModal, ReciboPagoModalProps |
| `SalePaymentsModal.tsx` | 253 | — | SalePaymentsModal, NuevoPagoForm, SalePaymentsModalProps |

## `src/components/sales/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `SaleBillingSection.tsx` | 176 | — | SaleBillingSection, SaleBillingSectionProps |
| `SaleCustomerSection.tsx` | 389 | — | SaleCustomerSection, SaleCustomerSectionProps |
| `SaleProductsSection.tsx` | 141 | — | SaleProductsSection, SaleProductsSectionProps |

## `src/config/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `toolRegistry.ts` | 145 | — | TOOL_REGISTRY, getDefaultOperadorPermissions, getDefaultAdminPermissions, ToolDefinition |

## `src/data/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `initialData.ts` | 364 | Datos semilla opcionales (demo), configuración inicial y empresa por defecto | DEMO_SEED_ENABLED, INITIAL_DEMO_CUSTOMERS, INITIAL_COMPANY_CONFIG, INITIAL_CONFIG, INITIAL_BUDGETS, INITIAL_SALES, INITIAL_CATALOG, INITIAL_WOO_CONFIG |

## `src/hooks/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `useBudgetCalculation.ts` | 61 | — | calculateBudgetItemSubtotal, calculateBudgetTotals, useBudgetCalculation, BudgetCalculationResult |
| `useCatalogState.ts` | 39 | — | useCatalogState, UseCatalogStateReturn |
| `usePermissions.ts` | 73 | — | usePermissions, UsePermissionsReturn |
| `useSalePaymentActions.ts` | 33 | — | useSalePaymentActions |
| `useSalesState.ts` | 287 | — | useSalesState, UseSalesStateProps, UseSalesStateReturn |
| `useSecurityRole.ts` | 118 | — | useSecurityRole, UseSecurityRoleReturn |
| `useServerSession.ts` | 38 | — | useServerSession, UseServerSessionReturn |
| `useVentasSync.ts` | 357 | — | useVentasSync, UseVentasSyncProps, UseVentasSyncReturn |
| `useWooCommerceSync.ts` | 379 | — | useWooCommerceSync, UseWooCommerceSyncProps, UseWooCommerceSyncReturn |

## `src/services/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `encargosService.ts` | 335 | — | ENCARGOS_STORAGE_KEY, ENCARGOS_CHANGED_EVENT, notifyEncargosChanged, getEncargos, saveEncargos, generateEncargoId, addEncargo, updateEncargo, deleteEncargo, getEncargosMetrics, agruparParaCompras, generarMensajeWhatsAppProveedor, generarMensajeWhatsAppCliente, generarUrlWhatsApp, crearProductoDeEncargo, ItemCompraConsolidado, EncargosMetrics |
| `entregasApi.ts` | 184 | — | canAccessRoute, fetchAuthMe, loginServer, logoutServer, fetchVentasPorMes, fetchVentasPorCliente, fetchRepartoVentas, patchRepartoVenta, EntregasSessionUser, RepartoProductItem, RepartoSale, PatchRepartoPayload, FetchLike, EntregasRoute, RepartoHistoryDays, EntregasApiError |
| `permissionService.ts` | 109 | — | PERMISSIONS_STORAGE_KEY, getRolePermissions, saveRolePermissions, resolveUserPermission, canViewTool, canModifyTool |
| `repartoQueue.ts` | 364 | — | REPARTO_QUEUE_STORAGE_KEY, isRetryableQueueError, isRejectedQueueError, isSessionExpiredError, loadRepartoQueue, saveRepartoQueue, enqueueRepartoUpdate, updateRepartoQueueItem, discardRepartoQueueItem, flushRepartoQueue, submitOrEnqueueRepartoUpdate, StorageLike, RepartoQueueItem, EnqueueRepartoInput, FlushRepartoQueueOptions, FlushRepartoQueueResult, SubmitOrEnqueueOptions, SubmitOrEnqueueResult, RepartoQueueSendFn |
| `serverSessionPause.ts` | 325 | Coordinador de pausa y reanudación de servicios dependientes del servidor | getServerSessionPauseState, isServerServicesPaused, subscribeServerSessionPause, reportServerApiFailure, markPendingAutoBackup, onServerSessionResume, onServerSessionLogin, notifyServerSessionActive, resetServerSessionPauseForTests, verifyServerSession, reenterServerSession, ServerSessionUser, ServerSessionPauseState, ServerSessionResumeInfo, VerifyServerSessionResult, ReenterServerSessionResult, ServerPauseReason, ServerServiceKey |
| `storageRepository.ts` | 158 | — | defaultStorageRepository, IStorageRepository, LocalStorageRepository |
| `unifiedAuthService.ts` | 770 | Alias compatibles con las firmas mencionadas en Technical Decisions del contrato. | LAST_SELECTED_USER_KEY, loginWithServerPassword, loginWithServerPin, getLastSelectedUsername, setLastSelectedUsername, resolveStartupGateDecision, checkServerAuthMe, loginServerWithPassword, loginServerWithPin, unifiedAuthenticate, listServerUsers, syncServerUserUpsert, syncServerUserDelete, ServerAuthUser, AllowedServerAuthUser, StartupGateInput, StartupGateDecision, ServerLoginSuccess, ServerLoginFailure, UnifiedAuthenticateParams, UnifiedAuthenticateResult, ServerUserSummary, ServerUserUpsertPayload, ServerAuthRole, AllowedMainAppRole, ServerAuthMeResult, ServerLoginFailureReason, ServerLoginResult, UnifiedAuthMode, UnifiedAuthFailureReason, ListServerUsersResult, SyncServerUserUpsertResult, SyncServerUserDeleteResult |
| `userService.ts` | 414 | — | USERS_STORAGE_KEY, USERS_STORAGE_KEY_CORRUPT, ACTIVE_USER_SESSION_KEY, ACTIVE_USER_SESSION_KEY_LEGACY, DEFAULT_ADMIN_CREDENTIALS, getUsers, hasCorruptedUsers, saveUsers, generateUserId, getActiveSessionUser, setActiveSessionUser, ensureDefaultAdminExists, createUser, updateUser, deleteUser, authenticateWithPassword, authenticateWithPin, authenticateUserWithPin, CreateUserData, UpdateUserData |
| `ventasSyncService.ts` | 1164 | Servicio de sincronización de ventas de la app principal con el servidor | VENTAS_SYNC_STORAGE_KEY, VENTAS_SYNC_BATCH_SIZE, loadVentasSyncState, saveVentasSyncState, resetVentasSyncStateForTests, deriveVentasSyncStatus, generateSaleUid, ensureSalesHaveUids, prepareRestoredSalesWithUids, describeServerRestoreNotice, recordSaleDeletion, markPendingRestore, markPendingSync, buildSyncBatches, mapDeliveryStatusToShippingStatus, applyServerDeliveryUpdates, connectVentasServer, disconnectVentasServer, reenterVentasServer, syncVentasWithServer, fetchServerDeliveryUpdates, StorageLike, VentasSyncPersistedState, VentasSyncTombstone, PrepareRestoredSalesResult, VentasSyncNetworkOptions, ConnectVentasResult, DisconnectVentasResult, SyncVentasOptions, SyncVentasResult, ServerDeliveryUpdate, FetchServerDeliveryUpdatesResult, VentasSyncStatus, VentasSyncServerRole, VentasSyncSalePayload, VentasSyncBatchItem |

## `src/utils/`

| Archivo | Líneas | Responsabilidad | Exports |
|:--|--:|:--|:--|
| `andreaniStatusMapper.ts` | 206 | Mapeo canónico de estados de Andreani a estados del sistema | ANDREANI_CANONICAL_STATUSES, mapAndreaniTrackingStatus, isTerminalStatus, getAndreaniStatusConfig, AndreaniStatusConfig |
| `andreaniSyncService.ts` | 125 | Consulta en lote del tracking de Andreani con caché de 60 s | clearAndreaniTrackingCache, fetchAndreaniTrackingsBulk, AndreaniTrackResult |
| `backupService.ts` | 389 | Backups en IndexedDB y disco (API /api/backup) con rotación | describeBackupDestinations, IDB_RETENTION, saveToIndexedDb, listFromIndexedDb, getFromIndexedDb, deleteFromIndexedDb, pruneIndexedDbBackups, saveToBackend, listFromBackend, getFromBackend, runBackup, listAllBackups, restoreBackup, checkAndTriggerAutoBackup, BackupResult, BackupItem |
| `backupState.ts` | 147 | — | createBackupState, parseBackupState, backupRestoreWarning, persistRestoredBackup, BackupInput, FullAppState, RestorableAppState |
| `budgetDelivery.ts` | 156 | Plantillas de envío de presupuestos (WhatsApp/correo) y normalización de teléfonos | formatWhatsAppPhone, generateBudgetWhatsAppText, generateBudgetEmailSubject, generateBudgetEmailBody, openWhatsAppForBudget, openEmailForBudget |
| `cobrosPendientes.ts` | 56 | — | getVentasPendientes, getResumenCobros, filtrarCobros, cumpleFiltroEstadoPago, ResumenCobros |
| `cuentaCorriente.ts` | 96 | — | claveCliente, nombreClienteDeVenta, getClientesConDeuda, getCuentaCorriente, getPagosDelCliente, CuentaCorrienteResumen, PagoConContexto |
| `customerIndex.ts` | 53 | — | buildSalesCustomerIndex, filterCustomers, CustomerSalesSummary |
| `formatters.ts` | 493 | Formateo ARS/fechas, validaciones de venta, IDs y sanitización de CSV | ARGENTINE_PROVINCES, DEFAULT_PROVINCE, ARGENTINE_PROVINCE_CODES, formatCurrency, formatDate, parseDateToISO, parseAmountString, validateRequiredSaleFields, getCurrentMonthISO, generateSaleId, getMonthYearLabel, exportSalesToCSV, normalizePersonName, resolveArgentineProvince, parseCombinedAddress, parseCustomerIdentityFromWoo, RecordValidationResult |
| `googleMapsService.ts` | 411 | — | getCurrentMonthKey, getGoogleMapsUsageInfo, checkGoogleMapsQuota, recordGoogleMapsRequest, resetGoogleMapsUsage, classifyGeocodeResponse, looksLikeCoordinatePair, parseCoordinatesInput, getStoredAppConfig, saveStoredAppConfig, incrementStoredGoogleMapsUsage, checkStoredGoogleMapsQuota, testGoogleMapsApiKey, GoogleMapsTestResult, GoogleMapsUsageInfo, GoogleGeocodeOutcome |
| `logger.ts` | 129 | Motor de auditoría (localStorage + eventos) con filtros y exportación | getSystemLogs, addSystemLog, clearSystemLogs, filterSystemLogs, exportLogsJSON, exportLogsCSV, LogEntry, LogFilterOptions, LogLevel |
| `numberToWords.ts` | 104 | Conversión de importes a texto (para comprobantes) | numberToWordsSpanish |
| `paymentMethods.ts` | 31 | Medios de pago del modal de cobro (FIX-UI-003). | MEDIOS_SUGERIDOS, resolverMediosPago, medioPorDefecto, normalizarMedio |
| `paymentReceipt.ts` | 148 | — | SIN_DATO, fechaHoyISO, numeroRecibo, armarReciboPago, ReciboProducto, ReciboCliente, ReciboParcialidad, ReciboPago |
| `pdfCobros.ts` | 137 | — | exportarCobrosPendientesPDF |
| `pdfCuentaCorriente.ts` | 149 | — | exportarCuentaCorrientePDF |
| `pdfReciboPago.ts` | 60 | — | exportarReciboPagoPDF |
| `remitosParciales.ts` | 214 | — | formatNumeroRemito, remitosVigentes, remitidoPorProducto, pendientePorProducto, resumenPorProducto, totalesEntrega, validarRemito, siguienteNumero, emitirRemito, anularRemito, ventasConEntregaPendiente, validarEdicionVenta, puedeEliminar, ItemRemito, ResumenProducto, ResultadoValidacion, TotalesEntrega |
| `salePayments.ts` | 113 | — | ESTADO_PAGO_LABEL, round2, esVentaHistorica, getPagos, getTotalCobrado, getSaldo, getEstadoPago, validarPago, generatePaymentId, crearPago, agregarPago, quitarPago, PaymentValidationResult, NuevoPagoInput |
| `security.ts` | 107 | Hash de PIN (SHA-256), verificación retrocompatible y escalada de bloqueo | PIN_SALT, PASSWORD_SALT, isHashedPin, authLockWaitMs, hashPin, verifyPin, hashPassword, verifyPassword |
| `securityAccess.ts` | 50 | — | canManageSecurity, canOpenConfig, hayAdminConCredencialesSeguras, AdminCredencialInput |
| `userAvatars.ts` | 208 | — | USER_AVATAR_PRESETS, getUserInitials, getDefaultAvatarIdForUser, getUserAvatarPresetById, resolveUserAvatar, suggestUnusedAvatarId, UserAvatarPreset, UserAvatarIconName |
| `wooCommerceApi.ts` | 554 | Cliente REST de WooCommerce: productos y clientes paginados | buildWooApiUrl, transformWooProduct, transformWooCustomer, fetchWithCorsProxy, fetchWooCommerceProducts, fetchWooCommerceCustomers, WooProductDTO, WooCustomerDTO |
| `wooScheduleDisplay.ts` | 23 | — | hasActiveWooScheduler, formatWooScheduleTime |

## Documentación de referencia

| Documento | Contenido |
|:--|:--|
| `AGENTS.md` | Protocolo de sesión para agentes (lectura mínima, ahorro de tokens) |
| `docs/ESTADO-DEL-PROYECTO.md` | Estado actual, entregado, pendientes y cómo retomar |
| `docs/FIXES.md` | Registro de correcciones aplicadas y deuda pendiente (IDs) |
| `CHANGELOG.txt` | Historial de versiones |
| `graphify-out/GRAPH_REPORT.md` | Reporte del grafo de conocimiento (comunidades, nodos centrales) |
