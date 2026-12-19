import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CloudOff, KeyRound, LogIn, RefreshCw, X } from 'lucide-react';
import type { ConnectVentasResult, VentasSyncServerRole, VentasSyncStatus } from '../services/ventasSyncService';

export interface VentasSyncBadgeProps {
  status: VentasSyncStatus;
  lastError?: string | null;
  pendingCount?: number;
  onClick?: () => void;
  disabled?: boolean;
}

const BADGE_STYLES: Record<
  VentasSyncStatus,
  {
    container: string;
    dot: string;
    title: string;
  }
> = {
  'sin conectar': {
    container:
      'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700',
    dot: 'bg-slate-400',
    title: 'Servidor de ventas sin conectar',
  },
  sincronizando: {
    container:
      'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/60',
    dot: 'bg-blue-500 animate-pulse',
    title: 'Sincronizando ventas con el servidor',
  },
  'al día': {
    container:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
    dot: 'bg-emerald-500',
    title: 'Ventas sincronizadas con el servidor',
  },
  pendiente: {
    container:
      'bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/60',
    dot: 'bg-amber-500',
    title: 'Hay cambios pendientes de sincronizar con el servidor',
  },
  'requiere ingreso': {
    container:
      'bg-rose-50 dark:bg-rose-950/70 text-rose-900 dark:text-rose-200 border-rose-300 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/60',
    dot: 'bg-rose-500 animate-pulse',
    title: 'Sesión del servidor vencida. Clic para reingresar la clave',
  },
};

function renderStatusIcon(status: VentasSyncStatus) {
  switch (status) {
    case 'sin conectar':
      return <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'sincronizando':
      return <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />;
    case 'al día':
      return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'pendiente':
      return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'requiere ingreso':
      return <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
}

/**
 * Insignia presentacional del estado de sincronización con el servidor (BR-006).
 * Exportada como componente puro para facilitar pruebas y reutilización.
 */
export const VentasSyncBadge: React.FC<VentasSyncBadgeProps> = ({
  status,
  lastError,
  pendingCount = 0,
  onClick,
  disabled = false,
}) => {
  const style = BADGE_STYLES[status];
  const tooltip = status === 'pendiente' && lastError ? `${style.title}: ${lastError}` : style.title;

  return (
    <button
      id="btn-sync-servidor"
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-sync-status={status}
      aria-label={`Estado del servidor de ventas: ${status}`}
      title={tooltip}
      className={`border font-semibold text-xs px-2.5 py-1.5 rounded-md inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${style.container}`}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} aria-hidden="true" />
      {renderStatusIcon(status)}
      <span className="whitespace-nowrap">{status}</span>
      {pendingCount > 0 && status !== 'al día' && (
        <span className="px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[10px] font-bold leading-tight">
          {pendingCount}
        </span>
      )}
    </button>
  );
};

export interface VentasSyncIndicatorProps {
  status: VentasSyncStatus;
  connected: boolean;
  serverUser: string | null;
  serverRol: VentasSyncServerRole | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingDeletionsCount: number;
  hasPendingRestore: boolean;
  onSyncNow: () => Promise<unknown>;
  onReenter: (usuario: string, password: string) => Promise<ConnectVentasResult>;
}

/**
 * Indicador interactivo del encabezado (Main Flow paso 7, AF-01, AF-03, BR-004, BR-006, AC-005, AC-006).
 * Permite a cualquier usuario local (incluido OPERADOR) reingresar la clave del servidor
 * cuando la sesión venció, sin entrar en Configuración.
 */
