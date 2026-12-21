/**
 * Servicio de sincronización de ventas de la app principal con el servidor
 * (FEAT-ENTREGAS-003).
 *
 * - Mismo servidor y origen (`/api/...`, `credentials: 'same-origin'`), sin URL configurable (BR-007).
 * - La contraseña del servidor nunca se persiste en almacenamiento ni logs (BR-001).
 * - No admite cuentas con rol `REPARTO` (BR-004, BR-007, AF-02).
 * - Almacenamiento y `fetch` inyectables para pruebas unitarias y de integración.
 */

import type { DeliveryStatus, Sale, ShippingStatus } from '../types';
import { notifyServerSessionActive } from './serverSessionPause';

export const VENTAS_SYNC_STORAGE_KEY = 'saleshub_ventas_sync_v1';
export const VENTAS_SYNC_BATCH_SIZE = 100;

export type VentasSyncStatus = 'sin conectar' | 'sincronizando' | 'al día' | 'pendiente' | 'requiere ingreso';
export type VentasSyncServerRole = 'ADMIN' | 'OPERADOR';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface VentasSyncPersistedState {
  connected: boolean;
  hasEverConnected: boolean;
  serverUser: string | null;
  serverRol: VentasSyncServerRole | null;
  pendingDeletions: string[];
  pendingSync: boolean;
  pendingRestoreUids: string[] | null;
  sessionRequired: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface VentasSyncTombstone {
  uid: string;
  deleted: true;
}

export type VentasSyncSalePayload = Omit<
  Sale,
  'estadoEntrega' | 'observaciones' | 'entregaActualizadaEn' | 'entregaPor' | 'deleted'
> & {
  uid: string;
};

export type VentasSyncBatchItem = VentasSyncSalePayload | VentasSyncTombstone;

export interface PrepareRestoredSalesResult {
  sales: Sale[];
  hadMissingUids: boolean;
  matchedByIdCount: number;
  generatedNewUidCount: number;
}

export interface VentasSyncNetworkOptions {
  fetchImpl?: typeof fetch;
  storage?: StorageLike;
}

export interface ConnectVentasResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  user?: { usuario: string; rol: VentasSyncServerRole };
  state: VentasSyncPersistedState;
}

export interface DisconnectVentasResult {
  ok: true;
  state: VentasSyncPersistedState;
}

export interface SyncVentasOptions extends VentasSyncNetworkOptions {
  sales: Sale[];
  batchSize?: number;
}

export interface SyncVentasResult {
  ok: boolean;
  status: VentasSyncStatus;
  statusCode?: number;
  sentCount: number;
  batchesSent: number;
  restored: boolean;
  error?: string;
}

export interface ServerDeliveryUpdate {
  uid: string;
  estadoEntrega?: DeliveryStatus;
  observaciones?: string;
  entregaActualizadaEn: string;
  entregaPor?: string;
}

export interface FetchServerDeliveryUpdatesResult {
  ok: boolean;
  status: VentasSyncStatus;
  updates: ServerDeliveryUpdate[];
  statusCode?: number;
  error?: string;
  state: VentasSyncPersistedState;
}

const DELIVERY_AND_INTERNAL_FIELDS = [
  'estadoEntrega',
  'observaciones',
  'entregaActualizadaEn',
  'entregaPor',
  'deleted',
] as const;

let fallbackUidCounter = 0;

