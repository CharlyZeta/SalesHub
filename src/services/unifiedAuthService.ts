import type { AppUser } from '../types';
import { verifyPin } from '../utils/security';
import { notifyServerSessionActive } from './serverSessionPause';
import {
  authenticateUserWithPin,
  authenticateWithPassword,
  getUsers,
  saveUsers,
  setActiveSessionUser,
} from './userService';
import { loadVentasSyncState, saveVentasSyncState } from './ventasSyncService';

export const LAST_SELECTED_USER_KEY = 'saleshub_last_login_user_v1';

export type ServerAuthRole = 'ADMIN' | 'OPERADOR' | 'REPARTO';
export type AllowedMainAppRole = 'ADMIN' | 'OPERADOR';

export interface ServerAuthUser {
  usuario: string;
  rol: ServerAuthRole;
}

export interface AllowedServerAuthUser {
  usuario: string;
  rol: AllowedMainAppRole;
}

export type ServerAuthMeResult =
  { status: 'authenticated'; user: ServerAuthUser } | { status: 'unauthenticated' } | { status: 'offline' };

export interface StartupGateInput {
  meResult: ServerAuthMeResult;
  isLocalLocked: boolean;
  needsServerSession: boolean;
}

export interface StartupGateDecision {
  openGate: boolean;
  serverAuthRequired: boolean;
  serverStatus: 'authenticated' | 'unauthenticated' | 'offline';
}

export type ServerLoginFailureReason =
  'invalid_credentials' | 'pin_remote_forbidden' | 'rate_limited' | 'reparto_forbidden' | 'offline' | 'server_error';

export interface ServerLoginSuccess {
  ok: true;
  status: number;
  user: AllowedServerAuthUser;
}

export interface ServerLoginFailure {
  ok: false;
  status?: number;
  reason: ServerLoginFailureReason;
  error: string;
}

export type ServerLoginResult = ServerLoginSuccess | ServerLoginFailure;

function isServerLoginFailure(res: ServerLoginResult): res is ServerLoginFailure {
  return res.ok === false;
}

export type UnifiedAuthMode = 'pin' | 'password';

export interface UnifiedAuthenticateParams {
  mode: UnifiedAuthMode;
  selectedUser?: AppUser | null;
  manualUsername?: string;
  credential: string;
  seguridadHabilitada: boolean;
  fetchImpl?: typeof fetch;
}

export type UnifiedAuthFailureReason =
  | 'missing_input'
  | 'invalid_credentials'
  | 'pin_remote_forbidden'
  | 'pin_not_linked_on_server'
  | 'rate_limited'
  | 'reparto_forbidden'
  | 'offline_invalid_local';

export interface UnifiedAuthenticateResult {
  ok: boolean;
  localUser?: AppUser | null;
  serverUser?: AllowedServerAuthUser | null;
  offlineMode?: boolean;
  switchToPassword?: boolean;
  reason?: UnifiedAuthFailureReason;
  message?: string;
}

export interface ServerUserSummary {
  usuario: string;
  rol: ServerAuthRole;
  hasPin: boolean;
}

export type ListServerUsersResult =
  { ok: true; users: ServerUserSummary[] } | { ok: false; status?: number; error: string };

export interface ServerUserUpsertPayload {
  rol: ServerAuthRole;
  password?: string;
  pin?: string;
  clearPin?: boolean;
}

export type SyncServerUserUpsertResult =
  | { ok: true; status: number; user: ServerUserSummary; created: boolean }
  | { ok: false; status?: number; error: string };

export type SyncServerUserDeleteResult =
  { ok: true; status: number; usuario: string } | { ok: false; status?: number; error: string };

const REPARTO_FORBIDDEN_MSG = 'El perfil REPARTO solo puede ingresar desde la pantalla /reparto.';

function isServerAuthRole(value: unknown): value is ServerAuthRole {
  return value === 'ADMIN' || value === 'OPERADOR' || value === 'REPARTO';
}

function isAllowedMainAppRole(value: unknown): value is AllowedMainAppRole {
  return value === 'ADMIN' || value === 'OPERADOR';
}

function extractServerError(data: unknown): string | undefined {
  if (data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string') {
    const trimmed = (data as { error: string }).error.trim();
    return trimmed || undefined;
  }
  return undefined;
}

