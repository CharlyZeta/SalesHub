import { ENCARGOS_STORAGE_KEY } from '../services/encargosService';
import type { AppConfig, Budget, CatalogProduct, Customer, EncargoItem, Sale, WooCommerceConfig } from '../types';

export interface BackupInput {
  sales: Sale[];
  catalog: CatalogProduct[];
  budgets: Budget[];
  customers: Customer[];
  config: AppConfig;
  wooConfig: WooCommerceConfig;
}

export interface FullAppState extends BackupInput {
  backupVersion: 2;
  encargos: EncargoItem[];
}

type LegacyAppState = BackupInput & { backupVersion?: undefined; encargos?: undefined };
export type RestorableAppState = FullAppState | LegacyAppState;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const hasStrings = (record: Record<string, unknown>, keys: string[]): boolean =>
  keys.every((key) => typeof record[key] === 'string');
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isStringArray = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const recordsMatch = (value: unknown, check: (record: Record<string, unknown>) => boolean): boolean =>
  Array.isArray(value) && value.every((item: unknown) => isRecord(item) && check(item));

const isEncargos = (value: unknown): value is EncargoItem[] =>
  recordsMatch(
    value,
    (item) =>
      hasStrings(item, ['id', 'productoNombre', 'clienteNombre', 'fechaRegistro']) &&
      (item.tipo === 'repuesto' || item.tipo === 'producto') &&
      (item.clienteTipo === 'agendado' || item.clienteTipo === 'prospecto') &&
      isNumber(item.cantidad) &&
      typeof item.estado === 'string' &&
      ['pendiente_compra', 'pedido_proveedor', 'recibido', 'entregado', 'cancelado'].includes(item.estado) &&
      ['productoDescripcion', 'clienteTelefono', 'proveedorSugerido'].every(
        (key) => item[key] === undefined || typeof item[key] === 'string'
      )
  );

export function createBackupState(state: BackupInput, storage: Pick<Storage, 'getItem'> = localStorage): FullAppState {
  const saved = storage.getItem(ENCARGOS_STORAGE_KEY);
  let encargos: unknown = [];
  if (saved !== null) {
    try {
      encargos = JSON.parse(saved);
    } catch {
      throw new Error('No se pudo leer la lista de reservas. No se creó una copia incompleta.');
    }
  }
  if (!isEncargos(encargos)) {
    throw new Error('La lista de reservas tiene un formato inválido. No se creó una copia incompleta.');
  }
  return { ...state, backupVersion: 2, encargos };
}

export function parseBackupState(value: unknown): RestorableAppState {
  if (!isRecord(value)) throw new Error('La copia no tiene un formato válido.');
  const { sales, catalog, budgets, customers, config, wooConfig, backupVersion, encargos } = value;
  if (
    !recordsMatch(
      sales,
      (sale) =>
        hasStrings(sale, ['id', 'fecha', 'clienteNombre']) &&
        isNumber(sale.montoTotal) &&
        recordsMatch(sale.productos, (item) => hasStrings(item, ['id', 'nombre'])) &&
        (sale.pagos === undefined || recordsMatch(sale.pagos, (payment) => isNumber(payment.monto)))
    ) ||
    !recordsMatch(catalog, (product) => hasStrings(product, ['id', 'sku', 'nombre'])) ||
    !recordsMatch(
      budgets,
      (budget) => hasStrings(budget, ['id', 'numeroPresupuesto']) && recordsMatch(budget.items, () => true)
    ) ||
    !recordsMatch(customers, (customer) => hasStrings(customer, ['clienteId', 'nombre', 'apellido'])) ||
    !(isRecord(config) && isStringArray(config.canales) && isStringArray(config.metodosPago)) ||
    !(isRecord(wooConfig) && hasStrings(wooConfig, ['url', 'consumerKey', 'consumerSecret']))
  ) {
    throw new Error('La copia está incompleta o contiene colecciones o configuraciones inválidas.');
  }
  if (backupVersion === 2) {
    if (!isEncargos(encargos)) throw new Error('La copia no contiene una lista de reservas válida.');
  } else if (backupVersion !== undefined || encargos !== undefined) {
    throw new Error('La versión de la copia de seguridad no es compatible.');
  }
  return value as unknown as RestorableAppState;
}

export function backupRestoreWarning(state: RestorableAppState): string {
  return state.backupVersion === 2
    ? 'Esto reemplazará las ventas, clientes, catálogo, presupuestos, configuración y reservas actuales.'
    : 'Esto reemplazará las ventas, clientes, catálogo, presupuestos y configuración actuales.\n\n' +
        'Esta copia anterior no contiene reservas: se conservarán las actuales y no se recuperarán las reservas ausentes.';
}

export function persistRestoredBackup(
  value: unknown,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage
): RestorableAppState {
  const state = parseBackupState(value);
  const entries: [string, unknown][] = [
    ['app_sales_v1', state.sales],
    ['app_catalog_v1', state.catalog],
    ['app_budgets_v1', state.budgets],
    ['app_customers_v1', state.customers],
    ['app_config_v1', state.config],
    ['app_woo_config_v1', state.wooConfig],
  ];
  if (state.backupVersion === 2) entries.push([ENCARGOS_STORAGE_KEY, state.encargos]);

  // Validación, serialización y lectura de originales antes de la primera escritura.
  const writes = entries.map(([key, data]) => ({ key, next: JSON.stringify(data), previous: storage.getItem(key) }));
  const applied: typeof writes = [];
  try {
    for (const write of writes) {
      if (write.next === write.previous) continue;
      storage.setItem(write.key, write.next);
      applied.push(write);
    }
  } catch (error) {
    // localStorage no ofrece transacciones; se revierten los cambios en orden inverso.
    let rollbackFailed = false;
    for (const { key, previous } of applied.reverse()) {
      try {
        if (previous === null) storage.removeItem(key);
        else storage.setItem(key, previous);
      } catch {
        rollbackFailed = true;
      }
    }
    if (rollbackFailed) {
      throw new Error(
        'No se pudo restaurar la copia ni revertir todos los cambios. Revisá el almacenamiento antes de continuar.',
        {
          cause: error,
        }
      );
    }
    throw new Error('No se pudo restaurar la copia. No se aplicaron cambios.', { cause: error });
  }
  return state;
}
