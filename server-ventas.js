/**
 * SalesHub - Ventas en el servidor, acceso por sesión y roles (FEAT-ENTREGAS-001).
 *
 * Lo monta `api-handlers.js`, así que lo comparten `server.js` y el dev server de Vite.
 * El directorio de datos es inyectable para poder probarlo sin tocar `data/`.
 *
 * Archivos en `dataDir`:
 *   usuarios.json     [{ usuario, rol, salt, hash }]  (scripts/crear-usuario.mjs)
 *   ventas.json       [venta]  (las eliminadas quedan con `deleted: true`)
 *   ventas.sana.json  última copia sana de ventas.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const COOKIE_SESION = 'sh_session';
export const DURACION_SESION_MS = 12 * 60 * 60 * 1000;
export const MAX_CUERPO_BYTES = 10 * 1024 * 1024;
export const MAX_CUERPO_LOGIN_BYTES = 4 * 1024;
export const MAX_USUARIO_CARACTERES = 256;
/** Tope de entradas del contador de fallos de login (AF-01). */
const CUBETAS_INTENTOS = 65_536;
export const ROLES = ['ADMIN', 'OPERADOR', 'REPARTO'];
export const ESTADOS_ENTREGA = ['Pendiente', 'Entregado', 'Rechazado/Cancelado'];
const MAX_OBSERVACIONES = 1000;
const CAMPOS_ENTREGA = ['estadoEntrega', 'observaciones', 'entregaActualizadaEn', 'entregaPor'];
const ROLES_VENTAS = ['OPERADOR', 'ADMIN'];
const ROLES_REPARTO = ['REPARTO', 'ADMIN'];

/** Lo único de una venta que ve el reparto (BR-004): sin precios, descuento, total, pagos ni saldo. */
const CAMPOS_REPARTO = [
  'uid',
  'id',
  'fecha',
  'clienteId',
  'clienteNombre',
  'clienteApellido',
  'clienteEmail',
  'clienteTelefono',
  'clienteDniCuit',
  'clienteDireccion',
  'clienteLocalidad',
  'clienteProvincia',
  'clienteCodigoPostal',
  'metodoEnvio',
  'numeroSeguimiento',
  'estadoEnvio',
  'envioDomicilioDiferente',
  'entregaDireccion',
  'entregaLocalidad',
  'entregaProvincia',
  'entregaCodigoPostal',
  'entregaCoordenadas',
  'notas',
  'metodoPago',
  'numeroFactura',
  'tipoFactura',
  ...CAMPOS_ENTREGA,
];
const CAMPOS_PRODUCTO_REPARTO = ['id', 'nombre', 'sku', 'cantidad'];

class ErrorHttp extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Contraseñas, PIN y red local
// ---------------------------------------------------------------------------

const REGEX_PIN = /^\d{4,6}$/;

