/**
 * FEAT-ENTREGAS-005: Filtro por estado de entrega, exclusión de ventas ya entregadas
 * y envío híbrido a planta Andreani.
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
import { crearCredencial, createVentasService } from '../../server-ventas.js';
import type { Sale, UserRole } from '../types';
import {
  fetchRepartoVentas,
  fetchVentasPorMes,
  loginServer,
  patchRepartoVenta,
  type FetchLike,
  type RepartoSale,
} from '../services/entregasApi';
import {
  DELIVERY_FILTER_OPTIONS,
  DELIVERY_STATUS_OPTIONS,
  filterVistaEntregasSales,
  getVistaDeliveryBadge,
  isPlantaAndreaniMethod,
  isRepartoMethod,
  projectRepartoDisplayItem,
  validateRepartoUpdate,
  type DeliveryStatusFilter,
} from '../components/entregas/entregasHelpers';
import { VistaEntregasContent, type VistaEntregasContentProps } from '../components/entregas/VistaEntregasView';
import { RepartoContent, type RepartoContentProps } from '../components/entregas/RepartoView';

const PASSWORD = 'clave-prueba-feat005';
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

interface CookieClient {
  fetchImpl: FetchLike;
  getCookie: () => string;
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
      cookieHeader = !value || /Max-Age=0/i.test(setCookie) ? '' : pair;
    }
    return response;
  };

  return {
    fetchImpl,
    getCookie: () => cookieHeader,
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
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat005-'));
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
// Main Flow (integración punta a punta: sync + /reparto + PATCH + /vista-entregas)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-005 Main Flow', () => {
  it('FEAT-ENTREGAS-005 Main Flow: sincroniza ventas, gestiona reparto propio y planta Andreani en /reparto y filtra por estado de entrega en /vista-entregas sin ruido de entregadas ni sin reparto', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-main-propio',
        id: 'V-M01',
        fecha: '2026-12-19',
        clienteNombre: 'Ana',
        clienteApellido: 'Domicilio',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        montoTotal: 40000,
      }),
      buildSale({
        uid: 'uid-main-planta',
        id: 'V-M02',
        fecha: '2026-12-19',
        clienteNombre: 'Bruno',
        clienteApellido: 'Planta',
        metodoEnvio: 'Transporte propio a planta Andreani',
        numeroSeguimiento: 'AND-7701',
        estadoEnvio: 'Pendiente',
        montoTotal: 35000,
      }),
      buildSale({
        uid: 'uid-main-entregado-local',
        id: 'V-M03',
        fecha: '2026-12-19',
        clienteNombre: 'Carla',
        clienteApellido: 'Mostrador',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        montoTotal: 25000,
      }),
      buildSale({
        uid: 'uid-main-andreani-comun',
        id: 'V-M04',
        fecha: '2026-12-19',
        clienteNombre: 'Diego',
        clienteApellido: 'Correo',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente',
        montoTotal: 15000,
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    // /api/reparto/ventas solo trae las dos ventas pendientes de reparto propio
    const repartoBefore = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoBefore.map((s) => s.uid).sort()).toEqual(['uid-main-planta', 'uid-main-propio']);
    expect(repartoBefore.every((s) => s.estadoEntrega === 'Pendiente')).toBe(true);

    // /reparto muestra etiqueta "A planta Andreani" solo en la venta híbrida (móvil + escritorio)
    const repartoMarkup = renderReparto({ sales: repartoBefore });
    const mobileReparto = extractBetweenMarkers(
      repartoMarkup,
      'data-testid="reparto-cards"',
      'data-testid="reparto-table"'
    );
    const desktopReparto = extractBetweenMarkers(repartoMarkup, 'data-testid="reparto-table"');
    expect(mobileReparto.match(/data-testid="reparto-planta-andreani-badge"/g)).toHaveLength(1);
    expect(desktopReparto.match(/data-testid="reparto-planta-andreani-badge"/g)).toHaveLength(1);
    expect(repartoMarkup).toContain('A planta Andreani');

    // Repartidor marca la venta de planta Andreani como Entregado
    const patched = await patchRepartoVenta(
      'uid-main-planta',
      { estadoEntrega: 'Entregado', observaciones: 'Despachado en planta Andreani' },
      repartoClient.fetchImpl
    );
    expect(patched.estadoEntrega).toBe('Entregado');
    expect(patched.observaciones).toBe('Despachado en planta Andreani');
    expect(patched.entregaPor).toBe('reparto1');
    expect(patched.entregaActualizadaEn).toBeTruthy();

    // Sigue visible hoy en /api/reparto/ventas
    const repartoAfter = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoAfter.map((s) => s.uid).sort()).toEqual(['uid-main-planta', 'uid-main-propio']);
    expect(repartoAfter.find((s) => s.uid === 'uid-main-planta')?.estadoEntrega).toBe('Entregado');

    // /api/ventas devuelve las 4 ventas, pero las sin reparto sin campo estadoEntrega
    const ventasMes = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(ventasMes).toHaveLength(4);
    expect(ventasMes.find((s) => s.uid === 'uid-main-propio')?.estadoEntrega).toBe('Pendiente');
    expect(ventasMes.find((s) => s.uid === 'uid-main-planta')?.estadoEntrega).toBe('Entregado');
    expect(ventasMes.find((s) => s.uid === 'uid-main-entregado-local')?.estadoEntrega).toBeUndefined();
    expect(ventasMes.find((s) => s.uid === 'uid-main-andreani-comun')?.estadoEntrega).toBeUndefined();

    // /vista-entregas en "Todos" muestra etiquetas neutras y total completo (115000)
    const vistaTodos = renderVistaEntregas({ sales: ventasMes, selectedMonth: '2026-12', statusFilter: 'Todos' });
    expect(vistaTodos).toContain('data-total="115000"');
    expect(vistaTodos).toContain('Entregado en local / sin reparto');
    expect(vistaTodos).toContain('Sin reparto');
    expect(vistaTodos).toContain('Despachado en planta Andreani');

    // Filtrando por "Sin entrega" muestra solo las 2 ventas sin reparto y conserva el acumulado
    const vistaSinEntrega = renderVistaEntregas({
      sales: ventasMes,
      selectedMonth: '2026-12',
      statusFilter: 'Sin entrega',
    });
    expect(vistaSinEntrega).toContain('data-total="115000"');
    expect(vistaSinEntrega).toContain('Mostrando 2 de 4');
    expect(vistaSinEntrega).toContain('V-M03');
    expect(vistaSinEntrega).toContain('V-M04');
    expect(vistaSinEntrega).not.toContain('V-M01');
    expect(vistaSinEntrega).not.toContain('V-M02');
  });
});

// ---------------------------------------------------------------------------
// Alternative Flows (AF-01..AF-05)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-005 Alternative Flows', () => {
  it('FEAT-ENTREGAS-005 AF-01: data/ventas.json preexistente con estadoEntrega="Pendiente" sin entregaActualizadaEn en ventas ya entregadas o sin reparto se excluye de /api/reparto/ventas y pierde estadoEntrega en /api/ventas sin re-sincronizar', async () => {
    const legacySales = [
      buildSale({
        uid: 'uid-af01-propio-entregado',
        id: 'V-AF01-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        estadoEntrega: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-af01-planta-enviado',
        id: 'V-AF01-2',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Enviado',
        estadoEntrega: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-af01-retiro-local',
        id: 'V-AF01-3',
        fecha: '2026-12-19',
        metodoEnvio: 'Retiro en Local',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-af01-valido',
        id: 'V-AF01-4',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Pendiente',
      }),
    ];

    // Escribir directamente data/ventas.json sin ejecutar PUT /api/ventas/sync
    fs.writeFileSync(path.join(dataDir, 'ventas.json'), JSON.stringify(legacySales, null, 2), 'utf-8');

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales.map((s) => s.uid)).toEqual(['uid-af01-valido']);

    const adminSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(adminSales).toHaveLength(4);
    expect('estadoEntrega' in (adminSales.find((s) => s.uid === 'uid-af01-propio-entregado') ?? {})).toBe(false);
    expect('estadoEntrega' in (adminSales.find((s) => s.uid === 'uid-af01-planta-enviado') ?? {})).toBe(false);
    expect('estadoEntrega' in (adminSales.find((s) => s.uid === 'uid-af01-retiro-local') ?? {})).toBe(false);
    expect(adminSales.find((s) => s.uid === 'uid-af01-valido')?.estadoEntrega).toBe('Pendiente');

    const markup = renderVistaEntregas({ sales: adminSales, selectedMonth: '2026-12', statusFilter: 'Sin entrega' });
    expect(markup).toContain('V-AF01-1');
    expect(markup).toContain('V-AF01-2');
    expect(markup).toContain('V-AF01-3');
    expect(markup).not.toContain('V-AF01-4');
    expect(markup).toContain('Entregado en local / sin reparto');
    expect(markup).toContain('Sin reparto');
  });

  it('FEAT-ENTREGAS-005 AF-02: venta marcada por reparto (entregaActualizadaEn presente) conserva intactos sus campos de entrega tras re-sincronización y sigue visible hoy en /api/reparto/ventas', async () => {
    const initialSale = buildSale({
      uid: 'uid-af02',
      id: 'V-AF02',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEnvio: 'Pendiente',
      notas: 'Nota original',
    });
    await syncSalesOnServer([initialSale]);

    const repartoClient = await loginAs('reparto1');
    const patched = await patchRepartoVenta(
      'uid-af02',
      { estadoEntrega: 'Entregado', observaciones: 'Recibió titular con DNI' },
      repartoClient.fetchImpl
    );
    expect(patched.entregaActualizadaEn).toBeTruthy();
    expect(patched.entregaPor).toBe('reparto1');

    // Re-sincronizar desde SalesHub cambiando estadoEnvio y enviando campos de entrega falsos
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-af02',
        id: 'V-AF02',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        notas: 'Nota actualizada desde SalesHub',
        estadoEntrega: 'Pendiente',
        observaciones: 'Intento de pisar',
        entregaActualizadaEn: '2020-01-01T00:00:00.000Z',
        entregaPor: 'intruso',
      }),
    ]);

    const operadorClient = await loginAs('operador');
    const sales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const saved = sales.find((s) => s.uid === 'uid-af02');
    expect(saved?.estadoEntrega).toBe('Entregado');
    expect(saved?.observaciones).toBe('Recibió titular con DNI');
    expect(saved?.entregaActualizadaEn).toBe(patched.entregaActualizadaEn);
    expect(saved?.entregaPor).toBe('reparto1');
    expect(saved?.notas).toBe('Nota actualizada desde SalesHub');

    // Sigue visible hoy en /api/reparto/ventas
    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoList.map((s) => s.uid)).toEqual(['uid-af02']);
    expect(repartoList[0].estadoEntrega).toBe('Entregado');
  });

  it('FEAT-ENTREGAS-005 AF-03: venta inicialmente Pendiente con Transporte propio que pasa a Entregado en SalesHub antes de marca de reparto sale de /api/reparto/ventas y deja de mostrar Pendiente', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-af03',
        id: 'V-AF03',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    expect((await fetchRepartoVentas(repartoClient.fetchImpl)).map((s) => s.uid)).toEqual(['uid-af03']);
    expect((await fetchVentasPorMes('2026-12', operadorClient.fetchImpl))[0].estadoEntrega).toBe('Pendiente');

    // Antes de que reparto la marque, en SalesHub pasa a Entregado
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-af03',
        id: 'V-AF03',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
      }),
    ]);

    expect(await fetchRepartoVentas(repartoClient.fetchImpl)).toEqual([]);
    const afterSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(afterSales).toHaveLength(1);
    expect(afterSales[0].estadoEntrega).toBeUndefined();

    const markup = renderVistaEntregas({ sales: afterSales, selectedMonth: '2026-12' });
    const cardsSection = extractBetweenMarkers(
      markup,
      'data-testid="vista-entregas-cards"',
      'data-testid="vista-entregas-table"'
    );
    expect(cardsSection).toContain('Entregado en local / sin reparto');
    expect(cardsSection).not.toContain('Pendiente');
  });

  it('FEAT-ENTREGAS-005 AF-04: filtro sin coincidencias en VistaEntregasContent renderiza vista-entregas-empty-filter, aviso claro, botón "Ver todas" y conserva data-total del período', () => {
    const sales: Sale[] = [
      buildSale({
        uid: 'uid-af04-1',
        id: 'V-AF04-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Pendiente',
        montoTotal: 30000,
      }),
      buildSale({
        uid: 'uid-af04-2',
        id: 'V-AF04-2',
        fecha: '2026-12-19',
        metodoEnvio: 'Retiro en Local',
        estadoEnvio: 'Entregado',
        montoTotal: 25000,
      }),
    ];

    const markup = renderVistaEntregas({
      sales,
      selectedMonth: '2026-12',
      statusFilter: 'Rechazado/Cancelado',
    });

    expect(markup).toContain('data-testid="vista-entregas-empty-filter"');
    expect(markup).toContain('No hay ventas para el filtro');
    expect(markup).toContain('Rechazado/Cancelado');
    expect(markup).toMatch(/<button[^>]*type="button"[^>]*>Ver todas<\/button>/);
    expect(markup).toContain('data-total="55000"');
    expect(markup).toContain('Mostrando 0 de 2');
    expect(markup).not.toContain('data-testid="vista-entregas-cards"');
    expect(markup).not.toContain('data-testid="vista-entregas-table"');
  });

  it('FEAT-ENTREGAS-005 AF-05: PATCH /api/reparto/ventas/:uid sobre "Transporte propio a planta Andreani" como "Rechazado/Cancelado" sin observaciones o con espacios falla con 400 y validateRepartoUpdate devuelve error', async () => {
    expect(validateRepartoUpdate('Rechazado/Cancelado', '')).toMatch(/obligatorias/i);
    expect(validateRepartoUpdate('Rechazado/Cancelado', '   \t\n  ')).toMatch(/obligatorias/i);
    expect(validateRepartoUpdate('Rechazado/Cancelado', 'Planta cerrada')).toBeNull();

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-af05-planta',
        id: 'V-AF05',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');

    await expect(
      patchRepartoVenta('uid-af05-planta', { estadoEntrega: 'Rechazado/Cancelado' }, repartoClient.fetchImpl)
    ).rejects.toMatchObject({ name: 'EntregasApiError', status: 400 });

    await expect(
      patchRepartoVenta(
        'uid-af05-planta',
        { estadoEntrega: 'Rechazado/Cancelado', observaciones: '' },
        repartoClient.fetchImpl
      )
    ).rejects.toMatchObject({ name: 'EntregasApiError', status: 400 });

    await expect(
      patchRepartoVenta(
        'uid-af05-planta',
        { estadoEntrega: 'Rechazado/Cancelado', observaciones: '    ' },
        repartoClient.fetchImpl
      )
    ).rejects.toMatchObject({ name: 'EntregasApiError', status: 400 });

    const ok = await patchRepartoVenta(
      'uid-af05-planta',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Planta cerrada por feriado' },
      repartoClient.fetchImpl
    );
    expect(ok.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(ok.observaciones).toBe('Planta cerrada por feriado');
  });
});

// ---------------------------------------------------------------------------
// Business Rules (BR-001..BR-007)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-005 Business Rules', () => {
  it('FEAT-ENTREGAS-005 BR-001: solo "Transporte propio" y "Transporte propio a planta Andreani" (insensible a mayúsculas, tildes y espacios) son elegibles para reparto', async () => {
    expect(isRepartoMethod('Transporte propio')).toBe(true);
    expect(isRepartoMethod('  TRANSPORTE PRÓPIO  ')).toBe(true);
    expect(isRepartoMethod('Transporte propio a planta Andreani')).toBe(true);
    expect(isRepartoMethod('  transporte propio a PLANTA Andréani ')).toBe(true);

    expect(isPlantaAndreaniMethod('Transporte propio a planta Andreani')).toBe(true);
    expect(isPlantaAndreaniMethod('  TRANSPORTE PRÓPIO A PLANTA ANDRÉANI  ')).toBe(true);
    expect(isPlantaAndreaniMethod('Transporte propio')).toBe(false);
    expect(isPlantaAndreaniMethod('Andreani')).toBe(false);

    const ineligibleMethods = [
      'Andreani',
      'Retiro en Local',
      'OCA',
      'Correo Argentino',
      'Cadetería / Moto',
      'Mercado Envíos',
      'Otro',
      '',
    ];
    for (const method of ineligibleMethods) {
      expect(isRepartoMethod(method)).toBe(false);
    }
    expect(isRepartoMethod(undefined)).toBe(false);
    expect(isRepartoMethod(null)).toBe(false);

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br001-propio',
        id: 'V-BR001-1',
        fecha: '2026-12-19',
        metodoEnvio: '  TRANSPORTE PRÓPIO  ',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br001-planta',
        id: 'V-BR001-2',
        fecha: '2026-12-19',
        metodoEnvio: '  transporte propio a PLANTA Andréani ',
        estadoEnvio: 'Pendiente',
      }),
      ...ineligibleMethods.map((method, idx) =>
        buildSale({
          uid: `uid-br001-no-${idx}`,
          id: `V-BR001-NO-${idx}`,
          fecha: '2026-12-19',
          metodoEnvio: method,
          estadoEnvio: 'Pendiente',
        })
      ),
    ]);

    const repartoClient = await loginAs('reparto1');
    const list = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(list.map((s) => s.uid).sort()).toEqual(['uid-br001-planta', 'uid-br001-propio']);
  });

  it('FEAT-ENTREGAS-005 BR-002: estadoEntrega="Pendiente" se genera únicamente con método elegible y estadoEnvio="Pendiente" (u omitido/vacío); otros estados de envío no generan entrega pendiente', async () => {
    const omittedEnvioSale = buildSale({
      uid: 'uid-br002-omitted',
      id: 'V-BR002-OMIT',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
    });
    const rawOmitted = { ...omittedEnvioSale } as Record<string, unknown>;
    delete rawOmitted.estadoEnvio;

    const nonPendingStatuses = [
      'Entregado',
      'Enviado',
      'En camino',
      'Listo para retirar',
      'No entregado',
      'No Requiere',
      'Pendiente de ingreso',
    ];

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br002-pend-propio',
        id: 'V-BR002-P1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br002-pend-planta',
        id: 'V-BR002-P2',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: '  PENDIENTE  ',
      }),
      rawOmitted,
      buildSale({
        uid: 'uid-br002-empty',
        id: 'V-BR002-EMP',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: '',
      }),
      ...nonPendingStatuses.map((status, idx) =>
        buildSale({
          uid: `uid-br002-nonpend-${idx}`,
          id: `V-BR002-NP-${idx}`,
          fecha: '2026-12-19',
          metodoEnvio: idx % 2 === 0 ? 'Transporte propio' : 'Transporte propio a planta Andreani',
          estadoEnvio: status,
        })
      ),
    ]);

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    const repartoList = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoList.map((s) => s.uid).sort()).toEqual([
      'uid-br002-empty',
      'uid-br002-omitted',
      'uid-br002-pend-planta',
      'uid-br002-pend-propio',
    ]);

    const adminList = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    for (let idx = 0; idx < nonPendingStatuses.length; idx += 1) {
      const found = adminList.find((s) => s.uid === `uid-br002-nonpend-${idx}`);
      expect(found).toBeDefined();
      expect(found?.estadoEntrega).toBeUndefined();
    }
  });

  it('FEAT-ENTREGAS-005 BR-003: una vez presente entregaActualizadaEn, ninguna sincronización posterior modifica ni borra estadoEntrega, observaciones, entregaActualizadaEn ni entregaPor', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br003',
        id: 'V-BR003',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const marked = await patchRepartoVenta(
      'uid-br003',
      { estadoEntrega: 'Rechazado/Cancelado', observaciones: 'Domicilio inexistente' },
      repartoClient.fetchImpl
    );

    // Sync 1: cambia estadoEnvio a Entregado e intenta sobreescribir campos de entrega
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br003',
        id: 'V-BR003',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Entregado',
        estadoEntrega: 'Pendiente',
        observaciones: '',
        entregaActualizadaEn: '2021-01-01T00:00:00.000Z',
        entregaPor: 'admin',
      }),
    ]);

    // Sync 2: incluso cambia metodoEnvio a Retiro en Local
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br003',
        id: 'V-BR003',
        fecha: '2026-12-19',
        metodoEnvio: 'Retiro en Local',
        estadoEnvio: 'Entregado',
      }),
    ]);

    const operadorClient = await loginAs('operador');
    const ventas = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const saved = ventas.find((s) => s.uid === 'uid-br003');
    expect(saved?.estadoEntrega).toBe('Rechazado/Cancelado');
    expect(saved?.observaciones).toBe('Domicilio inexistente');
    expect(saved?.entregaActualizadaEn).toBe(marked.entregaActualizadaEn);
    expect(saved?.entregaPor).toBe('reparto1');
  });

  it('FEAT-ENTREGAS-005 BR-004: GET /api/reparto/ventas devuelve solo ventas no eliminadas de métodos elegibles con entrega pendiente efectiva o marcadas hoy en zona horaria de Buenos Aires', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br004-pend-propio',
        id: 'V-BR004-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-pend-planta',
        id: 'V-BR004-2',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-deleted',
        id: 'V-BR004-3',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-ayer-art',
        id: 'V-BR004-4',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-hoy-art',
        id: 'V-BR004-5',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-ayer-pendiente',
        id: 'V-BR004-6',
        fecha: '2026-12-18',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-br004-ya-entregado-local',
        id: 'V-BR004-7',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
      }),
      buildSale({
        uid: 'uid-br004-andreani',
        id: 'V-BR004-8',
        fecha: '2026-12-19',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    // Marcar eliminada una venta elegible
    await syncSalesOnServer([{ uid: 'uid-br004-deleted', deleted: true }]);

    // 2026-12-19T02:30:00Z es 2026-12-18 23:30 ART (AYER en Buenos Aires, aunque ya sea 19 en UTC)
    reloj = Date.parse('2026-12-19T02:30:00.000Z');
    const repartoClient = await loginAs('reparto1');
    await patchRepartoVenta('uid-br004-ayer-art', { estadoEntrega: 'Entregado' }, repartoClient.fetchImpl);
    await patchRepartoVenta(
      'uid-br004-ayer-pendiente',
      { estadoEntrega: 'Pendiente', observaciones: 'Reprogramado' },
      repartoClient.fetchImpl
    );

    // 2026-12-19T03:15:00Z es 2026-12-19 00:15 ART (HOY en Buenos Aires)
    reloj = Date.parse('2026-12-19T03:15:00.000Z');
    await patchRepartoVenta('uid-br004-hoy-art', { estadoEntrega: 'Entregado' }, repartoClient.fetchImpl);

    // Consultar al mediodía de hoy (2026-12-19 12:00 ART) con una nueva sesión
    reloj = HOY_MS;
    const repartoHoyClient = await loginAs('reparto1');
    const repartoList = await fetchRepartoVentas(repartoHoyClient.fetchImpl);
    expect(repartoList.map((s) => s.uid).sort()).toEqual([
      'uid-br004-ayer-pendiente',
      'uid-br004-hoy-art',
      'uid-br004-pend-planta',
      'uid-br004-pend-propio',
    ]);
  });

  it('FEAT-ENTREGAS-005 BR-005: GET /api/ventas y VistaEntregasContent exponen ventas sin reparto sin estadoEntrega y muestran "Entregado en local / sin reparto" o "Sin reparto", nunca "Pendiente"', async () => {
    expect(
      getVistaDeliveryBadge({ estadoEntrega: undefined, estadoEnvio: 'Entregado', metodoEnvio: 'Retiro en Local' })
    ).toEqual({
      label: 'Entregado en local / sin reparto',
      category: 'Sin entrega',
      isNoDelivery: true,
    });
    expect(
      getVistaDeliveryBadge({ estadoEntrega: undefined, estadoEnvio: 'entregado', metodoEnvio: 'Transporte propio' })
    ).toEqual({
      label: 'Entregado en local / sin reparto',
      category: 'Sin entrega',
      isNoDelivery: true,
    });
    expect(
      getVistaDeliveryBadge({ estadoEntrega: undefined, estadoEnvio: 'Pendiente', metodoEnvio: 'Retiro en Local' })
    ).toEqual({
      label: 'Sin reparto',
      category: 'Sin entrega',
      isNoDelivery: true,
    });
    expect(
      getVistaDeliveryBadge({ estadoEntrega: undefined, estadoEnvio: 'En camino', metodoEnvio: 'Andreani' })
    ).toEqual({
      label: 'Sin reparto',
      category: 'Sin entrega',
      isNoDelivery: true,
    });
    expect(
      getVistaDeliveryBadge({ estadoEntrega: 'Pendiente', estadoEnvio: 'Pendiente', metodoEnvio: 'Transporte propio' })
    ).toEqual({
      label: 'Pendiente',
      category: 'Pendiente',
      isNoDelivery: false,
    });

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br005-entregado',
        id: 'V-BR005-1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
      }),
      buildSale({
        uid: 'uid-br005-en-camino',
        id: 'V-BR005-2',
        fecha: '2026-12-19',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'En camino',
      }),
    ]);

    const operadorClient = await loginAs('operador');
    const ventas = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(ventas.every((s) => s.estadoEntrega === undefined)).toBe(true);

    const markup = renderVistaEntregas({ sales: ventas, selectedMonth: '2026-12' });
    const cardsSection = extractBetweenMarkers(
      markup,
      'data-testid="vista-entregas-cards"',
      'data-testid="vista-entregas-table"'
    );
    const tableSection = extractBetweenMarkers(markup, 'data-testid="vista-entregas-table"');

    expect(cardsSection).toContain('Entregado en local / sin reparto');
    expect(cardsSection).toContain('Sin reparto');
    expect(cardsSection).not.toContain('Pendiente');

    expect(tableSection).toContain('Entregado en local / sin reparto');
    expect(tableSection).toContain('Sin reparto');
    expect(tableSection).not.toContain('Pendiente');
  });

  it('FEAT-ENTREGAS-005 BR-006: VistaEntregasContent ofrece filtro de estado de entrega (Todos, Pendiente, Entregado, Rechazado/Cancelado, Sin entrega) con botones en modo mensual y búsqueda, conservando data-total e indicando cantidad filtrada', () => {
    expect([...DELIVERY_FILTER_OPTIONS]).toEqual([
      'Todos',
      'Pendiente',
      'Entregado',
      'Rechazado/Cancelado',
      'Sin entrega',
    ]);

    const mixedSales: Sale[] = [
      buildSale({
        uid: 'uid-f-pend',
        id: 'V-F1',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Pendiente',
        montoTotal: 10000,
      }),
      buildSale({
        uid: 'uid-f-ent',
        id: 'V-F2',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Entregado',
        montoTotal: 20000,
      }),
      buildSale({
        uid: 'uid-f-rech',
        id: 'V-F3',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'No atendió',
        montoTotal: 30000,
      }),
      buildSale({
        uid: 'uid-f-sin',
        id: 'V-F4',
        fecha: '2026-12-19',
        metodoEnvio: 'Retiro en Local',
        estadoEnvio: 'Entregado',
        montoTotal: 40000,
      }),
    ];

    expect(filterVistaEntregasSales(mixedSales, 'Todos').map((s) => s.id)).toEqual(['V-F1', 'V-F2', 'V-F3', 'V-F4']);
    expect(filterVistaEntregasSales(mixedSales, 'Pendiente').map((s) => s.id)).toEqual(['V-F1']);
    expect(filterVistaEntregasSales(mixedSales, 'Entregado').map((s) => s.id)).toEqual(['V-F2']);
    expect(filterVistaEntregasSales(mixedSales, 'Rechazado/Cancelado').map((s) => s.id)).toEqual(['V-F3']);
    expect(filterVistaEntregasSales(mixedSales, 'Sin entrega').map((s) => s.id)).toEqual(['V-F4']);

    for (const isSearchMode of [false, true]) {
      const markupTodos = renderVistaEntregas({
        sales: mixedSales,
        selectedMonth: '2026-12',
        searchQuery: isSearchMode ? 'gomez' : '',
        isSearchMode,
        statusFilter: 'Todos',
      });
      const filterBar = extractBetweenMarkers(
        markupTodos,
        'data-testid="vista-entregas-status-filter"',
        'data-testid="vista-entregas-cards"'
      );
      expect(markupTodos).not.toContain('<select');
      expect(filterBar.match(/<button[^>]*type="button"/g)).toHaveLength(5);
      for (const option of DELIVERY_FILTER_OPTIONS) {
        expect(filterBar).toContain(`>${option}</button>`);
      }
      expect(markupTodos).toContain('data-total="100000"');
      expect(markupTodos).not.toContain('Mostrando ');

      const markupFiltered = renderVistaEntregas({
        sales: mixedSales,
        selectedMonth: '2026-12',
        searchQuery: isSearchMode ? 'gomez' : '',
        isSearchMode,
        statusFilter: 'Entregado',
      });
      expect(markupFiltered).toContain('data-total="100000"');
      expect(markupFiltered).toContain('Mostrando 1 de 4');
      expect(markupFiltered).toContain('V-F2');
      expect(markupFiltered).not.toContain('V-F1');
      expect(markupFiltered).not.toContain('V-F3');
      expect(markupFiltered).not.toContain('V-F4');
    }
  });

  it('FEAT-ENTREGAS-005 BR-007: RepartoContent muestra badge "A planta Andreani" en tarjetas móviles y tabla de escritorio solo para envíos a planta Andreani, manteniendo estados y sin exponer datos comerciales', async () => {
    const projectedPlanta = projectRepartoDisplayItem({
      uid: 'uid-proj-planta',
      id: 'V-PROJ-1',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio a planta Andreani',
      estadoEntrega: 'Pendiente',
      productos: [{ id: 'p1', nombre: 'Taladro', sku: 'T1', cantidad: 1 }],
    });
    const projectedComun = projectRepartoDisplayItem({
      uid: 'uid-proj-comun',
      id: 'V-PROJ-2',
      fecha: '2026-12-19',
      metodoEnvio: 'Transporte propio',
      estadoEntrega: 'Pendiente',
      productos: [{ id: 'p2', nombre: 'Sierra', sku: 'S1', cantidad: 2 }],
    });
    expect(projectedPlanta.isPlantaAndreani).toBe(true);
    expect(projectedComun.isPlantaAndreani).toBe(false);

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-br007-comun',
        id: 'V-BR007-COMUN',
        fecha: '2026-12-19',
        clienteNombre: 'Lucas',
        clienteApellido: 'Domicilio',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        montoTotal: 87654,
        productos: [
          {
            id: 'p1',
            nombre: 'Compresor',
            sku: 'CMP-1',
            cantidad: 2,
            precioUnitario: 43827,
            subtotal: 87654,
            descuento: 17,
          },
        ],
        pagos: [
          {
            id: 'pay-1',
            fecha: '2026-12-19',
            monto: 20000,
            medio: 'Efectivo',
            registradoEn: '2026-12-19T12:00:00.000Z',
          },
        ],
      }),
      buildSale({
        uid: 'uid-br007-planta',
        id: 'V-BR007-PLANTA',
        fecha: '2026-12-19',
        clienteNombre: 'Valeria',
        clienteApellido: 'AndreaniPlanta',
        metodoEnvio: 'Transporte propio a planta Andreani',
        numeroSeguimiento: 'AND-5555',
        estadoEnvio: 'Pendiente',
        montoTotal: 65432,
        productos: [
          {
            id: 'p2',
            nombre: 'Lijadora',
            sku: 'LIJ-9',
            cantidad: 1,
            precioUnitario: 65432,
            subtotal: 65432,
            descuento: 12,
          },
        ],
        pagos: [
          {
            id: 'pay-2',
            fecha: '2026-12-19',
            monto: 15000,
            medio: 'Transferencia',
            registradoEn: '2026-12-19T12:00:00.000Z',
          },
        ],
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const apiItems = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(apiItems).toHaveLength(2);
    for (const item of apiItems) {
      expect('montoTotal' in item).toBe(false);
      expect('pagos' in item).toBe(false);
      for (const prod of item.productos ?? []) {
        expect('precioUnitario' in prod).toBe(false);
        expect('subtotal' in prod).toBe(false);
        expect('descuento' in prod).toBe(false);
      }
    }

    const markup = renderReparto({ sales: apiItems });
    const mobileSection = extractBetweenMarkers(markup, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopSection = extractBetweenMarkers(markup, 'data-testid="reparto-table"');

    // Badge "A planta Andreani" aparece exactamente una vez en móvil y una vez en escritorio
    expect(mobileSection.match(/data-testid="reparto-planta-andreani-badge"/g)).toHaveLength(1);
    expect(desktopSection.match(/data-testid="reparto-planta-andreani-badge"/g)).toHaveLength(1);

    // Mantiene los 3 estados de entrega
    for (const status of DELIVERY_STATUS_OPTIONS) {
      expect(markup).toContain(`>${status}</option>`);
    }

    // Sin datos comerciales en el HTML renderizado
    for (const forbidden of [
      '87654',
      '87.654',
      '43827',
      '43.827',
      '65432',
      '65.432',
      '20000',
      '20.000',
      '15000',
      '15.000',
    ]) {
      expect(markup).not.toContain(forbidden);
    }
  });
});

// ---------------------------------------------------------------------------
// Acceptance Criteria (AC-001..AC-008)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-005 Acceptance Criteria', () => {
  it('FEAT-ENTREGAS-005 AC-001: GIVEN venta sincronizada con metodoEnvio="Transporte propio" y estadoEnvio="Entregado" (sin marca previa de reparto) WHEN se consulta GET /api/reparto/ventas y GET /api/ventas THEN no aparece en /api/reparto/ventas y en /api/ventas no tiene estadoEntrega="Pendiente"', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac001',
        id: 'V-AC001',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales.some((s) => s.uid === 'uid-ac001')).toBe(false);

    const adminSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const sale = adminSales.find((s) => s.uid === 'uid-ac001');
    expect(sale).toBeDefined();
    expect(sale?.estadoEntrega).not.toBe('Pendiente');
    expect(sale?.estadoEntrega).toBeUndefined();
  });

  it('FEAT-ENTREGAS-005 AC-002: GIVEN venta sincronizada con metodoEnvio="Retiro en Local" y estadoEnvio="Pendiente" WHEN se consulta GET /api/reparto/ventas y GET /api/ventas THEN no aparece en /api/reparto/ventas y en /api/ventas llega sin estadoEntrega', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac002',
        id: 'V-AC002',
        fecha: '2026-12-19',
        metodoEnvio: 'Retiro en Local',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales.some((s) => s.uid === 'uid-ac002')).toBe(false);

    const adminSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const sale = adminSales.find((s) => s.uid === 'uid-ac002');
    expect(sale).toBeDefined();
    expect('estadoEntrega' in (sale ?? {})).toBe(false);
  });

  it('FEAT-ENTREGAS-005 AC-003: GIVEN venta sincronizada con metodoEnvio="Transporte propio a planta Andreani" y estadoEnvio="Pendiente" WHEN se consulta GET /api/reparto/ventas THEN aparece con estadoEntrega="Pendiente" y se puede actualizar mediante PATCH /api/reparto/ventas/:uid', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac003',
        id: 'V-AC003',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    const hybrid = repartoSales.find((s) => s.uid === 'uid-ac003');
    expect(hybrid).toBeDefined();
    expect(hybrid?.estadoEntrega).toBe('Pendiente');
    expect(hybrid?.metodoEnvio).toBe('Transporte propio a planta Andreani');

    const updated = await patchRepartoVenta(
      'uid-ac003',
      { estadoEntrega: 'Entregado', observaciones: 'Ingresado en planta Andreani' },
      repartoClient.fetchImpl
    );
    expect(updated.estadoEntrega).toBe('Entregado');
    expect(updated.observaciones).toBe('Ingresado en planta Andreani');
    expect(updated.entregaPor).toBe('reparto1');
    expect(updated.entregaActualizadaEn).toBeTruthy();
  });

  it('FEAT-ENTREGAS-005 AC-004: GIVEN venta sincronizada con metodoEnvio="Andreani" común y estadoEnvio="Pendiente" WHEN se consulta GET /api/reparto/ventas THEN no aparece en /api/reparto/ventas', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac004',
        id: 'V-AC004',
        fecha: '2026-12-19',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales.some((s) => s.uid === 'uid-ac004')).toBe(false);
  });

  it('FEAT-ENTREGAS-005 AC-005: GIVEN data/ventas.json preexistente con estadoEntrega="Pendiente" sin entregaActualizadaEn y estadoEnvio="Entregado" WHEN se consultan /api/reparto/ventas y /api/ventas THEN no aparecen en /api/reparto/ventas y se devuelven sin estadoEntrega en /api/ventas', async () => {
    const preexisting = [
      buildSale({
        uid: 'uid-ac005-a',
        id: 'V-AC005-A',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        estadoEntrega: 'Pendiente',
      }),
      buildSale({
        uid: 'uid-ac005-b',
        id: 'V-AC005-B',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Entregado',
        estadoEntrega: 'Pendiente',
      }),
    ];
    fs.writeFileSync(path.join(dataDir, 'ventas.json'), JSON.stringify(preexisting, null, 2), 'utf-8');

    const repartoClient = await loginAs('reparto1');
    const operadorClient = await loginAs('operador');

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    expect(repartoSales).toEqual([]);

    const adminSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    expect(adminSales).toHaveLength(2);
    for (const sale of adminSales) {
      expect('estadoEntrega' in sale).toBe(false);
    }
  });

  it('FEAT-ENTREGAS-005 AC-006: GIVEN venta de reparto propio ya marcada hoy por reparto como "Entregado" WHEN SalesHub vuelve a sincronizarla con estadoEnvio="Entregado" THEN conserva estadoEntrega="Entregado", entregaPor y entregaActualizadaEn, y sigue visible hoy en /api/reparto/ventas', async () => {
    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac006',
        id: 'V-AC006',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
      }),
    ]);

    const repartoClient = await loginAs('reparto1');
    const marked = await patchRepartoVenta(
      'uid-ac006',
      { estadoEntrega: 'Entregado', observaciones: 'Firmó recepción' },
      repartoClient.fetchImpl
    );

    await syncSalesOnServer([
      buildSale({
        uid: 'uid-ac006',
        id: 'V-AC006',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
      }),
    ]);

    const operadorClient = await loginAs('operador');
    const adminSales = await fetchVentasPorMes('2026-12', operadorClient.fetchImpl);
    const saved = adminSales.find((s) => s.uid === 'uid-ac006');
    expect(saved?.estadoEntrega).toBe('Entregado');
    expect(saved?.entregaPor).toBe('reparto1');
    expect(saved?.entregaActualizadaEn).toBe(marked.entregaActualizadaEn);

    const repartoSales = await fetchRepartoVentas(repartoClient.fetchImpl);
    const inReparto = repartoSales.find((s) => s.uid === 'uid-ac006');
    expect(inReparto).toBeDefined();
    expect(inReparto?.estadoEntrega).toBe('Entregado');
    expect(inReparto?.entregaPor).toBe('reparto1');
    expect(inReparto?.entregaActualizadaEn).toBe(marked.entregaActualizadaEn);
  });

  it('FEAT-ENTREGAS-005 AC-007: GIVEN /vista-entregas con ventas en distintos estados (Pendiente, Entregado, Rechazado/Cancelado y sin reparto) WHEN se selecciona cada opción del filtro THEN solo se listan las coincidentes y las sin reparto nunca muestran el badge "Pendiente"', () => {
    const sales: Sale[] = [
      buildSale({
        uid: 'uid-ac007-pend',
        id: 'V-AC7-PEND',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Pendiente',
        montoTotal: 10000,
      }),
      buildSale({
        uid: 'uid-ac007-ent',
        id: 'V-AC7-ENT',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Entregado',
        montoTotal: 20000,
      }),
      buildSale({
        uid: 'uid-ac007-rech',
        id: 'V-AC7-RECH',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio a planta Andreani',
        estadoEnvio: 'Pendiente',
        estadoEntrega: 'Rechazado/Cancelado',
        observaciones: 'Cliente ausente',
        montoTotal: 30000,
      }),
      buildSale({
        uid: 'uid-ac007-sin-entregado',
        id: 'V-AC7-SIN-ENT',
        fecha: '2026-12-19',
        metodoEnvio: 'Transporte propio',
        estadoEnvio: 'Entregado',
        montoTotal: 40000,
      }),
      buildSale({
        uid: 'uid-ac007-sin-andreani',
        id: 'V-AC7-SIN-AND',
        fecha: '2026-12-19',
        metodoEnvio: 'Andreani',
        estadoEnvio: 'En camino',
        montoTotal: 50000,
      }),
    ];

    const expectedByFilter: Record<DeliveryStatusFilter, { included: string[]; excluded: string[] }> = {
      Todos: {
        included: ['V-AC7-PEND', 'V-AC7-ENT', 'V-AC7-RECH', 'V-AC7-SIN-ENT', 'V-AC7-SIN-AND'],
        excluded: [],
      },
      Pendiente: {
        included: ['V-AC7-PEND'],
        excluded: ['V-AC7-ENT', 'V-AC7-RECH', 'V-AC7-SIN-ENT', 'V-AC7-SIN-AND'],
      },
      Entregado: {
        included: ['V-AC7-ENT'],
        excluded: ['V-AC7-PEND', 'V-AC7-RECH', 'V-AC7-SIN-ENT', 'V-AC7-SIN-AND'],
      },
      'Rechazado/Cancelado': {
        included: ['V-AC7-RECH'],
        excluded: ['V-AC7-PEND', 'V-AC7-ENT', 'V-AC7-SIN-ENT', 'V-AC7-SIN-AND'],
      },
      'Sin entrega': {
        included: ['V-AC7-SIN-ENT', 'V-AC7-SIN-AND'],
        excluded: ['V-AC7-PEND', 'V-AC7-ENT', 'V-AC7-RECH'],
      },
    };

    for (const filter of DELIVERY_FILTER_OPTIONS) {
      const markup = renderVistaEntregas({ sales, selectedMonth: '2026-12', statusFilter: filter });
      const listArea = extractBetweenMarkers(markup, 'data-testid="vista-entregas-cards"');

      for (const id of expectedByFilter[filter].included) {
        expect(listArea).toContain(id);
      }
      for (const id of expectedByFilter[filter].excluded) {
        expect(listArea).not.toContain(id);
      }

      if (filter === 'Sin entrega') {
        expect(listArea).toContain('Entregado en local / sin reparto');
        expect(listArea).toContain('Sin reparto');
        expect(listArea).not.toContain('Pendiente');
      }
    }
  });

  it('FEAT-ENTREGAS-005 AC-008: GIVEN /reparto con una venta de "Transporte propio" y otra de "Transporte propio a planta Andreani" WHEN se renderiza móvil y escritorio THEN solo la venta de planta Andreani muestra "A planta Andreani", ocultando precios, totales, pagos y saldo', () => {
    const repartoSales: RepartoSale[] = [
      {
        uid: 'uid-ac008-comun',
        id: 'V-AC8-COMUN',
        fecha: '2026-12-19',
        clienteNombre: 'Sofía',
        clienteApellido: 'Comun',
        clienteDireccion: 'Calle Falsa 123',
        metodoEnvio: 'Transporte propio',
        estadoEntrega: 'Pendiente',
        productos: [{ id: 'p1', nombre: 'Batería', sku: 'BAT-1', cantidad: 1 }],
      },
      {
        uid: 'uid-ac008-planta',
        id: 'V-AC8-PLANTA',
        fecha: '2026-12-19',
        clienteNombre: 'Nicolás',
        clienteApellido: 'Planta',
        clienteDireccion: 'Ruta 8 Km 30',
        metodoEnvio: 'Transporte propio a planta Andreani',
        numeroSeguimiento: 'AND-8888',
        estadoEntrega: 'Pendiente',
        productos: [{ id: 'p2', nombre: 'Cargador', sku: 'CRG-2', cantidad: 3 }],
      },
    ];

    // Inyectar campos comerciales extra en runtime para confirmar proyección defensiva de la vista
    const salesWithExtraCommercialFields = [
      {
        ...repartoSales[0],
        montoTotal: 91234,
        saldo: 51234,
        pagos: [{ id: 'p1', monto: 40000 }],
        productos: [{ id: 'p1', nombre: 'Batería', sku: 'BAT-1', cantidad: 1, precioUnitario: 91234, subtotal: 91234 }],
      },
      {
        ...repartoSales[1],
        montoTotal: 73456,
        saldo: 23456,
        pagos: [{ id: 'p2', monto: 50000 }],
        productos: [
          { id: 'p2', nombre: 'Cargador', sku: 'CRG-2', cantidad: 3, precioUnitario: 24485, subtotal: 73456 },
        ],
      },
    ] as unknown as RepartoSale[];

    const markup = renderReparto({ sales: salesWithExtraCommercialFields });
    const mobileSection = extractBetweenMarkers(markup, 'data-testid="reparto-cards"', 'data-testid="reparto-table"');
    const desktopSection = extractBetweenMarkers(markup, 'data-testid="reparto-table"');

    // Separar artículos en móvil y filas en escritorio para comprobar que SOLO la de planta lleva el badge
    const mobileArticles = mobileSection.match(/<article[\s\S]*?<\/article>/g) ?? [];
    expect(mobileArticles).toHaveLength(2);
    const mobileComun = mobileArticles.find((a) => a.includes('V-AC8-COMUN')) ?? '';
    const mobilePlanta = mobileArticles.find((a) => a.includes('V-AC8-PLANTA')) ?? '';
    expect(mobileComun).not.toContain('A planta Andreani');
    expect(mobileComun).not.toContain('reparto-planta-andreani-badge');
    expect(mobilePlanta).toContain('A planta Andreani');
    expect(mobilePlanta).toContain('reparto-planta-andreani-badge');

    const desktopRows = desktopSection.match(/<tr class="hover:bg-slate-50\/70 align-top">[\s\S]*?<\/tr>/g) ?? [];
    expect(desktopRows).toHaveLength(2);
    const desktopComun = desktopRows.find((r) => r.includes('V-AC8-COMUN')) ?? '';
    const desktopPlanta = desktopRows.find((r) => r.includes('V-AC8-PLANTA')) ?? '';
    expect(desktopComun).not.toContain('A planta Andreani');
    expect(desktopComun).not.toContain('reparto-planta-andreani-badge');
    expect(desktopPlanta).toContain('A planta Andreani');
    expect(desktopPlanta).toContain('reparto-planta-andreani-badge');

    // Ningún dato comercial aparece en el HTML renderizado
    for (const secret of [
      '91234',
      '91.234',
      '51234',
      '51.234',
      '40000',
      '40.000',
      '73456',
      '73.456',
      '23456',
      '23.456',
      '50000',
      '50.000',
      '24485',
      '24.485',
    ]) {
      expect(markup).not.toContain(secret);
    }
  });
});
