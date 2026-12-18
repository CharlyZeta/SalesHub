import React, { useId, useState } from 'react';
import { AlertCircle, Lock, LogOut, RefreshCw, ShieldAlert, User } from 'lucide-react';
import type { UserRole } from '../../types';
import type { EntregasSessionUser } from '../../services/entregasApi';

export interface EntregasLoginViewProps {
  title: string;
  subtitle: string;
  onLogin: (usuario: string, password: string) => Promise<void>;
  notice?: string | null;
  initialError?: string | null;
}

export const EntregasLoginView: React.FC<EntregasLoginViewProps> = ({
  title,
  subtitle,
  onLogin,
  notice,
  initialError,
}) => {
  const userInputId = useId();
  const passwordInputId = useId();
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanUser = usuario.trim();
    const currentPassword = password;
    setPassword('');

    if (!cleanUser || !currentPassword) {
      setError('Ingresá usuario y contraseña.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onLogin(cleanUser, currentPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 text-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2.5 py-1">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SalesHub</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 pt-1">{title}</h1>
          <p className="text-sm text-slate-600">{subtitle}</p>
        </div>

        {notice && (
          <div
            role="status"
            className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 break-words"
          >
            {notice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 text-sm bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 break-words"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label htmlFor={userInputId} className="block text-sm font-medium text-slate-700">
              Usuario
            </label>
            <input
              id={userInputId}
              name="usuario"
              type="text"
              autoComplete="username"
              value={usuario}
              onChange={(e) => setUsuario(e.target.value)}
              disabled={submitting}
              required
              className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor={passwordInputId} className="block text-sm font-medium text-slate-700">
              Contraseña
            </label>
            <input
              id={passwordInputId}
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
              className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {submitting ? 'Ingresando...' : 'Iniciar sesión'}
          </button>
        </form>
      </div>
    </div>
  );
};

export interface EntregasAccessDeniedViewProps {
  title: string;
  user: EntregasSessionUser;
  allowedRoles: UserRole[];
  onLogout: () => Promise<void> | void;
}

export const EntregasAccessDeniedView: React.FC<EntregasAccessDeniedViewProps> = ({
  title,
  user,
  allowedRoles,
  onLogout,
}) => {
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 text-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-red-200 rounded-xl shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-3 text-red-700">
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-100">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-red-600">{title}</p>
            <h1 className="text-lg font-bold text-slate-900">Acceso denegado</h1>
          </div>
        </div>

        <p className="text-sm text-slate-700 break-words">
          Tu usuario <span className="font-semibold text-slate-900">{user.usuario}</span> tiene rol{' '}
          <span className="inline-block font-mono text-xs font-semibold bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
            {user.rol}
          </span>
          , que no tiene permiso para acceder a esta vista.
        </p>

        <p className="text-xs text-slate-500">
          Roles habilitados: <span className="font-semibold text-slate-700">{allowedRoles.join(', ')}</span>.
        </p>

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer disabled:opacity-60"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>{loggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
        </button>
      </div>
    </div>
  );
};

export interface EntregasHeaderProps {
  title: string;
  subtitle?: string;
  user: EntregasSessionUser;
  onLogout: () => Promise<void> | void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

export const EntregasHeader: React.FC<EntregasHeaderProps> = ({
  title,
  subtitle,
  user,
  onLogout,
  onRefresh,
  refreshing = false,
}) => {
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <header className="w-full bg-white border-b border-slate-200 sticky top-0 z-20">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{title}</h1>
          {subtitle && <p className="text-xs text-slate-500 truncate">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 max-w-full">
            <User className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <span className="font-semibold truncate max-w-[120px]">{user.usuario}</span>
            <span className="font-mono text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 shrink-0">
              {user.rol}
            </span>
          </div>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Actualizar</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-60"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </div>
    </header>
  );
};
