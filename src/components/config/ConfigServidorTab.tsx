import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, LogIn, LogOut, RefreshCw, Server, ShieldAlert } from 'lucide-react';
import type { ConnectVentasResult, VentasSyncServerRole, VentasSyncStatus } from '../../services/ventasSyncService';
import { VentasSyncBadge } from '../VentasSyncIndicator';

export interface ConfigServidorTabProps {
  status: VentasSyncStatus;
  connected: boolean;
  serverUser: string | null;
  serverRol: VentasSyncServerRole | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingDeletionsCount: number;
  hasPendingRestore: boolean;
  onConnect: (usuario: string, password: string) => Promise<ConnectVentasResult>;
  onDisconnect: () => Promise<unknown>;
  onSyncNow: () => Promise<unknown>;
}

/**
 * Pestaña de conexión con el servidor (solo dentro de Configuración — BR-004).
 * - Sin campo de dirección/URL: mismo servidor y origen (BR-007).
 * - Nunca guarda la contraseña en el dispositivo (BR-001).
 * - Rechaza cuentas con rol REPARTO (BR-004, BR-007, AF-02).
 */
export const ConfigServidorTab: React.FC<ConfigServidorTabProps> = ({
  status,
  connected,
  serverUser,
  serverRol,
  lastSyncAt,
  lastError,
  pendingDeletionsCount,
  hasPendingRestore,
  onConnect,
  onDisconnect,
  onSyncNow,
}) => {
  const [usuario, setUsuario] = useState(serverUser ?? '');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = usuario.trim();
    const currentPassword = password;
    // BR-001: limpiar la contraseña de inmediato para no retenerla.
    setPassword('');
    setFormError(null);
    setFeedback(null);

    if (!cleanUser || !currentPassword) {
      setFormError('Ingresá usuario y contraseña del servidor.');
      return;
    }

    setIsConnecting(true);
    try {
      const result = await onConnect(cleanUser, currentPassword);
      if (result.ok) {
        setFeedback(`Conectado como ${result.user?.usuario ?? cleanUser}. Sincronizando ventas...`);
      } else {
        setFormError(result.error || 'No se pudo conectar con el servidor.');
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setFormError(null);
    setFeedback(null);
    setIsDisconnecting(true);
    try {
      await onDisconnect();
      setFeedback('Aplicación desconectada. La cola de borrados pendientes se conserva para la próxima reconexión.');
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleSyncNow = async () => {
    setFormError(null);
    setFeedback(null);
    setIsManualSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setIsManualSyncing(false);
    }
  };

  const isSyncing = status === 'sincronizando' || isManualSyncing;

  return (
    <div className="space-y-5">
      {/* Cabecera de estado */}
      <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Conexión con el Servidor de Ventas</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Sincroniza automáticamente las ventas de esta PC con el mismo servidor desde el que se sirve la aplicación.
            La contraseña nunca se guarda en el dispositivo.
          </p>
        </div>

        <div className="shrink-0">
          <VentasSyncBadge
            status={status}
            lastError={lastError}
            pendingCount={pendingDeletionsCount + (hasPendingRestore ? 1 : 0)}
          />
        </div>
      </div>

      {/* Resumen de sincronización */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <span className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
            Cuenta conectada
          </span>
          <span className="mt-1 block font-mono font-bold text-xs text-slate-900 dark:text-slate-100">
            {connected && serverUser ? `${serverUser} (${serverRol ?? ''})` : 'Sin conectar'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <span className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
            Última sincronización
          </span>
          <span className="mt-1 block font-semibold text-xs text-slate-900 dark:text-slate-100">
            {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Todavía sin sincronizar'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <span className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
            Pendientes en cola
          </span>
          <span className="mt-1 block font-semibold text-xs text-slate-900 dark:text-slate-100">
            {pendingDeletionsCount} borrado(s){hasPendingRestore ? ' + restauración pendiente' : ''}
          </span>
        </div>
      </div>

      {/* Alertas */}
      {feedback && (
        <div
          role="status"
          className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2 font-medium"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2 font-medium"
        >
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>{formError}</span>
        </div>
      )}

      {connected && lastError && (
        <div
          role="alert"
          className="rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
          <div>
            <strong className="block font-bold">Último error de sincronización:</strong>
            <span>{lastError}</span>
          </div>
        </div>
      )}

      {/* Acción principal: Conectar o Gestionar conexión */}
      {!connected ? (
        <form
          onSubmit={handleConnect}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4"
        >
          <div>
            <h4 className="font-bold text-xs text-slate-900 dark:text-slate-100">Conectar con el servidor</h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Ingresá las credenciales de una cuenta del servidor con rol ADMIN u OPERADOR. Las cuentas de REPARTO no
              pueden conectar la app principal.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="config-servidor-usuario"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Usuario del servidor
              </label>
              <input
                id="config-servidor-usuario"
                type="text"
                autoComplete="username"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                disabled={isConnecting}
                placeholder="Ej: Admin"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="config-servidor-password"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Contraseña del servidor
              </label>
              <input
                id="config-servidor-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isConnecting}
                placeholder="No se guarda en el dispositivo"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {pendingDeletionsCount > 0 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              Hay {pendingDeletionsCount} borrado(s) en cola desde la última desconexión: se enviarán automáticamente al
              reconectar.
            </p>
          )}

          <div className="flex items-center justify-end">
            <button
              id="btn-conectar-servidor"
              type="submit"
              disabled={isConnecting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{isConnecting ? 'Conectando...' : 'Conectar'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Sincronización automática activa al abrir y al guardar ventas.
            </p>
            <p>
              Al desconectar, la app sigue funcionando en local, la cola de borrados se conserva y los borrados hechos
              desconectado se enviarán al reconectar.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="btn-sincronizar-ahora"
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
            </button>

            <button
              id="btn-desconectar-servidor"
              type="button"
              onClick={handleDisconnect}
              disabled={isDisconnecting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/70 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-800 font-bold text-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isDisconnecting ? 'Desconectando...' : 'Desconectar'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ConfigServidorTab;
