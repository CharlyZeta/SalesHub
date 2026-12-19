/**
 * Coordinador de pausa y reanudación de servicios dependientes del servidor
 * (backups automáticos, WooCommerce y seguimiento Andreani) ante sesión vencida
 * (HTTP 401) o falta de conexión de red (FEAT-ENTREGAS-004: AF-03, BR-007, AC-008).
 *
 * El resto de la app (localStorage / IndexedDB / UI) sigue operando con normalidad.
 * La contraseña nunca se guarda en memoria, almacenamiento ni logs.
 */

export type ServerPauseReason = 'session_expired' | 'offline';
export type ServerServiceKey = 'backups' | 'woo' | 'andreani';

export interface ServerSessionUser {
  usuario: string;
  rol: string;
}

export interface ServerSessionPauseState {
  reason: ServerPauseReason | null;
  pausedServices: Record<ServerServiceKey, boolean>;
  pendingAutoBackup: boolean;
  user: ServerSessionUser | null;
  notice: string | null;
}

export interface ServerSessionResumeInfo {
  pendingAutoBackup: boolean;
}

export interface VerifyServerSessionResult {
  ok: boolean;
  status?: number;
  user?: ServerSessionUser;
}

export interface ReenterServerSessionResult {
  ok: boolean;
  status?: number;
  error?: string;
  user?: ServerSessionUser;
}

type PauseListener = (state: ServerSessionPauseState) => void;
type ResumeCallback = (info: ServerSessionResumeInfo) => void | Promise<void>;
type LoginCallback = (user: ServerSessionUser) => void;

const NOTICE_BY_REASON: Record<ServerPauseReason, string> = {
  session_expired:
    'Sesión vencida en el servidor: backups automáticos, WooCommerce y seguimiento Andreani están pausados hasta que vuelvas a ingresar. El resto de la app sigue funcionando.',
  offline:
    'Sin conexión con el servidor: backups automáticos, WooCommerce y seguimiento Andreani están pausados hasta recuperar la conexión. El resto de la app sigue funcionando.',
};

function createInitialState(): ServerSessionPauseState {
  return {
    reason: null,
    pausedServices: {
      backups: false,
      woo: false,
      andreani: false,
    },
    pendingAutoBackup: false,
    user: null,
    notice: null,
  };
}

let currentState: ServerSessionPauseState = createInitialState();
const stateListeners = new Set<PauseListener>();
const resumeCallbacks = new Set<ResumeCallback>();
const loginCallbacks = new Set<LoginCallback>();

function emitState(nextState: ServerSessionPauseState): void {
  currentState = nextState;
  for (const listener of stateListeners) {
    try {
      listener(currentState);
    } catch (err) {
      console.error('[serverSessionPause] Error en listener de estado:', err);
    }
  }
}

function classifyFailure(errorOrStatus: number | unknown): ServerPauseReason | null {
  if (typeof errorOrStatus === 'number') {
    return errorOrStatus === 401 ? 'session_expired' : null;
  }

  if (errorOrStatus && typeof errorOrStatus === 'object') {
    const maybeStatus = (errorOrStatus as { status?: unknown }).status;
    if (typeof maybeStatus === 'number') {
      return maybeStatus === 401 ? 'session_expired' : null;
    }
  }

  if (errorOrStatus instanceof TypeError) {
    return 'offline';
  }

  if (errorOrStatus instanceof Error) {
    const msg = errorOrStatus.message || '';
    if (/\bHTTP\s+\d{3}\b/i.test(msg)) {
      return null;
    }
    if (/failed to fetch|load failed|fetch failed|network\s?error|networkerror|econnrefused|offline/i.test(msg)) {
      return 'offline';
    }
  }

  return null;
}

function parseSessionUser(data: unknown): ServerSessionUser | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const candidate = data as { usuario?: unknown; rol?: unknown };
  if (typeof candidate.usuario === 'string' && typeof candidate.rol === 'string') {
    return { usuario: candidate.usuario, rol: candidate.rol };
  }
  return undefined;
}

