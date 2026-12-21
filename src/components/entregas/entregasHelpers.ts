import type { DeliveryStatus, Sale } from '../../types';
import type { RepartoHistoryDays, RepartoSale } from '../../services/entregasApi';

export type { RepartoHistoryDays };

export type EntryRoute = 'vista-entregas' | 'reparto' | 'app';

export const DELIVERY_STATUS_OPTIONS: readonly DeliveryStatus[] = ['Pendiente', 'Entregado', 'Rechazado/Cancelado'];

export type DeliveryStatusFilter = 'Todos' | 'Pendiente' | 'Entregado' | 'Rechazado/Cancelado' | 'Sin entrega';

export const DELIVERY_FILTER_OPTIONS: readonly DeliveryStatusFilter[] = [
  'Todos',
  'Pendiente',
  'Entregado',
  'Rechazado/Cancelado',
  'Sin entrega',
];

export interface VistaDeliveryBadge {
  label: string;
  category: Exclude<DeliveryStatusFilter, 'Todos'>;
  isNoDelivery: boolean;
}

export const MAX_OBSERVACIONES_LENGTH = 1000;

export const DEFAULT_REPARTO_HISTORY_DAYS: RepartoHistoryDays = 7;

export const REPARTO_HISTORY_STORAGE_KEY = 'sh_reparto_history_days_v1';

export const REPARTO_HISTORY_OPTIONS: readonly { value: RepartoHistoryDays; label: string }[] = [
  { value: 1, label: 'Solo hoy' },
  { value: 7, label: 'Últimos 7 días' },
  { value: 15, label: 'Últimos 15 días' },
  { value: 30, label: 'Últimos 30 días' },
  { value: 60, label: 'Últimos 60 días' },
  { value: 90, label: 'Últimos 90 días' },
  { value: 'todos', label: 'Todas' },
];

export function parseRepartoHistoryDays(raw: unknown): RepartoHistoryDays {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw >= 1 && raw <= 365) {
      return raw;
    }
    return DEFAULT_REPARTO_HISTORY_DAYS;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'todos') {
      return 'todos';
    }
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (parsed >= 1 && parsed <= 365) {
        return parsed;
      }
    }
  }
  return DEFAULT_REPARTO_HISTORY_DAYS;
}

export function loadRepartoHistoryDays(storage?: Pick<Storage, 'getItem'> | null): RepartoHistoryDays {
  try {
    const target = storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage;
    if (!target) {
      return DEFAULT_REPARTO_HISTORY_DAYS;
    }
    return parseRepartoHistoryDays(target.getItem(REPARTO_HISTORY_STORAGE_KEY));
  } catch {
    return DEFAULT_REPARTO_HISTORY_DAYS;
  }
}

export function saveRepartoHistoryDays(days: RepartoHistoryDays, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage;
    if (!target) {
      return;
    }
    target.setItem(REPARTO_HISTORY_STORAGE_KEY, String(parseRepartoHistoryDays(days)));
  } catch {
    // Ignorar errores de almacenamiento (modo privado / cuota excedida).
  }
}

export function formatRepartoHistoryLabel(days: RepartoHistoryDays): string {
  const normalized = parseRepartoHistoryDays(days);
  const match = REPARTO_HISTORY_OPTIONS.find((option) => option.value === normalized);
  if (match) {
    return match.label;
  }
  return `Últimos ${normalized} días`;
}

