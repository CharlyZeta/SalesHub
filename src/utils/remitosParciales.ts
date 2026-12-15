import type { Sale, SaleRemito } from '../types';

/** Funciones puras de remitos parciales (FEAT-REMITOS-001). */

export interface ItemRemito {
  productoId: string;
  cantidad: number;
}

export interface ResumenProducto {
  productoId: string;
  nombre: string;
  sku?: string;
  vendido: number;
  remitido: number;
  pendiente: number;
}

export interface ResultadoValidacion {
  ok: boolean;
  error?: string;
}

const PREFIJO = 'R0001-';

export const formatNumeroRemito = (n: number): string => `${PREFIJO}${String(n).padStart(8, '0')}`;

const parseNumero = (numero: string): number => {
  const m = /^R\d{4}-(\d+)$/.exec(numero);
  return m ? Number(m[1]) : 0;
};

export const remitosVigentes = (sale: Sale): SaleRemito[] => (sale.remitos ?? []).filter((r) => !r.anulado);

/** Unidades vendidas por producto (se suman líneas repetidas del mismo id). */
function vendidoPorProducto(sale: Sale): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const p of sale.productos ?? []) {
    mapa.set(p.id, (mapa.get(p.id) ?? 0) + (Number(p.cantidad) || 0));
  }
  return mapa;
}

export function remitidoPorProducto(sale: Sale): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const r of remitosVigentes(sale)) {
    for (const it of r.items) mapa.set(it.productoId, (mapa.get(it.productoId) ?? 0) + it.cantidad);
  }
  return mapa;
}

/** BR-001: vendido − remitido en remitos no anulados; nunca negativo. */
export function pendientePorProducto(sale: Sale): Map<string, number> {
  const remitido = remitidoPorProducto(sale);
  const mapa = new Map<string, number>();
  for (const [id, vendido] of vendidoPorProducto(sale)) {
    mapa.set(id, Math.max(0, vendido - (remitido.get(id) ?? 0)));
  }
  return mapa;
}

export function resumenPorProducto(sale: Sale): ResumenProducto[] {
  const remitido = remitidoPorProducto(sale);
  const vistos = new Set<string>();
  const filas: ResumenProducto[] = [];
  for (const p of sale.productos ?? []) {
    if (vistos.has(p.id)) continue;
    vistos.add(p.id);
    const vendido = vendidoPorProducto(sale).get(p.id) ?? 0;
    const rem = remitido.get(p.id) ?? 0;
    filas.push({
      productoId: p.id,
      nombre: p.nombre,
      sku: p.sku,
      vendido,
      remitido: rem,
      pendiente: Math.max(0, vendido - rem),
    });
  }
  return filas;
}

export interface TotalesEntrega {
  pedido: number;
  remitido: number;
  pendiente: number;
}

export function totalesEntrega(sale: Sale): TotalesEntrega {
  const filas = resumenPorProducto(sale);
  return {
    pedido: filas.reduce((a, f) => a + f.vendido, 0),
    remitido: filas.reduce((a, f) => a + Math.min(f.remitido, f.vendido), 0),
    pendiente: filas.reduce((a, f) => a + f.pendiente, 0),
  };
}

/** BR-002 / AF-03: al menos una unidad y ninguna cantidad mayor a su pendiente. */
export function validarRemito(sale: Sale, items: ItemRemito[]): ResultadoValidacion {
  const pendiente = pendientePorProducto(sale);
  const nombres = new Map((sale.productos ?? []).map((p) => [p.id, p.nombre]));
  let total = 0;
  for (const it of items) {
    if (!Number.isFinite(it.cantidad) || it.cantidad < 0 || !Number.isInteger(it.cantidad)) {
      return { ok: false, error: 'Las cantidades deben ser números enteros positivos.' };
    }
    if (!pendiente.has(it.productoId)) {
      return { ok: false, error: 'El remito incluye un producto que no pertenece a la venta.' };
    }
    const max = pendiente.get(it.productoId) ?? 0;
    if (it.cantidad > max) {
      const nombre = nombres.get(it.productoId) ?? it.productoId;
      return { ok: false, error: `No se puede remitir ${it.cantidad} de "${nombre}": solo hay ${max} pendientes.` };
    }
    total += it.cantidad;
  }
  if (total < 1) return { ok: false, error: 'El remito debe tener al menos una unidad.' };
  return { ok: true };
}

