import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  Package,
  RefreshCw,
  Search,
  Truck,
  X,
} from 'lucide-react';
import type { Sale } from '../../types';
import { formatCurrency, formatDate, getCurrentMonthISO, getMonthYearLabel } from '../../utils/formatters';
import {
  canAccessRoute,
  EntregasApiError,
  fetchAuthMe,
  fetchVentasPorCliente,
  fetchVentasPorMes,
  loginServer,
  logoutServer,
  type EntregasSessionUser,
} from '../../services/entregasApi';
import {
  calculateMonthlyTotal,
  DELIVERY_FILTER_OPTIONS,
  filterVistaEntregasSales,
  formatCustomerFullName,
  formatDeliveryAddress,
  getVistaDeliveryBadge,
  shiftMonthISO,
  type DeliveryStatusFilter,
  type VistaDeliveryBadge,
} from './entregasHelpers';
import { EntregasAccessDeniedView, EntregasHeader, EntregasLoginView } from './EntregasAuthShell';

export interface VistaEntregasContentProps {
  sales: Sale[];
  selectedMonth: string;
  searchQuery: string;
  isSearchMode: boolean;
  loading: boolean;
  error: string | null;
  statusFilter?: DeliveryStatusFilter;
  onStatusFilterChange?: (filter: DeliveryStatusFilter) => void;
  onMonthChange: (monthIso: string) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onSearchQueryChange: (query: string) => void;
  onSearchSubmit: (query: string) => void;
  onClearSearch: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

function getDeliveryBadgeClass(badge: VistaDeliveryBadge): string {
  if (badge.isNoDelivery) {
    return 'bg-slate-100 text-slate-600 border-slate-200';
  }
  if (badge.category === 'Entregado') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (badge.category === 'Rechazado/Cancelado') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function formatInvoiceSummary(sale: Sale): string {
  const parts = [sale.tipoFactura, sale.numeroFactura].map((v) => String(v ?? '').trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : '-';
}

export const VistaEntregasContent: React.FC<VistaEntregasContentProps> = ({
  sales,
  selectedMonth,
  searchQuery,
  isSearchMode,
  loading,
  error,
  statusFilter,
  onStatusFilterChange,
  onMonthChange,
  onPrevMonth,
  onNextMonth,
  onSearchQueryChange,
  onSearchSubmit,
  onClearSearch,
  onRefresh,
  refreshing = false,
}) => {
  const monthInputId = useId();
  const searchInputId = useId();
  const activeFilter: DeliveryStatusFilter = statusFilter ?? 'Todos';
  const filteredSales = filterVistaEntregasSales(sales, activeFilter);
  const monthlyTotal = calculateMonthlyTotal(sales);
  const monthLabel = getMonthYearLabel(selectedMonth);

  const handleSearchFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      onClearSearch();
      return;
    }
    onSearchSubmit(trimmed);
  };

  return (
    <main className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-4 space-y-4">
      {/* Controles de mes, buscador y acumulado mensual */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        {/* Acumulado mensual / resultados */}
        <div
          data-testid="vista-entregas-total"
          data-total={monthlyTotal}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex items-center justify-between gap-3 min-w-0"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {isSearchMode ? 'Acumulado búsqueda' : 'Acumulado mensual'}
            </p>
            <p className="text-xl sm:text-2xl font-bold font-mono text-emerald-700 mt-1 break-words">
              {formatCurrency(monthlyTotal)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5 break-words">
              {isSearchMode
                ? `Historial de cliente: "${searchQuery.trim()}" (${sales.length} ${sales.length === 1 ? 'venta' : 'ventas'})`
                : `${monthLabel} · ${sales.length} ${sales.length === 1 ? 'venta' : 'ventas'}`}
              {activeFilter !== 'Todos' && ` · Mostrando ${filteredSales.length} de ${sales.length}`}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-700 shrink-0">
            <DollarSign className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        {/* Navegación mensual */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col justify-center gap-2 min-w-0">
          <label
            htmlFor={monthInputId}
            className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Período mensual</span>
          </label>
          <div className="flex items-center gap-1.5 w-full min-w-0">
            <button
              type="button"
              onClick={onPrevMonth}
              aria-label="Mes anterior"
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <input
              id={monthInputId}
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) {
                  onMonthChange(e.target.value);
                }
              }}
              className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <button
              type="button"
              onClick={onNextMonth}
              aria-label="Mes siguiente"
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors cursor-pointer shrink-0"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Buscador por cliente en todo el historial */}
        <form
          onSubmit={handleSearchFormSubmit}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col justify-center gap-2 min-w-0"
        >
          <label
            htmlFor={searchInputId}
            className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Buscar cliente (todo el historial)</span>
          </label>
          <div className="flex items-center gap-1.5 w-full min-w-0">
            <input
              id={searchInputId}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Nombre o apellido..."
              className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <button
              type="submit"
              className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-3 py-2 transition-colors cursor-pointer shrink-0"
            >
              Buscar
            </button>
            {(isSearchMode || searchQuery.trim().length > 0) && (
              <button
                type="button"
                onClick={onClearSearch}
                aria-label="Limpiar búsqueda"
                className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 p-2 text-slate-600 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Filtro por estado de entrega (BR-006) y actualización manual (FEAT-ENTREGAS-006 BR-007) */}
      <section className="bg-white border border-slate-200 rounded-xl p-3 sm:px-4 shadow-xs flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Estado de entrega</span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || loading}
            data-testid="vista-entregas-refresh"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Actualizar</span>
          </button>
        </div>
        <div
          role="group"
          aria-label="Filtrar por estado de entrega"
          data-testid="vista-entregas-status-filter"
          className="flex flex-wrap items-center gap-1.5"
        >
          {DELIVERY_FILTER_OPTIONS.map((option) => {
            const isActive = activeFilter === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={isActive}
                onClick={() => onStatusFilterChange?.(option)}
                className={`rounded-full px-3 py-1 text-xs font-semibold border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {option}
              </button>
            );
          })}
        </div>
      </section>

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
          Cargando ventas...
        </div>
      )}

      {!loading && !error && sales.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-1">
          <p className="text-base font-semibold text-slate-700">
            {isSearchMode ? 'No se encontraron ventas para ese cliente' : 'sin ventas en el mes'}
          </p>
          {!isSearchMode && (
            <p className="text-xs text-slate-500">
              {monthLabel} · Acumulado: {formatCurrency(0)}
            </p>
          )}
        </div>
      )}

      {!loading && !error && sales.length > 0 && filteredSales.length === 0 && (
        <div
          data-testid="vista-entregas-empty-filter"
          className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3"
        >
          <p className="text-base font-semibold text-slate-700">
            No hay ventas para el filtro &ldquo;{activeFilter}&rdquo;
          </p>
          <p className="text-xs text-slate-500">
            El acumulado del período ({formatCurrency(monthlyTotal)}) se mantiene sobre las {sales.length}{' '}
            {sales.length === 1 ? 'venta cargada' : 'ventas cargadas'}.
          </p>
          <button
            type="button"
            onClick={() => onStatusFilterChange?.('Todos')}
            className="inline-flex items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-4 py-2 transition-colors cursor-pointer"
          >
            Ver todas
          </button>
        </div>
      )}

      {!loading && !error && filteredSales.length > 0 && (
        <>
          {/* Vista móvil (< 768px): tarjetas apiladas */}
          <div className="md:hidden space-y-3" data-testid="vista-entregas-cards">
            {filteredSales.map((sale) => {
              const deliveryBadge = getVistaDeliveryBadge(sale);
              const fullName = formatCustomerFullName(sale.clienteNombre, sale.clienteApellido);
              const address = formatDeliveryAddress(sale);
              return (
                <article
                  key={sale.uid || sale.id}
                  className="w-full min-w-0 bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-semibold text-slate-500 break-words">
                        {sale.id} · {formatDate(sale.fecha)}
                      </p>
                      <h2 className="text-sm font-bold text-slate-900 break-words mt-0.5">{fullName}</h2>
                      {sale.clienteId && (
                        <p className="text-xs text-slate-500 font-mono break-words">{sale.clienteId}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-bold font-mono text-emerald-700">
                        {formatCurrency(sale.montoTotal)}
                      </p>
                      <span
                        className={`inline-block mt-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(deliveryBadge)}`}
                      >
                        {deliveryBadge.label}
                      </span>
                    </div>
                  </div>

                  {/* Datos del cliente */}
                  <div className="text-xs text-slate-700 space-y-1 break-words">
                    {sale.clienteDniCuit && (
                      <p>
                        <span className="font-semibold text-slate-500">DNI/CUIT:</span> {sale.clienteDniCuit}
                      </p>
                    )}
                    {sale.clienteTelefono && (
                      <p>
                        <span className="font-semibold text-slate-500">Teléfono:</span> {sale.clienteTelefono}
                      </p>
                    )}
                    {sale.clienteEmail && (
                      <p>
                        <span className="font-semibold text-slate-500">Email:</span> {sale.clienteEmail}
                      </p>
                    )}
                    <p>
                      <span className="font-semibold text-slate-500">Dirección:</span> {address}
                    </p>
                  </div>

                  {/* Productos */}
                  <div className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Package className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Productos</span>
                    </p>
                    <ul className="space-y-1 text-xs text-slate-800">
                      {(sale.productos ?? []).map((prod, idx) => (
                        <li key={prod.id || `${sale.id}-p-${idx}`} className="flex flex-wrap justify-between gap-1">
                          <span className="break-words min-w-0">
                            {prod.nombre}
                            {prod.sku ? ` (${prod.sku})` : ''} × {prod.cantidad}
                          </span>
                          <span className="font-mono font-medium text-slate-700 shrink-0">
                            {formatCurrency(prod.subtotal)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Pago, factura, envío y observaciones */}
                  <div className="grid grid-cols-1 gap-1.5 text-xs text-slate-700 break-words">
                    <p>
                      <span className="font-semibold text-slate-500">Pago:</span> {sale.metodoPago || '-'} ·{' '}
                      <span className="font-semibold text-slate-500">Canal:</span> {sale.canal || '-'}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-500">Factura:</span> {formatInvoiceSummary(sale)}
                    </p>
                    <p className="flex flex-wrap items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-slate-500">Envío:</span>
                      <span>{sale.metodoEnvio || '-'}</span>
                      {sale.numeroSeguimiento && (
                        <span className="font-mono text-slate-600">({sale.numeroSeguimiento})</span>
                      )}
                      {sale.estadoEnvio && <span className="text-slate-500">· {sale.estadoEnvio}</span>}
                    </p>
                    {sale.notas && (
                      <p>
                        <span className="font-semibold text-slate-500">Notas:</span> {sale.notas}
                      </p>
                    )}
                    {sale.observaciones && (
                      <p className="rounded-md bg-amber-50/70 border border-amber-100 px-2.5 py-1.5 text-slate-800">
                        <span className="font-semibold text-amber-900">Obs. entrega:</span> {sale.observaciones}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Vista escritorio (>= 768px): tabla solo lectura */}
          <div
            className="hidden md:block bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto"
            data-testid="vista-entregas-table"
          >
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px] tracking-wider">
                  <th className="py-3 px-3 font-semibold">Venta / Fecha</th>
                  <th className="py-3 px-3 font-semibold">Cliente y Dirección</th>
                  <th className="py-3 px-3 font-semibold">Productos</th>
                  <th className="py-3 px-3 font-semibold">Pago y Factura</th>
                  <th className="py-3 px-3 font-semibold">Envío</th>
                  <th className="py-3 px-3 font-semibold text-right">Total</th>
                  <th className="py-3 px-3 font-semibold">Entrega y Observaciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSales.map((sale) => {
                  const deliveryBadge = getVistaDeliveryBadge(sale);
                  const fullName = formatCustomerFullName(sale.clienteNombre, sale.clienteApellido);
                  const address = formatDeliveryAddress(sale);
                  return (
                    <tr key={sale.uid || sale.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">{sale.id}</div>
                        <div className="text-slate-500 mt-0.5">{formatDate(sale.fecha)}</div>
                        {sale.canal && <div className="text-[11px] text-slate-500 mt-0.5">{sale.canal}</div>}
                      </td>
                      <td className="py-3 px-3 max-w-[260px]">
                        <div className="font-semibold text-slate-900 break-words">{fullName}</div>
                        <div className="text-slate-600 space-y-0.5 mt-0.5 break-words">
                          {sale.clienteDniCuit && <div>DNI/CUIT: {sale.clienteDniCuit}</div>}
                          {sale.clienteTelefono && <div>Tel: {sale.clienteTelefono}</div>}
                          {sale.clienteEmail && <div>{sale.clienteEmail}</div>}
                          <div className="text-slate-500">{address}</div>
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-[260px]">
                        <ul className="space-y-1">
                          {(sale.productos ?? []).map((prod, idx) => (
                            <li key={prod.id || `${sale.id}-row-p-${idx}`} className="break-words">
                              <span className="font-medium text-slate-800">{prod.nombre}</span>
                              {prod.sku && <span className="text-slate-500"> ({prod.sku})</span>}{' '}
                              <span className="font-mono text-slate-600">×{prod.cantidad}</span>{' '}
                              <span className="font-mono text-slate-500">({formatCurrency(prod.subtotal)})</span>
                            </li>
                          ))}
                        </ul>
                        {sale.notas && <p className="text-slate-500 mt-1.5 break-words">Notas: {sale.notas}</p>}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{sale.metodoPago || '-'}</div>
                        <div className="text-slate-500 mt-0.5">{formatInvoiceSummary(sale)}</div>
                      </td>
                      <td className="py-3 px-3 max-w-[180px] break-words">
                        <div className="font-medium text-slate-800">{sale.metodoEnvio || '-'}</div>
                        {sale.numeroSeguimiento && (
                          <div className="font-mono text-slate-500 mt-0.5">{sale.numeroSeguimiento}</div>
                        )}
                        {sale.estadoEnvio && <div className="text-slate-500 mt-0.5">{sale.estadoEnvio}</div>}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono font-bold text-emerald-700">
                        {formatCurrency(sale.montoTotal)}
                      </td>
                      <td className="py-3 px-3 max-w-[240px]">
                        <span
                          className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getDeliveryBadgeClass(deliveryBadge)}`}
                        >
                          {deliveryBadge.label}
                        </span>
                        {sale.observaciones && (
                          <p className="text-slate-700 mt-1.5 break-words">{sale.observaciones}</p>
                        )}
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

export const VistaEntregasView: React.FC = () => {
  const [user, setUser] = useState<EntregasSessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthISO());
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchTerm, setActiveSearchTerm] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<DeliveryStatusFilter>('Todos');
  const [sales, setSales] = useState<Sale[]>([]);
  const [loadingSales, setLoadingSales] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);

  const isAuthorized = user !== null && canAccessRoute(user.rol, 'vista-entregas');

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

  const loadSales = useCallback(async (monthIso: string, searchTerm: string | null) => {
    setLoadingSales(true);
    setSalesError(null);
    try {
      const data = searchTerm ? await fetchVentasPorCliente(searchTerm) : await fetchVentasPorMes(monthIso);
      setSales(data);
    } catch (err) {
      if (err instanceof EntregasApiError && err.status === 401) {
        setUser(null);
        setSales([]);
        setLoginNotice('Tu sesión expiró. Iniciá sesión nuevamente.');
        return;
      }
      setSalesError(err instanceof Error ? err.message : 'Error al cargar las ventas.');
    } finally {
      setLoadingSales(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthorized) {
      setSales([]);
      return;
    }
    void loadSales(selectedMonth, activeSearchTerm);
  }, [isAuthorized, selectedMonth, activeSearchTerm, loadSales]);

  useEffect(() => {
    if (!isAuthorized || typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return;
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadSales(selectedMonth, activeSearchTerm);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isAuthorized, selectedMonth, activeSearchTerm, loadSales]);

  const handleLogin = async (usuario: string, password: string) => {
    const loggedUser = await loginServer(usuario, password);
    setLoginNotice(null);
    setSessionError(null);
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
    setActiveSearchTerm(null);
    setSearchQuery('');
    setStatusFilter('Todos');
    setSalesError(null);
    setLoginNotice(null);
  };

  const handleMonthChange = (monthIso: string) => {
    setActiveSearchTerm(null);
    setSearchQuery('');
    setSelectedMonth(monthIso);
  };

  const handlePrevMonth = () => {
    handleMonthChange(shiftMonthISO(selectedMonth, -1));
  };

  const handleNextMonth = () => {
    handleMonthChange(shiftMonthISO(selectedMonth, 1));
  };

  const handleSearchSubmit = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setActiveSearchTerm(null);
      return;
    }
    setActiveSearchTerm(trimmed);
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setActiveSearchTerm(null);
  };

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
        title="Administración de Ventas"
        subtitle="Iniciá sesión para consultar las ventas mensuales y el estado de entregas (solo lectura)."
        onLogin={handleLogin}
        notice={loginNotice}
        initialError={sessionError}
      />
    );
  }

  if (!isAuthorized) {
    return (
      <EntregasAccessDeniedView
        title="Administración de Ventas"
        user={user}
        allowedRoles={['ADMIN', 'OPERADOR']}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 text-slate-900">
      <EntregasHeader
        title="Administración de Ventas"
        subtitle="Vista de solo lectura"
        user={user}
        onLogout={handleLogout}
      />
      <VistaEntregasContent
        sales={sales}
        selectedMonth={selectedMonth}
        searchQuery={searchQuery}
        isSearchMode={activeSearchTerm !== null}
        loading={loadingSales}
        error={salesError}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        onMonthChange={handleMonthChange}
        onPrevMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
        onSearchQueryChange={setSearchQuery}
        onSearchSubmit={handleSearchSubmit}
        onClearSearch={handleClearSearch}
        onRefresh={() => void loadSales(selectedMonth, activeSearchTerm)}
        refreshing={loadingSales}
      />
    </div>
  );
};

export default VistaEntregasView;
