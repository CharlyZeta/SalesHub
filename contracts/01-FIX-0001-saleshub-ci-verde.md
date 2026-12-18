# CONTRACT: CI en verde — SalesHub

# ID: FIX-0001

# Status: RESOLVED

# Mode: LOOP

# Nota de cierre: Supersedido por FIX-CI-001..003 y aplicación de Prettier (`2d982d9`, `1b8558f`). CI y formato en verde.

# Gate-Mode: EXPRESS

# Repo: CharlyZeta/SalesHub

# Bloque: 0 — Crítico

# Orden: 1 de 16

# Esfuerzo: ~5 min de fix + ~10 min de verificación

# Depende de: nada

# Bloquea a: FEAT-0007 (badge de CI en el perfil)

## Intent

El repositorio con más actividad del portfolio (69 commits en los últimos 90 días) muestra
un badge de CI en rojo. Es lo primero que ve un reclutador que ordena por actividad, y un
badge rojo se lee como "no pasa", no como "no lo configuré".

El objetivo no es solo arreglar el step que falla hoy, sino **descubrir los que fallan detrás**:
el pipeline corta en Prettier, así que los 4 steps siguientes nunca se ejecutaron.

## Evidencia

Run fallido del 2026-10-20 ([actions/runs/39434604655](https://github.com/CharlyZeta/SalesHub/actions/runs/39434604655)):

```
✅ Set up job
✅ Checkout repository
✅ Setup Node.js
✅ Install dependencies
✅ Typecheck & Lint (tsc + ESLint)
❌ Format check (Prettier)          ← acá corta
⏭️ Mapa del código actualizado       (skipped)
⏭️ Dependencias circulares (madge)   (skipped)
⏭️ Run Automated Tests (Vitest)      (skipped)
⏭️ Build Production Bundle           (skipped)
```

Además hay **3 runs consecutivos fallidos** (17, 19 y 20 de octubre), o sea que no es un
fallo puntual: es el estado normal del repo.

## Current Behavior

`npm run format:check` devuelve exit code distinto de 0 porque hay archivos que no cumplen
el formato de Prettier. El workflow se corta en ese step y los tests nunca corren.

## Expected Behavior

El workflow completo llega al final con todos los steps en `success`, y el badge del README
queda verde.

## Reglas de la campaña

- **BR-001:** El commit de formateo va **solo**, sin cambios de lógica. Un diff de formateo
  mezclado con features es un infierno de revisar y no demuestra criterio.
- **BR-002:** No se desactiva ningún step del CI para que pase. Si algo no puede pasar, se
  arregla o se documenta.
- **BR-003:** No se usa `--write` sobre archivos generados (`dist/`, `node_modules/`).

## Acceptance Criteria

- **AC-001:** GIVEN el repo SalesHub en `master` WHEN consulto el último run del workflow
  "CI/CD Pipeline - SalesHub" THEN el badge está **verde** y el step "Format check (Prettier)"
  figura en `success`.
- **AC-002:** GIVEN ese mismo run WHEN abro el detalle THEN los 5 steps posteriores a Prettier
  (map:check, deps:circular, Vitest, Build) **no** figuran como `skipped`.
- **AC-003:** GIVEN el historial WHEN miro el commit de formateo THEN es un único commit cuyo
  mensaje empieza con `style:` y no modifica lógica de negocio.
- **AC-004:** GIVEN la rama `master` WHEN corro `npm run format:check` localmente en una copia
  limpia THEN devuelve exit code 0.

## Pasos

### 1. Clonar y verificar estado

```powershell
New-Item -ItemType Directory -Force -Path "E:\Propios\portfolio" | Out-Null
git clone https://github.com/CharlyZeta/SalesHub.git "E:\Propios\portfolio\SalesHub"
cd "E:\Propios\portfolio\SalesHub"
git status --porcelain     # debe estar vacío
```

### 2. Instalar dependencias exactamente como el CI

```powershell
npm ci
```

### 3. Reproducir el fallo

```powershell
npm run format:check
```

Tenés que ver la lista de archivos con formato incorrecto y un exit code distinto de 0.
Esa lista es el "antes" del contrato.

### 4. Aplicar el formato

```powershell
npm run format
```

Si el script `format` no existe en `package.json`, usá:

```powershell
npx prettier --write .
```

### 5. Confirmar

```powershell
npm run format:check      # debe salir en 0
```

### 6. **Correr el resto del pipeline localmente antes de pushear**

Este es el paso que evita 4 iteraciones de CI. El CI cortaba en Prettier, así que estos
steps no se ejecutaron nunca en ese run:

```powershell
npm run map:check
npm run deps:circular
npm test
npm run build
```

**Si alguno falla, no lo arregles acá**: anotalo en el `## Ambiguity Log` de este contrato con
la salida del error, commiteá el formato igual y abrí un `FIX` aparte. El objetivo de este
contrato es el formato; mezclar causas distintas rompe la trazabilidad.

> Ojo con `map:check`: verifica que un "mapa del código" esté actualizado. Si falla, es porque
> hay que regenerarlo con el script que corresponda — probablemente `npm run map`.

### 7. Commit y push

```powershell
git add -A
git commit -m "style: aplicar Prettier a todo el arbol y verificar en CI"
git push origin master
```

### 8. Verificar en GitHub

```powershell
gh run list --repo CharlyZeta/SalesHub --limit 3
```

Si no tenés `gh` instalado, andá directo a:
`https://github.com/CharlyZeta/SalesHub/actions` y mirá el run nuevo.

## Verificación

| AC     | Cómo se verifica                                      | Esperado                       |
| ------ | ----------------------------------------------------- | ------------------------------ |
| AC-001 | Actions → último run → step "Format check (Prettier)" | `success`                      |
| AC-002 | Mismo run → lista de steps                            | ningún `skipped`               |
| AC-003 | `git log -1 --stat`                                   | 1 commit, mensaje `style: ...` |
| AC-004 | `npm run format:check` local                          | exit 0                         |

## Definition of Done

- [ ] Prettier pasa localmente.
- [ ] Prettier pasa en CI.
- [ ] El run completo llega al Build en `success` (o los fallos posteriores quedan documentados en el Ambiguity Log como FIX aparte).
- [ ] El badge del README de SalesHub se ve verde.
- [ ] Registro actualizado en `00-INDICE.md`.

## Rollback

```powershell
git revert --no-edit HEAD
git push origin master
```

El formateo es reversible sin pérdida porque no toca lógica (BR-001).

## Ambiguity Log

- [ ] _(si `map:check`, `deps:circular`, `test` o `build` fallan, pegar acá la salida y abrir FIX aparte)_
- [ ] _(si el proyecto tiene archivos que Prettier no debe tocar, agregar `.prettierignore` y anotarlo)_

## Completion Map

```
# AC-001|verificacion:badge-verde-ci|humano|⬜
# AC-002|verificacion:steps-completos|humano|⬜
# AC-003|verificacion:commit-unico|humano|⬜
# AC-004|comando:npm-run-format-check|humano|⬜
```
