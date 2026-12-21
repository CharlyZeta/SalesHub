/**
 * FEAT-ENTREGAS-006: Orden y diseño por estado en /reparto y sincronización de vuelta
 * de entregas a toda la app (/vista-entregas y planilla principal `/`).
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
import { crearCredencial, createVentasService } from '../../server-ventas.js';
import type { Sale, UserRole } from '../types';
import {
  fetchRepartoVentas,
  fetchVentasPorMes,
  loginServer,
  patchRepartoVenta,
  type RepartoSale,
} from '../services/entregasApi';
import {
  applyServerDeliveryUpdates,
  connectVentasServer,
  fetchServerDeliveryUpdates,
  loadVentasSyncState,
  mapDeliveryStatusToShippingStatus,
  reenterVentasServer,
  syncVentasWithServer,
  type ServerDeliveryUpdate,
  type StorageLike,
} from '../services/ventasSyncService';
import { resetServerSessionPauseForTests } from '../services/serverSessionPause';
import {
  formatDeliveryDateOnly,
  formatRepartoProductSummary,
  projectRepartoDisplayItem,
  sortRepartoDisplayItems,
} from '../components/entregas/entregasHelpers';
import { RepartoContent, type RepartoContentProps } from '../components/entregas/RepartoView';
import { VistaEntregasContent, type VistaEntregasContentProps } from '../components/entregas/VistaEntregasView';

const PASSWORD = 'clave-prueba-feat006';
// 2026-12-19 12:00:00 ART (UTC-3)
const HOY_MS = Date.parse('2026-12-19T15:00:00.000Z');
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

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { store: Map<string, string> } {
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
      },
    ],
    montoTotal: overrides.montoTotal ?? 40000,
    numeroFactura: overrides.numeroFactura ?? '0001-00002001',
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
      onToggleExpand={overrides.onToggleExpand ?? NOOP}
      onDraftChange={overrides.onDraftChange ?? NOOP}
      onSaveSale={overrides.onSaveSale ?? NOOP}
      onRetryQueue={overrides.onRetryQueue ?? NOOP}
      onCorrectRejected={overrides.onCorrectRejected ?? NOOP}
      onDiscardRejected={overrides.onDiscardRejected ?? NOOP}
    />
  );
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
      statusFilter={overrides.statusFilter}
      onStatusFilterChange={overrides.onStatusFilterChange ?? NOOP}
      onMonthChange={overrides.onMonthChange ?? NOOP}
      onPrevMonth={overrides.onPrevMonth ?? NOOP}
      onNextMonth={overrides.onNextMonth ?? NOOP}
      onSearchQueryChange={overrides.onSearchQueryChange ?? NOOP}
      onSearchSubmit={overrides.onSearchSubmit ?? NOOP}
      onClearSearch={overrides.onClearSearch ?? NOOP}
      onRefresh={overrides.onRefresh ?? NOOP}
      refreshing={overrides.refreshing ?? false}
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
  resetServerSessionPauseForTests();
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat006-'));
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
// Main Flow (integración punta a punta: sync -> /reparto -> GET entregas -> app + /vista-entregas)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-006 Main Flow', () => {
  it('FEAT-ENTREGAS-006 Main Flow: sincroniza ventas, marca entregas en /reparto, renderiza orden/colores/colapsables, consulta GET /api/ventas/entregas, actualiza SalesHub y refleja cambios con botón Actualizar en /vista-entregas', async () => {
    const localSales: Array<Sale & { uid: string }> = [
      buildSale({
        uid: 'uid-main-ent',
        id: 'V-M02',
        fecha: '2026-12-19',
        clienteNombre: 'Lucía',
        clienteApellido: 'Fernández',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        productos: [
          {
            id: 'p1',
            nombre: 'Taladro Inalámbrico',
            sku: 'SKU-T1',
            cantidad: 1,
            precioUnitario: 30000,
            subtotal: 30000,
          },
          { id: 'p2', nombre: 'Set Mechas', sku: 'SKU-M1', cantidad: 1, precioUnitario: 10000, subtotal: 10000 },
        ],
        montoTotal: 40000,
      }),
      buildSale({
        uid: 'uid-main-rech',
        id: 'V-M03',
        fecha: '2026-12-19',
        clienteNombre: 'Diego',
        clienteApellido: 'Sosa',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        productos: [
          { id: 'p3', nombre: 'Sierra Circular', sku: 'SKU-SC1', cantidad: 1, precioUnitario: 55000, subtotal: 55000 },
        ],
        montoTotal: 55000,
      }),
      buildSale({
        uid: 'uid-main-pend',
        id: 'V-M01',
        fecha: '2026-12-19',
        clienteNombre: 'Clara',
        clienteApellido: 'Méndez',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        productos: [
          { id: 'p4', nombre: 'Lijadora Orbital', sku: 'SKU-LO1', cantidad: 1, precioUnitario: 28000, subtotal: 28000 },
        ],
        montoTotal: 28000,
      }),
    ];

    // 1. Subir ventas desde la app principal al servidor
    await syncSalesOnServer(localSales);

    // 2. El repartidor marca una como Entregado y otra como Rechazado/Cancelado
    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-main-ent',
      { estadoEntrega: 'Entregado', observaciones: 'Dejado en portería' },
      repartoClient.fetchImpl
    );
    reloj += 5_000;
    await patchRepartoVenta(
      'uid-main-rech',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Domicilio cerrado' },
      repartoClient.fetchImpl
    );

    // 3. Renderizar /reparto en estado inicial y verificar orden, fondos y filas colapsadas
    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoList).toHaveLength(3);

    const collapsedHtml = renderReparto({ sales: repartoList });
    const mobileBlock = extractBetweenMarkers(
      collapsedHtml,
      'data-testid="reparto-cards"',
      'data-testid="reparto-table"'
    );
    const desktopBlock = extractBetweenMarkers(collapsedHtml, 'data-testid="reparto-table"');

    for (const block of [mobileBlock, desktopBlock]) {
      const idxPend = block.indexOf('V-M01');
      const idxEnt = block.indexOf('V-M02');
      const idxRech = block.indexOf('V-M03');
      expect(idxPend).toBeGreaterThan(-1);
      expect(idxEnt).toBeGreaterThan(idxPend);
      expect(idxRech).toBeGreaterThan(idxEnt);

      expect(block).toContain('bg-orange-50');
      expect(block).toContain('bg-emerald-50');
      expect(block).toContain('bg-red-50');
      expect(block).toContain('data-delivery-state="Pendiente"');
      expect(block).toContain('data-delivery-state="Entregado" data-collapsed="true"');
      expect(block).toContain('data-delivery-state="Rechazado/Cancelado" data-collapsed="true"');
      expect(block).toContain('Varios');
      expect(block).toContain('Sierra Circular');
      expect(block).toContain('19/12/2026');
    }

    // 4. Al expandir una fila colapsada, muestra detalle completo y controles de edición
    const expandedHtml = renderReparto({
      sales: repartoList,
      expandedUids: { 'uid-main-ent': true },
    });
    expect(expandedHtml).toContain('data-delivery-state="Entregado" data-collapsed="false"');
    expect(expandedHtml).toContain('Dejado en portería');
    expect(expandedHtml).toContain('Taladro Inalámbrico');
    expect(expandedHtml).toContain('Set Mechas');
    expect(expandedHtml).toContain('id="card-status-uid-main-ent"');
    expect(expandedHtml).toContain('id="table-status-uid-main-ent"');

    // 5. La app principal consulta GET /api/ventas/entregas y aplica las marcas en local
    const storage = createMemoryStorage();
    const operadorClient = createCookieClient(baseUrl);
    const connected = await connectVentasServer('operador', PASSWORD, {
      fetchImpl: operadorClient.fetchImpl,
      storage,
    });
    expect(connected.ok).toBe(true);

    operadorClient.clearRequests();
    const pullResult = await fetchServerDeliveryUpdates({
      fetchImpl: operadorClient.fetchImpl,
      storage,
    });
    expect(pullResult.ok).toBe(true);
    expect(pullResult.updates.map((u) => u.uid).sort()).toEqual(['uid-main-ent', 'uid-main-rech']);
    expect(operadorClient.requests.some((r) => r.method === 'PUT' && r.rawUrl.includes('/api/ventas/sync'))).toBe(
      false
    );

    const { sales: mergedSales, changedCount } = applyServerDeliveryUpdates(localSales, pullResult.updates);
    expect(changedCount).toBe(2);

    const mergedEnt = mergedSales.find((s) => s.uid === 'uid-main-ent');
    const mergedRech = mergedSales.find((s) => s.uid === 'uid-main-rech');
    const mergedPend = mergedSales.find((s) => s.uid === 'uid-main-pend');

    expect(mergedEnt?.estadoEnvio).toBe('Entregado');
    expect(mergedEnt?.estadoEntrega).toBe('Entregado');
    expect(mergedEnt?.observaciones).toBe('Dejado en portería');
    expect(mergedEnt?.entregaPor).toBe('reparto1');

    expect(mergedRech?.estadoEnvio).toBe('No entregado');
    expect(mergedRech?.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(mergedRech?.observaciones).toBe('Domicilio cerrado');

    expect(mergedPend?.estadoEnvio).toBe('Pendiente');

    // 6. /vista-entregas muestra botón "Actualizar" y los estados actualizados en solo lectura
    const vistaSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const vistaHtml = renderVistaEntregas({ sales: vistaSales, selectedMonth: '2026-12' });
    expect(vistaHtml).toContain('data-testid="vista-entregas-refresh"');
    expect(vistaHtml).toContain('Actualizar');
    expect(vistaHtml).toContain('Entregado');
    expect(vistaHtml).toContain('Rechazado/Cancelado');
    expect(vistaHtml).toContain('Pendiente');
    expect(vistaHtml).not.toContain('<select');
  });
});

// ---------------------------------------------------------------------------
// Alternative Flows (AF-01..AF-05)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-006 Alternative Flows', () => {
  it('FEAT-ENTREGAS-006 AF-01: "Transporte propio a planta Andreani" marcada "Entregado" en /reparto mapea a estadoEnvio "Enviado" en SalesHub y no pisa un avance posterior de Andreani a "Entregado" si entregaActualizadaEn no cambió', async () => {
    const hybridSale = buildSale({
      uid: 'uid-af01-planta',
      id: 'V-AF01',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio a planta Andreani',
      numeroSeguimiento: 'AND-9001',
      estadoEnvio: 'Pendiente',
    });

    await syncSalesOnServer([hybridSale]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-af01-planta',
      { estadoEntrega: 'Entregado', observaciones: 'Despachado en planta Andreani' },
      repartoClient.fetchImpl
    );

    const storage = createMemoryStorage();
    const adminClient = createCookieClient(baseUrl);
    await connectVentasServer('admin', PASSWORD, { fetchImpl: adminClient.fetchImpl, storage });

    const pull = await fetchServerDeliveryUpdates({ fetchImpl: adminClient.fetchImpl, storage });
    expect(pull.ok).toBe(true);
    expect(pull.updates).toHaveLength(1);

    const firstApply = applyServerDeliveryUpdates([hybridSale], pull.updates);
    expect(firstApply.changedCount).toBe(1);
    expect(firstApply.sales[0]?.estadoEnvio).toBe('Enviado');
    expect(firstApply.sales[0]?.estadoEnvio).not.toBe('Entregado');
    expect(firstApply.sales[0]?.estadoEntrega).toBe('Entregado');
    expect(firstApply.sales[0]?.entregaActualizadaEn).toBe(pull.updates[0]?.entregaActualizadaEn);

    // Inferred Assumption: luego el seguimiento de Andreani avanza la venta local a "Entregado"
    // mientras entregaActualizadaEn en el servidor sigue igual -> re-aplicar no debe retroceder a "Enviado".
    const advancedByAndreani: Sale[] = [
      {
        ...firstApply.sales[0]!,
        estadoEnvio: 'Entregado',
      },
    ];

    const secondApply = applyServerDeliveryUpdates(advancedByAndreani, pull.updates);
    expect(secondApply.changedCount).toBe(0);
    expect(secondApply.sales).toBe(advancedByAndreani);
    expect(secondApply.sales[0]?.estadoEnvio).toBe('Entregado');
  });

  it('FEAT-ENTREGAS-006 AF-02: venta marcada "Rechazado/Cancelado" con observaciones en /reparto actualiza estadoEnvio a "No entregado" y conserva las observaciones en SalesHub', async () => {
    const localSale = buildSale({
      uid: 'uid-af02-rech',
      id: 'V-AF02',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });

    await syncSalesOnServer([localSale]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-af02-rech',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Cliente rechazó por horario' },
      repartoClient.fetchImpl
    );

    const storage = createMemoryStorage();
    const operadorClient = createCookieClient(baseUrl);
    await connectVentasServer('operador', PASSWORD, { fetchImpl: operadorClient.fetchImpl, storage });

    const pull = await fetchServerDeliveryUpdates({ fetchImpl: operadorClient.fetchImpl, storage });
    expect(pull.ok).toBe(true);

    const { sales, changedCount } = applyServerDeliveryUpdates([localSale], pull.updates);
    expect(changedCount).toBe(1);
    expect(sales[0]?.estadoEnvio).toBe('No entregado');
    expect(sales[0]?.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(sales[0]?.observaciones).toBe('Cliente rechazó por horario');
    expect(sales[0]?.entregaPor).toBe('reparto1');
  });

  it('FEAT-ENTREGAS-006 AF-03: cuando el repartidor corrige de "Entregado" o "Rechazado/Cancelado" a "Pendiente", la venta vuelve al bloque naranja superior en /reparto y estadoEnvio vuelve a "Pendiente" en SalesHub', async () => {
    const saleA = buildSale({
      uid: 'uid-af03-a',
      id: 'V-AF03A',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });
    const saleB = buildSale({
      uid: 'uid-af03-b',
      id: 'V-AF03B',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });
    const saleStillDelivered = buildSale({
      uid: 'uid-af03-c',
      id: 'V-AF03C',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });

    await syncSalesOnServer([saleA, saleB, saleStillDelivered]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta('uid-af03-a', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);
    await patchRepartoVenta(
      'uid-af03-b',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'No había nadie' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-af03-c',
      { estadoEntrega: 'Entregado', observaciones: 'Recibió titular' },
      repartoClient.fetchImpl
    );

    const storage = createMemoryStorage();
    const adminClient = createCookieClient(baseUrl);
    await connectVentasServer('admin', PASSWORD, { fetchImpl: adminClient.fetchImpl, storage });

    const firstPull = await fetchServerDeliveryUpdates({ fetchImpl: adminClient.fetchImpl, storage });
    const afterFirst = applyServerDeliveryUpdates([saleA, saleB, saleStillDelivered], firstPull.updates).sales;
    expect(afterFirst.find((s) => s.uid === 'uid-af03-a')?.estadoEnvio).toBe('Entregado');
    expect(afterFirst.find((s) => s.uid === 'uid-af03-b')?.estadoEnvio).toBe('No entregado');

    // El repartidor corrige ambas de vuelta a Pendiente
    reloj += 60_000;
    await patchRepartoVenta('uid-af03-a', { estadoEntrega: 'Pendiente', observaciones: '' }, repartoClient.fetchImpl);
    await patchRepartoVenta('uid-af03-b', { estadoEntrega: 'Pendiente', observaciones: '' }, repartoClient.fetchImpl);

    const repartoAfterCorrection = await fetchRepartoVentas(repartoClient.fetchImpl);
    const html = renderReparto({ sales: repartoAfterCorrection });
    const mobileBlock = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopBlock = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobileBlock, desktopBlock]) {
      const idxA = block.indexOf('V-AF03A');
      const idxB = block.indexOf('V-AF03B');
      const idxC = block.indexOf('V-AF03C');
      expect(idxA).toBeGreaterThan(-1);
      expect(idxB).toBeGreaterThan(-1);
      expect(idxC).toBeGreaterThan(idxA);
      expect(idxC).toBeGreaterThan(idxB);
      expect(block).toContain('bg-orange-50');
    }

    const secondPull = await fetchServerDeliveryUpdates({ fetchImpl: adminClient.fetchImpl, storage });
    const afterCorrection = applyServerDeliveryUpdates(afterFirst, secondPull.updates);
    expect(afterCorrection.changedCount).toBe(2);
    expect(afterCorrection.sales.find((s) => s.uid === 'uid-af03-a')?.estadoEnvio).toBe('Pendiente');
    expect(afterCorrection.sales.find((s) => s.uid === 'uid-af03-a')?.estadoEntrega).toBe('Pendiente');
    expect(afterCorrection.sales.find((s) => s.uid === 'uid-af03-b')?.estadoEnvio).toBe('Pendiente');
    expect(afterCorrection.sales.find((s) => s.uid === 'uid-af03-b')?.estadoEntrega).toBe('Pendiente');
    expect(afterCorrection.sales.find((s) => s.uid === 'uid-af03-c')?.estadoEnvio).toBe('Entregado');
  });

  it('FEAT-ENTREGAS-006 AF-04: formatRepartoProductSummary devuelve "Sin productos" con 0, nombre recortado con 1 y "Varios" con más de 1 producto', () => {
    expect(formatRepartoProductSummary([])).toBe('Sin productos');
    expect(formatRepartoProductSummary([{ nombre: '  Compresor 50L  ' }])).toBe('Compresor 50L');
    expect(formatRepartoProductSummary([{ nombre: 'Taladro' }, { nombre: 'Amoladora' }])).toBe('Varios');
    expect(formatRepartoProductSummary([{ nombre: 'Prod A' }, { nombre: 'Prod B' }, { nombre: 'Prod C' }])).toBe(
      'Varios'
    );

    const zeroSale: RepartoSale = {
      uid: 'uid-af04-zero',
      id: 'V-AF04-0',
      fecha: '2026-12-19',
      clienteNombre: 'Ana',
      clienteApellido: 'Cero',
      productos: [],
      estadoEntrega: 'Entregado',
      entregaActualizadaEn: '2026-12-19T15:00:00.000Z',
    };
    expect(projectRepartoDisplayItem(zeroSale).productoResumen).toBe('Sin productos');
    const html = renderReparto({ sales: [zeroSale] });
    expect(html).toContain('Sin productos');
  });

  it('FEAT-ENTREGAS-006 AF-05: fetchServerDeliveryUpdates degrada limpiamente ante fallo de red ("pendiente") y 401 ("requiere ingreso") sin lanzar error ni alterar ventas locales, aplicando cambios al recuperar sesión', async () => {
    const localSale = buildSale({
      uid: 'uid-af05',
      id: 'V-AF05',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });
    await syncSalesOnServer([localSale]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta('uid-af05', { estadoEntrega: 'Entregado', observaciones: 'OK' }, repartoClient.fetchImpl);

    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);
    await connectVentasServer('operador', PASSWORD, { fetchImpl: client.fetchImpl, storage });

    // Caso 1: Fallo de red -> status 'pendiente', pendingSync true, sin throw
    const networkFailResult = await fetchServerDeliveryUpdates({
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
      storage,
    });
    expect(networkFailResult.ok).toBe(false);
    expect(networkFailResult.status).toBe('pendiente');
    expect(networkFailResult.state.pendingSync).toBe(true);
    expect(networkFailResult.updates).toEqual([]);
    expect(localSale.estadoEnvio).toBe('Pendiente');

    // Caso 2: Sesión vencida (401 real del servidor) -> status 'requiere ingreso', sessionRequired true
    client.clearCookie();
    const unauthorizedResult = await fetchServerDeliveryUpdates({
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(unauthorizedResult.ok).toBe(false);
    expect(unauthorizedResult.statusCode).toBe(401);
    expect(unauthorizedResult.status).toBe('requiere ingreso');
    expect(unauthorizedResult.state.sessionRequired).toBe(true);
    expect(unauthorizedResult.updates).toEqual([]);
    expect(localSale.estadoEnvio).toBe('Pendiente');

    // Caso 3: Al reingresar sesión, aplica los cambios pendientes limpiamente
    const reentered = await reenterVentasServer('operador', PASSWORD, {
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(reentered.ok).toBe(true);
    expect(loadVentasSyncState(storage).sessionRequired).toBe(false);

    const recovered = await fetchServerDeliveryUpdates({
      fetchImpl: client.fetchImpl,
      storage,
    });
    expect(recovered.ok).toBe(true);
    const { sales: updatedSales, changedCount } = applyServerDeliveryUpdates([localSale], recovered.updates);
    expect(changedCount).toBe(1);
    expect(updatedSales[0]?.estadoEnvio).toBe('Entregado');
  });
});

// ---------------------------------------------------------------------------
// Business Rules (BR-001..BR-007)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-006 Business Rules', () => {
  it('FEAT-ENTREGAS-006 BR-001: sortRepartoDisplayItems agrupa estrictamente Pendiente -> Entregado -> Rechazado/Cancelado preservando el orden estable dentro de cada bloque', () => {
    const input = [
      { id: 'R-1', estadoEntrega: 'Rechazado/Cancelado' as const },
      { id: 'E-1', estadoEntrega: 'Entregado' as const },
      { id: 'P-1', estadoEntrega: 'Pendiente' as const },
      { id: 'R-2', estadoEntrega: 'Rechazado/Cancelado' as const },
      { id: 'P-2', estadoEntrega: 'Pendiente' as const },
      { id: 'E-2', estadoEntrega: 'Entregado' as const },
    ];
    const snapshot = input.map((i) => i.id);

    const sorted = sortRepartoDisplayItems(input);
    expect(sorted.map((i) => i.id)).toEqual(['P-1', 'P-2', 'E-1', 'E-2', 'R-1', 'R-2']);
    // No muta el arreglo original
    expect(input.map((i) => i.id)).toEqual(snapshot);
  });

  it('FEAT-ENTREGAS-006 BR-002: RepartoContent renderiza Pendiente desplegada con bg-orange-50, Entregado colapsada con bg-emerald-50 y Rechazado/Cancelado al final colapsada con bg-red-50 legible en móvil y escritorio', () => {
    const sales: RepartoSale[] = [
      {
        uid: 'uid-br02-rech',
        id: 'V-BR02-R',
        fecha: '2026-12-19',
        clienteNombre: 'Raúl',
        clienteApellido: 'Rechazo',
        productos: [{ id: 'p1', nombre: 'Bomba de Agua', sku: 'BA1', cantidad: 1 }],
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'Dirección incorrecta',
        entregaActualizadaEn: '2026-12-19T16:00:00.000Z',
      },
      {
        uid: 'uid-br02-ent',
        id: 'V-BR02-E',
        fecha: '2026-12-19',
        clienteNombre: 'Elena',
        clienteApellido: 'Entrega',
        productos: [{ id: 'p2', nombre: 'Soldadora Inverter', sku: 'SI1', cantidad: 1 }],
        estadoEntrega: 'Entregado',
        entregaActualizadaEn: '2026-12-19T15:00:00.000Z',
      },
      {
        uid: 'uid-br02-pend',
        id: 'V-BR02-P',
        fecha: '2026-12-19',
        clienteNombre: 'Pedro',
        clienteApellido: 'Pendiente',
        clienteDireccion: 'Calle Falsa 123',
        productos: [{ id: 'p3', nombre: 'Nivel Láser', sku: 'NL1', cantidad: 1 }],
        estadoEntrega: 'Pendiente',
      },
    ];

    const html = renderReparto({ sales });
    const mobileBlock = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopBlock = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobileBlock, desktopBlock]) {
      // Pendiente: naranja suave y desplegada con controles
      expect(block).toMatch(/data-delivery-state="Pendiente"[^>]*bg-orange-50/);
      expect(block).toContain('Calle Falsa 123');
      expect(block).toContain('<select');
      expect(block).toContain('Guardar');

      // Entregado: verde suave y colapsada por defecto
      expect(block).toMatch(/data-delivery-state="Entregado"\s+data-collapsed="true"[^>]*bg-emerald-50/);

      // Rechazado/Cancelado: al final, rojo claro legible y colapsada por defecto
      expect(block).toMatch(
        /data-delivery-state="Rechazado\/Cancelado"\s+data-collapsed="true"[^>]*bg-red-50[^>]*text-slate-900/
      );

      // Orden relativo: Pendiente < Entregado < Rechazado/Cancelado
      const posP = block.indexOf('V-BR02-P');
      const posE = block.indexOf('V-BR02-E');
      const posR = block.indexOf('V-BR02-R');
      expect(posP).toBeGreaterThan(-1);
      expect(posE).toBeGreaterThan(posP);
      expect(posR).toBeGreaterThan(posE);

      // Botones colapsables arrancan con aria-expanded="false"
      expect(block).toContain('aria-expanded="false"');
      expect(block).not.toContain('Dirección incorrecta');
    }
  });

  it('FEAT-ENTREGAS-006 BR-003: filas colapsadas muestran ícono a la izquierda, Nº de venta, cliente, producto (1 nombre o "Varios") y fecha DD/MM/YYYY en zona Buenos Aires sin hora ni ISO ni precios; al expandir muestran detalle y controles', () => {
    // 2026-12-20T02:30:00.000Z = 2026-12-19 23:30:00 ART (UTC-3)
    expect(formatDeliveryDateOnly('2026-12-20T02:30:00.000Z')).toBe('19/12/2026');
    // 2026-12-20T03:00:00.000Z = 2026-12-20 00:00:00 ART (UTC-3)
    expect(formatDeliveryDateOnly('2026-12-20T03:00:00.000Z')).toBe('20/12/2026');
    expect(formatDeliveryDateOnly('')).toBeNull();
    expect(formatDeliveryDateOnly(null)).toBeNull();
    expect(formatDeliveryDateOnly('fecha-invalida')).toBeNull();

    const singleProdSale = {
      uid: 'uid-br03-1',
      id: 'V-BR03-1',
      fecha: '2026-12-18',
      clienteNombre: 'Sofía',
      clienteApellido: 'Ríos',
      clienteDireccion: 'Av. Libertador 4444',
      clienteTelefono: '11-9988-7766',
      clienteDniCuit: '27-33444555-6',
      metodoEnvio: 'Transporte propio',
      metodoPago: 'Transferencia',
      tipoFactura: 'Factura A',
      numeroFactura: '0001-00009999',
      productos: [{ id: 'p1', nombre: 'Hidrolavadora Industrial', sku: 'HI-9', cantidad: 1 }],
      estadoEntrega: 'Entregado' as const,
      observaciones: 'Entregado a recepción',
      entregaActualizadaEn: '2026-12-20T02:30:00.000Z',
      // Campos comerciales infiltrados no deben renderizarse nunca
      montoTotal: 987654,
    } as unknown as RepartoSale;

    const multiProdSale: RepartoSale = {
      uid: 'uid-br03-2',
      id: 'V-BR03-2',
      fecha: '2026-12-18',
      clienteNombre: 'Tomás',
      clienteApellido: 'Vega',
      productos: [
        { id: 'p2', nombre: 'Martillo Demoledor', sku: 'MD-1', cantidad: 1 },
        { id: 'p3', nombre: 'Cincel Plano', sku: 'CP-2', cantidad: 2 },
      ],
      estadoEntrega: 'Rechazado/Cancelado',
      observaciones: 'Reprogramar lunes',
      entregaActualizadaEn: '2026-12-20T03:15:00.000Z',
    };

    // projectRepartoDisplayItem no expone el timestamp ISO crudo entregaActualizadaEn
    const projected = projectRepartoDisplayItem(singleProdSale);
    expect('entregaActualizadaEn' in projected).toBe(false);
    expect(projected.fechaEntrega).toBe('19/12/2026');
    expect(projected.productoResumen).toBe('Hidrolavadora Industrial');

    const collapsedHtml = renderReparto({ sales: [singleProdSale, multiProdSale] });
    const mobileCollapsed = extractBetweenMarkers(
      collapsedHtml,
      'data-testid="reparto-cards"',
      'data-testid="reparto-table"'
    );
    const desktopCollapsed = extractBetweenMarkers(collapsedHtml, 'data-testid="reparto-table"');

    for (const block of [mobileCollapsed, desktopCollapsed]) {
      // Ícono de estado a la izquierda (antes del Nº de venta)
      const iconEntIdx = block.indexOf('data-testid="reparto-status-icon-entregado"');
      const idEntIdx = block.indexOf('V-BR03-1');
      expect(iconEntIdx).toBeGreaterThan(-1);
      expect(idEntIdx).toBeGreaterThan(iconEntIdx);

      const iconRechIdx = block.indexOf('data-testid="reparto-status-icon-rechazado"');
      const idRechIdx = block.indexOf('V-BR03-2');
      expect(iconRechIdx).toBeGreaterThan(-1);
      expect(idRechIdx).toBeGreaterThan(iconRechIdx);

      // Datos visibles en el renglón colapsado
      expect(block).toContain('Sofía Ríos');
      expect(block).toContain('Hidrolavadora Industrial');
      expect(block).toContain('19/12/2026');
      expect(block).toContain('Tomás Vega');
      expect(block).toContain('Varios');
      expect(block).toContain('20/12/2026');

      // Sin hora, sin ISO crudo, sin precios ni controles de edición mientras está colapsado
      expect(block).not.toContain('23:30');
      expect(block).not.toContain('02:30');
      expect(block).not.toContain('00:15');
      expect(block).not.toContain('2026-12-20T02:30:00.000Z');
      expect(block).not.toContain('987654');
      expect(block).not.toContain('987.654');
      expect(block).not.toContain('<select');
      expect(block).not.toContain('<textarea');
    }

    // Al expandir uid-br03-1 muestra detalle completo y controles de edición
    const expandedHtml = renderReparto({
      sales: [singleProdSale, multiProdSale],
      expandedUids: { 'uid-br03-1': true },
    });
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('Av. Libertador 4444');
    expect(expandedHtml).toContain('11-9988-7766');
    expect(expandedHtml).toContain('27-33444555-6');
    expect(expandedHtml).toContain('Factura A 0001-00009999');
    expect(expandedHtml).toContain('Entregado a recepción');
    expect(expandedHtml).toContain('id="card-status-uid-br03-1"');
    expect(expandedHtml).toContain('id="table-status-uid-br03-1"');
    expect(expandedHtml).toContain('Guardar');
    expect(expandedHtml).not.toContain('987654');
  });

  it('FEAT-ENTREGAS-006 BR-004: GET /api/ventas/entregas devuelve 200 para ADMIN y OPERADOR solo con ventas no eliminadas que tienen entregaActualizadaEn, 401 sin sesión y 403 para REPARTO', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-br04-marked', id: 'V-01', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-br04-unmarked', id: 'V-02', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-br04-deleted', id: 'V-03', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
    ]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-br04-marked',
      { estadoEntrega: 'Entregado', observaciones: 'Firmado' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-br04-deleted',
      { estadoEntrega: 'Entregado', observaciones: 'Luego borrada' },
      repartoClient.fetchImpl
    );

    // Eliminar lógicamente uid-br04-deleted
    await syncSalesOnServer([{ uid: 'uid-br04-deleted', deleted: true }]);

    // Sin sesión -> 401
    const anonClient = createCookieClient(baseUrl);
    const anonRes = await anonClient.fetchImpl('/api/ventas/entregas', { method: 'GET' });
    expect(anonRes.status).toBe(401);

    // Rol REPARTO -> 403
    const repartoRes = await repartoClient.fetchImpl('/api/ventas/entregas', { method: 'GET' });
    expect(repartoRes.status).toBe(403);

    // Roles ADMIN y OPERADOR -> 200 solo con uid-br04-marked y campos compactos
    for (const usuario of ['admin', 'operador'] as const) {
      const client = await loginAs(usuario);
      const res = await client.fetchImpl('/api/ventas/entregas', { method: 'GET' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Array<Record<string, unknown>>;
      expect(body).toHaveLength(1);
      expect(body[0]).toMatchObject({
        uid: 'uid-br04-marked',
        estadoEntrega: 'Entregado',
        observaciones: 'Firmado',
        entregaPor: 'reparto1',
      });
      expect(typeof body[0]?.entregaActualizadaEn).toBe('string');
      // Solo campos compactos (sin montoTotal ni clienteNombre)
      expect(Object.keys(body[0] ?? {}).sort()).toEqual([
        'entregaActualizadaEn',
        'entregaPor',
        'estadoEntrega',
        'observaciones',
        'uid',
      ]);
    }
  });

  it('FEAT-ENTREGAS-006 BR-005: mapDeliveryStatusToShippingStatus y applyServerDeliveryUpdates mapean determinísticamente todos los estados, ignoran marcas más viejas y devuelven la referencia original si changedCount === 0', () => {
    expect(mapDeliveryStatusToShippingStatus('Entregado', 'Transporte propio')).toBe('Entregado');
    expect(mapDeliveryStatusToShippingStatus('Entregado', 'Transporte propio a planta Andreani')).toBe('Enviado');
    expect(mapDeliveryStatusToShippingStatus('Entregado', '  transporte PROPIO a PLANTA andreani  ')).toBe('Enviado');
    expect(mapDeliveryStatusToShippingStatus('Rechazado/Cancelado', 'Transporte propio')).toBe('No entregado');
    expect(mapDeliveryStatusToShippingStatus('Rechazado/Cancelado', 'Transporte propio a planta Andreani')).toBe(
      'No entregado'
    );
    expect(mapDeliveryStatusToShippingStatus('Pendiente', 'Transporte propio')).toBe('Pendiente');
    expect(mapDeliveryStatusToShippingStatus(undefined, 'Transporte propio')).toBeNull();

    const baseSales: Sale[] = [
      buildSale({
        uid: 'uid-br05-1',
        id: 'V-BR05-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        estadoEntrega: 'Entregado',
        observaciones: 'Nueva marca',
        entregaActualizadaEn: '2026-12-19T18:00:00.000Z',
        entregaPor: 'reparto1',
      }),
    ];

    // Marca más vieja -> ignorada, devuelve misma referencia y changedCount === 0
    const olderUpdate: ServerDeliveryUpdate[] = [
      {
        uid: 'uid-br05-1',
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'Marca vieja',
        entregaActualizadaEn: '2026-12-19T17:00:00.000Z',
        entregaPor: 'reparto1',
      },
    ];
    const skipped = applyServerDeliveryUpdates(baseSales, olderUpdate);
    expect(skipped.changedCount).toBe(0);
    expect(skipped.sales).toBe(baseSales);
    expect(skipped.sales[0]?.estadoEnvio).toBe('Entregado');
    expect(skipped.sales[0]?.observaciones).toBe('Nueva marca');

    // Marca idéntica -> devuelve misma referencia y changedCount === 0
    const sameUpdate: ServerDeliveryUpdate[] = [
      {
        uid: 'uid-br05-1',
        estadoEntrega: 'Entregado',
        observaciones: 'Nueva marca',
        entregaActualizadaEn: '2026-12-19T18:00:00.000Z',
        entregaPor: 'reparto1',
      },
    ];
    const unchanged = applyServerDeliveryUpdates(baseSales, sameUpdate);
    expect(unchanged.changedCount).toBe(0);
    expect(unchanged.sales).toBe(baseSales);

    // Lista de updates vacía -> misma referencia
    const emptyRes = applyServerDeliveryUpdates(baseSales, []);
    expect(emptyRes.changedCount).toBe(0);
    expect(emptyRes.sales).toBe(baseSales);
  });

  it('FEAT-ENTREGAS-006 BR-006: fetchServerDeliveryUpdates + applyServerDeliveryUpdates integran con servidor real sin disparar PUT /api/ventas/sync y useVentasSync escucha visibilitychange/focus y persiste en localStorage sin bucle de re-subida', async () => {
    const sale = buildSale({
      uid: 'uid-br06-1',
      id: 'V-BR06-1',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });

    const storage = createMemoryStorage();
    const operadorClient = createCookieClient(baseUrl);
    const conn = await connectVentasServer('operador', PASSWORD, { fetchImpl: operadorClient.fetchImpl, storage });
    expect(conn.ok).toBe(true);

    const syncRes = await syncVentasWithServer({
      sales: [sale],
      fetchImpl: operadorClient.fetchImpl,
      storage,
    });
    expect(syncRes.ok).toBe(true);

    // Repartidor marca entrega en el servidor
    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-br06-1',
      { estadoEntrega: 'Entregado', observaciones: 'Recibió vecino' },
      repartoClient.fetchImpl
    );

    // Pull desde la app principal: SOLO GET /api/ventas/entregas, CERO PUT /api/ventas/sync
    operadorClient.clearRequests();
    const pullRes = await fetchServerDeliveryUpdates({
      fetchImpl: operadorClient.fetchImpl,
      storage,
    });
    expect(pullRes.ok).toBe(true);
    expect(operadorClient.requests.map((r) => `${r.method} ${r.rawUrl}`)).toEqual(['GET /api/ventas/entregas']);

    const { sales: nextSales, changedCount } = applyServerDeliveryUpdates([sale], pullRes.updates);
    expect(changedCount).toBe(1);
    expect(nextSales[0]?.estadoEnvio).toBe('Entregado');
    expect(nextSales[0]?.observaciones).toBe('Recibió vecino');

    // Verificar cableado de visibilitychange, focus, pull post-sync y persistencia en localStorage en useVentasSync.ts
    const hookSource = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useVentasSync.ts'), 'utf-8');
    expect(hookSource).toContain("document.addEventListener('visibilitychange'");
    expect(hookSource).toContain("window.addEventListener('focus'");
    expect(hookSource).toContain('await pullDeliveryUpdates()');
    expect(hookSource).toContain("localStorage.setItem('app_sales_v1'");
    // pullDeliveryUpdates aplica setSales directamente y no invoca notifySalesChanged
    const pullFnStart = hookSource.indexOf('const pullDeliveryUpdates');
    const pullFnEnd = hookSource.indexOf('const ensureAndPersistUids');
    expect(pullFnStart).toBeGreaterThan(-1);
    expect(pullFnEnd).toBeGreaterThan(pullFnStart);
    const pullFnBody = hookSource.slice(pullFnStart, pullFnEnd);
    expect(pullFnBody).not.toContain('notifySalesChanged');
  });

  it('FEAT-ENTREGAS-006 BR-007: VistaEntregasContent renderiza botón accesible "Actualizar" manteniendo solo lectura y VistaEntregasView cablea recarga automática por visibilitychange', () => {
    const sampleSales: Sale[] = [
      buildSale({
        uid: 'uid-br07-1',
        id: 'V-BR07-1',
        fecha: '2026-12-19',
        estadoEntrega: 'Entregado',
        observaciones: 'Entregado ok',
      }),
    ];

    const htmlIdle = renderVistaEntregas({ sales: sampleSales, refreshing: false, loading: false });
    const refreshBtnIdleMatch = htmlIdle.match(/<button[^>]*data-testid="vista-entregas-refresh"[^>]*>/);
    expect(refreshBtnIdleMatch).not.toBeNull();
    expect(refreshBtnIdleMatch?.[0]).toContain('type="button"');
    expect(refreshBtnIdleMatch?.[0]).not.toMatch(/\sdisabled(?:=""|\s|>)/);
    expect(htmlIdle).toMatch(
      /<button[^>]*type="button"[^>]*data-testid="vista-entregas-refresh"[^>]*>[\s\S]*?Actualizar[\s\S]*?<\/button>/
    );

    // Estrictamente solo lectura: sin <select>, <textarea> ni botones de edición/guardado
    expect(htmlIdle).not.toContain('<select');
    expect(htmlIdle).not.toContain('<textarea');
    expect(htmlIdle).not.toContain('Guardar');

    const htmlRefreshing = renderVistaEntregas({ sales: sampleSales, refreshing: true });
    const refreshBtnBusyMatch = htmlRefreshing.match(/<button[^>]*data-testid="vista-entregas-refresh"[^>]*>/);
    expect(refreshBtnBusyMatch).not.toBeNull();
    expect(refreshBtnBusyMatch?.[0]).toMatch(/\sdisabled(?:=""|\s|>)/);

    // Verificar cableado real de visibilitychange y onRefresh en VistaEntregasView.tsx
    const viewSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/entregas/VistaEntregasView.tsx'),
      'utf-8'
    );
    expect(viewSource).toContain("document.addEventListener('visibilitychange'");
    expect(viewSource).toContain("document.visibilityState === 'visible'");
    expect(viewSource).toContain('loadSales(selectedMonth, activeSearchTerm)');
    expect(viewSource).toContain('onRefresh={() => void loadSales(selectedMonth, activeSearchTerm)}');
  });
});

// ---------------------------------------------------------------------------
// Acceptance Criteria (AC-001..AC-008)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-006 Acceptance Criteria', () => {
  it('FEAT-ENTREGAS-006 AC-001: GIVEN /reparto con ventas en los tres estados mezclados (Entregado, Rechazado/Cancelado, Pendiente) WHEN se renderiza la lista THEN aparecen primero Pendiente, luego Entregado y al final Rechazado/Cancelado', () => {
    const mixedSales: RepartoSale[] = [
      {
        uid: 'uid-ac01-ent',
        id: 'V-AC01-ENT',
        fecha: '2026-12-19',
        clienteNombre: 'Uno',
        clienteApellido: 'Entregado',
        productos: [{ id: 'p1', nombre: 'Prod E', sku: 'E1', cantidad: 1 }],
        estadoEntrega: 'Entregado',
        entregaActualizadaEn: '2026-12-19T14:00:00.000Z',
      },
      {
        uid: 'uid-ac01-rech',
        id: 'V-AC01-RECH',
        fecha: '2026-12-19',
        clienteNombre: 'Dos',
        clienteApellido: 'Rechazado',
        productos: [{ id: 'p2', nombre: 'Prod R', sku: 'R1', cantidad: 1 }],
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'No estaba',
        entregaActualizadaEn: '2026-12-19T15:00:00.000Z',
      },
      {
        uid: 'uid-ac01-pend',
        id: 'V-AC01-PEND',
        fecha: '2026-12-19',
        clienteNombre: 'Tres',
        clienteApellido: 'Pendiente',
        productos: [{ id: 'p3', nombre: 'Prod P', sku: 'P1', cantidad: 1 }],
        estadoEntrega: 'Pendiente',
      },
    ];

    const html = renderReparto({ sales: mixedSales });
    const mobile = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktop = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobile, desktop]) {
      const idxPend = block.indexOf('V-AC01-PEND');
      const idxEnt = block.indexOf('V-AC01-ENT');
      const idxRech = block.indexOf('V-AC01-RECH');
      expect(idxPend).toBeGreaterThan(-1);
      expect(idxEnt).toBeGreaterThan(idxPend);
      expect(idxRech).toBeGreaterThan(idxEnt);
    }
  });

  it('FEAT-ENTREGAS-006 AC-002: GIVEN /reparto con una venta Pendiente, una Entregado y una Rechazado/Cancelado WHEN se renderiza en estado inicial THEN la Pendiente muestra fondo naranja suave y detalle completo, la Entregado muestra fondo verde suave en un renglón colapsado, y la Rechazado/Cancelado aparece al final con fondo rojo claro legible en un renglón colapsado', () => {
    const sales: RepartoSale[] = [
      {
        uid: 'uid-ac02-pend',
        id: 'V-AC02-P',
        fecha: '2026-12-19',
        clienteNombre: 'Laura',
        clienteApellido: 'Sol',
        clienteDireccion: 'Av. Belgrano 777',
        productos: [{ id: 'p1', nombre: 'Soldadora', sku: 'S1', cantidad: 1 }],
        estadoEntrega: 'Pendiente',
      },
      {
        uid: 'uid-ac02-ent',
        id: 'V-AC02-E',
        fecha: '2026-12-19',
        clienteNombre: 'Mario',
        clienteApellido: 'Luna',
        clienteDireccion: 'Av. Santa Fe 888',
        productos: [{ id: 'p2', nombre: 'Taladro', sku: 'T1', cantidad: 1 }],
        estadoEntrega: 'Entregado',
        entregaActualizadaEn: '2026-12-19T15:00:00.000Z',
      },
      {
        uid: 'uid-ac02-rech',
        id: 'V-AC02-R',
        fecha: '2026-12-19',
        clienteNombre: 'Nora',
        clienteApellido: 'Mar',
        clienteDireccion: 'Av. Cabildo 999',
        productos: [{ id: 'p3', nombre: 'Lijadora', sku: 'L1', cantidad: 1 }],
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'Rechazado',
        entregaActualizadaEn: '2026-12-19T16:00:00.000Z',
      },
    ];

    const html = renderReparto({ sales });
    const mobile = extractBetweenMarkers(html, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktop = extractBetweenMarkers(html, 'data-testid="reparto-table"');

    for (const block of [mobile, desktop]) {
      expect(block).toMatch(/data-delivery-state="Pendiente"[^>]*bg-orange-50/);
      expect(block).toContain('Av. Belgrano 777');

      expect(block).toMatch(/data-delivery-state="Entregado"\s+data-collapsed="true"[^>]*bg-emerald-50/);
      expect(block).not.toContain('Av. Santa Fe 888');

      expect(block).toMatch(/data-delivery-state="Rechazado\/Cancelado"\s+data-collapsed="true"[^>]*bg-red-50/);
      expect(block).not.toContain('Av. Cabildo 999');

      expect(block.indexOf('V-AC02-R')).toBeGreaterThan(block.indexOf('V-AC02-E'));
      expect(block.indexOf('V-AC02-E')).toBeGreaterThan(block.indexOf('V-AC02-P'));
    }
  });

  it('FEAT-ENTREGAS-006 AC-003: GIVEN una entrega marcada como Entregado con 1 producto y otra con 2 productos WHEN se renderizan colapsadas en /reparto THEN muestran ícono de entregado a la izquierda, Nº de venta, cliente, el nombre del producto (para 1) o "Varios" (para >1) y la fecha DD/MM/YYYY sin hora ni precios, y al expandirse muestran el detalle completo y los controles de corrección', () => {
    const oneProduct = {
      uid: 'uid-ac03-1',
      id: 'V-AC03-1',
      fecha: '2026-12-19',
      clienteNombre: 'Esteban',
      clienteApellido: 'Quito',
      clienteDireccion: 'Salta 1010',
      productos: [{ id: 'p1', nombre: 'Rotomartillo 800W', sku: 'RM800', cantidad: 1 }],
      estadoEntrega: 'Entregado' as const,
      entregaActualizadaEn: '2026-12-19T18:45:00.000Z',
      montoTotal: 123456,
    } as unknown as RepartoSale;

    const twoProducts = {
      uid: 'uid-ac03-2',
      id: 'V-AC03-2',
      fecha: '2026-12-19',
      clienteNombre: 'Valeria',
      clienteApellido: 'Paz',
      clienteDireccion: 'Mendoza 2020',
      productos: [
        { id: 'p2', nombre: 'Pinza Universal', sku: 'PU1', cantidad: 1 },
        { id: 'p3', nombre: 'Destornillador Phillips', sku: 'DP2', cantidad: 3 },
      ],
      estadoEntrega: 'Entregado' as const,
      entregaActualizadaEn: '2026-12-19T19:10:00.000Z',
      montoTotal: 654321,
    } as unknown as RepartoSale;

    const collapsed = renderReparto({ sales: [oneProduct, twoProducts] });
    expect(collapsed).toContain('data-testid="reparto-status-icon-entregado"');
    expect(collapsed).toContain('V-AC03-1');
    expect(collapsed).toContain('Esteban Quito');
    expect(collapsed).toContain('Rotomartillo 800W');
    expect(collapsed).toContain('V-AC03-2');
    expect(collapsed).toContain('Valeria Paz');
    expect(collapsed).toContain('Varios');
    expect(collapsed).toContain('19/12/2026');
    expect(collapsed).not.toContain('15:45');
    expect(collapsed).not.toContain('18:45');
    expect(collapsed).not.toContain('16:10');
    expect(collapsed).not.toContain('123456');
    expect(collapsed).not.toContain('654321');
    expect(collapsed).not.toContain('<select');

    const expanded = renderReparto({
      sales: [oneProduct, twoProducts],
      expandedUids: { 'uid-ac03-1': true, 'uid-ac03-2': true },
    });
    expect(expanded).toContain('Salta 1010');
    expect(expanded).toContain('Mendoza 2020');
    expect(expanded).toContain('Pinza Universal');
    expect(expanded).toContain('Destornillador Phillips');
    expect(expanded).toContain('id="card-status-uid-ac03-1"');
    expect(expanded).toContain('id="card-status-uid-ac03-2"');
    expect(expanded).toContain('Guardar');
    expect(expanded).not.toContain('123456');
    expect(expanded).not.toContain('654321');
  });

  it('FEAT-ENTREGAS-006 AC-004: GIVEN un servidor con ventas marcadas por reparto WHEN un ADMIN u OPERADOR consulta GET /api/ventas/entregas THEN recibe únicamente ventas no eliminadas con entregaActualizadaEn, mientras que sin sesión responde 401 y con rol REPARTO responde 403', async () => {
    await syncSalesOnServer([
      buildSale({ uid: 'uid-ac04-ok', id: 'V-AC04-1', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-ac04-sinmarca', id: 'V-AC04-2', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
      buildSale({ uid: 'uid-ac04-borrada', id: 'V-AC04-3', fecha: '2026-12-19', metodoEnvio: 'Transporte propio' }),
    ]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-ac04-ok',
      { estadoEntrega: 'Entregado', observaciones: 'OK' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-ac04-borrada',
      { estadoEntrega: 'Entregado', observaciones: 'Borrada' },
      repartoClient.fetchImpl
    );
    await syncSalesOnServer([{ uid: 'uid-ac04-borrada', deleted: true }]);

    const unauthRes = await createCookieClient(baseUrl).fetchImpl('/api/ventas/entregas');
    expect(unauthRes.status).toBe(401);

    const repartoRes = await repartoClient.fetchImpl('/api/ventas/entregas');
    expect(repartoRes.status).toBe(403);

    const adminClient = await loginAs('admin');
    const adminRes = await adminClient.fetchImpl('/api/ventas/entregas');
    expect(adminRes.status).toBe(200);
    const adminList = (await adminRes.json()) as ServerDeliveryUpdate[];
    expect(adminList.map((item) => item.uid)).toEqual(['uid-ac04-ok']);

    const operadorClient = await loginAs('operador');
    const operadorRes = await operadorClient.fetchImpl('/api/ventas/entregas');
    expect(operadorRes.status).toBe(200);
    const operadorList = (await operadorRes.json()) as ServerDeliveryUpdate[];
    expect(operadorList.map((item) => item.uid)).toEqual(['uid-ac04-ok']);
  });

  it('FEAT-ENTREGAS-006 AC-005: GIVEN una venta de "Transporte propio" y otra de "Transporte propio a planta Andreani" marcadas "Entregado" en /reparto WHEN la app principal sincroniza desde el servidor THEN la primera actualiza su estadoEnvio local a "Entregado" y la segunda a "Enviado"', async () => {
    const ownSale = buildSale({
      uid: 'uid-ac05-propio',
      id: 'V-AC05-1',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });
    const hybridSale = buildSale({
      uid: 'uid-ac05-planta',
      id: 'V-AC05-2',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio a planta Andreani',
      numeroSeguimiento: 'AND-5500',
      estadoEnvio: 'Pendiente',
    });

    await syncSalesOnServer([ownSale, hybridSale]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-ac05-propio',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );
    await patchRepartoVenta(
      'uid-ac05-planta',
      { estadoEntrega: 'Entregado', observaciones: '' },
      repartoClient.fetchImpl
    );

    const storage = createMemoryStorage();
    const operadorClient = createCookieClient(baseUrl);
    await connectVentasServer('operador', PASSWORD, { fetchImpl: operadorClient.fetchImpl, storage });

    const pull = await fetchServerDeliveryUpdates({ fetchImpl: operadorClient.fetchImpl, storage });
    expect(pull.ok).toBe(true);

    const { sales: merged, changedCount } = applyServerDeliveryUpdates([ownSale, hybridSale], pull.updates);
    expect(changedCount).toBe(2);
    expect(merged.find((s) => s.uid === 'uid-ac05-propio')?.estadoEnvio).toBe('Entregado');
    expect(merged.find((s) => s.uid === 'uid-ac05-planta')?.estadoEnvio).toBe('Enviado');
  });

  it('FEAT-ENTREGAS-006 AC-006: GIVEN una venta marcada "Rechazado/Cancelado" con observación en /reparto y luego corregida a "Pendiente" WHEN la app principal sincroniza en cada paso THEN primero pasa a estadoEnvio: "No entregado" con la observación y luego vuelve a estadoEnvio: "Pendiente"', async () => {
    const sale = buildSale({
      uid: 'uid-ac06-1',
      id: 'V-AC06-1',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });

    await syncSalesOnServer([sale]);

    const repartoClient = await loginAs('reparto1');
    const storage = createMemoryStorage();
    const operadorClient = createCookieClient(baseUrl);
    await connectVentasServer('operador', PASSWORD, { fetchImpl: operadorClient.fetchImpl, storage });

    // Paso 1: Rechazado/Cancelado con observación
    await patchRepartoVenta(
      'uid-ac06-1',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Portón cerrado' },
      repartoClient.fetchImpl
    );
    const pull1 = await fetchServerDeliveryUpdates({ fetchImpl: operadorClient.fetchImpl, storage });
    const step1 = applyServerDeliveryUpdates([sale], pull1.updates);
    expect(step1.changedCount).toBe(1);
    expect(step1.sales[0]?.estadoEnvio).toBe('No entregado');
    expect(step1.sales[0]?.observaciones).toBe('Portón cerrado');

    // Paso 2: Corregida a Pendiente
    reloj += 30_000;
    await patchRepartoVenta('uid-ac06-1', { estadoEntrega: 'Pendiente', observaciones: '' }, repartoClient.fetchImpl);
    const pull2 = await fetchServerDeliveryUpdates({ fetchImpl: operadorClient.fetchImpl, storage });
    const step2 = applyServerDeliveryUpdates(step1.sales, pull2.updates);
    expect(step2.changedCount).toBe(1);
    expect(step2.sales[0]?.estadoEnvio).toBe('Pendiente');
    expect(step2.sales[0]?.estadoEntrega).toBe('Pendiente');
  });

  it('FEAT-ENTREGAS-006 AC-007: GIVEN una app principal conectada que recibe actualizaciones desde GET /api/ventas/entregas WHEN las aplica sobre las ventas locales THEN actualiza el estado local sin provocar un bucle infinito de PUT /api/ventas/sync y ante 401 o fallo de red degrada limpiamente a requiere ingreso o pendiente', async () => {
    const sale = buildSale({
      uid: 'uid-ac07-1',
      id: 'V-AC07-1',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
    });
    await syncSalesOnServer([sale]);

    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta('uid-ac07-1', { estadoEntrega: 'Entregado', observaciones: '' }, repartoClient.fetchImpl);

    const storage = createMemoryStorage();
    const client = createCookieClient(baseUrl);
    await connectVentasServer('operador', PASSWORD, { fetchImpl: client.fetchImpl, storage });

    client.clearRequests();
    const pull = await fetchServerDeliveryUpdates({ fetchImpl: client.fetchImpl, storage });
    expect(pull.ok).toBe(true);
    const applied = applyServerDeliveryUpdates([sale], pull.updates);
    expect(applied.changedCount).toBe(1);
    expect(applied.sales[0]?.estadoEnvio).toBe('Entregado');
    // Re-aplicar las mismas marcas es idempotente y nunca dispara PUT /api/ventas/sync
    const reApplied = applyServerDeliveryUpdates(applied.sales, pull.updates);
    expect(reApplied.changedCount).toBe(0);
    expect(reApplied.sales).toBe(applied.sales);
    expect(client.requests.filter((r) => r.method === 'PUT')).toHaveLength(0);

    // Degradación ante fallo de red -> pendiente
    const offlineRes = await fetchServerDeliveryUpdates({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
      storage,
    });
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.status).toBe('pendiente');

    // Degradación ante 401 -> requiere ingreso
    client.clearCookie();
    const expiredRes = await fetchServerDeliveryUpdates({ fetchImpl: client.fetchImpl, storage });
    expect(expiredRes.ok).toBe(false);
    expect(expiredRes.statusCode).toBe(401);
    expect(expiredRes.status).toBe('requiere ingreso');
  });

  it('FEAT-ENTREGAS-006 AC-008: GIVEN /vista-entregas montada WHEN se renderiza THEN incluye el botón "Actualizar" manteniendo solo lectura (sin <select> ni botones de edición) y recarga los datos vigentes al actualizarse o recuperar visibilidad', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac08-1',
        id: 'V-AC08-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const operadorClient = await loginAs('operador');
    const initialSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const initialHtml = renderVistaEntregas({ sales: initialSales, selectedMonth: '2026-12' });

    expect(initialHtml).toContain('data-testid="vista-entregas-refresh"');
    expect(initialHtml).toContain('Actualizar');
    expect(initialHtml).toContain('Pendiente');
    expect(initialHtml).not.toContain('<select');
    expect(initialHtml).not.toContain('<textarea');
    expect(initialHtml).not.toContain('Guardar');

    // Repartidor marca Entregado y al refrescar (/vista-entregas recarga GET /api/ventas?mes=...) se ve actualizado
    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta(
      'uid-ac08-1',
      { estadoEntrega: 'Entregado', observaciones: 'Recibido por portero' },
      repartoClient.fetchImpl
    );

    const refreshedSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const refreshedHtml = renderVistaEntregas({ sales: refreshedSales, selectedMonth: '2026-12' });
    expect(refreshedHtml).toContain('data-testid="vista-entregas-refresh"');
    expect(refreshedHtml).toContain('Entregado');
    expect(refreshedHtml).toContain('Recibido por portero');
    expect(refreshedHtml).not.toContain('<select');

    // Confirma que el componente contenedor recarga al recuperar visibilidad
    const vistaSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/entregas/VistaEntregasView.tsx'),
      'utf-8'
    );
    expect(vistaSource).toContain("document.addEventListener('visibilitychange'");
    expect(vistaSource).toContain('void loadSales(selectedMonth, activeSearchTerm)');
  });
});
