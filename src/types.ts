export type SaleChannel = string;

export type PaymentMethod = string;

export type ShippingMethod =
  'Retiro en Local' | 'Correo Argentino' | 'Andreani' | 'OCA' | 'Cadetería / Moto' | 'Mercado Envíos' | 'Otro' | string;

export type ShippingStatus =
  | 'Pendiente'
  | 'Pendiente de ingreso'
  | 'En camino'
  | 'Listo para retirar'
  | 'Entregado'
  | 'No entregado'
  | 'No Requiere'
  | 'Enviado'
  | string;

export type InvoiceType = 'Factura A' | 'Factura B' | 'Factura C' | 'Ticket' | 'Sin Factura';

export interface SaleProductItem {
  id: string;
  nombre: string;
  sku?: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  imagenUrl?: string;
  descuento?: number; // Porcentaje de descuento (0 a 100)
}

/** Situación de cobro de una venta. Siempre DERIVADA de `Sale.pagos` (FEAT-PAY-001). */
export type PaymentStatus = 'pagado' | 'parcial' | 'pendiente';

/**
 * Un pago recibido sobre una venta. Las ventas se cobran en partes, así que cada
 * entrega es un movimiento propio con fecha, medio y responsable.
 */
export interface SalePayment {
  id: string;
  /** Fecha del pago (ISO YYYY-MM-DD). */
  fecha: string;
  monto: number;
  medio: PaymentMethod;
  nota?: string;
  /** Momento exacto del alta del registro (ISO). */
  registradoEn: string;
  /** Usuario que registró el pago (BR-AUTH-004). */
  registradoPor?: string;
}

/** Un remito parcial emitido sobre una venta (FEAT-REMITOS-001). */
export interface SaleRemito {
  id: string;
  /** Correlativo global, formato R0001-NNNNNNNN. */
  numero: string;
  /** Fecha del remito (ISO YYYY-MM-DD). */
  fecha: string;
  items: { productoId: string; cantidad: number }[];
  nota?: string;
  creadoPor?: string;
  /** Momento exacto del alta (ISO). */
  creadoEn: string;
  /** Presente solo si el remito fue anulado (BR-005). */
  anulado?: { motivo: string; por: string; en: string };
}

export type DeliveryStatus = 'Pendiente' | 'Entregado' | 'Rechazado/Cancelado';

export interface Sale {
  /** Identificador interno único y no reutilizable que usa el servidor (FEAT-ENTREGAS-001). */
  uid?: string;
  id: string;
  fecha: string; // ISO String YYYY-MM-DD
  clienteId: string; // e.g. "CLI-1002"
  clienteNombre: string;
  clienteApellido?: string;
  clienteEmail?: string;
  clienteTelefono?: string;
  clienteDniCuit?: string;
  clienteDireccion?: string;
  clienteLocalidad?: string;
  clienteProvincia?: string;
  clienteCodigoPostal?: string;

  productos: SaleProductItem[];
  montoTotal: number;

  numeroFactura: string; // e.g. "FC-A-0001-00001234"
  tipoFactura?: InvoiceType;
  metodoPago: PaymentMethod;
  canal: SaleChannel;
  metodoEnvio: ShippingMethod;
  numeroSeguimiento?: string;
  estadoEnvio: ShippingStatus;

  envioDomicilioDiferente?: boolean;
  entregaDireccion?: string;
  entregaLocalidad?: string;
  entregaProvincia?: string;
  entregaCodigoPostal?: string;
  entregaCoordenadas?: {
    lat: number;
    lng: number;
  };

