/**
 * FEAT-ENTREGAS-002: Vista de administración (/vista-entregas, solo lectura)
 * y panel de reparto (/reparto) con autenticación contra servidor, cola
 * persistente offline y diseño adaptable móvil/escritorio.
 *
 * Cada test referencia explícitamente el criterio del contrato que verifica
 * (Main Flow, AF-01..AF-05, BR-001..BR-007, AC-001..AC-008).
 * Todo corre sobre un servidor HTTP efímero y directorios temporales.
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
import type { Sale, UserRole } from '../types';
import { formatCurrency } from '../utils/formatters';
import {
  canAccessRoute,
  EntregasApiError,
  fetchAuthMe,
  fetchRepartoVentas,
  fetchVentasPorCliente,
  fetchVentasPorMes,
  loginServer,
  logoutServer,
  patchRepartoVenta,
  type FetchLike,
  type RepartoSale,
} from '../services/entregasApi';
import {
  discardRepartoQueueItem,
  enqueueRepartoUpdate,
  flushRepartoQueue,
  loadRepartoQueue,
  REPARTO_QUEUE_STORAGE_KEY,
  submitOrEnqueueRepartoUpdate,
  updateRepartoQueueItem,
  type RepartoQueueItem,
  type StorageLike,
} from '../services/repartoQueue';
import {
  calculateMonthlyTotal,
  DELIVERY_STATUS_OPTIONS,
  formatDeliveryAddress,
  projectRepartoDisplayItem,
  resolveEntryRoute,
  shiftMonthISO,
  validateRepartoUpdate,
} from '../components/entregas/entregasHelpers';
import { EntregasAccessDeniedView, EntregasHeader, EntregasLoginView } from '../components/entregas/EntregasAuthShell';
import { VistaEntregasContent, type VistaEntregasContentProps } from '../components/entregas/VistaEntregasView';
import { RepartoContent, type RepartoContentProps } from '../components/entregas/RepartoView';
import { KpiSummary } from '../components/KpiSummary';

const PASSWORD = 'clave-prueba-feat002';
const HOY_MS = Date.parse('2026-12-18T15:00:00Z');
const AYER_MS = Date.parse('2026-12-17T15:00:00Z');
const RETENTION_OFF = { maxFiles: 0, minAgeDays: 0 };

const SEED_USERS: Array<{ usuario: string; rol: UserRole }> = [
  { usuario: 'admin', rol: 'ADMIN' },
  { usuario: 'operador', rol: 'OPERADOR' },
  { usuario: 'reparto1', rol: 'REPARTO' },
  { usuario: 'reparto2', rol: 'REPARTO' },
];

const NOOP = () => {};

let dirBase: string;
let dataDir: string;
let backupsDir: string;
let logFile: string;
let reloj: number;
let ventasService: ReturnType<typeof createVentasService>;
let server: http.Server;
let baseUrl: string;

interface CookieClient {
  fetchImpl: FetchLike;
  getCookie: () => string;
  clearCookie: () => void;
}

function createCookieClient(serverBaseUrl: string): CookieClient {
  let cookieHeader = '';

  const fetchImpl: FetchLike = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const targetUrl =
      rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : `${serverBaseUrl}${rawUrl}`;
    const headers = new Headers(init.headers);
    if (cookieHeader) {
      headers.set('cookie', cookieHeader);
    }
    const response = await globalThis.fetch(targetUrl, { ...init, headers });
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
    getCookie: () => cookieHeader,
    clearCookie: () => {
      cookieHeader = '';
    },
  };
}

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

function buildSale(overrides: Partial<Sale> & { uid: string; id: string; fecha: string }): Sale & { uid: string } {
  return {
    uid: overrides.uid,
    id: overrides.id,
    fecha: overrides.fecha,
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
        cantidad: 2,
        precioUnitario: 15000,
        subtotal: 30000,
      },
    ],
    montoTotal: overrides.montoTotal ?? 30000,
    numeroFactura: overrides.numeroFactura ?? '0001-00001001',
    tipoFactura: overrides.tipoFactura ?? 'Factura B',
    metodoPago: overrides.metodoPago ?? 'Efectivo',
    canal: overrides.canal ?? 'Local',
    metodoEnvio: overrides.metodoEnvio ?? 'Transporte propio',
    numeroSeguimiento: overrides.numeroSeguimiento,
    estadoEnvio: overrides.estadoEnvio ?? 'Pendiente',
    envioDomicilioDiferente: overrides.envioDomicilioDiferente,
    entregaDireccion: overrides.entregaDireccion,
    entregaLocalidad: overrides.entregaLocalidad,
    entregaProvincia: overrides.entregaProvincia,
    entregaCodigoPostal: overrides.entregaCodigoPostal,
    notas: overrides.notas ?? 'Entregar por la tarde',
    creadoEn: overrides.creadoEn ?? `${overrides.fecha}T12:00:00.000Z`,
    pagos: overrides.pagos ?? [],
    estadoEntrega: overrides.estadoEntrega,
    observaciones: overrides.observaciones,
    entregaActualizadaEn: overrides.entregaActualizadaEn,
    entregaPor: overrides.entregaPor,
  };
}

async function seedSalesOnServer(sales: Sale[]): Promise<void> {
  const adminClient = createCookieClient(baseUrl);
  await loginServer('admin', PASSWORD, adminClient.fetchImpl);
  const res = await adminClient.fetchImpl('/api/ventas/sync', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ventas: sales }),
  });
  expect(res.status).toBe(200);
}

function renderVistaEntregas(overrides: Partial<VistaEntregasContentProps> = {}): string {
  return renderToStaticMarkup(
    <VistaEntregasContent
      sales={overrides.sales ?? []}
      selectedMonth={overrides.selectedMonth ?? '2026-12'}
      searchQuery={overrides.searchQuery ?? ''}
      isSearchMode={overrides.isSearchMode ?? false}
      loading={overrides.loading ?? false}
      error={overrides.error ?? null}
      onMonthChange={NOOP}
      onPrevMonth={NOOP}
      onNextMonth={NOOP}
      onSearchQueryChange={NOOP}
      onSearchSubmit={NOOP}
      onClearSearch={NOOP}
    />
  );
}

function renderReparto(overrides: Partial<RepartoContentProps> = {}): string {
  return renderToStaticMarkup(
    <RepartoContent
      sales={overrides.sales ?? []}
      drafts={overrides.drafts}
      savingUids={overrides.savingUids}
      fieldErrors={overrides.fieldErrors}
      feedbackMessages={overrides.feedbackMessages}
      pendingItems={overrides.pendingItems}
      rejectedItems={overrides.rejectedItems}
      loading={overrides.loading ?? false}
      error={overrides.error ?? null}
      flushingQueue={overrides.flushingQueue}
      onDraftChange={NOOP}
      onSaveSale={NOOP}
      onRetryQueue={NOOP}
      onCorrectRejected={NOOP}
      onDiscardRejected={NOOP}
    />
  );
}

beforeEach(async () => {
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat002-'));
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
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dirBase, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Main Flow (integración punta a punta con servidor real + API + cola + UI)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-002 Main Flow', () => {
  it('FEAT-ENTREGAS-002 Main Flow: OPERADOR consulta mes/navega/busca historial, REPARTO registra entrega y OPERADOR recarga viendo el cambio en modo solo lectura', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-dic-propio',
        id: 'V-101',
        fecha: '2026-12-18',
        clienteNombre: 'José',
        clienteApellido: 'Pérez',
        metodoEnvio: 'Transporte propio',
        montoTotal: 30000,
      }),
      buildSale({
        uid: 'uid-dic-andreani',
        id: 'V-102',
        fecha: '2026-12-10',
        clienteNombre: 'Laura',
        clienteApellido: 'Sosa',
        metodoEnvio: 'Andreani',
        numeroSeguimiento: 'AND-9001',
        montoTotal: 15000,
      }),
      buildSale({
        uid: 'uid-nov-propio',
        id: 'V-090',
        fecha: '2026-11-20',
        clienteNombre: 'José',
        clienteApellido: 'Pérez',
        metodoEnvio: 'Transporte propio',
        montoTotal: 22000,
      }),
    ]);

    const operadorClient = createCookieClient(baseUrl);
    const repartoClient = createCookieClient(baseUrl);
    const storage = createMemoryStorage();

    // 1. OPERADOR inicia sesión y ve mes actual + acumulado
    const loggedOperador = await loginServer('operador', PASSWORD, operadorClient.fetchImpl);
    expect(loggedOperador).toEqual({ usuario: 'operador', rol: 'OPERADOR' });
    expect(await fetchAuthMe(operadorClient.fetchImpl)).toEqual({ usuario: 'operador', rol: 'OPERADOR' });

    const decSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(decSales.map((s) => s.uid).sort()).toEqual(['uid-dic-andreani', 'uid-dic-propio']);
    expect(calculateMonthlyTotal(decSales)).toBe(45000);

    // 2. Cambia de mes con shiftMonthISO
    const prevMonth = shiftMonthISO('2026-12', -1);
    expect(prevMonth).toBe('2026-11');
    const novSales = await fetchVentasPorMes(prevMonth, operadorClient.fetchImpl);
    expect(novSales.map((s) => s.uid)).toEqual(['uid-nov-propio']);
    expect(calculateMonthlyTotal(novSales)).toBe(22000);

    // 3. Busca cliente en todo el historial (?cliente=)
    const historySales = await fetchVentasPorCliente('perez jose', operadorClient.fetchImpl);
    expect(historySales.map((s) => s.uid).sort()).toEqual(['uid-dic-propio', 'uid-nov-propio']);

    // 4-6. REPARTO inicia sesión, lista entregas y registra Entregado + observaciones
    const loggedReparto = await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    expect(loggedReparto).toEqual({ usuario: 'reparto1', rol: 'REPARTO' });

    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoList.map((s) => s.uid).sort()).toEqual(['uid-dic-propio', 'uid-nov-propio']);
    expect(repartoList.some((s) => s.uid === 'uid-dic-andreani')).toBe(false);

    const submitResult = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-dic-propio',
      saleId: 'V-101',
      clienteLabel: 'José Pérez',
      usuario: 'reparto1',
      estadoEntrega: 'Entregado',
      observaciones: 'Recibió portería, firmado por guardia',
      send: (uid, payload) => patchRepartoVenta(uid, payload, repartoClient.fetchImpl),
      storage,
    });
    expect(submitResult.outcome).toBe('sent');
    expect(submitResult.sent).toBe(true);
    expect(loadRepartoQueue(storage)).toEqual([]);

    // 7. OPERADOR recarga /vista-entregas y ve estado + observaciones sin controles de edición
    const reloadedDecSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const updatedSale = reloadedDecSales.find((s) => s.uid === 'uid-dic-propio');
    expect(updatedSale?.estadoEntrega).toBe('Entregado');
    expect(updatedSale?.observaciones).toBe('Recibió portería, firmado por guardia');

    const markup = renderVistaEntregas({ sales: reloadedDecSales, selectedMonth: '2026-12' });
    expect(markup).toContain('Entregado');
    expect(markup).toContain('Recibió portería, firmado por guardia');
    expect(markup).not.toContain('<select');
    expect(markup).not.toContain('<textarea');
  });
});

// ---------------------------------------------------------------------------
// Alternative Flows (AF-01..AF-05)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-002 Alternative Flows', () => {
  it('FEAT-ENTREGAS-002 AF-01: sin sesión o tras Cerrar sesión fetchAuthMe devuelve null y EntregasLoginView muestra el formulario sin datos de ventas', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-privada',
        id: 'V-SECRET',
        fecha: '2026-12-18',
        clienteNombre: 'ClienteConfidencial',
        clienteApellido: 'Privado',
        montoTotal: 99999,
      }),
    ]);

    const client = createCookieClient(baseUrl);

    // Sin sesión previa
    expect(await fetchAuthMe(client.fetchImpl)).toBeNull();
    await expect(fetchVentasPorMes('2026-12', client.fetchImpl)).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 401,
    });

    // Inicia sesión y luego cierra sesión
    const sessionUser = await loginServer('operador', PASSWORD, client.fetchImpl);
    expect(sessionUser).toEqual({ usuario: 'operador', rol: 'OPERADOR' });
    expect(await fetchAuthMe(client.fetchImpl)).toEqual({ usuario: 'operador', rol: 'OPERADOR' });

    await logoutServer(client.fetchImpl);
    expect(client.getCookie()).toBe('');
    expect(await fetchAuthMe(client.fetchImpl)).toBeNull();
    await expect(fetchVentasPorMes('2026-12', client.fetchImpl)).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 401,
    });

    // Pantalla de login sin datos de ventas
    const loginMarkup = renderToStaticMarkup(
      <EntregasLoginView
        title="Administración de Ventas"
        subtitle="Iniciá sesión para continuar."
        onLogin={async () => {}}
      />
    );
    expect(loginMarkup).toContain('<form');
    expect(loginMarkup).toContain('name="usuario"');
    expect(loginMarkup).toContain('name="password"');
    expect(loginMarkup).toContain('type="password"');
    expect(loginMarkup).toContain('Iniciar sesión');
    expect(loginMarkup).not.toContain('V-SECRET');
    expect(loginMarkup).not.toContain('ClienteConfidencial');
    expect(loginMarkup).not.toContain('<table');
  });

  it('FEAT-ENTREGAS-002 AF-02: rol no permitido bloquea en canAccessRoute, devuelve HTTP 403 en servidor y renderiza EntregasAccessDeniedView sin datos', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-rol-check',
        id: 'V-ROL-1',
        fecha: '2026-12-18',
        clienteNombre: 'PrivadoRol',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    expect(canAccessRoute('REPARTO', 'vista-entregas')).toBe(false);
    expect(canAccessRoute('OPERADOR', 'reparto')).toBe(false);
    expect(canAccessRoute('ADMIN', 'vista-entregas')).toBe(true);
    expect(canAccessRoute('OPERADOR', 'vista-entregas')).toBe(true);
    expect(canAccessRoute('REPARTO', 'reparto')).toBe(true);
    expect(canAccessRoute('ADMIN', 'reparto')).toBe(true);

    // REPARTO intentando consultar /api/ventas -> 403
    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    await expect(fetchVentasPorMes('2026-12', repartoClient.fetchImpl)).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 403,
    });

    // OPERADOR intentando consultar o actualizar /api/reparto/ventas -> 403
    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);
    await expect(fetchRepartoVentas(operadorClient.fetchImpl)).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 403,
    });
    await expect(
      patchRepartoVenta('uid-rol-check', { estadoEntrega: 'Entregado' }, operadorClient.fetchImpl)
    ).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 403,
    });

    // Vista de acceso denegado sin datos de ventas
    const deniedMarkup = renderToStaticMarkup(
      <EntregasAccessDeniedView
        title="Administración de Ventas"
        user={{ usuario: 'reparto1', rol: 'REPARTO' }}
        allowedRoles={['ADMIN', 'OPERADOR']}
        onLogout={NOOP}
      />
    );
    expect(deniedMarkup).toContain('Acceso denegado');
    expect(deniedMarkup).toContain('reparto1');
    expect(deniedMarkup).toContain('REPARTO');
    expect(deniedMarkup).toContain('ADMIN, OPERADOR');
    expect(deniedMarkup).toContain('Cerrar sesión');
    expect(deniedMarkup).not.toContain('V-ROL-1');
    expect(deniedMarkup).not.toContain('PrivadoRol');
  });

  it('FEAT-ENTREGAS-002 AF-03: venta sin dirección devuelve y renderiza "sin dirección cargada" tanto en domicilio normal como en envioDomicilioDiferente', () => {
    expect(
      formatDeliveryAddress({
        clienteDireccion: '',
        clienteLocalidad: '',
        clienteProvincia: '',
      })
    ).toBe('sin dirección cargada');

    expect(
      formatDeliveryAddress({
        envioDomicilioDiferente: true,
        clienteDireccion: 'Av. Principal 999',
        clienteLocalidad: 'CABA',
        clienteProvincia: 'Buenos Aires',
        entregaDireccion: '   ',
        entregaLocalidad: '',
        entregaProvincia: '',
      })
    ).toBe('sin dirección cargada');

    const salesWithoutAddress: RepartoSale[] = [
      {
        uid: 'uid-sin-dir-1',
        id: 'V-NODIR-1',
        fecha: '2026-12-18',
        clienteNombre: 'Ana',
        clienteApellido: 'López',
        clienteDireccion: '',
        metodoEnvio: 'Transporte propio',
        estadoEntrega: 'Pendiente',
        productos: [{ id: 'p1', nombre: 'Caja', cantidad: 1 }],
      },
      {
        uid: 'uid-sin-dir-2',
        id: 'V-NODIR-2',
        fecha: '2026-12-18',
        clienteNombre: 'Pedro',
        clienteApellido: 'Ruiz',
        clienteDireccion: 'Calle Fiscal 500',
        envioDomicilioDiferente: true,
        entregaDireccion: '',
        metodoEnvio: 'Transporte propio',
        estadoEntrega: 'Pendiente',
        productos: [{ id: 'p2', nombre: 'Lámpara', cantidad: 2 }],
      },
    ];

    const markup = renderReparto({ sales: salesWithoutAddress });
    const occurrences = markup.match(/sin dirección cargada/g) ?? [];
    // 2 ventas × 2 layouts (tarjetas móvil + tabla escritorio) = 4 ocurrencias
    expect(occurrences.length).toBeGreaterThanOrEqual(4);
    expect(markup).not.toContain('Calle Fiscal 500');
  });

  it('FEAT-ENTREGAS-002 AF-04 (red/5xx, persistencia y FIFO): fallos de red (0) y 503 persisten como pending, sobreviven recarga y salen en orden FIFO donde gana el último', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-fifo-1',
        id: 'V-FIFO-1',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    const storage = createMemoryStorage();

    // 1er fallo: error de red (status 0)
    const first = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-fifo-1',
      saleId: 'V-FIFO-1',
      usuario: 'reparto1',
      estadoEntrega: 'Entregado',
      observaciones: 'Primer intento offline',
      send: async () => {
        throw new EntregasApiError('Error de conexión con el servidor', 0, true);
      },
      storage,
    });
    expect(first.outcome).toBe('queued');
    expect(first.queued).toBe(true);
    expect(first.pausedOffline).toBe(true);
    expect(first.item.status).toBe('pending');

    // 2do fallo sobre el mismo uid: HTTP 503
    const second = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-fifo-1',
      saleId: 'V-FIFO-1',
      usuario: 'reparto1',
      estadoEntrega: 'Rechazado/Cancelado',
      observaciones: 'Segundo intento gana por FIFO',
      send: async () => {
        throw new EntregasApiError('Servicio temporalmente no disponible', 503);
      },
      storage,
    });
    expect(second.outcome).toBe('queued');
    expect(second.pausedOffline).toBe(true);

    // Simular recarga leyendo desde storage fresco
    const rawPersisted = storage.getItem(REPARTO_QUEUE_STORAGE_KEY);
    expect(rawPersisted).toBeTruthy();
    const reloadedQueue = loadRepartoQueue(storage);
    expect(reloadedQueue).toHaveLength(2);
    expect(reloadedQueue[0].status).toBe('pending');
    expect(reloadedQueue[1].status).toBe('pending');
    expect(reloadedQueue[0].createdAt).toBeLessThan(reloadedQueue[1].createdAt);
    expect(reloadedQueue[0].observaciones).toBe('Primer intento offline');
    expect(reloadedQueue[1].observaciones).toBe('Segundo intento gana por FIFO');

    // Reintentar con conexión real contra servidor registrando orden de envío
    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);

    const sentOrder: Array<{ uid: string; estadoEntrega?: string; observaciones?: string }> = [];
    const flush = await flushRepartoQueue({
      usuario: 'reparto1',
      send: async (uid, payload) => {
        sentOrder.push({ uid, ...payload });
        return patchRepartoVenta(uid, payload, repartoClient.fetchImpl);
      },
      storage,
    });

    expect(flush.sentCount).toBe(2);
    expect(flush.rejectedCount).toBe(0);
    expect(flush.pausedOffline).toBe(false);
    expect(flush.sessionExpired).toBe(false);
    expect(loadRepartoQueue(storage)).toEqual([]);

    // Verificación estricta de orden FIFO
    expect(sentOrder).toEqual([
      { uid: 'uid-fifo-1', estadoEntrega: 'Entregado', observaciones: 'Primer intento offline' },
      { uid: 'uid-fifo-1', estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Segundo intento gana por FIFO' },
    ]);

    // En servidor prevalece el segundo envío (el último recibido)
    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);
    const persisted = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const sale = persisted.find((s) => s.uid === 'uid-fifo-1');
    expect(sale?.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(sale?.observaciones).toBe('Segundo intento gana por FIFO');
  });

  it('FEAT-ENTREGAS-002 AF-04 (401 y usuario): sesión vencida pausa la cola, otro usuario (reparto2) no envía los pendientes de reparto1 y al volver reparto1 se envían y vacían', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-user-iso',
        id: 'V-ISO-1',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    const storage = createMemoryStorage();
    const reparto1Client = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, reparto1Client.fetchImpl);

    // Expirar la sesión de reparto1 en el servidor (> 12h)
    reloj += DURACION_SESION_MS + 1000;

    const expiredResult = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-user-iso',
      saleId: 'V-ISO-1',
      usuario: 'reparto1',
      estadoEntrega: 'Entregado',
      observaciones: 'Pendiente de reparto1',
      send: (uid, payload) => patchRepartoVenta(uid, payload, reparto1Client.fetchImpl),
      storage,
    });
    expect(expiredResult.outcome).toBe('sessionExpired');
    expect(expiredResult.sessionExpired).toBe(true);
    expect(loadRepartoQueue(storage)).toHaveLength(1);
    expect(loadRepartoQueue(storage)[0]).toMatchObject({
      uid: 'uid-user-iso',
      usuario: 'reparto1',
      status: 'pending',
    });

    // Inicia sesión reparto2 -> NO debe enviar los pendientes de reparto1
    const reparto2Client = createCookieClient(baseUrl);
    await loginServer('reparto2', PASSWORD, reparto2Client.fetchImpl);
    const flushReparto2 = await flushRepartoQueue({
      usuario: 'reparto2',
      send: (uid, payload) => patchRepartoVenta(uid, payload, reparto2Client.fetchImpl),
      storage,
    });
    expect(flushReparto2.sentCount).toBe(0);
    expect(loadRepartoQueue(storage)).toHaveLength(1);
    expect(loadRepartoQueue(storage)[0].usuario).toBe('reparto1');

    // En servidor la venta sigue Pendiente
    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);
    const beforeRelogin = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(beforeRelogin.find((s) => s.uid === 'uid-user-iso')?.estadoEntrega).toBe('Pendiente');

    // Vuelve a iniciar sesión reparto1 -> se envían sus pendientes y se vacía la cola
    await loginServer('reparto1', PASSWORD, reparto1Client.fetchImpl);
    const flushReparto1 = await flushRepartoQueue({
      usuario: 'reparto1',
      send: (uid, payload) => patchRepartoVenta(uid, payload, reparto1Client.fetchImpl),
      storage,
    });
    expect(flushReparto1.sentCount).toBe(1);
    expect(flushReparto1.sessionExpired).toBe(false);
    expect(loadRepartoQueue(storage)).toEqual([]);

    const afterRelogin = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const updated = afterRelogin.find((s) => s.uid === 'uid-user-iso');
    expect(updated?.estadoEntrega).toBe('Entregado');
    expect(updated?.observaciones).toBe('Pendiente de reparto1');
    expect(updated?.entregaPor).toBe('reparto1');
  });

  it('FEAT-ENTREGAS-002 AF-04 (400/403/404): deja ítems como rejected con motivo visible, permite Corregir y reenviar o Descartar', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-reject-target',
        id: 'V-REJ-1',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    const storage = createMemoryStorage();
    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);

    // 404: venta inexistente -> rejected + descartar
    const res404 = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-no-existe',
      saleId: 'V-404',
      usuario: 'reparto1',
      estadoEntrega: 'Entregado',
      observaciones: 'No existe',
      send: (uid, payload) => patchRepartoVenta(uid, payload, repartoClient.fetchImpl),
      storage,
    });
    expect(res404.outcome).toBe('rejected');
    expect(res404.item.status).toBe('rejected');
    expect(res404.item.errorStatus).toBe(404);
    expect(res404.item.errorMessage).toContain('no encontrada');

    const afterDiscard404 = discardRepartoQueueItem(res404.item.queueId, storage);
    expect(afterDiscard404).toEqual([]);

    // 403: rol no autorizado (OPERADOR) -> rejected + descartar
    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);
    const res403 = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-reject-target',
      saleId: 'V-REJ-1',
      usuario: 'operador',
      estadoEntrega: 'Entregado',
      observaciones: 'Sin permiso',
      send: (uid, payload) => patchRepartoVenta(uid, payload, operadorClient.fetchImpl),
      storage,
    });
    expect(res403.outcome).toBe('rejected');
    expect(res403.item.status).toBe('rejected');
    expect(res403.item.errorStatus).toBe(403);
    expect(res403.item.errorMessage).toContain('Rol no permitido');
    expect(discardRepartoQueueItem(res403.item.queueId, storage)).toEqual([]);

    // 400: Rechazado/Cancelado sin observación enviado al servidor -> rejected -> Corregir -> éxito
    const badItem = enqueueRepartoUpdate(
      {
        uid: 'uid-reject-target',
        saleId: 'V-REJ-1',
        usuario: 'reparto1',
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: '',
      },
      storage
    );
    const flush400 = await flushRepartoQueue({
      usuario: 'reparto1',
      send: (uid, payload) => patchRepartoVenta(uid, payload, repartoClient.fetchImpl),
      storage,
    });
    expect(flush400.rejectedCount).toBe(1);
    const rejectedItem = loadRepartoQueue(storage).find((item) => item.queueId === badItem.queueId);
    expect(rejectedItem).toBeDefined();
    expect(rejectedItem?.status).toBe('rejected');
    expect(rejectedItem?.errorStatus).toBe(400);
    expect(rejectedItem?.errorMessage).toContain('observación');

    // Corregir (re-encolar como pending con observaciones válidas) y reenviar
    const corrected = updateRepartoQueueItem(
      badItem.queueId,
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Domicilio cerrado, nadie atendió' },
      storage
    );
    expect(corrected?.status).toBe('pending');
    expect(corrected?.errorMessage).toBeUndefined();

    const flushCorrected = await flushRepartoQueue({
      usuario: 'reparto1',
      send: (uid, payload) => patchRepartoVenta(uid, payload, repartoClient.fetchImpl),
      storage,
    });
    expect(flushCorrected.sentCount).toBe(1);
    expect(flushCorrected.rejectedCount).toBe(0);
    expect(loadRepartoQueue(storage)).toEqual([]);

    const finalSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const targetSale = finalSales.find((s) => s.uid === 'uid-reject-target');
    expect(targetSale?.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(targetSale?.observaciones).toBe('Domicilio cerrado, nadie atendió');
  });

  it('FEAT-ENTREGAS-002 AF-04 (UI): RepartoContent renderiza badge "pendiente de envío" y panel de rechazados con motivo y botones Corregir / Descartar', () => {
    const sale: RepartoSale = {
      uid: 'uid-ui-pending',
      id: 'V-PEND-1',
      fecha: '2026-12-18',
      clienteNombre: 'Marta',
      clienteApellido: 'Díaz',
      clienteDireccion: 'Mitre 450',
      metodoEnvio: 'Transporte propio',
      estadoEntrega: 'Pendiente',
      productos: [{ id: 'p1', nombre: 'Cable', cantidad: 1 }],
    };

    const pendingItems: RepartoQueueItem[] = [
      {
        queueId: 'rq-1',
        uid: 'uid-ui-pending',
        saleId: 'V-PEND-1',
        clienteLabel: 'Marta Díaz',
        usuario: 'reparto1',
        estadoEntrega: 'Entregado',
        observaciones: 'En cola sin señal',
        createdAt: 1000,
        status: 'pending',
      },
    ];

    const rejectedItems: RepartoQueueItem[] = [
      {
        queueId: 'rq-2',
        uid: 'uid-ui-rejected',
        saleId: 'V-REJ-9',
        clienteLabel: 'Carlos Vega',
        usuario: 'reparto1',
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: '',
        createdAt: 2000,
        status: 'rejected',
        errorStatus: 400,
        errorMessage: 'Rechazado/Cancelado exige una observación',
      },
    ];

    const markup = renderReparto({
      sales: [sale],
      pendingItems,
      rejectedItems,
    });

    expect(markup).toContain('data-testid="reparto-pending-banner"');
    expect(markup).toContain('pendiente de envío');
    expect(markup).toContain('data-testid="reparto-rejected-panel"');
    expect(markup).toContain('HTTP 400');
    expect(markup).toContain('Rechazado/Cancelado exige una observación');
    expect(markup).toContain('Corregir');
    expect(markup).toContain('Descartar');
  });

  it('FEAT-ENTREGAS-002 AF-05: mes sin ventas devuelve acumulado en cero y muestra el mensaje "sin ventas en el mes"', async () => {
    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);

    const emptyMonthSales = await fetchVentasPorMes('2026-01', operadorClient.fetchImpl);
    expect(emptyMonthSales).toEqual([]);
    expect(calculateMonthlyTotal(emptyMonthSales)).toBe(0);

    const markup = renderVistaEntregas({
      sales: emptyMonthSales,
      selectedMonth: '2026-01',
      isSearchMode: false,
    });
    expect(markup).toContain('data-total="0"');
    expect(markup).toContain(formatCurrency(0));
    expect(markup).toContain('sin ventas en el mes');
  });
});

// ---------------------------------------------------------------------------
// Business Rules & Acceptance Criteria (BR-001..BR-007, AC-001..AC-008)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-002 Business Rules y Acceptance Criteria', () => {
  it('FEAT-ENTREGAS-002 BR-001: VistaEntregasContent es estrictamente de solo lectura y no renderiza controles de mutación sobre ventas', () => {
    const sales = [
      buildSale({ uid: 'uid-ro-1', id: 'V-RO-1', fecha: '2026-12-18', estadoEntrega: 'Pendiente' }),
      buildSale({
        uid: 'uid-ro-2',
        id: 'V-RO-2',
        fecha: '2026-12-17',
        estadoEntrega: 'Entregado',
        observaciones: 'Entregado OK',
      }),
    ];

    const markup = renderVistaEntregas({ sales, selectedMonth: '2026-12' });
    expect(markup).not.toContain('<select');
    expect(markup).not.toContain('<textarea');
    expect(markup).not.toContain('contenteditable');
    expect(markup).not.toMatch(/>\s*(Editar|Eliminar|Guardar|Borrar|Nueva venta)\s*</i);

    // Solo inputs permitidos: selector de mes (type="month") y buscador (type="search")
    const inputTypes = [...markup.matchAll(/<input\b[^>]*type="([^"]+)"/g)].map((m) => m[1]);
    expect(inputTypes.every((type) => type === 'month' || type === 'search')).toBe(true);
  });

  it('FEAT-ENTREGAS-002 AC-001: GIVEN ADMIN u OPERADOR con sesión WHEN abre /vista-entregas THEN no aparece ningún control que modifique una venta', async () => {
    await seedSalesOnServer([buildSale({ uid: 'uid-ac1', id: 'V-AC1', fecha: '2026-12-18', montoTotal: 18500 })]);

    for (const usuario of ['admin', 'operador'] as const) {
      const client = createCookieClient(baseUrl);
      const user = await loginServer(usuario, PASSWORD, client.fetchImpl);
      expect(canAccessRoute(user.rol, 'vista-entregas')).toBe(true);

      const sales = await fetchVentasPorMes('2026-12', client.fetchImpl);
      expect(sales).toHaveLength(1);

      const markup = renderVistaEntregas({ sales, selectedMonth: '2026-12' });
      expect(markup).toContain('V-AC1');
      expect(markup).not.toContain('<select');
      expect(markup).not.toContain('<textarea');
      expect(markup).not.toMatch(/Guardar|Eliminar|Editar/);
    }
  });

  it('FEAT-ENTREGAS-002 BR-002: la lista de /reparto muestra exactamente lo que devuelve GET /api/reparto/ventas (Transporte propio Pendiente + marcadas hoy)', async () => {
    await seedSalesOnServer([
      buildSale({ uid: 'uid-tp-pend', id: 'V-TP-PEND', fecha: '2026-12-10', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-tp-hoy', id: 'V-TP-HOY', fecha: '2026-12-18', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-tp-ayer', id: 'V-TP-AYER', fecha: '2026-12-15', metodoEnvio: 'Transporte propio' }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);

    // Marcar uid-tp-ayer el día de ayer
    reloj = AYER_MS;
    await patchRepartoVenta(
      'uid-tp-ayer',
      { estadoEntrega: 'Entregado', observaciones: 'Ayer' },
      repartoClient.fetchImpl
    );

    // Marcar uid-tp-hoy el día de hoy
    reloj = HOY_MS;
    await patchRepartoVenta(
      'uid-tp-hoy',
      { estadoEntrega: 'Entregado', observaciones: 'Hoy' },
      repartoClient.fetchImpl
    );

    const list = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(list.map((s) => s.uid).sort()).toEqual(['uid-tp-hoy', 'uid-tp-pend']);
    expect(list.some((s) => s.uid === 'uid-tp-ayer')).toBe(false);

    const markup = renderReparto({ sales: list });
    expect(markup).toContain('V-TP-PEND');
    expect(markup).toContain('V-TP-HOY');
    expect(markup).not.toContain('V-TP-AYER');
  });

  it('FEAT-ENTREGAS-002 AC-008: GIVEN una venta con método distinto de "Transporte propio" (Andreani, Retiro en Local) WHEN se abre /reparto THEN esa venta no aparece', async () => {
    await seedSalesOnServer([
      buildSale({ uid: 'uid-tp-ok', id: 'V-TP-OK', fecha: '2026-12-18', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-andreani', id: 'V-ANDREANI', fecha: '2026-12-18', metodoEnvio: 'Andreani' }),
      buildSale({ uid: 'uid-retiro', id: 'V-RETIRO', fecha: '2026-12-18', metodoEnvio: 'Retiro en Local' }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);

    const list = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(list.map((s) => s.uid)).toEqual(['uid-tp-ok']);

    const markup = renderReparto({ sales: list });
    expect(markup).toContain('V-TP-OK');
    expect(markup).not.toContain('V-ANDREANI');
    expect(markup).not.toContain('V-RETIRO');
  });

  it('FEAT-ENTREGAS-002 BR-003: /reparto proyecta datos permitidos (incluyendo domicilio alternativo), oculta importes/fecha-hora de entrega y exige observación para Rechazado/Cancelado', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-br3',
        id: 'V-BR3',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    // Dirección normal vs envioDomicilioDiferente
    expect(
      formatDeliveryAddress({
        envioDomicilioDiferente: false,
        clienteDireccion: 'San Martín 120',
        clienteLocalidad: 'Quilmes',
        clienteProvincia: 'Buenos Aires',
      })
    ).toBe('San Martín 120, Quilmes, Buenos Aires');

    expect(
      formatDeliveryAddress({
        envioDomicilioDiferente: true,
        clienteDireccion: 'San Martín 120',
        clienteLocalidad: 'Quilmes',
        clienteProvincia: 'Buenos Aires',
        entregaDireccion: 'Belgrano 880',
        entregaLocalidad: 'Avellaneda',
        entregaProvincia: 'Buenos Aires',
        entregaCodigoPostal: '1870',
      })
    ).toBe('Belgrano 880, Avellaneda, Buenos Aires, CP 1870');

    // Proyección omite cualquier campo financiero o entregaActualizadaEn aunque venga contaminado
    const pollutedSale = {
      uid: 'uid-br3',
      id: 'V-BR3',
      fecha: '2026-12-18',
      clienteNombre: 'Lucía',
      clienteApellido: 'Fernández',
      clienteDniCuit: '27-33445566-9',
      clienteDireccion: 'Calle Fiscal 100',
      clienteLocalidad: 'Morón',
      clienteProvincia: 'Buenos Aires',
      envioDomicilioDiferente: true,
      entregaDireccion: 'Av. Entrega 789',
      entregaLocalidad: 'Ramos Mejía',
      entregaProvincia: 'Buenos Aires',
      entregaCodigoPostal: '1704',
      metodoEnvio: 'Transporte propio',
      notas: 'Tocar timbre 2B',
      metodoPago: 'Transferencia',
      tipoFactura: 'Factura A',
      numeroFactura: '0001-00004321',
      estadoEntrega: 'Pendiente',
      observaciones: '',
      entregaActualizadaEn: '2026-12-18T14:35:00.000Z',
      productos: [
        {
          id: 'p1',
          nombre: 'Bomba Centrífuga',
          sku: 'SKU-BC1',
          cantidad: 3,
          precioUnitario: 41234,
          subtotal: 123702,
        },
      ],
      descuento: 13702,
      montoTotal: 110000,
      pagos: [{ id: 'pay1', fecha: '2026-12-18', monto: 55555, metodoPago: 'Transferencia' }],
      saldo: 54445,
    } as unknown as RepartoSale;

    const projected = projectRepartoDisplayItem(pollutedSale);
    expect(projected.clienteNombreCompleto).toBe('Lucía Fernández');
    expect(projected.clienteDniCuit).toBe('27-33445566-9');
    expect(projected.direccionEntrega).toBe('Av. Entrega 789, Ramos Mejía, Buenos Aires, CP 1704');
    expect(projected.productos).toEqual([{ nombre: 'Bomba Centrífuga', sku: 'SKU-BC1', cantidad: 3 }]);
    expect(projected.metodoEnvio).toBe('Transporte propio');
    expect(projected.notas).toBe('Tocar timbre 2B');
    expect(projected.metodoPago).toBe('Transferencia');
    expect(projected.tipoFactura).toBe('Factura A');
    expect(projected.numeroFactura).toBe('0001-00004321');
    expect('entregaActualizadaEn' in projected).toBe(false);
    expect('montoTotal' in projected).toBe(false);
    expect('descuento' in projected).toBe(false);
    expect('pagos' in projected).toBe(false);
    expect('saldo' in projected).toBe(false);

    // Validación de opciones de estado y obligatoriedad de observaciones para Rechazado/Cancelado
    expect(DELIVERY_STATUS_OPTIONS).toEqual(['Pendiente', 'Entregado', 'Rechazado/Cancelado']);
    expect(validateRepartoUpdate('Rechazado/Cancelado', '   ')).toBeTruthy();
    expect(validateRepartoUpdate('Rechazado/Cancelado', 'Domicilio cerrado')).toBeNull();
    expect(validateRepartoUpdate('Entregado', '')).toBeNull();

    // Validación espejo en servidor (HTTP 400)
    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    await expect(
      patchRepartoVenta(
        'uid-br3',
        { estadoEntrega: 'Rechazado/Cancelado', observaciones: '   ' },
        repartoClient.fetchImpl
      )
    ).rejects.toMatchObject({
      name: 'EntregasApiError',
      status: 400,
    });

    const markup = renderReparto({ sales: [pollutedSale] });
    const optionValues = [...markup.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(optionValues)).toEqual(new Set(['Pendiente', 'Entregado', 'Rechazado/Cancelado']));
    expect(markup).not.toMatch(/type="(date|time|datetime-local)"/);
    expect(markup).not.toContain('2026-12-18T14:35');
    expect(markup).not.toContain('14:35');
  });

  it('FEAT-ENTREGAS-002 AC-003: GIVEN repartidor con sesión y venta con DNI/CUIT, factura, pago, descuento y pagos WHEN abre /reparto THEN ve datos permitidos y no ve precios, descuento, total, pagos ni saldo', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-ac3',
        id: 'V-AC3',
        fecha: '2026-12-18',
        clienteNombre: 'Lucía',
        clienteApellido: 'Fernández',
        clienteDniCuit: '27-33445566-9',
        clienteDireccion: 'Calle Fiscal 100',
        clienteLocalidad: 'Morón',
        clienteProvincia: 'Buenos Aires',
        envioDomicilioDiferente: true,
        entregaDireccion: 'Av. Entrega 789',
        entregaLocalidad: 'Ramos Mejía',
        entregaProvincia: 'Buenos Aires',
        entregaCodigoPostal: '1704',
        productos: [
          {
            id: 'p1',
            nombre: 'Bomba Centrífuga',
            sku: 'SKU-BC1',
            cantidad: 3,
            precioUnitario: 41234,
            descuento: 17,
            subtotal: 123702,
          },
        ],
        metodoEnvio: 'Transporte propio',
        notas: 'Tocar timbre 2B',
        metodoPago: 'Transferencia',
        tipoFactura: 'Factura A',
        numeroFactura: '0001-00004321',
        montoTotal: 110000,
        pagos: [
          {
            id: 'pay1',
            fecha: '2026-12-18',
            monto: 55555,
            medio: 'Transferencia',
            registradoEn: '2026-12-18T12:00:00.000Z',
          },
        ],
      }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);

    const serverSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(serverSales).toHaveLength(1);
    const serverSale = serverSales[0] as unknown as Record<string, unknown>;
    expect(serverSale.montoTotal).toBeUndefined();
    expect(serverSale.pagos).toBeUndefined();
    expect(serverSale.saldo).toBeUndefined();
    const serverProduct = (serverSales[0].productos?.[0] ?? {}) as Record<string, unknown>;
    expect(serverProduct.precioUnitario).toBeUndefined();
    expect(serverProduct.subtotal).toBeUndefined();
    expect(serverProduct.descuento).toBeUndefined();

    const markup = renderReparto({ sales: serverSales });

    // Datos que SÍ deben verse
    expect(markup).toContain('Lucía Fernández');
    expect(markup).toContain('27-33445566-9');
    expect(markup).toContain('Av. Entrega 789, Ramos Mejía, Buenos Aires, CP 1704');
    expect(markup).toContain('Bomba Centrífuga');
    expect(markup).toContain('SKU-BC1');
    expect(markup).toContain('3');
    expect(markup).toContain('Transporte propio');
    expect(markup).toContain('Tocar timbre 2B');
    expect(markup).toContain('Transferencia');
    expect(markup).toContain('Factura A 0001-00004321');

    // Datos que NO deben verse (precios, subtotales, descuento, total, pagos, saldo, domicilio fiscal sustituido)
    for (const forbidden of [
      'Calle Fiscal 100',
      '41234',
      '41.234',
      '123702',
      '123.702',
      '17%',
      '110000',
      '110.000',
      '55555',
      '55.555',
      '54445',
      '54.445',
    ]) {
      expect(markup).not.toContain(forbidden);
    }
    expect(markup).not.toMatch(/type="(date|time|datetime-local)"/);
  });

  it('FEAT-ENTREGAS-002 BR-004: calculateMonthlyTotal suma montoTotal de las ventas del mes (incluyendo Rechazado/Cancelado) con la misma lógica que KpiSummary', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    const allSales: Sale[] = [
      buildSale({ uid: 'u1', id: 'V-1', fecha: '2026-12-05', montoTotal: 10000, estadoEntrega: 'Pendiente' }),
      buildSale({ uid: 'u2', id: 'V-2', fecha: '2026-12-12', montoTotal: 30000, estadoEntrega: 'Entregado' }),
      buildSale({
        uid: 'u3',
        id: 'V-3',
        fecha: '2026-12-18',
        montoTotal: 5000,
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'Cancelado en puerta',
      }),
      buildSale({ uid: 'u4', id: 'V-4', fecha: '2026-11-20', montoTotal: 99000, estadoEntrega: 'Entregado' }),
    ];

    const decSales = allSales.filter((s) => s.fecha.startsWith('2026-12'));
    const vistaTotal = calculateMonthlyTotal(decSales);
    expect(vistaTotal).toBe(45000);

    const kpiMarkup = renderToStaticMarkup(
      <KpiSummary
        sales={allSales}
        selectedMonth="2026-12"
        onMonthChange={NOOP}
        selectedChannelFilter=""
        onChannelFilterChange={NOOP}
        showAllMonths={false}
        onShowAllMonthsChange={NOOP}
      />
    );
    const vistaMarkup = renderVistaEntregas({ sales: decSales, selectedMonth: '2026-12' });
    expect(vistaMarkup).toContain(`data-total="${vistaTotal}"`);
    expect(vistaMarkup).toContain(formatCurrency(vistaTotal));
    expect(kpiMarkup).toContain(formatCurrency(vistaTotal, false));
  });

  it('FEAT-ENTREGAS-002 AC-002: GIVEN ventas de dos meses WHEN cambia el mes con shiftMonthISO THEN el listado y el acumulado muestran solo ese mes', async () => {
    await seedSalesOnServer([
      buildSale({ uid: 'uid-nov-1', id: 'V-NOV-1', fecha: '2026-11-05', montoTotal: 25000 }),
      buildSale({ uid: 'uid-nov-2', id: 'V-NOV-2', fecha: '2026-11-22', montoTotal: 15000 }),
      buildSale({ uid: 'uid-dic-1', id: 'V-DIC-1', fecha: '2026-12-02', montoTotal: 12000 }),
      buildSale({ uid: 'uid-dic-2', id: 'V-DIC-2', fecha: '2026-12-18', montoTotal: 33000 }),
    ]);

    // Verificar transición de meses incluyendo cambio de año
    expect(shiftMonthISO('2026-12', -1)).toBe('2026-11');
    expect(shiftMonthISO('2026-12', 1)).toBe('2027-01');
    expect(shiftMonthISO('2026-01', -1)).toBe('2025-12');

    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);

    const decSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(decSales.map((s) => s.id).sort()).toEqual(['V-DIC-1', 'V-DIC-2']);
    expect(calculateMonthlyTotal(decSales)).toBe(45000);

    const decMarkup = renderVistaEntregas({ sales: decSales, selectedMonth: '2026-12' });
    expect(decMarkup).toContain('data-total="45000"');
    expect(decMarkup).toContain(formatCurrency(45000));
    expect(decMarkup).toContain('V-DIC-1');
    expect(decMarkup).toContain('V-DIC-2');
    expect(decMarkup).not.toContain('V-NOV-1');

    const prevMonth = shiftMonthISO('2026-12', -1);
    const novSales = await fetchVentasPorMes(prevMonth, operadorClient.fetchImpl);
    expect(novSales.map((s) => s.id).sort()).toEqual(['V-NOV-1', 'V-NOV-2']);
    expect(calculateMonthlyTotal(novSales)).toBe(40000);

    const novMarkup = renderVistaEntregas({ sales: novSales, selectedMonth: prevMonth });
    expect(novMarkup).toContain('data-total="40000"');
    expect(novMarkup).toContain(formatCurrency(40000));
    expect(novMarkup).toContain('V-NOV-1');
    expect(novMarkup).toContain('V-NOV-2');
    expect(novMarkup).not.toContain('V-DIC-1');
  });

  it('FEAT-ENTREGAS-002 AC-004: GIVEN una entrega en /reparto con conexión WHEN el repartidor elige Entregado, escribe observaciones y guarda THEN /vista-entregas muestra ese estado y esas observaciones tras recargar', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-ac4',
        id: 'V-AC4',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
      }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    const operadorClient = createCookieClient(baseUrl);
    const storage = createMemoryStorage();

    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales.map((s) => s.uid)).toEqual(['uid-ac4']);

    const saveResult = await submitOrEnqueueRepartoUpdate({
      uid: 'uid-ac4',
      saleId: 'V-AC4',
      usuario: 'reparto1',
      estadoEntrega: 'Entregado',
      observaciones: 'Entregado en mano a recepción',
      send: (uid, payload) => patchRepartoVenta(uid, payload, repartoClient.fetchImpl),
      storage,
    });
    expect(saveResult.outcome).toBe('sent');

    const reloaded = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const vistaMarkup = renderVistaEntregas({ sales: reloaded, selectedMonth: '2026-12' });
    expect(vistaMarkup).toContain('V-AC4');
    expect(vistaMarkup).toContain('Entregado');
    expect(vistaMarkup).toContain('Entregado en mano a recepción');
  });

  it('FEAT-ENTREGAS-002 BR-005: el buscador consulta todo el historial con ?cliente= sin orden, mayúsculas ni acentos y devuelve datos completos y estado de entrega', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-br5-a',
        id: 'V-BR5-A',
        fecha: '2026-09-14',
        clienteNombre: 'Ángel',
        clienteApellido: 'Núñez',
        metodoEnvio: 'Transporte propio',
      }),
      buildSale({
        uid: 'uid-br5-b',
        id: 'V-BR5-B',
        fecha: '2026-12-18',
        clienteNombre: 'María',
        clienteApellido: 'Gómez',
      }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    await patchRepartoVenta(
      'uid-br5-a',
      { estadoEntrega: 'Entregado', observaciones: 'Recibió titular con DNI' },
      repartoClient.fetchImpl
    );

    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);

    const results = await fetchVentasPorCliente('NUNEZ angel', operadorClient.fetchImpl);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      uid: 'uid-br5-a',
      id: 'V-BR5-A',
      clienteNombre: 'Ángel',
      clienteApellido: 'Núñez',
      estadoEntrega: 'Entregado',
      observaciones: 'Recibió titular con DNI',
    });
  });

  it('FEAT-ENTREGAS-002 AC-005: GIVEN "José Pérez" con ventas en dos meses WHEN se busca "perez jose" THEN se listan las ventas de ambos meses con sus datos completos y estado de entrega', async () => {
    await seedSalesOnServer([
      buildSale({
        uid: 'uid-jp-nov',
        id: 'V-JP-NOV',
        fecha: '2026-11-12',
        clienteNombre: 'José',
        clienteApellido: 'Pérez',
        clienteDniCuit: '20-12345678-9',
        metodoEnvio: 'Transporte propio',
        montoTotal: 19000,
      }),
      buildSale({
        uid: 'uid-jp-dic',
        id: 'V-JP-DIC',
        fecha: '2026-12-18',
        clienteNombre: 'José',
        clienteApellido: 'Pérez',
        clienteDniCuit: '20-12345678-9',
        metodoEnvio: 'Transporte propio',
        montoTotal: 28000,
      }),
      buildSale({
        uid: 'uid-otro',
        id: 'V-OTRO',
        fecha: '2026-12-18',
        clienteNombre: 'Sofía',
        clienteApellido: 'Méndez',
        montoTotal: 50000,
      }),
    ]);

    const repartoClient = createCookieClient(baseUrl);
    await loginServer('reparto1', PASSWORD, repartoClient.fetchImpl);
    await patchRepartoVenta(
      'uid-jp-nov',
      { estadoEntrega: 'Entregado', observaciones: 'Entregado en noviembre' },
      repartoClient.fetchImpl
    );

    const operadorClient = createCookieClient(baseUrl);
    await loginServer('operador', PASSWORD, operadorClient.fetchImpl);

    const results = await fetchVentasPorCliente('perez jose', operadorClient.fetchImpl);
    expect(results.map((s) => s.id).sort()).toEqual(['V-JP-DIC', 'V-JP-NOV']);

    const markup = renderVistaEntregas({
      sales: results,
      selectedMonth: '2026-12',
      searchQuery: 'perez jose',
      isSearchMode: true,
    });
    expect(markup).toContain('V-JP-NOV');
    expect(markup).toContain('V-JP-DIC');
    expect(markup).toContain('José Pérez');
    expect(markup).toContain('20-12345678-9');
    expect(markup).toContain('Entregado');
    expect(markup).toContain('Entregado en noviembre');
    expect(markup).toContain('Pendiente');
    expect(markup).not.toContain('V-OTRO');
    expect(markup).not.toContain('Sofía Méndez');
  });

  it('FEAT-ENTREGAS-002 BR-006: ambas vistas muestran tarjetas en pantallas < 768 px (md:hidden) y tabla desde 768 px (hidden md:block)', () => {
    const sampleSale = buildSale({
      uid: 'uid-resp-1',
      id: 'V-RESP-1',
      fecha: '2026-12-18',
      metodoEnvio: 'Transporte propio',
    });

    const vistaMarkup = renderVistaEntregas({ sales: [sampleSale], selectedMonth: '2026-12' });
    expect(vistaMarkup).toMatch(/<div[^>]*class="[^"]*md:hidden[^"]*"[^>]*data-testid="vista-entregas-cards"/);
    expect(vistaMarkup).toMatch(/<div[^>]*class="[^"]*hidden md:block[^"]*"[^>]*data-testid="vista-entregas-table"/);
    expect(vistaMarkup).toContain('<article');
    expect(vistaMarkup).toContain('<table');

    const repartoMarkup = renderReparto({ sales: [sampleSale] });
    expect(repartoMarkup).toMatch(/<div[^>]*class="[^"]*md:hidden[^"]*"[^>]*data-testid="reparto-cards"/);
    expect(repartoMarkup).toMatch(/<div[^>]*class="[^"]*hidden md:block[^"]*"[^>]*data-testid="reparto-table"/);
    expect(repartoMarkup).toContain('<article');
    expect(repartoMarkup).toContain('<table');
  });

  it('FEAT-ENTREGAS-002 AC-006: GIVEN un ancho de 375 px WHEN se muestra cualquiera de las dos vistas THEN las listas usan tarjetas responsive con contención de desborde horizontal', () => {
    const longTextSale = buildSale({
      uid: 'uid-375',
      id: 'V-375',
      fecha: '2026-12-18',
      clienteNombre: 'NombreMuyLargoSinEspaciosParaProbar375px',
      clienteDireccion: 'AvenidaExtremadamenteLargaSinEspacios1234567890',
      metodoEnvio: 'Transporte propio',
    });

    const vistaMarkup = renderVistaEntregas({ sales: [longTextSale], selectedMonth: '2026-12' });
    const repartoMarkup = renderReparto({ sales: [longTextSale] });
    const loginMarkup = renderToStaticMarkup(
      <EntregasLoginView title="Panel" subtitle="Subtítulo" onLogin={async () => {}} />
    );

    // Tarjetas móviles con w-full, min-w-0 y break-words; contenedor raíz con overflow-x-hidden
    expect(vistaMarkup).toContain('data-testid="vista-entregas-cards"');
    expect(vistaMarkup).toContain('w-full min-w-0');
    expect(vistaMarkup).toContain('break-words');

    expect(repartoMarkup).toContain('data-testid="reparto-cards"');
    expect(repartoMarkup).toContain('w-full min-w-0');
    expect(repartoMarkup).toContain('break-words');

    expect(loginMarkup).toContain('overflow-x-hidden');

    // Las vistas envolventes de página declaran overflow-x-hidden para 375 px
    const vistaSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/entregas/VistaEntregasView.tsx'),
      'utf-8'
    );
    const repartoSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/entregas/RepartoView.tsx'),
      'utf-8'
    );
    expect(vistaSource).toContain('overflow-x-hidden');
    expect(repartoSource).toContain('overflow-x-hidden');
  });

  it('FEAT-ENTREGAS-002 BR-007: /vista-entregas y /reparto exigen sesión, ofrecen "Cerrar sesión", se resuelven por pathname en main.tsx y no montan App', () => {
    expect(resolveEntryRoute('/vista-entregas')).toBe('vista-entregas');
    expect(resolveEntryRoute('/vista-entregas/')).toBe('vista-entregas');
    expect(resolveEntryRoute('/reparto')).toBe('reparto');
    expect(resolveEntryRoute('/reparto/')).toBe('reparto');

    const headerMarkup = renderToStaticMarkup(
      <EntregasHeader
        title="Administración de Ventas"
        user={{ usuario: 'operador', rol: 'OPERADOR' }}
        onLogout={NOOP}
      />
    );
    expect(headerMarkup).toContain('Cerrar sesión');
    expect(headerMarkup).toContain('operador');
    expect(headerMarkup).toContain('OPERADOR');

    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf-8');
    expect(mainSource).toContain('resolveEntryRoute(window.location.pathname)');
    expect(mainSource).toMatch(/entryRoute === 'vista-entregas' \? <VistaEntregasView \/>/);
    expect(mainSource).toMatch(/entryRoute === 'reparto' \? <RepartoView \/> : <App \/>/);
  });

  it('FEAT-ENTREGAS-002 AC-007: GIVEN una URL distinta de /vista-entregas o /reparto WHEN se abre la app THEN se resuelve hacia la app principal sin cambios', () => {
    expect(resolveEntryRoute('/')).toBe('app');
    expect(resolveEntryRoute('/otros')).toBe('app');
    expect(resolveEntryRoute('/app')).toBe('app');
    expect(resolveEntryRoute('/vista-entregas/detalle')).toBe('app');
    expect(resolveEntryRoute('/reparto/otro')).toBe('app');

    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf-8');
    expect(mainSource).toContain("const App = lazy(() => import('./App.tsx'));");
    expect(mainSource).toContain(
      "entryRoute === 'vista-entregas' ? <VistaEntregasView /> : entryRoute === 'reparto' ? <RepartoView /> : <App />"
    );
  });
});
