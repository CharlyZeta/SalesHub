# CONTRACT: Publicar los fixes de seguridad pendientes

# ID: FIX-SEC-001

# Repo: CharlyZeta/SalesHub

# Local: D:\ProyectosDual\Ventas\Registro-de-ventas (rama master)

# Status: RESOLVED

# Mode: LOOP

# Nota de cierre: Commits de seguridad (`1f27acc`, `9dabc46`) ya publicados en `master` y `origin/master`.

# Gate-Mode: EXPRESS

# Pendiente: 1 de 1

> **Destino:** copiar a `SalesHub/contracts/FIX-SEC-001.md`
> Este repo usa IDs con nombre (`FEAT-AUTH-002`, `FIX-BUDGET-001`), no numéricos.

## Contexto

El CI está en verde (run 24, después de tu fix de Prettier) y el repo tiene 10 topics y licencia MIT.
Pero el clon local tiene **2 commits de seguridad sin publicar**, así que el verde de GitHub
corresponde a código que **no** los incluye:

```
686407f fix(security): sync only timeout field to avoid credential persistence bypass
13983df fix(security): sync secConfig to global config for immediate auto-lock timeout
```

Uno de ellos corrige un **bypass de persistencia de credenciales**. Ese es el tipo de fix que no
debería quedarse en una máquina.

## Pendiente

1. ⬜ **Revisar y pushear los 2 commits**

   ```powershell
   cd "D:\ProyectosDual\Ventas\Registro-de-ventas"
   git log --oneline origin/master..HEAD
   git status --porcelain        # hay 3 archivos con cambios sin commitear: no se mezclan
   git push origin master
   ```

   Los 3 archivos sueltos no entran en este push: quedan como están.

2. ⬜ **Verificar que el CI siga verde con los fixes**

   ```
   https://github.com/CharlyZeta/SalesHub/actions
   ```

   El workflow "CI/CD Pipeline - SalesHub" corre Prettier → map:check → madge → Vitest → build.
   Si Prettier falla por los archivos nuevos, es un `style:` aparte, no un revert.

## Verificación

```powershell
git -C "D:\ProyectosDual\Ventas\Registro-de-ventas" rev-list --count origin/master..HEAD
```

Debe dar `0`. Y el último run en Actions en `success`.

## Completion Map

```
# 1|verificacion:commits-pusheados|humano|⬜
# 2|verificacion:ci-verde|humano|⬜
```
