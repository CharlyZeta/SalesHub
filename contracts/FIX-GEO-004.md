# CONTRACT: Localizador geográfico usable al editar y con coordenadas pegables
# ID: FIX-GEO-004

# Status: APPROVED
# Mode: LOOP
# Gate-Mode: EXPRESS
# Approved-By: Gerardo
# Approved-At: 2026-11-26T15:23:53.634Z
# Approved-Hash: 2fc8703e4b60

## Intent

- **Objetivo:** que el localizador de `SaleLocationMap` vuelva a geocodificar cuando cambia el domicilio de una venta en edición, acepte coordenadas pegadas, informe correctamente los estados de Google Geocoding y no descuente cuota en consultas fallidas.
- **Problema confirmado en código (2026-11-26):**
  1. El autoguardado del efecto de debounce (`src/components/SaleLocationMap.tsx:179-186`) sale temprano si `coordinates` ya tiene valor: al editar una venta existente, cambiar el domicilio no reubica el pin.
  2. No existe parser de coordenadas: pegar `-27.123, -55.987` en el buscador produce `ZERO_RESULTS`.
  3. `incrementStoredGoogleMapsUsage()` corre apenas llega la respuesta HTTP (`líneas 88-91`), antes de evaluar `data.status`: las claves inválidas consumen cupo mensual.
  4. El `status` de Google se ignora: `REQUEST_DENIED` / `OVER_QUERY_LIMIT` se muestran como "No se encontraron coordenadas", ocultando la causa real.

## User Story

- Como operador del local, quiero que el mapa siga al domicilio que escribo y poder pegar coordenadas directas, para ubicar la entrega sin adivinar qué falló.

## Use Case

**Actor:** Operador de mostrador

**Goal:** localizar correctamente la entrega al crear o editar una venta

### Main Flow

1. El operador abre "Ver Mapa" en el formulario de venta.
2. Escribe o edita el domicilio; tras el debounce (1,5 s) el mapa geocodifica la nueva dirección y mueve el pin, incluso si la venta ya tenía coordenadas guardadas.
3. Alternativamente, pega coordenadas ("lat, lng") en el buscador manual y presiona Buscar/Enter.
4. El componente parsea las coordenadas, valida rango (-90..90 / -180..180), fija el pin sin llamar a Google y sin consumir cuota.
5. Ante un `status` de Google distinto de `OK`, el mensaje en pantalla distingue la causa (clave rechazada, cuota agotada, solicitud inválida, sin resultados).

### Alternative Flows

- AF-01: `REQUEST_DENIED` → se muestra "Clave de API rechazada por Google" + `error_message`; no se descuenta cuota.
- AF-02: `OVER_QUERY_LIMIT` (HTTP 429 o status) → se informa límite de Google; no se descuenta cuota local.
- AF-03: coordenadas fuera de rango o mal formadas → mensaje "Coordenadas inválidas" sin red.
- AF-04: venta nueva sin `coordinates` → comportamiento actual conservado (autobúsqueda al escribir domicilio).

## Business Rules

- BR-001: La geocodificación automática se dispara cuando la dirección compuesta (`address, city, province`) difiere de la última dirección efectivamente buscada; no depende de si `coordinates` está vacío.
- BR-002: Un string reconocible como par de coordenadas se resuelve localmente (sin fetch, sin cuota); el formato acepta separadores `,` o espacio, decimales `.` o `,` solo si no hay ambigüedad de coma decimal, y sufijos de hemisferio opcionales.
- BR-003: La cuota mensual (`googleMapsUsage`) solo se incrementa cuando la respuesta de Google trae `status === 'OK'`.
- BR-004: Los estados de Google se traducen a mensajes distintos en `statusText` y quedan en `addSystemLog('WARN'|'ERROR', 'Maps', …)` con el status original.
- BR-005: No cambian el contrato de datos persistido (`entregaCoordenadas = { lat, lng }`), ni el arrastre del pin, ni el envío por WhatsApp.

## Acceptance Criteria

- AC-001: GIVEN una venta existente con coordenadas guardadas WHEN cambio el domicilio en el formulario THEN tras el debounce se geocodifica la nueva dirección y el pin se mueve.
- AC-002: GIVEN el buscador manual WHEN pego "-27.471234, -58.821456" (o variantes con ° y hemisferio S/O) THEN el pin se posiciona sin petición de red y sin consumir cuota.
- AC-003: GIVEN coordenadas pegadas fuera de rango WHEN pulso Buscar THEN veo "Coordenadas inválidas" y no ocurre fetch.
- AC-004: GIVEN una clave inválida WHEN la geocodificación responde `REQUEST_DENIED` THEN el mensaje indica rechazo de clave con el detalle de Google y el contador de cuota NO aumenta.
- AC-005: GIVEN una respuesta `OK` WHEN termina la geocodificación THEN la cuota aumenta exactamente en uno y el pin se mueve.
- AC-006: GIVEN una venta nueva sin coordenadas WHEN escribo domicilio THEN se mantiene la autobúsqueda con debounce actual.

## Entities Affected

- `src/components/SaleLocationMap.tsx` — efecto de autogeocodificación, parser de coordenadas, manejo de status.
- `src/utils/googleMapsService.ts` — helper puro `parseCoordinatesInput(text)` y clasificación de status (funciones puras testeables).
- `src/__tests__/googleMapsService.test.ts` — nuevos casos del parser y statuses.
- `src/__tests__/saleLocationMap.test.ts` (nuevo) — pruebas de lógica del componente con mocks de fetch/localStorage.

## Inferred Assumptions

- [x] AS-01: El formato de coordenadas a soportar es `"lat, lng"` (también `"lat lng"` y con símbolos de grado/hemisferio S/N/E/O); no se requiere soporte de formato GPX ni enlaces de Google Maps.
- [x] AS-02: Al editar y geocodificar una dirección nueva, las coordenadas viejas se reemplazan (el operador puede seguir corrigiendo arrastrando el pin).
- [x] AS-03: La comparación de "dirección cambió" usa el string compuesto normalizado (trim), no hash; basta para el caso de uso.

## Ambiguity Log

- [x] ¿Regeocodificar siempre al abrir una venta editada? → No: solo cuando la dirección efectiva difiere de la última buscada (evita gastar cuota al abrir).
- [x] ¿Descuento de cuota en respuestas no-OK? → No: solo `OK` consume cupo (BR-003).
- [x] ¿Cambiar el debounce de 1,5 s? → No forma parte de este fix.

## Completion Map

# generated: 2026-11-26T12:40:00-03:00

# AC-001|functional|regeocodificación al editar domicilio|tester|❌
# AC-002|functional|parser de coordenadas pegadas sin red|tester|❌
# AC-003|functional|coordenadas fuera de rango sin fetch|tester|❌
# AC-004|functional|REQUEST_DENIED sin consumo de cuota|tester|❌
# AC-005|functional|OK incrementa cuota exactamente uno|tester|❌
# AC-006|functional|autobúsqueda en venta nueva|tester|❌
# static|static|npm run lint|verifier|❌
# static|static|npm test|verifier|❌