function createDefaultState(): VentasSyncPersistedState {
  return {
    connected: false,
    hasEverConnected: false,
    serverUser: null,
    serverRol: null,
    pendingDeletions: [],
    pendingSync: false,
    pendingRestoreUids: null,
    sessionRequired: false,
    lastSyncAt: null,
    lastError: null,
  };
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

function dedupeNonEmptyStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sanitizeServerRole(value: unknown): VentasSyncServerRole | null {
  if (value === 'ADMIN' || value === 'OPERADOR') return value;
  return null;
}

function sanitizeState(raw: unknown): VentasSyncPersistedState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultState();
  }
  const obj = raw as Record<string, unknown>;
  const serverRol = sanitizeServerRole(obj.serverRol);
  const connected = Boolean(obj.connected) && serverRol !== null;
  const hasEverConnected = Boolean(obj.hasEverConnected) || connected;
  const serverUser = typeof obj.serverUser === 'string' && obj.serverUser.trim() ? obj.serverUser.trim() : null;
  const pendingDeletions = dedupeNonEmptyStrings(obj.pendingDeletions);
  const pendingRestoreUids = Array.isArray(obj.pendingRestoreUids)
    ? dedupeNonEmptyStrings(obj.pendingRestoreUids)
    : null;
  const lastSyncAt = typeof obj.lastSyncAt === 'string' && obj.lastSyncAt.trim() ? obj.lastSyncAt : null;
  const lastError = typeof obj.lastError === 'string' && obj.lastError.trim() ? obj.lastError : null;

  return {
    connected,
    hasEverConnected,
    serverUser,
    serverRol,
    pendingDeletions,
    pendingSync: Boolean(obj.pendingSync),
    pendingRestoreUids,
    sessionRequired: connected && Boolean(obj.sessionRequired),
    lastSyncAt,
    lastError,
  };
}