/** BR-003 / AS-02: max(contador, mayor número existente) + 1. Nunca reutiliza. */
export function siguienteNumero(sales: Sale[], contador = 0): number {
  let max = Number.isFinite(contador) ? contador : 0;
  for (const s of sales) {
    for (const r of s.remitos ?? []) max = Math.max(max, parseNumero(r.numero));
  }
  return max + 1;
}

const sinCeros = (items: ItemRemito[]): ItemRemito[] =>
  items.filter((i) => i.cantidad > 0).map((i) => ({ productoId: i.productoId, cantidad: i.cantidad }));

/**
 * Emite un remito y devuelve la venta nueva (no muta). `numero` lo calcula el
 * llamador con `siguienteNumero`. Cierre automático (BR-007) si no quedan pendientes.
 */
export function emitirRemito(
  sale: Sale,
  items: ItemRemito[],
  nota: string | undefined,
  usuario: string,
  ahora: Date,
  numero: number
): Sale {
  const validacion = validarRemito(sale, items);
  if (!validacion.ok) throw new Error(validacion.error);
  const iso = ahora.toISOString();
  const remito: SaleRemito = {
    id: `REM-${numero}-${ahora.getTime()}`,
    numero: formatNumeroRemito(numero),
    fecha: iso.slice(0, 10),
    items: sinCeros(items),
    nota: nota?.trim() || undefined,
    creadoPor: usuario,
    creadoEn: iso,
  };
  const nueva: Sale = { ...sale, remitos: [...(sale.remitos ?? []), remito] };
  if (totalesEntrega(nueva).pendiente === 0 && sale.estadoEnvio !== 'Entregado') {
    nueva.estadoEnvioPrevio = sale.estadoEnvio;
    nueva.estadoEnvio = 'Entregado';
  }
  return nueva;
}

/** AF-02 / BR-005: anula con motivo; si vuelven pendientes restaura el estado previo (BR-007). */
export function anularRemito(sale: Sale, remitoId: string, motivo: string, usuario: string, ahora = new Date()): Sale {
  if (!motivo.trim()) throw new Error('Indicá el motivo de la anulación.');
  const remito = (sale.remitos ?? []).find((r) => r.id === remitoId);
  if (!remito) throw new Error('No se encontró el remito.');
  if (remito.anulado) throw new Error('El remito ya está anulado.');
  const remitos = (sale.remitos ?? []).map((r) =>
    r.id === remitoId ? { ...r, anulado: { motivo: motivo.trim(), por: usuario, en: ahora.toISOString() } } : r
  );
  const nueva: Sale = { ...sale, remitos };
  if (sale.estadoEnvioPrevio !== undefined && totalesEntrega(nueva).pendiente > 0) {
    nueva.estadoEnvio = sale.estadoEnvioPrevio;
    delete nueva.estadoEnvioPrevio;
  }
  return nueva;
}

/** BR-004: remito vigente y unidades pendientes > 0. */
export function ventasConEntregaPendiente(sales: Sale[]): Sale[] {
  return sales.filter((s) => !s.deleted && remitosVigentes(s).length > 0 && totalesEntrega(s).pendiente > 0);
}

/** AF-04: no bajar un producto por debajo de lo ya remitido. */
export function validarEdicionVenta(
  sale: Sale,
  nuevosProductos: { id: string; cantidad: number }[]
): ResultadoValidacion {
  const remitido = remitidoPorProducto(sale);
  if (remitido.size === 0) return { ok: true };
  const nuevo = new Map<string, number>();
  for (const p of nuevosProductos) nuevo.set(p.id, (nuevo.get(p.id) ?? 0) + (Number(p.cantidad) || 0));
  const nombres = new Map((sale.productos ?? []).map((p) => [p.id, p.nombre]));
  for (const [id, cant] of remitido) {
    if (cant > 0 && (nuevo.get(id) ?? 0) < cant) {
      return {
        ok: false,
        error: `No se puede bajar "${nombres.get(id) ?? id}" por debajo de lo ya remitido (${cant}).`,
      };
    }
  }
  return { ok: true };
}

/** AF-04: una venta con remitos vigentes no se elimina. */
export function puedeEliminar(sale: Sale): ResultadoValidacion {
  return remitosVigentes(sale).length > 0
    ? { ok: false, error: 'La venta tiene remitos vigentes. Anulalos antes de eliminarla.' }
    : { ok: true };
}
