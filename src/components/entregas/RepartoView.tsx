import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  MapPin,
  Package,
  RefreshCw,
  Save,
  Trash2,
  Truck,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { DeliveryStatus } from '../../types';
import { formatDate } from '../../utils/formatters';
import {
  canAccessRoute,
  EntregasApiError,
  fetchAuthMe,
  fetchRepartoVentas,
  loginServer,
  logoutServer,
  patchRepartoVenta,
  type EntregasSessionUser,
  type RepartoHistoryDays,
  type RepartoSale,
} from '../../services/entregasApi';
import {
  discardRepartoQueueItem,
  flushRepartoQueue,
  loadRepartoQueue,
  submitOrEnqueueRepartoUpdate,
  updateRepartoQueueItem,
  type RepartoQueueItem,
} from '../../services/repartoQueue';
import {
  DEFAULT_REPARTO_HISTORY_DAYS,
  DELIVERY_STATUS_OPTIONS,
  formatRepartoHistoryLabel,
  loadRepartoHistoryDays,
  MAX_OBSERVACIONES_LENGTH,
  parseRepartoHistoryDays,
  projectRepartoDisplayItem,
  REPARTO_HISTORY_OPTIONS,
  saveRepartoHistoryDays,
  sortRepartoDisplayItems,
  validateRepartoUpdate,
  type RepartoDisplayItem,
} from './entregasHelpers';
import { EntregasAccessDeniedView, EntregasHeader, EntregasLoginView } from './EntregasAuthShell';

export interface RepartoDraft {
  estadoEntrega: DeliveryStatus;
  observaciones: string;
}

export interface RepartoContentProps {
  sales: RepartoSale[];
  drafts?: Record<string, RepartoDraft>;
  savingUids?: Record<string, boolean>;
  fieldErrors?: Record<string, string | null>;
  feedbackMessages?: Record<string, string | null>;
  pendingItems?: RepartoQueueItem[];
  rejectedItems?: RepartoQueueItem[];
  loading: boolean;
  error: string | null;
  flushingQueue?: boolean;
  expandedUids?: Record<string, boolean>;
  historyDays?: RepartoHistoryDays;
  onHistoryDaysChange?: (days: RepartoHistoryDays) => void;
  onToggleExpand?: (uid: string) => void;
  onDraftChange: (uid: string, patch: Partial<RepartoDraft>) => void;
  onSaveSale: (sale: RepartoDisplayItem) => void;
  onRetryQueue: () => void;
  onCorrectRejected: (queueId: string, estadoEntrega: DeliveryStatus, observaciones: string) => void;
  onDiscardRejected: (queueId: string) => void;
}

function getDeliveryBadgeClass(status: DeliveryStatus): string {
  if (status === 'Entregado') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'Rechazado/Cancelado') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function formatInvoiceDisplay(item: RepartoDisplayItem): string {
  const parts = [item.tipoFactura, item.numeroFactura].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : '-';
}

interface RejectedItemCardProps {
  item: RepartoQueueItem;
  onCorrect: (queueId: string, estadoEntrega: DeliveryStatus, observaciones: string) => void;
  onDiscard: (queueId: string) => void;
}

