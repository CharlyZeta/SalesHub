import { describe, expect, it } from 'vitest';
import { formatWooScheduleTime, hasActiveWooScheduler } from '../utils/wooScheduleDisplay';

describe('Horario de sincronización WooCommerce', () => {
  it('muestra fecha y hora de Buenos Aires aunque en UTC ya sea el día siguiente', () => {
    const now = Date.parse('2026-11-18T23:00:00Z');
    expect(formatWooScheduleTime('2026-11-19T01:45:00Z', now)).toMatch(/18\/11.*22:45/);
  });

  it('no muestra horarios pasados, vencidos, inválidos o ausentes', () => {
    const now = Date.parse('2026-11-19T01:45:00Z');
    for (const value of ['2026-11-19T01:44:59Z', '2026-11-19T01:45:00Z', 'inválido', null]) {
      expect(formatWooScheduleTime(value, now)).toBeNull();
    }
  });

  it('mantiene el modo navegador si el servidor no ejecuta tareas programadas', () => {
    expect(hasActiveWooScheduler({ autoSync: true, schedulerEnabled: false })).toBe(false);
    expect(hasActiveWooScheduler({ autoSync: true, scheduleState: 'disabled' })).toBe(false);
    expect(hasActiveWooScheduler({ autoSync: true, scheduleState: 'first' })).toBe(true);
  });
});
