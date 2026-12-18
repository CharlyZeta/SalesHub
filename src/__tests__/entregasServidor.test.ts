/**
 * FEAT-ENTREGAS-001: ventas en el servidor, acceso por sesión y roles.
 * Cada test nombra el criterio del Contract que verifica.
 * Todo corre sobre directorios temporales: nunca se usan data/ ni backups/ reales.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import viteConfig from '../../vite.config';
import { handleApiRequest } from '../../api-handlers.js';
import { crearCredencial, createVentasService } from '../../server-ventas.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PASSWORD = 'clave-de-prueba';
const INICIO = Date.parse('2026-12-14T15:00:00Z'); // 12:00 en Buenos Aires
const HORA = 60 * 60 * 1000;

type Rol = 'ADMIN' | 'OPERADOR' | 'REPARTO';
const USUARIOS: Record<Rol, string> = { ADMIN: 'Admin', OPERADOR: 'Operador', REPARTO: 'Reparto' };

let dirBase: string;
let dataDir: string;
let backupsDir: string;
let reloj: number;
let servicio: ReturnType<typeof createVentasService>;

function crearServicio() {
  return createVentasService({ dataDir, now: () => reloj });
}

beforeEach(() => {
  dirBase = fs.mkdtempSync(path.join(os.tmpdir(), 'saleshub-entregas-'));
  dataDir = path.join(dirBase, 'data');
  backupsDir = path.join(dirBase, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  const usuarios = Object.entries(USUARIOS).map(([rol, usuario]) => ({ usuario, rol, ...crearCredencial(PASSWORD) }));
  fs.writeFileSync(path.join(dataDir, 'usuarios.json'), JSON.stringify(usuarios), 'utf-8');
  reloj = INICIO;
  servicio = crearServicio();
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dirBase, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Ayudas
// ---------------------------------------------------------------------------

interface Peticion {
  cookie?: string;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

async function pedir(method: string, url: string, { cookie, body, raw, headers = {} }: Peticion = {}) {
  const texto = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const req: any = Object.assign(Readable.from(texto === undefined ? [] : [Buffer.from(texto)]), {
    method,
    url,
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
  });
  const res: any = {
    status: 0,
    headers: {} as Record<string, string>,
    texto: '',
    writeHead(status: number, h: Record<string, string> = {}) {
      this.status = status;
      this.headers = h;
      return this;
    },
    end(chunk?: string) {
      if (chunk) this.texto += chunk;
    },
  };
  const atendida = await handleApiRequest(req, res, { dataDir, backupsDir, ventas: servicio });
  expect(atendida).toBe(true);
  return {
    status: res.status as number,
    headers: res.headers as Record<string, string>,
    json: res.texto ? JSON.parse(res.texto) : null,
  };
}

const login = (usuario: string, password = PASSWORD) =>
  pedir('POST', '/api/auth/login', { body: { usuario, password } });

async function sesion(rol: Rol) {
  const r = await login(USUARIOS[rol]);
  expect(r.status).toBe(200);
  return r.headers['Set-Cookie'].split(';')[0];
}

const venta = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid,
  id: `V-2026-${uid}`,
  fecha: '2026-12-10',
  clienteId: 'CLI-1',
  clienteNombre: 'José María',
  clienteApellido: 'Peña',
  metodoEnvio: 'Transporte propio',
  metodoPago: 'Efectivo',
  montoTotal: 1000,
  numeroFactura: 'FC-1',
  productos: [{ id: 'P1', nombre: 'Caja', cantidad: 2, precioUnitario: 500, subtotal: 1000 }],
  ...extra,
});

async function sync(ventas: unknown[]) {
  const cookie = await sesion('OPERADOR');
  return pedir('PUT', '/api/ventas/sync', { cookie, body: { ventas } });
}

async function patch(uid: string, body: unknown, rol: Rol = 'REPARTO') {
  return pedir('PATCH', `/api/reparto/ventas/${uid}`, { cookie: await sesion(rol), body });
}

async function restaurar(uids: unknown) {
  return pedir('POST', '/api/ventas/restaurar', { cookie: await sesion('OPERADOR'), body: { uids } });
}

async function consultar(query = 'mes=2026-12') {
  const r = await pedir('GET', `/api/ventas?${query}`, { cookie: await sesion('ADMIN') });
  expect(r.status).toBe(200);
  return r.json as any[];
}

async function listaReparto() {
  const r = await pedir('GET', '/api/reparto/ventas', { cookie: await sesion('REPARTO') });
  expect(r.status).toBe(200);
  return r.json as any[];
}

const uidsDe = (ventas: any[]) => ventas.map((v) => v.uid).sort();
const archivo = (nombre: string) => path.join(dataDir, nombre);
const leerTexto = (nombre: string) => fs.readFileSync(archivo(nombre), 'utf-8');
const guardadas = () => JSON.parse(leerTexto('ventas.json')) as any[];
const guardada = (uid: string) => guardadas().find((v) => v.uid === uid);

// ---------------------------------------------------------------------------
// Main Flow
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 Main Flow', () => {
  it('Main Flow: de punta a punta por HTTP real (usuarios por script, sync en tandas, consultas, reparto, PATCH)', async () => {
    fs.rmSync(archivo('usuarios.json'));
    for (const [rol, usuario] of Object.entries(USUARIOS)) {
      const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'crear-usuario.mjs'), usuario, rol], {
        env: { ...process.env, DATA_DIR: dataDir },
        input: `${PASSWORD}\n`,
        encoding: 'utf-8',
      });
      expect(r.status, r.stderr).toBe(0);
    }

    // Sin `ventas` inyectado: es el mismo montaje que usa server.js.
    const server = http.createServer(async (req, res) => {
      await handleApiRequest(req, res, { dataDir, backupsDir });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const llamar = (method: string, url: string, cookie?: string, body?: unknown) =>
        fetch(`${base}${url}`, {
          method,
          headers: cookie ? { cookie } : {},
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const entrar = async (rol: Rol) => {
        const r = await llamar('POST', '/api/auth/login', undefined, { usuario: USUARIOS[rol], password: PASSWORD });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ usuario: USUARIOS[rol], rol });
        const cookie = r.headers.get('set-cookie') ?? '';
        expect(cookie).toMatch(/^sh_session=[^;]+/);
        return cookie.split(';')[0];
      };

      const operador = await entrar('OPERADOR'); // paso 1
      const reparto = await entrar('REPARTO');

      // pasos 2 y 3: dos tandas
      expect((await llamar('PUT', '/api/ventas/sync', operador, { ventas: [venta('A')] })).status).toBe(200);
      const segunda = [venta('B', { metodoEnvio: 'Andreani', clienteNombre: 'Ana', clienteApellido: 'Gómez' })];
      expect((await llamar('PUT', '/api/ventas/sync', operador, { ventas: segunda })).status).toBe(200);

      // paso 4
      expect(uidsDe(guardadas())).toEqual(['A', 'B']);
      expect(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

      // pasos 5 y 6
      const porMes = await llamar('GET', '/api/ventas?mes=2026-12', operador);
      expect(porMes.status).toBe(200);
      expect(uidsDe(await porMes.json())).toEqual(['A', 'B']);
      const porCliente = await llamar('GET', '/api/ventas?cliente=pena%20jose', operador);
      expect(uidsDe(await porCliente.json())).toEqual(['A']);

      // paso 7
      const lista = await llamar('GET', '/api/reparto/ventas', reparto);
      expect(lista.status).toBe(200);
      expect(uidsDe(await lista.json())).toEqual(['A']);

      // paso 8
      const marcado = await llamar('PATCH', '/api/reparto/ventas/A', reparto, { estadoEntrega: 'Entregado' });
      expect(marcado.status).toBe(200);
      expect(guardada('A')).toMatchObject({ estadoEntrega: 'Entregado', entregaPor: 'Reparto', montoTotal: 1000 });
      expect(Number.isNaN(Date.parse(guardada('A').entregaActualizadaEn))).toBe(false);

      // paso 9
      expect((await llamar('GET', '/api/reparto/ventas')).status).toBe(401);
      expect((await llamar('GET', '/api/ventas?mes=2026-12', reparto)).status).toBe(403);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Alternative Flows
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 Alternative Flows', () => {
  it('AF-01: credenciales inválidas o usuario inexistente responden 401', async () => {
    expect((await login('Operador', 'mala')).status).toBe(401);
    expect((await login('NoExiste')).status).toBe(401);
    expect((await login('operador')).status).toBe(401); // distingue mayúsculas
  });

  it.each(['Operador', 'NoExiste'])(
    'AF-01: bloqueo escalonado 5/30/60 s con 429 sin contar el intento bloqueado (%s)',
    async (usuario) => {
      const fallar = async () => expect((await login(usuario, 'mala')).status).toBe(401);
      const bloqueadoDurante = async (ms: number) => {
        const desde = reloj;
        expect((await login(usuario, 'mala')).status).toBe(429);
        reloj = desde + ms - 1;
        expect((await login(usuario, 'mala')).status).toBe(429);
        expect((await login(usuario)).status).toBe(429);
        reloj = desde + ms;
      };

      await fallar();
      await fallar();
      await fallar(); // 3
      await bloqueadoDurante(5_000);
      await fallar(); // 4
      await bloqueadoDurante(5_000);
      await fallar(); // 5
      await bloqueadoDurante(30_000);
      await fallar(); // 6
      await bloqueadoDurante(30_000);
      await fallar(); // 7
      await bloqueadoDurante(60_000);
      await fallar(); // 8
      await bloqueadoDurante(60_000);
    }
  );

  it('AF-01: un login correcto reinicia el contador de fallos', async () => {
    for (let i = 0; i < 3; i++) await login('Operador', 'mala');
    reloj += 5_000;
    expect((await login('Operador')).status).toBe(200);
    expect((await login('Operador', 'mala')).status).toBe(401);
    expect((await login('Operador', 'mala')).status).toBe(401);
    expect((await login('Operador')).status).toBe(200);
  });

  it('AF-02: ventas.json dañado se respalda con fecha y se restaura la copia sana con datos de entrega', async () => {
    await sync([venta('A'), venta('B')]);
    await patch('A', { estadoEntrega: 'Entregado', observaciones: 'en portería' });
    const sano = guardadas();
    fs.writeFileSync(archivo('ventas.json'), '{dañado', 'utf-8');
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ventas = await consultar();

    expect(uidsDe(ventas)).toEqual(['A', 'B']);
    expect(ventas.find((v) => v.uid === 'A')).toMatchObject({
      estadoEntrega: 'Entregado',
      observaciones: 'en portería',
      entregaPor: 'Reparto',
    });
    expect(guardadas()).toEqual(sano);
    const respaldos = fs.readdirSync(dataDir).filter((f) => f.startsWith('ventas.danado-'));
    expect(respaldos).toHaveLength(1);
    expect(respaldos[0]).toContain('2026-12-14');
    expect(leerTexto(respaldos[0])).toBe('{dañado');
  });

  it('AF-02: la copia sana se actualiza después de cada cambio correcto (sync, PATCH, restaurar)', async () => {
    const iguales = () => expect(JSON.parse(leerTexto('ventas.sana.json'))).toEqual(guardadas());
    await sync([venta('A'), venta('B')]);
    iguales();
    await patch('A', { estadoEntrega: 'Entregado' });
    iguales();
    await restaurar(['A']);
    iguales();
  });

  it('AF-02: si falta ventas.json y hay copia sana, se restaura (también tras reiniciar)', async () => {
    await sync([venta('A')]);
    fs.rmSync(archivo('ventas.json'));
    servicio = crearServicio();

    expect(uidsDe(await consultar())).toEqual(['A']);
    expect(uidsDe(guardadas())).toEqual(['A']);
  });

  it('AF-02: sin copia sana se arranca vacío y la sync siguiente vuelve a subir las ventas', async () => {
    fs.writeFileSync(archivo('ventas.json'), '[{"sin":"uid"', 'utf-8');
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await consultar()).toEqual([]);
    expect(fs.readdirSync(dataDir).some((f) => f.startsWith('ventas.danado-'))).toBe(true);
    expect((await sync([venta('A')])).status).toBe(200);
    expect(uidsDe(await consultar())).toEqual(['A']);
  });

  it.each([
    ['estado desconocido', { estadoEntrega: 'Perdido' }],
    ['rechazo sin observación', { estadoEntrega: 'Rechazado/Cancelado' }],
    ['rechazo con observación en blanco', { estadoEntrega: 'Rechazado/Cancelado', observaciones: '   ' }],
    ['observaciones de 1001 caracteres', { observaciones: 'x'.repeat(1001) }],
    ['observaciones no textuales', { observaciones: 5 }],
    ['sin campos permitidos', { montoTotal: 1 }],
    ['cuerpo que no es objeto', [1]],
  ])('AF-03: PATCH inválido (%s) responde 400 y no modifica nada', async (_caso, body) => {
    await sync([venta('A')]);
    const antes = leerTexto('ventas.json');

    expect((await patch('A', body)).status).toBe(400);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('AF-03: PATCH con JSON mal formado responde 400 y no modifica nada', async () => {
    await sync([venta('A')]);
    const antes = leerTexto('ventas.json');
    const cookie = await sesion('REPARTO');

    expect((await pedir('PATCH', '/api/reparto/ventas/A', { cookie, raw: '{roto' })).status).toBe(400);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('AF-03: PATCH sobre venta inexistente o eliminada responde 404 sin modificar ni crear registros', async () => {
    expect((await patch('nada', { estadoEntrega: 'Entregado' })).status).toBe(404);
    expect(fs.existsSync(archivo('ventas.json'))).toBe(false);

    await sync([venta('A'), { uid: 'B', deleted: true }]);
    const antes = leerTexto('ventas.json');
    expect((await patch('B', { estadoEntrega: 'Entregado' })).status).toBe(404);
    expect((await patch('nada', { estadoEntrega: 'Entregado' })).status).toBe(404);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('AF-04: la sesión vence a las 12 h del login, sin renovación por actividad, con 401', async () => {
    const operador = await sesion('OPERADOR');
    const reparto = await sesion('REPARTO');
    const respuesta = await login('Admin');
    expect(respuesta.headers['Set-Cookie']).toContain('Max-Age=43200');

    reloj = INICIO + 6 * HORA;
    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie: operador })).status).toBe(200);
    reloj = INICIO + 12 * HORA - 1;
    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie: operador })).status).toBe(200);
    reloj = INICIO + 12 * HORA;
    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie: operador })).status).toBe(401);
    expect((await pedir('GET', '/api/reparto/ventas', { cookie: reparto })).status).toBe(401);
    expect((await pedir('GET', '/api/auth/me', { cookie: reparto })).status).toBe(401);
  });

  it('AF-05: la lápida de una venta existente se acepta y la venta deja de aparecer en las consultas', async () => {
    await sync([venta('A'), venta('B')]);
    expect((await sync([{ uid: 'A', deleted: true }])).status).toBe(200);

    expect(uidsDe(await consultar())).toEqual(['B']);
    expect(uidsDe(await consultar('cliente=jose'))).toEqual(['B']);
    expect(uidsDe(await listaReparto())).toEqual(['B']);
  });

  it('AF-05: la lápida de una venta inexistente se acepta y una sync posterior no la revive', async () => {
    expect((await sync([{ uid: 'Z', deleted: true }])).status).toBe(200);
    expect((await sync([venta('Z')])).status).toBe(200);

    expect(await consultar()).toEqual([]);
    expect(await listaReparto()).toEqual([]);
  });

  it('AF-05: solo restaurar (después de subir la copia) recupera; cortado antes, ningún borrado cambia', async () => {
    await sync([venta('A'), venta('B')]);
    await sync([{ uid: 'A', deleted: true }]);

    // La copia se sube por sync (incluso con deleted:false) y el envío se corta antes del POST.
    await sync([venta('A', { deleted: false })]);
    expect(uidsDe(await consultar())).toEqual(['B']);

    expect((await restaurar(['A', 'B'])).status).toBe(200);
    expect(uidsDe(await consultar())).toEqual(['A', 'B']);
  });
});

// ---------------------------------------------------------------------------
// Regresión: agotamiento de memoria por login sin sesión
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 AF-01: el login sin sesión no acumula memoria sin límite', () => {
  it('AF-01: un cuerpo de login mayor a 4 KB se rechaza con 413', async () => {
    const limite = 4 * 1024;
    const cuerpo = (bytes: number) => {
      const datos = { usuario: 'Operador', password: PASSWORD, extra: '' };
      datos.extra = 'x'.repeat(bytes - Buffer.byteLength(JSON.stringify(datos)));
      return JSON.stringify(datos);
    };

    expect((await pedir('POST', '/api/auth/login', { raw: cuerpo(limite + 1) })).status).toBe(413);
    expect((await pedir('POST', '/api/auth/login', { raw: cuerpo(limite) })).status).toBe(200);
  });

  it('AF-01: un usuario de más de 256 caracteres responde 401 sin registrar el fallo', async () => {
    const largo = 'u'.repeat(257);
    for (let i = 0; i < 5; i++) expect((await login(largo, 'mala')).status).toBe(401);

    const maximo = 'u'.repeat(256);
    for (let i = 0; i < 3; i++) expect((await login(maximo, 'mala')).status).toBe(401);
    expect((await login(maximo, 'mala')).status).toBe(429);
  });

  it.each(['Operador', 'NoExiste'])(
    'AF-01: inundar con nombres distintos no borra el bloqueo ni el contador (%s)',
    async (usuario) => {
      // Con muy pocas cubetas, la inundación pasa seguro por la del usuario bloqueado.
      servicio = createVentasService({ dataDir, now: () => reloj, cubetasIntentos: 4 });
      for (let i = 0; i < 7; i++) {
        expect((await login(usuario, 'mala')).status).toBe(401);
        reloj += 60_000;
      }
      expect((await login(usuario, 'mala')).status).toBe(401);

      for (let i = 0; i < 40; i++) await login(`inundacion-${i}`, 'mala');

      expect((await login(usuario)).status).toBe(429);
      reloj += 60_000;
      expect((await login(usuario, 'mala')).status).toBe(401);
      reloj += 60_000 - 1;
      expect((await login(usuario)).status).toBe(429);
    },
    30_000
  );

  it('AF-01: crear-usuario.mjs rechaza nombres de más de 256 caracteres', () => {
    const crear = (usuario: string) =>
      spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'crear-usuario.mjs'), usuario, 'ADMIN'], {
        env: { ...process.env, DATA_DIR: dataDir },
        input: `${PASSWORD}\n`,
        encoding: 'utf-8',
      });
    const antes = leerTexto('usuarios.json');

    expect(crear('u'.repeat(257)).status).not.toBe(0);
    expect(leerTexto('usuarios.json')).toBe(antes);
    expect(crear('u'.repeat(256)).status).toBe(0);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Business Rules
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 Business Rules', () => {
  it('BR-001: la sync hace upsert por uid, reemplaza, ignora campos de entrega en el alta y conserva ausentes', async () => {
    await sync([venta('A', { notas: 'vieja' }), venta('B')]);
    await sync([
      venta('A', { id: 'V-2026-00099', montoTotal: 7 }),
      venta('C', { estadoEntrega: 'Entregado', observaciones: 'x', entregaActualizadaEn: 'y', entregaPor: 'z' }),
    ]);

    expect(uidsDe(guardadas())).toEqual(['A', 'B', 'C']);
    expect(guardada('A')).toMatchObject({ id: 'V-2026-00099', montoTotal: 7 });
    expect(guardada('A')).not.toHaveProperty('notas');
    expect(guardada('C').estadoEntrega).toBe('Pendiente');
    for (const campo of ['observaciones', 'entregaActualizadaEn', 'entregaPor']) {
      expect(guardada('C')).not.toHaveProperty(campo);
    }
  });

  it.each([
    ['sin uid', { id: 'V-2026-00001' }],
    ['con uid vacío', { uid: '  ' }],
    ['nula', null],
  ])('BR-001: un lote con una venta %s se rechaza completo con 400', async (_caso, mala) => {
    await sync([venta('A')]);
    const antes = leerTexto('ventas.json');

    expect((await sync([venta('A', { montoTotal: 9 }), mala, venta('B')])).status).toBe(400);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('BR-001: un cuerpo mayor a 10 MB se rechaza con 413 y uno de exactamente 10 MB se acepta', async () => {
    const cookie = await sesion('OPERADOR');
    const cuerpo = (bytes: number) => {
      const vacio = JSON.stringify({ ventas: [venta('A', { notas: '' })] });
      const relleno = 'x'.repeat(bytes - Buffer.byteLength(vacio));
      return JSON.stringify({ ventas: [venta('A', { notas: relleno })] });
    };
    const limite = 10 * 1024 * 1024;

    expect((await pedir('PUT', '/api/ventas/sync', { cookie, raw: cuerpo(limite + 1) })).status).toBe(413);
    expect(fs.existsSync(archivo('ventas.json'))).toBe(false);
    expect((await pedir('PUT', '/api/ventas/sync', { cookie, raw: cuerpo(limite) })).status).toBe(200);
  });

  it('BR-002: los campos de entrega solo cambian con PATCH; sync, lápida y restaurar los conservan', async () => {
    await sync([venta('A')]);
    expect(guardada('A').estadoEntrega).toBe('Pendiente');
    await patch('A', { estadoEntrega: 'Entregado', observaciones: 'ok' });
    const entrega = () => {
      const { estadoEntrega, observaciones, entregaActualizadaEn, entregaPor } = guardada('A');
      return { estadoEntrega, observaciones, entregaActualizadaEn, entregaPor };
    };
    const tras = entrega();
    expect(tras).toEqual({
      estadoEntrega: 'Entregado',
      observaciones: 'ok',
      entregaActualizadaEn: new Date(INICIO).toISOString(),
      entregaPor: 'Reparto',
    });

    reloj += HORA;
    await sync([
      venta('A', { estadoEntrega: 'Pendiente', observaciones: '', entregaActualizadaEn: null, entregaPor: 'otro' }),
    ]);
    expect(entrega()).toEqual(tras);
    await sync([{ uid: 'A', deleted: true, estadoEntrega: 'Pendiente', observaciones: 'pisada' }]);
    expect(entrega()).toEqual(tras);
    await restaurar(['A']);
    expect(entrega()).toEqual(tras);
  });

  it('BR-003: el PATCH es parcial, admite los tres estados, se puede corregir y vale el último', async () => {
    await sync([venta('A')]);
    expect((await patch('A', { observaciones: 'x'.repeat(1000) })).status).toBe(200);
    expect(guardada('A').estadoEntrega).toBe('Pendiente');

    expect((await patch('A', { estadoEntrega: 'Rechazado/Cancelado' })).status).toBe(200); // usa la observación guardada
    expect(guardada('A').observaciones).toBe('x'.repeat(1000));
    expect((await patch('A', { observaciones: '' })).status).toBe(400); // el combinado quedaría sin observación

    for (const estadoEntrega of ['Entregado', 'Pendiente', 'Entregado']) {
      expect((await patch('A', { estadoEntrega })).status).toBe(200);
      expect(guardada('A')).toMatchObject({ estadoEntrega, observaciones: 'x'.repeat(1000) });
    }
  });

  it('BR-003: el PATCH solo aplica estadoEntrega y observaciones', async () => {
    await sync([venta('A')]);
    const antes = guardada('A');
    await patch('A', {
      estadoEntrega: 'Entregado',
      uid: 'B',
      id: 'V-0',
      montoTotal: 1,
      deleted: true,
      entregaPor: 'intruso',
      entregaActualizadaEn: '2000-01-01T00:00:00Z',
    });

    expect(guardadas()).toEqual([
      {
        ...antes,
        estadoEntrega: 'Entregado',
        entregaPor: 'Reparto',
        entregaActualizadaEn: new Date(INICIO).toISOString(),
      },
    ]);
  });

  it('BR-004: una eliminada no aparece ni revive por sync; restaurar elimina las ausentes y recupera las listadas', async () => {
    await sync([venta('A'), venta('B')]);
    await patch('A', { estadoEntrega: 'Entregado', observaciones: 'ok' });
    await sync([{ uid: 'A', deleted: true }]);
    await sync([venta('A')]);
    expect(uidsDe(await consultar())).toEqual(['B']);

    expect((await restaurar(['A'])).status).toBe(200);
    const ventas = await consultar();
    expect(uidsDe(ventas)).toEqual(['A']);
    expect(ventas[0]).toMatchObject({ estadoEntrega: 'Entregado', observaciones: 'ok' });
  });

  it.each([
    ['sin uids', {}],
    ['lista vacía', { uids: [] }],
    ['uids no es lista', { uids: 'A' }],
    ['uid no textual', { uids: ['A', 5] }],
    ['uid vacío', { uids: [''] }],
  ])('BR-004: restaurar mal formado (%s) responde 400 y no modifica nada', async (_caso, body) => {
    await sync([venta('A'), { uid: 'B', deleted: true }]);
    const antes = leerTexto('ventas.json');
    const cookie = await sesion('OPERADOR');

    expect((await pedir('POST', '/api/ventas/restaurar', { cookie, body })).status).toBe(400);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('BR-004: reparto lista solo Transporte propio en Pendiente o marcadas hoy (hora de Buenos Aires)', async () => {
    await sync([
      venta('pendiente', { metodoEnvio: 'TRANSPORTE PROPIO' }),
      venta('hoy'),
      venta('ayer'),
      venta('andreani', { metodoEnvio: 'Andreani' }),
      venta('borrada'),
    ]);
    await sync([{ uid: 'borrada', deleted: true }]);
    reloj = Date.parse('2026-12-14T02:30:00Z'); // 13/12 23:30 en Buenos Aires
    await patch('ayer', { estadoEntrega: 'Entregado' });
    reloj = Date.parse('2026-12-14T03:30:00Z'); // 14/12 00:30
    await patch('hoy', { estadoEntrega: 'Entregado' });

    reloj = Date.parse('2026-12-15T02:30:00Z'); // 14/12 23:30, ya es 15 en UTC
    expect(uidsDe(await listaReparto())).toEqual(['hoy', 'pendiente']);
    reloj = Date.parse('2026-12-15T03:30:00Z'); // 15/12 00:30
    expect(uidsDe(await listaReparto())).toEqual(['pendiente']);
  });

  it('BR-004: reparto recibe cliente, productos, envío, notas, pago y factura, sin precios ni datos comerciales', async () => {
    const visibles = {
      uid: 'A',
      id: 'V-2026-00001',
      fecha: '2026-12-10',
      clienteId: 'CLI-1',
      clienteNombre: 'Ana',
      clienteApellido: 'Gómez',
      clienteEmail: 'ana@example.com',
      clienteTelefono: '111',
      clienteDniCuit: '20-1-3',
      clienteDireccion: 'Calle 1',
      clienteLocalidad: 'Localidad',
      clienteProvincia: 'Provincia',
      clienteCodigoPostal: '1000',
      metodoEnvio: 'Transporte propio',
      numeroSeguimiento: 'S1',
      estadoEnvio: 'Pendiente',
      envioDomicilioDiferente: true,
      entregaDireccion: 'Calle 2',
      entregaLocalidad: 'Otra',
      entregaProvincia: 'Otra',
      entregaCodigoPostal: '2000',
      entregaCoordenadas: { lat: 1, lng: 2 },
      notas: 'timbre roto',
      metodoPago: 'Contrareembolso',
      numeroFactura: 'FC-1',
      tipoFactura: 'Factura B',
    };
    const producto = { id: 'P1', nombre: 'Caja', sku: 'C-1', cantidad: 2 };
    await sync([
      {
        ...visibles,
        productos: [{ ...producto, precioUnitario: 5, subtotal: 10, descuento: 1, imagenUrl: 'http://x/i.png' }],
        montoTotal: 10,
        descuento: 1,
        total: 10,
        pagos: [{ id: 'p', monto: 3 }],
        saldo: 7,
        canal: 'Web',
      },
    ]);
    const esperada = { ...visibles, estadoEntrega: 'Pendiente', productos: [producto] };

    expect(await listaReparto()).toEqual([esperada]);

    const respuestaPatch = await patch('A', { observaciones: 'ok' });
    expect(respuestaPatch.json).toEqual({
      ...esperada,
      observaciones: 'ok',
      entregaActualizadaEn: new Date(INICIO).toISOString(),
      entregaPor: 'Reparto',
    });
  });

  it.each([
    ['PUT', '/api/ventas/sync'],
    ['POST', '/api/ventas/restaurar'],
    ['GET', '/api/ventas?mes=2026-12'],
    ['GET', '/api/reparto/ventas'],
    ['PATCH', '/api/reparto/ventas/A'],
    ['GET', '/api/ventas/otra'],
    ['GET', '/api/reparto'],
  ])('BR-005: %s %s sin sesión o con cookie inventada responde 401', async (method, url) => {
    expect((await pedir(method, url)).status).toBe(401);
    expect((await pedir(method, url, { cookie: 'sh_session=inventada' })).status).toBe(401);
    expect(fs.existsSync(archivo('ventas.json'))).toBe(false);
  });

  it.each([
    ['ausente', undefined],
    ['corrupto', '{no es json'],
    ['con forma inválida', '{}'],
  ])('BR-005: con usuarios.json %s el login responde 401', async (_caso, contenido) => {
    if (contenido === undefined) fs.rmSync(archivo('usuarios.json'));
    else fs.writeFileSync(archivo('usuarios.json'), contenido, 'utf-8');

    const r = await login('Operador');
    expect(r.status).toBe(401);
    expect(r.headers['Set-Cookie']).toBeUndefined();
  });

  it('BR-005: /api/auth/me informa la sesión actual y la cookie dura 12 h (Secure solo con HTTPS)', async () => {
    const cookie = await sesion('REPARTO');
    const me = await pedir('GET', '/api/auth/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.json).toEqual({ usuario: 'Reparto', rol: 'REPARTO' });
    expect((await pedir('GET', '/api/auth/me')).status).toBe(401);

    const http_ = (await login('Admin')).headers['Set-Cookie'];
    expect(http_).toContain('Max-Age=43200');
    expect(http_).not.toContain('Secure');
    const https = await pedir('POST', '/api/auth/login', {
      body: { usuario: 'Admin', password: PASSWORD },
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(https.headers['Set-Cookie']).toContain('; Secure');
  });

  it('BR-005: crear-usuario.mjs guarda hash scrypt con salt y no cambia la contraseña de un usuario existente', () => {
    fs.rmSync(archivo('usuarios.json'));
    const crear = (usuario: string, password: string) =>
      spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'crear-usuario.mjs'), usuario, 'ADMIN'], {
        env: { ...process.env, DATA_DIR: dataDir },
        input: `${password}\n`,
        encoding: 'utf-8',
      });

    expect(crear('uno', PASSWORD).status).toBe(0);
    expect(crear('dos', PASSWORD).status).toBe(0);
    const antes = leerTexto('usuarios.json');
    const [uno, dos] = JSON.parse(antes);
    expect(antes).not.toContain(PASSWORD);
    expect(uno.salt).not.toBe(dos.salt);
    expect(uno.hash).toBe(crearCredencial(PASSWORD, uno.salt).hash);

    expect(crear('uno', 'otra-clave').status).not.toBe(0);
    expect(leerTexto('usuarios.json')).toBe(antes);
  }, 30_000);

  it.each<[Rol, number[]]>([
    ['OPERADOR', [200, 200, 200, 403, 403]],
    ['ADMIN', [200, 200, 200, 200, 200]],
    ['REPARTO', [403, 403, 403, 200, 200]],
  ])('BR-006: permisos por ruta del rol %s', async (rol, esperado) => {
    await sync([venta('A')]);
    const cookie = await sesion(rol);
    const obtenido = [
      await pedir('PUT', '/api/ventas/sync', { cookie, body: { ventas: [venta('A')] } }),
      await pedir('POST', '/api/ventas/restaurar', { cookie, body: { uids: ['A'] } }),
      await pedir('GET', '/api/ventas?mes=2026-12', { cookie }),
      await pedir('GET', '/api/reparto/ventas', { cookie }),
      await pedir('PATCH', '/api/reparto/ventas/A', { cookie, body: { estadoEntrega: 'Entregado' } }),
    ].map((r) => r.status);

    expect(obtenido).toEqual(esperado);
  });

  it('BR-007: las escrituras concurrentes se serializan sin perder cambios', async () => {
    await sync([venta('A')]);
    const operador = await sesion('OPERADOR');
    const reparto = await sesion('REPARTO');
    const nuevas = Array.from({ length: 20 }, (_, i) => venta(`N${i}`));

    const respuestas = await Promise.all([
      ...nuevas.map((v) => pedir('PUT', '/api/ventas/sync', { cookie: operador, body: { ventas: [v] } })),
      pedir('PATCH', '/api/reparto/ventas/A', { cookie: reparto, body: { estadoEntrega: 'Entregado' } }),
    ]);

    expect(respuestas.map((r) => r.status)).toEqual(Array(21).fill(200));
    expect(guardadas()).toHaveLength(21);
    expect(guardada('A').estadoEntrega).toBe('Entregado');
  });

  it('BR-007: la escritura es atómica: si falla el renombrado, ventas.json queda intacto', async () => {
    await sync([venta('A')]);
    const antes = leerTexto('ventas.json');
    const cookie = await sesion('OPERADOR');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const renombrar = vi
      .spyOn(fs.promises, 'rename')
      .mockRejectedValue(Object.assign(new Error('disco'), { code: 'EIO' }));

    const r = await pedir('PUT', '/api/ventas/sync', { cookie, body: { ventas: [venta('B')] } });

    expect(renombrar).toHaveBeenCalled();
    expect(r.status).toBe(500);
    expect(leerTexto('ventas.json')).toBe(antes);
  });

  it('BR-007: el backup incluye ventas.json y usuarios.json en el servidor, sin descarga HTTP', async () => {
    await sync([venta('A')]);
    const adminCookie = await sesion('ADMIN');
    const operadorCookie = await sesion('OPERADOR');
    const backup = await pedir('POST', '/api/backup', { cookie: operadorCookie, body: { sales: [] } });
    expect(backup.status).toBe(200);
    const copia = backup.json.filename.replace(/^backup-/, 'data-').replace(/\.json$/, '');
    for (const nombre of ['ventas.json', 'usuarios.json']) {
      expect(fs.readFileSync(path.join(backupsDir, copia, nombre), 'utf-8')).toBe(leerTexto(nombre));
    }

    const lista = await pedir('GET', '/api/backup/list', { cookie: operadorCookie });
    expect(lista.json.map((f: any) => f.filename)).toEqual([backup.json.filename]);
    for (const filename of [copia, `${copia}/usuarios.json`, 'usuarios.json', `${copia}/ventas.json`]) {
      expect((await pedir('POST', '/api/backup/restore', { cookie: adminCookie, body: { filename } })).status).toBe(
        404
      );
    }
    const descargado = await pedir('POST', '/api/backup/restore', {
      cookie: adminCookie,
      body: { filename: backup.json.filename },
    });
    expect(descargado.json).toEqual({ sales: [] });
  });

  it.each(['ventas.json', 'usuarios.json'])(
    'BR-007: si falla la copia de data/ (%s), el backup entero responde error',
    async (nombre) => {
      await sync([venta('A')]);
      const operadorCookie = await sesion('OPERADOR');
      vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (origen) => {
        if (String(origen).endsWith(nombre)) throw new Error('copia fallida');
      });

      const r = await pedir('POST', '/api/backup', { cookie: operadorCookie, body: { sales: [] } });

      expect(r.status).toBe(500);
      expect(r.json.success).toBeUndefined();
    }
  );

  it('BR-007: data/ y backups/ están fuera de git y vedados al dev server', () => {
    const ignorados = fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf-8').split(/\r?\n/);
    expect(ignorados).toContain('data/');
    expect(ignorados).toContain('backups/');

    const config = (viteConfig as any)({ command: 'serve', mode: 'test' });
    const vedados: string[] = config.server.fs.deny;
    const raiz = RAIZ.split(path.sep).join('/').toLowerCase();
    expect(vedados.map((v) => v.toLowerCase())).toEqual(
      expect.arrayContaining([`${raiz}/data/**`, `${raiz}/backups/**`])
    );
  });
});

// ---------------------------------------------------------------------------
// Acceptance Criteria
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 Acceptance Criteria', () => {
  it('AC-001: la sync de X reemplaza X conservando su entrega e Y queda sin cambios', async () => {
    await sync([venta('X', { notas: 'campo previo' }), venta('Y')]);
    await patch('X', { estadoEntrega: 'Entregado', observaciones: 'ok' });
    const x = guardada('X');
    const y = guardada('Y');

    expect((await sync([venta('X', { montoTotal: 2500 })])).status).toBe(200);

    expect(guardada('X').montoTotal).toBe(2500);
    expect(guardada('X')).not.toHaveProperty('notas');
    expect(guardada('X')).toMatchObject({
      estadoEntrega: 'Entregado',
      observaciones: 'ok',
      entregaActualizadaEn: x.entregaActualizadaEn,
      entregaPor: x.entregaPor,
    });
    expect(guardada('Y')).toEqual(y);
  });

  it('AC-002: una venta Entregado enviada como Pendiente sigue Entregado', async () => {
    await sync([venta('A')]);
    await patch('A', { estadoEntrega: 'Entregado' });
    await sync([venta('A', { estadoEntrega: 'Pendiente' })]);

    expect(guardada('A').estadoEntrega).toBe('Entregado');
  });

  it('AC-003: PATCH de REPARTO descarta montoTotal y guarda estado y observación', async () => {
    await sync([venta('A')]);
    const r = await patch('A', {
      montoTotal: 1,
      estadoEntrega: 'Rechazado/Cancelado',
      observaciones: 'no atendió',
    });

    expect(r.status).toBe(200);
    expect(guardada('A')).toMatchObject({
      montoTotal: 1000,
      estadoEntrega: 'Rechazado/Cancelado',
      observaciones: 'no atendió',
    });
  });

  it('AC-004: tras restaurar {uids:[X]}, la consulta del mes trae X con su entrega y no trae Y', async () => {
    await sync([venta('X'), venta('Y')]);
    await patch('X', { estadoEntrega: 'Entregado', observaciones: 'recibió el vecino' });
    await sync([{ uid: 'X', deleted: true }]);

    expect((await restaurar(['X'])).status).toBe(200);
    const ventas = await consultar('mes=2026-12');

    expect(uidsDe(ventas)).toEqual(['X']);
    expect(ventas[0]).toMatchObject({ estadoEntrega: 'Entregado', observaciones: 'recibió el vecino' });
  });

  it('AC-005: GET /api/ventas?mes sin cookie responde 401', async () => {
    expect((await pedir('GET', '/api/ventas?mes=2026-12')).status).toBe(401);
  });

  it('AC-006: GET /api/ventas?mes con sesión REPARTO responde 403', async () => {
    const cookie = await sesion('REPARTO');
    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie })).status).toBe(403);
  });

  it('AC-007: dos escrituras simultáneas sobre ventas distintas dejan JSON válido con ambos cambios', async () => {
    await sync([venta('A'), venta('B')]);
    const cookie = await sesion('ADMIN');

    const [a, b] = await Promise.all([
      pedir('PATCH', '/api/reparto/ventas/A', { cookie, body: { estadoEntrega: 'Entregado' } }),
      pedir('PUT', '/api/ventas/sync', { cookie, body: { ventas: [venta('B', { montoTotal: 4321 })] } }),
    ]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(guardada('A').estadoEntrega).toBe('Entregado');
    expect(guardada('B').montoTotal).toBe(4321);
  });

  it('AC-008: login devuelve {usuario, rol} y cookie HttpOnly SameSite=Strict; tras logout recibe 401', async () => {
    const r = await login('Operador');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ usuario: 'Operador', rol: 'OPERADOR' });
    const completa = r.headers['Set-Cookie'];
    expect(completa).toMatch(/^sh_session=[^;]+;/);
    expect(completa).toContain('HttpOnly');
    expect(completa).toContain('SameSite=Strict');
    const cookie = completa.split(';')[0];
    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie })).status).toBe(200);

    expect((await pedir('POST', '/api/auth/logout', { cookie })).status).toBe(200);

    expect((await pedir('GET', '/api/ventas?mes=2026-12', { cookie })).status).toBe(401);
    expect((await pedir('GET', '/api/auth/me', { cookie })).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Consultas (Technical Decisions; Main Flow pasos 5 y 6)
// ---------------------------------------------------------------------------

describe('FEAT-ENTREGAS-001 Main Flow: consultas', () => {
  beforeEach(async () => {
    await sync([venta('A'), venta('B', { fecha: '2025-01-31', clienteNombre: 'Ana', clienteApellido: 'Gómez' })]);
  });

  it('Main Flow: ?mes filtra por fecha y ?cliente busca en todo el historial sin acentos ni orden', async () => {
    expect(uidsDe(await consultar('mes=2025-01'))).toEqual(['B']);
    expect(uidsDe(await consultar('cliente=GOM%20an'))).toEqual(['B']);
    expect(uidsDe(await consultar(`cliente=${encodeURIComponent('PEÑA josé')}`))).toEqual(['A']);
    expect(await consultar('cliente=inexistente')).toEqual([]);
  });

  it.each(['', 'mes=2026-13', 'mes=2026-1', 'cliente=%20', 'mes=2026-12&cliente=ana', 'mes=2026-12&mes=2025-01'])(
    'Main Flow: GET /api/ventas?%s responde 400 (exige un solo parámetro válido)',
    async (query) => {
      const cookie = await sesion('ADMIN');
      expect((await pedir('GET', `/api/ventas?${query}`, { cookie })).status).toBe(400);
    }
  );
});