  notas?: string;
  /** Entrega (FEAT-ENTREGAS-001): en el servidor solo la modifica PATCH /api/reparto/ventas/:uid. */
  estadoEntrega?: DeliveryStatus;
  observaciones?: string;
  /** Campos técnicos internos (también `entregaPor`): no son una fecha de entrega visible. */
  entregaActualizadaEn?: string;
  entregaPor?: string;
  /** Lápida: la venta se conserva en el servidor pero no aparece en consultas. */
  deleted?: boolean;
  creadoEn: string;
  andreaniStatus?: string;
  andreaniLastCheck?: string;
  /**
   * Libro de pagos de la venta (FEAT-PAY-001).
   *
   * IMPORTANTE: la diferencia entre `undefined` y `[]` es semántica.
   * - `undefined` ⇒ venta anterior al módulo de pagos ⇒ se considera PAGADA.
   * - `[]`        ⇒ venta nueva sin cobros ⇒ PENDIENTE.
   * Por eso una venta nueva siempre debe persistirse con `pagos: []`.
   */
  pagos?: SalePayment[];
  /** Remitos parciales (FEAT-REMITOS-001). `undefined` o vacío ⇒ entrega única, fuera del aviso. */
  remitos?: SaleRemito[];
  /** Estado de envío previo al cierre automático por entrega completa (BR-007). */
  estadoEnvioPrevio?: string;
}

export interface Customer {
  id?: string;
  clienteId: string;
  nombre: string;
  apellido: string;
  razonSocialNombre?: string;
  email?: string;
  telefono?: string;
  dniCuit?: string;
  direccion?: string;
  localidad?: string;
  provincia?: string;
  codigoPostal?: string;
  canalHabitual?: string;
  origen?: 'Manual' | 'WooCommerce';
  totalCompras?: number;
  cantidadPedidos?: number;
  ultimaCompra?: string;
}

export interface CatalogProduct {
  id: string;
  sku: string;
  nombre: string;
  precio: number;
  stock: number;
  categoria?: string;
  origen: 'Manual' | 'WooCommerce';
  imagenUrl?: string;
  estadoWoo?: string;
}

export interface WooCommerceConfig {
  url: string;
  consumerKey: string;
  consumerSecret: string;
  autoSync: boolean;
  syncIntervalHours?: number; // Automatic sync frequency in hours (e.g. 1, 2, 4, 6, 12, 24)
  ultimoSync?: string;
  conectado: boolean;
}

export interface ColumnMapping {
  fecha: string;
  clienteId: string;
  clienteNombre: string;
  clienteApellido: string;
  productoNombre: string;
  montoTotal: string;
  numeroFactura: string;
  metodoPago: string;
  canal: string;
  metodoEnvio: string;
  numeroSeguimiento: string;
}

export interface DateFilterRange {
  startDate: string;
  endDate: string;
  preset: 'este_mes' | 'mes_anterior' | 'ultimos_30' | 'este_ano' | 'todos' | 'personalizado';
}

export interface BudgetItem {
  id: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  descuentoPorcentaje: number;
  subtotal: number;
  imagenUrl?: string;
}

export interface Budget {
  id: string;
  numeroPresupuesto: string; // e.g. "P0001-00000311"
  puntoVenta: string; // "0001"
  comprobanteNumero: string; // "00000311"
  fechaEmision: string; // ISO date YYYY-MM-DD

  // Customer info
  esClienteAgendado: boolean;
  clienteId?: string;
  razonSocialNombre: string; // Nombre y Apellido o Razón Social
  apellido?: string;
  dniCuit: string;
  domicilio: string;
  telefono: string;
  email?: string;
  codigoPostal: string;
  condicionFiscal: string; // e.g. "CONSUMIDOR FINAL", "RESPONSABLE INSCRIPTO", "MONOTRIBUTO"
  condicionVenta: string; // e.g. "CONTADO", "TRANSFERENCIA", "30 DÍAS"

  items: BudgetItem[];

  subtotal: number;
  descuentoTotal: number;
  percepciones: number;
  importeTotal: number;

  observaciones?: string;
  estado: 'Pendiente' | 'Aprobado' | 'Convertido' | 'Rechazado';
  ventaConvertidaId?: string;
  creadoEn: string;
}

export type UserRole = 'ADMIN' | 'OPERADOR' | 'REPARTO';

export type AuthMode = 'hibrido_pin_o_password' | 'solo_password' | 'solo_pin';

