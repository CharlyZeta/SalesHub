/**
 * Medios de pago del modal de cobro (FIX-UI-003).
 *
 * El selector debe ofrecer lo que la aplicación tiene configurado; la lista fija
 * existe sólo como respaldo para que el selector nunca quede vacío.
 */

/** Respaldo cuando la app no tiene medios configurados. */
export const MEDIOS_SUGERIDOS = ['Efectivo', 'Transferencia', 'Débito', 'Crédito', 'Mercado Pago', 'Cuenta corriente'];

/** Lista efectiva: configuración limpia y sin duplicados, o el respaldo. */
export function resolverMediosPago(configurados?: string[] | null): string[] {
  const limpios = (configurados ?? []).map((m) => (m ?? '').toString().trim()).filter((m) => m.length > 0);

  const unicos = [...new Set(limpios)];
  return unicos.length > 0 ? unicos : [...MEDIOS_SUGERIDOS];
}

/** Medio preseleccionado: el primero de la lista efectiva. */
export function medioPorDefecto(medios: string[]): string {
  return medios[0] ?? 'Efectivo';
}

/**
 * Ajusta el medio elegido a la lista efectiva. Si el valor actual ya no está
 * disponible (se borró la configuración), cae al valor por defecto.
 */
export function normalizarMedio(actual: string, medios: string[]): string {
  return medios.includes(actual) ? actual : medioPorDefecto(medios);
}
