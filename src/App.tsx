import React, { useState, useEffect, useRef } from 'react';
import { Header } from './components/Header';
import { ServerSessionBanner } from './components/ServerSessionBanner';
import { VentasSyncIndicator } from './components/VentasSyncIndicator';
import { KpiSummary } from './components/KpiSummary';
import { SpreadsheetGrid } from './components/SpreadsheetGrid';
import { AuthModal } from './components/AuthModal';

// Modales diferidos (Code-Splitting on-demand)
const SaleFormModal = React.lazy(() =>
  import('./components/SaleFormModal').then((m) => ({ default: m.SaleFormModal }))
);
const ImportModal = React.lazy(() => import('./components/ImportModal').then((m) => ({ default: m.ImportModal })));
const AnalyticsModal = React.lazy(() =>
  import('./components/AnalyticsModal').then((m) => ({ default: m.AnalyticsModal }))
);
const CustomerDirectoryModal = React.lazy(() =>
  import('./components/CustomerDirectoryModal').then((m) => ({ default: m.CustomerDirectoryModal }))
);
const WooCommerceModal = React.lazy(() =>
  import('./components/WooCommerceModal').then((m) => ({ default: m.WooCommerceModal }))
);
const ExportModal = React.lazy(() => import('./components/ExportModal').then((m) => ({ default: m.ExportModal })));
const ConfigModal = React.lazy(() => import('./components/ConfigModal').then((m) => ({ default: m.ConfigModal })));
const BudgetModal = React.lazy(() => import('./components/BudgetModal').then((m) => ({ default: m.BudgetModal })));
const RemitoModal = React.lazy(() => import('./components/RemitoModal').then((m) => ({ default: m.RemitoModal })));
const SystemLogsModal = React.lazy(() =>
  import('./components/SystemLogsModal').then((m) => ({ default: m.SystemLogsModal }))
);
const EncargosModal = React.lazy(() =>
  import('./components/encargos/EncargosModal').then((m) => ({ default: m.EncargosModal }))
);
const CobrosPendientesModal = React.lazy(() =>
  import('./components/CobrosPendientesModal').then((m) => ({ default: m.CobrosPendientesModal }))
);
const EntregasPendientesModal = React.lazy(() =>
  import('./components/EntregasPendientesModal').then((m) => ({ default: m.EntregasPendientesModal }))
);
const RemitoParcialModal = React.lazy(() =>
  import('./components/RemitoParcialModal').then((m) => ({ default: m.RemitoParcialModal }))
);
const SalePaymentsModal = React.lazy(() =>
  import('./components/payments/SalePaymentsModal').then((m) => ({ default: m.SalePaymentsModal }))
);
const CuentaCorrienteModal = React.lazy(() =>
  import('./components/payments/CuentaCorrienteModal').then((m) => ({ default: m.CuentaCorrienteModal }))
);

const ModalFallback: React.FC = () => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs">
    <div className="bg-white dark:bg-slate-900 rounded-xl p-6 shadow-2xl flex items-center gap-3 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200">
      <div className="w-6 h-6 border-2 border-indigo-600 dark:border-indigo-400 border-t-transparent rounded-full animate-spin" />
      <span className="text-sm font-medium">Cargando módulo...</span>
    </div>
  </div>
);

import { Sale, Customer, AppConfig, Budget, SaleRemito, AppUser, UserRole } from './types';
import {
  INITIAL_CONFIG,
  INITIAL_BUDGETS,
  DEMO_SEED_ENABLED,
  INITIAL_DEMO_CUSTOMERS,
  INITIAL_WOO_CONFIG,
} from './data/initialData';
import { addSystemLog } from './utils/logger';
import { BackupItem, listAllBackups, restoreBackup, runBackup, checkAndTriggerAutoBackup } from './utils/backupService';
import { backupRestoreWarning, persistRestoredBackup } from './utils/backupState';
import type { RestorableAppState } from './utils/backupState';
import {
  isServerServicesPaused,
  markPendingAutoBackup,
  notifyServerSessionActive,
  onServerSessionResume,
} from './services/serverSessionPause';
import { checkServerAuthMe, resolveStartupGateDecision } from './services/unifiedAuthService';
import { ENCARGOS_CHANGED_EVENT, getEncargosMetrics, notifyEncargosChanged } from './services/encargosService';
import { useCatalogState } from './hooks/useCatalogState';
import { useSecurityRole } from './hooks/useSecurityRole';
import { useWooCommerceSync } from './hooks/useWooCommerceSync';
import { useSalesState } from './hooks/useSalesState';
import { useVentasSync } from './hooks/useVentasSync';
import { useSalePaymentActions } from './hooks/useSalePaymentActions';
import { getVentasPendientes } from './utils/cobrosPendientes';
import { usePermissions } from './hooks/usePermissions';
import { getActiveSessionUser } from './services/userService';
import { canOpenConfig } from './utils/securityAccess';
import {
  describeServerRestoreNotice,
  loadVentasSyncState,
  prepareRestoredSalesWithUids,
  saveVentasSyncState,
} from './services/ventasSyncService';
import {
  anularRemito,
  emitirRemito,
  siguienteNumero,
  validarRemito,
  ventasConEntregaPendiente,
} from './utils/remitosParciales';
import { formatWooScheduleTime } from './utils/wooScheduleDisplay';

