/**
 * FEAT-AUTH-003: Login unificado local/servidor con selector de avatares,
 * PIN en red local y gestión unificada de usuarios.
 *
 * Cada test referencia explícitamente el criterio del contrato que verifica
 * (Main Flow, AF-01..AF-05, BR-001..BR-007, AC-001..AC-007).
 * Todo corre contra una instancia real de `createVentasService` + servidor HTTP
 * efímero en directorios temporales aislados (`fs.mkdtempSync`).
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApiRequest } from '../../api-handlers.js';
import {
  crearCredencial,
  crearCredencialPin,
  createVentasService,
  DURACION_SESION_MS,
  esOrigenRedLocal,
} from '../../server-ventas.js';
import type { AppUser, SecurityConfig, UserRole } from '../types';
import {
  checkServerAuthMe,
  getLastSelectedUsername,
  LAST_SELECTED_USER_KEY,
  listServerUsers,
  loginServerWithPassword,
  loginServerWithPin,
  resolveStartupGateDecision,
  setLastSelectedUsername,
  syncServerUserDelete,
  syncServerUserUpsert,
  unifiedAuthenticate,
} from '../services/unifiedAuthService';
import {
  authenticateUserWithPin,
  createUser,
  deleteUser,
  getActiveSessionUser,
  getUsers,
  saveUsers,
  setActiveSessionUser,
  updateUser,
} from '../services/userService';
import {
  getServerSessionPauseState,
  isServerServicesPaused,
  reenterServerSession,
  reportServerApiFailure,
  resetServerSessionPauseForTests,
} from '../services/serverSessionPause';
import { loadVentasSyncState, saveVentasSyncState } from '../services/ventasSyncService';
import {
  getDefaultAvatarIdForUser,
  getUserInitials,
  resolveUserAvatar,
  suggestUnusedAvatarId,
  USER_AVATAR_PRESETS,
} from '../utils/userAvatars';
import { hashPassword, hashPin } from '../utils/security';
import { UserAvatar } from '../components/UserAvatar';
import { AuthModal } from '../components/AuthModal';
import { Header } from '../components/Header';
import { ConfigUsersTab } from '../components/config/ConfigUsersTab';
import { ServerSessionBanner } from '../components/ServerSessionBanner';
import { VentasSyncBadge } from '../components/VentasSyncIndicator';

const ADMIN_PASS = 'ClaveAdminSegura!2026';
const ADMIN_PIN = '1357';
const OPERADOR_PASS = 'ClaveOperadorSegura!2026';
const OPERADOR_PIN = '2468';
const REPARTO_PASS = 'ClaveRepartoSegura!2026';
const REPARTO_PIN = '9753';
const INICIO_MS = Date.parse('2026-12-22T12:00:00.000Z');
const RETENTION_OFF = { maxFiles: 0, minAgeDays: 0 };
const NOOP = () => {};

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
  getLastSetCookie: () => string | null;
  clearCookie: () => void;
  clearRequests: () => void;
}

function createCookieClient(serverBaseUrl: string, extraHeaders: Record<string, string> = {}): CookieClient {
  let cookieHeader = '';
  let lastSetCookie: string | null = null;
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
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    if (cookieHeader) {
      headers.set('cookie', cookieHeader);
    }

    const response = await globalThis.fetch(targetUrl, { ...reqInit, headers });
    const setCookie = response.headers.get('set-cookie');
    lastSetCookie = setCookie;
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
    getLastSetCookie: () => lastSetCookie,
    clearCookie: () => {
      cookieHeader = '';
      lastSetCookie = null;
    },
    clearRequests: () => {
      requests.length = 0;
    },
  };
}

function createMemoryStorage() {
  const store: Record<string, string> = {};
  return {
    store,
    api: {
      getItem: (key: string) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
      setItem: (key: string, value: string) => {
        store[key] = String(value);
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        for (const k of Object.keys(store)) delete store[k];
      },
      key: (index: number) => Object.keys(store)[index] ?? null,
      get length() {
        return Object.keys(store).length;
      },
    } satisfies Storage,
  };
}

let dirBase: string;
let dataDir: string;
let backupsDir: string;
let logFile: string;
let reloj: number;
let ventasService: ReturnType<typeof createVentasService>;
let server: http.Server;
let baseUrl: string;
let localMem: ReturnType<typeof createMemoryStorage>;
let sessionMem: ReturnType<typeof createMemoryStorage>;

interface SyntheticReqOptions {
  cookie?: string;
  body?: unknown;
  headers?: Record<string, string>;
  remoteAddress?: string;
}

async function callApiDirect(method: string, url: string, options: SyntheticReqOptions = {}) {
  const texto = options.body === undefined ? undefined : JSON.stringify(options.body);
  const req = Object.assign(Readable.from(texto === undefined ? [] : [Buffer.from(texto)]), {
    method,
    url,
    headers: {
      ...(texto !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    socket: options.remoteAddress !== undefined ? { remoteAddress: options.remoteAddress } : {},
  });

  const res = {
    status: 0,
    headers: {} as Record<string, string>,
    body: '',
    writeHead(status: number, headers: Record<string, string> = {}) {
      this.status = status;
      this.headers = headers;
      return this;
    },
    end(chunk?: string) {
      if (chunk) this.body += chunk;
    },
  };

  const handled = await handleApiRequest(
    req as unknown as http.IncomingMessage,
    res as unknown as http.ServerResponse,
    {
      dataDir,
      backupsDir,
      logFile,
      retention: RETENTION_OFF,
      ventas: ventasService,
    }
  );
  expect(handled).toBe(true);
  return {
    status: res.status,
    headers: res.headers,
    json: res.body ? (JSON.parse(res.body) as Record<string, unknown>) : null,
  };
}

async function seedLocalUsers(): Promise<{
  admin: AppUser;
  operador: AppUser;
  reparto: AppUser;
  inactivo: AppUser;
}> {
  const admin: AppUser = {
    id: 'USR-001',
    username: 'admin',
    nombre: 'Gerardo Admin',
    rol: 'ADMIN',
    avatarId: 'indigo-shield',
    passwordHash: await hashPassword(ADMIN_PASS),
    pinHash: await hashPin(ADMIN_PIN),
    activo: true,
    creadoEn: '2026-01-01T10:00:00.000Z',
  };
  const operador: AppUser = {
    id: 'USR-002',
    username: 'operador',
    nombre: 'Lucía Mostrador',
    rol: 'OPERADOR',
    avatarId: 'emerald-store',
    passwordHash: await hashPassword(OPERADOR_PASS),
    pinHash: await hashPin(OPERADOR_PIN),
    activo: true,
    creadoEn: '2026-01-02T10:00:00.000Z',
  };
  const reparto: AppUser = {
    id: 'USR-003',
    username: 'reparto1',
    nombre: 'Carlos Chofer',
    rol: 'REPARTO',
    avatarId: 'amber-crown',
    passwordHash: await hashPassword(REPARTO_PASS),
    pinHash: await hashPin(REPARTO_PIN),
    activo: true,
    creadoEn: '2026-01-03T10:00:00.000Z',
  };
  const inactivo: AppUser = {
    id: 'USR-004',
    username: 'exoperador',
    nombre: 'Cuenta Suspendida',
    rol: 'OPERADOR',
    avatarId: 'rose-sparkles',
    passwordHash: await hashPassword('ClaveVieja!2026'),
    pinHash: await hashPin('4321'),
    activo: false,
    creadoEn: '2026-01-04T10:00:00.000Z',
  };
  saveUsers([admin, operador, reparto, inactivo]);
  return { admin, operador, reparto, inactivo };
}

function makeSecurityConfig(overrides: Partial<SecurityConfig> = {}): SecurityConfig {
  return {
    seguridadHabilitada: true,
    modoAutenticacion: 'hibrido_pin_o_password',
    tiempoInactividadMinutos: 15,
    modoProduccionVPS: false,
    bloquearSincronizacionWooCommerce: false,
    bloquearBorradoLogs: false,
    ...overrides,
  };
}

function writeServerUsersFile(
  entries: Array<{ usuario: string; rol: UserRole; password: string; pin?: string }>
): void {
  const records = entries.map((e) => ({
    usuario: e.usuario,
    rol: e.rol,
    ...crearCredencial(e.password),
    ...(e.pin ? crearCredencialPin(e.pin) : {}),
  }));
  fs.writeFileSync(path.join(dataDir, 'usuarios.json'), JSON.stringify(records, null, 2), 'utf-8');
}

function readServerUsersFile(): Array<Record<string, unknown>> {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'usuarios.json'), 'utf-8')) as Array<Record<string, unknown>>;
}

beforeEach(async () => {
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-featauth003-'));
  dataDir = path.join(dirBase, 'data');
  backupsDir = path.join(dirBase, 'backups');
  logFile = path.join(dirBase, 'andreani_error.log');
  fs.mkdirSync(dataDir, { recursive: true });

  writeServerUsersFile([
    { usuario: 'admin', rol: 'ADMIN', password: ADMIN_PASS, pin: ADMIN_PIN },
    { usuario: 'operador', rol: 'OPERADOR', password: OPERADOR_PASS, pin: OPERADOR_PIN },
    { usuario: 'reparto1', rol: 'REPARTO', password: REPARTO_PASS, pin: REPARTO_PIN },
  ]);

  reloj = INICIO_MS;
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

  localMem = createMemoryStorage();
  sessionMem = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: localMem.api,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: sessionMem.api,
    writable: true,
    configurable: true,
  });

  resetServerSessionPauseForTests();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetServerSessionPauseForTests();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dirBase, { recursive: true, force: true });
});

describe('FEAT-AUTH-003: Login unificado, avatares, PIN en red local y gestión unificada de usuarios', () => {
  // -------------------------------------------------------------------------
  // Main Flow
  // -------------------------------------------------------------------------
  it('FEAT-AUTH-003 Main Flow: flujo completo de compuerta de inicio, selector con avatares, ingreso unificado por PIN y contraseña, encabezado y CRUD ADMIN', async () => {
    const { admin, operador } = await seedLocalUsers();
    const client = createCookieClient(baseUrl);

    // Simular sync de ventas conectado con sesión vencida antes de abrir la app
    saveVentasSyncState({
      connected: true,
      hasEverConnected: true,
      sessionRequired: true,
      serverUser: 'admin',
      serverRol: 'ADMIN',
      lastSyncAt: null,
      lastError: 'Sesión vencida',
      pendingSync: false,
      pendingDeletions: [],
      pendingRestoreUids: null,
    });

    // Paso 1: Verificar /api/auth/me al abrir `/` (aún sin sesión) -> compuerta abierta
    const initialMe = await checkServerAuthMe(client.fetchImpl);
    expect(initialMe).toEqual({ status: 'unauthenticated' });
    const gateBeforeLogin = resolveStartupGateDecision({
      meResult: initialMe,
      isLocalLocked: true,
      needsServerSession: true,
    });
    expect(gateBeforeLogin).toEqual({
      openGate: true,
      serverAuthRequired: true,
      serverStatus: 'unauthenticated',
    });

    // Paso 3 y 4: Renderizar pantalla de Ingreso Unificado con tarjetas de perfiles activos (sin REPARTO ni inactivos)
    const authHtml = renderToStaticMarkup(
      <AuthModal
        isOpen
        isInitialLock
        serverAuthRequired
        serverStatus="unauthenticated"
        securityConfig={makeSecurityConfig()}
        onUnlock={NOOP}
        onUnlockSession={NOOP}
      />
    );
    expect(authHtml).toContain('data-profile-card="admin"');
    expect(authHtml).toContain('data-profile-card="operador"');
    expect(authHtml).not.toContain('data-profile-card="reparto1"');
    expect(authHtml).not.toContain('data-profile-card="exoperador"');
    expect(authHtml).toContain('data-avatar-id="indigo-shield"');
    expect(authHtml).toContain('data-avatar-id="emerald-store"');
    expect(authHtml).toContain('data-testid="selected-profile-banner"');
    expect(authHtml).toContain('PIN rápido');
    expect(authHtml).toContain('Contraseña');
    expect(authHtml).toContain('Otro usuario');
    expect(authHtml).not.toContain(ADMIN_PASS);
    expect(authHtml).not.toContain(ADMIN_PIN);

    // Paso 5a: Ingreso unificado en un solo paso con PIN desde red local
    const pinLogin = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(pinLogin.ok).toBe(true);
    expect(pinLogin.offlineMode).toBe(false);
    expect(pinLogin.localUser?.username).toBe('admin');
    expect(pinLogin.serverUser).toEqual({ usuario: 'admin', rol: 'ADMIN' });
    expect(client.getCookie()).toMatch(/^sh_session=/);
    expect(client.getLastSetCookie()).toContain('HttpOnly');
    expect(client.getLastSetCookie()).toContain('SameSite=Strict');
    expect(client.getLastSetCookie()).toContain(`Max-Age=${DURACION_SESION_MS / 1000}`);
    expect(getActiveSessionUser()?.username).toBe('admin');
    expect(getLastSelectedUsername()).toBe('admin');
    expect(isServerServicesPaused()).toBe(false);
    expect(loadVentasSyncState().sessionRequired).toBe(false);

    // Paso 2 y 6: Con sesión activa, GET /api/auth/me devuelve 200 y la compuerta deja pasar directo sin banners
    const activeMe = await checkServerAuthMe(client.fetchImpl);
    expect(activeMe).toEqual({ status: 'authenticated', user: { usuario: 'admin', rol: 'ADMIN' } });
    const gateAfterLogin = resolveStartupGateDecision({
      meResult: activeMe,
      isLocalLocked: false,
      needsServerSession: true,
    });
    expect(gateAfterLogin).toEqual({
      openGate: false,
      serverAuthRequired: false,
      serverStatus: 'authenticated',
    });

    // Encabezado muestra avatar identificador y nombre del usuario activo
    const headerHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={0}
        monthSalesCount={0}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        onLockApp={NOOP}
        currentRole="ADMIN"
        currentUser={pinLogin.localUser}
        wooConnected={false}
      />
    );
    expect(headerHtml).toContain('data-avatar-id="indigo-shield"');
    expect(headerHtml).toContain('Gerardo Admin');

    // Paso 7: Gestión unificada de usuarios como ADMIN contra /api/auth/users
    const upsertRes = await syncServerUserUpsert(
      'cajero',
      { rol: 'OPERADOR', password: 'ClaveCajero!2026', pin: '6543' },
      client.fetchImpl
    );
    expect(upsertRes.ok).toBe(true);
    if (upsertRes.ok) {
      expect(upsertRes.created).toBe(true);
      expect(upsertRes.user).toEqual({ usuario: 'cajero', rol: 'OPERADOR', hasPin: true });
    }
    const listRes = await listServerUsers(client.fetchImpl);
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.users.some((u) => u.usuario === 'cajero' && u.hasPin)).toBe(true);
    }
    const delRes = await syncServerUserDelete('cajero', client.fetchImpl);
    expect(delRes.ok).toBe(true);

    // Paso 5b: Ingreso unificado con Contraseña para OPERADOR
    const opClient = createCookieClient(baseUrl);
    const pwdLogin = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: operador,
      credential: OPERADOR_PASS,
      seguridadHabilitada: true,
      fetchImpl: opClient.fetchImpl,
    });
    expect(pwdLogin.ok).toBe(true);
    expect(pwdLogin.localUser?.username).toBe('operador');
    expect(pwdLogin.serverUser).toEqual({ usuario: 'operador', rol: 'OPERADOR' });
    expect(opClient.getCookie()).toMatch(/^sh_session=/);
  });

  // -------------------------------------------------------------------------
  // AF-01..AF-05
  // -------------------------------------------------------------------------
  it('FEAT-AUTH-003 AF-01: PIN desde IP pública devuelve 403 y cambia a Contraseña; PIN local sin vincular en servidor guía al usuario sin revelar secretos', async () => {
    const { admin } = await seedLocalUsers();

    // 1. Intento con PIN desde IP pública vía x-forwarded-for -> 403 sin cookie y switchToPassword: true
    const remoteClient = createCookieClient(baseUrl, { 'x-forwarded-for': '203.0.113.5' });
    const remoteRes = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: remoteClient.fetchImpl,
    });
    expect(remoteRes.ok).toBe(false);
    expect(remoteRes.reason).toBe('pin_remote_forbidden');
    expect(remoteRes.switchToPassword).toBe(true);
    expect(remoteClient.getCookie()).toBe('');
    expect(remoteClient.getLastSetCookie()).toBeNull();

    // Mismo 403 sin delatar si un usuario inexistente o sin PIN tiene PIN configurado
    const remoteUnknownRes = await loginServerWithPin('usuario_inexistente', '1234', remoteClient.fetchImpl);
    expect(remoteUnknownRes.ok).toBe(false);
    if ('reason' in remoteUnknownRes) {
      expect(remoteUnknownRes.status).toBe(403);
      expect(remoteUnknownRes.reason).toBe('pin_remote_forbidden');
    }

    // 2. Desde red local, usuario tiene PIN local válido pero NO registrado en el servidor (401)
    writeServerUsersFile([{ usuario: 'admin', rol: 'ADMIN', password: ADMIN_PASS }]);
    const localClient = createCookieClient(baseUrl);
    const unlinkedRes = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: localClient.fetchImpl,
    });
    expect(unlinkedRes.ok).toBe(false);
    expect(unlinkedRes.reason).toBe('pin_not_linked_on_server');
    expect(unlinkedRes.switchToPassword).toBe(true);
    expect(unlinkedRes.message).toMatch(/contraseña/i);
    expect(localClient.getCookie()).toBe('');
  });

  it('FEAT-AUTH-003 AF-02: servidor apagado o sin respuesta permite validar localmente (PIN y contraseña) o continuar sin bloquear cuando seguridad local está desactivada', async () => {
    const { admin } = await seedLocalUsers();
    const offlineFetch: typeof fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const meOffline = await checkServerAuthMe(offlineFetch);
    expect(meOffline).toEqual({ status: 'offline' });

    // Seguridad local desactivada -> no bloquea el arranque
    expect(
      resolveStartupGateDecision({
        meResult: meOffline,
        isLocalLocked: false,
        needsServerSession: true,
      })
    ).toEqual({
      openGate: false,
      serverAuthRequired: false,
      serverStatus: 'offline',
    });

    // Seguridad local activada -> abre compuerta local sin exigir servidor
    expect(
      resolveStartupGateDecision({
        meResult: meOffline,
        isLocalLocked: true,
        needsServerSession: true,
      })
    ).toEqual({
      openGate: true,
      serverAuthRequired: false,
      serverStatus: 'offline',
    });

    // Validación offline por PIN local
    const offlinePinOk = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: offlineFetch,
    });
    expect(offlinePinOk.ok).toBe(true);
    expect(offlinePinOk.offlineMode).toBe(true);
    expect(offlinePinOk.serverUser).toBeNull();
    expect(offlinePinOk.localUser?.username).toBe('admin');

    // Validación offline por contraseña local
    const offlinePwdOk = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: admin,
      credential: ADMIN_PASS,
      seguridadHabilitada: true,
      fetchImpl: offlineFetch,
    });
    expect(offlinePwdOk.ok).toBe(true);
    expect(offlinePwdOk.offlineMode).toBe(true);
    expect(offlinePwdOk.serverUser).toBeNull();
    expect(offlinePwdOk.localUser?.username).toBe('admin');

    // Credencial incorrecta offline -> rechaza
    const offlineWrong = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: '0000',
      seguridadHabilitada: true,
      fetchImpl: offlineFetch,
    });
    expect(offlineWrong.ok).toBe(false);
    expect(offlineWrong.reason).toBe('offline_invalid_local');

    // AuthModal muestra chip offline y botón discreto cuando seguridad local está desactivada
    const offlineModalHtml = renderToStaticMarkup(
      <AuthModal
        isOpen
        serverStatus="offline"
        securityConfig={makeSecurityConfig({ seguridadHabilitada: false })}
        onUnlock={NOOP}
        onContinueLocalOnly={NOOP}
      />
    );
    expect(offlineModalHtml).toContain('Sin conexión al servidor');
    expect(offlineModalHtml).toContain('Continuar solo en modo local');
  });

  it('FEAT-AUTH-003 AF-03: usuario REPARTO rechazado con 401 por PIN en servidor y revocado con POST /api/auth/logout si ingresa por contraseña en /', async () => {
    await seedLocalUsers();
    const client = createCookieClient(baseUrl);

    // Por PIN desde localhost -> 401 sin cookie
    const pinRawRes = await client.fetchImpl('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'reparto1', pin: REPARTO_PIN }),
    });
    expect(pinRawRes.status).toBe(401);
    expect(client.getCookie()).toBe('');
    expect(client.getLastSetCookie()).toBeNull();

    // Por contraseña desde Ingreso Unificado de `/` -> rechaza y llama a POST /api/auth/logout
    client.clearRequests();
    const pwdUnifiedRes = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: null,
      manualUsername: 'reparto1',
      credential: REPARTO_PASS,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(pwdUnifiedRes.ok).toBe(false);
    expect(pwdUnifiedRes.reason).toBe('reparto_forbidden');
    expect(pwdUnifiedRes.message).toContain('/reparto');
    expect(client.requests.some((r) => r.method === 'POST' && r.rawUrl === '/api/auth/logout')).toBe(true);
    expect(client.getCookie()).toBe('');

    const meAfter = await checkServerAuthMe(client.fetchImpl);
    expect(meAfter).toEqual({ status: 'unauthenticated' });
  });

  it('FEAT-AUTH-003 AF-04: sesión vencida durante la jornada (>12 h) mantiene ServerSessionBanner y VentasSyncIndicator como respaldo no bloqueante y permite reingresar', async () => {
    const client = createCookieClient(baseUrl);
    const loginRes = await loginServerWithPassword('admin', ADMIN_PASS, client.fetchImpl);
    expect(loginRes.ok).toBe(true);

    // Avanzar el reloj del servidor más allá de las 12 h
    reloj += DURACION_SESION_MS + 1000;
    const expiredMe = await checkServerAuthMe(client.fetchImpl);
    expect(expiredMe).toEqual({ status: 'unauthenticated' });

    // Reportar 401 en un servicio -> pausa servicios y muestra ServerSessionBanner
    reportServerApiFailure('woo', 401);
    expect(getServerSessionPauseState().reason).toBe('session_expired');

    const bannerHtml = renderToStaticMarkup(<ServerSessionBanner />);
    expect(bannerHtml).toContain('Sesión vencida en el servidor');
    expect(bannerHtml).toContain('Reingresar');

    const syncBadgeHtml = renderToStaticMarkup(<VentasSyncBadge status="requiere ingreso" />);
    expect(syncBadgeHtml).toContain('data-sync-status="requiere ingreso"');
    expect(syncBadgeHtml).toContain('requiere ingreso');

    // Reingresar desde el respaldo reanuda los servicios y oculta el banner
    const reenterRes = await reenterServerSession('admin', ADMIN_PASS, client.fetchImpl);
    expect(reenterRes.ok).toBe(true);
    expect(isServerServicesPaused()).toBe(false);
    expect(renderToStaticMarkup(<ServerSessionBanner />)).toBe('');
  });

  it('FEAT-AUTH-003 AF-05: /api/auth/users responde 401 sin cookie, 403 para OPERADOR/REPARTO, 400 al borrar propio ADMIN o último ADMIN y 404 para subruta desconocida', async () => {
    // 1. Sin cookie -> 401 en GET, PUT y DELETE
    const anonClient = createCookieClient(baseUrl);
    expect((await anonClient.fetchImpl('/api/auth/users')).status).toBe(401);
    expect(
      (
        await anonClient.fetchImpl('/api/auth/users/nuevo', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rol: 'OPERADOR', password: 'ClaveValida!1' }),
        })
      ).status
    ).toBe(401);
    expect((await anonClient.fetchImpl('/api/auth/users/operador', { method: 'DELETE' })).status).toBe(401);

    // 2. Con sesión OPERADOR -> 403
    const opClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('operador', OPERADOR_PASS, opClient.fetchImpl)).ok).toBe(true);
    expect((await opClient.fetchImpl('/api/auth/users')).status).toBe(403);
    expect(
      (
        await opClient.fetchImpl('/api/auth/users/nuevo', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rol: 'OPERADOR', password: 'ClaveValida!1' }),
        })
      ).status
    ).toBe(403);
    expect((await opClient.fetchImpl('/api/auth/users/admin', { method: 'DELETE' })).status).toBe(403);

    // 3. Con sesión REPARTO -> 403 (obteniendo cookie directa vía POST /api/auth/login)
    const repClient = createCookieClient(baseUrl);
    const repLoginRaw = await repClient.fetchImpl('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'reparto1', password: REPARTO_PASS }),
    });
    expect(repLoginRaw.status).toBe(200);
    expect((await repClient.fetchImpl('/api/auth/users')).status).toBe(403);
    expect((await repClient.fetchImpl('/api/auth/users/operador', { method: 'DELETE' })).status).toBe(403);

    // 4. Con sesión ADMIN -> no puede borrar su propio usuario (400) ni el último ADMIN (400)
    const adminClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('admin', ADMIN_PASS, adminClient.fetchImpl)).ok).toBe(true);

    const beforeUsers = readServerUsersFile();
    const deleteSelf = await adminClient.fetchImpl('/api/auth/users/admin', { method: 'DELETE' });
    expect(deleteSelf.status).toBe(400);
    expect(readServerUsersFile()).toEqual(beforeUsers);

    // Degradar propio ADMIN también responde 400
    const demoteSelf = await adminClient.fetchImpl('/api/auth/users/admin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'OPERADOR' }),
    });
    expect(demoteSelf.status).toBe(400);

    // Crear un segundo ADMIN, luego degradar al primer ADMIN y verificar protección del último ADMIN
    const createSecondAdmin = await adminClient.fetchImpl('/api/auth/users/admin2', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'ADMIN', password: 'ClaveAdmin2!2026' }),
    });
    expect(createSecondAdmin.status).toBe(201);

    // admin2 borra a admin -> ok (queda admin2 como único ADMIN)
    const admin2Client = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('admin2', 'ClaveAdmin2!2026', admin2Client.fetchImpl)).ok).toBe(true);
    expect((await admin2Client.fetchImpl('/api/auth/users/admin', { method: 'DELETE' })).status).toBe(200);

    // Ahora queda un único ADMIN (admin2): intentar borrarlo o degradarlo -> 400 sin modificar usuarios.json
    const snapshotLastAdmin = readServerUsersFile();
    expect((await admin2Client.fetchImpl('/api/auth/users/admin2', { method: 'DELETE' })).status).toBe(400);
    expect(readServerUsersFile()).toEqual(snapshotLastAdmin);

    // 5. Subruta desconocida /api/auth/desconocida -> 404 (con y sin cookie)
    expect((await anonClient.fetchImpl('/api/auth/desconocida')).status).toBe(404);
    expect((await admin2Client.fetchImpl('/api/auth/desconocida')).status).toBe(404);
  });

  // -------------------------------------------------------------------------
  // BR-001..BR-007
  // -------------------------------------------------------------------------
  it('FEAT-AUTH-003 BR-001: las tarjetas de perfiles en AuthModal salen solo del almacenamiento local (activos y != REPARTO) y no existe endpoint público de listado de usuarios', async () => {
    await seedLocalUsers();

    const html = renderToStaticMarkup(
      <AuthModal isOpen securityConfig={makeSecurityConfig()} onUnlock={NOOP} onUnlockSession={NOOP} />
    );
    expect(html).toContain('data-profile-card="admin"');
    expect(html).toContain('data-profile-card="operador"');
    expect(html).not.toContain('reparto1');
    expect(html).not.toContain('Carlos Chofer');
    expect(html).not.toContain('exoperador');
    expect(html).not.toContain('Cuenta Suspendida');

    // No existe endpoint HTTP público que liste usuarios del servidor
    const anon = createCookieClient(baseUrl);
    expect((await anon.fetchImpl('/api/auth/users')).status).toBe(401);
    expect((await anon.fetchImpl('/api/auth/profiles')).status).toBe(404);
  });

  it('FEAT-AUTH-003 BR-002: catálogo offline de 12 avatares, asignación determinista para usuarios sin avatarId, sugerencia sin repetir y banner de perfil seleccionado', async () => {
    // Catálogo de 12 presets únicos
    expect(USER_AVATAR_PRESETS).toHaveLength(12);
    const presetIds = new Set(USER_AVATAR_PRESETS.map((p) => p.id));
    expect(presetIds.size).toBe(12);

    // Usuario legacy sin avatarId recibe uno determinista válido
    const legacyA = { username: 'gerardo', nombre: 'Gerardo Maidana', avatarId: undefined };
    const legacyB = { username: 'valentina', nombre: 'Valentina López', avatarId: undefined };
    const resolvedA1 = resolveUserAvatar(legacyA);
    const resolvedA2 = resolveUserAvatar(legacyA);
    const resolvedB = resolveUserAvatar(legacyB);
    expect(resolvedA1.id).toBe(resolvedA2.id);
    expect(resolvedA1.id).toBe(getDefaultAvatarIdForUser('gerardo'));
    expect(presetIds.has(resolvedA1.id)).toBe(true);
    expect(presetIds.has(resolvedB.id)).toBe(true);
    expect(getUserInitials(legacyA.nombre, legacyA.username)).toBe('GM');

    // UserAvatar renderiza el preset determinista e iniciales
    const avatarHtml = renderToStaticMarkup(<UserAvatar user={legacyA} showInitialsBadge />);
    expect(avatarHtml).toContain(`data-avatar-id="${resolvedA1.id}"`);
    expect(avatarHtml).toContain('GM');

    // suggestUnusedAvatarId evita repetir los ya usados
    const usedTwo = [
      { username: 'u1', avatarId: USER_AVATAR_PRESETS[0].id },
      { username: 'u2', avatarId: USER_AVATAR_PRESETS[1].id },
    ];
    const suggested = suggestUnusedAvatarId(usedTwo);
    expect(suggested).toBe(USER_AVATAR_PRESETS[2].id);
    expect(suggested).not.toBe(USER_AVATAR_PRESETS[0].id);
    expect(suggested).not.toBe(USER_AVATAR_PRESETS[1].id);

    // AuthModal muestra el banner persistente del perfil seleccionado junto al formulario
    await seedLocalUsers();
    setLastSelectedUsername('operador');
    const modalHtml = renderToStaticMarkup(<AuthModal isOpen securityConfig={makeSecurityConfig()} onUnlock={NOOP} />);
    expect(modalHtml).toContain('data-testid="selected-profile-banner"');
    expect(modalHtml).toContain('Lucía Mostrador');
    expect(modalHtml).toContain('@operador');
  });

  it('FEAT-AUTH-003 BR-003: esOrigenRedLocal valida loopback/LAN privada y rechaza públicas/sin IP (fail-closed); POST /api/auth/login valida PIN con scrypt, bloqueo 429 y bloquea REPARTO', async () => {
    // 1. Pruebas exhaustivas de esOrigenRedLocal(req)
    // Loopback
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '127.0.0.1' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '::1' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '::ffff:127.0.0.1' } })).toBe(true);
    // LAN privada
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '192.168.1.50' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '10.0.0.5' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '172.16.0.10' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '172.31.255.1' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: 'fd00::1' } })).toBe(true);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: 'fe80::1' } })).toBe(true);
    // IP pública
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '8.8.8.8' } })).toBe(false);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '172.32.0.1' } })).toBe(false);
    expect(esOrigenRedLocal({ headers: {}, socket: { remoteAddress: '203.0.113.5' } })).toBe(false);
    // x-forwarded-for público vs privado
    expect(
      esOrigenRedLocal({
        headers: { 'x-forwarded-for': '203.0.113.5, 192.168.1.1' },
        socket: { remoteAddress: '127.0.0.1' },
      })
    ).toBe(false);
    expect(
      esOrigenRedLocal({
        headers: { 'x-forwarded-for': '192.168.1.50' },
        socket: { remoteAddress: '127.0.0.1' },
      })
    ).toBe(true);
    expect(
      esOrigenRedLocal({
        headers: { 'x-forwarded-for': '192.168.1.50' },
        socket: { remoteAddress: '8.8.8.8' },
      })
    ).toBe(false);
    // Sin IP -> fail-closed
    expect(esOrigenRedLocal({ headers: {}, socket: {} })).toBe(false);
    expect(esOrigenRedLocal({ headers: {} })).toBe(false);
    expect(esOrigenRedLocal(null)).toBe(false);

    // 2. Hash scrypt con salt aleatorio único por PIN
    const pinCred1 = crearCredencialPin('1234');
    const pinCred2 = crearCredencialPin('1234');
    expect(pinCred1.pinSalt).not.toBe(pinCred2.pinSalt);
    expect(pinCred1.pinHash).not.toBe(pinCred2.pinHash);
    expect(pinCred1.pinHash).toHaveLength(128);

    // 3. Validación de formato de PIN (4-6 dígitos) y rechazo REPARTO
    const badFormat = await callApiDirect('POST', '/api/auth/login', {
      remoteAddress: '127.0.0.1',
      body: { usuario: 'admin', pin: '12' },
    });
    expect(badFormat.status).toBe(401);

    const repartoPin = await callApiDirect('POST', '/api/auth/login', {
      remoteAddress: '192.168.1.50',
      body: { usuario: 'reparto1', pin: REPARTO_PIN },
    });
    expect(repartoPin.status).toBe(401);
    expect(repartoPin.headers['Set-Cookie']).toBeUndefined();

    // 4. Bloqueo progresivo 429 tras 3 PINs erróneos consecutivos
    for (let i = 0; i < 3; i++) {
      const fail = await callApiDirect('POST', '/api/auth/login', {
        remoteAddress: '127.0.0.1',
        body: { usuario: 'operador', pin: '0000' },
      });
      expect(fail.status).toBe(401);
    }
    const rateLimited = await callApiDirect('POST', '/api/auth/login', {
      remoteAddress: '127.0.0.1',
      body: { usuario: 'operador', pin: OPERADOR_PIN },
    });
    expect(rateLimited.status).toBe(429);
  });

  it('FEAT-AUTH-003 BR-004: resolveStartupGateDecision cubre todos los escenarios y los hooks de inicio difieren llamadas automáticas hasta startupReady', () => {
    // 1. Todos los casos de resolveStartupGateDecision
    expect(
      resolveStartupGateDecision({
        meResult: { status: 'authenticated', user: { usuario: 'admin', rol: 'ADMIN' } },
        isLocalLocked: false,
        needsServerSession: true,
      })
    ).toEqual({ openGate: false, serverAuthRequired: false, serverStatus: 'authenticated' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'authenticated', user: { usuario: 'operador', rol: 'OPERADOR' } },
        isLocalLocked: true,
        needsServerSession: true,
      })
    ).toEqual({ openGate: true, serverAuthRequired: false, serverStatus: 'authenticated' });

    // Sesión autenticada pero con rol REPARTO -> tratada como unauthenticated en `/`
    expect(
      resolveStartupGateDecision({
        meResult: { status: 'authenticated', user: { usuario: 'reparto1', rol: 'REPARTO' } },
        isLocalLocked: false,
        needsServerSession: true,
      })
    ).toEqual({ openGate: true, serverAuthRequired: true, serverStatus: 'unauthenticated' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'unauthenticated' },
        isLocalLocked: false,
        needsServerSession: true,
      })
    ).toEqual({ openGate: true, serverAuthRequired: true, serverStatus: 'unauthenticated' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'unauthenticated' },
        isLocalLocked: false,
        needsServerSession: false,
      })
    ).toEqual({ openGate: false, serverAuthRequired: false, serverStatus: 'unauthenticated' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'unauthenticated' },
        isLocalLocked: true,
        needsServerSession: false,
      })
    ).toEqual({ openGate: true, serverAuthRequired: false, serverStatus: 'unauthenticated' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'offline' },
        isLocalLocked: false,
        needsServerSession: true,
      })
    ).toEqual({ openGate: false, serverAuthRequired: false, serverStatus: 'offline' });

    expect(
      resolveStartupGateDecision({
        meResult: { status: 'offline' },
        isLocalLocked: true,
        needsServerSession: true,
      })
    ).toEqual({ openGate: true, serverAuthRequired: false, serverStatus: 'offline' });

    // 2. Verificar compuerta `startupReady` cableada en App.tsx, useWooCommerceSync y useVentasSync
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    const wooHookSource = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useWooCommerceSync.ts'), 'utf-8');
    const ventasHookSource = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useVentasSync.ts'), 'utf-8');

    expect(appSource).toContain("const startupReady = startupAuthState === 'ready';");
    expect(appSource).toContain('if (!startupReady || hasRunStartupBackupRef.current) return;');
    expect(wooHookSource).toContain('if (!startupReady) return;');
    expect(ventasHookSource).toContain('if (!startupReady || hasRunInitialSyncRef.current) return;');
  });

  it('FEAT-AUTH-003 BR-005: nunca persiste contraseñas ni PINs en localStorage/sessionStorage y sh_session mantiene HttpOnly, SameSite=Strict y 12 h fijas sin renovación por actividad', async () => {
    const { admin } = await seedLocalUsers();
    const client = createCookieClient(baseUrl);

    // Login con contraseña
    const pwdRes = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: admin,
      credential: ADMIN_PASS,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(pwdRes.ok).toBe(true);

    // Login con PIN
    const pinRes = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(pinRes.ok).toBe(true);

    // Ningún secreto en texto plano en localStorage ni sessionStorage
    const allStorageDump = JSON.stringify({ local: localMem.store, session: sessionMem.store });
    expect(allStorageDump).not.toContain(ADMIN_PASS);
    expect(allStorageDump).not.toContain(ADMIN_PIN);
    expect(localMem.store[LAST_SELECTED_USER_KEY]).toBe('admin');

    // Cookie HttpOnly + SameSite=Strict + Max-Age=43200
    const setCookie = client.getLastSetCookie() ?? '';
    expect(setCookie).toContain('sh_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Max-Age=43200');

    // Duración fija de 12 h sin renovación por actividad
    reloj += 6 * 60 * 60 * 1000; // +6 h
    const midMe = await client.fetchImpl('/api/auth/me');
    expect(midMe.status).toBe(200);
    expect(midMe.headers.get('set-cookie')).toBeNull();

    reloj += 6 * 60 * 60 * 1000 + 1; // >12 h desde login original (aunque hubo actividad a las 6 h)
    const expiredMe = await client.fetchImpl('/api/auth/me');
    expect(expiredMe.status).toBe(401);
  });

  it('FEAT-AUTH-003 BR-006: /api/auth/users (GET/PUT/DELETE) nunca expone hashes ni salts, valida payloads, limpia PIN, persiste atómicamente y revoca sesiones del borrado', async () => {
    const adminClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('admin', ADMIN_PASS, adminClient.fetchImpl)).ok).toBe(true);

    // Validaciones 400 en PUT
    const noPassCreate = await adminClient.fetchImpl('/api/auth/users/sinclave', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'OPERADOR' }),
    });
    expect(noPassCreate.status).toBe(400);

    const badPinCreate = await adminClient.fetchImpl('/api/auth/users/malpin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'OPERADOR', password: 'ClaveValida!1', pin: '12ab' }),
    });
    expect(badPinCreate.status).toBe(400);

    // Crear usuario (201) con password y PIN
    const created = await adminClient.fetchImpl('/api/auth/users/caja1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'OPERADOR', password: 'ClaveCaja1!2026', pin: '7890' }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as Record<string, unknown>;
    expect(createdBody).toEqual({ usuario: 'caja1', rol: 'OPERADOR', hasPin: true, created: true });

    // Actualizar usuario (200) limpiando el PIN (clearPin: true)
    const cleared = await adminClient.fetchImpl('/api/auth/users/caja1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rol: 'OPERADOR', clearPin: true }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ usuario: 'caja1', rol: 'OPERADOR', hasPin: false, created: false });

    // GET jamás expone salt, hash, pinSalt ni pinHash
    const listRes = await adminClient.fetchImpl('/api/auth/users');
    expect(listRes.status).toBe(200);
    const listRawText = await listRes.text();
    expect(listRawText).not.toContain('salt');
    expect(listRawText).not.toContain('hash');
    expect(listRawText).not.toContain('pinSalt');
    expect(listRawText).not.toContain('pinHash');

    // Escritura atómica: sin archivos temporales residuales en data/
    const filesInData = fs.readdirSync(dataDir);
    expect(filesInData.some((f) => f.includes('.tmp'))).toBe(false);

    // Iniciar sesión como caja1, luego eliminarlo como admin y verificar revocación inmediata
    const cajaClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('caja1', 'ClaveCaja1!2026', cajaClient.fetchImpl)).ok).toBe(true);
    expect((await cajaClient.fetchImpl('/api/auth/me')).status).toBe(200);

    const delRes = await adminClient.fetchImpl('/api/auth/users/caja1', { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    expect((await cajaClient.fetchImpl('/api/auth/me')).status).toBe(401);
  });

  it('FEAT-AUTH-003 BR-007: ConfigUsersTab renderiza UserAvatar por usuario, incluye selector de 12 avatares, excluye REPARTO y sincroniza CRUD local con el servidor', async () => {
    await seedLocalUsers();
    const adminClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('admin', ADMIN_PASS, adminClient.fetchImpl)).ok).toBe(true);

    // Renderizar ConfigUsersTab con usuarios locales
    const usersTabHtml = renderToStaticMarkup(
      <ConfigUsersTab
        secConfig={makeSecurityConfig()}
        setSecConfig={NOOP}
        currentRole="ADMIN"
        fetchImpl={adminClient.fetchImpl}
      />
    );
    expect(usersTabHtml).toContain('data-avatar-id="indigo-shield"');
    expect(usersTabHtml).toContain('data-avatar-id="emerald-store"');
    expect(usersTabHtml).toContain('@admin');
    expect(usersTabHtml).toContain('@operador');

    // Verificar en código fuente que el modal de ConfigUsersTab usa los 12 USER_AVATAR_PRESETS y nunca ofrece REPARTO
    const configUsersSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/config/ConfigUsersTab.tsx'),
      'utf-8'
    );
    expect(configUsersSource).toContain('USER_AVATAR_PRESETS.map');
    expect(configUsersSource).toContain('data-avatar-option={preset.id}');
    const roleOptions = Array.from(configUsersSource.matchAll(/<option\s+value="([^"]+)"/g), (m) => m[1]);
    expect(roleOptions).toContain('OPERADOR');
    expect(roleOptions).toContain('ADMIN');
    expect(roleOptions).not.toContain('REPARTO');

    // Flujo real de alta/edición/borrado local + sincronización automática con el servidor
    const localNew = await createUser({
      username: 'sofia',
      nombre: 'Sofía Ventas',
      rol: 'OPERADOR',
      avatarId: 'violet-gem',
      passwordPlain: 'ClaveSofia!2026',
      pinPlain: '8642',
    });
    expect(localNew.avatarId).toBe('violet-gem');

    const syncCreate = await syncServerUserUpsert(
      localNew.username,
      { rol: localNew.rol, password: 'ClaveSofia!2026', pin: '8642' },
      adminClient.fetchImpl
    );
    expect(syncCreate.ok).toBe(true);

    const updatedLocal = await updateUser(localNew.id, { avatarId: 'teal-briefcase', pinPlain: '8643' });
    expect(updatedLocal.avatarId).toBe('teal-briefcase');
    const syncUpdate = await syncServerUserUpsert(
      updatedLocal.username,
      { rol: updatedLocal.rol, pin: '8643' },
      adminClient.fetchImpl
    );
    expect(syncUpdate.ok).toBe(true);

    // Verificar que la nueva usuaria puede entrar con su nuevo PIN en el servidor
    const sofiaClient = createCookieClient(baseUrl);
    const sofiaPinLogin = await loginServerWithPin('sofia', '8643', sofiaClient.fetchImpl);
    expect(sofiaPinLogin.ok).toBe(true);

    await deleteUser(localNew.id);
    const syncDel = await syncServerUserDelete(localNew.username, adminClient.fetchImpl);
    expect(syncDel.ok).toBe(true);
    expect(getUsers().some((u) => u.username === 'sofia')).toBe(false);
  });

  // -------------------------------------------------------------------------
  // AC-001..AC-007
  // -------------------------------------------------------------------------
  it('FEAT-AUTH-003 AC-001: con sesión vencida (401) al abrir /, bloquea llamadas previas (/api/woo/status, /api/ventas/sync, /api/backup), muestra avatares y tras login abre sh_session sin banner de sesión vencida', async () => {
    const { admin } = await seedLocalUsers();
    const client = createCookieClient(baseUrl);

    // 1. Compuerta de inicio consulta solo /api/auth/me (401) -> no dispara /api/woo/status, /api/ventas/sync ni /api/backup
    const me = await checkServerAuthMe(client.fetchImpl);
    expect(me).toEqual({ status: 'unauthenticated' });
    const decision = resolveStartupGateDecision({
      meResult: me,
      isLocalLocked: true,
      needsServerSession: true,
    });
    expect(decision.openGate).toBe(true);
    expect(client.requests.map((r) => r.rawUrl)).toEqual(['/api/auth/me']);
    expect(client.requests.some((r) => r.rawUrl.startsWith('/api/woo/status'))).toBe(false);
    expect(client.requests.some((r) => r.rawUrl.startsWith('/api/ventas/sync'))).toBe(false);
    expect(client.requests.some((r) => r.rawUrl.startsWith('/api/backup'))).toBe(false);

    // 2. Se muestra pantalla de Ingreso Unificado con tarjetas de avatares
    const modalHtml = renderToStaticMarkup(
      <AuthModal
        isOpen
        isInitialLock
        serverAuthRequired
        serverStatus="unauthenticated"
        securityConfig={makeSecurityConfig()}
        onUnlock={NOOP}
      />
    );
    expect(modalHtml).toContain('data-profile-card="admin"');
    expect(modalHtml).toContain('data-avatar-id="indigo-shield"');

    // 3. Al autenticarse con PIN desde red local se abre sh_session y no aparece banner de sesión vencida
    const authRes = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(authRes.ok).toBe(true);
    expect(client.getCookie()).toMatch(/^sh_session=/);
    expect(isServerServicesPaused()).toBe(false);
    expect(renderToStaticMarkup(<ServerSessionBanner />)).toBe('');

    const meAfter = await checkServerAuthMe(client.fetchImpl);
    expect(meAfter).toEqual({ status: 'authenticated', user: { usuario: 'admin', rol: 'ADMIN' } });
  });

  it('FEAT-AUTH-003 AC-002: POST /api/auth/login con PIN responde 200+sh_session desde localhost/LAN privada, 403 sin cookie desde IP/XFF público y 429 ante fallos repetidos', async () => {
    // Localhost y LAN privada -> 200 + sh_session
    const allowedOrigins = ['127.0.0.1', '::1', '192.168.1.50', '10.0.0.5', '172.16.0.10'];
    for (const ip of allowedOrigins) {
      const okRes = await callApiDirect('POST', '/api/auth/login', {
        remoteAddress: ip,
        body: { usuario: 'admin', pin: ADMIN_PIN },
      });
      expect(okRes.status).toBe(200);
      expect(okRes.headers['Set-Cookie']).toContain('sh_session=');
      expect(okRes.json).toEqual({ usuario: 'admin', rol: 'ADMIN' });
    }

    // Operador también puede ingresar por PIN desde LAN
    const opLan = await callApiDirect('POST', '/api/auth/login', {
      remoteAddress: '192.168.10.22',
      body: { usuario: 'operador', pin: OPERADOR_PIN },
    });
    expect(opLan.status).toBe(200);
    expect(opLan.headers['Set-Cookie']).toContain('sh_session=');

    // IP pública directa -> 403 sin cookie
    const pubDirect = await callApiDirect('POST', '/api/auth/login', {
      remoteAddress: '8.8.8.8',
      body: { usuario: 'admin', pin: ADMIN_PIN },
    });
    expect(pubDirect.status).toBe(403);
    expect(pubDirect.headers['Set-Cookie']).toBeUndefined();

    // x-forwarded-for público sobre HTTP real -> 403 sin cookie
    const pubClient = createCookieClient(baseUrl, { 'x-forwarded-for': '203.0.113.5' });
    const pubHttp = await pubClient.fetchImpl('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'admin', pin: ADMIN_PIN }),
    });
    expect(pubHttp.status).toBe(403);
    expect(pubClient.getCookie()).toBe('');

    // PINs incorrectos repetidos desde red local -> bloqueo progresivo 429
    const localClient = createCookieClient(baseUrl);
    for (let i = 0; i < 3; i++) {
      const wrong = await localClient.fetchImpl('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: 'admin', pin: '9999' }),
      });
      expect(wrong.status).toBe(401);
    }
    const locked = await localClient.fetchImpl('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'admin', pin: ADMIN_PIN }),
    });
    expect(locked.status).toBe(429);
    expect(localClient.getCookie()).toBe('');
  });

  it('FEAT-AUTH-003 AC-003: cuenta REPARTO recibe 401 sin cookie por PIN desde localhost y es rechazada ejecutando POST /api/auth/logout por contraseña en /', async () => {
    const client = createCookieClient(baseUrl);

    // PIN desde localhost -> 401 sin cookie
    const pinRes = await client.fetchImpl('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: 'reparto1', pin: REPARTO_PIN }),
    });
    expect(pinRes.status).toBe(401);
    expect(pinRes.headers.get('set-cookie')).toBeNull();
    expect(client.getCookie()).toBe('');

    // Contraseña desde `/` -> rechazo + POST /api/auth/logout
    client.clearRequests();
    const pwdRes = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: null,
      manualUsername: 'reparto1',
      credential: REPARTO_PASS,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(pwdRes.ok).toBe(false);
    expect(pwdRes.reason).toBe('reparto_forbidden');
    expect(client.requests.map((r) => `${r.method} ${r.rawUrl}`)).toEqual([
      'POST /api/auth/login',
      'POST /api/auth/logout',
    ]);
    expect(client.getCookie()).toBe('');
  });

  it('FEAT-AUTH-003 AC-004: seleccionar perfil A e ingresar PIN del perfil B rechaza el acceso (jamás desbloquea B) y mantiene visible el perfil A', async () => {
    const { admin, operador } = await seedLocalUsers();
    setActiveSessionUser(null);

    // 1. Validación local estricta por userId: perfil A (admin) con PIN de perfil B (operador) -> null
    const crossPinLocal = await authenticateUserWithPin(admin.id, OPERADOR_PIN);
    expect(crossPinLocal).toBeNull();
    expect(getActiveSessionUser()).toBeNull();

    // 2. Ingreso unificado contra servidor real: perfil A seleccionado + PIN de B -> rechazado, no desbloquea B
    const client = createCookieClient(baseUrl);
    const crossUnifiedOnline = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: OPERADOR_PIN,
      seguridadHabilitada: true,
      fetchImpl: client.fetchImpl,
    });
    expect(crossUnifiedOnline.ok).toBe(false);
    expect(crossUnifiedOnline.localUser).toBeUndefined();
    expect(getActiveSessionUser()).toBeNull();
    expect(client.getCookie()).toBe('');

    // 3. También rechazado en modo offline (servidor caído)
    const offlineFetch: typeof fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const crossUnifiedOffline = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: OPERADOR_PIN,
      seguridadHabilitada: true,
      fetchImpl: offlineFetch,
    });
    expect(crossUnifiedOffline.ok).toBe(false);
    expect(crossUnifiedOffline.reason).toBe('offline_invalid_local');
    expect(getActiveSessionUser()).toBeNull();

    // 4. El selector mantiene visible qué perfil está seleccionado (perfil A, no B)
    setLastSelectedUsername(admin.username);
    const html = renderToStaticMarkup(<AuthModal isOpen securityConfig={makeSecurityConfig()} onUnlock={NOOP} />);
    const bannerIdx = html.indexOf('data-testid="selected-profile-banner"');
    const tablistIdx = html.indexOf('role="tablist"', bannerIdx);
    expect(bannerIdx).toBeGreaterThan(-1);
    expect(tablistIdx).toBeGreaterThan(bannerIdx);
    const bannerSlice = html.slice(bannerIdx, tablistIdx);
    expect(bannerSlice).toContain(admin.nombre);
    expect(bannerSlice).toContain(`@${admin.username}`);
    expect(bannerSlice).not.toContain(`@${operador.username}`);
  });

  it('FEAT-AUTH-003 AC-005: ADMIN crea/actualiza usuario con contraseña y PIN, GET lista sin hashes/salts, nuevo usuario entra por contraseña y PIN, DELETE revoca y protege propio/último ADMIN, y no-ADMIN recibe 403/401', async () => {
    const adminClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('admin', ADMIN_PASS, adminClient.fetchImpl)).ok).toBe(true);

    // PUT crea usuario con contraseña y PIN
    const putCreate = await syncServerUserUpsert(
      'vendedor',
      { rol: 'OPERADOR', password: 'ClaveVendedor!1', pin: '3141' },
      adminClient.fetchImpl
    );
    expect(putCreate.ok).toBe(true);
    if (putCreate.ok) {
      expect(putCreate.status).toBe(201);
      expect(putCreate.user).toEqual({ usuario: 'vendedor', rol: 'OPERADOR', hasPin: true });
    }

    // PUT actualiza PIN y contraseña
    const putUpdate = await syncServerUserUpsert(
      'vendedor',
      { rol: 'OPERADOR', password: 'ClaveVendedor!2', pin: '3142' },
      adminClient.fetchImpl
    );
    expect(putUpdate.ok).toBe(true);
    if (putUpdate.ok) {
      expect(putUpdate.status).toBe(200);
      expect(putUpdate.user).toEqual({ usuario: 'vendedor', rol: 'OPERADOR', hasPin: true });
    }

    // GET devuelve { usuario, rol, hasPin } sin exponer hashes ni salts
    const rawGet = await adminClient.fetchImpl('/api/auth/users');
    expect(rawGet.status).toBe(200);
    const rawJson = (await rawGet.json()) as { users: Array<Record<string, unknown>> };
    const vendedorEntry = rawJson.users.find((u) => u.usuario === 'vendedor');
    expect(vendedorEntry).toEqual({ usuario: 'vendedor', rol: 'OPERADOR', hasPin: true });
    for (const u of rawJson.users) {
      expect(Object.keys(u).sort()).toEqual(['hasPin', 'rol', 'usuario']);
    }

    // Nuevo usuario puede ingresar con su contraseña y con su PIN desde red local
    const vendPwdClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('vendedor', 'ClaveVendedor!2', vendPwdClient.fetchImpl)).ok).toBe(true);
    const vendPinClient = createCookieClient(baseUrl);
    expect((await loginServerWithPin('vendedor', '3142', vendPinClient.fetchImpl)).ok).toBe(true);

    // DELETE elimina usuario secundario y revoca sus sesiones
    const delSecondary = await syncServerUserDelete('vendedor', adminClient.fetchImpl);
    expect(delSecondary.ok).toBe(true);
    expect((await vendPwdClient.fetchImpl('/api/auth/me')).status).toBe(401);
    expect((await vendPinClient.fetchImpl('/api/auth/me')).status).toBe(401);

    // DELETE rechaza con 400 al propio ADMIN (que además es el último ADMIN)
    const delSelf = await syncServerUserDelete('admin', adminClient.fetchImpl);
    expect(delSelf.ok).toBe(false);
    if (!delSelf.ok) {
      expect(delSelf.status).toBe(400);
    }

    // OPERADOR -> 403, REPARTO -> 403, sin cookie -> 401
    const opClient = createCookieClient(baseUrl);
    expect((await loginServerWithPassword('operador', OPERADOR_PASS, opClient.fetchImpl)).ok).toBe(true);
    expect((await opClient.fetchImpl('/api/auth/users')).status).toBe(403);

    const repClient = createCookieClient(baseUrl);
    expect(
      (
        await repClient.fetchImpl('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usuario: 'reparto1', password: REPARTO_PASS }),
        })
      ).status
    ).toBe(200);
    expect((await repClient.fetchImpl('/api/auth/users')).status).toBe(403);

    const anonClient = createCookieClient(baseUrl);
    expect((await anonClient.fetchImpl('/api/auth/users')).status).toBe(401);
  });

  it('FEAT-AUTH-003 AC-006: usuario legacy sin avatarId y usuario creado muestran avatares precargados distintivos en selector, encabezado y Usuarios, y cambiar avatar persiste en localStorage', async () => {
    const legacyAdmin: AppUser = {
      id: 'USR-001',
      username: 'legacyadmin',
      nombre: 'Admin Histórico',
      rol: 'ADMIN',
      passwordHash: await hashPassword(ADMIN_PASS),
      pinHash: await hashPin(ADMIN_PIN),
      activo: true,
      creadoEn: '2025-01-01T00:00:00.000Z',
    };
    saveUsers([legacyAdmin]);

    const expectedLegacyAvatar = getDefaultAvatarIdForUser('legacyadmin');

    // Crear nuevo usuario sin avatarId explícito -> recibe sugerencia distinta no repetida
    const createdOp = await createUser({
      username: 'nuevaop',
      nombre: 'Marina Caja',
      rol: 'OPERADOR',
      passwordPlain: 'ClaveMarina!2026',
      pinPlain: '4567',
    });
    expect(createdOp.avatarId).toBeTruthy();
    expect(createdOp.avatarId).not.toBe(expectedLegacyAvatar);

    // 1. Selector de perfiles (AuthModal)
    const authHtml = renderToStaticMarkup(<AuthModal isOpen securityConfig={makeSecurityConfig()} onUnlock={NOOP} />);
    expect(authHtml).toContain(`data-avatar-id="${expectedLegacyAvatar}"`);
    expect(authHtml).toContain(`data-avatar-id="${createdOp.avatarId}"`);

    // 2. Encabezado (Header)
    const headerHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={0}
        monthSalesCount={0}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        onLockApp={NOOP}
        currentRole="ADMIN"
        currentUser={legacyAdmin}
        wooConnected={false}
      />
    );
    expect(headerHtml).toContain(`data-avatar-id="${expectedLegacyAvatar}"`);
    expect(headerHtml).toContain('Admin Histórico');

    // 3. Pestaña Configuración -> Usuarios (ConfigUsersTab)
    const tabHtml = renderToStaticMarkup(
      <ConfigUsersTab secConfig={makeSecurityConfig()} setSecConfig={NOOP} currentRole="ADMIN" />
    );
    expect(tabHtml).toContain(`data-avatar-id="${expectedLegacyAvatar}"`);
    expect(tabHtml).toContain(`data-avatar-id="${createdOp.avatarId}"`);

    // 4. Cambiar avatar desde el catálogo precargado persiste en localStorage
    const newPresetId = USER_AVATAR_PRESETS.find(
      (p) => p.id !== expectedLegacyAvatar && p.id !== createdOp.avatarId
    )!.id;
    const updated = await updateUser(legacyAdmin.id, { avatarId: newPresetId });
    expect(updated.avatarId).toBe(newPresetId);

    const persisted = getUsers().find((u) => u.id === legacyAdmin.id);
    expect(persisted?.avatarId).toBe(newPresetId);

    const updatedHeaderHtml = renderToStaticMarkup(
      <Header
        currentMonthIso="2026-12"
        totalMonthSales={0}
        monthSalesCount={0}
        onOpenNewSale={NOOP}
        onOpenAnalytics={NOOP}
        onOpenCustomers={NOOP}
        onOpenWooCommerce={NOOP}
        onOpenExport={NOOP}
        onOpenBudget={NOOP}
        onOpenConfig={NOOP}
        onLockApp={NOOP}
        currentRole="ADMIN"
        currentUser={persisted}
        wooConnected={false}
      />
    );
    expect(updatedHeaderHtml).toContain(`data-avatar-id="${newPresetId}"`);
  });

  it('FEAT-AUTH-003 AC-007: con servidor apagado/inaccesible y seguridad local habilitada, el usuario accede en modo local con su PIN o contraseña válida sin quedar bloqueado', async () => {
    const { admin, operador } = await seedLocalUsers();
    const deadServerFetch: typeof fetch = vi.fn().mockRejectedValue(new TypeError('ECONNREFUSED'));

    const me = await checkServerAuthMe(deadServerFetch);
    expect(me).toEqual({ status: 'offline' });

    // Ingreso por PIN local válido
    const pinAccess = await unifiedAuthenticate({
      mode: 'pin',
      selectedUser: admin,
      credential: ADMIN_PIN,
      seguridadHabilitada: true,
      fetchImpl: deadServerFetch,
    });
    expect(pinAccess.ok).toBe(true);
    expect(pinAccess.offlineMode).toBe(true);
    expect(pinAccess.serverUser).toBeNull();
    expect(pinAccess.localUser?.username).toBe('admin');
    expect(getActiveSessionUser()?.username).toBe('admin');

    // Ingreso por contraseña local válida
    const pwdAccess = await unifiedAuthenticate({
      mode: 'password',
      selectedUser: operador,
      credential: OPERADOR_PASS,
      seguridadHabilitada: true,
      fetchImpl: deadServerFetch,
    });
    expect(pwdAccess.ok).toBe(true);
    expect(pwdAccess.offlineMode).toBe(true);
    expect(pwdAccess.serverUser).toBeNull();
    expect(pwdAccess.localUser?.username).toBe('operador');
    expect(getActiveSessionUser()?.username).toBe('operador');
  });
});
