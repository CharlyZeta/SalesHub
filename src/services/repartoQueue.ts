import type { DeliveryStatus } from '../types';
import { EntregasApiError, type PatchRepartoPayload, type RepartoSale } from './entregasApi';

export const REPARTO_QUEUE_STORAGE_KEY = 'saleshub_reparto_queue_v1';

const VALID_DELIVERY_STATUSES: ReadonlySet<string> = new Set<DeliveryStatus>([
  'Pendiente',
  'Entregado',
  'Rechazado/Cancelado',
]);

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RepartoQueueItem {
  queueId: string;
  uid: string;
  saleId?: string;
  clienteLabel?: string;
  usuario: string;
  estadoEntrega: DeliveryStatus;
  observaciones: string;
  createdAt: number;
  status: 'pending' | 'rejected';
  errorStatus?: number;
  errorMessage?: string;
}

export interface EnqueueRepartoInput {
  uid: string;
  saleId?: string;
  clienteLabel?: string;
  usuario: string;
  estadoEntrega: DeliveryStatus;
  observaciones: string;
}

export type RepartoQueueSendFn = (uid: string, payload: PatchRepartoPayload) => Promise<RepartoSale>;

export interface FlushRepartoQueueOptions {
  usuario: string;
  send: RepartoQueueSendFn;
  storage?: StorageLike | null;
}

export interface FlushRepartoQueueResult {
  sentCount: number;
  rejectedCount: number;
  updatedSales: RepartoSale[];
  sessionExpired: boolean;
  pausedOffline: boolean;
  queue: RepartoQueueItem[];
}

export interface SubmitOrEnqueueOptions extends EnqueueRepartoInput {
  send: RepartoQueueSendFn;
  storage?: StorageLike | null;
}

export interface SubmitOrEnqueueResult {
  outcome: 'sent' | 'queued' | 'rejected' | 'sessionExpired';
  sent: boolean;
  queued: boolean;
  rejected: boolean;
  sessionExpired: boolean;
  pausedOffline: boolean;
  item: RepartoQueueItem;
  updatedSales: RepartoSale[];
  queue: RepartoQueueItem[];
}

let queueIdSequence = 0;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isValidQueueItem(raw: unknown): raw is RepartoQueueItem {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Record<string, unknown>;
  return (
    typeof item.queueId === 'string' &&
    item.queueId.length > 0 &&
    typeof item.uid === 'string' &&
    item.uid.length > 0 &&
    typeof item.usuario === 'string' &&
    item.usuario.length > 0 &&
    typeof item.estadoEntrega === 'string' &&
    VALID_DELIVERY_STATUSES.has(item.estadoEntrega) &&
    typeof item.observaciones === 'string' &&
    typeof item.createdAt === 'number' &&
    Number.isFinite(item.createdAt) &&
    (item.status === 'pending' || item.status === 'rejected')
  );
}

function sortFifo(items: RepartoQueueItem[]): RepartoQueueItem[] {
  return [...items].sort((a, b) => a.createdAt - b.createdAt);
}

function extractErrorStatus(err: unknown): number {
  if (err instanceof EntregasApiError) {
    return err.isNetworkError ? 0 : err.status;
  }
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) {
      return status;
    }
  }
  return 0;
}

function extractErrorMessage(err: unknown, status: number): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (status > 0) {
    return `Envío rechazado por el servidor (HTTP ${status})`;
  }
  return 'Error de conexión con el servidor';
}

export function isRetryableQueueError(err: unknown): boolean {
  if (err instanceof EntregasApiError && err.isNetworkError) return true;
  const status = extractErrorStatus(err);
  return status === 0 || status >= 500;
}

export function isRejectedQueueError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  return status === 400 || status === 403 || status === 404;
}

export function isSessionExpiredError(err: unknown): boolean {
  return extractErrorStatus(err) === 401;
}

export function loadRepartoQueue(storage?: StorageLike | null): RepartoQueueItem[] {
  const target = resolveStorage(storage);
  if (!target) return [];
  try {
    const raw = target.getItem(REPARTO_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortFifo(parsed.filter(isValidQueueItem));
  } catch {
    return [];
  }
}

export function saveRepartoQueue(items: RepartoQueueItem[], storage?: StorageLike | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(REPARTO_QUEUE_STORAGE_KEY, JSON.stringify(sortFifo(items)));
  } catch {
    // Storage quota or unavailable storage: keep runtime state without crashing.
  }
}

export function enqueueRepartoUpdate(input: EnqueueRepartoInput, storage?: StorageLike | null): RepartoQueueItem {
  const existing = loadRepartoQueue(storage);
  const maxCreatedAt = existing.reduce((max, item) => Math.max(max, item.createdAt), 0);
  const createdAt = Math.max(Date.now(), maxCreatedAt + 1);
  queueIdSequence += 1;
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const item: RepartoQueueItem = {
    queueId: `rq-${createdAt}-${queueIdSequence}-${randomSuffix}`,
    uid: input.uid,
    saleId: input.saleId,
    clienteLabel: input.clienteLabel,
    usuario: input.usuario,
    estadoEntrega: input.estadoEntrega,
    observaciones: input.observaciones,
    createdAt,
    status: 'pending',
  };
  saveRepartoQueue([...existing, item], storage);
  return item;
}