export function loadVentasSyncState(storage?: StorageLike): VentasSyncPersistedState {
  const target = resolveStorage(storage);
  if (!target) return createDefaultState();
  try {
    const raw = target.getItem(VENTAS_SYNC_STORAGE_KEY);
    if (!raw) return createDefaultState();
    return sanitizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

export function saveVentasSyncState(state: VentasSyncPersistedState, storage?: StorageLike): VentasSyncPersistedState {
  // Sanitizar explícitamente garantiza que nunca se persista ningún campo extra (ej. contraseña).
  const safe = sanitizeState(state);
  const target = resolveStorage(storage);
  if (target) {
    try {
      target.setItem(VENTAS_SYNC_STORAGE_KEY, JSON.stringify(safe));
    } catch {
      // No interrumpir operación local si localStorage falla.
    }
  }
  return safe;
}

export function resetVentasSyncStateForTests(storage?: StorageLike): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.removeItem(VENTAS_SYNC_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function deriveVentasSyncStatus(state: VentasSyncPersistedState, isSyncing: boolean): VentasSyncStatus {
  if (!state.connected) return 'sin conectar';
  if (isSyncing) return 'sincronizando';
  if (state.sessionRequired) return 'requiere ingreso';
  if (
    state.pendingSync ||
    state.pendingDeletions.length > 0 ||
    state.pendingRestoreUids !== null ||
    Boolean(state.lastError) ||
    !state.lastSyncAt
  ) {
    return 'pendiente';
  }
  return 'al día';
}

export function generateSaleUid(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  fallbackUidCounter += 1;
  const randA = Math.random().toString(36).slice(2, 10);
  const randB = Math.random().toString(36).slice(2, 10);
  return `uid-${Date.now().toString(36)}-${fallbackUidCounter.toString(36)}-${randA}${randB}`;
}

export function ensureSalesHaveUids(sales: Sale[]): { sales: Sale[]; changed: boolean } {
  let changed = false;
  const nextSales = sales.map((sale) => {
    if (typeof sale.uid === 'string' && sale.uid.trim() !== '') {
      return sale;
    }
    changed = true;
    return {
      ...sale,
      uid: generateSaleUid(),
    };
  });
  return {
    sales: changed ? nextSales : sales,
    changed,
  };
}

/**
 * Resolución AF-04 (2026-12-19):
 * Al restaurar una copia anterior a `uid`, empareja por `id` con las ventas locales
 * actuales para conservar sus `uid` (y así preservar `estadoEntrega` y `observaciones`
 * en el servidor); asigna `uid` nuevo solo a las que no existan localmente.
 */
export function prepareRestoredSalesWithUids(restoredSales: Sale[], currentSales: Sale[]): PrepareRestoredSalesResult {
  const currentUidById = new Map<string, string>();
  for (const current of currentSales) {
    const uid = typeof current.uid === 'string' ? current.uid.trim() : '';
    if (uid && current.id && !currentUidById.has(current.id)) {
      currentUidById.set(current.id, uid);
    }
  }

  const usedUids = new Set<string>();
  for (const restored of restoredSales) {
    const uid = typeof restored.uid === 'string' ? restored.uid.trim() : '';
    if (uid) usedUids.add(uid);
  }

  let hadMissingUids = false;
  let matchedByIdCount = 0;
  let generatedNewUidCount = 0;

  const sales = restoredSales.map((sale) => {
    const existingUid = typeof sale.uid === 'string' ? sale.uid.trim() : '';
    if (existingUid) {
      return sale.uid === existingUid ? sale : { ...sale, uid: existingUid };
    }

    hadMissingUids = true;
    const matchedUid = sale.id ? currentUidById.get(sale.id) : undefined;
    if (matchedUid && !usedUids.has(matchedUid)) {
      usedUids.add(matchedUid);
      matchedByIdCount += 1;
      return { ...sale, uid: matchedUid };
    }

    let freshUid = generateSaleUid();
    while (usedUids.has(freshUid)) {
      freshUid = generateSaleUid();
    }
    usedUids.add(freshUid);
    generatedNewUidCount += 1;
    return { ...sale, uid: freshUid };
  });

  return {
    sales,
    hadMissingUids,
    matchedByIdCount,
    generatedNewUidCount,
  };
}

export function describeServerRestoreNotice(prepared: PrepareRestoredSalesResult, connected: boolean): string | null {
  const parts: string[] = [];

  if (connected) {
    parts.push(
      'Conexión con el servidor: la app subirá las ventas de esta copia en tandas y al final actualizará el estado del servidor.'
    );
  }

  if (prepared.hadMissingUids) {
    parts.push(
      `Esta copia es anterior a los identificadores internos (uid): se conservarán los uid de ${prepared.matchedByIdCount} venta(s) coincidentes por ID (manteniendo su estado de entrega y observaciones en el servidor) y se asignará un uid nuevo a ${prepared.generatedNewUidCount} venta(s) sin coincidencia local (que comenzarán con estado de entrega Pendiente en el servidor).`
    );
  }

  return parts.length > 0 ? parts.join('\n\n') : null;
}

export function recordSaleDeletion(sale: Pick<Sale, 'uid'>, storage?: StorageLike): VentasSyncPersistedState {
  const state = loadVentasSyncState(storage);
  const uid = typeof sale.uid === 'string' ? sale.uid.trim() : '';
  // BR-002: los borrados anteriores a la primera conexión no se encolan ni se envían.
  if (!state.hasEverConnected || !uid) {
    return state;
  }

  const pendingDeletions = dedupeNonEmptyStrings([...state.pendingDeletions, uid]);
  return saveVentasSyncState(
    {
      ...state,
      pendingDeletions,
      pendingSync: true,
    },
    storage
  );
}

export function markPendingRestore(uids: string[], storage?: StorageLike): VentasSyncPersistedState {
  const state = loadVentasSyncState(storage);
  if (!state.connected) {
    return state;
  }
  const cleanUids = dedupeNonEmptyStrings(uids);
  return saveVentasSyncState(
    {
      ...state,
      pendingRestoreUids: cleanUids,
      pendingSync: true,
    },
    storage
  );
}

export function markPendingSync(storage?: StorageLike): VentasSyncPersistedState {
  const state = loadVentasSyncState(storage);
  if (!state.connected) {
    return state;
  }
  return saveVentasSyncState(
    {
      ...state,
      pendingSync: true,
    },
    storage
  );
}

function stripDeliveryFields(sale: Sale & { uid: string }): VentasSyncSalePayload {
  const copy: Record<string, unknown> = { ...sale };
  for (const field of DELIVERY_AND_INTERNAL_FIELDS) {
    delete copy[field];
  }
  return copy as unknown as VentasSyncSalePayload;
}

export function buildSyncBatches(
  sales: Sale[],
  pendingDeletions: string[],
  batchSize = VENTAS_SYNC_BATCH_SIZE
): VentasSyncBatchItem[][] {
  const effectiveSize = Math.max(1, Math.floor(batchSize));
  const activeSales: VentasSyncSalePayload[] = [];
  const activeUidSet = new Set<string>();

  for (const sale of sales) {
    const uid = typeof sale.uid === 'string' ? sale.uid.trim() : '';
    if (!uid) continue;
    activeUidSet.add(uid);
    activeSales.push(stripDeliveryFields({ ...sale, uid }));
  }

  const tombstones: VentasSyncTombstone[] = [];
  for (const uid of dedupeNonEmptyStrings(pendingDeletions)) {
    if (!activeUidSet.has(uid)) {
      tombstones.push({ uid, deleted: true });
    }
  }

  const allItems: VentasSyncBatchItem[] = [...activeSales, ...tombstones];
  if (allItems.length === 0) {
    return [[]];
  }

  const batches: VentasSyncBatchItem[][] = [];
  for (let i = 0; i < allItems.length; i += effectiveSize) {
    batches.push(allItems.slice(i, i + effectiveSize));
  }
  return batches;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string') {
      const msg = (data as { error: string }).error.trim();
      if (msg) return msg;
    }
  } catch {
    // ignore non-JSON body
  }
  return fallback;
}

function formatNetworkError(err: unknown): string {
  if (err instanceof Error && err.message && !/failed to fetch|fetch failed|load failed/i.test(err.message)) {
    return `No se pudo comunicar con el servidor: ${err.message}`;
  }
  return 'No se pudo conectar con el servidor.';
}

async function bestEffortLogout(fetchImpl: typeof fetch): Promise<void> {
  try {
    await fetchImpl('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore logout network errors
  }
}

export async function connectVentasServer(
  usuario: string,
  password: string,
  options: VentasSyncNetworkOptions = {}
): Promise<ConnectVentasResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const storage = options.storage;
  const current = loadVentasSyncState(storage);
  const cleanUser = usuario.trim();

  if (!cleanUser || !password) {
    return {
      ok: false,
      error: 'Ingresá usuario y contraseña del servidor.',
      state: current,
    };
  }

  try {
    const res = await fetchImpl('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: cleanUser, password }),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      const serverError =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : undefined;
      const fallbackError =
        res.status === 429
          ? 'Demasiados intentos. Esperá unos segundos antes de reintentar.'
          : 'Usuario o contraseña incorrectos.';
      const persisted = saveVentasSyncState(
        {
          ...current,
          connected: false,
        },
        storage
      );
      return {
        ok: false,
        statusCode: res.status,
        error: serverError || fallbackError,
        state: persisted,
      };
    }

    const rol = data && typeof data === 'object' ? (data as { rol?: unknown }).rol : undefined;
    const serverUser =
      data && typeof data === 'object' && typeof (data as { usuario?: unknown }).usuario === 'string'
        ? (data as { usuario: string }).usuario
        : cleanUser;

    // BR-004, BR-007, AF-02: nunca conectar la app principal con rol REPARTO.
    if (rol !== 'ADMIN' && rol !== 'OPERADOR') {
      await bestEffortLogout(fetchImpl);
      const persisted = saveVentasSyncState(
        {
          ...current,
          connected: false,
        },
        storage
      );
      return {
        ok: false,
        statusCode: 403,
        error: 'Las cuentas con rol REPARTO no pueden conectar la app principal.',
        state: persisted,
      };
    }

    const nextState = saveVentasSyncState(
      {
        ...current,
        connected: true,
        hasEverConnected: true,
        serverUser,
        serverRol: rol,
        sessionRequired: false,
        pendingSync: true,
        lastError: null,
      },
      storage
    );

    notifyServerSessionActive({ usuario: serverUser, rol });

    return {
      ok: true,
      statusCode: res.status,
      user: { usuario: serverUser, rol },
      state: nextState,
    };
  } catch (err) {
    const persisted = saveVentasSyncState(
      {
        ...current,
        connected: false,
      },
      storage
    );
    return {
      ok: false,
      error: formatNetworkError(err),
      state: persisted,
    };
  }
}

export async function disconnectVentasServer(options: VentasSyncNetworkOptions = {}): Promise<DisconnectVentasResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const storage = options.storage;

  await bestEffortLogout(fetchImpl);

  const current = loadVentasSyncState(storage);
  // AF-05 / AC-008: conservar hasEverConnected y la cola de borrados pendientes al desconectar.
  const nextState = saveVentasSyncState(
    {
      ...current,
      connected: false,
      sessionRequired: false,
      lastError: null,
    },
    storage
  );

  return {
    ok: true,
    state: nextState,
  };
}

