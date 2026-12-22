import React, { useState, useEffect, useMemo } from 'react';
import {
  Lock,
  KeyRound,
  ShieldAlert,
  User,
  UserPlus,
  Eye,
  EyeOff,
  Server,
  WifiOff,
  Timer,
  ShieldCheck,
  Info,
  Store,
} from 'lucide-react';
import { SecurityConfig, UserRole, AppUser, AuthMode } from '../types';
import { addSystemLog } from '../utils/logger';
import { authLockWaitMs } from '../utils/security';
import { ensureDefaultAdminExists, getUsers } from '../services/userService';
import {
  getLastSelectedUsername,
  setLastSelectedUsername,
  unifiedAuthenticate,
  type UnifiedAuthMode,
} from '../services/unifiedAuthService';
import { UserAvatar } from './UserAvatar';

const LOCKOUT_KEY = 'saleshub_auth_lockout_v1';

interface LockoutState {
  count: number;
  lockedUntil: number;
}

const loadLockout = (): LockoutState => {
  try {
    const raw = sessionStorage.getItem(LOCKOUT_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return { count: Number(p.count) || 0, lockedUntil: Number(p.lockedUntil) || 0 };
    }
  } catch {
    // sessionStorage no disponible
  }
  return { count: 0, lockedUntil: 0 };
};

const persistLockout = (state: LockoutState) => {
  try {
    sessionStorage.setItem(LOCKOUT_KEY, JSON.stringify(state));
  } catch {
    // fallback
  }
};

const clearLockout = () => {
  try {
    sessionStorage.removeItem(LOCKOUT_KEY);
  } catch {
    // ignore
  }
};

function readActiveProfiles(): AppUser[] {
  return getUsers().filter((u) => u.activo && u.rol !== 'REPARTO');
}

function pickInitialProfileId(profiles: AppUser[]): string {
  if (profiles.length === 0) return '';
  const lastUsername = getLastSelectedUsername();
  if (lastUsername) {
    const matched = profiles.find((u) => u.username.toLowerCase() === lastUsername.toLowerCase());
    if (matched) return matched.id;
  }
  return profiles[0].id;
}