async function resumeFromPause(user?: ServerSessionUser): Promise<void> {
  const wasPaused = currentState.reason !== null;
  const hadPendingAutoBackup = currentState.pendingAutoBackup;

  emitState({
    reason: null,
    pausedServices: { backups: false, woo: false, andreani: false },
    pendingAutoBackup: false,
    user: user ?? currentState.user,
    notice: null,
  });

  if (!wasPaused && !hadPendingAutoBackup) return;

  const info: ServerSessionResumeInfo = { pendingAutoBackup: hadPendingAutoBackup };
  const tasks = Array.from(resumeCallbacks).map((cb) =>
    Promise.resolve()
      .then(() => cb(info))
      .catch((err) => {
        console.error('[serverSessionPause] Error al reanudar servicio:', err);
      })
  );
  await Promise.allSettled(tasks);
}

export function getServerSessionPauseState(): ServerSessionPauseState {
  return currentState;
}

export function isServerServicesPaused(): boolean {
  return currentState.reason !== null;
}

export function subscribeServerSessionPause(listener: PauseListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function reportServerApiFailure(
  service: ServerServiceKey,
  errorOrStatus: number | unknown
): ServerPauseReason | null {
  const reason = classifyFailure(errorOrStatus);
  if (!reason) return null;

  const alreadySame =
    currentState.reason === reason &&
    currentState.pausedServices[service] &&
    currentState.notice === NOTICE_BY_REASON[reason];
  if (alreadySame) return reason;

  emitState({
    ...currentState,
    reason,
    pausedServices: {
      ...currentState.pausedServices,
      [service]: true,
    },
    user: reason === 'session_expired' ? null : currentState.user,
    notice: NOTICE_BY_REASON[reason],
  });

  return reason;
}

export function markPendingAutoBackup(pending: boolean): void {
  if (currentState.pendingAutoBackup === pending) return;
  emitState({
    ...currentState,
    pendingAutoBackup: pending,
  });
}

export function onServerSessionResume(callback: ResumeCallback): () => void {
  resumeCallbacks.add(callback);
  return () => {
    resumeCallbacks.delete(callback);
  };
}

export function onServerSessionLogin(callback: LoginCallback): () => void {
  loginCallbacks.add(callback);
  return () => {
    loginCallbacks.delete(callback);
  };
}

/**
 * Notifica que una sesión válida en el servidor quedó activa desde otro flujo
 * (ej. conexión o reingreso de ventasSyncService) para reanudar servicios pausados.
 */
export function notifyServerSessionActive(user: ServerSessionUser): void {
  void resumeFromPause(user);
}

export async function verifyServerSession(fetchImpl: typeof fetch = fetch): Promise<VerifyServerSessionResult> {
  try {
    const res = await fetchImpl('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const user = parseSessionUser(data);
      await resumeFromPause(user);
      return { ok: true, status: res.status, user };
    }

    if (res.status === 401) {
      emitState({
        ...currentState,
        reason: 'session_expired',
        user: null,
        notice: NOTICE_BY_REASON.session_expired,
      });
      return { ok: false, status: 401 };
    }

    return { ok: false, status: res.status };
  } catch {
    emitState({
      ...currentState,
      reason: 'offline',
      notice: NOTICE_BY_REASON.offline,
    });
    return { ok: false };
  }
}

export async function reenterServerSession(
  usuario: string,
  password: string,
  fetchImpl: typeof fetch = fetch
): Promise<ReenterServerSessionResult> {
  try {
    const res = await fetchImpl('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, password }),
    });

    const data = await res.json().catch(() => null);

    if (res.ok) {
      const user = parseSessionUser(data) ?? { usuario, rol: '' };
      await resumeFromPause(user);
      for (const cb of loginCallbacks) {
        try {
          cb(user);
        } catch (err) {
          console.error('[serverSessionPause] Error en listener de login:', err);
        }
      }
      return { ok: true, status: res.status, user };
    }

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
      status: res.status,
      error: serverError || fallbackError,
    };
  } catch {
    emitState({
      ...currentState,
      reason: 'offline',
      notice: NOTICE_BY_REASON.offline,
    });
    return {
      ok: false,
      error: 'Sin conexión con el servidor.',
    };
  }
}

export function resetServerSessionPauseForTests(): void {
  currentState = createInitialState();
  stateListeners.clear();
  resumeCallbacks.clear();
  loginCallbacks.clear();
}

// Al recuperar conectividad del navegador, verifica si el servidor volvió y la sesión sigue vigente.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    if (currentState.reason === 'offline') {
      void verifyServerSession();
    }
  });
}
