# CONTRACT: Hora fiel de la sincronización programada de WooCommerce
# ID: FIX-WOO-HORA-001
# Status: RESOLVED
# Mode: LOOP
# Gate-Mode: EXPRESS
# Approved-By: usuario («adelante», 2026-11-18)

## Intent
La hora local mostrada no coincide con la esperada. El servidor calcula el próximo horario informado desde el último éxito, pero el temporizador usa el último intento y el backoff cuando hay fallos. Diagnosticar por separado presentación y ejecución real.

## User Story
- Como operador, quiero ver cuándo se intentará la próxima sincronización en la hora de mi local para saber si el automatismo está funcionando.

## Use Case

### Main Flow

1. Activar la sincronización y definir el intervalo.
2. Consultar el estado en la aplicación.
3. Ver la próxima ejecución estimada o próximo reintento, según el estado efectivo del programador.

### Alternative Flows

- AF-01: Falla la sincronización; la hora informada corresponde al próximo reintento.

## Business Rules
- BR-001: La programación sigue siendo por intervalo, no por hora fija del día.
- BR-002: El cálculo del siguiente intento informado y la decisión de ejecutar deben compartir la misma regla; considerar el tick real del temporizador.
- BR-003: Conservar timestamps absolutos en persistencia y convertir solo para mostrar en `America/Argentina/Buenos_Aires`.
- BR-004: La app distingue sincronización deshabilitada, primera ejecución, intervalo normal y reintento; no muestra una hora vencida como próxima válida.

## Acceptance Criteria
- AC-001: Con reloj controlado, el programador no ejecuta antes de que corresponda y lo hace al primer tick habilitado, sin depender de la zona del proceso.
- AC-002: Tras un fallo, la próxima hora refleja el backoff real y al recuperarse vuelve al intervalo normal.
- AC-003: Una hora UTC conocida se muestra correctamente en Buenos Aires, incluso al cruzar medianoche y con otra zona configurada en el sistema de prueba.
- AC-004: La interfaz no confunde una primera ejecución o una programación deshabilitada con una fecha anterior.

## Entities Affected
Programador de WooCommerce, API de estado, modo navegador y vistas de estado de sincronización.

## Ambiguity Log
- Zona aprobada: Buenos Aires. No se recibió un ejemplo del incidente en la PC; presentación, estado y ejecución se verifican por separado.

## Completion Map
# AC-001|functional|reloj controlado e intervalo efectivo|tester|✅
# AC-002|functional|estado y ejecución con backoff|tester|✅
# AC-003|functional|formato de zona con cambio de fecha|tester|✅
# AC-004|functional|estado inicial y deshabilitado|tester|✅