export function crearCredencial(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

export function crearCredencialPin(pin, pinSalt = crypto.randomBytes(16).toString('hex')) {
  return { pinSalt, pinHash: crypto.scryptSync(pin, pinSalt, 64).toString('hex') };
}

function credencialValida(password, usuario) {
  // Con un usuario inexistente se calcula igual, para no delatarlo por el tiempo de respuesta.
  const { hash } = crearCredencial(password, typeof usuario?.salt === 'string' ? usuario.salt : 'sin-usuario');
  const esperado = Buffer.from(typeof usuario?.hash === 'string' ? usuario.hash : '', 'hex');
  const obtenido = Buffer.from(hash, 'hex');
  return esperado.length === obtenido.length && crypto.timingSafeEqual(esperado, obtenido);
}

function pinValido(pin, usuario) {
  const tienePin =
    typeof usuario?.pinSalt === 'string' &&
    usuario.pinSalt.length > 0 &&
    typeof usuario?.pinHash === 'string' &&
    usuario.pinHash.length > 0;
  // Se calcula scrypt incluso si falta el usuario o no tiene PIN para evitar timing leaks.
  const { pinHash } = crearCredencialPin(pin, tienePin ? usuario.pinSalt : 'sin-pin-usuario');
  if (!tienePin) return false;
  const esperado = Buffer.from(usuario.pinHash, 'hex');
  const obtenido = Buffer.from(pinHash, 'hex');
  return esperado.length === obtenido.length && crypto.timingSafeEqual(esperado, obtenido);
}

function normalizarIp(rawIp) {
  if (typeof rawIp !== 'string') return '';
  let ip = rawIp.trim().toLowerCase();
  if (!ip) return '';
  const idxZona = ip.indexOf('%');
  if (idxZona >= 0) ip = ip.slice(0, idxZona);
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function esIpRedLocal(rawIp) {
  const ip = normalizarIp(rawIp);
  if (!ip) return false;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (ipv4) {
    const octetos = ipv4.slice(1).map((parte) => {
      if (parte.length > 1 && parte.startsWith('0')) return Number.NaN;
      return Number(parte);
    });
    if (octetos.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b] = octetos;
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    return false;
  }

  if (!ip.includes(':') || !/^[0-9a-f:]+$/.test(ip)) return false;
  if (ip === '::1' || ip === '0:0:0:0:0:0:0:1' || ip === '0000:0000:0000:0000:0000:0000:0000:0001') {
    return true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true; // fc00::/7 ULA
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // fe80::/10 link-local
  return false;
}

/**
 * Determina si una petición proviene de loopback o de una red LAN privada (FEAT-AUTH-003 BR-003).
 * Fail-closed: si falta IP o `x-forwarded-for` contiene una IP pública/inválida, devuelve `false`.
 */
export function esOrigenRedLocal(req) {
  const xffRaw = req?.headers?.['x-forwarded-for'];
  const remoteRaw = req?.socket?.remoteAddress;
  const tieneXff = xffRaw !== undefined && xffRaw !== null;
  const tieneRemote = typeof remoteRaw === 'string' && remoteRaw.trim() !== '';

  if (tieneXff) {
    const cadena = Array.isArray(xffRaw) ? String(xffRaw[0] ?? '') : String(xffRaw);
    const primerSalto = cadena.split(',')[0].trim();
    if (!esIpRedLocal(primerSalto)) return false;
    if (tieneRemote && !esIpRedLocal(remoteRaw)) return false;
    return true;
  }

  if (!tieneRemote) return false;
  return esIpRedLocal(remoteRaw);
}

function tieneCaracteresDeControl(texto) {
  for (let i = 0; i < texto.length; i++) {
    const code = texto.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** Duración del bloqueo según la cantidad de fallos acumulados (AF-01). */
function duracionBloqueoMs(fallos) {
  if (fallos >= 7) return 60_000;
  if (fallos >= 5) return 30_000;
  if (fallos >= 3) return 5_000;
  return 0;
}

// ---------------------------------------------------------------------------
// Funciones puras sobre ventas
// ---------------------------------------------------------------------------

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const tieneUid = (v) => esObjeto(v) && typeof v.uid === 'string' && v.uid.trim() !== '';

const normalizar = (texto) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const METODO_PLANTA_ANDREANI = 'transporte propio a planta andreani';
const METODOS_REPARTO = new Set(['transporte propio', METODO_PLANTA_ANDREANI]);
const MS_POR_DIA = 24 * 60 * 60 * 1000;

const normalizarClave = (texto) => normalizar(texto).replace(/\s+/g, ' ').trim();

const esMetodoReparto = (metodoEnvio) => METODOS_REPARTO.has(normalizarClave(metodoEnvio));

function estadoEnvioEsPendiente(estadoEnvio, metodoEnvio) {
  if (estadoEnvio === undefined || estadoEnvio === null || String(estadoEnvio).trim() === '') {
    return true;
  }
  const estado = normalizarClave(estadoEnvio);
  if (estado === 'pendiente') {
    return true;
  }
  return normalizarClave(metodoEnvio) === METODO_PLANTA_ANDREANI && estado === 'pendiente de ingreso';
}

const requiereRepartoPropio = (venta) =>
  esMetodoReparto(venta?.metodoEnvio) && estadoEnvioEsPendiente(venta?.estadoEnvio, venta?.metodoEnvio);

function normalizarEntregaParaLectura(venta) {
  if (venta.entregaActualizadaEn) return venta;
  if (!requiereRepartoPropio(venta)) {
    const copia = { ...venta };
    delete copia.estadoEntrega;
    return copia;
  }
  return venta.estadoEntrega === undefined ? { ...venta, estadoEntrega: 'Pendiente' } : venta;
}

const formatoDiaBuenosAires = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function diaBuenosAires(valor) {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '' : formatoDiaBuenosAires.format(fecha);
}

/** Upsert de una venta recibida por sync (FEAT-ENTREGAS-001 BR-001/BR-002/AF-05, FEAT-ENTREGAS-005 BR-001..BR-003). */
function combinarVenta(guardada, recibida) {
  if (recibida.deleted === true) {
    return { ...(guardada ?? {}), uid: recibida.uid, deleted: true };
  }
  const venta = { ...recibida };
  delete venta.deleted;
  for (const campo of CAMPOS_ENTREGA) {
    delete venta[campo];
  }
  if (guardada?.entregaActualizadaEn) {
    for (const campo of CAMPOS_ENTREGA) {
      if (guardada[campo] !== undefined) venta[campo] = guardada[campo];
    }
  } else if (requiereRepartoPropio(venta)) {
    venta.estadoEntrega = 'Pendiente';
  }
  // Los datos de una venta eliminada se guardan, pero el sync no la revive (BR-004).
  if (guardada?.deleted) venta.deleted = true;
  return venta;
}

const elegir = (origen, campos) =>
  Object.fromEntries(campos.filter((c) => origen?.[c] !== undefined).map((c) => [c, origen[c]]));

function vistaReparto(venta) {
  const productos = Array.isArray(venta.productos) ? venta.productos : [];
  const proyectada = {
    ...elegir(venta, CAMPOS_REPARTO),
    productos: productos.map((p) => elegir(p, CAMPOS_PRODUCTO_REPARTO)),
  };
  if (proyectada.estadoEntrega === undefined && requiereRepartoPropio(venta)) {
    proyectada.estadoEntrega = 'Pendiente';
  }
  return proyectada;
}

function utcDia(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return Number.NaN;
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function parsearDiasReparto(params) {
  const valores = params.getAll('dias');
  if (valores.length === 0) return 1;
  if (valores.length > 1) {
    throw new ErrorHttp(400, 'Parámetro dias inválido: indicá un entero entre 1 y 365 o "todos"');
  }
  const crudo = String(valores[0] ?? '')
    .trim()
    .toLowerCase();
  if (crudo === 'todos') return 'todos';
  if (/^\d+$/.test(crudo)) {
    const dias = Number.parseInt(crudo, 10);
    if (dias >= 1 && dias <= 365) return dias;
  }
  throw new ErrorHttp(400, 'Parámetro dias inválido: indicá un entero entre 1 y 365 o "todos"');
}

function dentroDeVentanaDias(fechaYmd, hoyYmd, dias) {
  if (!fechaYmd) return false;
  if (dias === 'todos') return true;
  const hoyUtc = utcDia(hoyYmd);
  const fechaUtc = utcDia(fechaYmd);
  if (Number.isNaN(hoyUtc) || Number.isNaN(fechaUtc)) return false;
  const diffDias = Math.round((hoyUtc - fechaUtc) / MS_POR_DIA);
  return diffDias >= 0 && diffDias < dias;
}

function enListaReparto(venta, hoy, dias = 1) {
  if (venta.deleted || !esMetodoReparto(venta.metodoEnvio)) return false;
  if (venta.entregaActualizadaEn) {
    if (venta.estadoEntrega === 'Pendiente') return true;
    return dentroDeVentanaDias(diaBuenosAires(venta.entregaActualizadaEn), hoy, dias);
  }
  return requiereRepartoPropio(venta);
}

/** Devuelve el predicado de la consulta, o lanza 400 si no hay exactamente un parámetro válido. */
function filtroConsulta(params) {
  const meses = params.getAll('mes');
  const clientes = params.getAll('cliente');
  if (meses.length + clientes.length === 1) {
    if (meses.length === 1 && /^\d{4}-(0[1-9]|1[0-2])$/.test(meses[0])) {
      return (v) => String(v.fecha ?? '').startsWith(`${meses[0]}-`);
    }
    const palabras = normalizar(clientes[0]).split(/\s+/).filter(Boolean);
    if (palabras.length > 0) {
      return (v) => {
        const nombre = normalizar(`${v.clienteNombre ?? ''} ${v.clienteApellido ?? ''}`);
        return palabras.every((p) => nombre.includes(p));
      };
    }
  }
  throw new ErrorHttp(400, 'Indicá un solo parámetro válido: mes=AAAA-MM o cliente=texto');
}

// ---------------------------------------------------------------------------
// Persistencia
// ---------------------------------------------------------------------------

/** Lee una lista de ventas. `null` = no existe; `undefined` = dañado. */
async function leerLista(archivo) {
  let texto;
  try {
    texto = await fs.promises.readFile(archivo, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err; // un error de lectura no significa que el archivo esté dañado
  }
  try {
    const datos = JSON.parse(texto);
    return Array.isArray(datos) && datos.every(tieneUid) ? datos : undefined;
  } catch {
    return undefined;
  }
}

async function escribirAtomico(archivo, datos, opciones = {}) {
  await fs.promises.mkdir(path.dirname(archivo), { recursive: true });
  const temporal = `${archivo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const contenido = JSON.stringify(datos, null, 2);
  if (opciones.mode !== undefined) {
    await fs.promises.writeFile(temporal, contenido, { encoding: 'utf-8', mode: opciones.mode });
    await fs.promises.chmod(temporal, opciones.mode).catch(() => {});
  } else {
    await fs.promises.writeFile(temporal, contenido, 'utf-8');
  }
  for (let intento = 1; ; intento++) {
    try {
      await fs.promises.rename(temporal, archivo);
      return;
    } catch (err) {
      // En Windows el rename puede fallar un instante si otro proceso tiene el archivo abierto.
      if (intento >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 20 * intento));
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function responder(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function leerCuerpo(req, maxBytes = MAX_CUERPO_BYTES) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let bytes = 0;
    req.on('data', (parte) => {
      const buffer = Buffer.from(parte);
      bytes += buffer.length;
      // Pasado el límite se sigue consumiendo (para poder responder) sin acumular.
      if (bytes <= maxBytes) partes.push(buffer);
      else partes.length = 0;
    });
    req.on('end', () => {
      if (bytes > maxBytes) {
        reject(new ErrorHttp(413, 'El cuerpo supera el tamaño máximo permitido'));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(partes).toString('utf-8')));
      } catch {
        reject(new ErrorHttp(400, 'JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function tokenDeCookie(req) {
  for (const parte of String(req.headers?.cookie ?? '').split(';')) {
    const [nombre, ...valor] = parte.trim().split('=');
    if (nombre === COOKIE_SESION) return valor.join('=');
  }
  return '';
}

function cookieSesion(req, token, maxAgeSegundos) {
  const https = Boolean(req.socket?.encrypted) || req.headers?.['x-forwarded-proto'] === 'https';
  return `${COOKIE_SESION}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSegundos}${https ? '; Secure' : ''}`;
}

export function esRutaVentas(pathname) {
  return ['/api/auth/', '/api/ventas', '/api/reparto'].some((prefijo) => pathname.startsWith(prefijo));
}

// ---------------------------------------------------------------------------
// Servicio
// ---------------------------------------------------------------------------

/**
 * @param {{ dataDir: string, now?: () => number, cubetasIntentos?: number }} opciones
 *   `now` permite controlar el reloj en tests y `cubetasIntentos`, el tope del contador de fallos.
 */
export function createVentasService({ dataDir, now = Date.now, cubetasIntentos = CUBETAS_INTENTOS }) {
  const archivoVentas = path.join(dataDir, 'ventas.json');
  const archivoSana = path.join(dataDir, 'ventas.sana.json');
  const archivoUsuarios = path.join(dataDir, 'usuarios.json');

  /** token -> { usuario, rol, expira }. En memoria: reiniciar el servidor cierra las sesiones. */
  const sesiones = new Map();
  /**
   * cubeta del usuario -> { fallos, bloqueadoHasta }. La cantidad de cubetas es fija: inundar con
   * nombres distintos no agota la memoria ni desaloja un bloqueo (a lo sumo suma fallos a otro
   * nombre de la misma cubeta). Exista o no el usuario, se trata igual.
   */
  const intentos = new Map();
  // Secreto por proceso: desde afuera no se puede elegir un nombre que comparta cubeta con otro.
  const secretoIntentos = crypto.randomBytes(32);
  const cubetaDe = (usuario) =>
    crypto.createHmac('sha256', secretoIntentos).update(usuario).digest().readUInt32BE(0) % cubetasIntentos;

  let cola = Promise.resolve();
  /** Serializa el acceso a ventas.json (BR-007). */
  function encolar(tarea) {
    const resultado = cola.then(tarea);
    cola = resultado.catch(() => {});
    return resultado;
  }

  let colaUsuarios = Promise.resolve();
  /** Serializa la escritura atómica de usuarios.json (FEAT-AUTH-003 BR-006). */
  function encolarUsuarios(tarea) {
    const resultado = colaUsuarios.then(tarea);
    colaUsuarios = resultado.catch(() => {});
    return resultado;
  }

  /** Solo dentro de la cola. Recupera el archivo si está dañado (AF-02). */
  async function cargarVentas() {
    const actual = await leerLista(archivoVentas);
    if (actual) return actual;

    const sana = (await leerLista(archivoSana)) || [];
    if (actual === undefined) {
      const marca = new Date(now()).toISOString().replace(/[:.]/g, '-');
      await fs.promises.rename(archivoVentas, path.join(dataDir, `ventas.danado-${marca}.json`));
      console.warn('[ventas] ventas.json dañado: se respaldó y se restaura la última copia sana');
    }
    if (actual === undefined || sana.length > 0) await escribirAtomico(archivoVentas, sana);
    return sana;
  }

  /** Solo dentro de la cola. */
  async function guardarVentas(ventas) {
    await escribirAtomico(archivoVentas, ventas);
    try {
      await escribirAtomico(archivoSana, ventas);
    } catch (err) {
      // El cambio ya quedó guardado: no se informa como fallido.
      console.warn('[ventas] No se pudo actualizar la copia sana:', err.message);
    }
  }

  const leerVentas = () => encolar(cargarVentas);

  function sincronizar(recibidas) {
    return encolar(async () => {
      const porUid = new Map((await cargarVentas()).map((v) => [v.uid, v]));
      for (const venta of recibidas) porUid.set(venta.uid, combinarVenta(porUid.get(venta.uid), venta));
      await guardarVentas([...porUid.values()]);
    });
  }

  /** Única vía que revive ventas: quedan eliminadas exactamente las que no están en `uids` (BR-004). */
  function restaurar(uids) {
    return encolar(async () => {
      const presentes = new Set(uids);
      const ventas = (await cargarVentas()).map((guardada) => {
        const venta = { ...guardada };
        if (presentes.has(venta.uid)) delete venta.deleted;
        else venta.deleted = true;
        return venta;
      });
      await guardarVentas(ventas);
    });
  }

  function registrarEntrega(uid, cambios, usuario) {
    return encolar(async () => {
      const ventas = await cargarVentas();
      const indice = ventas.findIndex((v) => v.uid === uid);
      if (indice < 0 || ventas[indice].deleted) throw new ErrorHttp(404, 'Venta no encontrada');

      if (!esObjeto(cambios)) throw new ErrorHttp(400, 'Cuerpo inválido');
      const permitidos = elegir(cambios, ['estadoEntrega', 'observaciones']);
      if (Object.keys(permitidos).length === 0) {
        throw new ErrorHttp(400, 'Indicá estadoEntrega u observaciones');
      }
      if ('estadoEntrega' in permitidos && !ESTADOS_ENTREGA.includes(permitidos.estadoEntrega)) {
        throw new ErrorHttp(400, 'estadoEntrega inválido');
      }
      if ('observaciones' in permitidos) {
        const obs = permitidos.observaciones;
        if (typeof obs !== 'string' || obs.length > MAX_OBSERVACIONES) {
          throw new ErrorHttp(400, 'observaciones debe ser un texto de hasta 1000 caracteres');
        }
      }
      const resultado = { ...ventas[indice], ...permitidos };
      if (resultado.estadoEntrega === 'Rechazado/Cancelado' && !String(resultado.observaciones ?? '').trim()) {
        throw new ErrorHttp(400, 'Rechazado/Cancelado exige una observación');
      }
      resultado.entregaActualizadaEn = new Date(now()).toISOString();
      resultado.entregaPor = usuario;

      ventas[indice] = resultado;
      await guardarVentas(ventas);
      return resultado;
    });
  }

  /** Copia ventas.json y usuarios.json a `destino` (carpeta del servidor, sin ruta HTTP). */
  function copiarDatos(destino) {
    return encolar(async () => {
      for (const origen of [archivoVentas, archivoUsuarios]) {
        if (!fs.existsSync(origen)) continue;
        await fs.promises.mkdir(destino, { recursive: true });
        await fs.promises.copyFile(origen, path.join(destino, path.basename(origen)));
      }
    });
  }

  function buscarUsuario(nombre) {
    try {
      const usuarios = JSON.parse(fs.readFileSync(archivoUsuarios, 'utf-8'));
      return Array.isArray(usuarios) ? usuarios.find((u) => u.usuario === nombre && ROLES.includes(u.rol)) : undefined;
    } catch {
      return undefined; // ausente o corrupto: 401 (BR-005)
    }
  }

  async function leerUsuariosArchivo() {
    let texto;
    try {
      texto = await fs.promises.readFile(archivoUsuarios, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    let parsed;
    try {
      parsed = JSON.parse(texto);
    } catch {
      throw new ErrorHttp(500, 'Archivo de usuarios corrupto');
    }
    if (!Array.isArray(parsed)) {
      throw new ErrorHttp(500, 'Archivo de usuarios corrupto');
    }
    return parsed;
  }

  async function guardarUsuariosArchivo(usuarios) {
    await escribirAtomico(archivoUsuarios, usuarios, { mode: 0o600 });
  }

  function revocarSesionesDe(nombreUsuario) {
    for (const [token, s] of sesiones) {
      if (s.usuario === nombreUsuario) sesiones.delete(token);
    }
  }

  async function upsertUsuario(req, res, nombreObjetivo, sesion) {
    const cuerpo = await leerCuerpo(req, MAX_CUERPO_LOGIN_BYTES);
    if (!esObjeto(cuerpo)) {
      throw new ErrorHttp(400, 'Cuerpo inválido');
    }
    const rol = cuerpo.rol;
    if (typeof rol !== 'string' || !ROLES.includes(rol)) {
      throw new ErrorHttp(400, `Rol inválido. Valores permitidos: ${ROLES.join(', ')}`);
    }
    if (cuerpo.password !== undefined && typeof cuerpo.password !== 'string') {
      throw new ErrorHttp(400, 'La contraseña debe ser un texto');
    }
    if (cuerpo.pin !== undefined && cuerpo.pin !== null && typeof cuerpo.pin !== 'string') {
      throw new ErrorHttp(400, 'El PIN debe ser un texto de 4 a 6 dígitos');
    }

    const password = typeof cuerpo.password === 'string' ? cuerpo.password : '';
    const clearPin = cuerpo.clearPin === true || cuerpo.pin === '';
    const pin = !clearPin && typeof cuerpo.pin === 'string' ? cuerpo.pin.trim() : '';

    if (pin.length > 0 && !REGEX_PIN.test(pin)) {
      throw new ErrorHttp(400, 'El PIN debe contener entre 4 y 6 dígitos numéricos');
    }

    const resultado = await encolarUsuarios(async () => {
      const usuarios = await leerUsuariosArchivo();
      const idx = usuarios.findIndex((u) => u.usuario === nombreObjetivo);

      if (idx === -1) {
        if (!password) {
          throw new ErrorHttp(400, 'La contraseña es obligatoria para crear un usuario');
        }
        const nuevo = {
          usuario: nombreObjetivo,
          rol,
          ...crearCredencial(password),
          ...(pin ? crearCredencialPin(pin) : {}),
        };
        usuarios.push(nuevo);
        await guardarUsuariosArchivo(usuarios);
        return {
          status: 201,
          payload: {
            usuario: nuevo.usuario,
            rol: nuevo.rol,
            hasPin: Boolean(nuevo.pinSalt && nuevo.pinHash),
            created: true,
          },
        };
      }

      const actual = usuarios[idx];
      if (actual.rol === 'ADMIN' && rol !== 'ADMIN') {
        if (actual.usuario === sesion.usuario) {
          throw new ErrorHttp(400, 'No podés degradar tu propio rol de administrador');
        }
        const otrosAdmins = usuarios.filter((u, i) => i !== idx && u.rol === 'ADMIN');
        if (otrosAdmins.length === 0) {
          throw new ErrorHttp(400, 'No se puede degradar al último administrador del servidor');
        }
      }

      const actualizado = { ...actual, rol };
      if (password) {
        Object.assign(actualizado, crearCredencial(password));
      }
      if (clearPin) {
        delete actualizado.pinSalt;
        delete actualizado.pinHash;
      } else if (pin) {
        Object.assign(actualizado, crearCredencialPin(pin));
      }

      usuarios[idx] = actualizado;
      await guardarUsuariosArchivo(usuarios);
      if (actual.rol !== actualizado.rol) {
        revocarSesionesDe(actualizado.usuario);
      }

      return {
        status: 200,
        payload: {
          usuario: actualizado.usuario,
          rol: actualizado.rol,
          hasPin: Boolean(actualizado.pinSalt && actualizado.pinHash),
          created: false,
        },
      };
    });

    return responder(res, resultado.status, resultado.payload);
  }

  async function eliminarUsuario(res, nombreObjetivo, sesion) {
    if (nombreObjetivo === sesion.usuario) {
      throw new ErrorHttp(400, 'No podés eliminar tu propio usuario en sesión');
    }

    await encolarUsuarios(async () => {
      const usuarios = await leerUsuariosArchivo();
      const idx = usuarios.findIndex((u) => u.usuario === nombreObjetivo);
      if (idx === -1) {
        throw new ErrorHttp(404, 'Usuario no encontrado');
      }
      if (usuarios[idx].rol === 'ADMIN') {
        const otrosAdmins = usuarios.filter((u, i) => i !== idx && u.rol === 'ADMIN');
        if (otrosAdmins.length === 0) {
          throw new ErrorHttp(400, 'No se puede eliminar al último administrador del servidor');
        }
      }
      usuarios.splice(idx, 1);
      await guardarUsuariosArchivo(usuarios);
      revocarSesionesDe(nombreObjetivo);
    });

    return responder(res, 200, { deleted: true, usuario: nombreObjetivo });
  }

  function sesionDe(req) {
    const token = tokenDeCookie(req);
    const sesion = sesiones.get(token);
    if (!sesion) return null;
    if (now() >= sesion.expira) {
      sesiones.delete(token);
      return null;
    }
    return sesion;
  }

  /**
   * Valida sesión y rol para otras rutas del servidor (FEAT-ENTREGAS-004).
   * @param {import('node:http').IncomingMessage} req
   * @param {string[]} [rolesPermitidos]
   */
  function verificarAcceso(req, rolesPermitidos) {
    const sesion = sesionDe(req);
    if (!sesion) return { ok: false, status: 401, error: 'Sesión requerida' };
    if (Array.isArray(rolesPermitidos) && !rolesPermitidos.includes(sesion.rol)) {
      return { ok: false, status: 403, error: 'Rol no permitido' };
    }
    return { ok: true, sesion };
  }

  async function login(req, res) {
    const cuerpo = await leerCuerpo(req, MAX_CUERPO_LOGIN_BYTES);
    const usuario = typeof cuerpo?.usuario === 'string' ? cuerpo.usuario : '';
    const password = typeof cuerpo?.password === 'string' ? cuerpo.password : '';
    const pin = typeof cuerpo?.pin === 'string' ? cuerpo.pin : '';
    const esLoginConPin = pin.length > 0 && password.length === 0;

    if (esLoginConPin) {
      if (!esOrigenRedLocal(req)) {
        throw new ErrorHttp(403, 'El ingreso con PIN solo está habilitado desde la red local. Ingresá con contraseña.');
      }
      if (usuario.length > MAX_USUARIO_CARACTERES || !REGEX_PIN.test(pin)) {
        throw new ErrorHttp(401, 'Usuario o PIN incorrectos');
      }

      const cubeta = cubetaDe(usuario);
      const previo = intentos.get(cubeta);
      if (previo && now() < previo.bloqueadoHasta) {
        throw new ErrorHttp(429, 'Demasiados intentos. Esperá antes de reintentar');
      }

      // Verificación síncrona: evita carrera sobre intentos y timing leaks para REPARTO / usuarios sin PIN.
      const registro = buscarUsuario(usuario);
      const rolPermitido = Boolean(registro && registro.rol !== 'REPARTO');
      const valida = pinValido(pin, rolPermitido ? registro : undefined);
      if (!registro || !rolPermitido || !valida) {
        const fallos = (previo?.fallos ?? 0) + 1;
        intentos.set(cubeta, { fallos, bloqueadoHasta: now() + duracionBloqueoMs(fallos) });
        throw new ErrorHttp(401, 'Usuario o PIN incorrectos');
      }
      intentos.delete(cubeta);

      for (const [token, s] of sesiones) if (now() >= s.expira) sesiones.delete(token);
      const token = crypto.randomBytes(32).toString('hex');
      sesiones.set(token, { usuario: registro.usuario, rol: registro.rol, expira: now() + DURACION_SESION_MS });

      responder(
        res,
        200,
        { usuario: registro.usuario, rol: registro.rol },
        { 'Set-Cookie': cookieSesion(req, token, DURACION_SESION_MS / 1000) }
      );
      return;
    }

    // Ningún usuario puede tener un nombre así (scripts/crear-usuario.mjs): no se registra.
    if (usuario.length > MAX_USUARIO_CARACTERES) throw new ErrorHttp(401, 'Usuario o contraseña incorrectos');

    const cubeta = cubetaDe(usuario);
    const previo = intentos.get(cubeta);
    if (previo && now() < previo.bloqueadoHasta) {
      throw new ErrorHttp(429, 'Demasiados intentos. Esperá antes de reintentar');
    }

    // Verificación síncrona a propósito: intentos simultáneos no pueden saltear el bloqueo.
    const registro = buscarUsuario(usuario);
    const valida = credencialValida(password, registro);
    if (!registro || !valida) {
      const fallos = (previo?.fallos ?? 0) + 1;
      intentos.set(cubeta, { fallos, bloqueadoHasta: now() + duracionBloqueoMs(fallos) });
      throw new ErrorHttp(401, 'Usuario o contraseña incorrectos');
    }
    intentos.delete(cubeta);

    for (const [token, s] of sesiones) if (now() >= s.expira) sesiones.delete(token);
    const token = crypto.randomBytes(32).toString('hex');
    sesiones.set(token, { usuario: registro.usuario, rol: registro.rol, expira: now() + DURACION_SESION_MS });

    responder(
      res,
      200,
      { usuario: registro.usuario, rol: registro.rol },
      { 'Set-Cookie': cookieSesion(req, token, DURACION_SESION_MS / 1000) }
    );
  }

  async function enrutar(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const metodo = req.method;
    // Se enruta sobre la URL cruda para que `..` no cambie el prefijo ya controlado.
    const cruda = req.url.split('?')[0];

    if (cruda === '/api/auth/login' && metodo === 'POST') return login(req, res);
    if (cruda === '/api/auth/logout' && metodo === 'POST') {
      sesiones.delete(tokenDeCookie(req));
      return responder(res, 200, { success: true }, { 'Set-Cookie': cookieSesion(req, '', 0) });
    }

    const matchAuthUser = /^\/api\/auth\/users\/([^/]+)$/.exec(cruda);
    const esRutaAuthProtegida =
      (cruda === '/api/auth/me' && metodo === 'GET') ||
      (cruda === '/api/auth/users' && metodo === 'GET') ||
      (Boolean(matchAuthUser) && (metodo === 'PUT' || metodo === 'DELETE'));

    if (cruda.startsWith('/api/auth/') && !esRutaAuthProtegida) {
      throw new ErrorHttp(404, 'Ruta no encontrada');
    }

    const sesion = sesionDe(req);
    if (!sesion) throw new ErrorHttp(401, 'Sesión requerida');
    if (cruda === '/api/auth/me') {
      return responder(res, 200, { usuario: sesion.usuario, rol: sesion.rol });
    }

    if (cruda === '/api/auth/users' || matchAuthUser) {
      if (sesion.rol !== 'ADMIN') {
        throw new ErrorHttp(403, 'Solo un administrador puede gestionar usuarios');
      }
      if (cruda === '/api/auth/users' && metodo === 'GET') {
        const usuarios = await leerUsuariosArchivo();
        return responder(res, 200, {
          users: usuarios
            .filter((u) => esObjeto(u) && typeof u.usuario === 'string' && ROLES.includes(u.rol))
            .map((u) => ({
              usuario: u.usuario,
              rol: u.rol,
              hasPin: Boolean(typeof u.pinSalt === 'string' && u.pinSalt && typeof u.pinHash === 'string' && u.pinHash),
            })),
        });
      }

      let nombreObjetivo;
      try {
        nombreObjetivo = decodeURIComponent(matchAuthUser[1]).trim();
      } catch {
        throw new ErrorHttp(400, 'Nombre de usuario inválido');
      }
      if (
        !nombreObjetivo ||
        nombreObjetivo.length > MAX_USUARIO_CARACTERES ||
        tieneCaracteresDeControl(nombreObjetivo)
      ) {
        throw new ErrorHttp(400, 'Nombre de usuario inválido');
      }

      if (metodo === 'PUT') {
        return upsertUsuario(req, res, nombreObjetivo, sesion);
      }
      if (metodo === 'DELETE') {
        return eliminarUsuario(res, nombreObjetivo, sesion);
      }
    }

    const roles = cruda.startsWith('/api/reparto') ? ROLES_REPARTO : ROLES_VENTAS;
    if (!roles.includes(sesion.rol)) throw new ErrorHttp(403, 'Rol no permitido');

    if (cruda === '/api/ventas/sync' && metodo === 'PUT') {
      const cuerpo = await leerCuerpo(req);
      if (!Array.isArray(cuerpo?.ventas) || !cuerpo.ventas.every(tieneUid)) {
        throw new ErrorHttp(400, 'Se espera {ventas:[...]} y cada venta con uid');
      }
      await sincronizar(cuerpo.ventas);
      return responder(res, 200, { success: true, recibidas: cuerpo.ventas.length });
    }

    if (cruda === '/api/ventas/restaurar' && metodo === 'POST') {
      const uids = (await leerCuerpo(req))?.uids;
      if (!Array.isArray(uids) || uids.length === 0 || !uids.every((uid) => tieneUid({ uid }))) {
        throw new ErrorHttp(400, 'Se espera {uids:[...]} con al menos un uid');
      }
      await restaurar(uids);
      return responder(res, 200, { success: true });
    }

    if (cruda === '/api/ventas/entregas' && metodo === 'GET') {
      const ventas = await leerVentas();
      const entregas = ventas
        .filter((v) => !v.deleted && Boolean(v.entregaActualizadaEn))
        .map((v) => elegir(v, ['uid', ...CAMPOS_ENTREGA]));
      return responder(res, 200, entregas);
    }

    if (cruda === '/api/ventas' && metodo === 'GET') {
      const filtro = filtroConsulta(url.searchParams);
      const ventas = await leerVentas();
      return responder(res, 200, ventas.filter((v) => !v.deleted && filtro(v)).map(normalizarEntregaParaLectura));
    }

    if (cruda === '/api/reparto/ventas' && metodo === 'GET') {
      const dias = parsearDiasReparto(url.searchParams);
      const ventas = await leerVentas();
      const hoy = diaBuenosAires(now());
      const elegibles = ventas.filter((v) => enListaReparto(v, hoy, dias));
      const pendientes = [];
      const cerradas = [];
      for (const venta of elegibles) {
        if (venta.entregaActualizadaEn && venta.estadoEntrega !== 'Pendiente') {
          cerradas.push(venta);
        } else {
          pendientes.push(venta);
        }
      }
      cerradas.sort((a, b) => {
        const tsA = Date.parse(a.entregaActualizadaEn);
        const tsB = Date.parse(b.entregaActualizadaEn);
        return (Number.isNaN(tsB) ? 0 : tsB) - (Number.isNaN(tsA) ? 0 : tsA);
      });
      return responder(res, 200, [...pendientes, ...cerradas].map(vistaReparto));
    }

    const patch = /^\/api\/reparto\/ventas\/([^/]+)$/.exec(cruda);
    if (patch && metodo === 'PATCH') {
      let uid;
      try {
        uid = decodeURIComponent(patch[1]);
      } catch {
        throw new ErrorHttp(404, 'Venta no encontrada');
      }
      const cambios = await leerCuerpo(req);
      const venta = await registrarEntrega(uid, cambios, sesion.usuario);
      return responder(res, 200, vistaReparto(venta));
    }

    throw new ErrorHttp(404, 'Ruta no encontrada');
  }

  /** Atiende una ruta para la que `esRutaVentas` es verdadero; siempre escribe la respuesta. */
  async function handle(req, res) {
    try {
      await enrutar(req, res);
    } catch (err) {
      if (err instanceof ErrorHttp) {
        responder(res, err.status, { error: err.message });
        return;
      }
      console.error('[ventas] Error:', err);
      responder(res, 500, { error: 'Error interno' });
    }
  }

  return { handle, copiarDatos, sesionDe, verificarAcceso };
}