export function normalizeDeliveryText(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

export function isPlantaAndreaniMethod(metodoEnvio?: string | null): boolean {
  return normalizeDeliveryText(metodoEnvio) === 'transporte propio a planta andreani';
}

export function isRepartoMethod(metodoEnvio?: string | null): boolean {
  const normalized = normalizeDeliveryText(metodoEnvio);
  return normalized === 'transporte propio' || normalized === 'transporte propio a planta andreani';
}

export function getVistaDeliveryBadge(
  sale: Pick<Sale, 'estadoEntrega' | 'estadoEnvio' | 'metodoEnvio'>
): VistaDeliveryBadge {
  if (
    sale.estadoEntrega === 'Pendiente' ||
    sale.estadoEntrega === 'Entregado' ||
    sale.estadoEntrega === 'Rechazado/Cancelado'
  ) {
    return {
      label: sale.estadoEntrega,
      category: sale.estadoEntrega,
      isNoDelivery: false,
    };
  }
  if (normalizeDeliveryText(sale.estadoEnvio) === 'entregado') {
    return {
      label: 'Entregado en local / sin reparto',
      category: 'Sin entrega',
      isNoDelivery: true,
    };
  }
  return {
    label: 'Sin reparto',
    category: 'Sin entrega',
    isNoDelivery: true,
  };
}

export function filterVistaEntregasSales(sales: Sale[], filter: DeliveryStatusFilter): Sale[] {
  if (filter === 'Todos') {
    return sales;
  }
  return sales.filter((sale) => getVistaDeliveryBadge(sale).category === filter);
}

export interface DeliveryAddressSource {
  envioDomicilioDiferente?: boolean;
  entregaDireccion?: string;
  entregaLocalidad?: string;
  entregaProvincia?: string;
  entregaCodigoPostal?: string;
  clienteDireccion?: string;
  clienteLocalidad?: string;
  clienteProvincia?: string;
  clienteCodigoPostal?: string;
}

export interface RepartoDisplayProduct {
  nombre: string;
  sku: string;
  cantidad: number;
}

/**
 * Campos estrictamente permitidos para renderizar en `/reparto` (BR-003, AC-003).
 * Excluye precios, descuentos, subtotales, totales, pagos, saldo y el timestamp ISO crudo `entregaActualizadaEn`.
 * Incluye `fechaEntrega` (solo fecha DD/MM/YYYY en zona Buenos Aires, sin hora) y `productoResumen`.
 */
export interface RepartoDisplayItem {
  uid: string;
  id: string;
  fecha: string;
  clienteNombreCompleto: string;
  clienteDniCuit: string;
  clienteTelefono: string;
  clienteEmail: string;
  direccionEntrega: string;
  productos: RepartoDisplayProduct[];
  productoResumen: string;
  metodoEnvio: string;
  isPlantaAndreani: boolean;
  numeroSeguimiento: string;
  notas: string;
  metodoPago: string;
  tipoFactura: string;
  numeroFactura: string;
  estadoEntrega: DeliveryStatus;
  observaciones: string;
  fechaEntrega: string | null;
}

const DELIVERY_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Argentina/Buenos_Aires',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** Formatea un timestamp ISO válido como DD/MM/YYYY en zona America/Argentina/Buenos_Aires (sin hora). */
export function formatDeliveryDateOnly(iso?: string | null): string | null {
  if (typeof iso !== 'string' || !iso.trim()) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const parts = DELIVERY_DATE_FORMATTER.formatToParts(date);
  const day = parts.find((p) => p.type === 'day')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const year = parts.find((p) => p.type === 'year')?.value;
  if (!day || !month || !year) {
    return null;
  }
  return `${day}/${month}/${year}`;
}

/** Resumen compacto de productos para filas colapsadas en `/reparto` (BR-003, AF-04, AC-003). */
export function formatRepartoProductSummary(productos: readonly Pick<RepartoDisplayProduct, 'nombre'>[]): string {
  if (!productos || productos.length === 0) {
    return 'Sin productos';
  }
  if (productos.length === 1) {
    const trimmed = String(productos[0]?.nombre ?? '').trim();
    return trimmed || 'Producto';
  }
  return 'Varios';
}

const DELIVERY_SORT_RANK: Record<DeliveryStatus, number> = {
  Pendiente: 0,
  Entregado: 1,
  'Rechazado/Cancelado': 2,
};

/** Orden estable por estado en `/reparto`: Pendiente -> Entregado -> Rechazado/Cancelado (BR-001, AC-001). */
export function sortRepartoDisplayItems<T extends Pick<RepartoDisplayItem, 'estadoEntrega'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const rankA = DELIVERY_SORT_RANK[a.estadoEntrega] ?? 0;
    const rankB = DELIVERY_SORT_RANK[b.estadoEntrega] ?? 0;
    return rankA - rankB;
  });
}

export function resolveEntryRoute(pathname: string): EntryRoute {
  const normalized = pathname.trim();
  if (normalized === '/vista-entregas' || normalized === '/vista-entregas/') {
    return 'vista-entregas';
  }
  if (normalized === '/reparto' || normalized === '/reparto/') {
    return 'reparto';
  }
  return 'app';
}