const RejectedItemCard: React.FC<RejectedItemCardProps> = ({ item, onCorrect, onDiscard }) => {
  const [editing, setEditing] = useState(false);
  const [estadoEntrega, setEstadoEntrega] = useState<DeliveryStatus>(item.estadoEntrega);
  const [observaciones, setObservaciones] = useState(item.observaciones);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmitCorrection = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const err = validateRepartoUpdate(estadoEntrega, observaciones);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setEditing(false);
    onCorrect(item.queueId, estadoEntrega, observaciones);
  };

  return (
    <div className="rounded-lg border border-red-200 bg-white p-3 space-y-2 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 break-words">
            {item.saleId ? `Venta ${item.saleId}` : `UID ${item.uid}`}
            {item.clienteLabel ? ` · ${item.clienteLabel}` : ''}
          </p>
          <p className="text-xs text-red-700 mt-0.5 break-words">
            <span className="font-semibold">Motivo{item.errorStatus ? ` (HTTP ${item.errorStatus})` : ''}:</span>{' '}
            {item.errorMessage || 'Envío rechazado por el servidor'}
          </p>
          {!editing && (
            <p className="text-xs text-slate-600 mt-0.5 break-words">
              Estado intentado: <span className="font-medium">{item.estadoEntrega}</span>
              {item.observaciones ? ` · Obs: ${item.observaciones}` : ''}
            </p>
          )}
        </div>

        {!editing && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEstadoEntrega(item.estadoEntrega);
                setObservaciones(item.observaciones);
                setValidationError(null);
                setEditing(true);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-800 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Corregir</span>
            </button>
            <button
              type="button"
              onClick={() => onDiscard(item.queueId)}
              className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 hover:bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Descartar</span>
            </button>
          </div>
        )}
      </div>

      {editing && (
        <form onSubmit={handleSubmitCorrection} className="space-y-2 pt-2 border-t border-slate-100">
          <div className="space-y-1">
            <label htmlFor={`fix-status-${item.queueId}`} className="block text-xs font-medium text-slate-700">
              Estado de entrega
            </label>
            <select
              id={`fix-status-${item.queueId}`}
              value={estadoEntrega}
              onChange={(e) => {
                setEstadoEntrega(e.target.value as DeliveryStatus);
                setValidationError(null);
              }}
              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              {DELIVERY_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={`fix-obs-${item.queueId}`} className="block text-xs font-medium text-slate-700">
              Observaciones{estadoEntrega === 'Rechazado/Cancelado' ? ' (obligatorias)' : ''}
            </label>
            <textarea
              id={`fix-obs-${item.queueId}`}
              rows={2}
              maxLength={MAX_OBSERVACIONES_LENGTH}
              value={observaciones}
              onChange={(e) => {
                setObservaciones(e.target.value);
                setValidationError(null);
              }}
              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {validationError && (
            <p role="alert" className="text-xs text-red-700 break-words">
              {validationError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-1.5 cursor-pointer"
            >
              Reenviar corrección
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3 py-1.5 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

export const RepartoContent: React.FC<RepartoContentProps> = ({
  sales,
  drafts = {},
  savingUids = {},
  fieldErrors = {},
  feedbackMessages = {},
  pendingItems = [],
  rejectedItems = [],
  loading,
  error,
  flushingQueue = false,
  expandedUids = {},
  historyDays,
  onHistoryDaysChange,
  onToggleExpand,
  onDraftChange,
  onSaveSale,
  onRetryQueue,
  onCorrectRejected,
  onDiscardRejected,
}) => {
  const showHistorySelector = historyDays !== undefined || onHistoryDaysChange !== undefined;
  const effectiveHistoryDays = parseRepartoHistoryDays(historyDays ?? DEFAULT_REPARTO_HISTORY_DAYS);
  const historyOptions = useMemo(() => {
    if (REPARTO_HISTORY_OPTIONS.some((option) => option.value === effectiveHistoryDays)) {
      return REPARTO_HISTORY_OPTIONS;
    }
    return [
      ...REPARTO_HISTORY_OPTIONS,
      { value: effectiveHistoryDays, label: formatRepartoHistoryLabel(effectiveHistoryDays) },
    ];
  }, [effectiveHistoryDays]);

  const displayItems = useMemo(
    () => sortRepartoDisplayItems(sales.map((sale) => projectRepartoDisplayItem(sale))),
    [sales]
  );
  const pendingUids = useMemo(() => new Set(pendingItems.map((item) => item.uid)), [pendingItems]);

  const getDraft = (item: RepartoDisplayItem): RepartoDraft => {
    return (
      drafts[item.uid] ?? {
        estadoEntrega: item.estadoEntrega,
        observaciones: item.observaciones,
      }
    );
  };

  return (
    <main className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-4 space-y-4">
      {/* Banner de cola pendiente de envío (AF-04) */}
      {pendingItems.length > 0 && (
        <section
          aria-live="polite"
          data-testid="reparto-pending-banner"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-950 break-words">
                  {pendingItems.length === 1
                    ? '1 registro pendiente de envío'
                    : `${pendingItems.length} registros pendientes de envío`}
                </p>
                <p className="text-xs text-amber-800 break-words">
                  Los cambios quedan guardados en este dispositivo y se enviarán en orden de creación cuando vuelva la
                  conexión.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRetryQueue}
              disabled={flushingQueue}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-2 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${flushingQueue ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{flushingQueue ? 'Enviando...' : 'Reintentar ahora'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Panel de envíos rechazados 400/403/404 (AF-04) */}
      {rejectedItems.length > 0 && (
        <section
          aria-live="polite"
          data-testid="reparto-rejected-panel"
          className="rounded-xl border border-red-300 bg-red-50 p-4 space-y-3 min-w-0"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-red-900">
                {rejectedItems.length === 1
                  ? '1 envío rechazado por el servidor'
                  : `${rejectedItems.length} envíos rechazados por el servidor`}
              </h2>
              <p className="text-xs text-red-800">
                Revisá el motivo para corregir y reenviar o descartar cada registro.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {rejectedItems.map((item) => (
              <RejectedItemCard
                key={item.queueId}
                item={item}
                onCorrect={onCorrectRejected}
                onDiscard={onDiscardRejected}
              />
            ))}
          </div>
        </section>
      )}

      {/* Barra de resumen y ventana configurable de historial de cerradas (FEAT-ENTREGAS-007) */}
      {showHistorySelector && (
        <section
          aria-label="Ventana de historial de entregas"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs min-w-0"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 break-words">
              Entregas en reparto
              <span className="ml-2 text-xs font-medium text-slate-500">
                ({displayItems.length} {displayItems.length === 1 ? 'registro' : 'registros'})
              </span>
            </p>
            <p className="text-xs text-slate-500 break-words">
              Pendientes sin límite · Cerradas: {formatRepartoHistoryLabel(effectiveHistoryDays).toLowerCase()}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label htmlFor="reparto-history-days" className="text-xs font-medium text-slate-700 whitespace-nowrap">
              Historial de cerradas
            </label>
            <select
              id="reparto-history-days"
              data-testid="reparto-history-days"
              value={String(effectiveHistoryDays)}
              onChange={(e) => onHistoryDaysChange?.(parseRepartoHistoryDays(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none cursor-pointer"
            >
              {historyOptions.map((option) => (
                <option key={String(option.value)} value={String(option.value)}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 break-words"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Cargando entregas...
        </div>
      )}

      {!loading && !error && displayItems.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-1">
          <p className="text-base font-semibold text-slate-700">No hay entregas para mostrar</p>
          <p className="text-xs text-slate-500">
            Aquí aparecen las entregas pendientes y las cerradas (
            {formatRepartoHistoryLabel(effectiveHistoryDays).toLowerCase()}) para Transporte propio y planta Andreani.
          </p>
        </div>
      )}

      {!loading && !error && displayItems.length > 0 && (
        <>
          {/* Vista móvil (< 768px): tarjetas apiladas */}
          <div className="md:hidden space-y-3" data-testid="reparto-cards">
            {displayItems.map((item) => {
              const draft = getDraft(item);
              const isSaving = Boolean(savingUids[item.uid]);
              const isPendingSync = pendingUids.has(item.uid);
              const fieldError = fieldErrors[item.uid];
              const feedback = feedbackMessages[item.uid];
              const requiresObs = draft.estadoEntrega === 'Rechazado/Cancelado';
              const isCollapsible = item.estadoEntrega === 'Entregado' || item.estadoEntrega === 'Rechazado/Cancelado';
              const isExpanded = !isCollapsible || Boolean(expandedUids[item.uid]);
              const isDelivered = item.estadoEntrega === 'Entregado';

              if (isCollapsible) {
                const cardTheme = isDelivered
                  ? 'bg-emerald-50/70 border-emerald-200 border-l-4 border-l-emerald-500 text-slate-900'
                  : 'bg-red-50/80 border-red-200 border-l-4 border-l-red-400 text-slate-900';

                return (
                  <article
                    key={item.uid || item.id}
                    data-delivery-state={item.estadoEntrega}
                    data-collapsed={isExpanded ? 'false' : 'true'}
                    className={`w-full min-w-0 border rounded-xl shadow-xs overflow-hidden ${cardTheme}`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleExpand?.(item.uid)}
                      aria-expanded={isExpanded}
                      data-testid="reparto-toggle-expand"
                      className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                        {isDelivered ? (
                          <CheckCircle2
                            data-testid="reparto-status-icon-entregado"
                            className="w-4 h-4 text-emerald-600 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            data-testid="reparto-status-icon-rechazado"
                            className="w-4 h-4 text-red-600 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-mono font-bold text-slate-900 shrink-0">
                          {item.id || item.uid}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {item.clienteNombreCompleto}
                        </span>
                        <span className="text-xs text-slate-700 truncate">· {item.productoResumen}</span>
                        <span
                          data-testid="reparto-fecha-entrega"
                          className="text-xs font-mono font-medium text-slate-700 shrink-0"
                        >
                          {item.fechaEntrega ?? '-'}
                        </span>
                        {item.isPlantaAndreani && (
                          <span
                            data-testid="reparto-planta-andreani-badge"
                            className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-800 border-indigo-200 shrink-0"
                          >
                            A planta Andreani
                          </span>
                        )}
                        {isPendingSync && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-900 border-amber-300 shrink-0">
                            pendiente de envío
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 shrink-0">
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="px-4 pb-4 pt-3 border-t border-black/10 bg-white/75 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                          <span className="font-mono">Venta: {formatDate(item.fecha)}</span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(item.estadoEntrega)}`}
                          >
                            {item.estadoEntrega}
                          </span>
                        </div>

                        <div className="text-xs text-slate-700 space-y-1.5 break-words">
                          <p className="flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
                            <span className="font-medium text-slate-900">{item.direccionEntrega}</span>
                          </p>
                          {item.clienteDniCuit && (
                            <p>
                              <span className="font-semibold text-slate-500">DNI/CUIT:</span> {item.clienteDniCuit}
                            </p>
                          )}
                          {item.clienteTelefono && (
                            <p>
                              <span className="font-semibold text-slate-500">Teléfono:</span> {item.clienteTelefono}
                            </p>
                          )}
                          {item.clienteEmail && (
                            <p>
                              <span className="font-semibold text-slate-500">Email:</span> {item.clienteEmail}
                            </p>
                          )}
                        </div>

                        <div className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                            <Package className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Productos</span>
                          </p>
                          <ul className="space-y-1 text-xs text-slate-800">
                            {item.productos.map((prod, idx) => (
                              <li key={`${item.uid}-m-prod-${idx}`} className="flex flex-wrap justify-between gap-1">
                                <span className="break-words min-w-0">
                                  {prod.nombre}
                                  {prod.sku ? ` (${prod.sku})` : ''}
                                </span>
                                <span className="font-mono font-semibold text-slate-700 shrink-0">
                                  × {prod.cantidad}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="text-xs text-slate-700 space-y-1 break-words">
                          <p className="flex flex-wrap items-center gap-1">
                            <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span className="font-semibold text-slate-500">Envío:</span>
                            <span>{item.metodoEnvio || '-'}</span>
                            {item.numeroSeguimiento && (
                              <span className="font-mono text-slate-600">({item.numeroSeguimiento})</span>
                            )}
                          </p>
                          <p>
                            <span className="font-semibold text-slate-500">Método de pago:</span>{' '}
                            {item.metodoPago || '-'}
                          </p>
                          <p>
                            <span className="font-semibold text-slate-500">Factura:</span> {formatInvoiceDisplay(item)}
                          </p>
                          {item.notas && (
                            <p>
                              <span className="font-semibold text-slate-500">Notas:</span> {item.notas}
                            </p>
                          )}
                          {item.observaciones && (
                            <p className={isDelivered ? 'text-slate-700' : 'text-red-900 font-medium'}>
                              <span className="font-semibold text-slate-500">Observaciones registradas:</span>{' '}
                              {item.observaciones}
                            </p>
                          )}
                        </div>

                        <div className="border-t border-slate-200 pt-3 space-y-2.5">
                          <div className="space-y-1">
                            <label
                              htmlFor={`card-status-${item.uid}`}
                              className="block text-xs font-semibold text-slate-700"
                            >
                              Estado de entrega
                            </label>
                            <select
                              id={`card-status-${item.uid}`}
                              value={draft.estadoEntrega}
                              onChange={(e) =>
                                onDraftChange(item.uid, { estadoEntrega: e.target.value as DeliveryStatus })
                              }
                              disabled={isSaving}
                              className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                            >
                              {DELIVERY_STATUS_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`card-obs-${item.uid}`}
                              className="block text-xs font-semibold text-slate-700"
                            >
                              Observaciones{requiresObs ? ' *' : ''}
                            </label>
                            <textarea
                              id={`card-obs-${item.uid}`}
                              rows={2}
                              maxLength={MAX_OBSERVACIONES_LENGTH}
                              required={requiresObs}
                              placeholder={
                                requiresObs
                                  ? 'Indicá el motivo del rechazo o cancelación (obligatorio)...'
                                  : 'Observaciones de la entrega (opcional)...'
                              }
                              value={draft.observaciones}
                              onChange={(e) => onDraftChange(item.uid, { observaciones: e.target.value })}
                              disabled={isSaving}
                              className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                            />
                          </div>

                          {fieldError && (
                            <p role="alert" className="text-xs text-red-700 break-words">
                              {fieldError}
                            </p>
                          )}

                          {feedback && (
                            <p role="status" className="text-xs text-emerald-700 flex items-center gap-1 break-words">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{feedback}</span>
                            </p>
                          )}

                          <button
                            type="button"
                            onClick={() => onSaveSale(item)}
                            disabled={isSaving}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Save className="w-4 h-4" aria-hidden="true" />
                            <span>{isSaving ? 'Guardando...' : 'Guardar'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              }

              return (
                <article
                  key={item.uid || item.id}
                  data-delivery-state="Pendiente"
                  className="w-full min-w-0 bg-orange-50/70 border border-orange-200 border-l-4 border-l-orange-400 rounded-xl p-4 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-orange-200/70 pb-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-semibold text-slate-500 break-words">
                        {item.id || item.uid} · {formatDate(item.fecha)}
                      </p>
                      <h2 className="text-sm font-bold text-slate-900 break-words mt-0.5">
                        {item.clienteNombreCompleto}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                      {item.isPlantaAndreani && (
                        <span
                          data-testid="reparto-planta-andreani-badge"
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-800 border-indigo-200"
                        >
                          A planta Andreani
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(item.estadoEntrega)}`}
                      >
                        {item.estadoEntrega}
                      </span>
                      {isPendingSync && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-900 border-amber-300">
                          pendiente de envío
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Datos del cliente y dirección */}
                  <div className="text-xs text-slate-700 space-y-1.5 break-words">
                    <p className="flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="font-medium text-slate-900">{item.direccionEntrega}</span>
                    </p>
                    {item.clienteDniCuit && (
                      <p>
                        <span className="font-semibold text-slate-500">DNI/CUIT:</span> {item.clienteDniCuit}
                      </p>
                    )}
                    {item.clienteTelefono && (
                      <p>
                        <span className="font-semibold text-slate-500">Teléfono:</span> {item.clienteTelefono}
                      </p>
                    )}
                    {item.clienteEmail && (
                      <p>
                        <span className="font-semibold text-slate-500">Email:</span> {item.clienteEmail}
                      </p>
                    )}
                  </div>

                  {/* Productos y cantidades (sin precios) */}
                  <div className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Package className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Productos</span>
                    </p>
                    <ul className="space-y-1 text-xs text-slate-800">
                      {item.productos.map((prod, idx) => (
                        <li key={`${item.uid}-m-prod-${idx}`} className="flex flex-wrap justify-between gap-1">
                          <span className="break-words min-w-0">
                            {prod.nombre}
                            {prod.sku ? ` (${prod.sku})` : ''}
                          </span>
                          <span className="font-mono font-semibold text-slate-700 shrink-0">× {prod.cantidad}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Envío, pago, factura y notas */}
                  <div className="text-xs text-slate-700 space-y-1 break-words">
                    <p className="flex flex-wrap items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-slate-500">Envío:</span>
                      <span>{item.metodoEnvio || '-'}</span>
                      {item.numeroSeguimiento && (
                        <span className="font-mono text-slate-600">({item.numeroSeguimiento})</span>
                      )}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-500">Método de pago:</span> {item.metodoPago || '-'}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-500">Factura:</span> {formatInvoiceDisplay(item)}
                    </p>
                    {item.notas && (
                      <p>
                        <span className="font-semibold text-slate-500">Notas:</span> {item.notas}
                      </p>
                    )}
                  </div>

                  {/* Controles de estado y observaciones */}
                  <div className="border-t border-slate-100 pt-3 space-y-2.5">
                    <div className="space-y-1">
                      <label htmlFor={`card-status-${item.uid}`} className="block text-xs font-semibold text-slate-700">
                        Estado de entrega
                      </label>
                      <select
                        id={`card-status-${item.uid}`}
                        value={draft.estadoEntrega}
                        onChange={(e) => onDraftChange(item.uid, { estadoEntrega: e.target.value as DeliveryStatus })}
                        disabled={isSaving}
                        className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      >
                        {DELIVERY_STATUS_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor={`card-obs-${item.uid}`} className="block text-xs font-semibold text-slate-700">
                        Observaciones{requiresObs ? ' *' : ''}
                      </label>
                      <textarea
                        id={`card-obs-${item.uid}`}
                        rows={2}
                        maxLength={MAX_OBSERVACIONES_LENGTH}
                        required={requiresObs}
                        placeholder={
                          requiresObs
                            ? 'Indicá el motivo del rechazo o cancelación (obligatorio)...'
                            : 'Observaciones de la entrega (opcional)...'
                        }
                        value={draft.observaciones}
                        onChange={(e) => onDraftChange(item.uid, { observaciones: e.target.value })}
                        disabled={isSaving}
                        className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      />
                    </div>

                    {fieldError && (
                      <p role="alert" className="text-xs text-red-700 break-words">
                        {fieldError}
                      </p>
                    )}

                    {feedback && (
                      <p role="status" className="text-xs text-emerald-700 flex items-center gap-1 break-words">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{feedback}</span>
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => onSaveSale(item)}
                      disabled={isSaving}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Save className="w-4 h-4" aria-hidden="true" />
                      <span>{isSaving ? 'Guardando...' : 'Guardar'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Vista escritorio (>= 768px): tabla con controles en línea */}
          <div
            className="hidden md:block bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto"
            data-testid="reparto-table"
          >
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px] tracking-wider">
                  <th className="py-3 px-3 font-semibold">Venta / Fecha</th>
                  <th className="py-3 px-3 font-semibold">Cliente y Dirección</th>
                  <th className="py-3 px-3 font-semibold">Productos</th>
                  <th className="py-3 px-3 font-semibold">Envío, Pago y Factura</th>
                  <th className="py-3 px-3 font-semibold">Registrar entrega</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayItems.map((item) => {
                  const draft = getDraft(item);
                  const isSaving = Boolean(savingUids[item.uid]);
                  const isPendingSync = pendingUids.has(item.uid);
                  const fieldError = fieldErrors[item.uid];
                  const feedback = feedbackMessages[item.uid];
                  const requiresObs = draft.estadoEntrega === 'Rechazado/Cancelado';
                  const isCollapsible =
                    item.estadoEntrega === 'Entregado' || item.estadoEntrega === 'Rechazado/Cancelado';
                  const isExpanded = !isCollapsible || Boolean(expandedUids[item.uid]);
                  const isDelivered = item.estadoEntrega === 'Entregado';

                  if (isCollapsible) {
                    const rowTheme = isDelivered
                      ? 'bg-emerald-50/70 hover:bg-emerald-50 border-l-4 border-l-emerald-500 text-slate-900'
                      : 'bg-red-50/80 hover:bg-red-50 border-l-4 border-l-red-400 text-slate-900';

                    return (
                      <tr
                        key={item.uid || item.id}
                        data-delivery-state={item.estadoEntrega}
                        data-collapsed={isExpanded ? 'false' : 'true'}
                        className={`transition-colors ${rowTheme}`}
                      >
                        <td colSpan={5} className="p-0">
                          <button
                            type="button"
                            onClick={() => onToggleExpand?.(item.uid)}
                            aria-expanded={isExpanded}
                            data-testid="reparto-toggle-expand"
                            className="w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1 flex-wrap">
                              {isDelivered ? (
                                <CheckCircle2
                                  data-testid="reparto-status-icon-entregado"
                                  className="w-4 h-4 text-emerald-600 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <XCircle
                                  data-testid="reparto-status-icon-rechazado"
                                  className="w-4 h-4 text-red-600 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="font-mono font-bold text-slate-900 shrink-0">{item.id || item.uid}</span>
                              <span className="font-semibold text-slate-900 truncate">
                                {item.clienteNombreCompleto}
                              </span>
                              <span className="text-slate-700 truncate">{item.productoResumen}</span>
                              <span
                                data-testid="reparto-fecha-entrega"
                                className="font-mono font-medium text-slate-700 shrink-0"
                              >
                                {item.fechaEntrega ?? '-'}
                              </span>
                              {item.isPlantaAndreani && (
                                <span
                                  data-testid="reparto-planta-andreani-badge"
                                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-800 border-indigo-200 shrink-0"
                                >
                                  A planta Andreani
                                </span>
                              )}
                              {isPendingSync && (
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-900 border-amber-300 shrink-0">
                                  pendiente de envío
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(item.estadoEntrega)}`}
                              >
                                {item.estadoEntrega}
                              </span>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                                <span>{isExpanded ? 'Ocultar' : 'Ver detalle'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                                )}
                              </span>
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="px-4 pb-4 pt-3 border-t border-black/10 bg-white/80 grid grid-cols-4 gap-4 align-top">
                              <div className="space-y-1 break-words">
                                <div className="font-semibold text-slate-900">{item.clienteNombreCompleto}</div>
                                <div className="text-slate-500">Venta: {formatDate(item.fecha)}</div>
                                <div className="font-medium text-slate-800">{item.direccionEntrega}</div>
                                {item.clienteDniCuit && (
                                  <div className="text-slate-600">DNI/CUIT: {item.clienteDniCuit}</div>
                                )}
                                {item.clienteTelefono && (
                                  <div className="text-slate-600">Tel: {item.clienteTelefono}</div>
                                )}
                                {item.clienteEmail && <div className="text-slate-600">{item.clienteEmail}</div>}
                              </div>

                              <div className="break-words space-y-1.5">
                                <ul className="space-y-1">
                                  {item.productos.map((prod, idx) => (
                                    <li key={`${item.uid}-t-prod-${idx}`}>
                                      <span className="font-medium text-slate-800">{prod.nombre}</span>
                                      {prod.sku && <span className="text-slate-500"> ({prod.sku})</span>}{' '}
                                      <span className="font-mono font-semibold text-slate-700">×{prod.cantidad}</span>
                                    </li>
                                  ))}
                                </ul>
                                {item.notas && <p className="text-slate-500">Notas: {item.notas}</p>}
                                {item.observaciones && (
                                  <p className={isDelivered ? 'text-slate-700' : 'text-red-900 font-medium'}>
                                    <span className="font-semibold text-slate-500">Obs. registradas:</span>{' '}
                                    {item.observaciones}
                                  </p>
                                )}
                              </div>

                              <div className="break-words space-y-1">
                                <div>
                                  <span className="font-semibold text-slate-500">Envío:</span> {item.metodoEnvio || '-'}
                                  {item.numeroSeguimiento && (
                                    <span className="font-mono text-slate-500"> ({item.numeroSeguimiento})</span>
                                  )}
                                </div>
                                <div>
                                  <span className="font-semibold text-slate-500">Pago:</span> {item.metodoPago || '-'}
                                </div>
                                <div>
                                  <span className="font-semibold text-slate-500">Factura:</span>{' '}
                                  {formatInvoiceDisplay(item)}
                                </div>
                              </div>

                              <div className="space-y-2">
                                <div>
                                  <label htmlFor={`table-status-${item.uid}`} className="sr-only">
                                    Estado de entrega
                                  </label>
                                  <select
                                    id={`table-status-${item.uid}`}
                                    value={draft.estadoEntrega}
                                    onChange={(e) =>
                                      onDraftChange(item.uid, { estadoEntrega: e.target.value as DeliveryStatus })
                                    }
                                    disabled={isSaving}
                                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                                  >
                                    {DELIVERY_STATUS_OPTIONS.map((option) => (
                                      <option key={option} value={option}>
                                        {option}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label htmlFor={`table-obs-${item.uid}`} className="sr-only">
                                    Observaciones
                                  </label>
                                  <textarea
                                    id={`table-obs-${item.uid}`}
                                    rows={2}
                                    maxLength={MAX_OBSERVACIONES_LENGTH}
                                    required={requiresObs}
                                    placeholder={
                                      requiresObs ? 'Observación obligatoria...' : 'Observaciones (opcional)...'
                                    }
                                    value={draft.observaciones}
                                    onChange={(e) => onDraftChange(item.uid, { observaciones: e.target.value })}
                                    disabled={isSaving}
                                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                                  />
                                </div>

                                {fieldError && (
                                  <p role="alert" className="text-xs text-red-700 break-words">
                                    {fieldError}
                                  </p>
                                )}

                                {feedback && (
                                  <p role="status" className="text-xs text-emerald-700 break-words">
                                    {feedback}
                                  </p>
                                )}

                                <button
                                  type="button"
                                  onClick={() => onSaveSale(item)}
                                  disabled={isSaving}
                                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-3 py-1.5 transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{isSaving ? 'Guardando...' : 'Guardar'}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={item.uid || item.id} className="hover:bg-slate-50/70 align-top">
                      <td
                        data-delivery-state="Pendiente"
                        className="py-3 px-3 whitespace-nowrap bg-orange-50/70 border-l-4 border-l-orange-400"
                      >
                        <div className="font-mono font-semibold text-slate-900">{item.id || item.uid}</div>
                        <div className="text-slate-500 mt-0.5">{formatDate(item.fecha)}</div>
                        <div className="mt-1.5 flex flex-col gap-1 items-start">
                          {item.isPlantaAndreani && (
                            <span
                              data-testid="reparto-planta-andreani-badge"
                              className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-800 border-indigo-200"
                            >
                              A planta Andreani
                            </span>
                          )}
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(item.estadoEntrega)}`}
                          >
                            {item.estadoEntrega}
                          </span>
                          {isPendingSync && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-900 border-amber-300">
                              pendiente de envío
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 max-w-[260px] break-words bg-orange-50/70">
                        <div className="font-semibold text-slate-900">{item.clienteNombreCompleto}</div>
                        <div className="text-slate-600 space-y-0.5 mt-0.5">
                          <div className="font-medium text-slate-800">{item.direccionEntrega}</div>
                          {item.clienteDniCuit && <div>DNI/CUIT: {item.clienteDniCuit}</div>}
                          {item.clienteTelefono && <div>Tel: {item.clienteTelefono}</div>}
                          {item.clienteEmail && <div>{item.clienteEmail}</div>}
                        </div>
                      </td>

                      <td className="py-3 px-3 max-w-[220px] break-words bg-orange-50/70">
                        <ul className="space-y-1">
                          {item.productos.map((prod, idx) => (
                            <li key={`${item.uid}-t-prod-${idx}`}>
                              <span className="font-medium text-slate-800">{prod.nombre}</span>
                              {prod.sku && <span className="text-slate-500"> ({prod.sku})</span>}{' '}
                              <span className="font-mono font-semibold text-slate-700">×{prod.cantidad}</span>
                            </li>
                          ))}
                        </ul>
                        {item.notas && <p className="text-slate-500 mt-1.5">Notas: {item.notas}</p>}
                      </td>

                      <td className="py-3 px-3 max-w-[200px] break-words space-y-1 bg-orange-50/70">
                        <div>
                          <span className="font-semibold text-slate-500">Envío:</span> {item.metodoEnvio || '-'}
                          {item.numeroSeguimiento && (
                            <span className="font-mono text-slate-500"> ({item.numeroSeguimiento})</span>
                          )}
                        </div>
                        <div>
                          <span className="font-semibold text-slate-500">Pago:</span> {item.metodoPago || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-slate-500">Factura:</span> {formatInvoiceDisplay(item)}
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[260px] max-w-[320px] bg-orange-50/70">
                        <div className="space-y-2">
                          <div>
                            <label htmlFor={`table-status-${item.uid}`} className="sr-only">
                              Estado de entrega
                            </label>
                            <select
                              id={`table-status-${item.uid}`}
                              value={draft.estadoEntrega}
                              onChange={(e) =>
                                onDraftChange(item.uid, { estadoEntrega: e.target.value as DeliveryStatus })
                              }
                              disabled={isSaving}
                              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                            >
                              {DELIVERY_STATUS_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label htmlFor={`table-obs-${item.uid}`} className="sr-only">
                              Observaciones
                            </label>
                            <textarea
                              id={`table-obs-${item.uid}`}
                              rows={2}
                              maxLength={MAX_OBSERVACIONES_LENGTH}
                              required={requiresObs}
                              placeholder={requiresObs ? 'Observación obligatoria...' : 'Observaciones (opcional)...'}
                              value={draft.observaciones}
                              onChange={(e) => onDraftChange(item.uid, { observaciones: e.target.value })}
                              disabled={isSaving}
                              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                            />
                          </div>

                          {fieldError && (
                            <p role="alert" className="text-xs text-red-700 break-words">
                              {fieldError}
                            </p>
                          )}

                          {feedback && (
                            <p role="status" className="text-xs text-emerald-700 break-words">
                              {feedback}
                            </p>
                          )}

                          <button
                            type="button"
                            onClick={() => onSaveSale(item)}
                            disabled={isSaving}
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-3 py-1.5 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Save className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isSaving ? 'Guardando...' : 'Guardar'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
};

function mergeUpdatedSales(currentSales: RepartoSale[], updatedSales: RepartoSale[]): RepartoSale[] {
  if (updatedSales.length === 0) return currentSales;
  const byUid = new Map(updatedSales.map((sale) => [sale.uid, sale]));
  return currentSales.map((sale) => byUid.get(sale.uid) ?? sale);
}

function buildInitialDrafts(sales: RepartoSale[], pendingItems: RepartoQueueItem[]): Record<string, RepartoDraft> {
  const latestPendingByUid = new Map<string, RepartoQueueItem>();
  for (const item of pendingItems) {
    latestPendingByUid.set(item.uid, item);
  }
  const drafts: Record<string, RepartoDraft> = {};
  for (const sale of sales) {
    const pending = latestPendingByUid.get(sale.uid);
    if (pending) {
      drafts[sale.uid] = {
        estadoEntrega: pending.estadoEntrega,
        observaciones: pending.observaciones,
      };
    } else {
      const projected = projectRepartoDisplayItem(sale);
      drafts[sale.uid] = {
        estadoEntrega: projected.estadoEntrega,
        observaciones: projected.observaciones,
      };
    }
  }
  return drafts;
}

export const RepartoView: React.FC = () => {
  const [user, setUser] = useState<EntregasSessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [sales, setSales] = useState<RepartoSale[]>([]);
  const [historyDays, setHistoryDays] = useState<RepartoHistoryDays>(() => loadRepartoHistoryDays());
  const [drafts, setDrafts] = useState<Record<string, RepartoDraft>>({});
  const [expandedUids, setExpandedUids] = useState<Record<string, boolean>>({});
  const [savingUids, setSavingUids] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [feedbackMessages, setFeedbackMessages] = useState<Record<string, string | null>>({});
  const [loadingSales, setLoadingSales] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);

  const [queueItems, setQueueItems] = useState<RepartoQueueItem[]>(() => loadRepartoQueue());
  const [flushingQueue, setFlushingQueue] = useState(false);

  const isAuthorized = user !== null && canAccessRoute(user.rol, 'reparto');

  const userPendingItems = useMemo(
    () => (user ? queueItems.filter((item) => item.usuario === user.usuario && item.status === 'pending') : []),
    [queueItems, user]
  );

  const userRejectedItems = useMemo(
    () => (user ? queueItems.filter((item) => item.usuario === user.usuario && item.status === 'rejected') : []),
    [queueItems, user]
  );

  const handleSessionExpired = useCallback(() => {
    setUser(null);
    setSales([]);
    setDrafts({});
    setExpandedUids({});
    setFieldErrors({});
    setFeedbackMessages({});
    setSalesError(null);
    setLoginNotice(
      'Tu sesión expiró. Iniciá sesión con el mismo usuario para continuar y enviar los registros pendientes.'
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const currentUser = await fetchAuthMe();
        if (!cancelled) {
          setUser(currentUser);
        }
      } catch (err) {
        if (!cancelled) {
          setSessionError(err instanceof Error ? err.message : 'No se pudo verificar la sesión.');
        }
      } finally {
        if (!cancelled) {
          setCheckingSession(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshSales = useCallback(
    async (usuario: string, dias: RepartoHistoryDays) => {
      setLoadingSales(true);
      setSalesError(null);
      try {
        const data = await fetchRepartoVentas(undefined, dias);
        const currentQueue = loadRepartoQueue();
        setQueueItems(currentQueue);
        const pendingForUser = currentQueue.filter((item) => item.usuario === usuario && item.status === 'pending');
        setSales(data);
        setDrafts(buildInitialDrafts(data, pendingForUser));
      } catch (err) {
        if (err instanceof EntregasApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        setSalesError(err instanceof Error ? err.message : 'Error al cargar las entregas.');
      } finally {
        setLoadingSales(false);
      }
    },
    [handleSessionExpired]
  );

  const flushForUser = useCallback(
    async (usuario: string) => {
      setFlushingQueue(true);
      try {
        const result = await flushRepartoQueue({
          usuario,
          send: (uid, payload) => patchRepartoVenta(uid, payload),
        });
        setQueueItems(result.queue);
        if (result.updatedSales.length > 0) {
          setSales((prev) => mergeUpdatedSales(prev, result.updatedSales));
        }
        if (result.sessionExpired) {
          handleSessionExpired();
          return false;
        }
        return true;
      } finally {
        setFlushingQueue(false);
      }
    },
    [handleSessionExpired]
  );

  useEffect(() => {
    if (!isAuthorized || !user) {
      setSales([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const stillLoggedIn = await flushForUser(user.usuario);
      if (!cancelled && stillLoggedIn) {
        await refreshSales(user.usuario, historyDays);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthorized, user, historyDays, flushForUser, refreshSales]);

  useEffect(() => {
    if (!isAuthorized || !user) return;
    const handleOnline = () => {
      void (async () => {
        const stillLoggedIn = await flushForUser(user.usuario);
        if (stillLoggedIn) {
          await refreshSales(user.usuario, historyDays);
        }
      })();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [isAuthorized, user, historyDays, flushForUser, refreshSales]);

  const handleLogin = async (usuario: string, password: string) => {
    const loggedUser = await loginServer(usuario, password);
    setLoginNotice(null);
    setSessionError(null);
    setQueueItems(loadRepartoQueue());
    setUser(loggedUser);
  };

  const handleLogout = async () => {
    try {
      await logoutServer();
    } catch {
      // Cerramos la vista local aunque el servidor no responda.
    }
    setUser(null);
    setSales([]);
    setDrafts({});
    setExpandedUids({});
    setFieldErrors({});
    setFeedbackMessages({});
    setSalesError(null);
    setLoginNotice(null);
  };

  const handleHistoryDaysChange = (nextDays: RepartoHistoryDays) => {
    const normalized = parseRepartoHistoryDays(nextDays);
    saveRepartoHistoryDays(normalized);
    setHistoryDays(normalized);
  };

  const handleToggleExpand = (uid: string) => {
    setExpandedUids((prev) => ({ ...prev, [uid]: !prev[uid] }));
  };

  const handleDraftChange = (uid: string, patch: Partial<RepartoDraft>) => {
    setDrafts((prev) => {
      const existing = prev[uid] ?? { estadoEntrega: 'Pendiente' as DeliveryStatus, observaciones: '' };
      return {
        ...prev,
        [uid]: {
          ...existing,
          ...patch,
        },
      };
    });
    setFieldErrors((prev) => ({ ...prev, [uid]: null }));
    setFeedbackMessages((prev) => ({ ...prev, [uid]: null }));
  };

  const handleSaveSale = async (sale: RepartoDisplayItem) => {
    if (!user) return;
    const draft = drafts[sale.uid] ?? {
      estadoEntrega: sale.estadoEntrega,
      observaciones: sale.observaciones,
    };

    const validationError = validateRepartoUpdate(draft.estadoEntrega, draft.observaciones);
    if (validationError) {
      setFieldErrors((prev) => ({ ...prev, [sale.uid]: validationError }));
      return;
    }

    setSavingUids((prev) => ({ ...prev, [sale.uid]: true }));
    setFieldErrors((prev) => ({ ...prev, [sale.uid]: null }));
    setFeedbackMessages((prev) => ({ ...prev, [sale.uid]: null }));

    try {
      const result = await submitOrEnqueueRepartoUpdate({
        uid: sale.uid,
        saleId: sale.id,
        clienteLabel: sale.clienteNombreCompleto,
        usuario: user.usuario,
        estadoEntrega: draft.estadoEntrega,
        observaciones: draft.observaciones,
        send: (uid, payload) => patchRepartoVenta(uid, payload),
      });

      setQueueItems(result.queue);

      if (result.updatedSales.length > 0) {
        setSales((prev) => mergeUpdatedSales(prev, result.updatedSales));
      }

      if (result.sessionExpired) {
        handleSessionExpired();
        return;
      }

      if (result.sent) {
        setFeedbackMessages((prev) => ({ ...prev, [sale.uid]: 'Entrega guardada.' }));
        if (draft.estadoEntrega === 'Entregado' || draft.estadoEntrega === 'Rechazado/Cancelado') {
          setExpandedUids((prev) => ({ ...prev, [sale.uid]: false }));
        }
      } else if (result.queued) {
        setFeedbackMessages((prev) => ({
          ...prev,
          [sale.uid]: 'Sin conexión o servidor no disponible: quedó pendiente de envío.',
        }));
      } else if (result.rejected) {
        setFieldErrors((prev) => ({
          ...prev,
          [sale.uid]: result.item.errorMessage || 'El servidor rechazó el envío.',
        }));
      }
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        [sale.uid]: err instanceof Error ? err.message : 'No se pudo guardar la entrega.',
      }));
    } finally {
      setSavingUids((prev) => ({ ...prev, [sale.uid]: false }));
    }
  };

  const handleRetryQueue = async () => {
    if (!user) return;
    const stillLoggedIn = await flushForUser(user.usuario);
    if (stillLoggedIn) {
      await refreshSales(user.usuario, historyDays);
    }
  };

  const handleCorrectRejected = async (queueId: string, estadoEntrega: DeliveryStatus, observaciones: string) => {
    if (!user) return;
    updateRepartoQueueItem(queueId, { estadoEntrega, observaciones });
    setQueueItems(loadRepartoQueue());
    const stillLoggedIn = await flushForUser(user.usuario);
    if (stillLoggedIn) {
      await refreshSales(user.usuario, historyDays);
    }
  };

  const handleDiscardRejected = (queueId: string) => {
    const remaining = discardRepartoQueueItem(queueId);
    setQueueItems(remaining);
  };

  const totalPendingInDevice = queueItems.filter((item) => item.status === 'pending').length;
  const effectiveLoginNotice =
    loginNotice ??
    (totalPendingInDevice > 0
      ? `Hay ${totalPendingInDevice} ${totalPendingInDevice === 1 ? 'registro pendiente de envío' : 'registros pendientes de envío'} en este dispositivo. Se enviarán al ingresar con el usuario que los creó.`
      : null);

  if (checkingSession) {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4 text-sm text-slate-600">
        Verificando sesión...
      </div>
    );
  }

  if (!user) {
    return (
      <EntregasLoginView
        title="Panel de Reparto"
        subtitle="Iniciá sesión para registrar el estado y las observaciones de las entregas."
        onLogin={handleLogin}
        notice={effectiveLoginNotice}
        initialError={sessionError}
      />
    );
  }

  if (!isAuthorized) {
    return (
      <EntregasAccessDeniedView
        title="Panel de Reparto"
        user={user}
        allowedRoles={['REPARTO', 'ADMIN']}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 text-slate-900">
      <EntregasHeader
        title="Panel de Reparto"
        subtitle={`Transporte propio · Pendientes y cerradas (${formatRepartoHistoryLabel(historyDays).toLowerCase()})`}
        user={user}
        onLogout={handleLogout}
        onRefresh={() => void refreshSales(user.usuario, historyDays)}
        refreshing={loadingSales}
      />
      <RepartoContent
        sales={sales}
        drafts={drafts}
        savingUids={savingUids}
        fieldErrors={fieldErrors}
        feedbackMessages={feedbackMessages}
        pendingItems={userPendingItems}
        rejectedItems={userRejectedItems}
        loading={loadingSales}
        error={salesError}
        flushingQueue={flushingQueue}
        expandedUids={expandedUids}
        historyDays={historyDays}
        onHistoryDaysChange={handleHistoryDaysChange}
        onToggleExpand={handleToggleExpand}
        onDraftChange={handleDraftChange}
        onSaveSale={(item) => void handleSaveSale(item)}
        onRetryQueue={() => void handleRetryQueue()}
        onCorrectRejected={(queueId, estadoEntrega, observaciones) =>
          void handleCorrectRejected(queueId, estadoEntrega, observaciones)
        }
        onDiscardRejected={handleDiscardRejected}
      />
    </div>
  );
};

export default RepartoView;
