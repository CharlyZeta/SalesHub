/**
 * Crea un usuario del servidor en data/usuarios.json (FEAT-ENTREGAS-001).
 *
 * Uso (en el servidor):
 *   node scripts/crear-usuario.mjs <usuario> <ADMIN|OPERADOR|REPARTO>
 *
 * La contraseña se pide por teclado (o se lee de stdin), nunca como argumento.
 * DATA_DIR cambia el directorio de datos, igual que en server.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { crearCredencial, MAX_USUARIO_CARACTERES, ROLES } from '../server-ventas.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ? path.resolve(raiz, process.env.DATA_DIR) : path.join(raiz, 'data');
const archivo = path.join(dataDir, 'usuarios.json');

function fallar(mensaje) {
  console.error(mensaje);
  process.exit(1);
}

function pedirPassword() {
  const silencio = new Writable({ write: (_parte, _enc, listo) => listo() });
  const terminal = Boolean(process.stdin.isTTY);
  const rl = readline.createInterface({ input: process.stdin, output: silencio, terminal });
  if (terminal) process.stdout.write('Contraseña: ');
  return new Promise((resolve) => {
    rl.once('line', (linea) => {
      resolve(linea);
      rl.close();
      if (terminal) process.stdout.write('\n');
    });
    rl.once('close', () => resolve(''));
  });
}

const [usuario, rol] = process.argv.slice(2);
if (!usuario || !ROLES.includes(rol)) {
  fallar(`Uso: node scripts/crear-usuario.mjs <usuario> <${ROLES.join('|')}>`);
}

if (usuario.length > MAX_USUARIO_CARACTERES) {
  fallar(`El nombre de usuario admite hasta ${MAX_USUARIO_CARACTERES} caracteres.`);
}

let usuarios = [];
if (fs.existsSync(archivo)) {
  try {
    usuarios = JSON.parse(fs.readFileSync(archivo, 'utf-8'));
  } catch {
    usuarios = null;
  }
  // No se pisa un archivo corrupto: podría contener usuarios recuperables.
  if (!Array.isArray(usuarios)) fallar(`${archivo} está corrupto: revisalo antes de continuar.`);
}
if (usuarios.some((u) => u.usuario === usuario)) fallar(`El usuario "${usuario}" ya existe.`);

const password = await pedirPassword();
if (!password) fallar('La contraseña no puede estar vacía.');

usuarios.push({ usuario, rol, ...crearCredencial(password) });
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(`${archivo}.tmp`, JSON.stringify(usuarios, null, 2), { encoding: 'utf-8', mode: 0o600 });
fs.renameSync(`${archivo}.tmp`, archivo);
console.log(`Usuario "${usuario}" (${rol}) creado en ${archivo}`);
