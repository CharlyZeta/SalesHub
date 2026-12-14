export function hasActiveWooScheduler(
  status?: {
    autoSync?: boolean;
    schedulerEnabled?: boolean;
    scheduleState?: string;
  } | null
): boolean {
  return Boolean(status?.autoSync && status.schedulerEnabled !== false && status.scheduleState !== 'disabled');
}

export function formatWooScheduleTime(value?: string | null, now = Date.now()): string | null {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(timestamp) || timestamp <= now) return null;
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(timestamp);
}
