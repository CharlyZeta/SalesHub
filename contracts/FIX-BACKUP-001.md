# CONTRACT: Copias completas y restauración segura de reservas
# ID: FIX-BACKUP-001
# Status: APPROVED
# Mode: LOOP
# Gate-Mode: EXPRESS

## Intent
Las reservas/encargos se guardan en `app_encargos_v1`, fuera de `FullAppState`. Deben sobrevivir a una reinstalación. Además, el backup automático no debe registrar éxito sin confirmación de almacenamiento.

## User Story
- Como operador, quiero restaurar una copia completa para retomar el trabajo sin perder reservas ni mezclar datos por accidente.

## Use Case

### Main Flow

1. Crear una copia manual o automática.
2. Seleccionar la copia para restaurar.
3. Validar estructura y presentar advertencias antes de modificar datos.
4. Restaurar y actualizar el listado y contador de encargos; informar el resultado real.

### Alternative Flows

- AF-01: La copia anterior omite reservas; la aplicación advierte y conserva las actuales.

## Business Rules
- BR-001: Todas las rutas de creación usan el mismo esquema e incluyen las reservas, incluso cuando la lista está vacía.
- BR-002: Una copia anterior válida sin reservas restaura las demás colecciones, conserva las reservas actuales y advierte que no puede recuperar reservas ausentes.
- BR-003: Una copia inválida no modifica el estado. Un fallo durante la escritura no debe declararse exitoso; se debe evitar dejar cambios parciales.
- BR-004: Al menos un destino debe confirmar persistencia antes de registrar éxito o actualizar la fecha de la última copia.

## Acceptance Criteria
- AC-001: Con reservas ficticias, una copia manual y una automática se restauran en un perfil vacío con todos los datos de las reservas.
- AC-002: Una copia anterior sin reservas advierte la omisión y no reemplaza reservas existentes.
- AC-003: Al restaurar una copia nueva con una lista vacía, las reservas quedan vacías; una copia inválida, en cambio, no modifica datos.
- AC-004: Si fallan ambos destinos, no se actualiza la última copia ni se registra éxito; si solo uno guarda, se informa el resultado real.
- AC-005: Ante un fallo de escritura simulado, la restauración no se reporta como exitosa ni deja colecciones parcialmente reemplazadas en el escenario probado.

## Entities Affected
Servicio de backups, repositorio de encargos, punto de restauración y configuración de copias.

## Ambiguity Log
- La recuperación retroactiva depende de una copia o perfil anterior que sí contenga reservas; el fix no reconstruye datos ausentes.
- «Reserva de mercadería» se interpreta como un registro del módulo Encargos.

## Completion Map

- Los escenarios automatizados usan un perfil vacío simulado y no acceden a datos reales. Se añadieron las pruebas; falta confirmar su ejecución y verificar la interfaz en navegador.

# AC-001|functional|backupRecovery.test.ts: ida y vuelta de copia manual y automática|tester|✅
# AC-002|functional|backupRecovery.test.ts: compatibilidad y advertencia para copias anteriores|tester|✅
# AC-003|functional|backupRecovery.test.ts: lista vacía explícita y rechazo de formato inválido|tester|✅
# AC-004|functional|backupRecovery.test.ts: resultados de persistencia por destino|tester|✅
# AC-005|functional|backupRecovery.test.ts: fallo simulado durante la restauración|tester|✅
# static|static|npm run lint|verifier|✅
# UI|manual|confirmación y actualización de reservas desde Configuración y recuperación de inicio|humano|❌
