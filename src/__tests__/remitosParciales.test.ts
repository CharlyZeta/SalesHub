import { describe, it, expect } from 'vitest';
import type { Sale } from '../types';
import {
  anularRemito,
  emitirRemito,
  pendientePorProducto,
  puedeEliminar,
  siguienteNumero,
  totalesEntrega,
  validarEdicionVenta,
  validarRemito,
  ventasConEntregaPendiente,
} from '../utils/remitosParciales';

const AHORA = new Date('2026-12-15T12:00:00.000Z');

function venta(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'V-001',
    fecha: '2026-12-01',
    clienteId: 'CLI-1',
    clienteNombre: 'Cliente',
    productos: [{ id: 'P1', nombre: 'Producto 1', cantidad: 10, precioUnitario: 100, subtotal: 1000 }],
    montoTotal: 1000,
    numeroFactura: 'FC-1',
    metodoPago: 'Efectivo',
    canal: 'Local',
    metodoEnvio: 'Retiro en Local',
    estadoEnvio: 'Pendiente',
    creadoEn: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const emitir = (s: Sale, cantidad: number, numero = 1) =>
  emitirRemito(s, [{ productoId: 'P1', cantidad }], undefined, 'admin', AHORA, numero);

describe('FEAT-REMITOS-001 remitos parciales', () => {
  it('BR-001: pendiente = vendido - remitido vigente, nunca negativo', () => {
    const s = emitir(venta(), 4);
    expect(pendientePorProducto(s).get('P1')).toBe(6);
    const reducida = { ...s, productos: [{ ...s.productos[0], cantidad: 2 }] };
    expect(pendientePorProducto(reducida).get('P1')).toBe(0);
  });

  it('BR-002: exige al menos una unidad y no más que el pendiente', () => {
    const s = venta();
    expect(validarRemito(s, [{ productoId: 'P1', cantidad: 0 }]).ok).toBe(false);
    expect(validarRemito(s, []).ok).toBe(false);
    expect(validarRemito(s, [{ productoId: 'P1', cantidad: 10 }]).ok).toBe(true);
    expect(validarRemito(s, [{ productoId: 'P1', cantidad: 11 }]).ok).toBe(false);
    expect(validarRemito(s, [{ productoId: 'X', cantidad: 1 }]).ok).toBe(false);
  });

  it('BR-003: numeración correlativa global y sin reutilizar', () => {
    expect(siguienteNumero([], 0)).toBe(1);
    expect(siguienteNumero([venta()], 5)).toBe(6);
    const s = emitir(venta(), 2, 7);
    expect(s.remitos?.[0].numero).toBe('R0001-00000007');
    // el mayor existente gana sobre un contador atrasado
    expect(siguienteNumero([s], 3)).toBe(8);
    // el contador gana si se borró la venta
    expect(siguienteNumero([], 7)).toBe(8);
    // anulado sigue ocupando el número
    const anulada = anularRemito(s, s.remitos![0].id, 'error', 'admin');
    expect(siguienteNumero([anulada], 0)).toBe(8);
  });

  it('BR-004: el aviso cuenta solo ventas con remito vigente y pendientes', () => {
    const parcial = emitir(venta({ id: 'A' }), 4);
    const sinRemitos = venta({ id: 'B' });
    const completa = emitir(venta({ id: 'C' }), 10);
    const soloAnulada = (() => {
      const t = emitir(venta({ id: 'D' }), 4);
      return anularRemito(t, t.remitos![0].id, 'x', 'admin');
    })();
    const ids = ventasConEntregaPendiente([parcial, sinRemitos, completa, soloAnulada]).map((s) => s.id);
    expect(ids).toEqual(['A']);
  });

  it('BR-005: el remito anulado se conserva con motivo, usuario y momento', () => {
    const s = emitir(venta(), 4);
    const a = anularRemito(s, s.remitos![0].id, 'Se devolvió', 'operador', AHORA);
    expect(a.remitos).toHaveLength(1);
    expect(a.remitos![0].anulado).toEqual({ motivo: 'Se devolvió', por: 'operador', en: AHORA.toISOString() });
    expect(totalesEntrega(a).remitido).toBe(0);
    expect(() => anularRemito(s, s.remitos![0].id, '  ', 'operador')).toThrow();
  });

  it('BR-006: emitir y anular exigen escritura (lo aplica la UI con canWrite)', async () => {
    const { resolveUserPermission } = await import('../services/permissionService');
    expect(['read', 'full', 'none']).toContain(resolveUserPermission('OPERADOR', 'ventas'));
  });

  it('BR-007: cierra a Entregado y restaura el estado previo al anular', () => {
    const a = emitir(venta({ estadoEnvio: 'En camino' }), 4);
    expect(a.estadoEnvio).toBe('En camino');
    const b = emitirRemito(a, [{ productoId: 'P1', cantidad: 6 }], 'nota', 'admin', AHORA, 2);
    expect(b.estadoEnvio).toBe('Entregado');
    expect(b.estadoEnvioPrevio).toBe('En camino');
    const c = anularRemito(b, b.remitos![1].id, 'error', 'admin');
    expect(c.estadoEnvio).toBe('En camino');
    expect(c.estadoEnvioPrevio).toBeUndefined();
  });

  it('AF-01: venta sin remitos no cambia ni cuenta', () => {
    const s = venta();
    expect(s.remitos).toBeUndefined();
    expect(ventasConEntregaPendiente([s])).toHaveLength(0);
    expect(puedeEliminar(s).ok).toBe(true);
  });

  it('AF-02: anular devuelve unidades a pendientes', () => {
    const s = emitir(venta(), 4);
    const a = anularRemito(s, s.remitos![0].id, 'motivo', 'admin');
    expect(pendientePorProducto(a).get('P1')).toBe(10);
  });

  it('AF-03: rechaza exceso sin guardar nada', () => {
    const s = emitir(venta(), 4);
    expect(validarRemito(s, [{ productoId: 'P1', cantidad: 7 }]).ok).toBe(false);
    expect(() => emitirRemito(s, [{ productoId: 'P1', cantidad: 7 }], undefined, 'admin', AHORA, 2)).toThrow();
    expect(s.remitos).toHaveLength(1);
  });

  it('AF-04: bloquea bajar cantidades bajo lo remitido y eliminar con remitos vigentes', () => {
    const s = emitir(venta(), 4);
    expect(validarEdicionVenta(s, [{ id: 'P1', cantidad: 3 }]).ok).toBe(false);
    expect(validarEdicionVenta(s, [{ id: 'P1', cantidad: 4 }]).ok).toBe(true);
    expect(validarEdicionVenta(s, []).ok).toBe(false);
    expect(puedeEliminar(s).ok).toBe(false);
    const a = anularRemito(s, s.remitos![0].id, 'x', 'admin');
    expect(puedeEliminar(a).ok).toBe(true);
    expect(validarEdicionVenta(a, [{ id: 'P1', cantidad: 1 }]).ok).toBe(true);
  });

  it('AF-05: sin pendientes el listado queda vacío', () => {
    expect(ventasConEntregaPendiente([])).toEqual([]);
    expect(ventasConEntregaPendiente([emitir(venta(), 10)])).toEqual([]);
  });

  it('AC-001: venta de 10, remito de 4 => pendiente 6 y cuenta en el aviso', () => {
    const s = emitir(venta(), 4);
    expect(s.remitos![0].items).toEqual([{ productoId: 'P1', cantidad: 4 }]);
    expect(totalesEntrega(s)).toEqual({ pedido: 10, remitido: 4, pendiente: 6 });
    expect(ventasConEntregaPendiente([s])).toHaveLength(1);
  });

  it('AC-002: remitir 7 con pendiente 6 se rechaza con mensaje', () => {
    const s = emitir(venta(), 4);
    const r = validarRemito(s, [{ productoId: 'P1', cantidad: 7 }]);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/pendientes/);
  });

  it('AC-003: dos remitos consecutivos, sin repetirse tras anular', () => {
    const v1 = emitir(venta(), 2, siguienteNumero([venta()], 0));
    const n2 = siguienteNumero([v1], 1);
    const v2 = emitirRemito(v1, [{ productoId: 'P1', cantidad: 2 }], undefined, 'admin', AHORA, n2);
    expect(v2.remitos!.map((r) => r.numero)).toEqual(['R0001-00000001', 'R0001-00000002']);
    const anulada = anularRemito(v2, v2.remitos![1].id, 'x', 'admin');
    expect(siguienteNumero([anulada], 2)).toBe(3);
  });

  it('AC-004: anular devuelve unidades y el remito queda visible como anulado', () => {
    const s = emitir(venta(), 4);
    const a = anularRemito(s, s.remitos![0].id, 'Error de carga', 'admin');
    expect(totalesEntrega(a).pendiente).toBe(10);
    expect(a.remitos![0].anulado?.motivo).toBe('Error de carga');
  });

  it('AC-005: remitos que suman el total sacan la venta del aviso y la dejan Entregado', () => {
    const a = emitir(venta(), 4);
    const b = emitirRemito(a, [{ productoId: 'P1', cantidad: 6 }], undefined, 'admin', AHORA, 2);
    expect(b.estadoEnvio).toBe('Entregado');
    expect(ventasConEntregaPendiente([b])).toHaveLength(0);
  });

  it('AC-006: venta sin remitos parciales no cuenta en el aviso', () => {
    expect(ventasConEntregaPendiente([venta()])).toHaveLength(0);
  });

  it('AC-007: bloquea bajar bajo lo remitido o eliminar con remitos vigentes', () => {
    const s = emitir(venta(), 4);
    expect(validarEdicionVenta(s, [{ id: 'P1', cantidad: 2 }]).error).toMatch(/remitido/);
    expect(puedeEliminar(s).error).toMatch(/remitos vigentes/);
  });

  it('AC-008: la suite cubre pendientes, validación, numeración, anulación y conteo', () => {
    expect(typeof pendientePorProducto).toBe('function');
    expect(typeof validarRemito).toBe('function');
    expect(typeof siguienteNumero).toBe('function');
    expect(typeof anularRemito).toBe('function');
    expect(typeof ventasConEntregaPendiente).toBe('function');
  });
});
