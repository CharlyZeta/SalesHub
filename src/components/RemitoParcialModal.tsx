import React, { useMemo, useState } from 'react';
import { X, PackageCheck } from 'lucide-react';
import type { Sale } from '../types';
import { resumenPorProducto, validarRemito } from '../utils/remitosParciales';

export interface RemitoParcialModalProps {
  sale: Sale;
  onClose: () => void;
  /** Devuelve el mensaje de error si no se pudo guardar; undefined si salió bien. */
  onConfirm: (items: { productoId: string; cantidad: number }[], nota: string) => string | undefined;
}

/** Formulario de nuevo remito parcial (FEAT-REMITOS-001). */
export const RemitoParcialModal: React.FC<RemitoParcialModalProps> = ({ sale, onClose, onConfirm }) => {
  const filas = useMemo(() => resumenPorProducto(sale), [sale]);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [nota, setNota] = useState('');
  const [error, setError] = useState('');

  const items = filas.map((f) => ({ productoId: f.productoId, cantidad: Number(cantidades[f.productoId] || 0) }));

  const remitirTodo = () => {
    const todo: Record<string, string> = {};
    filas.forEach((f) => {
      if (f.pendiente > 0) todo[f.productoId] = String(f.pendiente);
    });
    setCantidades(todo);
    setError('');
  };

  const confirmar = () => {
    const validacion = validarRemito(sale, items);
    if (!validacion.ok) {
      setError(validacion.error ?? 'El remito no es válido.');
      return;
    }
    const mensaje = onConfirm(items, nota);
    if (mensaje) setError(mensaje);
  };

  return (
    <div className="fixed inset-0 z-[75] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Nuevo remito parcial</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Venta #{sale.id} · {sale.clienteNombre} {sale.clienteApellido || ''}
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

        <div className="p-4 space-y-3 overflow-y-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="text-[10px] uppercase text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                <th className="py-1.5 pr-2">Producto</th>
                <th className="py-1.5 px-2 text-center">Vendido</th>
                <th className="py-1.5 px-2 text-center">Remitido</th>
                <th className="py-1.5 px-2 text-center">Pendiente</th>
                <th className="py-1.5 pl-2 text-center w-28">A remitir ahora</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
              {filas.map((f) => (
                <tr key={f.productoId}>
                  <td className="py-1.5 pr-2 font-medium">{f.nombre}</td>
                  <td className="py-1.5 px-2 text-center font-mono">{f.vendido}</td>
                  <td className="py-1.5 px-2 text-center font-mono">{f.remitido}</td>
                  <td className="py-1.5 px-2 text-center font-mono font-bold">{f.pendiente}</td>
                  <td className="py-1.5 pl-2 text-center">
                    <input
                      type="number"
                      min={0}
                      max={f.pendiente}
                      step={1}
                      disabled={f.pendiente === 0}
                      value={cantidades[f.productoId] ?? '0'}
                      onChange={(e) => {
                        setCantidades((prev) => ({ ...prev, [f.productoId]: e.target.value }));
                        setError('');
                      }}
                      aria-label={`Cantidad a remitir de ${f.nombre}`}
                      className="w-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-center font-mono text-xs focus:outline-none focus:border-blue-500 disabled:opacity-50"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div>
            <button
              type="button"
              onClick={remitirTodo}
              className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
            >
              Remitir todo lo pendiente
            </button>
          </div>

          <div>
            <label htmlFor="remito-parcial-nota" className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
              Nota (opcional)
            </label>
            <input
              id="remito-parcial-nota"
              type="text"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded p-2"
            >
              {error}
            </div>
          )}
        </div>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50 dark:bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmar}
            className="px-3 py-1.5 text-xs rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <PackageCheck className="w-4 h-4" />
            Emitir remito
          </button>
        </div>
      </div>
    </div>
  );
};
