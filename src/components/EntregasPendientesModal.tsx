import React, { useMemo, useState } from 'react';
import { X, PackageCheck, Printer, Ban } from 'lucide-react';
import type { Sale, SaleRemito } from '../types';
import { formatDate } from '../utils/formatters';
import { resumenPorProducto, totalesEntrega, ventasConEntregaPendiente } from '../utils/remitosParciales';

export interface EntregasPendientesModalProps {
  sales: Sale[];
  /** Emitir y anular exigen escritura sobre `ventas` (BR-006). */
  canWrite: boolean;
  onClose: () => void;
  onNuevoRemito: (sale: Sale) => void;
  onImprimirRemito: (sale: Sale, remito: SaleRemito) => void;
  onAnularRemito: (sale: Sale, remitoId: string, motivo: string) => void;
}

/** Listado de ventas con entrega pendiente (FEAT-REMITOS-001). */
export const EntregasPendientesModal: React.FC<EntregasPendientesModalProps> = ({
  sales,
  canWrite,
  onClose,
  onNuevoRemito,
  onImprimirRemito,
  onAnularRemito,
}) => {
  const ventas = useMemo(() => ventasConEntregaPendiente(sales), [sales]);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [anulando, setAnulando] = useState<{ saleId: string; remitoId: string } | null>(null);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');

  const confirmarAnulacion = (sale: Sale) => {
    if (!anulando) return;
    if (!motivo.trim()) {
      setError('Indicá el motivo de la anulación.');
      return;
    }
    onAnularRemito(sale, anulando.remitoId, motivo.trim());
    setAnulando(null);
    setMotivo('');
    setError('');
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-w-4xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Entregas pendientes</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Ventas con remitos parciales y mercadería sin entregar
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2 overflow-y-auto text-xs">
          {ventas.length === 0 ? (
            <div className="text-center text-slate-500 dark:text-slate-400 py-10">
              No hay entregas pendientes. Todas las ventas con remitos parciales están completas.
            </div>
          ) : (
            ventas.map((sale) => {
              const t = totalesEntrega(sale);
              const esAbierta = abierta === sale.id;
              return (
                <div key={sale.id} className="border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                    <button
                      type="button"
                      onClick={() => setAbierta(esAbierta ? null : sale.id)}
                      className="text-left flex-1 min-w-[200px] cursor-pointer"
                    >
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        #{sale.id} · {sale.clienteNombre} {sale.clienteApellido || ''}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDate(sale.fecha)} · {sale.numeroFactura || 'Sin comprobante'}
                      </div>
                    </button>
                    <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      Pedido {t.pedido} · Remitido {t.remitido} ·{' '}
                      <strong className="text-rose-700 dark:text-rose-300">Pendiente {t.pendiente}</strong>
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => onNuevoRemito(sale)}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        Nuevo remito
                      </button>
                    )}
                  </div>

                  {esAbierta && (
                    <div className="border-t border-slate-200 dark:border-slate-700 p-2.5 space-y-3 bg-slate-50 dark:bg-slate-800/40">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="text-[10px] uppercase text-slate-500 dark:text-slate-400">
                            <th className="py-1">Producto</th>
                            <th className="py-1 text-center">Vendido</th>
                            <th className="py-1 text-center">Remitido</th>
                            <th className="py-1 text-center">Pendiente</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resumenPorProducto(sale).map((f) => (
                            <tr key={f.productoId} className="border-t border-slate-200 dark:border-slate-700">
                              <td className="py-1">{f.nombre}</td>
                              <td className="py-1 text-center font-mono">{f.vendido}</td>
                              <td className="py-1 text-center font-mono">{f.remitido}</td>
                              <td className="py-1 text-center font-mono font-bold">{f.pendiente}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-700 dark:text-slate-300">Remitos</div>
                        {(sale.remitos ?? []).map((r) => (
                          <div
                            key={r.id}
                            className={`border rounded p-2 ${
                              r.anulado
                                ? 'border-slate-300 dark:border-slate-600 opacity-70'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className={`font-mono font-bold ${r.anulado ? 'line-through' : ''}`}>
                                  {r.numero}
                                </span>{' '}
                                · {formatDate(r.fecha)} · {r.items.reduce((a, i) => a + i.cantidad, 0)} u.
                                {r.creadoPor ? ` · ${r.creadoPor}` : ''}
                                {r.anulado && (
                                  <span className="ml-2 text-rose-700 dark:text-rose-300 font-bold">ANULADO</span>
                                )}
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onImprimirRemito(sale, r)}
                                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 flex items-center gap-1 cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  Imprimir
                                </button>
                                {canWrite && !r.anulado && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAnulando({ saleId: sale.id, remitoId: r.id });
                                      setMotivo('');
                                      setError('');
                                    }}
                                    className="px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 flex items-center gap-1 cursor-pointer"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    Anular
                                  </button>
                                )}
                              </div>
                            </div>
                            {r.nota && <div className="text-slate-500 dark:text-slate-400">Nota: {r.nota}</div>}
                            {r.anulado && (
                              <div className="text-slate-500 dark:text-slate-400">
                                Motivo: {r.anulado.motivo} · por {r.anulado.por} ·{' '}
                                {formatDate(r.anulado.en.slice(0, 10))}
                              </div>
                            )}
                            {anulando?.remitoId === r.id && (
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={motivo}
                                  onChange={(e) => setMotivo(e.target.value)}
                                  placeholder="Motivo de la anulación"
                                  aria-label="Motivo de la anulación"
                                  className="flex-1 min-w-[180px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 focus:outline-none focus:border-blue-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => confirmarAnulacion(sale)}
                                  className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                                >
                                  Confirmar anulación
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAnulando(null)}
                                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                {error && <span className="text-red-700 dark:text-red-300 w-full">{error}</span>}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