export function shiftMonthISO(monthIso: string, deltaMonths: number): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthIso.trim());
  const now = new Date();
  const baseYear = match ? parseInt(match[1], 10) : now.getFullYear();
  const baseMonthIndex = match ? parseInt(match[2], 10) - 1 : now.getMonth();
  const shifted = new Date(baseYear, baseMonthIndex + deltaMonths, 1);
  const year = shifted.getFullYear();
  const month = String(shifted.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function calculateMonthlyTotal(sales: Pick<Sale, 'montoTotal'>[]): number {
  return sales.reduce((sum, sale) => sum + sale.montoTotal, 0);
}

export function formatCustomerFullName(nombre?: string, apellido?: string): string {
  const full = [nombre, apellido]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ');
  return full || 'Sin nombre';
}

export function formatDeliveryAddress(sale: DeliveryAddressSource): string {
  const useAlternate = Boolean(sale.envioDomicilioDiferente);
  const direccion = String(useAlternate ? (sale.entregaDireccion ?? '') : (sale.clienteDireccion ?? '')).trim();
  const localidad = String(useAlternate ? (sale.entregaLocalidad ?? '') : (sale.clienteLocalidad ?? '')).trim();
  const provincia = String(useAlternate ? (sale.entregaProvincia ?? '') : (sale.clienteProvincia ?? '')).trim();
  const codigoPostal = String(
    useAlternate ? (sale.entregaCodigoPostal ?? '') : (sale.clienteCodigoPostal ?? '')
  ).trim();

  const locationParts = [localidad, provincia, codigoPostal ? `CP ${codigoPostal}` : ''].filter(Boolean);

  if (!direccion) {
    if (locationParts.length === 0) {
      return 'sin dirección cargada';
    }
    return `sin dirección cargada (${locationParts.join(', ')})`;
  }

  return [direccion, ...locationParts].join(', ');
}

export function validateRepartoUpdate(estadoEntrega: DeliveryStatus, observaciones: string): string | null {
  if (!DELIVERY_STATUS_OPTIONS.includes(estadoEntrega)) {
    return 'Seleccioná un estado de entrega válido.';
  }
  if (estadoEntrega === 'Rechazado/Cancelado' && !observaciones.trim()) {
    return 'Las observaciones son obligatorias para Rechazado/Cancelado.';
  }
  if (observaciones.length > MAX_OBSERVACIONES_LENGTH) {
    return `Las observaciones no pueden superar los ${MAX_OBSERVACIONES_LENGTH} caracteres.`;
  }
  return null;
}

function normalizeDeliveryStatus(status: unknown): DeliveryStatus {
  if (status === 'Entregado' || status === 'Rechazado/Cancelado' || status === 'Pendiente') {
    return status;
  }
  return 'Pendiente';
}

export function projectRepartoDisplayItem(sale: RepartoSale): RepartoDisplayItem {
  const rawProducts = Array.isArray(sale.productos) ? sale.productos : [];
  const productos: RepartoDisplayProduct[] = rawProducts.map((product) => ({
    nombre: String(product?.nombre ?? '').trim() || 'Producto sin nombre',
    sku: String(product?.sku ?? '').trim(),
    cantidad: typeof product?.cantidad === 'number' && Number.isFinite(product.cantidad) ? product.cantidad : 1,
  }));

  const metodoEnvio = String(sale.metodoEnvio ?? '').trim();

  return {
    uid: String(sale.uid ?? ''),
    id: String(sale.id ?? ''),
    fecha: String(sale.fecha ?? ''),
    clienteNombreCompleto: formatCustomerFullName(sale.clienteNombre, sale.clienteApellido),
    clienteDniCuit: String(sale.clienteDniCuit ?? '').trim(),
    clienteTelefono: String(sale.clienteTelefono ?? '').trim(),
    clienteEmail: String(sale.clienteEmail ?? '').trim(),
    direccionEntrega: formatDeliveryAddress(sale),
    productos,
    productoResumen: formatRepartoProductSummary(productos),
    metodoEnvio,
    isPlantaAndreani: isPlantaAndreaniMethod(metodoEnvio),
    numeroSeguimiento: String(sale.numeroSeguimiento ?? '').trim(),
    notas: String(sale.notas ?? '').trim(),
    metodoPago: String(sale.metodoPago ?? '').trim(),
    tipoFactura: String(sale.tipoFactura ?? '').trim(),
    numeroFactura: String(sale.numeroFactura ?? '').trim(),
    estadoEntrega: normalizeDeliveryStatus(sale.estadoEntrega),
    observaciones: String(sale.observaciones ?? ''),
    fechaEntrega: formatDeliveryDateOnly(sale.entregaActualizadaEn),
  };
}
