import type { DeliveryStatus, Sale } from '../../types';
import type { RepartoSale } from '../../services/entregasApi';

export type EntryRoute = 'vista-entregas' | 'reparto' | 'app';

export const DELIVERY_STATUS_OPTIONS: readonly DeliveryStatus[] = ['Pendiente', 'Entregado', 'Rechazado/Cancelado'];

export const MAX_OBSERVACIONES_LENGTH = 1000;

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
 * Excluye precios, descuentos, subtotales, totales, pagos, saldo y fecha/hora de entrega.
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
  metodoEnvio: string;
  numeroSeguimiento: string;
  notas: string;
  metodoPago: string;
  tipoFactura: string;
  numeroFactura: string;
  estadoEntrega: DeliveryStatus;
  observaciones: string;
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
    metodoEnvio: String(sale.metodoEnvio ?? '').trim(),
    numeroSeguimiento: String(sale.numeroSeguimiento ?? '').trim(),
    notas: String(sale.notas ?? '').trim(),
    metodoPago: String(sale.metodoPago ?? '').trim(),
    tipoFactura: String(sale.tipoFactura ?? '').trim(),
    numeroFactura: String(sale.numeroFactura ?? '').trim(),
    estadoEntrega: normalizeDeliveryStatus(sale.estadoEntrega),
    observaciones: String(sale.observaciones ?? ''),
  };
}
