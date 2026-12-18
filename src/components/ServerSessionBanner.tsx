import React, { useEffect, useState } from 'react';
import { AlertTriangle, LogIn, RefreshCw, WifiOff, X } from 'lucide-react';
import { useServerSession } from '../hooks/useServerSession';

export const ServerSessionBanner: React.FC = () => {
  const { reason, isPaused, pendingAutoBackup, notice, reenter, retryConnection } = useServerSession();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  // Cerrar el modal y limpiar contraseña si la pausa se resolvió externamente.
  useEffect(() => {
    if (!isPaused) {
      setIsDialogOpen(false);
      setPassword('');
      setFormError(null);
    }
  }, [isPaused]);

  useEffect(() => {
    if (!isDialogOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDialogOpen(false);
        setPassword('');
        setFormError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDialogOpen]);

  if (!isPaused || !reason) return null;

  const isOffline = reason === 'offline';

  const handleOpenDialog = () => {
    setFormError(null);
    setPassword('');
    setIsDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setIsDialogOpen(false);
    setPassword('');
    setFormError(null);
  };

  const handleRetryConnection = async () => {
    setIsRetrying(true);
    try {
      await retryConnection();
    } finally {
      setIsRetrying(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = usuario.trim();
    const currentPassword = password;
    setPassword('');

    if (!cleanUser || !currentPassword) {
      setFormError('Ingresá tu usuario y contraseña del servidor.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const result = await reenter(cleanUser, currentPassword);
      if (result.ok) {
        setIsDialogOpen(false);
        setUsuario('');
      } else {
        setFormError(result.error || 'No se pudo iniciar sesión.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-100 border-b border-amber-300 dark:border-amber-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isOffline ? (
            <WifiOff className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          )}
          <span className="leading-snug">
            <strong>{isOffline ? 'Sin conexión con el servidor.' : 'Sesión vencida en el servidor.'}</strong>{' '}
            {notice
              ? notice.replace(/^(Sesión vencida en el servidor|Sin conexión con el servidor):\s*/i, '')
              : 'Los backups automáticos, WooCommerce y el seguimiento Andreani están pausados. El resto de la app sigue funcionando.'}
            {pendingAutoBackup && (
              <span className="ml-1.5 font-semibold underline decoration-amber-600/60">
                Hay un backup automático pendiente que se ejecutará al reingresar.
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isOffline ? (
            <button
              type="button"
              onClick={handleRetryConnection}
              disabled={isRetrying}
              className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-900/40 font-bold px-3 py-1 rounded transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isRetrying ? 'Verificando...' : 'Reintentar conexión'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleOpenDialog}
              className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-1 rounded shadow-xs transition-colors cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              Reingresar
            </button>
          )}
        </div>
      </div>

      {isDialogOpen && !isOffline && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="server-reenter-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl w-full max-w-sm p-5 text-slate-800 dark:text-slate-100 select-text">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 id="server-reenter-title" className="text-sm font-bold flex items-center gap-2">
                <LogIn className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                Reingresar al servidor
              </h2>
              <button
                type="button"
                onClick={handleCloseDialog}
                aria-label="Cerrar"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
              Iniciá sesión nuevamente para reanudar los backups automáticos, WooCommerce y el seguimiento Andreani. La
              contraseña no se guarda en el navegador.
            </p>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label htmlFor="server-reenter-user" className="block text-xs font-semibold mb-1">
                  Usuario
                </label>
                <input
                  id="server-reenter-user"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="Usuario del servidor"
                />
              </div>

              <div>
                <label htmlFor="server-reenter-password" className="block text-xs font-semibold mb-1">
                  Contraseña
                </label>
                <input
                  id="server-reenter-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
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
                  onClick={handleCloseDialog}
                  disabled={isSubmitting}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 text-xs font-bold rounded-lg bg-amber-600 hover:bg-amber-700 text-white shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Ingresando...' : 'Ingresar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