export interface AppUser {
  id: string;
  username: string;
  nombre: string;
  rol: UserRole;
  avatarId?: string; // ID del avatar precargado (catálogo offline userAvatars)
  passwordHash: string;
  pinHash?: string; // Hash para PIN rápido personal opcional
  activo: boolean;
  creadoEn: string;
  ultimoAcceso?: string;
  mustChangeCredentials?: boolean;
}

export type PermissionLevel = 'none' | 'read' | 'full';

export type ToolResourceId =
  | 'ventas'
  | 'presupuestos'
  | 'clientes'
  | 'catalogo'
  | 'encargos'
  | 'estadisticas'
  | 'configuracion'
  | 'seguridad'
  | 'backups'
  | 'logs'
  | string;

export type ResourcePermissionMap = Record<string, PermissionLevel>;

export interface RolePermissions {
  OPERADOR: ResourcePermissionMap;
  ADMIN?: ResourcePermissionMap;
  [roleName: string]: ResourcePermissionMap | undefined;
}

export interface SecurityPolicyConfig {
  seguridadHabilitada: boolean;
  modoAutenticacion: AuthMode;
  tiempoInactividadMinutos: number;
  modoProduccionVPS: boolean;
  bloquearSincronizacionWooCommerce: boolean;
  bloquearBorradoLogs: boolean;
}

export interface SecurityConfig extends SecurityPolicyConfig {
  pinAcceso?: string; // Legacy fallback: ya NO otorga acceso (ver AuthModal). Solo se conserva por compatibilidad con backups.
}

export interface BackupConfig {
  autoBackup: boolean;
  periodicity: 'startup' | 'daily' | 'weekly' | 'ops_20' | 'ops_50';
  lastBackupDate?: string;
  lastBackupFilename?: string;
}

export interface CompanyConfig {
  nombre: string;
  subtitulo?: string;
  logoUrl?: string;
  mostrarLogo?: boolean;
  domicilio: string;
  telefono: string;
  email: string;
  cuit: string;
  iibb: string;
  condicionIva: string;
  inicioActividades?: string;
  puntoVentaVenta?: string;
  puntoVentaPresupuesto?: string;
}

export interface GoogleMapsUsage {
  month: string; // 'YYYY-MM'
  count: number;
  lastRequestTimestamp?: string;
}

export interface AppConfig {
  canales: string[];
  metodosPago: string[];
  metodosEnvio?: string[];
  estadosEnvio?: string[];
  ultimoNumeroPresupuesto: number; // e.g. 311 for P0001-00000311
  puntoVentaPresupuesto: string; // e.g. "0001"
  /** Último número de remito emitido (contador global, FEAT-REMITOS-001). */
  ultimoNumeroRemito?: number;
  empresa?: CompanyConfig;
  seguridad?: SecurityConfig;
  backup?: BackupConfig;
  andreaniHash?: string;
  googleMapsApiKey?: string;
  googleMapsMonthlyLimit?: number; // Límite mensual (ej: 2500, 0 o undefined = ilimitado)
  googleMapsUsage?: GoogleMapsUsage;
}

export type EncargoTipo = 'repuesto' | 'producto';

export type EncargoEstado = 'pendiente_compra' | 'pedido_proveedor' | 'recibido' | 'entregado' | 'cancelado';

export interface EncargoItem {
  id: string;
  tipo: EncargoTipo;
  productoNombre: string;
  productoDescripcion?: string;
  cantidad: number;
  precioEstimado?: number;
  seña?: number;
  clienteTipo: 'agendado' | 'prospecto';
  clienteId?: string;
  clienteNombre: string;
  clienteTelefono?: string;
  clienteEmail?: string;
  clienteDniCuit?: string;
  clienteLocalidad?: string;
  proveedorSugerido?: string;
  notas?: string;
  estado: EncargoEstado;
  fechaRegistro: string;
  fechaEstimadaLlegada?: string;
  fechaCompletado?: string;
  convertidoEnCatalogo?: boolean;
  convertidoEnVenta?: boolean;
  ventaIdCreada?: string;
  presupuestoIdCreado?: string;
}
