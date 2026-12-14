import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENCARGOS_STORAGE_KEY } from '../services/encargosService';
import type { EncargoItem } from '../types';
import { checkAndTriggerAutoBackup, listAllBackups, restoreBackup, runBackup } from '../utils/backupService';
import { backupRestoreWarning, createBackupState, persistRestoredBackup } from '../utils/backupState';
import type { BackupInput } from '../utils/backupState';
import { addSystemLog } from '../utils/logger';

vi.mock('../utils/logger', () => ({ addSystemLog: vi.fn() }));

const input: BackupInput = {
  sales: [],
  catalog: [],
  budgets: [],
  customers: [],
  config: {
    canales: ['Local'],
    metodosPago: ['Efectivo'],
    ultimoNumeroPresupuesto: 10,
    puntoVentaPresupuesto: '0001',
    backup: { autoBackup: true, periodicity: 'daily' },
  },
  wooConfig: { url: '', consumerKey: '', consumerSecret: '', autoSync: false, conectado: false },
};
const reserva: EncargoItem = {
  id: 'ENC-TEST',
  tipo: 'producto',
  productoNombre: 'Item ficticio',
  cantidad: 2,
  clienteTipo: 'prospecto',
  clienteNombre: 'Persona ficticia',
  estado: 'pendiente_compra',
  fechaRegistro: '2026-11-18T14:00:00Z',
  seña: 100,
};

function memoryStorage(initial: Record<string, string> = {}, failKey?: string) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      if (key === failKey) throw new Error('Cuota simulada');
      data.set(key, value);
    }),
    removeItem: (key: string) => data.delete(key),
  };
}

function mockDisk(available = true) {
  const filename = 'backup-disco.json';
  let body = '';
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (!available) return new Response(null, { status: 503 });
    if (url === '/api/backup') {
      body = String(init?.body);
      return Response.json({ success: true, filename });
    }
    if (url === '/api/backup/restore') return new Response(body);
    const files = body ? [{ filename, date: '2026-11-18T14:00:00Z', size: body.length }] : [];
    return Response.json(files);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { filename, fetchMock };
}

function mockIndexedDb(outcome: 'commit' | 'abort' | 'unavailable') {
  const copies = new Map<string, { filename: string }>();
  const resultRequest = (result: unknown) => {
    const request: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  };
  const db = {
    close: vi.fn(),
    transaction: () => {
      const transaction = {
        error: new Error('Transacción abortada'),
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
        objectStore: () => ({
          put: (item: { filename: string }) => {
            // put acepta la operación, pero la transacción todavía puede abortar.
            const request = resultRequest(item.filename);
            queueMicrotask(() => {
              if (outcome === 'abort') transaction.onabort?.();
              else {
                copies.set(item.filename, structuredClone(item));
                transaction.oncomplete?.();
              }
            });
            return request;
          },
          get: (filename: string) => resultRequest(copies.get(filename)),
          getAll: () => resultRequest([...copies.values()]),
        }),
      };
      return transaction;
    },
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      if (outcome === 'unavailable') throw new Error('IndexedDB no disponible');
      return resultRequest(db);
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FIX-BACKUP-001', () => {
  it('AC-001: restaura en un perfil vacío reservas de una copia manual o automática', async () => {
    vi.stubGlobal('localStorage', memoryStorage({ [ENCARGOS_STORAGE_KEY]: JSON.stringify([reserva]) }));
    const { filename } = mockDisk();
    mockIndexedDb('commit');

    for (const backup of [() => runBackup(input), () => checkAndTriggerAutoBackup(1, input.config, input)]) {
      expect(await backup()).toMatchObject({ filename, successServer: true, successIndexedDb: true });
      for (const source of ['server', 'indexedDB'] as const) {
        const restored = await restoreBackup({ source, filename, size: 0, date: '' });
        const destination = memoryStorage();
        persistRestoredBackup(restored, destination);
        expect(JSON.parse(destination.getItem(ENCARGOS_STORAGE_KEY)!)).toEqual([reserva]);
      }
    }
  });

  it('AC-002: una copia anterior advierte la omisión y conserva las reservas locales', () => {
    const current = JSON.stringify([reserva]);
    const storage = memoryStorage({ [ENCARGOS_STORAGE_KEY]: current });
    const restored = persistRestoredBackup(input, storage);
    expect(backupRestoreWarning(restored)).toContain('no contiene reservas');
    expect(storage.getItem(ENCARGOS_STORAGE_KEY)).toBe(current);
    expect(storage.getItem('app_config_v1')).toBe(JSON.stringify(input.config));
  });

  it('AC-003: una lista vacía explícita limpia las reservas, pero un archivo inválido no modifica nada', () => {
    const storage = memoryStorage({ [ENCARGOS_STORAGE_KEY]: JSON.stringify([reserva]) });
    const empty = createBackupState(input, memoryStorage());
    expect(empty.encargos).toEqual([]);
    for (const bad of [
      { ...empty, encargos: null },
      { ...empty, encargos: [null] },
      { ...input, catalog: null },
    ]) {
      expect(() => persistRestoredBackup(bad, storage)).toThrow();
    }
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem(ENCARGOS_STORAGE_KEY)).toBe(JSON.stringify([reserva]));
    persistRestoredBackup(empty, storage);
    expect(storage.getItem(ENCARGOS_STORAGE_KEY)).toBe('[]');
  });

  it('AC-003: no genera una copia que silencie una lista de reservas local corrupta', async () => {
    vi.stubGlobal('localStorage', memoryStorage({ [ENCARGOS_STORAGE_KEY]: '[JSON roto' }));
    const { fetchMock } = mockDisk();
    await expect(runBackup(input)).rejects.toThrow('No se pudo leer la lista de reservas');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('AC-004: un aborto de IndexedDB después de put y un fallo en disco no se declaran éxito', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockDisk(false);
    mockIndexedDb('abort');
    expect(await checkAndTriggerAutoBackup(1, input.config, input)).toEqual({ triggered: false });
    expect(addSystemLog).toHaveBeenCalledWith('ERROR', 'BACKUP', expect.stringContaining('No se creó'));
    expect(addSystemLog).not.toHaveBeenCalledWith('INFO', 'BACKUP', expect.anything());
  });

  it('AC-004: si solo se guarda en disco, el resultado y el listado reflejan ese destino', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { filename } = mockDisk();
    mockIndexedDb('unavailable');
    expect(await checkAndTriggerAutoBackup(1, input.config, input)).toEqual({
      triggered: true,
      filename,
      successServer: true,
      successIndexedDb: false,
    });
    expect(await listAllBackups()).toEqual([expect.objectContaining({ source: 'server', filename })]);
    expect(addSystemLog).toHaveBeenCalledWith('WARN', 'BACKUP', expect.stringContaining('navegador: no guardado'));
  });

  it('AC-005: ante un fallo de almacenamiento revierte reemplazos y creaciones previas', () => {
    const current = { app_sales_v1: 'datos anteriores', app_config_v1: 'config anterior' };
    const storage = memoryStorage(current, ENCARGOS_STORAGE_KEY);
    const backup = createBackupState(input, memoryStorage({ [ENCARGOS_STORAGE_KEY]: JSON.stringify([reserva]) }));
    expect(() => persistRestoredBackup(backup, storage)).toThrow('No se aplicaron cambios');
    expect(Object.fromEntries(storage.data)).toEqual(current);
  });
});