export async function reenterVentasServer(
  usuario: string,
  password: string,
  options: VentasSyncNetworkOptions = {}
): Promise<ConnectVentasResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const storage = options.storage;
  const current = loadVentasSyncState(storage);
  const cleanUser = usuario.trim();

  if (!cleanUser || !password) {
    return {
      ok: false,
      error: 'Ingresá usuario y contraseña del servidor.',
      state: current,
    };
  }

  try {
    const res = await fetchImpl('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: cleanUser, password }),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      const serverError =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : undefined;
      const fallbackError =
        res.status === 429
          ? 'Demasiados intentos. Esperá unos segundos antes de reintentar.'
          : 'Usuario o contraseña incorrectos.';
      return {
        ok: false,
        statusCode: res.status,
        error: serverError || fallbackError,
        state: current,
      };
    }

    const rol = data && typeof data === 'object' ? (data as { rol?: unknown }).rol : undefined;
    const serverUser =
      data && typeof data === 'object' && typeof (data as { usuario?: unknown }).usuario === 'string'
        ? (data as { usuario: string }).usuario
        : cleanUser;

    if (rol !== 'ADMIN' && rol !== 'OPERADOR') {
      await bestEffortLogout(fetchImpl);
      return {
        ok: false,
        statusCode: 403,
        error: 'Las cuentas con rol REPARTO no pueden conectar la app principal.',
        state: current,
      };
    }

    const nextState = saveVentasSyncState(
      {
        ...current,
        connected: true,
        hasEverConnected: true,
        serverUser,
        serverRol: rol,
        sessionRequired: false,
        lastError: null,
      },
      storage
    );

    notifyServerSessionActive({ usuario: serverUser, rol });

    return {
      ok: true,
      statusCode: res.status,
      user: { usuario: serverUser, rol },
      state: nextState,
    };
  } catch (err) {
    return {
      ok: false,
      error: formatNetworkError(err),
      state: current,
    };
  }
}

