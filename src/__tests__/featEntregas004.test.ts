/**
 * FEAT-ENTREGAS-004: Sesión obligatoria y control por roles en rutas de
 * backup, WooCommerce y seguimiento Andreani, más pausa/reanudación en cliente
 * ante sesión vencida o falta de conexión.
 *
 * Cada test nombra explícitamente el criterio del contrato que verifica.
 * Todo corre sobre directorios temporales: nunca se usan data/ ni backups/ reales.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { handleApiRequest } from '../../api-handlers.js';
import { crearCredencial, createVentasService, DURACION_SESION_MS } from '../../server-ventas.js';
import { createWooService } from '../../server-woo.js';
import type { AppConfig } from '../types';
import { createBackupState, type BackupInput } from '../utils/backupState';
import {
  checkAndTriggerAutoBackup,
  listFromIndexedDb,
  runBackup,
  saveToBackend,
  saveToIndexedDb,
} from '../utils/backupService';
import { clearAndreaniTrackingCache, fetchAndreaniTrackingsBulk } from '../utils/andreaniSyncService';
import { clearSystemLogs, getSystemLogs } from '../utils/logger';
import {
  getServerSessionPauseState,
  isServerServicesPaused,
  onServerSessionResume,
  reenterServerSession,
  reportServerApiFailure,
  resetServerSessionPauseForTests,
} from '../services/serverSessionPause';

const PASSWORD = 'clave-prueba-feat004';
const INICIO = Date.parse('2026-12-18T15:00:00Z');
const RETENTION_OFF = { maxFiles: 0, minAgeDays: 0 };

type Rol = 'ADMIN' | 'OPERADOR' | 'REPARTO';
const USUARIOS: Record<Rol, string> = { ADMIN: 'Admin', OPERADOR: 'Operador', REPARTO: 'Reparto' };

const SILENT_LOG = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const WOO_CONFIG_VALIDA = {
  url: 'https://tienda-prueba.example',
  consumerKey: 'ck_test_123',
  consumerSecret: 'cs_test_456',
  autoSync: true,
  intervalHours: 1,
};

let dirBase: string;
let dataDir: string;
let backupsDir: string;
let logFile: string;
let reloj: number;
let servicio: ReturnType<typeof createVentasService>;
let wooService: ReturnType<typeof createWooService>;
let hashSeq = 0;

function siguienteHashAndreani(): string {
  hashSeq += 1;
  return `hash-andreani-test-${hashSeq}-${Date.now()}`;
}

interface Peticion {
  cookie?: string;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

async function pedir(
  method: string,
  url: string,
  { cookie, body, raw, headers = {} }: Peticion = {},
  extraOptions: Record<string, unknown> = {}
) {
  const texto = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const req: any = Object.assign(Readable.from(texto === undefined ? [] : [Buffer.from(texto)]), {
    method,
    url,
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
  });
  const res: any = {
    status: 0,
    headers: {} as Record<string, string>,
    texto: '',
    writeHead(status: number, h: Record<string, string> = {}) {
      this.status = status;
      this.headers = h;
      return this;
    },
    end(chunk?: string) {
      if (chunk) this.texto += chunk;
    },
  };

  const apiOptions: any = {
    dataDir,
    backupsDir,
    logFile,
    retention: RETENTION_OFF,
    ventas: servicio,
    woo: wooService,
    ...extraOptions,
  };
  const atendida = await handleApiRequest(req, res, apiOptions);
  expect(atendida).toBe(true);

  let json: any = null;
  if (res.texto) {
    try {
      json = JSON.parse(res.texto);
    } catch {
      json = null;
    }
  }
  return {
    status: res.status as number,
    headers: res.headers as Record<string, string>,
    texto: res.texto as string,
    json,
  };
}

async function loginComo(rol: Rol): Promise<{ cookie: string; setCookie: string; status: number }> {
  const r = await pedir('POST', '/api/auth/login', {
    body: { usuario: USUARIOS[rol], password: PASSWORD },
  });
  const setCookie = r.headers['Set-Cookie'] || '';
  return {
    status: r.status,
    setCookie,
    cookie: String(setCookie).split(';')[0],
  };
}

async function sesion(rol: Rol): Promise<string> {
  const r = await loginComo(rol);
  expect(r.status).toBe(200);
  expect(r.cookie).toMatch(/^sh_session=[^;]+$/);
  return r.cookie;
}

function mockAndreaniFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/Login')) {
      return new Response(JSON.stringify({ response: { accessToken: 'tok-andreani-ok' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/v1/Shipments')) {
      const parsed = new URL(url);
      const guia = parsed.searchParams.get('search') || 'GUIA-001';
      return new Response(
        JSON.stringify({
          response: {
            items: [
              {
                trackingNumber: guia,
                trackingStatus: 'En tránsito',
                status: 'En tránsito',
                deliveryMode: 'Domicilio',
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: `Unexpected URL: ${url}` }), { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function mockWooFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/wp-json/wc/v3/products')) {
      return new Response(
        JSON.stringify([
          {
            id: 101,
            sku: 'SKU-101',
            name: 'Producto Sync',
            price: '1500',
            stock_quantity: 5,
            status: 'publish',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/wp-json/wc/v3/customers')) {
      return new Response(
        JSON.stringify([
          {
            id: 202,
            first_name: 'María',
            last_name: 'Gómez',
            email: 'maria@example.com',
            billing: { first_name: 'María', last_name: 'Gómez', email: 'maria@example.com' },
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubMemoryLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => {
      store.clear();
    }),
    key: vi.fn((index: number) => Array.from(store.keys())[index] ?? null),
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('localStorage', storage);
  return { store, storage };
}

function stubMemoryIndexedDb() {
  const copies = new Map<string, { filename: string; date: string; size: number; data: unknown }>();
  const makeRequest = (result: unknown) => {
    const req: { result: unknown; error: null; onsuccess?: () => void; onerror?: () => void } = {
      result,
      error: null,
    };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const db = {
    close: vi.fn(),
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx = {
        error: null,
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
        objectStore: () => ({
          put: (item: { filename: string; date: string; size: number; data: unknown }) => {
            const req = makeRequest(item.filename);
            queueMicrotask(() => {
              copies.set(item.filename, structuredClone(item));
              tx.oncomplete?.();
            });
            return req;
          },
          get: (filename: string) => makeRequest(copies.get(filename)),
          getAll: () => makeRequest(Array.from(copies.values())),
          delete: (filename: string) => {
            copies.delete(filename);
            return makeRequest(undefined);
          },
        }),
      };
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', {
    open: () => makeRequest(db),
  });
  return { copies };
}

function crearBackupInput(autoBackup = true): BackupInput {
  const config: AppConfig = {
    canales: ['Local'],
    metodosPago: ['Efectivo'],
    ultimoNumeroPresupuesto: 1,
    puntoVentaPresupuesto: '0001',
    backup: { autoBackup, periodicity: 'daily' },
  };
  return {
    sales: [],
    catalog: [],
    budgets: [],
    customers: [],
    config,
    wooConfig: { url: '', consumerKey: '', consumerSecret: '', autoSync: false, conectado: false },
  };
}

function listarArchivosBackupEnDisco(): string[] {
  if (!fs.existsSync(backupsDir)) return [];
  return fs.readdirSync(backupsDir).filter((f) => f.startsWith('backup-') && f.endsWith('.json'));
}

beforeEach(() => {
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-feat004-'));
  dataDir = path.join(dirBase, 'data');
  backupsDir = path.join(dirBase, 'backups');
  logFile = path.join(dirBase, 'andreani_error.log');
  fs.mkdirSync(dataDir, { recursive: true });

  const usuarios = (Object.entries(USUARIOS) as [Rol, string][]).map(([rol, usuario]) => ({
    usuario,
    rol,
    ...crearCredencial(PASSWORD),
  }));
  fs.writeFileSync(path.join(dataDir, 'usuarios.json'), JSON.stringify(usuarios), 'utf-8');

  reloj = INICIO;
  servicio = createVentasService({ dataDir, now: () => reloj });
  wooService = createWooService({ dataDir, schedulerEnabled: true, log: SILENT_LOG });
  resetServerSessionPauseForTests();
  clearAndreaniTrackingCache();
});

afterEach(() => {
  resetServerSessionPauseForTests();
  clearAndreaniTrackingCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fs.rmSync(dirBase, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Main Flow
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-004 Main Flow', () => {
  it.each<Rol>(['ADMIN', 'OPERADOR'])(
    'FEAT-ENTREGAS-004 Main Flow: %s inicia sesión en POST /api/auth/login, obtiene sh_session y accede a backup, woo status y andreani bulk con 200',
    async (rol) => {
      const fetchMock = mockAndreaniFetch();
      const login = await loginComo(rol);
      expect(login.status).toBe(200);
      expect(login.setCookie).toMatch(/^sh_session=[^;]+/);

      const saveRes = await pedir('POST', '/api/backup', {
        cookie: login.cookie,
        body: { sales: [{ id: 'V-1' }], rol },
      });
      expect(saveRes.status).toBe(200);
      expect(saveRes.json.success).toBe(true);
      expect(saveRes.json.filename).toMatch(/^backup-.*\.json$/);

      const listRes = await pedir('GET', '/api/backup/list', { cookie: login.cookie });
      expect(listRes.status).toBe(200);
      expect(listRes.json.some((item: { filename: string }) => item.filename === saveRes.json.filename)).toBe(true);

      const wooStatusRes = await pedir('GET', '/api/woo/status', { cookie: login.cookie });
      expect(wooStatusRes.status).toBe(200);
      expect(wooStatusRes.json).toMatchObject({ configured: false, hasCredentials: false });

      const andreaniRes = await pedir('POST', '/api/tracking/andreani/bulk', {
        cookie: login.cookie,
        headers: { 'x-andreani-hash': siguienteHashAndreani() },
        body: { trackingNumbers: ['AND-100'] },
      });
      expect(andreaniRes.status).toBe(200);
      expect(andreaniRes.json).toHaveLength(1);
      expect(andreaniRes.json[0]).toMatchObject({ tracking_number: 'AND-100', tracking_status: 'En tránsito' });
      expect(fetchMock).toHaveBeenCalled();
    }
  );
});

// ---------------------------------------------------------------------------
// Alternative Flows (AF-01, AF-02, AF-03)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-004 Alternative Flows', () => {
  it('FEAT-ENTREGAS-004 AF-01: sin cookie, cookie inválida o sesión vencida (>12h) responden 401 sin escribir backup, sin cambiar config Woo y sin llamar a Andreani', async () => {
    const adminCookie = await sesion('ADMIN');
    const cfgInicial = await pedir('POST', '/api/woo/config', {
      cookie: adminCookie,
      body: WOO_CONFIG_VALIDA,
    });
    expect(cfgInicial.status).toBe(200);

    const cookieVencida = await sesion('OPERADOR');
    reloj += DURACION_SESION_MS + 1; // > 12 horas

    const fetchMock = mockAndreaniFetch();

    const casos: Array<{ etiqueta: string; cookie?: string }> = [
      { etiqueta: 'sin cookie', cookie: undefined },
      { etiqueta: 'cookie inválida', cookie: 'sh_session=token-invalido-000' },
      { etiqueta: 'sesión vencida >12h', cookie: cookieVencida },
    ];

    for (const caso of casos) {
      const rBackup = await pedir('POST', '/api/backup', {
        cookie: caso.cookie,
        body: { sales: [{ id: 'NO-DEBE-GUARDARSE' }] },
      });
      expect(rBackup.status, caso.etiqueta).toBe(401);

      const rWooCfg = await pedir('POST', '/api/woo/config', {
        cookie: caso.cookie,
        body: { ...WOO_CONFIG_VALIDA, url: 'https://intruso.example' },
      });
      expect(rWooCfg.status, caso.etiqueta).toBe(401);

      const rAndreani = await pedir('POST', '/api/tracking/andreani/bulk', {
        cookie: caso.cookie,
        headers: { 'x-andreani-hash': siguienteHashAndreani() },
        body: { trackingNumbers: ['NO-CONSULTAR'] },
      });
      expect(rAndreani.status, caso.etiqueta).toBe(401);
    }

    expect(listarArchivosBackupEnDisco()).toEqual([]);
    const wooConfigDisco = JSON.parse(fs.readFileSync(path.join(dataDir, 'woo-config.json'), 'utf-8'));
    expect(wooConfigDisco.url).toBe(WOO_CONFIG_VALIDA.url);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('FEAT-ENTREGAS-004 AF-02: rol sin permiso recibe 403 sin efectos secundarios (OPERADOR en restore/woo config; REPARTO en backup/woo/andreani)', async () => {
    const adminCookie = await sesion('ADMIN');
    const operadorCookie = await sesion('OPERADOR');
    const repartoCookie = await sesion('REPARTO');

    const backupCreado = await pedir('POST', '/api/backup', {
      cookie: adminCookie,
      body: { sales: [{ id: 'V-ORIG' }] },
    });
    expect(backupCreado.status).toBe(200);
    const cantidadInicialBackups = listarArchivosBackupEnDisco().length;

    const cfgInicial = await pedir('POST', '/api/woo/config', {
      cookie: adminCookie,
      body: WOO_CONFIG_VALIDA,
    });
    expect(cfgInicial.status).toBe(200);

    const fetchMock = mockAndreaniFetch();

    // OPERADOR en rutas reservadas a ADMIN
    const opRestore = await pedir('POST', '/api/backup/restore', {
      cookie: operadorCookie,
      body: { filename: backupCreado.json.filename },
    });
    expect(opRestore.status).toBe(403);

    const opSetWoo = await pedir('POST', '/api/woo/config', {
      cookie: operadorCookie,
      body: { ...WOO_CONFIG_VALIDA, url: 'https://cambio-no-autorizado.example' },
    });
    expect(opSetWoo.status).toBe(403);

    const opDelWoo = await pedir('DELETE', '/api/woo/config', { cookie: operadorCookie });
    expect(opDelWoo.status).toBe(403);

    // REPARTO en backup, woo y andreani
    const repBackup = await pedir('POST', '/api/backup', {
      cookie: repartoCookie,
      body: { sales: [{ id: 'NO-GUARDAR' }] },
    });
    expect(repBackup.status).toBe(403);

    const repWoo = await pedir('POST', '/api/woo/config', {
      cookie: repartoCookie,
      body: { ...WOO_CONFIG_VALIDA, url: 'https://reparto-no-autorizado.example' },
    });
    expect(repWoo.status).toBe(403);

    const repAndreani = await pedir('POST', '/api/tracking/andreani/bulk', {
      cookie: repartoCookie,
      headers: { 'x-andreani-hash': siguienteHashAndreani() },
      body: { trackingNumbers: ['REP-001'] },
    });
    expect(repAndreani.status).toBe(403);

    // Sin efectos secundarios
    expect(listarArchivosBackupEnDisco()).toHaveLength(cantidadInicialBackups);
    const wooConfigDisco = JSON.parse(fs.readFileSync(path.join(dataDir, 'woo-config.json'), 'utf-8'));
    expect(wooConfigDisco.url).toBe(WOO_CONFIG_VALIDA.url);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('FEAT-ENTREGAS-004 AF-03: sesión vencida (401) y fallo de red pausan backups automáticos, WooCommerce y Andreani con aviso, bloquean nuevas llamadas automáticas, reanudan al reingresar y dejan funcionando la operación local', async () => {
    const { store } = stubMemoryLocalStorage();
    const { copies } = stubMemoryIndexedDb();
    const input = crearBackupInput(true);

    // Escenario 1: sesión vencida (401)
    const fetch401 = vi.fn(async () => new Response(JSON.stringify({ error: 'Sesión vencida' }), { status: 401 }));
    vi.stubGlobal('fetch', fetch401);

    await expect(saveToBackend(createBackupState(input))).rejects.toThrow();
    reportServerApiFailure('woo', 401);
    await expect(fetchAndreaniTrackingsBulk(['G-401'], 'hash-af03-1', true)).rejects.toThrow();

    const estado401 = getServerSessionPauseState();
    expect(isServerServicesPaused()).toBe(true);
    expect(estado401.reason).toBe('session_expired');
    expect(estado401.notice).toBeTruthy();
    expect(estado401.pausedServices).toEqual({ backups: true, woo: true, andreani: true });

    // Mientras está pausado, checkAndTriggerAutoBackup evita nuevas llamadas al servidor
    fetch401.mockClear();
    const autoPausado = await checkAndTriggerAutoBackup(20, input.config, input);
    expect(autoPausado).toEqual({ triggered: false, paused: true });
    expect(fetch401).not.toHaveBeenCalled();

    // La operación local (localStorage + IndexedDB) sigue funcionando con normalidad
    localStorage.setItem('venta_local_af03', JSON.stringify({ id: 'V-LOCAL-1' }));
    expect(JSON.parse(store.get('venta_local_af03') || '{}')).toEqual({ id: 'V-LOCAL-1' });
    await saveToIndexedDb('backup-local-af03.json', createBackupState(input));
    const idbList = await listFromIndexedDb();
    expect(idbList.some((b) => b.filename === 'backup-local-af03.json')).toBe(true);
    expect(copies.has('backup-local-af03.json')).toBe(true);

    // Al reingresar limpia la pausa y dispara onServerSessionResume
    const onResumeSpy = vi.fn();
    onServerSessionResume(onResumeSpy);

    const loginOkFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ usuario: 'Operador', rol: 'OPERADOR' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );
    const reingreso = await reenterServerSession('Operador', PASSWORD, loginOkFetch);
    expect(reingreso.ok).toBe(true);
    expect(isServerServicesPaused()).toBe(false);
    expect(getServerSessionPauseState().notice).toBeNull();
    expect(onResumeSpy).toHaveBeenCalledTimes(1);
    expect(onResumeSpy).toHaveBeenCalledWith({ pendingAutoBackup: true });

    // Escenario 2: fallo de red (TypeError('Failed to fetch'))
    const fetchOffline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchOffline);

    await expect(fetchAndreaniTrackingsBulk(['G-OFF'], 'hash-af03-2', true)).rejects.toThrow('Failed to fetch');
    reportServerApiFailure('woo', new TypeError('Failed to fetch'));
    reportServerApiFailure('backups', new TypeError('Failed to fetch'));

    const estadoOffline = getServerSessionPauseState();
    expect(isServerServicesPaused()).toBe(true);
    expect(estadoOffline.reason).toBe('offline');
    expect(estadoOffline.notice).toBeTruthy();
    expect(estadoOffline.pausedServices).toEqual({ backups: true, woo: true, andreani: true });

    fetchOffline.mockClear();
    const autoOffline = await checkAndTriggerAutoBackup(20, input.config, input);
    expect(autoOffline).toEqual({ triggered: false, paused: true });
    expect(fetchOffline).not.toHaveBeenCalled();

    const reingresoOffline = await reenterServerSession('Operador', PASSWORD, loginOkFetch);
    expect(reingresoOffline.ok).toBe(true);
    expect(isServerServicesPaused()).toBe(false);
    expect(onResumeSpy).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Business Rules (BR-001 .. BR-007)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-004 Business Rules', () => {
  it('FEAT-ENTREGAS-004 BR-001: ninguna ruta /api/backup*, /api/woo* ni /api/tracking/andreani/* (incluidas subrutas desconocidas) se atiende sin sesión; Andreani permitido a OPERADOR y ADMIN', async () => {
    const rutasSinSesion: Array<[string, string]> = [
      ['GET', '/api/backup/list'],
      ['POST', '/api/backup'],
      ['POST', '/api/backup/restore'],
      ['GET', '/api/backup/desconocida'],
      ['GET', '/api/woo/status'],
      ['GET', '/api/woo/snapshot'],
      ['POST', '/api/woo/config'],
      ['DELETE', '/api/woo/config'],
      ['POST', '/api/woo/sync'],
      ['GET', '/api/woo/otro'],
      ['POST', '/api/tracking/andreani/bulk'],
      ['GET', '/api/tracking/andreani/ABC123'],
      ['GET', '/api/tracking/andreani/bulk'],
      ['GET', '/api/tracking/andreani'],
    ];

    for (const [method, url] of rutasSinSesion) {
      const r = await pedir(method, url);
      expect(r.status, `${method} ${url} debe responder 401 sin sesión`).toBe(401);
    }

    mockAndreaniFetch();
    for (const rol of ['OPERADOR', 'ADMIN'] as const) {
      const cookie = await sesion(rol);
      const hash = siguienteHashAndreani();

      const bulk = await pedir('POST', '/api/tracking/andreani/bulk', {
        cookie,
        headers: { 'x-andreani-hash': hash },
        body: { trackingNumbers: ['ABC123'] },
      });
      expect(bulk.status, `${rol} bulk`).toBe(200);
      expect(bulk.json[0].tracking_number).toBe('ABC123');

      const single = await pedir('GET', '/api/tracking/andreani/ABC123', {
        cookie,
        headers: { 'x-andreani-hash': hash },
      });
      expect(single.status, `${rol} single`).toBe(200);
      expect(single.json.tracking_number).toBe('ABC123');
    }
  });

  it('FEAT-ENTREGAS-004 BR-002: POST /api/backup crea la carpeta data-* en disco, pero GET /api/backup/list no la incluye y POST /api/backup/restore (incluso ADMIN) rechaza con 404 leer data-*, data-*/usuarios.json o ../data/usuarios.json', async () => {
    const adminCookie = await sesion('ADMIN');
    const saved = await pedir('POST', '/api/backup', {
      cookie: adminCookie,
      body: { sales: [{ id: 'V-BR2' }] },
    });
    expect(saved.status).toBe(200);

    const backupFile: string = saved.json.filename;
    const dataFolder = backupFile.replace(/^backup-/, 'data-').replace(/\.json$/, '');
    expect(fs.existsSync(path.join(backupsDir, dataFolder))).toBe(true);
    expect(fs.existsSync(path.join(backupsDir, dataFolder, 'usuarios.json'))).toBe(true);

    const listRes = await pedir('GET', '/api/backup/list', { cookie: adminCookie });
    expect(listRes.status).toBe(200);
    const nombres = listRes.json.map((f: { filename: string }) => f.filename);
    expect(nombres).toContain(backupFile);
    expect(nombres.some((n: string) => n.startsWith('data-') || n.includes('usuarios.json'))).toBe(false);

    const intentosProhibidos = [
      dataFolder,
      `${dataFolder}/usuarios.json`,
      `${dataFolder}\\usuarios.json`,
      '../data/usuarios.json',
      '..\\data\\usuarios.json',
    ];
    for (const filename of intentosProhibidos) {
      const r = await pedir('POST', '/api/backup/restore', {
        cookie: adminCookie,
        body: { filename },
      });
      expect(r.status, `restore ${filename}`).toBe(404);
      expect(r.texto).not.toContain('hash');
    }
  });

  it('FEAT-ENTREGAS-004 BR-003: handleApiRequest protege por defecto backup, woo y andreani sin requerir flags opcionales', async () => {
    // Llamada directa con las opciones mínimas (sin inyectar ventas, woo ni flags de seguridad),
    // exactamente igual que en server.js y vite.config.ts.
    const rutas: Array<[string, string]> = [
      ['GET', '/api/backup/list'],
      ['POST', '/api/backup'],
      ['GET', '/api/woo/status'],
      ['POST', '/api/woo/config'],
      ['POST', '/api/tracking/andreani/bulk'],
      ['GET', '/api/tracking/andreani/XYZ999'],
    ];

    for (const [method, url] of rutas) {
      const req: any = Object.assign(Readable.from([]), { method, url, headers: {} });
      const res: any = {
        status: 0,
        headers: {} as Record<string, string>,
        texto: '',
        writeHead(status: number, h: Record<string, string> = {}) {
          this.status = status;
          this.headers = h;
          return this;
        },
        end(chunk?: string) {
          if (chunk) this.texto += chunk;
        },
      };
      const atendida = await handleApiRequest(req, res, { dataDir, backupsDir, logFile });
      expect(atendida).toBe(true);
      expect(res.status, `default ${method} ${url}`).toBe(401);
    }
  });

  it('FEAT-ENTREGAS-004 BR-004: OPERADOR y ADMIN pueden listar y subir backups; solo ADMIN puede restaurar (OPERADOR recibe 403)', async () => {
    const operadorCookie = await sesion('OPERADOR');
    const adminCookie = await sesion('ADMIN');
    const payload = { sales: [{ id: 'V-BR4' }] };

    const opPost = await pedir('POST', '/api/backup', { cookie: operadorCookie, body: payload });
    expect(opPost.status).toBe(200);
    const opList = await pedir('GET', '/api/backup/list', { cookie: operadorCookie });
    expect(opList.status).toBe(200);
    expect(opList.json.length).toBeGreaterThanOrEqual(1);

    const opRestore = await pedir('POST', '/api/backup/restore', {
      cookie: operadorCookie,
      body: { filename: opPost.json.filename },
    });
    expect(opRestore.status).toBe(403);

    const adminPost = await pedir('POST', '/api/backup', { cookie: adminCookie, body: payload });
    expect(adminPost.status).toBe(200);
    const adminList = await pedir('GET', '/api/backup/list', { cookie: adminCookie });
    expect(adminList.status).toBe(200);
    const adminRestore = await pedir('POST', '/api/backup/restore', {
      cookie: adminCookie,
      body: { filename: adminPost.json.filename },
    });
    expect(adminRestore.status).toBe(200);
    expect(adminRestore.json).toEqual(payload);
  });

  it('FEAT-ENTREGAS-004 BR-005: solo ADMIN puede POST/DELETE /api/woo/config (OPERADOR recibe 403); OPERADOR y ADMIN pueden status, snapshot y sync', async () => {
    mockWooFetch();
    const operadorCookie = await sesion('OPERADOR');
    const adminCookie = await sesion('ADMIN');

    expect((await pedir('POST', '/api/woo/config', { cookie: operadorCookie, body: WOO_CONFIG_VALIDA })).status).toBe(
      403
    );
    expect((await pedir('DELETE', '/api/woo/config', { cookie: operadorCookie })).status).toBe(403);

    expect((await pedir('POST', '/api/woo/config', { cookie: adminCookie, body: WOO_CONFIG_VALIDA })).status).toBe(200);

    for (const [rol, cookie] of [
      ['OPERADOR', operadorCookie],
      ['ADMIN', adminCookie],
    ] as const) {
      expect((await pedir('GET', '/api/woo/status', { cookie })).status, `${rol} status`).toBe(200);
      expect((await pedir('GET', '/api/woo/snapshot', { cookie })).status, `${rol} snapshot`).toBe(200);
      const syncRes = await pedir('POST', '/api/woo/sync', { cookie, body: { products: [], customers: [] } });
      expect(syncRes.status, `${rol} sync`).toBe(200);
      expect(syncRes.json.ok).toBe(true);
    }

    const delRes = await pedir('DELETE', '/api/woo/config', { cookie: adminCookie });
    expect(delRes.status).toBe(200);
    expect(delRes.json.status.configured).toBe(false);
  });

  it('FEAT-ENTREGAS-004 BR-006: REPARTO recibe 403 en todas las rutas de backup, WooCommerce y Andreani', async () => {
    const repartoCookie = await sesion('REPARTO');
    const rutasProhibidas: Array<[string, string, unknown?]> = [
      ['GET', '/api/backup/list'],
      ['POST', '/api/backup', { sales: [] }],
      ['POST', '/api/backup/restore', { filename: 'backup-2026-12-18-10-00-00.json' }],
      ['GET', '/api/woo/status'],
      ['GET', '/api/woo/snapshot'],
      ['POST', '/api/woo/config', WOO_CONFIG_VALIDA],
      ['DELETE', '/api/woo/config'],
      ['POST', '/api/woo/sync', { products: [], customers: [] }],
      ['POST', '/api/tracking/andreani/bulk', { trackingNumbers: ['ABC123'] }],
      ['GET', '/api/tracking/andreani/ABC123'],
    ];

    for (const [method, url, body] of rutasProhibidas) {
      const r = await pedir(method, url, {
        cookie: repartoCookie,
        body,
        headers: { 'x-andreani-hash': siguienteHashAndreani() },
      });
      expect(r.status, `REPARTO en ${method} ${url}`).toBe(403);
    }
  });

  it('FEAT-ENTREGAS-004 BR-007 (frontend): 401/sin conexión pausa backups automáticos, WooCommerce y Andreani con aviso, reanuda al reingresar y nunca persiste la contraseña', async () => {
    const { store } = stubMemoryLocalStorage();
    clearSystemLogs();
    const secreto = 'ClaveUltraSecreta-BR007!';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Sesión vencida' }), { status: 401 }))
    );

    await expect(fetchAndreaniTrackingsBulk(['GUIA-BR007'], 'hash-br007', true)).rejects.toMatchObject({
      status: 401,
    });
    reportServerApiFailure('woo', 401);
    reportServerApiFailure('backups', 401);

    const estadoPausado = getServerSessionPauseState();
    expect(isServerServicesPaused()).toBe(true);
    expect(estadoPausado.reason).toBe('session_expired');
    expect(estadoPausado.pausedServices).toEqual({ backups: true, woo: true, andreani: true });
    expect(estadoPausado.notice).toBeTruthy();

    const resumeSpy = vi.fn();
    onServerSessionResume(resumeSpy);

    const loginFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ usuario: 'Admin', rol: 'ADMIN' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );
    const reingreso = await reenterServerSession('Admin', secreto, loginFetch);
    expect(reingreso.ok).toBe(true);
    expect(isServerServicesPaused()).toBe(false);
    expect(resumeSpy).toHaveBeenCalledTimes(1);

    // La contraseña nunca se persiste en estado en memoria, localStorage ni logs del sistema
    expect(JSON.stringify(getServerSessionPauseState())).not.toContain(secreto);
    expect(JSON.stringify(Array.from(store.entries()))).not.toContain(secreto);
    expect(JSON.stringify(getSystemLogs())).not.toContain(secreto);
  });

  it('FEAT-ENTREGAS-004 BR-007 (backend): el temporizador WooCommerce del servidor (woo.runSyncIfDue) sigue ejecutándose aunque la sesión HTTP haya vencido (>12h)', async () => {
    const adminCookie = await sesion('ADMIN');
    const cfgRes = await pedir('POST', '/api/woo/config', {
      cookie: adminCookie,
      body: WOO_CONFIG_VALIDA,
    });
    expect(cfgRes.status).toBe(200);

    // Vence la sesión HTTP del usuario (> 12h)
    reloj += DURACION_SESION_MS + 60_000;
    const statusExpirado = await pedir('GET', '/api/woo/status', { cookie: adminCookie });
    expect(statusExpirado.status).toBe(401);

    // El temporizador interno del servidor sigue ejecutándose sin depender de la sesión HTTP
    mockWooFetch();
    const tick = await wooService.runSyncIfDue(reloj);
    expect(tick).toMatchObject({ ran: true, ok: true });
    const snapshot = wooService.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot.products).toHaveLength(1);
    expect(snapshot.customers).toHaveLength(1);
    expect(wooService.getStatus(reloj).lastSync).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Acceptance Criteria (AC-001 .. AC-008)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-004 Acceptance Criteria', () => {
  it('FEAT-ENTREGAS-004 AC-001: GIVEN servidor y petición sin sesión WHEN llama a /api/backup* THEN responde 401 y no ejecuta la operación', async () => {
    expect((await pedir('GET', '/api/backup/list')).status).toBe(401);
    expect((await pedir('POST', '/api/backup', { body: { sales: [{ id: 'NO' }] } })).status).toBe(401);
    expect((await pedir('POST', '/api/backup/restore', { body: { filename: 'backup-x.json' } })).status).toBe(401);
    expect(listarArchivosBackupEnDisco()).toEqual([]);
  });

  it('FEAT-ENTREGAS-004 AC-002: GIVEN servidor y petición sin sesión WHEN llama a /api/woo* o /api/tracking/andreani/* THEN responde 401 y no ejecuta la operación', async () => {
    const fetchMock = mockAndreaniFetch();

    expect((await pedir('GET', '/api/woo/status')).status).toBe(401);
    expect((await pedir('GET', '/api/woo/snapshot')).status).toBe(401);
    expect((await pedir('POST', '/api/woo/config', { body: WOO_CONFIG_VALIDA })).status).toBe(401);
    expect((await pedir('DELETE', '/api/woo/config')).status).toBe(401);
    expect((await pedir('POST', '/api/woo/sync')).status).toBe(401);
    expect(
      (
        await pedir('POST', '/api/tracking/andreani/bulk', {
          headers: { 'x-andreani-hash': siguienteHashAndreani() },
          body: { trackingNumbers: ['AC002-1'] },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await pedir('GET', '/api/tracking/andreani/AC002-1', {
          headers: { 'x-andreani-hash': siguienteHashAndreani() },
        })
      ).status
    ).toBe(401);

    expect(fs.existsSync(path.join(dataDir, 'woo-config.json'))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('FEAT-ENTREGAS-004 AC-003: GIVEN servidor y sesión ADMIN válida WHEN intenta descargar por HTTP la copia de data/ THEN no obtiene su contenido', async () => {
    const adminCookie = await sesion('ADMIN');
    const saved = await pedir('POST', '/api/backup', { cookie: adminCookie, body: { sales: [] } });
    expect(saved.status).toBe(200);

    const dataFolder = saved.json.filename.replace(/^backup-/, 'data-').replace(/\.json$/, '');
    const usuariosReales = JSON.parse(fs.readFileSync(path.join(dataDir, 'usuarios.json'), 'utf-8'));
    const hashReal: string = usuariosReales[0].hash;

    const r1 = await pedir('POST', '/api/backup/restore', {
      cookie: adminCookie,
      body: { filename: `${dataFolder}/usuarios.json` },
    });
    const r2 = await pedir('POST', '/api/backup/restore', {
      cookie: adminCookie,
      body: { filename: dataFolder },
    });
    const r3 = await pedir('POST', '/api/backup/restore', {
      cookie: adminCookie,
      body: { filename: '../data/usuarios.json' },
    });
    const r4 = await pedir('GET', `/api/backup/${dataFolder}/usuarios.json`, { cookie: adminCookie });

    for (const r of [r1, r2, r3, r4]) {
      expect(r.status).toBe(404);
      expect(r.texto).not.toContain(hashReal);
    }
  });

  it('FEAT-ENTREGAS-004 AC-004: GIVEN sesión OPERADOR WHEN POST /api/backup/restore THEN responde 403', async () => {
    const adminCookie = await sesion('ADMIN');
    const operadorCookie = await sesion('OPERADOR');
    const saved = await pedir('POST', '/api/backup', { cookie: adminCookie, body: { sales: [{ id: 'V-AC4' }] } });
    expect(saved.status).toBe(200);

    const res = await pedir('POST', '/api/backup/restore', {
      cookie: operadorCookie,
      body: { filename: saved.json.filename },
    });
    expect(res.status).toBe(403);
    expect(res.texto).not.toContain('V-AC4');
  });

  it('FEAT-ENTREGAS-004 AC-005: GIVEN sesión OPERADOR WHEN POST /api/woo/config THEN responde 403 y la configuración no cambia', async () => {
    const adminCookie = await sesion('ADMIN');
    const operadorCookie = await sesion('OPERADOR');

    expect((await pedir('POST', '/api/woo/config', { cookie: adminCookie, body: WOO_CONFIG_VALIDA })).status).toBe(200);

    const res = await pedir('POST', '/api/woo/config', {
      cookie: operadorCookie,
      body: { ...WOO_CONFIG_VALIDA, url: 'https://otra-tienda.example', intervalHours: 6 },
    });
    expect(res.status).toBe(403);

    const status = await pedir('GET', '/api/woo/status', { cookie: adminCookie });
    expect(status.status).toBe(200);
    expect(status.json.url).toBe(WOO_CONFIG_VALIDA.url);
    expect(status.json.intervalHours).toBe(WOO_CONFIG_VALIDA.intervalHours);
  });

  it('FEAT-ENTREGAS-004 AC-006: GIVEN sesión REPARTO WHEN GET /api/backup/list THEN responde 403', async () => {
    const repartoCookie = await sesion('REPARTO');
    const res = await pedir('GET', '/api/backup/list', { cookie: repartoCookie });
    expect(res.status).toBe(403);
  });

  it('FEAT-ENTREGAS-004 AC-007: GIVEN sesión OPERADOR WHEN POST /api/woo/sync THEN la sincronización se ejecuta (200)', async () => {
    const adminCookie = await sesion('ADMIN');
    const operadorCookie = await sesion('OPERADOR');
    expect((await pedir('POST', '/api/woo/config', { cookie: adminCookie, body: WOO_CONFIG_VALIDA })).status).toBe(200);

    mockWooFetch();
    const res = await pedir('POST', '/api/woo/sync', {
      cookie: operadorCookie,
      body: { products: [], customers: [] },
    });
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
    expect(res.json.products).toBe(1);
    expect(res.json.customers).toBe(1);
  });

  it('FEAT-ENTREGAS-004 AC-008: GIVEN app con sesión vencida y backups automáticos activos WHEN corresponde checkAndTriggerAutoBackup THEN se pausa con aviso y al reingresar ejecuta el backup pendiente y limpia pendingAutoBackup', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubMemoryLocalStorage();
    stubMemoryIndexedDb();
    const input = crearBackupInput(true);

    // 1) Sesión vencida: /api/backup devuelve 401 al dispararse el backup automático
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target === '/api/backup') {
        return new Response(JSON.stringify({ error: 'Sesión vencida' }), { status: 401 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const autoRes = await checkAndTriggerAutoBackup(20, input.config, input);
    expect(autoRes).toEqual({ triggered: false, paused: true });

    const estadoPausado = getServerSessionPauseState();
    expect(isServerServicesPaused()).toBe(true);
    expect(estadoPausado.reason).toBe('session_expired');
    expect(estadoPausado.pendingAutoBackup).toBe(true);
    expect(estadoPausado.notice).toBeTruthy();

    // 2) Al reingresar, el callback registrado ejecuta el backup pendiente y limpia pendingAutoBackup
    let backupReanudado: Awaited<ReturnType<typeof runBackup>> | null = null;
    onServerSessionResume(async ({ pendingAutoBackup }) => {
      if (pendingAutoBackup) {
        backupReanudado = await runBackup(input);
      }
    });

    const fetchReanudado = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target === '/api/auth/login') {
        return new Response(JSON.stringify({ usuario: 'Operador', rol: 'OPERADOR' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target === '/api/backup') {
        return new Response(
          JSON.stringify({
            success: true,
            filename: 'backup-reanudado-ac008.json',
            timestamp: new Date().toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchReanudado);

    const reingreso = await reenterServerSession('Operador', PASSWORD);
    expect(reingreso.ok).toBe(true);
    expect(isServerServicesPaused()).toBe(false);
    expect(getServerSessionPauseState().pendingAutoBackup).toBe(false);
    expect(getServerSessionPauseState().notice).toBeNull();
    expect(backupReanudado).not.toBeNull();
    expect(backupReanudado?.successServer).toBe(true);
    expect(backupReanudado?.filename).toBe('backup-reanudado-ac008.json');
  });
});