export interface AuthModalProps {
  isOpen: boolean;
  onUnlock: (role: UserRole) => void;
  onUnlockSession?: (user: AppUser) => void;
  securityConfig: SecurityConfig;
  isInitialLock?: boolean;
  serverAuthRequired?: boolean;
  serverStatus?: 'checking' | 'authenticated' | 'unauthenticated' | 'offline';
  onContinueLocalOnly?: () => void;
  fetchImpl?: typeof fetch;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onUnlock,
  onUnlockSession,
  securityConfig,
  isInitialLock = false,
  serverAuthRequired = false,
  serverStatus,
  onContinueLocalOnly,
  fetchImpl,
}) => {
  const authMode: AuthMode = securityConfig.modoAutenticacion || 'hibrido_pin_o_password';

  // Perfiles locales activos (BR-001: solo almacenamiento local, nunca REPARTO)
  const [profiles, setProfiles] = useState<AppUser[]>(() => readActiveProfiles());
  const [selectedProfileId, setSelectedProfileId] = useState<string>(() => pickInitialProfileId(readActiveProfiles()));
  const [useManualUser, setUseManualUser] = useState<boolean>(false);

  // Pestaña activa: PIN o Contraseña en la misma ventana
  const [activeTab, setActiveTab] = useState<UnifiedAuthMode>(() =>
    authMode === 'solo_password' ? 'password' : 'pin'
  );
  const [allowPasswordFallback, setAllowPasswordFallback] = useState<boolean>(false);

  // Inputs
  const [pinInput, setPinInput] = useState('');
  const [manualUsername, setManualUsername] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  // Bloqueo progresivo ante intentos fallidos
  const [lockState, setLockState] = useState<LockoutState>(loadLockout);
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const lockRemainingSec = Math.max(0, Math.ceil((lockState.lockedUntil - nowTs) / 1000));

  // Cargar perfiles locales activos e inicializar admin predeterminado al abrir
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const syncProfiles = async () => {
      try {
        await ensureDefaultAdminExists();
      } catch (err) {
        console.error('Error al inicializar admin:', err);
      }
      if (cancelled) return;
      const active = readActiveProfiles();
      setProfiles(active);
      setSelectedProfileId((prev) => {
        if (prev && active.some((u) => u.id === prev)) return prev;
        return pickInitialProfileId(active);
      });
    };
    void syncProfiles();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Ajustar pestaña cuando cambia la política de autenticación
  useEffect(() => {
    if (authMode === 'solo_password') {
      setActiveTab('password');
    } else if (authMode === 'solo_pin' && !allowPasswordFallback) {
      setActiveTab('pin');
    }
  }, [authMode, allowPasswordFallback]);

  // Cuenta regresiva mientras el login esté bloqueado
  useEffect(() => {
    if (!isOpen || lockState.lockedUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      setNowTs(Date.now());
      if (Date.now() >= lockState.lockedUntil) {
        window.clearInterval(id);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [isOpen, lockState.lockedUntil]);

  const selectedUser = useMemo(
    () => (useManualUser ? null : (profiles.find((u) => u.id === selectedProfileId) ?? profiles[0] ?? null)),
    [profiles, selectedProfileId, useManualUser]
  );

  if (!isOpen) return null;

  const effectiveTab: UnifiedAuthMode =
    useManualUser || authMode === 'solo_password'
      ? 'password'
      : authMode === 'solo_pin' && !allowPasswordFallback
        ? 'pin'
        : activeTab;

  const showMethodTabs =
    !useManualUser && (authMode === 'hibrido_pin_o_password' || (authMode === 'solo_pin' && allowPasswordFallback));

  const titleText = isInitialLock || serverAuthRequired ? 'Ingresar a SalesHub' : 'Sesión bloqueada';

  const renderServerStatusChip = () => {
    if (serverStatus === 'authenticated') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          <Server className="w-3 h-3" aria-hidden={true} />
          <span>Servidor conectado</span>
        </span>
      );
    }
    if (serverStatus === 'offline') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300">
          <WifiOff className="w-3 h-3" aria-hidden={true} />
          <span>Sin conexión al servidor · modo local</span>
        </span>
      );
    }
    if (serverStatus === 'unauthenticated' || serverAuthRequired) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[11px] font-medium text-blue-700 dark:text-blue-300">
          <Server className="w-3 h-3" aria-hidden={true} />
          <span>Ingreso diario requerido</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300">
        <Lock className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden={true} />
        <span>Puesto de Atención • Sesión Protegida</span>
      </span>
    );
  };

  const handleSelectProfile = (user: AppUser) => {
    setUseManualUser(false);
    setSelectedProfileId(user.id);
    setErrorMsg('');
    setInfoMsg('');
  };

  const handleToggleManualUser = () => {
    setUseManualUser((prev) => {
      const next = !prev;
      if (next) {
        setActiveTab('password');
      } else if (authMode !== 'solo_password') {
        setActiveTab('pin');
      }
      return next;
    });
    setErrorMsg('');
    setInfoMsg('');
  };

  const handleSuccessUnlock = (user: AppUser, offlineMode: boolean) => {
    clearLockout();
    setLockState({ count: 0, lockedUntil: 0 });
    setNowTs(Date.now());
    setLastSelectedUsername(user.username);
    addSystemLog(
      'INFO',
      'Seguridad',
      `Autenticación unificada exitosa: ${user.username} (${user.rol})${offlineMode ? ' [modo local]' : ''}`
    );

    if (onUnlockSession) {
      onUnlockSession(user);
    }
    onUnlock(user.rol);

    setPinInput('');
    setPasswordInput('');
    setErrorMsg('');
    setInfoMsg('');
  };

  const handleFailedAttempt = (contextDesc: string, customMessage?: string) => {
    const nextCount = lockState.count + 1;
    const waitMs = authLockWaitMs(nextCount);
    const nextState: LockoutState = { count: nextCount, lockedUntil: Date.now() + waitMs };
    persistLockout(nextState);
    setLockState(nextState);
    setNowTs(Date.now());

    if (waitMs > 0) {
      addSystemLog('WARN', 'Seguridad', `Bloqueo temporal por intentos fallidos (${waitMs / 1000}s)`, {
        intentos: nextCount,
      });
      setErrorMsg(`Demasiados intentos fallidos. Aplicación bloqueada temporalmente por ${waitMs / 1000} segundos.`);
    } else {
      addSystemLog('WARN', 'Seguridad', `Intento fallido de autenticación (${contextDesc})`);
      setErrorMsg(customMessage || 'Credenciales incorrectas. Verificá tu PIN o contraseña.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    if (lockRemainingSec > 0) {
      setErrorMsg(`Acceso bloqueado temporalmente. Reintentá en ${lockRemainingSec} segundos.`);
      return;
    }
    if (isVerifying) return;

    const credential = effectiveTab === 'pin' ? pinInput.trim() : passwordInput;
    if (effectiveTab === 'pin' && !credential) {
      setErrorMsg('Ingresá tu PIN de acceso.');
      return;
    }
    if (effectiveTab === 'password') {
      if (useManualUser && !manualUsername.trim()) {
        setErrorMsg('Ingresá tu nombre de usuario.');
        return;
      }
      if (!credential) {
        setErrorMsg('Ingresá tu contraseña.');
        return;
      }
    }

    setIsVerifying(true);
    try {
      const result = await unifiedAuthenticate({
        mode: effectiveTab,
        selectedUser: useManualUser ? null : selectedUser,
        manualUsername: useManualUser ? manualUsername : undefined,
        credential,
        seguridadHabilitada: Boolean(securityConfig.seguridadHabilitada),
        fetchImpl,
      });

      if (result.ok) {
        const unlockedUser: AppUser = result.localUser ?? {
          id: `SERVER-${result.serverUser?.usuario ?? manualUsername.trim()}`,
          username: result.serverUser?.usuario ?? manualUsername.trim(),
          nombre: result.serverUser?.usuario ?? manualUsername.trim(),
          rol: result.serverUser?.rol ?? 'OPERADOR',
          passwordHash: '',
          activo: true,
          creadoEn: new Date().toISOString(),
        };
        handleSuccessUnlock(unlockedUser, Boolean(result.offlineMode));
        return;
      }

      if (result.reason === 'pin_remote_forbidden' || result.reason === 'pin_not_linked_on_server') {
        setAllowPasswordFallback(true);
        setActiveTab('password');
        setPinInput('');
        setInfoMsg(result.message || 'Ingresá con tu contraseña para continuar.');
        return;
      }

      if (result.reason === 'reparto_forbidden') {
        setErrorMsg(result.message || 'El perfil REPARTO solo puede ingresar desde la pantalla /reparto.');
        return;
      }

      if (result.reason === 'missing_input') {
        setErrorMsg(result.message || 'Completá los campos requeridos.');
        return;
      }

      handleFailedAttempt(
        effectiveTab === 'pin'
          ? `PIN @${selectedUser?.username ?? 'usuario'}`
          : `Usuario ${selectedUser?.username ?? manualUsername}`,
        result.message
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error durante la verificación de credenciales.';
      setErrorMsg(message);
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/80 dark:bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto">
        {/* Cabecera moderna */}
        <div className="bg-gradient-to-b from-slate-50 to-white dark:from-slate-950 dark:to-slate-900 px-6 pt-5 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm shrink-0">
                <Store className="w-5 h-5" aria-hidden={true} />
              </div>
              <div>
                <h2
                  id="auth-modal-title"
                  className="text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-tight"
                >
                  {titleText}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  SalesHub • Elegí tu perfil e ingresá en un solo paso
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderServerStatusChip()}</div>
          </div>
        </div>

        {/* Cuerpo */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs text-slate-800 dark:text-slate-200">
          {/* Selector visual de perfiles con avatares (BR-001 / BR-002) */}
          {profiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Perfiles del local
                </span>
                <button
                  type="button"
                  onClick={handleToggleManualUser}
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md transition-colors cursor-pointer ${
                    useManualUser
                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden={true} />
                  <span>{useManualUser ? 'Volver a perfiles' : 'Otro usuario'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {profiles.map((profile) => {
                  const isSelected = !useManualUser && selectedUser?.id === profile.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      aria-pressed={isSelected}
                      data-profile-card={profile.username}
                      onClick={() => handleSelectProfile(profile)}
                      className={`group flex flex-col items-center text-center p-3 rounded-xl border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                        isSelected
                          ? 'bg-blue-50/90 dark:bg-blue-950/40 border-blue-500 dark:border-blue-400 ring-2 ring-blue-500/30 shadow-xs'
                          : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-slate-800'
                      }`}
                    >
                      <UserAvatar user={profile} size="md" showInitialsBadge />
                      <span className="mt-2 font-bold text-xs text-slate-900 dark:text-slate-100 line-clamp-1">
                        {profile.nombre}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-full">
                        @{profile.username}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Banner persistente del perfil seleccionado (BR-002 / AC-004) */}
          <div
            data-testid="selected-profile-banner"
            className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700"
          >
            {selectedUser && !useManualUser ? (
              <>
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatar user={selectedUser} size="sm" showInitialsBadge />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      Ingresando como <span className="font-bold">{selectedUser.nombre}</span>{' '}
                      <span className="font-mono text-slate-500 dark:text-slate-400">(@{selectedUser.username})</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Rol: {selectedUser.rol === 'ADMIN' ? 'Administrador' : 'Operador'}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" aria-hidden={true} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Ingresando como{' '}
                    <span className="font-mono">
                      {manualUsername.trim() ? `@${manualUsername.trim()}` : 'otro usuario'}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Acceso manual con contraseña</p>
                </div>
              </div>
            )}
          </div>

          {/* Selector unificado PIN | Contraseña */}
          {showMethodTabs && (
            <div
              role="tablist"
              aria-label="Método de ingreso"
              className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'pin'}
                onClick={() => {
                  setActiveTab('pin');
                  setErrorMsg('');
                  setInfoMsg('');
                }}
                className={`py-2 px-3 rounded-lg font-semibold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  effectiveTab === 'pin'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden={true} />
                <span>PIN rápido</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'password'}
                onClick={() => {
                  setActiveTab('password');
                  setErrorMsg('');
                  setInfoMsg('');
                }}
                className={`py-2 px-3 rounded-lg font-semibold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  effectiveTab === 'password'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Lock className="w-3.5 h-3.5" aria-hidden={true} />
                <span>Contraseña</span>
              </button>
            </div>
          )}

          {/* Campo de credenciales */}
          {effectiveTab === 'pin' ? (
            <div className="space-y-1.5">
              <label htmlFor="auth-pin-input" className="block font-semibold text-slate-700 dark:text-slate-300">
                PIN personal (4 a 6 dígitos)
              </label>
              <div className="relative">
                <input
                  id="auth-pin-input"
                  type={showSecret ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="••••"
                  maxLength={6}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                  autoFocus
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl pl-4 pr-10 py-2.5 font-mono text-center tracking-[0.4em] text-lg font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((prev) => !prev)}
                  aria-label={showSecret ? 'Ocultar PIN' : 'Mostrar PIN'}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                El PIN se valida únicamente contra el perfil seleccionado (en red local abre también la sesión del
                servidor).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {(useManualUser || profiles.length === 0) && (
                <div>
                  <label
                    htmlFor="auth-username-input"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Nombre de usuario
                  </label>
                  <div className="relative">
                    <input
                      id="auth-username-input"
                      type="text"
                      autoComplete="username"
                      placeholder="ej: admin o tu usuario"
                      value={manualUsername}
                      onChange={(e) => setManualUsername(e.target.value)}
                      autoFocus
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-slate-900"
                    />
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-password-input"
                  className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    id="auth-password-input"
                    type={showSecret ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    autoFocus={!useManualUser && profiles.length > 0}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl pl-9 pr-10 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-slate-900"
                  />
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                  <button
                    type="button"
                    onClick={() => setShowSecret((prev) => !prev)}
                    aria-label={showSecret ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                  >
                    {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Avisos informativos (ej. AF-01: cambio automático a Contraseña) */}
          {infoMsg && (
            <div
              role="status"
              aria-live="polite"
              className="bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 p-2.5 rounded-xl flex items-start gap-2 text-xs font-medium"
            >
              <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" aria-hidden={true} />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* Alertas de bloqueo o error */}
          {lockRemainingSec > 0 ? (
            <div
              role="alert"
              className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 p-2.5 rounded-xl flex items-center gap-2 text-xs font-medium"
            >
              <Timer className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden={true} />
              <span>
                Bloqueo temporal por seguridad. Reintentá en{' '}
                <strong className="font-mono">{lockRemainingSec} segundos</strong>.
              </span>
            </div>
          ) : (
            errorMsg && (
              <div
                role="alert"
                className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 p-2.5 rounded-xl flex items-start gap-2 text-xs font-medium"
              >
                <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden={true} />
                <span>{errorMsg}</span>
              </div>
            )
          )}

          {/* Botón principal */}
          <button
            type="submit"
            disabled={isVerifying || lockRemainingSec > 0}
            className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <KeyRound className="w-4 h-4" aria-hidden={true} />
            <span>
              {isVerifying
                ? 'Verificando...'
                : lockRemainingSec > 0
                  ? `Bloqueado (${lockRemainingSec}s)`
                  : effectiveTab === 'password'
                    ? 'Ingresar con Contraseña'
                    : 'Ingresar con PIN'}
            </span>
          </button>

          {/* Escape discreto solo si seguridad local está desactivada (AF-02) */}
          {!securityConfig.seguridadHabilitada && onContinueLocalOnly && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={onContinueLocalOnly}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer"
              >
                Continuar solo en modo local (sin servidor)
              </button>
            </div>
          )}
        </form>

        {/* Pie de seguridad */}
        <div className="bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 px-4 py-2.5 text-center text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden={true} />
          <span>Sesión local y de servidor protegidas • Sin almacenamiento de contraseñas</span>
        </div>
      </div>
    </div>
  );
};

export default AuthModal;
