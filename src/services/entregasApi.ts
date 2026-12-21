import type {
  DeliveryStatus,
  InvoiceType,
  PaymentMethod,
  Sale,
  ShippingMethod,
  ShippingStatus,
  UserRole,
} from '../types';

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type EntregasRoute = 'vista-entregas' | 'reparto';

export type RepartoHistoryDays = number | 'todos';

export interface EntregasSessionUser {
  usuario: string;
  rol: UserRole;
}

export interface RepartoProductItem {
  id?: string;
  nombre?: string;
  sku?: string;
  cantidad?: number;
}

/**
 * Proyección exacta de `CAMPOS_REPARTO` + `productos` que entrega `GET /api/reparto/ventas`
 * y `PATCH /api/reparto/ventas/:uid` (sin precios, descuento, total, pagos ni saldo).
 */
export interface RepartoSale {
  uid: string;
  id?: string;
  fecha?: string;
  clienteId?: string;
  clienteNombre?: string;
  clienteApellido?: string;
  clienteEmail?: string;
  clienteTelefono?: string;
  clienteDniCuit?: string;
  clienteDireccion?: string;
  clienteLocalidad?: string;
  clienteProvincia?: string;
  clienteCodigoPostal?: string;
  metodoEnvio?: ShippingMethod;
  numeroSeguimiento?: string;
  estadoEnvio?: ShippingStatus;
  envioDomicilioDiferente?: boolean;
  entregaDireccion?: string;
  entregaLocalidad?: string;
  entregaProvincia?: string;
  entregaCodigoPostal?: string;
  entregaCoordenadas?: {
    lat: number;
    lng: number;
  };
  notas?: string;
  metodoPago?: PaymentMethod;
  numeroFactura?: string;
  tipoFactura?: InvoiceType;
  estadoEntrega?: DeliveryStatus;
  observaciones?: string;
  entregaActualizadaEn?: string;
  entregaPor?: string;
  productos?: RepartoProductItem[];
}

export interface PatchRepartoPayload {
  estadoEntrega?: DeliveryStatus;
  observaciones?: string;
}

export class EntregasApiError extends Error {
  readonly status: number;
  readonly isNetworkError: boolean;

  constructor(message: string, status: number, isNetworkError = status === 0) {
    super(message);
    this.name = 'EntregasApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

export function canAccessRoute(rol: UserRole, route: EntregasRoute): boolean {
  if (route === 'vista-entregas') {
    return rol === 'ADMIN' || rol === 'OPERADOR';
  }
  return rol === 'REPARTO' || rol === 'ADMIN';
}

async function requestJson<T>(url: string, init: RequestInit = {}, fetchImpl?: FetchLike): Promise<T> {
  const fetcher = fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      credentials: 'same-origin',
    });
  } catch {
    throw new EntregasApiError('Error de conexión con el servidor', 0, true);
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const serverMessage =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Error del servidor (${response.status})`;
    throw new EntregasApiError(serverMessage, response.status, false);
  }

  return body as T;
}

export async function fetchAuthMe(fetchImpl?: FetchLike): Promise<EntregasSessionUser | null> {
  try {
    return await requestJson<EntregasSessionUser>('/api/auth/me', { method: 'GET' }, fetchImpl);
  } catch (err) {
    if (err instanceof EntregasApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function loginServer(
  usuario: string,
  password: string,
  fetchImpl?: FetchLike
): Promise<EntregasSessionUser> {
  return requestJson<EntregasSessionUser>(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, password }),
    },
    fetchImpl
  );
}

export async function logoutServer(fetchImpl?: FetchLike): Promise<void> {
  await requestJson<{ success: boolean }>('/api/auth/logout', { method: 'POST' }, fetchImpl);
}

export async function fetchVentasPorMes(mes: string, fetchImpl?: FetchLike): Promise<Sale[]> {
  return requestJson<Sale[]>(`/api/ventas?mes=${encodeURIComponent(mes)}`, { method: 'GET' }, fetchImpl);
}

export async function fetchVentasPorCliente(cliente: string, fetchImpl?: FetchLike): Promise<Sale[]> {
  return requestJson<Sale[]>(`/api/ventas?cliente=${encodeURIComponent(cliente.trim())}`, { method: 'GET' }, fetchImpl);
}

export async function fetchRepartoVentas(fetchImpl?: FetchLike, dias?: RepartoHistoryDays): Promise<RepartoSale[]> {
  const url =
    dias === undefined ? '/api/reparto/ventas' : `/api/reparto/ventas?dias=${encodeURIComponent(String(dias))}`;
  return requestJson<RepartoSale[]>(url, { method: 'GET' }, fetchImpl);
}

export async function patchRepartoVenta(
  uid: string,
  payload: PatchRepartoPayload,
  fetchImpl?: FetchLike
): Promise<RepartoSale> {
  return requestJson<RepartoSale>(
    `/api/reparto/ventas/${encodeURIComponent(uid)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    fetchImpl
  );
}
