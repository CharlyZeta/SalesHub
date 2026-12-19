/**
 * FEAT-ENTREGAS-003: Conexión de la app principal con el servidor
 * (sincronización automática en tandas, asignación de `uid`, cola persistente
 * de borrados, restauración de backups con emparejamiento legacy por `id`,
 * control fijo de acceso a Configuración para OPERADOR, indicador de 5 estados
 * y reingreso por sesión vencida fuera de Configuración).
 *
 * Cada test referencia explícitamente el criterio del contrato que verifica
 * (Main Flow, AF-01..AF-05, BR-001..BR-007, AC-001..AC-008).
 * Todo corre contra un servidor HTTP efímero real y directorios temporales.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApiRequest } from '../../api-handlers.js';
import { crearCredencial, createVentasService, DURACION_SESION_MS } from '../../server-ventas.js';
import { INITIAL_CONFIG } from '../data/initialData';
import type { AppConfig, Sale, UserRole, WooCommerceConfig } from '../types';
import {
  buildSyncBatches,
  connectVentasServer,
  deriveVentasSyncStatus,
  describeServerRestoreNotice,
  disconnectVentasServer,
  ensureSalesHaveUids,
  loadVentasSyncState,
  markPendingRestore,
  markPendingSync,
  prepareRestoredSalesWithUids,
  recordSaleDeletion,
  reenterVentasServer,
  saveVentasSyncState,
  syncVentasWithServer,
  VENTAS_SYNC_STORAGE_KEY,
  type StorageLike,
  type VentasSyncPersistedState,
  type VentasSyncStatus,
} from '../services/ventasSyncService';
import { resetServerSessionPauseForTests } from '../services/serverSessionPause';
import { getRolePermissions, PERMISSIONS_STORAGE_KEY, resolveUserPermission } from '../services/permissionService';
import { canOpenConfig } from '../utils/securityAccess';
import { VentasSyncBadge, VentasSyncIndicator } from '../components/VentasSyncIndicator';
import { ConfigServidorTab } from '../components/config/ConfigServidorTab';
import { ConfigUsersTab } from '../components/config/ConfigUsersTab';
import { Header } from '../components/Header';
import { ConfigModal } from '../components/ConfigModal';

const PASSWORD = 'clave-secreta-feat003-no-persistir';
const HOY_MS = Date.parse('2026-12-19T14:00:00Z');
const RETENTION_OFF = { maxFiles: 0, minAgeDays: 0 };
const NOOP = () => {};
const ASYNC_NOOP = async () => undefined;

const SEED_USERS: Array<{ usuario: string; rol: UserRole }> = [
  { usuario: 'admin', rol: 'ADMIN' },
  { usuario: 'operador', rol: 'OPERADOR' },
  { usuario: 'reparto1', rol: 'REPARTO' },
];

const EMPTY_WOO_CONFIG: WooCommerceConfig = {
  url: '',
  consumerKey: '',
  consumerSecret: '',
  autoSync: false,
  conectado: false,
};

let dirBase: string;
let dataDir: string;
let backupsDir: string;
let logFile: string;
let reloj: number;
let ventasService: ReturnType<typeof createVentasService>;
let server: http.Server;
let baseUrl: string;

interface RecordedRequest {
  method: string;
  rawUrl: string;
  credentials?: RequestCredentials;
  bodyText: string | null;
}

interface CookieClient {
  fetchImpl: typeof fetch;
  requests: RecordedRequest[];
  getCookie: () => string;
  clearCookie: () => void;
  clearRequests: () => void;
}

function createCookieClient(
  serverBaseUrl: string,
  interceptor?: (req: RecordedRequest) => Promise<Response | null> | Response | null
): CookieClient {
  let cookieHeader = '';
  const requests: RecordedRequest[] = [];

  const fetchImpl: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const reqInit: RequestInit = init ?? {};
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (reqInit.method ?? 'GET').toUpperCase();
    const bodyText = typeof reqInit.body === 'string' ? reqInit.body : null;
    const recorded: RecordedRequest = {
      method,
      rawUrl,
      credentials: reqInit.credentials,
      bodyText,
    };
    requests.push(recorded);

    if (interceptor) {
      const intercepted = await interceptor(recorded);
      if (intercepted) {
        return intercepted;
      }
    }

    const targetUrl =
      rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : `${serverBaseUrl}${rawUrl}`;
    const headers = new Headers(reqInit.headers);
    if (cookieHeader) {
      headers.set('cookie', cookieHeader);
    }

    const response = await globalThis.fetch(targetUrl, { ...reqInit, headers });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0]?.trim() ?? '';
      const eqIndex = pair.indexOf('=');
      const value = eqIndex >= 0 ? pair.slice(eqIndex + 1) : '';
      if (!value || /Max-Age=0/i.test(setCookie)) {
        cookieHeader = '';
      } else {
        cookieHeader = pair;
      }
    }
    return response;
  };

  return {
    fetchImpl,
    requests,
    getCookie: () => cookieHeader,
    clearCookie: () => {
      cookieHeader = '';
    },
    clearRequests: () => {
      requests.length = 0;
    },
  };
}

function createMemoryStorage(
  initial: Record<string, string> = {}
): StorageLike & { store: Map<string, string>; dumpAll: () => string } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    dumpAll: () => JSON.stringify(Array.from(store.entries())),
  };
}

function buildSale(overrides: Partial<Sale> & { id: string; fecha?: string }): Sale {
  const fecha = overrides.fecha ?? '2026-12-19';
  return {
    uid: overrides.uid,
    id: overrides.id,
    fecha,
    clienteId: overrides.clienteId ?? 'CLI-001',
    clienteNombre: overrides.clienteNombre ?? 'José',
    clienteApellido: overrides.clienteApellido ?? 'Pérez',
    clienteEmail: overrides.clienteEmail ?? 'jose.perez@example.com',
    clienteTelefono: overrides.clienteTelefono ?? '11-4444-5555',
    clienteDniCuit: overrides.clienteDniCuit ?? '20-30111222-3',
    clienteDireccion: overrides.clienteDireccion ?? 'Av. Rivadavia 1234',
    clienteLocalidad: overrides.clienteLocalidad ?? 'CABA',
    clienteProvincia: overrides.clienteProvincia ?? 'Buenos Aires',
    clienteCodigoPostal: overrides.clienteCodigoPostal ?? '1406',
    productos: overrides.productos ?? [
      {
        id: 'prod-1',
        nombre: 'Taladro Percutor',
        sku: 'SKU-TP1',
        cantidad: 1,
        precioUnitario: 25000,
        subtotal: 25000,
      },
    ],
    montoTotal: overrides.montoTotal ?? 25000,
    numeroFactura: overrides.numeroFactura ?? '0001-00001001',
    tipoFactura: overrides.tipoFactura ?? 'Factura B',
    metodoPago: overrides.metodoPago ?? 'Efectivo',
    canal: overrides.canal ?? 'Local',
    metodoEnvio: overrides.metodoEnvio ?? 'Transporte propio',
    numeroSeguimiento: overrides.numeroSeguimiento,
    estadoEnvio: overrides.estadoEnvio ?? 'Pendiente',
    notas: overrides.notas ?? 'Sin notas',
    creadoEn: overrides.creadoEn ?? `${fecha}T12:00:00.000Z`,
    pagos: overrides.pagos ?? [],
    estadoEntrega: overrides.estadoEntrega,
    observaciones: overrides.observaciones,
    entregaActualizadaEn: overrides.entregaActualizadaEn,
    entregaPor: overrides.entregaPor,
  };
}

async function fetchServerVentas(client: CookieClient, mes = '2026-12'): Promise<Sale[]> {
  const res = await client.fetchImpl(`/api/ventas?mes=${encodeURIComponent(mes)}`, {
    method: 'GET',
    credentials: 'same-origin',
  });
  expect(res.status).toBe(200);
  return (await res.json()) as Sale[];
}

async function loginRaw(client: CookieClient, usuario: string, password: string): Promise<Response> {
  return client.fetchImpl('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario, password }),
  });
}

function makeConfig(seguridadHabilitada: boolean): AppConfig {
  return {
    ...INITIAL_CONFIG,
    seguridad: {
      seguridadHabilitada,
      modoAutenticacion: 'hibrido_pin_o_password',
      tiempoInactividadMinutos: 15,
      modoProduccionVPS: false,
      bloquearSincronizacionWooCommerce: false,
      bloquearBorradoLogs: false,
    },
  };
}

beforeEach(async () => {
  resetServerSessionPauseForTests();
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat003-'));
  dataDir = path.join(dirBase, 'data');
  backupsDir = path.join(dirBase, 'backups');
  logFile = path.join(dirBase, 'andreani_error.log');
  fs.mkdirSync(dataDir, { recursive: true });

  const usuarios = SEED_USERS.map(({ usuario, rol }) => ({
    usuario,
    rol,
    ...crearCredencial(PASSWORD),
  }));
  fs.writeFileSync(path.join(dataDir, 'usuarios.json'), JSON.stringify(usuarios), 'utf-8');

  reloj = HOY_MS;
  ventasService = createVentasService({ dataDir, now: () => reloj });

  server = http.createServer(async (req, res) => {
    const handled = await handleApiRequest(req, res, {
      dataDir,
      backupsDir,
      logFile,
      retention: RETENTION_OFF,
      ventas: ventasService,
    });
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetServerSessionPauseForTests();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dirBase, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Main Flow (integración punta a punta con servidor real + API + UI)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-003 Main Flow', () => {
  it('FEAT-ENTREGAS-003 Main Flow: conecta ADMIN sin guardar contraseña, asigna uids sin alterar id, sincroniza en tandas, guarda alta/edición, envía lápida de borrado y el badge muestra al día', async () => {
    const client = createCookieClient(baseUrl);
    const storage = createMemoryStorage();

    // 1-2. Conectar como ADMIN sin guardar contraseña en almacenamiento
    const conn = await connectVentasServer('admin', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(conn.ok).toBe(true);
    expect(conn.state.connected).toBe(true);
    expect(conn.state.hasEverConnected).toBe(true);
    expect(conn.state.serverUser).toBe('admin');
    expect(conn.state.serverRol).toBe('ADMIN');
    expect(storage.dumpAll()).not.toContain(PASSWORD);
    expect(JSON.stringify(conn)).not.toContain(PASSWORD);

    // 3. Asignar uid a 5 ventas existentes sin modificar sus id V-AAAA-NNNNN
    const initialRawSales: Sale[] = [
      buildSale({ id: 'V-2026-00001', montoTotal: 10000 }),
      buildSale({ id: 'V-2026-00002', montoTotal: 20000 }),
      buildSale({ id: 'V-2026-00003', montoTotal: 30000 }),
      buildSale({ id: 'V-2026-00004', montoTotal: 40000 }),
      buildSale({ id: 'V-2026-00005', montoTotal: 50000 }),
    ];
    const ensured = ensureSalesHaveUids(initialRawSales);
    expect(ensured.changed).toBe(true);
    expect(ensured.sales.map((s) => s.id)).toEqual([
      'V-2026-00001',
      'V-2026-00002',
      'V-2026-00003',
      'V-2026-00004',
      'V-2026-00005',
    ]);
    const assignedUids = ensured.sales.map((s) => s.uid);
    expect(assignedUids.every((u) => typeof u === 'string' && u.length > 0)).toBe(true);
    expect(new Set(assignedUids).size).toBe(5);

    // 4. Sincronizar las 5 ventas en tandas (batchSize: 2 -> 3 llamadas PUT /api/ventas/sync)
    client.clearRequests();
    const firstSync = await syncVentasWithServer({
      sales: ensured.sales,
      fetchImpl: client.fetchImpl,
      storage,
      batchSize: 2,
    });
    expect(firstSync.ok).toBe(true);
    expect(firstSync.batchesSent).toBe(3);
    expect(firstSync.sentCount).toBe(5);
    expect(firstSync.status).toBe('al día');

    const putSyncCalls = client.requests.filter((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync');
    expect(putSyncCalls).toHaveLength(3);

    const serverAfterInitial = await fetchServerVentas(client);
    expect(serverAfterInitial).toHaveLength(5);
    expect(serverAfterInitial.map((s) => s.id).sort()).toEqual([
      'V-2026-00001',
      'V-2026-00002',
      'V-2026-00003',
      'V-2026-00004',
      'V-2026-00005',
    ]);

    // 5. Guardar una venta nueva y editar una existente -> sincronizan al servidor
    const newSale = ensureSalesHaveUids([buildSale({ id: 'V-2026-00006', montoTotal: 60000 })]).sales[0];
    const updatedSales = ensured.sales.map((s) => (s.id === 'V-2026-00001' ? { ...s, montoTotal: 15500 } : s));
    updatedSales.push(newSale);

    markPendingSync(storage);
    const saveSync = await syncVentasWithServer({
      sales: updatedSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(saveSync.ok).toBe(true);
    expect(saveSync.status).toBe('al día');

    const serverAfterSave = await fetchServerVentas(client);
    expect(serverAfterSave).toHaveLength(6);
    expect(serverAfterSave.find((s) => s.id === 'V-2026-00001')?.montoTotal).toBe(15500);
    expect(serverAfterSave.find((s) => s.id === 'V-2026-00006')?.montoTotal).toBe(60000);

    // 6. Borrar una venta -> recordSaleDeletion encola lápida -> siguiente sync envía { uid, deleted: true }
    const deletedSale = updatedSales[1]; // V-2026-00002
    const remainingSales = updatedSales.filter((s) => s.uid !== deletedSale.uid);
    const afterDeleteQueue = recordSaleDeletion(deletedSale, storage);
    expect(afterDeleteQueue.pendingDeletions).toContain(deletedSale.uid);

    client.clearRequests();
    const deleteSync = await syncVentasWithServer({
      sales: remainingSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(deleteSync.ok).toBe(true);
    expect(deleteSync.status).toBe('al día');
    expect(loadVentasSyncState(storage).pendingDeletions).toEqual([]);

    const tombstoneCall = client.requests.find((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync');
    expect(tombstoneCall).toBeDefined();
    const parsedBatch = JSON.parse(tombstoneCall!.bodyText!) as { ventas: Array<Record<string, unknown>> };
    expect(parsedBatch.ventas).toContainEqual({ uid: deletedSale.uid, deleted: true });

    const serverAfterDelete = await fetchServerVentas(client);
    expect(serverAfterDelete).toHaveLength(5);
    expect(serverAfterDelete.some((s) => s.uid === deletedSale.uid)).toBe(false);

    // 7. El indicador del encabezado muestra 'al día'
    const finalStatus = deriveVentasSyncStatus(loadVentasSyncState(storage), false);
    expect(finalStatus).toBe('al día');
    const badgeHtml = renderToStaticMarkup(<VentasSyncBadge status={finalStatus} />);
    expect(badgeHtml).toContain('al día');
    expect(badgeHtml).toContain('data-sync-status="al día"');
  });
});

// ---------------------------------------------------------------------------
// Flujos Alternativos (AF-01..AF-05)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-003 Flujos Alternativos (AF-01..AF-05)', () => {
  it('FEAT-ENTREGAS-003 AF-01: ante fallo de red o HTTP 503 no lanza excepción, conserva operación local, persiste lastError en pendiente y se recupera al volver la conexión', async () => {
    const storage = createMemoryStorage();
    let faultMode: 'none' | 'network' | '503' = 'none';

    const client = createCookieClient(baseUrl, (req) => {
      if (req.rawUrl === '/api/ventas/sync' && faultMode === 'network') {
        throw new TypeError('Failed to fetch');
      }
      if (req.rawUrl === '/api/ventas/sync' && faultMode === '503') {
        return new Response(JSON.stringify({ error: 'Servidor temporalmente fuera de servicio' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return null;
    });

    const conn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(conn.ok).toBe(true);

    const localSales = ensureSalesHaveUids([buildSale({ id: 'V-2026-00101', montoTotal: 19000 })]).sales;

    // Caso 1: caída de red -> no lanza, estado pendiente, guarda motivo
    faultMode = 'network';
    const netResult = await syncVentasWithServer({
      sales: localSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(netResult.ok).toBe(false);
    expect(netResult.status).toBe('pendiente');
    expect(netResult.status).not.toBe('al día');
    expect(netResult.error).toBeTruthy();
    expect(loadVentasSyncState(storage).lastError).toBe(netResult.error);
    expect(localSales).toHaveLength(1);

    // Caso 2: respuesta 503 -> no lanza, persiste motivo exacto, estado pendiente
    faultMode = '503';
    const res503 = await syncVentasWithServer({
      sales: localSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(res503.ok).toBe(false);
    expect(res503.statusCode).toBe(503);
    expect(res503.status).toBe('pendiente');
    expect(res503.error).toBe('Servidor temporalmente fuera de servicio');
    expect(loadVentasSyncState(storage).lastError).toBe('Servidor temporalmente fuera de servicio');

    const badgeHtml = renderToStaticMarkup(
      <VentasSyncBadge status={res503.status} lastError={loadVentasSyncState(storage).lastError} />
    );
    expect(badgeHtml).toContain('pendiente');
    expect(badgeHtml).toContain('Servidor temporalmente fuera de servicio');

    // Recuperación: vuelve la conexión -> reintento exitoso limpia lastError y pasa a 'al día'
    faultMode = 'none';
    const retryResult = await syncVentasWithServer({
      sales: localSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(retryResult.ok).toBe(true);
    expect(retryResult.status).toBe('al día');
    expect(loadVentasSyncState(storage).lastError).toBeNull();

    const serverSales = await fetchServerVentas(client);
    expect(serverSales).toHaveLength(1);
    expect(serverSales[0].uid).toBe(localSales[0].uid);
  });

  it('FEAT-ENTREGAS-003 AF-02: credenciales rechazadas (401) o cuenta del servidor con rol REPARTO mantienen connected: false y cierran la sesión de REPARTO', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    // Credenciales inválidas -> 401
    const badCreds = await connectVentasServer('admin', 'clave-incorrecta', {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(badCreds.ok).toBe(false);
    expect(badCreds.statusCode).toBe(401);
    expect(badCreds.state.connected).toBe(false);
    expect(loadVentasSyncState(storage).connected).toBe(false);
    expect(deriveVentasSyncStatus(loadVentasSyncState(storage), false)).toBe('sin conectar');

    // Cuenta válida pero con rol REPARTO -> rechazada (403) y deslogueada en el servidor
    client.clearRequests();
    const repartoConn = await connectVentasServer('reparto1', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(repartoConn.ok).toBe(false);
    expect(repartoConn.statusCode).toBe(403);
    expect(repartoConn.state.connected).toBe(false);
    expect(loadVentasSyncState(storage).connected).toBe(false);
    expect(loadVentasSyncState(storage).hasEverConnected).toBe(false);

    // Se invocó /api/auth/logout y la cookie ya no tiene sesión activa
    expect(client.requests.some((r) => r.method === 'POST' && r.rawUrl === '/api/auth/logout')).toBe(true);
    expect(client.getCookie()).toBe('');
    const meRes = await client.fetchImpl('/api/auth/me', { method: 'GET', credentials: 'same-origin' });
    expect(meRes.status).toBe(401);
  });

  it('FEAT-ENTREGAS-003 AF-03: sesión vencida (401 al vencer DURACION_SESION_MS) marca requiere ingreso en badge y reenterVentasServer reanuda sin guardar clave ni entrar en Configuración', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    const conn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(conn.ok).toBe(true);

    const sales = ensureSalesHaveUids([buildSale({ id: 'V-2026-00201', montoTotal: 31000 })]).sales;
    const initial = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(initial.ok).toBe(true);
    expect(initial.status).toBe('al día');

    // Avanzar reloj más allá de DURACION_SESION_MS para expirar la sesión real del servidor
    reloj += DURACION_SESION_MS + 1000;

    const expiredSync = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(expiredSync.ok).toBe(false);
    expect(expiredSync.statusCode).toBe(401);
    expect(expiredSync.status).toBe('requiere ingreso');
    expect(loadVentasSyncState(storage).sessionRequired).toBe(true);
    expect(deriveVentasSyncStatus(loadVentasSyncState(storage), false)).toBe('requiere ingreso');

    const badgeHtml = renderToStaticMarkup(<VentasSyncBadge status="requiere ingreso" />);
    expect(badgeHtml).toContain('requiere ingreso');
    expect(badgeHtml).toContain('data-sync-status="requiere ingreso"');

    // Reingreso fuera de Configuración (ej. usando cuenta OPERADOR del servidor)
    const reenter = await reenterVentasServer('operador', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(reenter.ok).toBe(true);
    expect(reenter.state.connected).toBe(true);
    expect(reenter.state.sessionRequired).toBe(false);
    expect(storage.dumpAll()).not.toContain(PASSWORD);
    expect(JSON.stringify(reenter)).not.toContain(PASSWORD);

    // La sincronización reanuda y llega a 'al día'
    const resumedSync = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(resumedSync.ok).toBe(true);
    expect(resumedSync.status).toBe('al día');
  });

  it('FEAT-ENTREGAS-003 AF-04: backup legacy sin uid empareja por id preservando estadoEntrega/observaciones en servidor, avisa antes de confirmar, sube tandas antes de un único POST /api/ventas/restaurar y ante corte queda pendiente sin alterar borrados', async () => {
    const storage = createMemoryStorage();
    let failSecondPut = false;
    let putCountDuringFault = 0;

    const client = createCookieClient(baseUrl, (req) => {
      if (failSecondPut && req.method === 'PUT' && req.rawUrl === '/api/ventas/sync') {
        putCountDuringFault += 1;
        if (putCountDuringFault === 2) {
          return new Response(JSON.stringify({ error: 'Corte en tanda 2' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return null;
    });

    // 1. Conectar y subir 3 ventas iniciales con uids conocidos
    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const currentLocalSales: Sale[] = [
      buildSale({ uid: 'uid-local-1', id: 'V-2026-00001', montoTotal: 10000 }),
      buildSale({ uid: 'uid-local-2', id: 'V-2026-00002', montoTotal: 20000 }),
      buildSale({ uid: 'uid-local-3', id: 'V-2026-00003', montoTotal: 30000 }),
    ];
    const seedSync = await syncVentasWithServer({
      sales: currentLocalSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(seedSync.ok).toBe(true);

    // 2. Reparto registra entrega en uid-local-1 (estadoEntrega y observaciones en servidor)
    const repartoClient = createCookieClient(baseUrl);
    const repartoLogin = await loginRaw(repartoClient, 'reparto1', PASSWORD);
    expect(repartoLogin.status).toBe(200);
    const patchRes = await repartoClient.fetchImpl('/api/reparto/ventas/uid-local-1', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        estadoEntrega: 'Entregado',
        observaciones: 'Entregado en recepción',
      }),
    });
    expect(patchRes.status).toBe(200);

    // 3. Backup legacy SIN uid: contiene V-2026-00001 y V-2026-00002 (coincidentes) + V-2026-00099 (nueva);
    //    NO contiene V-2026-00003 (deberá quedar borrada SOLO al completarse POST /api/ventas/restaurar)
    const legacyBackupSales: Sale[] = [
      buildSale({ id: 'V-2026-00001', montoTotal: 11000 }),
      buildSale({ id: 'V-2026-00002', montoTotal: 22000 }),
      buildSale({ id: 'V-2026-00099', montoTotal: 99000 }),
    ];
    const prepared = prepareRestoredSalesWithUids(legacyBackupSales, currentLocalSales);
    expect(prepared.hadMissingUids).toBe(true);
    expect(prepared.matchedByIdCount).toBe(2);
    expect(prepared.generatedNewUidCount).toBe(1);
    expect(prepared.sales[0].uid).toBe('uid-local-1');
    expect(prepared.sales[1].uid).toBe('uid-local-2');
    expect(prepared.sales[2].uid).toBeTruthy();
    expect(prepared.sales[2].uid).not.toBe('uid-local-1');
    expect(prepared.sales[2].uid).not.toBe('uid-local-2');
    expect(prepared.sales[2].uid).not.toBe('uid-local-3');
    expect(prepared.sales.map((s) => s.id)).toEqual(['V-2026-00001', 'V-2026-00002', 'V-2026-00099']);

    // Aviso previo a confirmar restauración
    const notice = describeServerRestoreNotice(prepared, true);
    expect(notice).not.toBeNull();
    expect(notice!).toContain('tandas');
    expect(notice!).toContain('2 venta(s) coincidentes por ID');
    expect(notice!).toContain('1 venta(s) sin coincidencia local');
    expect(notice!).toContain('estado de entrega');

    // Marcar restauración pendiente
    const restoredUids = prepared.sales.map((s) => s.uid!);
    const afterMark = markPendingRestore(restoredUids, storage);
    expect(afterMark.pendingRestoreUids).toEqual(restoredUids);

    // 4. Interrupción tras la tanda 1 (fallo 503 en la tanda 2, antes de POST /api/ventas/restaurar)
    client.clearRequests();
    failSecondPut = true;
    putCountDuringFault = 0;

    const interrupted = await syncVentasWithServer({
      sales: prepared.sales,
      fetchImpl: client.fetchImpl,
      storage,
      batchSize: 2,
    });
    expect(interrupted.ok).toBe(false);
    expect(interrupted.restored).toBe(false);
    expect(interrupted.status).toBe('pendiente');
    expect(interrupted.status).not.toBe('al día');

    // POST /api/ventas/restaurar NO debe haberse enviado mientras falten tandas
    expect(client.requests.some((r) => r.rawUrl === '/api/ventas/restaurar')).toBe(false);
    expect(loadVentasSyncState(storage).pendingRestoreUids).toEqual(restoredUids);
    expect(deriveVentasSyncStatus(loadVentasSyncState(storage), false)).toBe('pendiente');

    // Ningún borrado en el servidor cambió todavía: uid-local-3 sigue activa
    const serverWhileInterrupted = await fetchServerVentas(client);
    expect(serverWhileInterrupted.some((s) => s.uid === 'uid-local-3')).toBe(true);

    // 5. Reintento tras recuperar conexión: sube todas las tandas y al final envía un único POST /api/ventas/restaurar
    failSecondPut = false;
    client.clearRequests();

    const completed = await syncVentasWithServer({
      sales: prepared.sales,
      fetchImpl: client.fetchImpl,
      storage,
      batchSize: 2,
    });
    expect(completed.ok).toBe(true);
    expect(completed.restored).toBe(true);
    expect(completed.batchesSent).toBe(2);
    expect(completed.status).toBe('al día');
    expect(loadVentasSyncState(storage).pendingRestoreUids).toBeNull();

    const syncAndRestoreCalls = client.requests.filter(
      (r) => r.rawUrl === '/api/ventas/sync' || r.rawUrl === '/api/ventas/restaurar'
    );
    expect(syncAndRestoreCalls.map((r) => `${r.method} ${r.rawUrl}`)).toEqual([
      'PUT /api/ventas/sync',
      'PUT /api/ventas/sync',
      'POST /api/ventas/restaurar',
    ]);
    const restoreBody = JSON.parse(syncAndRestoreCalls[2].bodyText!) as { uids: string[] };
    expect(restoreBody.uids).toEqual(restoredUids);

    // En el servidor: uid-local-1 conserva estadoEntrega y observaciones; uid-local-3 quedó eliminada
    const serverAfterRestore = await fetchServerVentas(client);
    expect(serverAfterRestore.map((s) => s.uid).sort()).toEqual([...restoredUids].sort());
    const preservedSale = serverAfterRestore.find((s) => s.uid === 'uid-local-1');
    expect(preservedSale?.estadoEntrega).toBe('Entregado');
    expect(preservedSale?.observaciones).toBe('Entregado en recepción');
    expect(preservedSale?.montoTotal).toBe(11000);
    expect(serverAfterRestore.some((s) => s.uid === 'uid-local-3')).toBe(false);
  });

  it('FEAT-ENTREGAS-003 AF-05: disconnectVentasServer pasa a sin conectar, conserva pendingDeletions y encola borrados hechos desconectado para enviarlos al reconectar', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const sales: Sale[] = [
      buildSale({ uid: 'uid-af05-1', id: 'V-2026-00501' }),
      buildSale({ uid: 'uid-af05-2', id: 'V-2026-00502' }),
      buildSale({ uid: 'uid-af05-3', id: 'V-2026-00503' }),
    ];
    const firstSync = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(firstSync.ok).toBe(true);

    // Encolar un borrado antes de desconectar (todavía sin sincronizar)
    recordSaleDeletion({ uid: 'uid-af05-1' }, storage);

    // Desconectar
    const disc = await disconnectVentasServer({ fetchImpl: client.fetchImpl, storage });
    expect(disc.ok).toBe(true);
    expect(disc.state.connected).toBe(false);
    expect(disc.state.hasEverConnected).toBe(true);
    expect(disc.state.pendingDeletions).toEqual(['uid-af05-1']);
    expect(deriveVentasSyncStatus(disc.state, false)).toBe('sin conectar');

    // Borrar otra venta estando desconectado -> se suma a la cola persistente
    const afterOfflineDel = recordSaleDeletion({ uid: 'uid-af05-2' }, storage);
    expect(afterOfflineDel.pendingDeletions).toEqual(['uid-af05-1', 'uid-af05-2']);

    // Reconectar y sincronizar la venta restante -> ambos borrados llegan al servidor
    const reconn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(reconn.ok).toBe(true);
    expect(reconn.state.pendingDeletions).toEqual(['uid-af05-1', 'uid-af05-2']);

    const syncAfterReconn = await syncVentasWithServer({
      sales: [sales[2]],
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(syncAfterReconn.ok).toBe(true);
    expect(syncAfterReconn.status).toBe('al día');
    expect(loadVentasSyncState(storage).pendingDeletions).toEqual([]);

    const serverSales = await fetchServerVentas(client);
    expect(serverSales.map((s) => s.uid)).toEqual(['uid-af05-3']);
  });
});

// ---------------------------------------------------------------------------
// Reglas de Negocio (BR-001..BR-007) y Criterios vinculados
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-003 Reglas de Negocio (BR-001..BR-007)', () => {
  it('FEAT-ENTREGAS-003 BR-001 / AC-001: conectar con credenciales válidas deja connected: true y la contraseña nunca aparece en localStorage ni en el estado persistido', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    const conn = await connectVentasServer('admin', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(conn.ok).toBe(true);
    expect(conn.state.connected).toBe(true);

    const rawStored = storage.getItem(VENTAS_SYNC_STORAGE_KEY);
    expect(rawStored).toBeTruthy();
    expect(rawStored!).not.toContain(PASSWORD);
    expect(storage.dumpAll()).not.toContain(PASSWORD);
    expect(JSON.stringify(conn)).not.toContain(PASSWORD);

    // Incluso si se intentara inyectar una propiedad `password` en saveVentasSyncState, se sanitiza y descarta
    const stateWithExtra = {
      ...conn.state,
      password: PASSWORD,
      clave: PASSWORD,
    } as VentasSyncPersistedState;
    const saved = saveVentasSyncState(stateWithExtra, storage);
    expect(JSON.stringify(saved)).not.toContain(PASSWORD);
    expect(storage.getItem(VENTAS_SYNC_STORAGE_KEY)!).not.toContain(PASSWORD);
  });

  it('FEAT-ENTREGAS-003 BR-002: asigna uids únicos no reutilizables sin cambiar sale.id, no encola borrados antes de la primera conexión y conserva borrados posteriores incluso desconectado', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    // 1. Generación de uids únicos sin alterar id V-AAAA-NNNNN
    const batchSales: Sale[] = Array.from({ length: 15 }, (_, idx) =>
      buildSale({ id: `V-2026-${String(idx + 1).padStart(5, '0')}` })
    );
    const ensured1 = ensureSalesHaveUids(batchSales);
    expect(ensured1.changed).toBe(true);
    const uidSet = new Set(ensured1.sales.map((s) => s.uid));
    expect(uidSet.size).toBe(15);
    expect(ensured1.sales.map((s) => s.id)).toEqual(batchSales.map((s) => s.id));

    // Reejecutar sobre ventas que ya tienen uid no los cambia ni los regenera
    const ensured2 = ensureSalesHaveUids(ensured1.sales);
    expect(ensured2.changed).toBe(false);
    expect(ensured2.sales.map((s) => s.uid)).toEqual(ensured1.sales.map((s) => s.uid));

    // 2. Borrado ANTES de la primera conexión (hasEverConnected: false) -> NO se encola ni se envía
    expect(loadVentasSyncState(storage).hasEverConnected).toBe(false);
    const beforeConnState = recordSaleDeletion({ uid: 'uid-borrado-antes-de-conectar' }, storage);
    expect(beforeConnState.pendingDeletions).toEqual([]);

    // 3. Conectar por primera vez -> no envía borrados previos
    const conn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(conn.ok).toBe(true);
    expect(conn.state.hasEverConnected).toBe(true);
    expect(conn.state.pendingDeletions).toEqual([]);

    // 4. Borrados posteriores (incluso desconectado) sí quedan en cola sin duplicados hasta enviarse
    await disconnectVentasServer({ fetchImpl: client.fetchImpl, storage });
    recordSaleDeletion({ uid: 'uid-post-1' }, storage);
    recordSaleDeletion({ uid: 'uid-post-1' }, storage);
    const queued = recordSaleDeletion({ uid: 'uid-post-2' }, storage);
    expect(queued.pendingDeletions).toEqual(['uid-post-1', 'uid-post-2']);
  });

  it('FEAT-ENTREGAS-003 BR-003 / AC-005: con el servidor inaccesible la sincronización falla sin lanzar, la venta local queda intacta, lastError registra el motivo y el estado + badge muestran pendiente', async () => {
    const storage = createMemoryStorage();
    let unreachable = false;

    const client = createCookieClient(baseUrl, (req) => {
      if (unreachable && req.rawUrl === '/api/ventas/sync') {
        throw new TypeError('Failed to fetch');
      }
      return null;
    });

    const conn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(conn.ok).toBe(true);

    // Simular guardado local con servidor inaccesible
    const localSales = ensureSalesHaveUids([buildSale({ id: 'V-2026-00301', montoTotal: 42500 })]).sales;
    unreachable = true;

    const syncRes = await syncVentasWithServer({
      sales: localSales,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(syncRes.ok).toBe(false);
    expect(syncRes.status).toBe('pendiente');
    expect(syncRes.error).toBeTruthy();

    // La venta local permanece intacta
    expect(localSales).toHaveLength(1);
    expect(localSales[0].id).toBe('V-2026-00301');
    expect(localSales[0].montoTotal).toBe(42500);

    // Estado persistido y badge muestran 'pendiente' con el motivo
    const persisted = loadVentasSyncState(storage);
    expect(persisted.lastError).toBe(syncRes.error);
    expect(deriveVentasSyncStatus(persisted, false)).toBe('pendiente');

    const badgeHtml = renderToStaticMarkup(<VentasSyncBadge status="pendiente" lastError={persisted.lastError} />);
    expect(badgeHtml).toContain('pendiente');
    expect(badgeHtml).toContain(persisted.lastError!);
  });

  it('FEAT-ENTREGAS-003 BR-004 / AC-007: OPERADOR local con seguridad activa nunca accede a Configuración aunque configuracion:full esté en la matriz; ADMIN o seguridad desactivada sí pueden; REPARTO no conecta', async () => {
    // Inyectar permiso 'configuracion': 'full' para OPERADOR en localStorage
    const mockedLocalStorage = createMemoryStorage({
      [PERMISSIONS_STORAGE_KEY]: JSON.stringify({
        OPERADOR: {
          ventas: 'full',
          configuracion: 'full',
        },
      }),
    });
    vi.stubGlobal('localStorage', mockedLocalStorage);

    // Restricción fija en permissionService y securityAccess
    expect(resolveUserPermission('OPERADOR', 'configuracion')).toBe('none');
    expect(getRolePermissions().OPERADOR.configuracion).toBe('none');
    expect(canOpenConfig('OPERADOR', true)).toBe(false);
    expect(canOpenConfig('ADMIN', true)).toBe(true);
    expect(canOpenConfig('OPERADOR', false)).toBe(true);

    // Header para OPERADOR con seguridad activa (con y sin prop explícito) NO renderiza #btn-configuracion
    const headerOperadorHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={10000}
        monthSalesCount={1}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        canOpenConfig={canOpenConfig('OPERADOR', true)}
        currentRole="OPERADOR"
        wooConnected={false}
      />
    );
    expect(headerOperadorHtml).not.toContain('id="btn-configuracion"');

    const headerOperadorDefaultHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={10000}
        monthSalesCount={1}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        currentRole="OPERADOR"
        wooConnected={false}
      />
    );
    expect(headerOperadorDefaultHtml).not.toContain('id="btn-configuracion"');

    // Header para ADMIN sí renderiza #btn-configuracion
    const headerAdminHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={10000}
        monthSalesCount={1}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        canOpenConfig={canOpenConfig('ADMIN', true)}
        currentRole="ADMIN"
        wooConnected={false}
      />
    );
    expect(headerAdminHtml).toContain('id="btn-configuracion"');

    // ConfigModal con seguridad activa: vacío para OPERADOR, visible para ADMIN
    const configSecOn = makeConfig(true);
    const fullAppState = {
      sales: [],
      catalog: [],
      budgets: [],
      customers: [],
      config: configSecOn,
      wooConfig: EMPTY_WOO_CONFIG,
    };

    const modalOperadorHtml = renderToStaticMarkup(
      <ConfigModal
        isOpen={true}
        onClose={NOOP}
        config={configSecOn}
        onSaveConfig={NOOP}
        onRestoreBackup={NOOP}
        fullAppState={fullAppState}
        currentRole="OPERADOR"
      />
    );
    expect(modalOperadorHtml).toBe('');

    const modalAdminHtml = renderToStaticMarkup(
      <ConfigModal
        isOpen={true}
        onClose={NOOP}
        config={configSecOn}
        onSaveConfig={NOOP}
        onRestoreBackup={NOOP}
        fullAppState={fullAppState}
        currentRole="ADMIN"
      />
    );
    expect(modalAdminHtml.length).toBeGreaterThan(0);

    // ConfigServidorTab expone controles de conexión/desconexión dentro de Configuración
    const serverTabDisconnectedHtml = renderToStaticMarkup(
      <ConfigServidorTab
        status="sin conectar"
        connected={false}
        serverUser={null}
        serverRol={null}
        lastSyncAt={null}
        lastError={null}
        pendingDeletionsCount={0}
        hasPendingRestore={false}
        onConnect={async () => ({ ok: false, state: loadVentasSyncState(createMemoryStorage()) })}
        onDisconnect={ASYNC_NOOP}
        onSyncNow={ASYNC_NOOP}
      />
    );
    expect(serverTabDisconnectedHtml).toContain('id="btn-conectar-servidor"');
    expect(serverTabDisconnectedHtml).not.toContain('id="btn-desconectar-servidor"');

    const serverTabConnectedHtml = renderToStaticMarkup(
      <ConfigServidorTab
        status="al día"
        connected={true}
        serverUser="admin"
        serverRol="ADMIN"
        lastSyncAt="2026-12-19T14:00:00.000Z"
        lastError={null}
        pendingDeletionsCount={0}
        hasPendingRestore={false}
        onConnect={async () => ({ ok: false, state: loadVentasSyncState(createMemoryStorage()) })}
        onDisconnect={ASYNC_NOOP}
        onSyncNow={ASYNC_NOOP}
      />
    );
    expect(serverTabConnectedHtml).toContain('id="btn-desconectar-servidor"');

    // Una cuenta REPARTO nunca conecta la app
    const client = createCookieClient(baseUrl);
    const repartoAttempt = await connectVentasServer('reparto1', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage: createMemoryStorage(),
    });
    expect(repartoAttempt.ok).toBe(false);
    expect(repartoAttempt.statusCode).toBe(403);
    expect(repartoAttempt.state.connected).toBe(false);
  });

  it('FEAT-ENTREGAS-003 BR-005 / AC-002 / AC-003: app conectada con sesión válida sincroniza en tandas al abrir (AC-002), al guardar venta (AC-003), reintenta al volver la conexión y envía un único POST /api/ventas/restaurar solo tras todas las tandas', async () => {
    const storage = createMemoryStorage();
    let offline = false;

    const client = createCookieClient(baseUrl, (req) => {
      if (offline && req.rawUrl === '/api/ventas/sync') {
        throw new TypeError('Failed to fetch');
      }
      return null;
    });

    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });

    // AC-002: al abrir con sesión válida, envía ventas existentes con PUT /api/ventas/sync en tandas
    const openSales = ensureSalesHaveUids([
      buildSale({ id: 'V-2026-00601', montoTotal: 1000 }),
      buildSale({ id: 'V-2026-00602', montoTotal: 2000 }),
      buildSale({ id: 'V-2026-00603', montoTotal: 3000 }),
      buildSale({ id: 'V-2026-00604', montoTotal: 4000 }),
      buildSale({ id: 'V-2026-00605', montoTotal: 5000 }),
    ]).sales;

    client.clearRequests();
    const openSync = await syncVentasWithServer({
      sales: openSales,
      fetchImpl: client.fetchImpl,
      storage,
      batchSize: 2,
    });
    expect(openSync.ok).toBe(true);
    expect(openSync.batchesSent).toBe(3);
    expect(client.requests.filter((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync')).toHaveLength(3);
    expect(await fetchServerVentas(client)).toHaveLength(5);

    // AC-003: al guardar una venta nueva, llega al servidor sin acción adicional
    const savedSale = ensureSalesHaveUids([buildSale({ id: 'V-2026-00606', montoTotal: 6000 })]).sales[0];
    const salesAfterSave = [...openSales, savedSale];
    markPendingSync(storage);
    const saveSync = await syncVentasWithServer({
      sales: salesAfterSave,
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(saveSync.ok).toBe(true);
    expect(saveSync.status).toBe('al día');
    expect((await fetchServerVentas(client)).some((s) => s.uid === savedSale.uid)).toBe(true);

    // Reintento al volver la conexión
    const offlineSale = ensureSalesHaveUids([buildSale({ id: 'V-2026-00607', montoTotal: 7000 })]).sales[0];
    const salesWithOffline = [...salesAfterSave, offlineSale];
    offline = true;
    const failed = await syncVentasWithServer({ sales: salesWithOffline, fetchImpl: client.fetchImpl, storage });
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe('pendiente');

    offline = false;
    const retried = await syncVentasWithServer({ sales: salesWithOffline, fetchImpl: client.fetchImpl, storage });
    expect(retried.ok).toBe(true);
    expect(retried.status).toBe('al día');
    expect((await fetchServerVentas(client)).some((s) => s.uid === offlineSale.uid)).toBe(true);

    // Restauración: todas las tandas PUT /api/ventas/sync antes de un único POST /api/ventas/restaurar
    const restoreSubset = openSales.slice(0, 4);
    const subsetUids = restoreSubset.map((s) => s.uid!);
    markPendingRestore(subsetUids, storage);

    client.clearRequests();
    const restoreSync = await syncVentasWithServer({
      sales: restoreSubset,
      fetchImpl: client.fetchImpl,
      storage,
      batchSize: 2,
    });
    expect(restoreSync.ok).toBe(true);
    expect(restoreSync.restored).toBe(true);
    expect(restoreSync.batchesSent).toBe(2);

    const sequence = client.requests
      .filter((r) => r.rawUrl === '/api/ventas/sync' || r.rawUrl === '/api/ventas/restaurar')
      .map((r) => `${r.method} ${r.rawUrl}`);
    expect(sequence).toEqual(['PUT /api/ventas/sync', 'PUT /api/ventas/sync', 'POST /api/ventas/restaurar']);
  });

  it('FEAT-ENTREGAS-003 BR-006: deriveVentasSyncStatus y VentasSyncBadge cubren los 5 estados exactos y nunca devuelven al día con pendientes o error', () => {
    const baseSynced: VentasSyncPersistedState = {
      connected: true,
      hasEverConnected: true,
      serverUser: 'admin',
      serverRol: 'ADMIN',
      pendingDeletions: [],
      pendingSync: false,
      pendingRestoreUids: null,
      sessionRequired: false,
      lastSyncAt: '2026-12-19T14:00:00.000Z',
      lastError: null,
    };

    // 1. Los 5 estados exactos
    const cases: Array<{ expected: VentasSyncStatus; state: VentasSyncPersistedState; isSyncing: boolean }> = [
      { expected: 'sin conectar', state: { ...baseSynced, connected: false }, isSyncing: false },
      { expected: 'sincronizando', state: baseSynced, isSyncing: true },
      { expected: 'al día', state: baseSynced, isSyncing: false },
      { expected: 'pendiente', state: { ...baseSynced, pendingSync: true }, isSyncing: false },
      { expected: 'requiere ingreso', state: { ...baseSynced, sessionRequired: true }, isSyncing: false },
    ];

    for (const item of cases) {
      expect(deriveVentasSyncStatus(item.state, item.isSyncing)).toBe(item.expected);
      const html = renderToStaticMarkup(<VentasSyncBadge status={item.expected} />);
      expect(html).toContain(item.expected);
      expect(html).toContain(`data-sync-status="${item.expected}"`);
    }

    // 2. Nunca devuelve 'al día' mientras quede algo por llegar o exista un error
    expect(deriveVentasSyncStatus({ ...baseSynced, pendingSync: true }, false)).not.toBe('al día');
    expect(deriveVentasSyncStatus({ ...baseSynced, pendingDeletions: ['uid-pend'] }, false)).not.toBe('al día');
    expect(deriveVentasSyncStatus({ ...baseSynced, pendingRestoreUids: ['uid-1'] }, false)).not.toBe('al día');
    expect(deriveVentasSyncStatus({ ...baseSynced, lastError: 'Timeout' }, false)).not.toBe('al día');
    expect(deriveVentasSyncStatus({ ...baseSynced, lastSyncAt: null }, false)).not.toBe('al día');
    expect(deriveVentasSyncStatus({ ...baseSynced, sessionRequired: true }, false)).not.toBe('al día');
  });

  it('FEAT-ENTREGAS-003 BR-007: todas las peticiones usan rutas relativas /api/... del mismo origen sin URL configurable en ConfigServidorTab, ConfigUsersTab no ofrece REPARTO y el sync no envía ni sobrescribe datos de entrega', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    // 1. Mismo origen: todas las peticiones son relativas `/api/...` con `credentials: 'same-origin'`
    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const sale = buildSale({ uid: 'uid-br007-1', id: 'V-2026-00701', montoTotal: 55000 });
    await syncVentasWithServer({ sales: [sale], fetchImpl: client.fetchImpl, storage });
    await disconnectVentasServer({ fetchImpl: client.fetchImpl, storage });

    expect(client.requests.length).toBeGreaterThanOrEqual(3);
    for (const req of client.requests) {
      expect(req.rawUrl.startsWith('/api/')).toBe(true);
      expect(req.rawUrl).not.toMatch(/^https?:\/\//i);
      expect(req.credentials).toBe('same-origin');
    }

    // 2. ConfigServidorTab no tiene campo de dirección/URL configurable
    const serverTabHtml = renderToStaticMarkup(
      <ConfigServidorTab
        status="sin conectar"
        connected={false}
        serverUser={null}
        serverRol={null}
        lastSyncAt={null}
        lastError={null}
        pendingDeletionsCount={0}
        hasPendingRestore={false}
        onConnect={async () => ({ ok: false, state: loadVentasSyncState(createMemoryStorage()) })}
        onDisconnect={ASYNC_NOOP}
        onSyncNow={ASYNC_NOOP}
      />
    );
    expect(serverTabHtml).not.toContain('type="url"');
    const serverTabInputs = Array.from(serverTabHtml.matchAll(/<input\b[^>]*>/g), (m) => m[0]);
    expect(serverTabInputs).toHaveLength(2);
    expect(serverTabInputs[0]).toContain('id="config-servidor-usuario"');
    expect(serverTabInputs[1]).toContain('id="config-servidor-password"');
    expect(serverTabHtml).not.toMatch(/url del servidor|dirección del servidor|host del servidor/i);

    // 3. ConfigUsersTab no ofrece rol REPARTO ni en su vista renderizada ni en las opciones de rol
    const usersTabHtml = renderToStaticMarkup(
      <ConfigUsersTab secConfig={makeConfig(true).seguridad!} setSecConfig={NOOP} currentRole="ADMIN" />
    );
    expect(usersTabHtml).not.toContain('REPARTO');
    const configUsersSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/config/ConfigUsersTab.tsx'),
      'utf-8'
    );
    const roleOptions = Array.from(configUsersSource.matchAll(/<option\s+value="([^"]+)"/g), (m) => m[1]);
    expect(roleOptions).toContain('OPERADOR');
    expect(roleOptions).toContain('ADMIN');
    expect(roleOptions).not.toContain('REPARTO');

    // 4. El sync no envía campos de entrega y el servidor preserva los datos registrados por reparto
    const repartoClient = createCookieClient(baseUrl);
    await loginRaw(repartoClient, 'reparto1', PASSWORD);
    const patchRes = await repartoClient.fetchImpl('/api/reparto/ventas/uid-br007-1', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        estadoEntrega: 'Entregado',
        observaciones: 'Firmó titular',
      }),
    });
    expect(patchRes.status).toBe(200);

    // Reconectar y resincronizar una copia local que traiga campos de entrega manipulados
    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const saleWithStaleDelivery: Sale = {
      ...sale,
      montoTotal: 58000,
      estadoEntrega: 'Pendiente',
      observaciones: 'NO DEBE PISAR',
      entregaActualizadaEn: '2020-01-01T00:00:00.000Z',
      entregaPor: 'intruso',
    };

    const batches = buildSyncBatches([saleWithStaleDelivery], []);
    const payloadObj = batches[0][0] as unknown as Record<string, unknown>;
    expect(payloadObj).not.toHaveProperty('estadoEntrega');
    expect(payloadObj).not.toHaveProperty('observaciones');
    expect(payloadObj).not.toHaveProperty('entregaActualizadaEn');
    expect(payloadObj).not.toHaveProperty('entregaPor');
    expect(payloadObj).not.toHaveProperty('deleted');

    client.clearRequests();
    const resync = await syncVentasWithServer({
      sales: [saleWithStaleDelivery],
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(resync.ok).toBe(true);

    const putReq = client.requests.find((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync');
    expect(putReq?.bodyText).not.toContain('estadoEntrega');
    expect(putReq?.bodyText).not.toContain('observaciones');
    expect(putReq?.bodyText).not.toContain('entregaActualizadaEn');
    expect(putReq?.bodyText).not.toContain('entregaPor');

    // En el servidor, la actualización comercial llegó pero los datos de entrega siguen intactos
    const serverSales = await fetchServerVentas(client);
    const stored = serverSales.find((s) => s.uid === 'uid-br007-1');
    expect(stored?.montoTotal).toBe(58000);
    expect(stored?.estadoEntrega).toBe('Entregado');
    expect(stored?.observaciones).toBe('Firmó titular');
    expect(stored?.entregaPor).toBe('reparto1');
  });
});

// ---------------------------------------------------------------------------
// Criterios de Aceptación dedicados (AC-004, AC-006, AC-008)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-003 Criterios de Aceptación (AC-004, AC-006, AC-008)', () => {
  it('FEAT-ENTREGAS-003 AC-004: al borrar una venta ya sincronizada se encola su lápida y al completarse la sincronización el servidor recibe { uid, deleted: true } y GET /api/ventas la excluye', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const saleA = buildSale({ uid: 'uid-ac004-a', id: 'V-2026-00401' });
    const saleB = buildSale({ uid: 'uid-ac004-b', id: 'V-2026-00402' });

    const initialSync = await syncVentasWithServer({
      sales: [saleA, saleB],
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(initialSync.ok).toBe(true);
    expect((await fetchServerVentas(client)).map((s) => s.uid).sort()).toEqual(['uid-ac004-a', 'uid-ac004-b']);

    // Operador borra saleA
    const queued = recordSaleDeletion(saleA, storage);
    expect(queued.pendingDeletions).toEqual(['uid-ac004-a']);

    client.clearRequests();
    const deleteSync = await syncVentasWithServer({
      sales: [saleB],
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(deleteSync.ok).toBe(true);
    expect(deleteSync.status).toBe('al día');
    expect(loadVentasSyncState(storage).pendingDeletions).toEqual([]);

    const syncReq = client.requests.find((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync');
    expect(syncReq).toBeDefined();
    const sentBody = JSON.parse(syncReq!.bodyText!) as { ventas: Array<Record<string, unknown>> };
    expect(sentBody.ventas).toContainEqual({ uid: 'uid-ac004-a', deleted: true });

    // GET /api/ventas ya no devuelve la venta borrada
    const afterDelete = await fetchServerVentas(client);
    expect(afterDelete.map((s) => s.uid)).toEqual(['uid-ac004-b']);
  });

  it('FEAT-ENTREGAS-003 AC-006: con sesión vencida (requiere ingreso) y usuario local OPERADOR sin acceso a Configuración, VentasSyncIndicator muestra el botón clickeable requiere ingreso y reenterVentasServer reanuda fuera de Configuración', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    // 1. Conectar, sincronizar y vencer la sesión del servidor
    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const sales = [buildSale({ uid: 'uid-ac006-1', id: 'V-2026-00610', montoTotal: 12000 })];
    expect((await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage })).ok).toBe(true);

    reloj += DURACION_SESION_MS + 1000;
    const expired = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(expired.status).toBe('requiere ingreso');

    // 2. El usuario local OPERADOR con seguridad activa no puede abrir Configuración, pero SÍ ve el botón requiere ingreso en el Header
    expect(canOpenConfig('OPERADOR', true)).toBe(false);
    const indicatorNode = (
      <VentasSyncIndicator
        status="requiere ingreso"
        connected={true}
        serverUser="admin"
        serverRol="ADMIN"
        lastSyncAt={loadVentasSyncState(storage).lastSyncAt}
        lastError={loadVentasSyncState(storage).lastError}
        pendingDeletionsCount={0}
        hasPendingRestore={false}
        onSyncNow={ASYNC_NOOP}
        onReenter={(u, p) => reenterVentasServer(u, p, { fetchImpl: client.fetchImpl, storage })}
      />
    );
    const headerHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={12000}
        monthSalesCount={1}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        canOpenConfig={canOpenConfig('OPERADOR', true)}
        ventasSyncIndicator={indicatorNode}
        currentRole="OPERADOR"
        wooConnected={false}
      />
    );
    expect(headerHtml).not.toContain('id="btn-configuracion"');
    expect(headerHtml).toContain('id="btn-sync-servidor"');
    expect(headerHtml).toContain('data-sync-status="requiere ingreso"');
    expect(headerHtml).toContain('requiere ingreso');
    const syncButtonTag = headerHtml.match(/<button\b[^>]*id="btn-sync-servidor"[^>]*>/)?.[0] ?? '';
    expect(syncButtonTag).toBeTruthy();
    expect(syncButtonTag.replace(/class="[^"]*"/, '')).not.toMatch(/\bdisabled\b/);

    // 3. Reingreso mediante reenterVentasServer (fuera de ConfigModal) reanuda la sincronización
    const reentered = await reenterVentasServer('operador', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(reentered.ok).toBe(true);
    expect(reentered.state.sessionRequired).toBe(false);
    expect(storage.dumpAll()).not.toContain(PASSWORD);

    const resumed = await syncVentasWithServer({ sales, fetchImpl: client.fetchImpl, storage });
    expect(resumed.ok).toBe(true);
    expect(resumed.status).toBe('al día');
  });

  it('FEAT-ENTREGAS-003 AC-008: app desconectada tras haber estado conectada con una venta borrada desconectada envía { uid, deleted: true } al reconectar y el servidor la marca eliminada', async () => {
    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);

    // 1. Conectar y sincronizar 2 ventas
    await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    const saleKeep = buildSale({ uid: 'uid-ac008-keep', id: 'V-2026-00801' });
    const saleDelOffline = buildSale({ uid: 'uid-ac008-del', id: 'V-2026-00802' });
    expect(
      (await syncVentasWithServer({ sales: [saleKeep, saleDelOffline], fetchImpl: client.fetchImpl, storage })).ok
    ).toBe(true);

    // 2. Desconectar la app
    const disc = await disconnectVentasServer({ fetchImpl: client.fetchImpl, storage });
    expect(disc.state.connected).toBe(false);
    expect(deriveVentasSyncStatus(disc.state, false)).toBe('sin conectar');

    // 3. Borrar saleDelOffline estando desconectada
    const queued = recordSaleDeletion(saleDelOffline, storage);
    expect(queued.pendingDeletions).toEqual(['uid-ac008-del']);

    // Verificar con otra sesión que en el servidor sigue activa mientras no se reconecte
    const inspector = createCookieClient(baseUrl);
    await loginRaw(inspector, 'admin', PASSWORD);
    expect((await fetchServerVentas(inspector)).map((s) => s.uid).sort()).toEqual(['uid-ac008-del', 'uid-ac008-keep']);

    // 4. Reconectar y sincronizar -> el servidor recibe { uid: 'uid-ac008-del', deleted: true }
    const reconn = await connectVentasServer('admin', PASSWORD, { fetchImpl: client.fetchImpl, storage });
    expect(reconn.ok).toBe(true);

    client.clearRequests();
    const afterReconn = await syncVentasWithServer({
      sales: [saleKeep],
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(afterReconn.ok).toBe(true);
    expect(afterReconn.status).toBe('al día');
    expect(loadVentasSyncState(storage).pendingDeletions).toEqual([]);

    const syncReq = client.requests.find((r) => r.method === 'PUT' && r.rawUrl === '/api/ventas/sync');
    expect(syncReq).toBeDefined();
    const body = JSON.parse(syncReq!.bodyText!) as { ventas: Array<Record<string, unknown>> };
    expect(body.ventas).toContainEqual({ uid: 'uid-ac008-del', deleted: true });

    const serverAfterReconn = await fetchServerVentas(client);
    expect(serverAfterReconn.map((s) => s.uid)).toEqual(['uid-ac008-keep']);
  });
});