export async function syncVentasWithServer({
  sales,
  fetchImpl = fetch,
  storage,
  batchSize = VENTAS_SYNC_BATCH_SIZE,
}: SyncVentasOptions): Promise<SyncVentasResult> {
  const initialState = loadVentasSyncState(storage);
  if (!initialState.connected) {
    return {
      ok: false,
      status: 'sin conectar',
      sentCount: 0,
      batchesSent: 0,
      restored: false,
    };
  }

  const batches = buildSyncBatches(sales, initialState.pendingDeletions, batchSize);
  let sentCount = 0;
  let batchesSent = 0;

  for (const batch of batches) {
    let res: Response;
    try {
      res = await fetchImpl('/api/ventas/sync', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ventas: batch }),
      });
    } catch (err) {
      const error = formatNetworkError(err);
      const latest = loadVentasSyncState(storage);
      const saved = saveVentasSyncState(
        {
          ...latest,
          pendingSync: true,
          lastError: error,
        },
        storage
      );
      return {
        ok: false,
        status: deriveVentasSyncStatus(saved, false),
        sentCount,
        batchesSent,
        restored: false,
        error,
      };
    }

    if (res.status === 401) {
      const error = await parseErrorMessage(res, 'Sesión vencida en el servidor');
      const latest = loadVentasSyncState(storage);
      const saved = saveVentasSyncState(
        {
          ...latest,
          sessionRequired: true,
          pendingSync: true,
          lastError: error,
        },
        storage
      );
      return {
        ok: false,
        status: deriveVentasSyncStatus(saved, false),
        statusCode: 401,
        sentCount,
        batchesSent,
        restored: false,
        error,
      };
    }

    if (!res.ok) {
      const error = await parseErrorMessage(res, `Error del servidor (HTTP ${res.status})`);
      const latest = loadVentasSyncState(storage);
      const saved = saveVentasSyncState(
        {
          ...latest,
          pendingSync: true,
          lastError: error,
        },
        storage
      );
      return {
        ok: false,
        status: deriveVentasSyncStatus(saved, false),
        statusCode: res.status,
        sentCount,
        batchesSent,
        restored: false,
        error,
      };
    }

    sentCount += batch.length;
    batchesSent += 1;

    // Quitar de la cola inmediatamente las lápidas que ya llegaron al servidor.
    const sentTombstones = new Set(
      batch
        .filter((item): item is VentasSyncTombstone => 'deleted' in item && item.deleted === true)
        .map((item) => item.uid)
    );
    if (sentTombstones.size > 0) {
      const latest = loadVentasSyncState(storage);
      const remainingDeletions = latest.pendingDeletions.filter((uid) => !sentTombstones.has(uid));
      saveVentasSyncState(
        {
          ...latest,
          pendingDeletions: remainingDeletions,
        },
        storage
      );
    }
  }

  // AF-04 / BR-005: POST /api/ventas/restaurar se envía UNA sola vez y SOLO después de subidas todas las tandas.
  let restored = false;
  const afterBatches = loadVentasSyncState(storage);
  if (afterBatches.pendingRestoreUids !== null) {
    if (afterBatches.pendingRestoreUids.length > 0) {
      let res: Response;
      try {
        res = await fetchImpl('/api/ventas/restaurar', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uids: afterBatches.pendingRestoreUids }),
        });
      } catch (err) {
        const error = formatNetworkError(err);
        const latest = loadVentasSyncState(storage);
        const saved = saveVentasSyncState(
          {
            ...latest,
            pendingSync: true,
            lastError: error,
          },
          storage
        );
        return {
          ok: false,
          status: deriveVentasSyncStatus(saved, false),
          sentCount,
          batchesSent,
          restored: false,
          error,
        };
      }

      if (res.status === 401) {
        const error = await parseErrorMessage(res, 'Sesión vencida en el servidor');
        const latest = loadVentasSyncState(storage);
        const saved = saveVentasSyncState(
          {
            ...latest,
            sessionRequired: true,
            pendingSync: true,
            lastError: error,
          },
          storage
        );
        return {
          ok: false,
          status: deriveVentasSyncStatus(saved, false),
          statusCode: 401,
          sentCount,
          batchesSent,
          restored: false,
          error,
        };
      }

      if (!res.ok) {
        const error = await parseErrorMessage(res, `Error al restaurar en el servidor (HTTP ${res.status})`);
        const latest = loadVentasSyncState(storage);
        const saved = saveVentasSyncState(
          {
            ...latest,
            pendingSync: true,
            lastError: error,
          },
          storage
        );
        return {
          ok: false,
          status: deriveVentasSyncStatus(saved, false),
          statusCode: res.status,
          sentCount,
          batchesSent,
          restored: false,
          error,
        };
      }

      restored = true;
    }
  }

  const finalLatest = loadVentasSyncState(storage);
  const finalPendingDeletions = restored ? [] : finalLatest.pendingDeletions;
  const finalPendingRestoreUids = afterBatches.pendingRestoreUids !== null ? null : finalLatest.pendingRestoreUids;
  const stillPending = finalPendingDeletions.length > 0 || finalPendingRestoreUids !== null;

  const finalState = saveVentasSyncState(
    {
      ...finalLatest,
      pendingDeletions: finalPendingDeletions,
      pendingRestoreUids: finalPendingRestoreUids,
      pendingSync: stillPending,
      sessionRequired: false,
      lastError: null,
      lastSyncAt: new Date().toISOString(),
    },
    storage
  );

  return {
    ok: true,
    status: deriveVentasSyncStatus(finalState, false),
    sentCount,
    batchesSent,
    restored,
  };
}

