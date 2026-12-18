import { useCallback, useSyncExternalStore } from 'react';
import {
  getServerSessionPauseState,
  reenterServerSession,
  subscribeServerSessionPause,
  verifyServerSession,
} from '../services/serverSessionPause';
import type {
  ReenterServerSessionResult,
  ServerSessionPauseState,
  VerifyServerSessionResult,
} from '../services/serverSessionPause';

export interface UseServerSessionReturn extends ServerSessionPauseState {
  isPaused: boolean;
  reenter: (usuario: string, password: string) => Promise<ReenterServerSessionResult>;
  retryConnection: () => Promise<VerifyServerSessionResult>;
}

export function useServerSession(): UseServerSessionReturn {
  const state = useSyncExternalStore(
    subscribeServerSessionPause,
    getServerSessionPauseState,
    getServerSessionPauseState
  );

  const reenter = useCallback((usuario: string, password: string) => reenterServerSession(usuario, password), []);

  const retryConnection = useCallback(() => verifyServerSession(), []);

  return {
    ...state,
    isPaused: state.reason !== null,
    reenter,
    retryConnection,
  };
}
