import type { AppConfig } from '../types';
import { createBackupState, parseBackupState } from './backupState';
import type { BackupInput, FullAppState, RestorableAppState } from './backupState';
import { addSystemLog } from './logger';
import { isServerServicesPaused, markPendingAutoBackup, reportServerApiFailure } from '../services/serverSessionPause';

interface HttpError extends Error {
  status?: number;
}

function createHttpError(message: string, status: number): HttpError {
  const error: HttpError = new Error(message);
  error.status = status;
  return error;
}

export interface BackupResult {
  filename: string;
  successServer: boolean;
  successIndexedDb: boolean;
}

export const describeBackupDestinations = ({ successServer, successIndexedDb }: BackupResult): string =>
  `Disco: ${successServer ? 'guardado' : 'no guardado'}; navegador: ${successIndexedDb ? 'guardado' : 'no guardado'}.`;

export interface BackupItem {
  filename: string;
  date: string;
  size: number;
  source: 'server' | 'indexedDB';
}

const DB_NAME = 'SalesHubBackups';
const STORE_NAME = 'backups';

/**
 * Retención de copias en el navegador (IndexedDB): se conservan las
 * `maxFiles` más recientes, nunca se borran copias más nuevas que `minAgeDays`.
 * Mismas reglas que la rotación de disco del servidor (`api-handlers.js`).
 */
export const IDB_RETENTION = { maxFiles: 30, minAgeDays: 7 };

// Open IndexedDB connection
const openDb = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);

    request.onupgradeneeded = (_e) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'filename' });
      }
    };
  });
};

// Save a backup to IndexedDB
export const saveToIndexedDb = async (filename: string, data: FullAppState): Promise<void> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const jsonStr = JSON.stringify(data);
    const item = {
      filename,
      date: new Date().toISOString(),
      size: jsonStr.length,
      data,
    };

    transaction.oncomplete = () => {
      db.close();
      // La copia existe solo después de confirmar la transacción, no al terminar put().
      pruneIndexedDbBackups().catch(() => undefined);
      resolve();
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error ?? new Error('Se canceló la copia en IndexedDB.'));
    };
    store.put(item);
  });
};

// List all backups from IndexedDB
export const listFromIndexedDb = async (): Promise<BackupItem[]> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      const items = request.result || [];
      const backupItems: BackupItem[] = items.map((item) => ({
        filename: item.filename,
        date: item.date,
        size: item.size,
        source: 'indexedDB',
      }));
      resolve(backupItems.sort((a, b) => b.date.localeCompare(a.date)));
    };
    request.onerror = () => reject(request.error);
  });
};

// Retrieve specific backup from IndexedDB
export const getFromIndexedDb = async (filename: string): Promise<unknown> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(filename);

    request.onsuccess = () => {
      if (request.result) {
        resolve(request.result.data);
      } else {
        reject(new Error(`Backup ${filename} no encontrado en navegador`));
      }
    };
    request.onerror = () => reject(request.error);
  });
};

// Delete backup from IndexedDB
export const deleteFromIndexedDb = async (filename: string): Promise<void> => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(filename);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

/**
 * Aplica la retención de copias en IndexedDB (rotación). Devuelve los nombres
 * eliminados. `maxFiles <= 0` desactiva la rotación.
 */
export const pruneIndexedDbBackups = async (
  maxFiles: number = IDB_RETENTION.maxFiles,
  minAgeDays: number = IDB_RETENTION.minAgeDays
): Promise<string[]> => {
  if (!maxFiles || maxFiles <= 0) return [];

  const removed: string[] = [];
  try {
    const items = await listFromIndexedDb(); // ordenados por fecha descendente
    const minAgeMs = Math.max(0, minAgeDays) * 24 * 60 * 60 * 1000;
    const now = Date.now();

    for (const item of items.slice(maxFiles)) {
      const age = now - new Date(item.date).getTime();
      if (Number.isFinite(age) && age < minAgeMs) continue; // piso de antigüedad
      try {
        await deleteFromIndexedDb(item.filename);
        removed.push(item.filename);
      } catch (_e) {
        // si una copia no se puede borrar, se continúa con las siguientes
      }
    }
  } catch (_e) {
    // la rotación nunca debe romper el flujo de backup
  }

  return removed;
};

// --- Backend API Integration ---

export const saveToBackend = async (
  data: FullAppState
): Promise<{ success: boolean; filename: string; timestamp: string }> => {
  let response: Response;
  try {
    response = await fetch('/api/backup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  } catch (err) {
    reportServerApiFailure('backups', err);
    throw err;
  }
  if (!response.ok) {
    reportServerApiFailure('backups', response.status);
    throw createHttpError(`Error del servidor: ${response.statusText}`, response.status);
  }
  return response.json();
};

export const listFromBackend = async (): Promise<BackupItem[]> => {
  try {
    const response = await fetch('/api/backup/list', { credentials: 'same-origin' });
    if (!response.ok) {
      reportServerApiFailure('backups', response.status);
      return [];
    }
    const files = await response.json();
    return files.map((f: any) => ({
      filename: f.filename,
      date: f.date,
      size: f.size,
      source: 'server' as const,
    }));
  } catch (err) {
    reportServerApiFailure('backups', err);
    // Fail silently if server is offline or not running Vite dev server
    return [];
  }
};

export const getFromBackend = async (filename: string): Promise<unknown> => {
  let response: Response;
  try {
    response = await fetch('/api/backup/restore', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    });
  } catch (err) {
    reportServerApiFailure('backups', err);
    throw err;
  }
  if (!response.ok) {
    reportServerApiFailure('backups', response.status);
    throw createHttpError(`Error del servidor al recuperar backup: ${response.statusText}`, response.status);
  }
  return response.json();
};

