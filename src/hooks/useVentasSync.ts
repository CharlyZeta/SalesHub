import type React from 'react';
import { useState, useEffect, useRef, useCallback } from 'react';
import type { Sale } from '../types';
import {
  connectVentasServer,
  deriveVentasSyncStatus,
  disconnectVentasServer,
  ensureSalesHaveUids,
  loadVentasSyncState,
  markPendingRestore,
  markPendingSync,
  recordSaleDeletion,
  reenterVentasServer,
  saveVentasSyncState,
  syncVentasWithServer,
} from '../services/ventasSyncService';
import type {
  ConnectVentasResult,
  DisconnectVentasResult,
  SyncVentasResult,
  VentasSyncPersistedState,
  VentasSyncStatus,
} from '../services/ventasSyncService';
import { onServerSessionLogin } from '../services/serverSessionPause';

export interface UseVentasSyncProps {
  sales: Sale[];
  setSales: React.Dispatch<React.SetStateAction<Sale[]>>;
  onSyncError?: (error: string) => void;
}

export interface UseVentasSyncReturn {
  state: VentasSyncPersistedState;
  status: VentasSyncStatus;
  isSyncing: boolean;
  connect: (usuario: string, password: string) => Promise<ConnectVentasResult>;
  disconnect: () => Promise<DisconnectVentasResult>;
  reenter: (usuario: string, password: string) => Promise<ConnectVentasResult>;
  triggerSync: (salesOverride?: Sale[]) => Promise<SyncVentasResult>;
  notifySalesChanged: (nextSales: Sale[]) => void;
  notifySaleDeleted: (deletedSale: Pick<Sale, 'uid'>, nextSales: Sale[]) => void;
  notifySalesRestored: (restoredSales: Sale[]) => void;
}