export function updateRepartoQueueItem(
  queueId: string,
  patch: { estadoEntrega?: DeliveryStatus; observaciones?: string },
  storage?: StorageLike | null
): RepartoQueueItem | null {
  const existing = loadRepartoQueue(storage);
  let updatedItem: RepartoQueueItem | null = null;
  const next = existing.map((item) => {
    if (item.queueId !== queueId) return item;
    const candidate: RepartoQueueItem = {
      queueId: item.queueId,
      uid: item.uid,
      saleId: item.saleId,
      clienteLabel: item.clienteLabel,
      usuario: item.usuario,
      estadoEntrega: patch.estadoEntrega ?? item.estadoEntrega,
      observaciones: patch.observaciones ?? item.observaciones,
      createdAt: item.createdAt,
      status: 'pending',
    };
    updatedItem = candidate;
    return candidate;
  });
  if (updatedItem) {
    saveRepartoQueue(next, storage);
  }
  return updatedItem;
}

export function discardRepartoQueueItem(queueId: string, storage?: StorageLike | null): RepartoQueueItem[] {
  const existing = loadRepartoQueue(storage);
  const remaining = existing.filter((item) => item.queueId !== queueId);
  saveRepartoQueue(remaining, storage);
  return remaining;
}

export async function flushRepartoQueue({
  usuario,
  send,
  storage,
}: FlushRepartoQueueOptions): Promise<FlushRepartoQueueResult> {
  let queue = loadRepartoQueue(storage);
  const pendingIds = queue
    .filter((item) => item.status === 'pending' && item.usuario === usuario)
    .map((item) => item.queueId);

  let sentCount = 0;
  let rejectedCount = 0;
  const updatedSales: RepartoSale[] = [];

  for (const queueId of pendingIds) {
    const current = queue.find((item) => item.queueId === queueId);
    if (!current || current.status !== 'pending' || current.usuario !== usuario) {
      continue;
    }

    try {
      const updatedSale = await send(current.uid, {
        estadoEntrega: current.estadoEntrega,
        observaciones: current.observaciones,
      });
      queue = queue.filter((item) => item.queueId !== queueId);
      saveRepartoQueue(queue, storage);
      updatedSales.push(updatedSale);
      sentCount += 1;
    } catch (err) {
      if (isSessionExpiredError(err)) {
        return {
          sentCount,
          rejectedCount,
          updatedSales,
          sessionExpired: true,
          pausedOffline: false,
          queue,
        };
      }

      if (isRetryableQueueError(err)) {
        return {
          sentCount,
          rejectedCount,
          updatedSales,
          sessionExpired: false,
          pausedOffline: true,
          queue,
        };
      }

      const errorStatus = extractErrorStatus(err);
      const errorMessage = extractErrorMessage(err, errorStatus);
      queue = queue.map((item) =>
        item.queueId === queueId
          ? {
              ...item,
              status: 'rejected',
              errorStatus: errorStatus > 0 ? errorStatus : undefined,
              errorMessage,
            }
          : item
      );
      saveRepartoQueue(queue, storage);
      rejectedCount += 1;
    }
  }

  return {
    sentCount,
    rejectedCount,
    updatedSales,
    sessionExpired: false,
    pausedOffline: false,
    queue,
  };
}

export async function submitOrEnqueueRepartoUpdate({
  uid,
  saleId,
  clienteLabel,
  usuario,
  estadoEntrega,
  observaciones,
  send,
  storage,
}: SubmitOrEnqueueOptions): Promise<SubmitOrEnqueueResult> {
  if (!VALID_DELIVERY_STATUSES.has(estadoEntrega)) {
    throw new Error('Estado de entrega inválido');
  }
  if (estadoEntrega === 'Rechazado/Cancelado' && !observaciones.trim()) {
    throw new Error('Las observaciones son obligatorias para Rechazado/Cancelado');
  }

  const created = enqueueRepartoUpdate(
    {
      uid,
      saleId,
      clienteLabel,
      usuario,
      estadoEntrega,
      observaciones,
    },
    storage
  );

  const flushResult = await flushRepartoQueue({ usuario, send, storage });
  const remainingItem = flushResult.queue.find((item) => item.queueId === created.queueId);

  let outcome: SubmitOrEnqueueResult['outcome'];
  if (!remainingItem) {
    outcome = 'sent';
  } else if (flushResult.sessionExpired) {
    outcome = 'sessionExpired';
  } else if (remainingItem.status === 'rejected') {
    outcome = 'rejected';
  } else {
    outcome = 'queued';
  }

  return {
    outcome,
    sent: outcome === 'sent',
    queued: outcome === 'queued',
    rejected: outcome === 'rejected',
    sessionExpired: flushResult.sessionExpired,
    pausedOffline: flushResult.pausedOffline,
    item: remainingItem ?? created,
    updatedSales: flushResult.updatedSales,
    queue: flushResult.queue,
  };
}