// --- Unified runners ---

// Generate a new backup manual or auto
export const runBackup = async (state: BackupInput): Promise<BackupResult> => {
  // Leer los encargos al disparar la copia (manual, arranque o por operación), no al renderizar.
  const snapshot = createBackupState(state);
  const now = new Date();
  const dateStr = now.toISOString().split('T')[0];
  const timeStr = now.toTimeString().split(' ')[0].replace(/:/g, '-');
  let filename = `backup-${dateStr}-${timeStr}.json`;
  let successServer = false;
  let successIndexedDb = false;

  try {
    const serverResult = await saveToBackend(snapshot);
    if (serverResult?.success === true) {
      successServer = true;
      filename = serverResult.filename || filename;
    }
  } catch (error) {
    console.warn('No se pudo guardar la copia en disco.', error);
  }

  try {
    await saveToIndexedDb(filename, snapshot);
    successIndexedDb = true;
  } catch (error) {
    console.warn('No se pudo guardar la copia en el navegador.', error);
  }

  const result = { filename, successServer, successIndexedDb };
  const destinations = describeBackupDestinations(result);
  if (successServer || successIndexedDb) {
    addSystemLog(successServer && successIndexedDb ? 'INFO' : 'WARN', 'BACKUP', `Copia ${filename}. ${destinations}`);
  } else {
    addSystemLog('ERROR', 'BACKUP', `No se creó la copia de seguridad. ${destinations}`);
  }
  return result;
};

// List unified backups
export const listAllBackups = async (): Promise<BackupItem[]> => {
  const [dbItems, serverItems] = await Promise.all([listFromIndexedDb().catch(() => []), listFromBackend()]);

  // Merge and sort by date descending
  return [...serverItems, ...dbItems].sort((a, b) => b.date.localeCompare(a.date));
};

// Restore a backup
export const restoreBackup = async (item: BackupItem): Promise<RestorableAppState> => {
  const data = await (item.source === 'server' ? getFromBackend(item.filename) : getFromIndexedDb(item.filename));
  return parseBackupState(data);
};

// Auto backup trigger logic
export const checkAndTriggerAutoBackup = async (
  opsCount: number,
  config: AppConfig,
  state: BackupInput
): Promise<{ triggered: false; paused?: boolean } | (BackupResult & { triggered: true })> => {
  const backupConf = config.backup;
  if (!backupConf || !backupConf.autoBackup) {
    return { triggered: false };
  }

  const lastDateStr = backupConf.lastBackupDate;
  const now = new Date();
  let shouldTrigger = false;

  switch (backupConf.periodicity) {
    case 'startup':
      // Handled during app mounting, skip here
      break;

    case 'daily': {
      if (!lastDateStr) {
        shouldTrigger = true;
      } else {
        const lastDate = new Date(lastDateStr);
        // Compare only date part (year, month, date)
        if (
          lastDate.getFullYear() !== now.getFullYear() ||
          lastDate.getMonth() !== now.getMonth() ||
          lastDate.getDate() !== now.getDate()
        ) {
          shouldTrigger = true;
        }
      }
      break;
    }

    case 'weekly': {
      if (!lastDateStr) {
        shouldTrigger = true;
      } else {
        const lastDate = new Date(lastDateStr);
        const diffMs = now.getTime() - lastDate.getTime();
        const diffDays = diffMs / (1000 * 60 * 60 * 24);
        if (diffDays >= 7) {
          shouldTrigger = true;
        }
      }
      break;
    }

    case 'ops_20':
      if (opsCount > 0 && opsCount % 20 === 0) {
        shouldTrigger = true;
      }
      break;

    case 'ops_50':
      if (opsCount > 0 && opsCount % 50 === 0) {
        shouldTrigger = true;
      }
      break;
  }

  if (shouldTrigger) {
    if (isServerServicesPaused()) {
      markPendingAutoBackup(true);
      addSystemLog(
        'WARN',
        'BACKUP',
        'Backup automático pausado por sesión vencida o falta de conexión con el servidor; se ejecutará al reingresar.'
      );
      return { triggered: false, paused: true };
    }

    try {
      const res = await runBackup(state);
      if (!res.successServer && isServerServicesPaused()) {
        markPendingAutoBackup(true);
        addSystemLog(
          'WARN',
          'BACKUP',
          'Backup automático pausado por sesión vencida o falta de conexión con el servidor; se ejecutará al reingresar.'
        );
        return { triggered: false, paused: true };
      }
      if (res.successServer || res.successIndexedDb) return { triggered: true, ...res };
    } catch (e: any) {
      console.error('Fallo en backup automático:', e);
      addSystemLog('ERROR', 'BACKUP', `Fallo al ejecutar copia de seguridad automática: ${e?.message || e}`);
    }
  }

  return { triggered: false };
};