export const VentasSyncIndicator: React.FC<VentasSyncIndicatorProps> = ({
  status,
  connected,
  serverUser,
  serverRol,
  lastSyncAt,
  lastError,
  pendingDeletionsCount,
  hasPendingRestore,
  onSyncNow,
  onReenter,
}) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [isReenterOpen, setIsReenterOpen] = useState(false);
  const [usuario, setUsuario] = useState(serverUser ?? '');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  useEffect(() => {
    if (serverUser && !usuario) {
      setUsuario(serverUser);
    }
  }, [serverUser, usuario]);

  useEffect(() => {
    if (status !== 'requiere ingreso' && isReenterOpen) {
      setIsReenterOpen(false);
      setPassword('');
      setFormError(null);
    }
  }, [status, isReenterOpen]);

  useEffect(() => {
    if (!isReenterOpen && !isPopoverOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsReenterOpen(false);
        setIsPopoverOpen(false);
        setPassword('');
        setFormError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReenterOpen, isPopoverOpen]);

  const handleBadgeClick = () => {
    if (status === 'requiere ingreso') {
      setIsPopoverOpen(false);
      setUsuario(serverUser ?? '');
      setPassword('');
      setFormError(null);
      setIsReenterOpen(true);
      return;
    }
    setIsPopoverOpen((prev) => !prev);
  };

  const handleCloseReenter = () => {
    setIsReenterOpen(false);
    setPassword('');
    setFormError(null);
  };

  const handleSubmitReenter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = usuario.trim();
    const currentPassword = password;
    // BR-001: limpiar la contraseña inmediatamente para que no quede en estado.
    setPassword('');

    if (!cleanUser || !currentPassword) {
      setFormError('Ingresá tu usuario y contraseña del servidor.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const result = await onReenter(cleanUser, currentPassword);
      if (result.ok) {
        setIsReenterOpen(false);
      } else {
        setFormError(result.error || 'No se pudo iniciar sesión en el servidor.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleManualRetry = async () => {
    setIsRetrying(true);
    try {
      await onSyncNow();
    } finally {
      setIsRetrying(false);
    }
  };

  const pendingCount = pendingDeletionsCount + (hasPendingRestore ? 1 : 0);

  return (
    <div className="relative">
      <VentasSyncBadge status={status} lastError={lastError} pendingCount={pendingCount} onClick={handleBadgeClick} />

      {/* Popover de detalle y reintento (AF-01, AC-005) */}
      {isPopoverOpen && (
        <div
          role="region"
          aria-label="Detalle de sincronización con el servidor"
          className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3.5 text-xs text-slate-700 dark:text-slate-200 z-40 space-y-2.5 select-text"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">Servidor de Ventas</span>
            <button
              type="button"
              onClick={() => setIsPopoverOpen(false)}
              aria-label="Cerrar detalle"
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Estado:</span>
              <span className="font-bold">{status}</span>
            </div>
            {connected && serverUser && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Cuenta servidor:</span>
                <span className="font-mono font-semibold">
                  {serverUser} {serverRol ? `(${serverRol})` : ''}
                </span>
              </div>
            )}
            {lastSyncAt && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Última sync:</span>
                <span>{new Date(lastSyncAt).toLocaleTimeString()}</span>
              </div>
            )}
            {pendingDeletionsCount > 0 && (
              <div className="flex items-center justify-between text-amber-700 dark:text-amber-300">
                <span>Borrados en cola:</span>
                <span className="font-bold">{pendingDeletionsCount}</span>
              </div>
            )}
            {hasPendingRestore && (
              <div className="text-amber-700 dark:text-amber-300 font-medium">
                Restauración pendiente de confirmar en el servidor.
              </div>
            )}
          </div>

          {status === 'pendiente' && lastError && (
            <div
              role="alert"
              className="rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 p-2 text-[11px] text-amber-900 dark:text-amber-200"
            >
              <strong className="block mb-0.5">Motivo:</strong>
              <span>{lastError}</span>
            </div>
          )}

          {!connected && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Un administrador puede conectar el servidor desde Configuración → Servidor.
            </p>
          )}

          {connected && (
            <button
              type="button"
              onClick={handleManualRetry}
              disabled={isRetrying || status === 'sincronizando'}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white font-semibold text-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetrying || status === 'sincronizando' ? 'animate-spin' : ''}`} />
              <span>{status === 'pendiente' ? 'Reintentar ahora' : 'Sincronizar ahora'}</span>
            </button>
          )}
        </div>
      )}

      {/* Modal de reingreso por sesión vencida (AF-03, BR-004, AC-006) — fuera de Configuración */}
      {isReenterOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ventas-sync-reenter-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-sm p-5 text-slate-800 dark:text-slate-100 select-text">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 id="ventas-sync-reenter-title" className="text-sm font-bold flex items-center gap-2">
                <LogIn className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                Reingresar al servidor
              </h2>
              <button
                type="button"
                onClick={handleCloseReenter}
                aria-label="Cerrar"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
              La sesión en el servidor venció. Ingresá tu usuario y contraseña del servidor para reanudar la
              sincronización de ventas. La contraseña no se guarda en el dispositivo.
            </p>

            <form onSubmit={handleSubmitReenter} className="space-y-3">
              <div>
                <label htmlFor="ventas-reenter-user" className="block text-xs font-semibold mb-1">
                  Usuario del servidor
                </label>
                <input
                  id="ventas-reenter-user"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  placeholder="Usuario (ADMIN u OPERADOR)"
                />
              </div>

              <div>
                <label htmlFor="ventas-reenter-password" className="block text-xs font-semibold mb-1">
                  Contraseña del servidor
                </label>
                <input
                  id="ventas-reenter-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  placeholder="Contraseña"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseReenter}
                  disabled={isSubmitting}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Ingresando...' : 'Reingresar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