async function bestEffortServerLogout(fetchImpl: typeof fetch): Promise<void> {
  try {
    await fetchImpl('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // Best-effort: no bloquear rechazo de REPARTO si el logout falla por red.
  }
}

function activateLocalUserSession(user: AppUser): AppUser {
  const updatedUser: AppUser = {
    ...user,
    ultimoAcceso: new Date().toISOString(),
  };
  const allUsers = getUsers();
  if (allUsers.some((u) => u.id === user.id)) {
    saveUsers(allUsers.map((u) => (u.id === user.id ? updatedUser : u)));
  }
  setActiveSessionUser(updatedUser);
  return updatedUser;
}

function findActiveLocalUserByUsername(username: string): AppUser | null {
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  const users = getUsers();
  return users.find((u) => u.activo && u.rol !== 'REPARTO' && u.username.toLowerCase() === clean) ?? null;
}

function syncSessionAfterServerLogin(serverUser: AllowedServerAuthUser): void {
  notifyServerSessionActive({ usuario: serverUser.usuario, rol: serverUser.rol });

  const currentSync = loadVentasSyncState();
  if (currentSync.connected) {
    saveVentasSyncState({
      ...currentSync,
      sessionRequired: false,
      serverUser: serverUser.usuario,
      serverRol: serverUser.rol,
      lastError: null,
    });
  }
}

/**
 * Recupera únicamente el último nombre de usuario seleccionado en el login unificado.
 * Jamás guarda contraseñas ni PINs (FEAT-AUTH-003 BR-005).
 */
export function getLastSelectedUsername(storage?: Pick<Storage, 'getItem'>): string | null {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!target) return null;
    const raw = target.getItem(LAST_SELECTED_USER_KEY);
    if (typeof raw !== 'string') return null;
    const clean = raw.trim();
    return clean.length > 0 ? clean : null;
  } catch {
    return null;
  }
}

/**
 * Persiste únicamente el nombre de usuario seleccionado para preselección de tarjeta.
 * Jamás guarda contraseñas ni PINs (FEAT-AUTH-003 BR-005).
 */
export function setLastSelectedUsername(
  username: string | null,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>
): void {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!target) return;
    const clean = typeof username === 'string' ? username.trim() : '';
    if (clean) {
      target.setItem(LAST_SELECTED_USER_KEY, clean);
    } else {
      target.removeItem(LAST_SELECTED_USER_KEY);
    }
  } catch {
    // No interrumpir flujo si el almacenamiento local no está disponible.
  }
}

/**
 * Verifica el estado de la sesión actual del servidor mediante `GET /api/auth/me`.
 */
export async function checkServerAuthMe(fetchImpl: typeof fetch = fetch): Promise<ServerAuthMeResult> {
  try {
    const res = await fetchImpl('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const usuario =
        data && typeof data === 'object' && typeof (data as { usuario?: unknown }).usuario === 'string'
          ? (data as { usuario: string }).usuario.trim()
          : '';
      const rol = data && typeof data === 'object' ? (data as { rol?: unknown }).rol : undefined;
      if (usuario && isServerAuthRole(rol)) {
        return { status: 'authenticated', user: { usuario, rol } };
      }
      return { status: 'unauthenticated' };
    }

    if (res.status === 401 || res.status === 403) {
      return { status: 'unauthenticated' };
    }

    return { status: 'offline' };
  } catch {
    return { status: 'offline' };
  }
}

/**
 * Resuelve si la compuerta de inicio debe abrir la pantalla de Ingreso Unificado
 * antes de disparar llamadas automáticas al servidor (FEAT-AUTH-003 BR-004, AC-001, AF-02).
 */
export function resolveStartupGateDecision({
  meResult,
  isLocalLocked,
  needsServerSession,
}: StartupGateInput): StartupGateDecision {
  if (meResult.status === 'authenticated') {
    if (isAllowedMainAppRole(meResult.user.rol)) {
      return {
        openGate: isLocalLocked,
        serverAuthRequired: false,
        serverStatus: 'authenticated',
      };
    }
    return {
      openGate: isLocalLocked || needsServerSession,
      serverAuthRequired: needsServerSession,
      serverStatus: 'unauthenticated',
    };
  }

  if (meResult.status === 'unauthenticated') {
    return {
      openGate: isLocalLocked || needsServerSession,
      serverAuthRequired: needsServerSession,
      serverStatus: 'unauthenticated',
    };
  }

  return {
    openGate: isLocalLocked,
    serverAuthRequired: false,
    serverStatus: 'offline',
  };
}