function isPlantaAndreaniShippingMethod(metodoEnvio?: string | null): boolean {
  const normalized = String(metodoEnvio ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
  return normalized === 'transporte propio a planta andreani';
}

/**
 * Mapeo determinístico de `estadoEntrega` (reparto) a `estadoEnvio` (SalesHub)
 * (FEAT-ENTREGAS-006 BR-005, AF-01..AF-03, AC-005, AC-006).
 */
export function mapDeliveryStatusToShippingStatus(
  estadoEntrega: DeliveryStatus | undefined,
  metodoEnvio?: string | null
): ShippingStatus | null {
  if (estadoEntrega === 'Entregado') {
    return isPlantaAndreaniShippingMethod(metodoEnvio) ? 'Enviado' : 'Entregado';
  }
  if (estadoEntrega === 'Rechazado/Cancelado') {
    return 'No entregado';
  }
  if (estadoEntrega === 'Pendiente') {
    return 'Pendiente';
  }
  return null;
}

/**
 * Aplica marcas de entrega provenientes de `GET /api/ventas/entregas` sobre el listado local
 * sin retroceder a marcas más viejas ni pisar avances posteriores del seguimiento Andreani
 * cuando la marca del servidor ya fue aplicada previamente (FEAT-ENTREGAS-006 BR-005, AC-005..AC-007).
 */
export function applyServerDeliveryUpdates(
  sales: Sale[],
  updates: readonly ServerDeliveryUpdate[]
): { sales: Sale[]; changedCount: number } {
  const updatesByUid = new Map<string, ServerDeliveryUpdate>();
  for (const update of updates) {
    const uid = typeof update?.uid === 'string' ? update.uid.trim() : '';
    const updatedAt = typeof update?.entregaActualizadaEn === 'string' ? update.entregaActualizadaEn.trim() : '';
    if (!uid || !updatedAt) continue;
    updatesByUid.set(uid, {
      ...update,
      uid,
      entregaActualizadaEn: updatedAt,
    });
  }

  if (updatesByUid.size === 0) {
    return { sales, changedCount: 0 };
  }

  let changedCount = 0;
  const nextSales = sales.map((sale) => {
    const uid = typeof sale.uid === 'string' ? sale.uid.trim() : '';
    if (!uid) return sale;
    const update = updatesByUid.get(uid);
    if (!update) return sale;

    const serverMs = Date.parse(update.entregaActualizadaEn);
    const localMs = sale.entregaActualizadaEn ? Date.parse(sale.entregaActualizadaEn) : NaN;

    if (Number.isFinite(localMs) && Number.isFinite(serverMs) && serverMs < localMs) {
      return sale;
    }

    const isNewerServerMark =
      !sale.entregaActualizadaEn || (Number.isFinite(serverMs) && (!Number.isFinite(localMs) || serverMs > localMs));

    const nextShippingStatus = mapDeliveryStatusToShippingStatus(update.estadoEntrega, sale.metodoEnvio);
    const nextEstadoEntrega = update.estadoEntrega !== undefined ? update.estadoEntrega : sale.estadoEntrega;
    const nextObservaciones = update.observaciones !== undefined ? update.observaciones : sale.observaciones;
    const nextEntregaActualizadaEn = update.entregaActualizadaEn;
    const nextEntregaPor = update.entregaPor !== undefined ? update.entregaPor : sale.entregaPor;

    const shouldUpdateShippingStatus =
      nextShippingStatus !== null && (isNewerServerMark || sale.estadoEntrega !== update.estadoEntrega);
    const nextEstadoEnvio = shouldUpdateShippingStatus ? nextShippingStatus : sale.estadoEnvio;

    const changed =
      nextEstadoEntrega !== sale.estadoEntrega ||
      nextObservaciones !== sale.observaciones ||
      nextEntregaActualizadaEn !== sale.entregaActualizadaEn ||
      nextEntregaPor !== sale.entregaPor ||
      nextEstadoEnvio !== sale.estadoEnvio;

    if (!changed) {
      return sale;
    }

    changedCount += 1;
    return {
      ...sale,
      estadoEntrega: nextEstadoEntrega,
      observaciones: nextObservaciones,
      entregaActualizadaEn: nextEntregaActualizadaEn,
      entregaPor: nextEntregaPor,
      estadoEnvio: nextEstadoEnvio,
    };
  });

  return {
    sales: changedCount > 0 ? nextSales : sales,
    changedCount,
  };
}

function parseServerDeliveryUpdates(raw: unknown): ServerDeliveryUpdate[] {
  if (!Array.isArray(raw)) return [];
  const updates: ServerDeliveryUpdate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const uid = typeof obj.uid === 'string' ? obj.uid.trim() : '';
    const entregaActualizadaEn = typeof obj.entregaActualizadaEn === 'string' ? obj.entregaActualizadaEn.trim() : '';
    if (!uid || !entregaActualizadaEn) continue;

    const estadoEntrega =
      obj.estadoEntrega === 'Pendiente' ||
      obj.estadoEntrega === 'Entregado' ||
      obj.estadoEntrega === 'Rechazado/Cancelado'
        ? obj.estadoEntrega
        : undefined;
    const observaciones = typeof obj.observaciones === 'string' ? obj.observaciones : undefined;
    const entregaPor = typeof obj.entregaPor === 'string' ? obj.entregaPor : undefined;

    updates.push({
      uid,
      estadoEntrega,
      observaciones,
      entregaActualizadaEn,
      entregaPor,
    });
  }
  return updates;
}