export default function App() {
  // Configuración de la aplicación
  const [config, setConfig] = useState<AppConfig>(() => {
    const saved = localStorage.getItem('app_config_v1');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (!parsed.metodosEnvio || !parsed.estadosEnvio) {
          return {
            ...INITIAL_CONFIG,
            ...parsed,
            metodosEnvio: parsed.metodosEnvio || INITIAL_CONFIG.metodosEnvio,
            estadosEnvio: parsed.estadosEnvio || INITIAL_CONFIG.estadosEnvio,
          };
        }
        return parsed;
      } catch (e) {
        console.error(e);
      }
    }
    return INITIAL_CONFIG;
  });

  useEffect(() => {
    localStorage.setItem('app_config_v1', JSON.stringify(config));
  }, [config]);

  // Presupuestos & Clientes
  const [budgets, setBudgets] = useState<Budget[]>(() => {
    const saved = localStorage.getItem('app_budgets_v1');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error(e);
      }
    }
    return DEMO_SEED_ENABLED ? INITIAL_BUDGETS : [];
  });

  useEffect(() => {
    localStorage.setItem('app_budgets_v1', JSON.stringify(budgets));
  }, [budgets]);

  const [customers, setCustomers] = useState<Customer[]>(() => {
    const saved = localStorage.getItem('app_customers_v1');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error(e);
      }
    }
    return DEMO_SEED_ENABLED ? INITIAL_DEMO_CUSTOMERS : [];
  });

  useEffect(() => {
    localStorage.setItem('app_customers_v1', JSON.stringify(customers));
  }, [customers]);

  // Domain Hooks
  const { catalog, setCatalog, handleAddCatalogProduct } = useCatalogState();
  const { currentRole, currentUser, isAuthLocked, handleUnlockRole, handleUnlockSession, handleLockApp } =
    useSecurityRole(config.seguridad);

  // Compuerta de inicio unificada (FEAT-AUTH-003 BR-004 / AC-001):
  // difiere llamadas automáticas al servidor hasta verificar /api/auth/me o completar el ingreso.
  const [startupAuthState, setStartupAuthState] = useState<'checking' | 'gate' | 'ready'>('checking');
  const [startupServerStatus, setStartupServerStatus] = useState<
    'checking' | 'authenticated' | 'unauthenticated' | 'offline'
  >('checking');
  const [startupServerAuthRequired, setStartupServerAuthRequired] = useState(false);
  const startupReady = startupAuthState === 'ready';

  const {
    wooConfig,
    setWooConfig,
    wooSyncStatus,
    setWooSyncStatus,
    serverSync,
    setServerSync,
    wooSyncBackoffRef,
    wooSyncNextAttemptRef,
    handleSyncCatalog,
    handleSyncCustomers,
    localMergePayload,
  } = useWooCommerceSync(
    {
      catalog,
      setCatalog,
      customers,
      setCustomers,
    },
    startupReady
  );

  useEffect(() => {
    let cancelled = false;
    const resolveStartup = async () => {
      const meResult = await checkServerAuthMe();
      if (cancelled) return;

      const syncPersisted = loadVentasSyncState();
      const needsServerSession = Boolean(
        syncPersisted.connected || syncPersisted.hasEverConnected || wooConfig.conectado || config.backup?.autoBackup
      );
      const decision = resolveStartupGateDecision({
        meResult,
        isLocalLocked: isAuthLocked,
        needsServerSession,
      });

      setStartupServerStatus(decision.serverStatus);
      setStartupServerAuthRequired(decision.serverAuthRequired);

      if (meResult.status === 'authenticated' && (meResult.user.rol === 'ADMIN' || meResult.user.rol === 'OPERADOR')) {
        notifyServerSessionActive(meResult.user);
        if (syncPersisted.connected) {
          saveVentasSyncState({
            ...syncPersisted,
            sessionRequired: false,
            serverUser: meResult.user.usuario,
            serverRol: meResult.user.rol,
            lastError: null,
          });
        }
      }

      setStartupAuthState(decision.openGate ? 'gate' : 'ready');
    };

    void resolveStartup();
    return () => {
      cancelled = true;
    };
    // Ejecutar una sola vez al montar la app para resolver la compuerta de inicio (BR-004).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUnifiedUnlockRole = (role: UserRole) => {
    handleUnlockRole(role);
    setStartupServerAuthRequired(false);
    setStartupAuthState('ready');
  };

  const handleUnifiedUnlockSession = (user: AppUser) => {
    handleUnlockSession(user);
    setStartupServerAuthRequired(false);
    setStartupAuthState('ready');
  };

  const handleContinueLocalOnly = () => {
    setStartupServerAuthRequired(false);
    setStartupAuthState('ready');
  };

  // Backup & Recovery States
  const [operationsCount, setOperationsCount] = useState(0);
  const [availableBackup, setAvailableBackup] = useState<BackupItem | null>(null);
  const [showRecoveryBanner, setShowRecoveryBanner] = useState(false);

  const checkAutoBackupAfterOp = async (updatedSales: Sale[]) => {
    const newOpsCount = operationsCount + 1;
    setOperationsCount(newOpsCount);

    const fullState = {
      sales: updatedSales,
      catalog,
      budgets,
      customers,
      config,
      wooConfig,
    };

    const res = await checkAndTriggerAutoBackup(newOpsCount, config, fullState);
    if (res.triggered) {
      const lastBackupDate = new Date().toISOString();
      setConfig((current) =>
        current.backup
          ? { ...current, backup: { ...current.backup, lastBackupDate, lastBackupFilename: res.filename } }
          : current
      );
    }
  };

  const ventasSyncActionsRef = useRef<{
    notifySalesChanged: (nextSales: Sale[]) => void;
    notifySaleDeleted: (deletedSale: Sale, nextSales: Sale[]) => void;
  }>({
    notifySalesChanged: () => undefined,
    notifySaleDeleted: () => undefined,
  });

  const {
    sales,
    setSales,
    editingSale,
    setEditingSale,
    selectedMonth,
    setSelectedMonth,
    selectedChannelFilter,
    setSelectedChannelFilter,
    showAllMonths,
    setShowAllMonths,
    handleSaveSale,
    handleDeleteSale,
    handleUpdateInlineSale,
    handleImportSales,
    handleConvertBudgetToSale,
    handleSyncAndreaniTrackings,
  } = useSalesState({
    config,
    setCustomers,
    setBudgets,
    onAfterOperation: checkAutoBackupAfterOp,
    onSalesMutated: (nextSales) => ventasSyncActionsRef.current.notifySalesChanged(nextSales),
    onSaleDeleted: (deletedSale, nextSales) => ventasSyncActionsRef.current.notifySaleDeleted(deletedSale, nextSales),
  });

  // FEAT-ENTREGAS-003: sincronización automática de ventas con el servidor (no bloqueante).
  const [syncErrorNotice, setSyncErrorNotice] = useState<string | null>(null);
  const ventasSync = useVentasSync({
    sales,
    setSales,
    onSyncError: (error) => setSyncErrorNotice(error),
    startupReady,
  });
  useEffect(() => {
    ventasSyncActionsRef.current = {
      notifySalesChanged: ventasSync.notifySalesChanged,
      notifySaleDeleted: ventasSync.notifySaleDeleted,
    };
  }, [ventasSync.notifySalesChanged, ventasSync.notifySaleDeleted]);

  useEffect(() => {
    if (ventasSync.status === 'al día' || ventasSync.status === 'sin conectar') {
      setSyncErrorNotice(null);
    }
  }, [ventasSync.status]);

  // Modals visibility state
  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [isRemitoOpen, setIsRemitoOpen] = useState(false);
  const [remitoSale, setRemitoSale] = useState<Sale | null>(null);
  const [remitoParcial, setRemitoParcial] = useState<SaleRemito | null>(null);
  // FEAT-REMITOS-001: entregas pendientes y emisión de remitos parciales.
  const [isEntregasOpen, setIsEntregasOpen] = useState(false);
  const [remitoParcialSaleId, setRemitoParcialSaleId] = useState<string | null>(null);
  const remitoParcialSale = sales.find((s) => s.id === remitoParcialSaleId) ?? null;
  const { canWrite } = usePermissions(currentRole);
  const puedeEscribirVentas = canWrite('ventas');
  const entregasPendientesCount = ventasConEntregaPendiente(sales).length;
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(false);
  const [isCustomersOpen, setIsCustomersOpen] = useState(false);
  const [isWooCommerceOpen, setIsWooCommerceOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const puedeAbrirConfig = canOpenConfig(currentRole, Boolean(config.seguridad?.seguridadHabilitada));

  useEffect(() => {
    if (!puedeAbrirConfig && isConfigOpen) {
      setIsConfigOpen(false);
    }
  }, [puedeAbrirConfig, isConfigOpen]);
  const [isBudgetOpen, setIsBudgetOpen] = useState(false);
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const [isEncargosOpen, setIsEncargosOpen] = useState(false);
  const [encargosPendientesCount, setEncargosPendientesCount] = useState<number>(0);
  // FEAT-PAY-002: listado de cobros pendientes y registro de pagos desde ahí.
  const [isCobrosOpen, setIsCobrosOpen] = useState(false);
  const [cobrosSaleId, setCobrosSaleId] = useState<string | null>(null);
  const cobrosSale = sales.find((s) => s.id === cobrosSaleId) ?? null;
  const [cuentaClave, setCuentaClave] = useState<string | null>(null);
  const cobrosPendientesCount = getVentasPendientes(sales).length;
  const nextServerWooTime = formatWooScheduleTime(serverSync.nextRunAt);
  const nextBrowserWooTime = formatWooScheduleTime(wooSyncStatus.nextAttemptAt);
  const hasServerWooError = Boolean(serverSync.available && serverSync.autoSync && serverSync.lastError);
  const { addPayment, removePayment } = useSalePaymentActions(handleUpdateInlineSale);

  // Compartir la definición de pendientes con el tablero de encargos.
  useEffect(() => {
    const updateCount = () => {
      const { pendientes, pedidos } = getEncargosMetrics();
      setEncargosPendientesCount(pendientes + pedidos);
    };
    updateCount();
    window.addEventListener(ENCARGOS_CHANGED_EVENT, updateCount);
    window.addEventListener('storage', updateCount);
    return () => {
      window.removeEventListener(ENCARGOS_CHANGED_EVENT, updateCount);
      window.removeEventListener('storage', updateCount);
    };
  }, []);

  // Theme state
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('app_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });

  useEffect(() => {
    localStorage.setItem('app_theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const latestBackupStateRef = useRef({
    sales,
    catalog,
    budgets,
    customers,
    config,
    wooConfig,
  });
  useEffect(() => {
    latestBackupStateRef.current = {
      sales,
      catalog,
      budgets,
      customers,
      config,
      wooConfig,
    };
  }, [sales, catalog, budgets, customers, config, wooConfig]);

  // Al reingresar tras una pausa de sesión/conexión, ejecutar el backup automático pendiente (AC-008).
  useEffect(() => {
    return onServerSessionResume(async ({ pendingAutoBackup }) => {
      if (!pendingAutoBackup) return;
      const currentState = latestBackupStateRef.current;
      if (!currentState.config.backup?.autoBackup) return;
      try {
        const res = await runBackup(currentState);
        if (!res.successServer && isServerServicesPaused()) {
          markPendingAutoBackup(true);
          return;
        }
        if (res.successServer || res.successIndexedDb) {
          const lastBackupDate = new Date().toISOString();
          setConfig((current) =>
            current.backup
              ? { ...current, backup: { ...current.backup, lastBackupDate, lastBackupFilename: res.filename } }
              : current
          );
        }
      } catch (e) {
        console.error('Error al ejecutar backup automático pendiente tras reingresar:', e);
      }
    });
  }, []);

  // Verificación de backups al inicio (espera compuerta de inicio FEAT-AUTH-003 BR-004)
  const hasRunStartupBackupRef = useRef(false);
  useEffect(() => {
    if (!startupReady || hasRunStartupBackupRef.current) return;
    hasRunStartupBackupRef.current = true;
    const initBackupChecks = async () => {
      const salesInLocalStorage = localStorage.getItem('app_sales_v1');
      if (!salesInLocalStorage || JSON.parse(salesInLocalStorage).length === 0) {
        try {
          const list = await listAllBackups();
          if (list.length > 0) {
            setAvailableBackup(list[0]);
            setShowRecoveryBanner(true);
          }
        } catch (e) {
          console.error('Error al buscar backups para recuperación:', e);
        }
      }

      const savedConfig = localStorage.getItem('app_config_v1');
      if (savedConfig) {
        try {
          const parsedConfig = JSON.parse(savedConfig);
          if (parsedConfig.backup?.autoBackup && parsedConfig.backup?.periodicity === 'startup') {
            if (isServerServicesPaused()) {
              markPendingAutoBackup(true);
              return;
            }

            const currentSales = JSON.parse(localStorage.getItem('app_sales_v1') || '[]');
            const currentCatalog = JSON.parse(localStorage.getItem('app_catalog_v1') || '[]');
            const currentBudgets = JSON.parse(localStorage.getItem('app_budgets_v1') || '[]');
            const currentCustomers = JSON.parse(localStorage.getItem('app_customers_v1') || '[]');
            const currentWoo = JSON.parse(localStorage.getItem('app_woo_config_v1') || 'null') || INITIAL_WOO_CONFIG;

            const fullState = {
              sales: currentSales,
              catalog: currentCatalog,
              budgets: currentBudgets,
              customers: currentCustomers,
              config: parsedConfig,
              wooConfig: currentWoo,
            };

            const res = await runBackup(fullState);
            if (!res.successServer && isServerServicesPaused()) {
              markPendingAutoBackup(true);
              return;
            }
            if (res.successServer || res.successIndexedDb) {
              const lastBackupDate = new Date().toISOString();
              setConfig((current) =>
                current.backup
                  ? { ...current, backup: { ...current.backup, lastBackupDate, lastBackupFilename: res.filename } }
                  : current
              );
            }
          }
        } catch (e) {
          console.error('Error en backup automático al inicio:', e);
        }
      }
    };

    initBackupChecks();
  }, [startupReady]);

  const handleEmitirRemito = (sale: Sale, items: { productoId: string; cantidad: number }[], nota: string) => {
    if (!puedeEscribirVentas) return 'No tenés permiso para emitir remitos.';
    const validacion = validarRemito(sale, items);
    if (!validacion.ok) return validacion.error;
    const usuario = getActiveSessionUser()?.username ?? 'sistema';
    const numero = siguienteNumero(sales, config.ultimoNumeroRemito);
    const nueva = emitirRemito(sale, items, nota, usuario, new Date(), numero);
    const updatedSales = sales.map((s) => (s.id === sale.id ? nueva : s));
    setSales(updatedSales);
    ventasSync.notifySalesChanged(updatedSales);
    setConfig((current) => ({ ...current, ultimoNumeroRemito: Math.max(current.ultimoNumeroRemito ?? 0, numero) }));
    const remito = nueva.remitos![nueva.remitos!.length - 1];
    addSystemLog('INFO', 'Remitos', `Remito ${remito.numero} emitido en venta #${sale.id} por ${usuario}`);
    setRemitoParcialSaleId(null);
    setRemitoParcial(remito);
    setRemitoSale(nueva);
    setIsRemitoOpen(true);
    return undefined;
  };

  const handleAnularRemito = (sale: Sale, remitoId: string, motivo: string) => {
    if (!puedeEscribirVentas) {
      alert('No tenés permiso para anular remitos.');
      return;
    }
    const usuario = getActiveSessionUser()?.username ?? 'sistema';
    try {
      const nueva = anularRemito(sale, remitoId, motivo, usuario);
      const updatedSales = sales.map((s) => (s.id === sale.id ? nueva : s));
      setSales(updatedSales);
      ventasSync.notifySalesChanged(updatedSales);
      addSystemLog('WARN', 'Remitos', `Remito anulado en venta #${sale.id} por ${usuario}: ${motivo}`);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'No se pudo anular el remito.');
    }
  };

  const handleRestoreState = (restoredState: RestorableAppState) => {
    const prepared = prepareRestoredSalesWithUids(restoredState.sales, sales);
    const restored = persistRestoredBackup({
      ...restoredState,
      sales: prepared.sales,
    });
    setSales(restored.sales);
    setCatalog(restored.catalog);
    setBudgets(restored.budgets);
    setCustomers(restored.customers);
    setConfig(restored.config);
    setWooConfig(restored.wooConfig);
    if (restored.backupVersion === 2) notifyEncargosChanged();

    ventasSync.notifySalesRestored(restored.sales);

    setShowRecoveryBanner(false);
    setAvailableBackup(null);
    addSystemLog(
      'INFO',
      'RESTORE',
      restored.backupVersion === 2
        ? 'Base de datos y reservas restauradas.'
        : 'Base de datos restaurada. La copia no incluía reservas; se conservaron las existentes.'
    );
  };

  const handleRestoreStateFromBanner = async () => {
    if (availableBackup) {
      try {
        const restoredState = await restoreBackup(availableBackup);
        const prepared = prepareRestoredSalesWithUids(restoredState.sales, sales);
        const serverNotice = describeServerRestoreNotice(prepared, ventasSync.state.connected);
        const warningText = serverNotice
          ? `${backupRestoreWarning(restoredState)}\n\n${serverNotice}`
          : backupRestoreWarning(restoredState);
        if (!confirm(`¿Restaurar la copia "${availableBackup.filename}"?\n\n${warningText}`)) {
          return;
        }
        handleRestoreState({ ...restoredState, sales: prepared.sales });
      } catch (error) {
        alert(`Error al restaurar copia: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const handleSaveConfig = (newConfig: AppConfig) => {
    // El contador de remitos no se edita en Configuración: se conserva el vigente.
    setConfig((current) => ({ ...newConfig, ultimoNumeroRemito: current.ultimoNumeroRemito }));
    addSystemLog('INFO', 'Configuración', 'Actualizada configuración de canales y métodos de pago');
  };

  const handleSaveBudget = (budgetToSave: Budget) => {
    const exists = budgets.some((b) => b.id === budgetToSave.id);
    if (exists) {
      setBudgets((prev) => prev.map((b) => (b.id === budgetToSave.id ? budgetToSave : b)));
      addSystemLog('BUDGET', 'Presupuestos', `Presupuesto modificado: ${budgetToSave.numeroPresupuesto}`, {
        total: budgetToSave.importeTotal,
      });
    } else {
      setBudgets((prev) => [budgetToSave, ...prev]);
      addSystemLog('BUDGET', 'Presupuestos', `Nuevo presupuesto emitido: ${budgetToSave.numeroPresupuesto}`, {
        cliente: budgetToSave.razonSocialNombre,
        total: budgetToSave.importeTotal,
      });
      const numVal = parseInt(budgetToSave.comprobanteNumero) || config.ultimoNumeroPresupuesto;
      if (numVal > config.ultimoNumeroPresupuesto) {
        setConfig((prev) => ({
          ...prev,
          ultimoNumeroPresupuesto: numVal,
        }));
      }
    }
  };

  const handleDeleteBudget = (budgetId: string) => {
    setBudgets((prev) => prev.filter((b) => b.id !== budgetId));
    addSystemLog('WARN', 'Presupuestos', `Presupuesto eliminado ID: ${budgetId}`);
  };

  const handleAddCustomer = (newCust: Customer) => {
    setCustomers((prev) => [newCust, ...prev]);
  };

  const handleQuickAddSale = () => {
    setEditingSale(null);
    setIsSaleModalOpen(true);
  };

  const handleNewSaleFromEncargo = (data: {
    clienteNombre: string;
    clienteTelefono?: string;
    productoNombre: string;
    cantidad: number;
    precio: number;
  }) => {
    setIsEncargosOpen(false);
    const matchedCustomer = customers.find(
      (c) => c.nombre.toLowerCase().trim() === data.clienteNombre.toLowerCase().trim()
    );
    const newSaleDraft: Partial<Sale> = {
      fecha: new Date().toISOString().split('T')[0],
      clienteId: matchedCustomer ? matchedCustomer.id : 'CLI-EVENTUAL',
      clienteNombre: matchedCustomer
        ? `${matchedCustomer.nombre} ${matchedCustomer.apellido || ''}`.trim()
        : data.clienteNombre,
      clienteTelefono: data.clienteTelefono || matchedCustomer?.telefono || '',
      clienteEmail: matchedCustomer?.email || '',
      clienteDniCuit: matchedCustomer?.cuitDni || '',
      clienteDireccion: matchedCustomer?.direccion || '',
      clienteLocalidad: matchedCustomer?.localidad || '',
      clienteProvincia: matchedCustomer?.provincia || 'Misiones',
      clienteCodigoPostal: matchedCustomer?.codigoPostal || '',
      productos: [
        {
          id: `PROD-${Date.now()}`,
          nombre: data.productoNombre,
          cantidad: data.cantidad,
          precioUnitario: data.precio,
          subtotal: data.cantidad * data.precio,
        },
      ],
      montoTotal: data.cantidad * data.precio,
      numeroFactura: '',
      tipoFactura: 'Ticket',
      metodoPago: config.metodosPago?.[0] || 'Efectivo',
      canal: config.canales?.[0] || 'Local',
      metodoEnvio: config.metodosEnvio?.[0] || 'Retiro en Local',
      estadoEnvio: 'Entregado',
      notas: `Generado desde Encargo: ${data.productoNombre}`,
    };
    setEditingSale(newSaleDraft as Sale);
    setIsSaleModalOpen(true);
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-sans select-none transition-colors duration-200">
      {/* 1. Header Toolbar */}
      <Header
        currentMonthIso={selectedMonth}
        totalMonthSales={sales
          .filter((s) => s.fecha.startsWith(selectedMonth))
          .reduce((acc, s) => acc + s.montoTotal, 0)}
        monthSalesCount={sales.filter((s) => s.fecha.startsWith(selectedMonth)).length}
        onOpenNewSale={() => {
          setEditingSale(null);
          setIsSaleModalOpen(true);
        }}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenAnalytics={() => setIsAnalyticsOpen(true)}
        onOpenCustomers={() => setIsCustomersOpen(true)}
        onOpenWooCommerce={() => setIsWooCommerceOpen(true)}
        onOpenExport={() => setIsExportOpen(true)}
        onOpenBudget={() => setIsBudgetOpen(true)}
        onOpenEncargos={() => setIsEncargosOpen(true)}
        encargosPendientesCount={encargosPendientesCount}
        onOpenCobros={() => setIsCobrosOpen(true)}
        cobrosPendientesCount={cobrosPendientesCount}
        onOpenEntregas={() => setIsEntregasOpen(true)}
        entregasPendientesCount={entregasPendientesCount}
        onOpenConfig={() => {
          if (puedeAbrirConfig) setIsConfigOpen(true);
        }}
        canOpenConfig={puedeAbrirConfig}
        ventasSyncIndicator={
          <VentasSyncIndicator
            status={ventasSync.status}
            connected={ventasSync.state.connected}
            serverUser={ventasSync.state.serverUser}
            serverRol={ventasSync.state.serverRol}
            lastSyncAt={ventasSync.state.lastSyncAt}
            lastError={ventasSync.state.lastError}
            pendingDeletionsCount={ventasSync.state.pendingDeletions.length}
            hasPendingRestore={ventasSync.state.pendingRestoreUids !== null}
            onSyncNow={() => ventasSync.triggerSync()}
            onReenter={ventasSync.reenter}
          />
        }
        onOpenLogs={() => setIsLogsOpen(true)}
        onLockApp={handleLockApp}
        currentRole={currentRole}
        currentUsername={currentUser?.username}
        currentUser={currentUser}
        wooConnected={wooConfig.conectado}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Server Session / Connection Pause Banner (FEAT-ENTREGAS-004) */}
      <ServerSessionBanner />

      {/* Ventas Sync Error Notice (FEAT-ENTREGAS-003: AF-01, AC-005 — no bloqueante) */}
      {syncErrorNotice && ventasSync.status === 'pendiente' && (
        <div
          role="status"
          aria-live="polite"
          className="bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-100 border-b border-amber-300 dark:border-amber-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm" aria-hidden="true">
              ⚠️
            </span>
            <span className="leading-snug">
              <strong>No se pudieron sincronizar las ventas con el servidor.</strong> Motivo:{' '}
              <span>{syncErrorNotice}</span>. Los cambios quedaron guardados en local y se reintentarán automáticamente.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void ventasSync.triggerSync()}
              className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-bold px-3 py-1 rounded transition-colors cursor-pointer"
            >
              Reintentar ahora
            </button>
            <button
              type="button"
              onClick={() => setSyncErrorNotice(null)}
              className="font-bold px-2 py-1 opacity-80 hover:opacity-100 cursor-pointer"
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {/* Recovery Banner */}
      {showRecoveryBanner && availableBackup && (
        <div className="bg-amber-500 text-white px-4 py-2 flex items-center justify-between text-xs font-semibold shadow-md shrink-0 border-b border-amber-600 select-none animate-pulse">
          <div className="flex items-center gap-2">
            <span className="text-sm">⚠️</span>
            <span>
              Se detectó que la base de datos local está vacía. Sin embargo, hay una copia de seguridad disponible del{' '}
              {new Date(availableBackup.date).toLocaleString()} ({availableBackup.filename}).
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleRestoreStateFromBanner}
              className="bg-white hover:bg-slate-100 text-amber-900 font-bold px-3 py-1 rounded shadow-xs transition-colors cursor-pointer"
            >
              Restaurar Copia
            </button>
            <button
              onClick={() => setShowRecoveryBanner(false)}
              className="text-white/80 hover:text-white font-bold px-2 py-1 cursor-pointer"
            >
              Ignorar
            </button>
          </div>
        </div>
      )}

      {/* WooCommerce Auto-Sync Failure Banner */}
      {(hasServerWooError ||
        (wooSyncStatus.failureCount > 0 && wooConfig.autoSync && !(serverSync.available && serverSync.autoSync))) && (
        <div className="bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-100 border-b border-amber-300 dark:border-amber-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm">⚠️</span>
            <span className="truncate">
              {hasServerWooError ? (
                <>
                  <strong>Sincronización automática (servidor) fallando.</strong> Último error:{' '}
                  <span className="font-mono">{serverSync.lastError}</span>.
                  {nextServerWooTime ? (
                    <>
                      {' '}
                      Próximo intento: <strong>{nextServerWooTime} (Buenos Aires)</strong>.
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <strong>Sincronización automática con WooCommerce fallando</strong> (intento{' '}
                  {wooSyncStatus.failureCount}).
                  {wooSyncStatus.lastError ? (
                    <>
                      {' '}
                      Último error: <span className="font-mono">{wooSyncStatus.lastError}</span>.
                    </>
                  ) : null}
                  {nextBrowserWooTime ? (
                    <>
                      {' '}
                      Próximo reintento: <strong>{nextBrowserWooTime} (Buenos Aires)</strong>.
                    </>
                  ) : null}
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setIsWooCommerceOpen(true)}
              className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-900/40 font-bold px-3 py-1 rounded transition-colors cursor-pointer"
            >
              Revisar WooCommerce
            </button>
            <button
              onClick={() => {
                wooSyncBackoffRef.current = 0;
                wooSyncNextAttemptRef.current = 0;
                setWooSyncStatus({ failureCount: 0 });
                setServerSync((prev) => ({ ...prev, lastError: null }));
              }}
              className="font-bold px-2 py-1 opacity-80 hover:opacity-100 cursor-pointer"
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {/* 2. Monthly Cumulative KPI Banner */}
      <KpiSummary
        sales={sales}
        selectedMonth={selectedMonth}
        onMonthChange={setSelectedMonth}
        selectedChannelFilter={selectedChannelFilter}
        onChannelFilterChange={setSelectedChannelFilter}
        showAllMonths={showAllMonths}
        onShowAllMonthsChange={setShowAllMonths}
      />

      {/* 3. Main Interactive High-Density Spreadsheet Table */}
      <SpreadsheetGrid
        sales={sales}
        onEditSale={(sale) => {
          setEditingSale(sale);
          setIsSaleModalOpen(true);
        }}
        onDeleteSale={handleDeleteSale}
        onQuickAddSale={handleQuickAddSale}
        onUpdateInlineSale={handleUpdateInlineSale}
        onPrintRemito={(sale) => {
          setRemitoSale(sale);
          setIsRemitoOpen(true);
        }}
        selectedChannelFilter={selectedChannelFilter}
        onChannelFilterChange={setSelectedChannelFilter}
        canales={config.canales}
        metodosPago={config.metodosPago}
        estadosEnvio={config.estadosEnvio}
        andreaniHash={config.andreaniHash}
        onSyncAndreaniTrackings={handleSyncAndreaniTrackings}
        selectedMonth={selectedMonth}
        showAllMonths={showAllMonths}
        currentRole={currentRole}
      />

      {/* 4. Modals & Drawers */}
      {isSaleModalOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <SaleFormModal
            isOpen={isSaleModalOpen}
            onClose={() => {
              setIsSaleModalOpen(false);
              setEditingSale(null);
            }}
            onSave={handleSaveSale}
            existingSale={editingSale}
            existingSaleIds={sales.map((s) => s.id)}
            customers={customers}
            catalog={catalog}
            canales={config.canales}
            metodosPago={config.metodosPago}
            metodosEnvio={config.metodosEnvio}
            estadosEnvio={config.estadosEnvio}
            googleMapsApiKey={config.googleMapsApiKey}
            onPrintRemito={(sale) => {
              setRemitoSale(sale);
              setIsRemitoOpen(true);
            }}
          />
        </React.Suspense>
      )}

      {isImportOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <ImportModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} onImportSales={handleImportSales} />
        </React.Suspense>
      )}

      {isAnalyticsOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <AnalyticsModal isOpen={isAnalyticsOpen} onClose={() => setIsAnalyticsOpen(false)} sales={sales} />
        </React.Suspense>
      )}

      {isCustomersOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <CustomerDirectoryModal
            isOpen={isCustomersOpen}
            onClose={() => setIsCustomersOpen(false)}
            customers={customers}
            sales={sales}
            onAddCustomer={handleAddCustomer}
          />
        </React.Suspense>
      )}

      {isWooCommerceOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <WooCommerceModal
            isOpen={isWooCommerceOpen}
            onClose={() => setIsWooCommerceOpen(false)}
            config={wooConfig}
            onUpdateConfig={setWooConfig}
            catalog={catalog}
            onAddCatalogProduct={handleAddCatalogProduct}
            customers={customers}
            onSyncCatalog={handleSyncCatalog}
            onSyncCustomers={handleSyncCustomers}
            currentRole={currentRole}
            blockCredentialEditing={Boolean(config?.seguridad?.bloquearSincronizacionWooCommerce)}
            localData={localMergePayload()}
          />
        </React.Suspense>
      )}

      {isExportOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <ExportModal
            isOpen={isExportOpen}
            onClose={() => setIsExportOpen(false)}
            sales={sales}
            currentMonthIso={selectedMonth}
          />
        </React.Suspense>
      )}

      {isConfigOpen && puedeAbrirConfig && (
        <React.Suspense fallback={<ModalFallback />}>
          <ConfigModal
            isOpen={isConfigOpen}
            onClose={() => setIsConfigOpen(false)}
            config={config}
            onSaveConfig={handleSaveConfig}
            onOpenImport={() => setIsImportOpen(true)}
            onRestoreBackup={handleRestoreState}
            currentRole={currentRole}
            ventasSync={{
              status: ventasSync.status,
              connected: ventasSync.state.connected,
              serverUser: ventasSync.state.serverUser,
              serverRol: ventasSync.state.serverRol,
              lastSyncAt: ventasSync.state.lastSyncAt,
              lastError: ventasSync.state.lastError,
              pendingDeletionsCount: ventasSync.state.pendingDeletions.length,
              hasPendingRestore: ventasSync.state.pendingRestoreUids !== null,
              onConnect: ventasSync.connect,
              onDisconnect: ventasSync.disconnect,
              onSyncNow: () => ventasSync.triggerSync(),
            }}
            fullAppState={{
              sales,
              catalog,
              budgets,
              customers,
              config,
              wooConfig,
            }}
          />
        </React.Suspense>
      )}

      {isBudgetOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <BudgetModal
            isOpen={isBudgetOpen}
            onClose={() => setIsBudgetOpen(false)}
            budgets={budgets}
            customers={customers}
            catalog={catalog}
            config={config}
            onSaveBudget={handleSaveBudget}
            onDeleteBudget={handleDeleteBudget}
            onConvertToSale={handleConvertBudgetToSale}
          />
        </React.Suspense>
      )}

      {isEncargosOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <EncargosModal
            isOpen={isEncargosOpen}
            onClose={() => setIsEncargosOpen(false)}
            customers={customers}
            catalog={catalog}
            config={config}
            onUpdateCatalog={setCatalog}
            onNewSaleWithItem={handleNewSaleFromEncargo}
          />
        </React.Suspense>
      )}

      {isRemitoOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <RemitoModal
            isOpen={isRemitoOpen}
            onClose={() => {
              setIsRemitoOpen(false);
              setRemitoSale(null);
              setRemitoParcial(null);
            }}
            sale={remitoSale}
            remito={remitoParcial}
            onNuevoParcial={
              puedeEscribirVentas
                ? (s) => {
                    setIsRemitoOpen(false);
                    setRemitoParcial(null);
                    setRemitoSale(null);
                    setRemitoParcialSaleId(s.id);
                  }
                : undefined
            }
            customers={customers}
            config={config}
          />
        </React.Suspense>
      )}

      {isEntregasOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <EntregasPendientesModal
            sales={sales}
            canWrite={puedeEscribirVentas}
            onClose={() => setIsEntregasOpen(false)}
            onNuevoRemito={(s) => {
              setIsEntregasOpen(false);
              setRemitoParcialSaleId(s.id);
            }}
            onImprimirRemito={(s, r) => {
              setIsEntregasOpen(false);
              setRemitoSale(s);
              setRemitoParcial(r);
              setIsRemitoOpen(true);
            }}
            onAnularRemito={handleAnularRemito}
          />
        </React.Suspense>
      )}

      {remitoParcialSale && (
        <React.Suspense fallback={<ModalFallback />}>
          <RemitoParcialModal
            sale={remitoParcialSale}
            onClose={() => setRemitoParcialSaleId(null)}
            onConfirm={(items, nota) => handleEmitirRemito(remitoParcialSale, items, nota)}
          />
        </React.Suspense>
      )}

      {isLogsOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <SystemLogsModal isOpen={isLogsOpen} onClose={() => setIsLogsOpen(false)} currentRole={currentRole} />
        </React.Suspense>
      )}

      {isCobrosOpen && (
        <React.Suspense fallback={<ModalFallback />}>
          <CobrosPendientesModal
            sales={sales}
            empresa={config.empresa}
            onClose={() => setIsCobrosOpen(false)}
            onOpenPayments={(s) => {
              // FIX-UI-003: el modal de pagos va por encima del listado; se cierra
              // el contenedor para que el formulario quede visible.
              setIsCobrosOpen(false);
              setCobrosSaleId(s.id);
            }}
            onOpenCuentaCorriente={(clave) => {
              // Un solo modal a la vez: la cuenta corriente se abre sobre la planilla,
              // no sobre el listado (si no, el pago vuelve a quedar detrás). FIX-UI-003.
              setIsCobrosOpen(false);
              setCuentaClave(clave);
            }}
          />
        </React.Suspense>
      )}

      {cuentaClave && (
        <React.Suspense fallback={<ModalFallback />}>
          <CuentaCorrienteModal
            sales={sales}
            clave={cuentaClave}
            empresa={config.empresa}
            onClose={() => setCuentaClave(null)}
            onOpenPayments={(s) => {
              setCuentaClave(null);
              setCobrosSaleId(s.id);
            }}
          />
        </React.Suspense>
      )}

      {cobrosSale && (
        <React.Suspense fallback={<ModalFallback />}>
          <SalePaymentsModal
            sale={cobrosSale}
            metodosPago={config.metodosPago}
            onClose={() => setCobrosSaleId(null)}
            onAdd={(input) => addPayment(cobrosSale, input)}
            onRemove={(pagoId) => {
              if (window.confirm('¿Eliminar este pago? El saldo de la venta se recalcula.'))
                removePayment(cobrosSale, pagoId);
            }}
          />
        </React.Suspense>
      )}

      <AuthModal
        isOpen={isAuthLocked || startupAuthState === 'gate'}
        isInitialLock={startupAuthState === 'gate'}
        serverAuthRequired={startupServerAuthRequired}
        serverStatus={startupServerStatus}
        onUnlock={handleUnifiedUnlockRole}
        onUnlockSession={handleUnifiedUnlockSession}
        onContinueLocalOnly={!config.seguridad?.seguridadHabilitada ? handleContinueLocalOnly : undefined}
        securityConfig={
          config.seguridad || {
            seguridadHabilitada: true,
            modoAutenticacion: 'hibrido_pin_o_password',
            pinAcceso: '1234',
            tiempoInactividadMinutos: 15,
            modoProduccionVPS: true,
            bloquearSincronizacionWooCommerce: true,
            bloquearBorradoLogs: true,
          }
        }
      />
    </div>
  );
}