async function performServerLogin(
  payload: { usuario: string; password?: string; pin?: string },
  fetchImpl: typeof fetch
): Promise<ServerLoginResult> {
  const isPin = typeof payload.pin === 'string' && payload.pin.length > 0 && !payload.password;
  try {
    const res = await fetchImpl('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => null);
    const serverError = extractServerError(data);

    if (!res.ok) {
      if (res.status === 403 && isPin) {
        return {
          ok: false,
          status: 403,
          reason: 'pin_remote_forbidden',
          error: serverError || 'El ingreso con PIN solo está habilitado desde la red local. Ingresá con contraseña.',
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          status: 429,
          reason: 'rate_limited',
          error: serverError || 'Demasiados intentos. Esperá unos segundos antes de reintentar.',
        };
      }
      if (res.status === 401) {
        return {
          ok: false,
          status: 401,
          reason: 'invalid_credentials',
          error: serverError || (isPin ? 'Usuario o PIN incorrectos.' : 'Usuario o contraseña incorrectos.'),
        };
      }
      if (res.status >= 500 || res.status === 404) {
        return {
          ok: false,
          status: res.status,
          reason: 'offline',
          error: serverError || 'El servidor no responde en este momento.',
        };
      }
      return {
        ok: false,
        status: res.status,
        reason: 'server_error',
        error: serverError || 'No se pudo autenticar en el servidor.',
      };
    }

    const rol = data && typeof data === 'object' ? (data as { rol?: unknown }).rol : undefined;
    const serverUser =
      data && typeof data === 'object' && typeof (data as { usuario?: unknown }).usuario === 'string'
        ? (data as { usuario: string }).usuario.trim()
        : payload.usuario.trim();

    // FEAT-ENTREGAS-003 + FEAT-AUTH-003 AF-03 / AC-003: bloquear rol REPARTO en `/` y revocar cookie.
    if (!isAllowedMainAppRole(rol)) {
      await bestEffortServerLogout(fetchImpl);
      return {
        ok: false,
        status: 403,
        reason: 'reparto_forbidden',
        error: REPARTO_FORBIDDEN_MSG,
      };
    }

    return {
      ok: true,
      status: res.status,
      user: { usuario: serverUser || payload.usuario.trim(), rol },
    };
  } catch {
    return {
      ok: false,
      reason: 'offline',
      error: 'Sin conexión con el servidor.',
    };
  }
}

/**
 * Autentica contra `POST /api/auth/login` usando contraseña.
 * Rechaza cuentas `REPARTO` ejecutando `POST /api/auth/logout` automáticamente.
 */
export async function loginServerWithPassword(
  usuario: string,
  password: string,
  fetchImpl: typeof fetch = fetch
): Promise<ServerLoginResult> {
  return performServerLogin({ usuario: usuario.trim(), password }, fetchImpl);
}

/**
 * Autentica contra `POST /api/auth/login` usando PIN numérico (solo red local).
 * Rechaza cuentas `REPARTO` ejecutando `POST /api/auth/logout` automáticamente si correspondiera.
 */
export async function loginServerWithPin(
  usuario: string,
  pin: string,
  fetchImpl: typeof fetch = fetch
): Promise<ServerLoginResult> {
  return performServerLogin({ usuario: usuario.trim(), pin: pin.trim() }, fetchImpl);
}

// Alias compatibles con las firmas mencionadas en Technical Decisions del contrato.
export const loginWithServerPassword = loginServerWithPassword;
export const loginWithServerPin = loginServerWithPin;

/**
 * Orquesta el Ingreso Unificado local + servidor (Main Flow, AF-01, AF-02, AF-03, AC-004, AC-007).
 * Nunca persiste contraseñas ni PINs en texto plano.
 */
export async function unifiedAuthenticate(params: UnifiedAuthenticateParams): Promise<UnifiedAuthenticateResult> {
  const { mode, selectedUser, manualUsername, credential, seguridadHabilitada, fetchImpl = fetch } = params;

  if (selectedUser && selectedUser.rol === 'REPARTO') {
    return {
      ok: false,
      reason: 'reparto_forbidden',
      message: REPARTO_FORBIDDEN_MSG,
    };
  }

  const targetUsername = (selectedUser ? selectedUser.username : (manualUsername ?? '')).trim();

  if (mode === 'pin') {
    const cleanPin = credential.trim();
    if (!targetUsername) {
      return {
        ok: false,
        reason: 'missing_input',
        message: 'Seleccioná un perfil o indicá tu nombre de usuario.',
      };
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      return {
        ok: false,
        reason: 'invalid_credentials',
        message: 'Ingresá un PIN válido de 4 a 6 dígitos.',
      };
    }

    const serverRes = await loginServerWithPin(targetUsername, cleanPin, fetchImpl);

    if (serverRes.ok) {
      let localUser: AppUser | null = null;
      if (selectedUser) {
        if (selectedUser.pinHash) {
          const verifiedLocal = await authenticateUserWithPin(selectedUser.id, cleanPin);
          if (verifiedLocal) {
            localUser = verifiedLocal;
          } else if (seguridadHabilitada) {
            // AC-004: si el PIN no corresponde al perfil local seleccionado, jamás desbloquear otra cuenta.
            return {
              ok: false,
              reason: 'invalid_credentials',
              message: 'El PIN ingresado no corresponde al perfil seleccionado.',
            };
          } else {
            localUser = activateLocalUserSession(selectedUser);
          }
        } else {
          localUser = activateLocalUserSession(selectedUser);
        }
      } else {
        const matched = findActiveLocalUserByUsername(serverRes.user.usuario);
        if (matched) {
          localUser = activateLocalUserSession(matched);
        }
      }

      syncSessionAfterServerLogin(serverRes.user);
      setLastSelectedUsername(localUser?.username ?? serverRes.user.usuario);

      return {
        ok: true,
        localUser,
        serverUser: serverRes.user,
        offlineMode: false,
      };
    }

    if (isServerLoginFailure(serverRes)) {
      if (serverRes.reason === 'pin_remote_forbidden') {
        return {
          ok: false,
          reason: 'pin_remote_forbidden',
          switchToPassword: true,
          message: serverRes.error,
        };
      }

      if (serverRes.reason === 'rate_limited') {
        return {
          ok: false,
          reason: 'rate_limited',
          message: serverRes.error,
        };
      }

      if (serverRes.reason === 'reparto_forbidden') {
        return {
          ok: false,
          reason: 'reparto_forbidden',
          message: serverRes.error,
        };
      }

      if (serverRes.reason === 'invalid_credentials') {
        // AF-01: si el PIN local coincide con el perfil seleccionado pero el servidor respondió 401,
        // guiar al usuario para ingresar con contraseña y vincular su PIN (sin desbloquear otra cuenta).
        if (selectedUser?.pinHash) {
          const localMatchesSelected = await verifyPin(cleanPin, selectedUser.pinHash);
          if (localMatchesSelected) {
            return {
              ok: false,
              reason: 'pin_not_linked_on_server',
              switchToPassword: true,
              message:
                'Tu PIN local es válido pero aún no está registrado en el servidor. Ingresá con tu contraseña para abrir sesión y vincular el PIN.',
            };
          }
        }
        return {
          ok: false,
          reason: 'invalid_credentials',
          message: serverRes.error,
        };
      }

      // AF-02 / AC-007: servidor offline -> validar PIN estrictamente contra el perfil seleccionado.
      const candidateUser = selectedUser ?? findActiveLocalUserByUsername(targetUsername);
      if (candidateUser) {
        const localUser = await authenticateUserWithPin(candidateUser.id, cleanPin);
        if (localUser) {
          setLastSelectedUsername(localUser.username);
          return {
            ok: true,
            localUser,
            serverUser: null,
            offlineMode: true,
            message: 'Servidor sin conexión: ingresaste en modo local.',
          };
        }
      }

      return {
        ok: false,
        reason: 'offline_invalid_local',
        message: 'PIN incorrecto para el perfil seleccionado (modo local).',
      };
    }

    return {
      ok: false,
      reason: 'invalid_credentials',
      message: 'No se pudo completar el ingreso con PIN.',
    };
  }

  // Modo Contraseña
  if (!targetUsername || !credential) {
    return {
      ok: false,
      reason: 'missing_input',
      message: 'Ingresá usuario y contraseña.',
    };
  }

  const serverRes = await loginServerWithPassword(targetUsername, credential, fetchImpl);

  if (serverRes.ok) {
    let localUser = await authenticateWithPassword(targetUsername, credential);
    if (!localUser) {
      const candidate =
        selectedUser && selectedUser.username.toLowerCase() === serverRes.user.usuario.toLowerCase()
          ? selectedUser
          : findActiveLocalUserByUsername(serverRes.user.usuario);
      if (candidate) {
        localUser = activateLocalUserSession(candidate);
      }
    }

    syncSessionAfterServerLogin(serverRes.user);
    setLastSelectedUsername(localUser?.username ?? serverRes.user.usuario);

    return {
      ok: true,
      localUser,
      serverUser: serverRes.user,
      offlineMode: false,
    };
  }

  if (isServerLoginFailure(serverRes)) {
    if (serverRes.reason === 'reparto_forbidden') {
      return {
        ok: false,
        reason: 'reparto_forbidden',
        message: serverRes.error,
      };
    }

    if (serverRes.reason === 'rate_limited') {
      return {
        ok: false,
        reason: 'rate_limited',
        message: serverRes.error,
      };
    }

    if (serverRes.reason === 'invalid_credentials') {
      return {
        ok: false,
        reason: 'invalid_credentials',
        message: serverRes.error,
      };
    }
  }

  // AF-02 / AC-007: servidor offline -> validar contraseña localmente.
  const localUser = await authenticateWithPassword(targetUsername, credential);
  if (localUser) {
    if (localUser.rol === 'REPARTO') {
      setActiveSessionUser(null);
      return {
        ok: false,
        reason: 'reparto_forbidden',
        message: REPARTO_FORBIDDEN_MSG,
      };
    }
    setLastSelectedUsername(localUser.username);
    return {
      ok: true,
      localUser,
      serverUser: null,
      offlineMode: true,
      message: 'Servidor sin conexión: ingresaste en modo local.',
    };
  }

  return {
    ok: false,
    reason: 'offline_invalid_local',
    message: 'Usuario o contraseña incorrectos (modo local).',
  };
}

/**
 * Lista los usuarios del servidor (`GET /api/auth/users`, exclusivo de `ADMIN`).
 */
export async function listServerUsers(fetchImpl: typeof fetch = fetch): Promise<ListServerUsersResult> {
  try {
    const res = await fetchImpl('/api/auth/users', {
      method: 'GET',
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extractServerError(data) || 'No se pudo obtener la lista de usuarios del servidor.',
      };
    }
    const rawUsers =
      data && typeof data === 'object' && Array.isArray((data as { users?: unknown }).users)
        ? (data as { users: unknown[] }).users
        : [];
    const users: ServerUserSummary[] = rawUsers
      .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
      .filter((u) => typeof u.usuario === 'string' && isServerAuthRole(u.rol))
      .map((u) => ({
        usuario: String(u.usuario),
        rol: u.rol as ServerAuthRole,
        hasPin: Boolean(u.hasPin),
      }));
    return { ok: true, users };
  } catch {
    return {
      ok: false,
      error: 'Sin conexión con el servidor al listar usuarios.',
    };
  }
}

/**
 * Crea o actualiza un usuario en el servidor (`PUT /api/auth/users/:usuario`, exclusivo de `ADMIN`).
 */
export async function syncServerUserUpsert(
  usuario: string,
  payload: ServerUserUpsertPayload,
  fetchImpl: typeof fetch = fetch
): Promise<SyncServerUserUpsertResult> {
  const cleanUser = usuario.trim();
  if (!cleanUser) {
    return { ok: false, error: 'Nombre de usuario inválido.' };
  }
  try {
    const res = await fetchImpl(`/api/auth/users/${encodeURIComponent(cleanUser)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extractServerError(data) || 'No se pudo sincronizar el usuario en el servidor.',
      };
    }
    const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const rol = isServerAuthRole(obj.rol) ? obj.rol : payload.rol;
    return {
      ok: true,
      status: res.status,
      user: {
        usuario: typeof obj.usuario === 'string' ? obj.usuario : cleanUser,
        rol,
        hasPin: Boolean(obj.hasPin),
      },
      created: obj.created === true || res.status === 201,
    };
  } catch {
    return {
      ok: false,
      error: 'Sin conexión con el servidor al sincronizar el usuario.',
    };
  }
}

/**
 * Elimina un usuario del servidor (`DELETE /api/auth/users/:usuario`, exclusivo de `ADMIN`).
 */
export async function syncServerUserDelete(
  usuario: string,
  fetchImpl: typeof fetch = fetch
): Promise<SyncServerUserDeleteResult> {
  const cleanUser = usuario.trim();
  if (!cleanUser) {
    return { ok: false, error: 'Nombre de usuario inválido.' };
  }
  try {
    const res = await fetchImpl(`/api/auth/users/${encodeURIComponent(cleanUser)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extractServerError(data) || 'No se pudo eliminar el usuario del servidor.',
      };
    }
    return {
      ok: true,
      status: res.status,
      usuario: cleanUser,
    };
  } catch {
    return {
      ok: false,
      error: 'Sin conexión con el servidor al eliminar el usuario.',
    };
  }
}