/**
 * Consulta `GET /api/ventas/entregas` en el servidor para traer las marcas de reparto
 * (FEAT-ENTREGAS-006 BR-004, BR-006, AF-05, AC-007).
 */
export async function fetchServerDeliveryUpdates(
  options: VentasSyncNetworkOptions = {}
): Promise<FetchServerDeliveryUpdatesResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const storage = options.storage;
  const current = loadVentasSyncState(storage);

  if (!current.connected) {
    return {
      ok: false,
      status: 'sin conectar',
      updates: [],
      state: current,
    };
  }

  let res: Response;
  try {
    res = await fetchImpl('/api/ventas/entregas', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const error = formatNetworkError(err);
    const latest = loadVentasSyncState(storage);
    const saved = saveVentasSyncState(
      {
        ...latest,
        pendingSync: true,
        lastError: error,
      },
      storage
    );
    return {
      ok: false,
      status: deriveVentasSyncStatus(saved, false),
      updates: [],
      error,
      state: saved,
    };
  }

  if (res.status === 401) {
    const error = await parseErrorMessage(res, 'Sesión vencida en el servidor');
    const latest = loadVentasSyncState(storage);
    const saved = saveVentasSyncState(
      {
        ...latest,
        sessionRequired: true,
        lastError: error,
      },
      storage
    );
    return {
      ok: false,
      status: deriveVentasSyncStatus(saved, false),
      updates: [],
      statusCode: 401,
      error,
      state: saved,
    };
  }

  if (!res.ok) {
    const error = await parseErrorMessage(res, `Error del servidor (HTTP ${res.status})`);
    const latest = loadVentasSyncState(storage);
    const saved = saveVentasSyncState(
      {
        ...latest,
        pendingSync: true,
        lastError: error,
      },
      storage
    );
    return {
      ok: false,
      status: deriveVentasSyncStatus(saved, false),
      updates: [],
      statusCode: res.status,
      error,
      state: saved,
    };
  }

  const raw = await res.json().catch(() => null);
  const updates = parseServerDeliveryUpdates(raw);
  const latest = loadVentasSyncState(storage);

  return {
    ok: true,
    status: deriveVentasSyncStatus(latest, false),
    updates,
    statusCode: res.status,
    state: latest,
  };
}