export function useVentasSync({ sales, setSales, onSyncError }: UseVentasSyncProps): UseVentasSyncReturn {
  const [state, setState] = useState<VentasSyncPersistedState>(() => loadVentasSyncState());
  const [isSyncing, setIsSyncing] = useState(false);

  const latestSalesRef = useRef<Sale[]>(sales);
  const onSyncErrorRef = useRef(onSyncError);

  useEffect(() => {
    latestSalesRef.current = sales;
  }, [sales]);

  useEffect(() => {
    onSyncErrorRef.current = onSyncError;
  }, [onSyncError]);

  const inFlightRef = useRef<Promise<SyncVentasResult> | null>(null);
  const queuedFollowUpRef = useRef(false);

  const ensureAndPersistUids = useCallback(
    (sourceSales: Sale[]): Sale[] => {
      const ensured = ensureSalesHaveUids(sourceSales);
      if (ensured.changed) {
        latestSalesRef.current = ensured.sales;
        setSales(ensured.sales);
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('app_sales_v1', JSON.stringify(ensured.sales));
          }
        } catch {
          // No interrumpir operación local.
        }
      }
      return ensured.sales;
    },
    [setSales]
  );

  const triggerSync = useCallback(
    (salesOverride?: Sale[]): Promise<SyncVentasResult> => {
      if (salesOverride) {
        latestSalesRef.current = salesOverride;
      }

      const currentState = loadVentasSyncState();
      if (!currentState.connected) {
        setState(currentState);
        return Promise.resolve({
          ok: false,
          status: 'sin conectar',
          sentCount: 0,
          batchesSent: 0,
          restored: false,
        });
      }

      if (inFlightRef.current) {
        queuedFollowUpRef.current = true;
        return inFlightRef.current;
      }

      const run = (async (): Promise<SyncVentasResult> => {
        setIsSyncing(true);
        let lastResult: SyncVentasResult = {
          ok: false,
          status: 'sin conectar',
          sentCount: 0,
          batchesSent: 0,
          restored: false,
        };
        try {
          do {
            queuedFollowUpRef.current = false;
            const syncedSales = ensureAndPersistUids(latestSalesRef.current);
            lastResult = await syncVentasWithServer({ sales: syncedSales });
            const refreshed = loadVentasSyncState();
            setState(refreshed);
            if (!lastResult.ok) {
              queuedFollowUpRef.current = false;
              if (lastResult.error && lastResult.status !== 'sin conectar') {
                onSyncErrorRef.current?.(lastResult.error);
              }
            }
          } while (queuedFollowUpRef.current);
          return lastResult;
        } finally {
          setIsSyncing(false);
          setState(loadVentasSyncState());
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = run;
      return run;
    },
    [ensureAndPersistUids]
  );

  // Main Flow paso 4 / BR-005 / AC-002: al abrir la app conectada, asignar uid faltantes y sincronizar.
  useEffect(() => {
    const initial = loadVentasSyncState();
    if (initial.connected) {
      void triggerSync(latestSalesRef.current);
    }
    // Ejecutar una sola vez al montar la aplicación.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // AF-01 / BR-005: al recuperar la conexión del navegador, reintentar si quedó algo pendiente.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const handleOnline = () => {
      const current = loadVentasSyncState();
      if (!current.connected) return;
      const derived = deriveVentasSyncStatus(current, false);
      if (derived === 'pendiente') {
        void triggerSync(latestSalesRef.current);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [triggerSync]);

  // Si el usuario reingresó desde ServerSessionBanner con rol ADMIN/OPERADOR, reanudar sync pendiente.
  useEffect(() => {
    return onServerSessionLogin((user) => {
      if (user.rol !== 'ADMIN' && user.rol !== 'OPERADOR') return;
      const current = loadVentasSyncState();
      if (!current.connected) return;
      const updated = saveVentasSyncState({
        ...current,
        serverUser: user.usuario || current.serverUser,
        serverRol: user.rol,
        sessionRequired: false,
        lastError: null,
      });
      setState(updated);
      void triggerSync(latestSalesRef.current);
    });
  }, [triggerSync]);

  const connect = useCallback(
    async (usuario: string, password: string): Promise<ConnectVentasResult> => {
      const result = await connectVentasServer(usuario, password);
      setState(result.state);
      if (result.ok) {
        const syncedSales = ensureAndPersistUids(latestSalesRef.current);
        void triggerSync(syncedSales);
      }
      return result;
    },
    [ensureAndPersistUids, triggerSync]
  );

  const disconnect = useCallback(async (): Promise<DisconnectVentasResult> => {
    const result = await disconnectVentasServer();
    setState(result.state);
    return result;
  }, []);

  const reenter = useCallback(
    async (usuario: string, password: string): Promise<ConnectVentasResult> => {
      const result = await reenterVentasServer(usuario, password);
      setState(result.state);
      if (result.ok) {
        void triggerSync(latestSalesRef.current);
      }
      return result;
    },
    [triggerSync]
  );

  const notifySalesChanged = useCallback(
    (nextSales: Sale[]) => {
      latestSalesRef.current = nextSales;
      const updated = markPendingSync();
      setState(updated);
      if (updated.connected) {
        void triggerSync(nextSales);
      }
    },
    [triggerSync]
  );

  const notifySaleDeleted = useCallback(
    (deletedSale: Pick<Sale, 'uid'>, nextSales: Sale[]) => {
      latestSalesRef.current = nextSales;
      const updated = recordSaleDeletion(deletedSale);
      setState(updated);
      if (updated.connected) {
        void triggerSync(nextSales);
      }
    },
    [triggerSync]
  );

  const notifySalesRestored = useCallback(
    (restoredSales: Sale[]) => {
      latestSalesRef.current = restoredSales;
      const uids = restoredSales.map((s) => (typeof s.uid === 'string' ? s.uid.trim() : '')).filter(Boolean);
      const updated = markPendingRestore(uids);
      setState(updated);
      if (updated.connected) {
        void triggerSync(restoredSales);
      }
    },
    [triggerSync]
  );

  const status = deriveVentasSyncStatus(state, isSyncing);

  return {
    state,
    status,
    isSyncing,
    connect,
    disconnect,
    reenter,
    triggerSync,
    notifySalesChanged,
    notifySaleDeleted,
    notifySalesRestored,
  };
}
