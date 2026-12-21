/**
 * FEAT-ENTREGAS-007: Ventana configurable de historial en /reparto y soporte
 * "Pendiente de ingreso" para planta Andreani.
 *
 * Cada test referencia explícitamente el criterio del contrato que verifica
 * (Main Flow, AF-01..AF-05, BR-001..BR-005, AC-001..AC-006).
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
import { crearCredencial, createVentasService } from '../../server-ventas.js';
import type { Sale, UserRole } from '../types';
import {
  fetchRepartoVentas,
  fetchVentasPorMes,
  loginServer,
  patchRepartoVenta,
  type RepartoHistoryDays,
} from '../services/entregasApi';
import {
  DEFAULT_REPARTO_HISTORY_DAYS,
  REPARTO_HISTORY_OPTIONS,
  REPARTO_HISTORY_STORAGE_KEY,
  loadRepartoHistoryDays,
  parseRepartoHistoryDays,
  saveRepartoHistoryDays,
} from '../components/entregas/entregasHelpers';
import { RepartoContent, type RepartoContentProps } from '../components/entregas/RepartoView';

const PASSWORD = 'clave-prueba-feat007';
// 2026-12-21 12:00:00 ART (UTC-3)
const HOY_MS = Date.parse('2026-12-21T15:00:00.000Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RETENTION_OFF = { maxFiles: 0, minAgeDays: 0 };

const SEED_USERS: Array<{ usuario: string; rol: UserRole }> = [
  { usuario: 'admin', rol: 'ADMIN' },
  { usuario: 'operador', rol: 'OPERADOR' },
  { usuario: 'reparto1', rol: 'REPARTO' },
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

function createCookieClient(serverBaseUrl: string): CookieClient {
  let cookieHeader = '';
  const requests: RecordedRequest[] = [];

  const fetchImpl: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const reqInit: RequestInit = init ?? {};
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (reqInit.method ?? 'GET').toUpperCase();
    const bodyText = typeof reqInit.body === 'string' ? reqInit.body : null;
    requests.push({
      method,
      rawUrl,
      credentials: reqInit.credentials,
      bodyText,
    });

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
      cookieHeader = !value || /Max-Age=0/i.test(setCookie) ? '' : pair;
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

function createMemoryStorage(initial: Record<string, string> = {}) {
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
  };
}

function buildSale(overrides: Partial<Sale> & { uid: string; id: string; fecha: string }): Sale & { uid: string } {
  const hasEstadoEnvioOverride = 'estadoEnvio' in overrides;
  return {
    uid: overrides.uid,
    id: overrides.id,
    fecha: overrides.fecha,
    clienteId: overrides.clienteId ?? 'CLI-001',
    clienteNombre: overrides.clienteNombre ?? 'Martín',
    clienteApellido: overrides.clienteApellido ?? 'Gómez',
    clienteEmail: overrides.clienteEmail ?? 'martin.gomez@example.com',
    clienteTelefono: overrides.clienteTelefono ?? '11-5555-6666',
    clienteDniCuit: overrides.clienteDniCuit ?? '20-31222333-4',
    clienteDireccion: overrides.clienteDireccion ?? 'Av. Corrientes 1500',
    clienteLocalidad: overrides.clienteLocalidad ?? 'CABA',
    clienteProvincia: overrides.clienteProvincia ?? 'Buenos Aires',
    clienteCodigoPostal: overrides.clienteCodigoPostal ?? '1042',
    productos: overrides.productos ?? [
      {
        id: 'prod-1',
        nombre: 'Amoladora Angular',
        sku: 'SKU-AA1',
        cantidad: 2,
        precioUnitario: 20000,
        subtotal: 40000,
        descuento: 10,
      },
    ],
    montoTotal: overrides.montoTotal ?? 40000,
    numeroFactura: overrides.numeroFactura ?? '0001-00003001',
    tipoFactura: overrides.tipoFactura ?? 'Factura B',
    metodoPago: overrides.metodoPago ?? 'Efectivo',
    canal: overrides.canal ?? 'Local',
    metodoEnvio: overrides.metodoEnvio ?? 'Transporte propio',
    numeroSeguimiento: overrides.numeroSeguimiento,
    estadoEnvio: hasEstadoEnvioOverride ? (overrides.estadoEnvio as Sale['estadoEnvio']) : 'Pendiente',
    envioDomicilioDiferente: overrides.envioDomicilioDiferente,
    entregaDireccion: overrides.entregaDireccion,
    entregaLocalidad: overrides.entregaLocalidad,
    entregaProvincia: overrides.entregaProvincia,
    entregaCodigoPostal: overrides.entregaCodigoPostal,
    notas: overrides.notas ?? 'Timbre 2B',
    creadoEn: overrides.creadoEn ?? `${overrides.fecha}T12:00:00.000Z`,
    pagos: overrides.pagos ?? [],
    estadoEntrega: overrides.estadoEntrega,
    observaciones: overrides.observaciones,
    entregaActualizadaEn: overrides.entregaActualizadaEn,
    entregaPor: overrides.entregaPor,
    deleted: overrides.deleted,
  };
}

function daysAgoNoonArt(daysAgo: number): number {
  return HOY_MS - daysAgo * MS_PER_DAY;
}

async function syncSalesOnServer(
  sales: Array<Sale | (Partial<Sale> & { uid: string }) | Record<string, unknown>>
): Promise<void> {
  const adminClient = createCookieClient(baseUrl);
  await loginServer('admin', PASSWORD, adminClient.fetchImpl);
  const res = await adminClient.fetchImpl('/api/ventas/sync', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ventas: sales }),
  });
  expect(res.status).toBe(200);
}

async function loginAs(usuario: 'admin' | 'operador' | 'reparto1'): Promise<CookieClient> {
  const client = createCookieClient(baseUrl);
  await loginServer(usuario, PASSWORD, client.fetchImpl);
  return client;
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
      expandedUids={overrides.expandedUids}
      historyDays={overrides.historyDays}
      onHistoryDaysChange={overrides.onHistoryDaysChange}
      onToggleExpand={overrides.onToggleExpand ?? NOOP}
      onDraftChange={overrides.onDraftChange ?? NOOP}
      onSaveSale={overrides.onSaveSale ?? NOOP}
      onRetryQueue={overrides.onRetryQueue ?? NOOP}
      onCorrectRejected={overrides.onCorrectRejected ?? NOOP}
      onDiscardRejected={overrides.onDiscardRejected ?? NOOP}
    />
  );
}

function extractBetweenMarkers(html: string, startMarker: string, endMarker?: string): string {
  const startIdx = html.indexOf(startMarker);
  expect(startIdx).toBeGreaterThanOrEqual(0);
  if (!endMarker) {
    return html.slice(startIdx);
  }
  const endIdx = html.indexOf(endMarker, startIdx);
  expect(endIdx).toBeGreaterThan(startIdx);
  return html.slice(startIdx, endIdx);
}

beforeEach(async () => {
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat007-'));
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
// Main Flow (integración punta a punta HTTP + fetchRepartoVentas + RepartoContent)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-007 Main Flow', () => {
  it('FEAT-ENTREGAS-007 Main Flow: carga /api/reparto/ventas?dias=7 con planta Andreani en "Pendiente de ingreso", cerradas de 7 días ordenadas de más reciente a más antigua y selector en 7 días por defecto', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-main-planta',
        id: 'V-M01',
        fecha: '2026-12-21',
        clienteNombre: 'Clara',
        clienteApellido: 'Planta',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        numeroSeguimiento: 'AND-7001',
      }),
      buildSale({
        uid: 'uid-main-andreani-std',
        id: 'V-M99',
        fecha: '2026-12-21',
        clienteNombre: 'Ignacio',
        clienteApellido: 'Excluido',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        numeroSeguimiento: 'AND-7099',
      }),
      buildSale({
        uid: 'uid-main-ent-5d',
        id: 'V-M02',
        fecha: '2026-12-16',
        clienteNombre: 'Lucas',
        clienteApellido: 'CincoDias',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-main-ent-2d',
        id: 'V-M03',
        fecha: '2026-12-19',
        clienteNombre: 'Sofía',
        clienteApellido: 'DosDias',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-main-rech-hoy',
        id: 'V-M04',
        fecha: '2026-12-21',
        clienteNombre: 'Diego',
        clienteApellido: 'RechazoHoy',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-main-ent-12d',
        id: 'V-M05',
        fecha: '2026-12-09',
        clienteNombre: 'Elena',
        clienteApellido: 'Vieja',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');

    // Marcar cerradas en fechas distintas
    reloj = daysAgoNoonArt(12);
    await patchRepartoVenta(
      'uid-main-ent-12d',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );

    reloj = daysAgoNoonArt(5);
    await patchRepartoVenta(
      'uid-main-ent-5d',
      { estadoEntrega: 'Entregado', observaciones: 'Hace 5d' },
      repartoClient.fetchImpl
    );

    reloj = daysAgoNoonArt(2);
    await patchRepartoVenta(
      'uid-main-ent-2d',
      { estadoEntrega: 'Entregado', observaciones: 'Hace 2d' },
      repartoClient.fetchImpl
    );

    reloj = HOY_MS;
    await patchRepartoVenta(
      'uid-main-rech-hoy',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Domicilio cerrado' },
      repartoClient.fetchImpl
    );

    repartoClient.clearRequests();
    const list = await fetchRepartoVentas(repartoClient.fetchImpl, 7);

    expect(repartoClient.requests).toHaveLength(1);
    expect(repartoClient.requests[0]?.rawUrl).toBe('/api/reparto/ventas?dias=7');

    // Pendiente arriba, luego cerradas dentro de 7 días de más reciente a más antigua; excluye 12d y Andreani estándar
    expect(list.map((s) => s.uid)).toEqual([
      'uid-main-planta',
      'uid-main-rech-hoy',
      'uid-main-ent-2d',
      'uid-main-ent-5d',
    ]);
    expect(list[0]?.estadoEntrega).toBe('Pendiente');

    const html = renderReparto({
      sales: list,
      historyDays: DEFAULT_REPARTO_HISTORY_DAYS,
      onHistoryDaysChange: NOOP,
    });

    // Selector accesible con default de 7 días ("Últimos 7 días")
    expect(html).toContain('for="reparto-history-days"');
    expect(html).toContain('id="reparto-history-days"');
    expect(html).toContain('data-testid="reparto-history-days"');
    expect(html).toMatch(/<option[^>]*value="7"[^>]*selected=""[^>]*>Últimos 7 días<\/option>/);

    // Orden visual FEAT-ENTREGAS-006 preservado: Pendiente (naranja) -> Entregado (reciente -> antiguo) -> Rechazado (rojo)
    const mobileBlock = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopBlock = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobileBlock, desktopBlock]) {
      const idxPlanta = block.indexOf('V-M01');
      const idxEnt2d = block.indexOf('V-M03');
      const idxEnt5d = block.indexOf('V-M02');
      const idxRech = block.indexOf('V-M04');
      expect(idxPlanta).toBeGreaterThan(-1);
      expect(idxEnt2d).toBeGreaterThan(idxPlanta);
      expect(idxEnt5d).toBeGreaterThan(idxEnt2d);
      expect(idxRech).toBeGreaterThan(idxEnt5d);
      expect(block).not.toContain('V-M05');
      expect(block).not.toContain('V-M99');
      expect(block).toContain('bg-orange-50');
      expect(block).toContain('bg-emerald-50');
      expect(block).toContain('bg-red-50');
    }
  });
});

// ---------------------------------------------------------------------------
// Alternative Flows (AF-01..AF-05)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-007 Alternative Flows', () => {
  it('FEAT-ENTREGAS-007 AF-01: GET /api/reparto/ventas sin parámetro dias mantiene retrocompatibilidad de 1 día (solo hoy en Buenos Aires)', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-af01-pend', id: 'V-AF01-P', fecha: '2026-12-10', estadoEnvio: 'Pendiente' }),
      buildSale({ uid: 'uid-af01-hoy', id: 'V-AF01-0', fecha: '2026-12-21', estadoEnvio: 'Pendiente' }),
      buildSale({ uid: 'uid-af01-ayer', id: 'V-AF01-1', fecha: '2026-12-20', estadoEnvio: 'Pendiente' }),
      buildSale({ uid: 'uid-af01-3d', id: 'V-AF01-3', fecha: '2026-12-18', estadoEnvio: 'Pendiente' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = daysAgoNoonArt(3);
    await patchRepartoVenta('uid-af01-3d', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = daysAgoNoonArt(1);
    await patchRepartoVenta(
      'uid-af01-ayer',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );

    reloj = HOY_MS;
    await patchRepartoVenta('uid-af01-hoy', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    repartoClient.clearRequests();
    const list = await fetchRepartoVentas(repartoClient.fetchImpl);

    expect(repartoClient.requests[0]?.rawUrl).toBe('/api/reparto/ventas');
    expect(list.map((s) => s.uid)).toEqual(['uid-af01-pend', 'uid-af01-hoy']);
  });

  it('FEAT-ENTREGAS-007 AF-02: parámetros dias inválidos (0, -5, abc, 500, duplicado dias=7&dias=15) devuelven HTTP 400 con mensaje claro y sin datos de ventas', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-af02-secreto',
        id: 'V-AF02-SECRETO',
        fecha: '2026-12-21',
        clienteNombre: 'ClienteConfidencial',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const invalidQueries = ['?dias=0', '?dias=-5', '?dias=abc', '?dias=500', '?dias=7&dias=15'];

    for (const query of invalidQueries) {
      const res = await repartoClient.fetchImpl(`/api/reparto/ventas${query}`);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error?: unknown };
      expect(Array.isArray(body)).toBe(false);
      expect(typeof body.error).toBe('string');
      expect((body.error as string).toLowerCase()).toContain('dias');

      const serialized = JSON.stringify(body);
      expect(serialized).not.toContain('uid-af02-secreto');
      expect(serialized).not.toContain('V-AF02-SECRETO');
      expect(serialized).not.toContain('ClienteConfidencial');
    }
  });

  it('FEAT-ENTREGAS-007 AF-03: ?dias=todos y ?dias=TODOS devuelven todas las cerradas de reparto no eliminadas sin límite de antigüedad, excluyendo eliminadas y otros métodos', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-af03-400d', id: 'V-AF03-400', fecha: '2025-11-16', metodoEnvio: 'Transporte propio' }),
      buildSale({
        uid: 'uid-af03-100d',
        id: 'V-AF03-100',
        fecha: '2026-09-12',
        metodoEnvio: 'Transporte propio a planta Andreani',
      }),
      buildSale({ uid: 'uid-af03-hoy', id: 'V-AF03-0', fecha: '2026-12-21', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-af03-del', id: 'V-AF03-DEL', fecha: '2026-12-21', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-af03-retiro', id: 'V-AF03-RET', fecha: '2026-12-21', metodoEnvio: 'Retiro en Local' }),
      buildSale({ uid: 'uid-af03-andreani', id: 'V-AF03-AND', fecha: '2026-12-21', metodoEnvio: 'Andreani' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = daysAgoNoonArt(400);
    await patchRepartoVenta(
      'uid-af03-400d',
      { estadoEntrega: 'Entregado', observaciones: 'Muy antigua' },
      repartoClient.fetchImpl
    );

    reloj = daysAgoNoonArt(100);
    await patchRepartoVenta(
      'uid-af03-100d',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Reprogramada hace 100d' },
      repartoClient.fetchImpl
    );

    reloj = HOY_MS;
    await patchRepartoVenta(
      'uid-af03-hoy',
      { estadoEntrega: 'Entregado', observaciones: 'Hoy' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-af03-del',
      { estadoEntrega: 'Entregado', observaciones: 'Borrada' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-af03-retiro',
      { estadoEntrega: 'Entregado', observaciones: 'No reparto' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-af03-andreani',
      { estadoEntrega: 'Entregado', observaciones: 'No reparto' },
      repartoClient.fetchImpl
    );

    // Eliminar uid-af03-del vía sync
    await syncSalesOnServer([{ uid: 'uid-af03-del', deleted: true }]);

    for (const query of ['?dias=todos', '?dias=TODOS']) {
      const res = await repartoClient.fetchImpl(`/api/reparto/ventas${query}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Array<{ uid: string }>;
      expect(body.map((s) => s.uid)).toEqual(['uid-af03-hoy', 'uid-af03-100d', 'uid-af03-400d']);
    }
  });

  it('FEAT-ENTREGAS-007 AF-04: loadRepartoHistoryDays cae de forma segura a 7 (DEFAULT_REPARTO_HISTORY_DAYS) ante localStorage corrupto, inválido o inaccesible', () => {
    expect(loadRepartoHistoryDays(null)).toBe(DEFAULT_REPARTO_HISTORY_DAYS);
    expect(loadRepartoHistoryDays(createMemoryStorage())).toBe(7);

    for (const badValue of ['', '   ', 'abc', '0', '-7', '366', '999', '1.5', '{"days":30}']) {
      const storage = createMemoryStorage({ [REPARTO_HISTORY_STORAGE_KEY]: badValue });
      expect(loadRepartoHistoryDays(storage)).toBe(DEFAULT_REPARTO_HISTORY_DAYS);
    }

    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError: localStorage disabled');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadRepartoHistoryDays(throwingStorage)).toBe(DEFAULT_REPARTO_HISTORY_DAYS);
    expect(() => saveRepartoHistoryDays(30, throwingStorage)).not.toThrow();

    expect(parseRepartoHistoryDays(null)).toBe(7);
    expect(parseRepartoHistoryDays(undefined)).toBe(7);
    expect(parseRepartoHistoryDays(Number.NaN)).toBe(7);
    expect(parseRepartoHistoryDays(0)).toBe(7);
    expect(parseRepartoHistoryDays(366)).toBe(7);
    expect(parseRepartoHistoryDays(1.5)).toBe(7);
  });

  it('FEAT-ENTREGAS-007 AF-05: ventas.json preexistente con "Transporte propio a planta Andreani" en "Pendiente de ingreso" entra como Pendiente en /api/reparto/ventas y /api/ventas, mientras "Andreani" estándar queda excluida y sin estadoEntrega', async () => {
    const preexistingSales = [
      buildSale({
        uid: 'uid-af05-planta',
        id: 'V-AF05-PLANTA',
        fecha: '2026-12-21',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        estadoEntrega: undefined,
        entregaActualizadaEn: undefined,
      }),
      buildSale({
        uid: 'uid-af05-andreani',
        id: 'V-AF05-AND',
        fecha: '2026-12-21',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        estadoEntrega: undefined,
        entregaActualizadaEn: undefined,
      }),
      buildSale({
        uid: 'uid-af05-andreani-stale',
        id: 'V-AF05-AND2',
        fecha: '2026-12-21',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        estadoEntrega: 'Pendiente',
        entregaActualizadaEn: undefined,
      }),
    ];
    fs.writeFileSync(path.join(dataDir, 'ventas.json'), JSON.stringify(preexistingSales, null, 2), 'utf-8');

    const repartoClient = await loginAs('reparto1');
    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl, 7);
    expect(repartoList.map((s) => s.uid)).toEqual(['uid-af05-planta']);
    expect(repartoList[0]?.estadoEntrega).toBe('Pendiente');

    const operadorClient = await loginAs('operador');
    const ventasMes = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const plantaInVentas = ventasMes.find((s) => s.uid === 'uid-af05-planta');
    const andreaniInVentas = ventasMes.find((s) => s.uid === 'uid-af05-andreani');
    const andreaniStaleInVentas = ventasMes.find((s) => s.uid === 'uid-af05-andreani-stale');

    expect(plantaInVentas?.estadoEntrega).toBe('Pendiente');
    expect(andreaniInVentas).toBeDefined();
    expect(andreaniInVentas?.estadoEntrega).toBeUndefined();
    expect(andreaniStaleInVentas).toBeDefined();
    expect(andreaniStaleInVentas?.estadoEntrega).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Business Rules (BR-001..BR-005)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-007 Business Rules', () => {
  it('FEAT-ENTREGAS-007 BR-001: matriz exhaustiva de elegibilidad requiereRepartoPropio para Transporte propio, Planta Andreani (con variantes) y Andreani estándar', async () => {
    const cases: Array<{
      uid: string;
      metodoEnvio: string;
      estadoEnvio?: string;
      expectedInReparto: boolean;
    }> = [
      // Transporte propio: vacío/omitido y Pendiente sí; Pendiente de ingreso y Entregado no
      { uid: 'tp-empty', metodoEnvio: 'Transporte propio', estadoEnvio: '', expectedInReparto: true },
      { uid: 'tp-omitted', metodoEnvio: 'Transporte propio', estadoEnvio: undefined, expectedInReparto: true },
      { uid: 'tp-pend', metodoEnvio: 'Transporte propio', estadoEnvio: 'Pendiente', expectedInReparto: true },
      {
        uid: 'tp-pdi',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente de ingreso',
        expectedInReparto: false,
      },
      { uid: 'tp-ent', metodoEnvio: 'Transporte propio', estadoEnvio: 'Entregado', expectedInReparto: false },

      // Transporte propio a planta Andreani (con variantes de mayúsculas, acentos y espacios)
      {
        uid: 'pa-empty',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: '',
        expectedInReparto: true,
      },
      {
        uid: 'pa-omitted',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: undefined,
        expectedInReparto: true,
      },
      {
        uid: 'pa-pend',
        metodoEnvio: '  TRANSPORTE   Propio a Plánta  andreani  ',
        estadoEnvio: '  péndiente ',
        expectedInReparto: true,
      },
      {
        uid: 'pa-pdi',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente de ingreso',
        expectedInReparto: true,
      },
      {
        uid: 'pa-pdi-variant',
        metodoEnvio: 'Tránspórte   PROPIO a planta  ANDREANI',
        estadoEnvio: '  PENDIENTE   de   Ingréso  ',
        expectedInReparto: true,
      },
      {
        uid: 'pa-enviado',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Enviado',
        expectedInReparto: false,
      },
      {
        uid: 'pa-ent',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Entregado',
        expectedInReparto: false,
      },

      // Andreani estándar: nunca entra
      { uid: 'and-empty', metodoEnvio: 'Andreani', estadoEnvio: '', expectedInReparto: false },
      { uid: 'and-pend', metodoEnvio: 'Andreani', estadoEnvio: 'Pendiente', expectedInReparto: false },
      { uid: 'and-pdi', metodoEnvio: 'Andreani', estadoEnvio: 'Pendiente de ingreso', expectedInReparto: false },
      { uid: 'and-env', metodoEnvio: 'Andreani', estadoEnvio: 'Enviado', expectedInReparto: false },
      { uid: 'and-ent', metodoEnvio: 'Andreani', estadoEnvio: 'Entregado', expectedInReparto: false },
    ];

    const payload = cases.map((c, idx) => {
      const base = buildSale({
        uid: c.uid,
        id: `V-BR01-${idx + 1}`,
        fecha: '2026-12-21',
        metodoEnvio: c.metodoEnvio,
        estadoEnvio: c.estadoEnvio,
      });
      if (c.estadoEnvio === undefined) {
        const copy = { ...base } as Record<string, unknown>;
        delete copy.estadoEnvio;
        return copy;
      }
      return base;
    });

    await syncSalesOnServer(payload);

    const repartoClient = await loginAs('reparto1');
    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl, 7);
    const returnedUids = new Set(repartoList.map((s) => s.uid));

    const expectedIncluded = cases.filter((c) => c.expectedInReparto).map((c) => c.uid);
    const expectedExcluded = cases.filter((c) => !c.expectedInReparto).map((c) => c.uid);

    for (const uid of expectedIncluded) {
      expect(returnedUids.has(uid)).toBe(true);
    }
    for (const uid of expectedExcluded) {
      expect(returnedUids.has(uid)).toBe(false);
    }
    expect(repartoList).toHaveLength(expectedIncluded.length);
  });

  it('FEAT-ENTREGAS-007 BR-002: GET /api/reparto/ventas valida límites de dias (1..365 o todos) y mantiene autenticación (401) y autorización de roles (403 OPERADOR)', async () => {
    // 401 sin sesión
    const anonClient = createCookieClient(baseUrl);
    const unauthRes = await anonClient.fetchImpl('/api/reparto/ventas?dias=7');
    expect(unauthRes.status).toBe(401);

    // 403 para OPERADOR
    const operadorClient = await loginAs('operador');
    const forbiddenRes = await operadorClient.fetchImpl('/api/reparto/ventas?dias=7');
    expect(forbiddenRes.status).toBe(403);

    // 200 para ADMIN y REPARTO en límites válidos
    const adminClient = await loginAs('admin');
    expect((await adminClient.fetchImpl('/api/reparto/ventas?dias=7')).status).toBe(200);

    const repartoClient = await loginAs('reparto1');
    for (const validQuery of ['', '?dias=1', '?dias=365', '?dias=todos', '?dias=TODOS', '?dias=Todos']) {
      const res = await repartoClient.fetchImpl(`/api/reparto/ventas${validQuery}`);
      expect(res.status).toBe(200);
    }

    // 400 para límites inválidos
    for (const invalidQuery of ['?dias=0', '?dias=366', '?dias=-1', '?dias=1.5', '?dias=', '?dias=abc']) {
      const res = await repartoClient.fetchImpl(`/api/reparto/ventas${invalidQuery}`);
      expect(res.status).toBe(400);
    }
  });

  it('FEAT-ENTREGAS-007 BR-003: calcula límites de días calendario en zona America/Argentina/Buenos_Aires (UTC-3) y mantiene Pendiente sin límite de antigüedad', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-br03-out7', id: 'V-BR03-1', fecha: '2026-12-14' }),
      buildSale({ uid: 'uid-br03-in7', id: 'V-BR03-2', fecha: '2026-12-15' }),
      buildSale({ uid: 'uid-br03-out1', id: 'V-BR03-3', fecha: '2026-12-20' }),
      buildSale({ uid: 'uid-br03-in1', id: 'V-BR03-4', fecha: '2026-12-21' }),
      buildSale({ uid: 'uid-br03-pend-old', id: 'V-BR03-5', fecha: '2026-10-22' }),
      buildSale({ uid: 'uid-br03-pend-patched', id: 'V-BR03-6', fecha: '2026-10-22' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    // 2026-12-15T02:30:00Z = 2026-12-14 23:30 ART -> 7 días calendario antes de 2026-12-21 -> excluido con dias=7
    reloj = Date.parse('2026-12-15T02:30:00.000Z');
    await patchRepartoVenta(
      'uid-br03-out7',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );

    // 2026-12-15T03:15:00Z = 2026-12-15 00:15 ART -> 6 días calendario antes de 2026-12-21 -> incluido con dias=7
    reloj = Date.parse('2026-12-15T03:15:00.000Z');
    await patchRepartoVenta('uid-br03-in7', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    // 2026-12-21T02:59:59Z = 2026-12-20 23:59:59 ART -> 1 día calendario antes -> excluido con dias=1
    reloj = Date.parse('2026-12-21T02:59:59.000Z');
    await patchRepartoVenta(
      'uid-br03-out1',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );

    // 2026-12-21T03:00:01Z = 2026-12-21 00:00:01 ART -> mismo día calendario (hoy) -> incluido con dias=1
    reloj = Date.parse('2026-12-21T03:00:01.000Z');
    await patchRepartoVenta('uid-br03-in1', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    // Pendiente actualizada hace 60 días (también debe aparecer siempre sin límite)
    reloj = daysAgoNoonArt(60);
    await patchRepartoVenta(
      'uid-br03-pend-patched',
      { estadoEntrega: 'Pendiente', observaciones: 'Reagendado hace 60d' },
      repartoClient.fetchImpl
    );

    // Volver al reloj actual: 2026-12-21 12:00 ART
    reloj = HOY_MS;

    const list1 = await fetchRepartoVentas(repartoClient.fetchImpl, 1);
    expect(list1.map((s) => s.uid)).toEqual(['uid-br03-pend-old', 'uid-br03-pend-patched', 'uid-br03-in1']);

    const list7 = await fetchRepartoVentas(repartoClient.fetchImpl, 7);
    expect(list7.map((s) => s.uid)).toEqual([
      'uid-br03-pend-old',
      'uid-br03-pend-patched',
      'uid-br03-in1',
      'uid-br03-out1',
      'uid-br03-in7',
    ]);

    const list8 = await fetchRepartoVentas(repartoClient.fetchImpl, 8);
    expect(list8.map((s) => s.uid)).toContain('uid-br03-out7');
  });

  it('FEAT-ENTREGAS-007 BR-004: ordena entregas cerradas (Entregado y Rechazado/Cancelado) por entregaActualizadaEn descendente sin exponer campos comerciales', async () => {
    await syncSalesOnServer([
      {
        ...buildSale({ uid: 'uid-br04-c1', id: 'V-BR04-1', fecha: '2026-12-18', montoTotal: 99999 }),
        total: 99999,
        saldo: 50000,
        descuento: 15,
        pagos: [
          { id: 'pay-1', fecha: '2026-12-18', monto: 49999, medio: 'Efectivo', registradoEn: '2026-12-18T12:00:00Z' },
        ],
      },
      {
        ...buildSale({ uid: 'uid-br04-c2', id: 'V-BR04-2', fecha: '2026-12-19', montoTotal: 88888 }),
        total: 88888,
        saldo: 0,
        descuento: 5,
      },
      {
        ...buildSale({ uid: 'uid-br04-c3', id: 'V-BR04-3', fecha: '2026-12-20', montoTotal: 77777 }),
        total: 77777,
        saldo: 77777,
        descuento: 0,
      },
      buildSale({ uid: 'uid-br04-pend', id: 'V-BR04-P', fecha: '2026-12-21', montoTotal: 66666 }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = Date.parse('2026-12-18T14:00:00.000Z');
    await patchRepartoVenta(
      'uid-br04-c1',
      { estadoEntrega: 'Entregado', observaciones: 'Primera' },
      repartoClient.fetchImpl
    );

    reloj = Date.parse('2026-12-19T16:00:00.000Z');
    await patchRepartoVenta(
      'uid-br04-c2',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Segunda (rechazada)' },
      repartoClient.fetchImpl
    );

    reloj = Date.parse('2026-12-20T18:00:00.000Z');
    await patchRepartoVenta(
      'uid-br04-c3',
      { estadoEntrega: 'Entregado', observaciones: 'Tercera (más reciente)' },
      repartoClient.fetchImpl
    );

    reloj = HOY_MS;
    const list = await fetchRepartoVentas(repartoClient.fetchImpl, 30);

    expect(list.map((s) => s.uid)).toEqual(['uid-br04-pend', 'uid-br04-c3', 'uid-br04-c2', 'uid-br04-c1']);

    const closedTimestamps = list.slice(1).map((s) => Date.parse(s.entregaActualizadaEn ?? ''));
    expect(closedTimestamps[0]).toBeGreaterThan(closedTimestamps[1]!);
    expect(closedTimestamps[1]).toBeGreaterThan(closedTimestamps[2]!);

    const forbiddenKeys = ['montoTotal', 'precioUnitario', 'subtotal', 'total', 'pagos', 'saldo', 'descuento'];
    for (const item of list) {
      const record = item as unknown as Record<string, unknown>;
      for (const key of forbiddenKeys) {
        expect(record[key]).toBeUndefined();
        expect(key in record).toBe(false);
      }
      for (const product of item.productos ?? []) {
        const prodRecord = product as unknown as Record<string, unknown>;
        for (const key of forbiddenKeys) {
          expect(prodRecord[key]).toBeUndefined();
          expect(key in prodRecord).toBe(false);
        }
      }
    }
  });

  it('FEAT-ENTREGAS-007 BR-005: constantes por defecto (7 días), opciones previstas, persistencia en localStorage, URL en fetchRepartoVentas y selector accesible en RepartoContent', async () => {
    expect(DEFAULT_REPARTO_HISTORY_DAYS).toBe(7);
    expect(REPARTO_HISTORY_OPTIONS.map((o) => o.value)).toEqual([1, 7, 15, 30, 60, 90, 'todos']);
    expect(REPARTO_HISTORY_OPTIONS.map((o) => o.label)).toEqual([
      'Solo hoy',
      'Últimos 7 días',
      'Últimos 15 días',
      'Últimos 30 días',
      'Últimos 60 días',
      'Últimos 90 días',
      'Todas',
    ]);

    const storage = createMemoryStorage();
    for (const value of [1, 15, 30, 'todos'] as RepartoHistoryDays[]) {
      saveRepartoHistoryDays(value, storage);
      expect(storage.store.get(REPARTO_HISTORY_STORAGE_KEY)).toBe(String(value));
      expect(loadRepartoHistoryDays(storage)).toBe(value);
    }

    const repartoClient = await loginAs('reparto1');
    repartoClient.clearRequests();
    await fetchRepartoVentas(repartoClient.fetchImpl, 30);
    await fetchRepartoVentas(repartoClient.fetchImpl, 'todos');
    expect(repartoClient.requests.map((r) => r.rawUrl)).toEqual([
      '/api/reparto/ventas?dias=30',
      '/api/reparto/ventas?dias=todos',
    ]);

    const html = renderReparto({
      sales: [],
      historyDays: 30,
      onHistoryDaysChange: NOOP,
    });
    expect(html).toContain('<label for="reparto-history-days"');
    expect(html).toContain('id="reparto-history-days"');
    expect(html).toContain('data-testid="reparto-history-days"');
    for (const opt of REPARTO_HISTORY_OPTIONS) {
      expect(html).toContain(`value="${String(opt.value)}"`);
      expect(html).toContain(opt.label);
    }
    expect(html).toMatch(/<option[^>]*value="30"[^>]*selected=""[^>]*>Últimos 30 días<\/option>/);
  });
});

// ---------------------------------------------------------------------------
// Acceptance Criteria (AC-001..AC-006)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-007 Acceptance Criteria', () => {
  it('FEAT-ENTREGAS-007 AC-001: "Transporte propio a planta Andreani" con "Pendiente de ingreso" aparece como Pendiente en /api/reparto/ventas y "Andreani" estándar con "Pendiente de ingreso" no aparece', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac01-planta',
        id: 'V-AC01-P',
        fecha: '2026-12-21',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente de ingreso',
      }),
      buildSale({
        uid: 'uid-ac01-andreani',
        id: 'V-AC01-A',
        fecha: '2026-12-21',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente de ingreso',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const list = await fetchRepartoVentas(repartoClient.fetchImpl);

    expect(list.map((s) => s.uid)).toEqual(['uid-ac01-planta']);
    expect(list[0]?.estadoEntrega).toBe('Pendiente');
  });

  it('FEAT-ENTREGAS-007 AC-002: entregas marcadas Entregado hace 0, 4, 6 y 10 días -> ?dias=7 incluye 0/4/6 y excluye 10; ?dias=15 y ?dias=todos incluyen también la de 10 días', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-ac02-0d', id: 'V-AC02-0', fecha: '2026-12-21' }),
      buildSale({ uid: 'uid-ac02-4d', id: 'V-AC02-4', fecha: '2026-12-17' }),
      buildSale({ uid: 'uid-ac02-6d', id: 'V-AC02-6', fecha: '2026-12-15' }),
      buildSale({ uid: 'uid-ac02-10d', id: 'V-AC02-10', fecha: '2026-12-11' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    for (const [uid, days] of [
      ['uid-ac02-10d', 10],
      ['uid-ac02-6d', 6],
      ['uid-ac02-4d', 4],
      ['uid-ac02-0d', 0],
    ] as const) {
      reloj = daysAgoNoonArt(days);
      await patchRepartoVenta(uid, { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);
    }

    reloj = HOY_MS;

    const list7 = await fetchRepartoVentas(repartoClient.fetchImpl, 7);
    expect(list7.map((s) => s.uid)).toEqual(['uid-ac02-0d', 'uid-ac02-4d', 'uid-ac02-6d']);

    const list15 = await fetchRepartoVentas(repartoClient.fetchImpl, 15);
    expect(list15.map((s) => s.uid)).toEqual(['uid-ac02-0d', 'uid-ac02-4d', 'uid-ac02-6d', 'uid-ac02-10d']);

    const listTodos = await fetchRepartoVentas(repartoClient.fetchImpl, 'todos');
    expect(listTodos.map((s) => s.uid)).toEqual(['uid-ac02-0d', 'uid-ac02-4d', 'uid-ac02-6d', 'uid-ac02-10d']);
  });

  it('FEAT-ENTREGAS-007 AC-003: sin dias mantiene dias=1 excluyendo cerradas de hace 1 y 5 días; ?dias=0, -2, abc y 400 responden HTTP 400', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-ac03-1d', id: 'V-AC03-1', fecha: '2026-12-20' }),
      buildSale({ uid: 'uid-ac03-5d', id: 'V-AC03-5', fecha: '2026-12-16' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = daysAgoNoonArt(5);
    await patchRepartoVenta('uid-ac03-5d', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = daysAgoNoonArt(1);
    await patchRepartoVenta('uid-ac03-1d', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = HOY_MS;

    const defaultList = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(defaultList).toEqual([]);

    for (const invalidQuery of ['?dias=0', '?dias=-2', '?dias=abc', '?dias=400']) {
      const res = await repartoClient.fetchImpl(`/api/reparto/ventas${invalidQuery}`);
      expect(res.status).toBe(400);
    }
  });

  it('FEAT-ENTREGAS-007 AC-004: múltiples entregas marcadas Entregado en fechas distintas dentro de 30 días se devuelven y renderizan debajo de las pendientes de más reciente a más antigua', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-ac04-e1', id: 'V-AC04-OLD', fecha: '2026-12-01' }),
      buildSale({ uid: 'uid-ac04-e2', id: 'V-AC04-MID', fecha: '2026-12-10' }),
      buildSale({ uid: 'uid-ac04-e3', id: 'V-AC04-NEW', fecha: '2026-12-20' }),
      buildSale({ uid: 'uid-ac04-pend', id: 'V-AC04-PEND', fecha: '2026-12-21' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = daysAgoNoonArt(20);
    await patchRepartoVenta('uid-ac04-e1', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = daysAgoNoonArt(11);
    await patchRepartoVenta('uid-ac04-e2', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = daysAgoNoonArt(1);
    await patchRepartoVenta('uid-ac04-e3', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = HOY_MS;
    const list = await fetchRepartoVentas(repartoClient.fetchImpl, 30);
    expect(list.map((s) => s.uid)).toEqual(['uid-ac04-pend', 'uid-ac04-e3', 'uid-ac04-e2', 'uid-ac04-e1']);

    const html = renderReparto({ sales: list, historyDays: 30, onHistoryDaysChange: NOOP });
    const mobileBlock = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopBlock = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobileBlock, desktopBlock]) {
      const idxPend = block.indexOf('V-AC04-PEND');
      const idxNew = block.indexOf('V-AC04-NEW');
      const idxMid = block.indexOf('V-AC04-MID');
      const idxOld = block.indexOf('V-AC04-OLD');
      expect(idxPend).toBeGreaterThan(-1);
      expect(idxNew).toBeGreaterThan(idxPend);
      expect(idxMid).toBeGreaterThan(idxNew);
      expect(idxOld).toBeGreaterThan(idxMid);
    }
  });

  it('FEAT-ENTREGAS-007 AC-005: con una venta Pendiente de hace 20 días y una Entregado de hace 20 días, ?dias=7 incluye la Pendiente y excluye la Entregado', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-ac05-pend', id: 'V-AC05-P', fecha: '2026-12-01', estadoEnvio: 'Pendiente' }),
      buildSale({ uid: 'uid-ac05-ent', id: 'V-AC05-E', fecha: '2026-12-01', estadoEnvio: 'Pendiente' }),
    ]);

    const repartoClient = await loginAs('reparto1');

    reloj = daysAgoNoonArt(20);
    await patchRepartoVenta('uid-ac05-ent', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    reloj = HOY_MS;
    const list7 = await fetchRepartoVentas(repartoClient.fetchImpl, 7);
    expect(list7.map((s) => s.uid)).toEqual(['uid-ac05-pend']);
    expect(list7[0]?.estadoEntrega).toBe('Pendiente');
  });

  it('FEAT-ENTREGAS-007 AC-006: sin preferencia previa en localStorage selecciona "Últimos 7 días", muestra las opciones previstas y al cambiar persiste y consulta el parámetro dias correspondiente', async () => {
    const storage = createMemoryStorage();
    const initialDays = loadRepartoHistoryDays(storage);
    expect(initialDays).toBe(7);

    const initialHtml = renderReparto({
      sales: [],
      historyDays: initialDays,
      onHistoryDaysChange: NOOP,
    });
    expect(initialHtml).toMatch(/<option[^>]*value="7"[^>]*selected=""[^>]*>Últimos 7 días<\/option>/);
    for (const option of REPARTO_HISTORY_OPTIONS) {
      expect(initialHtml).toContain(`<option value="${String(option.value)}"`);
      expect(initialHtml).toContain(option.label);
    }

    // Cambio de preferencia a 60 días -> persiste en localStorage y consulta ?dias=60
    const nextDays: RepartoHistoryDays = 60;
    saveRepartoHistoryDays(nextDays, storage);
    expect(loadRepartoHistoryDays(storage)).toBe(60);

    const repartoClient = await loginAs('reparto1');
    repartoClient.clearRequests();
    await fetchRepartoVentas(repartoClient.fetchImpl, loadRepartoHistoryDays(storage));
    expect(repartoClient.requests[0]?.rawUrl).toBe('/api/reparto/ventas?dias=60');
  });
});
