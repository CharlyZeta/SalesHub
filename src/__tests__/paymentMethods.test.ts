import { describe, it, expect } from 'vitest';
import { MEDIOS_SUGERIDOS, medioPorDefecto, normalizarMedio, resolverMediosPago } from '../utils/paymentMethods';

describe('FIX-UI-003 · paymentMethods', () => {
  it('AC-003 medios configurados: usa exactamente los de la app, en su orden', () => {
    const configurados = ['Efectivo', 'Transferencia', 'Cuenta DNI', 'Crédito 3 cuotas'];
    expect(resolverMediosPago(configurados)).toEqual(configurados);
  });

  it('AC-004 sin configurar usa sugeridos: la lista nunca queda vacía', () => {
    expect(resolverMediosPago([])).toEqual(MEDIOS_SUGERIDOS);
    expect(resolverMediosPago(null)).toEqual(MEDIOS_SUGERIDOS);
    expect(resolverMediosPago(undefined)).toEqual(MEDIOS_SUGERIDOS);
    // sólo espacios o vacíos tampoco dejan el selector vacío
    expect(resolverMediosPago(['', '   '])).toEqual(MEDIOS_SUGERIDOS);
  });

  it('AC-005 medio por defecto: es el primero de la lista efectiva', () => {
    expect(medioPorDefecto(resolverMediosPago(['Cuenta DNI', 'Efectivo']))).toBe('Cuenta DNI');
    expect(medioPorDefecto(MEDIOS_SUGERIDOS)).toBe(MEDIOS_SUGERIDOS[0]);
    expect(medioPorDefecto([])).toBe('Efectivo');
  });

  it('AC-006 no altera la lógica de pagos: sólo resuelve la lista de medios', () => {
    // La utilidad es pura: misma entrada, misma salida, sin efectos.
    const configurados = ['Efectivo', 'Transferencia'];
    expect(resolverMediosPago(configurados)).toEqual(resolverMediosPago(configurados));
    expect(configurados).toEqual(['Efectivo', 'Transferencia']);
  });

  it('limpia duplicados y espacios de la configuración', () => {
    expect(resolverMediosPago([' Efectivo ', 'Efectivo', 'Transferencia'])).toEqual(['Efectivo', 'Transferencia']);
  });

  it('normalizarMedio conserva el elegido si sigue disponible y cae al default si no', () => {
    const medios = ['Efectivo', 'Transferencia'];
    expect(normalizarMedio('Transferencia', medios)).toBe('Transferencia');
    expect(normalizarMedio('Cheque', medios)).toBe('Efectivo');
  });
});
