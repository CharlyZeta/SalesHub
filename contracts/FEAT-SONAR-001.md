# CONTRACT: Análisis SonarQube local bajo demanda para SalesHub
# ID: FEAT-SONAR-001

# Status: DRAFT

# Mode: GATE

# Gate-Mode: EXPRESS

## Intent

- **Objetivo:** disponer de un análisis estático opcional, reproducible y sin envío de datos sensibles, ejecutable mediante un comando del proyecto.
- **Problema:** el pipeline actual cubre tipos, ESLint, pruebas y build, pero no centraliza duplicación, deuda técnica ni cobertura en un informe navegable.

## User Story

- Como desarrollador de SalesHub, quiero analizar el código con SonarQube Community solo cuando lo pida, para revisar calidad sin afectar el desarrollo diario ni exponer respaldos o claves.

## Use Case

**Actor:** Desarrollador local

**Goal:** generar un informe de calidad a pedido

### Main Flow

1. El usuario inicia Docker Desktop y ejecuta `npm run analyze`.
2. El script construye el bundle y produce cobertura LCOV de las suites existentes.
3. El script verifica que SonarQube esté disponible; si falta, levanta el contenedor local con volumen persistente fuera del árbol versionado.
4. El escáner analiza únicamente fuentes propias y abre el panel en el navegador.

### Alternative Flows

- AF-01: Docker no está iniciado → el script informa cómo iniciarlo y termina sin modificar el repositorio.
- AF-02: la base de datos aún está levantando → el script reintenta durante un tiempo acotado y luego muestra el log del contenedor.
- AF-03: el análisis falla → se conserva el reporte anterior y el comando devuelve código distinto de cero.

## Business Rules

- BR-001: SonarQube queda estrictamente a pedido; ningún hook ni workflow lo ejecuta automáticamente.
- BR-002: Ninguna credencial se escribe en archivos versionados; el token local se guarda en `.env.sonarqube`, ignorado por Git.
- BR-003: Quedan excluidas `node_modules`, `dist`, `coverage`, `backups`, `data`, `logs`, `graphify-out`, `.superpowers`, `andreani-shipping` y artefactos generados.
- BR-004: Los volúmenes del contenedor viven fuera del repositorio para no contaminar el mapa ni los commits.
- BR-005: La primera corrida debe completar tests, escaneo y publicación sin errores antes de marcar el contrato como resuelto.

## Acceptance Criteria

- AC-001: GIVEN Docker iniciado WHEN ejecuto `npm run analyze` THEN el comando genera cobertura, analiza el proyecto y muestra la URL del informe.
- AC-002: GIVEN un análisis completado WHEN reviso SonarQube THEN el proyecto incluye tests unitarios y la métrica de cobertura publicada.
- AC-003: GIVEN rutas sensibles excluidas WHEN inspecciono el archivo de exclusión THEN no hay backups, datos de servidor, logs, builds ni cachés de agentes incluidos.
- AC-004: GIVEN Docker apagado WHEN ejecuto el análisis THEN falla con una instrucción clara y no deja procesos ni cambios parciales.
- AC-005: GIVEN el repositorio limpio WHEN comparo su estado después del análisis THEN no quedaron bases ni tokens en el árbol versionado.

## Entities Affected

- `package.json` — scripts de ciclo de vida del análisis.
- `sonar/docker-compose.yml` — servicio Community y volúmenes persistentes.
- `scripts/sonar-analyze.mjs` — orquestación local, espera y diagnóstico.
- `sonar/.sonarignore` — alcance seguro del escáner.
- `docs/FIXES.md` / `CHANGELOG.txt` — registro de la capacidad.

## Inferred Assumptions

- [x] AS-01: “a pedido” significa comando manual, no CI automático.
- [x] AS-02: se usa Community Build autohospedada elegida por el usuario.
- [x] AS-03: Docker Desktop puede iniciarse en esta PC con 13,9 GB totales; su disponibilidad se verificará durante la primera corrida.

## Ambiguity Log

- [x] ¿SonarQube Server o Community? → Community local gratuita.
- [x] ¿Analizar todo el árbol? → No; solo código propio, con exclusiones explícitas.

## Completion Map

# generated: 2026-11-24T00:00:00-03:00

# AC-001|functional|npm run analyze completa y muestra informe|humano|❌
# AC-002|functional|tests y cobertura publicados en SonarQube|verifier|❌
# AC-003|static|.sonarignore excluye PII y artefactos|verifier|❌
# AC-004|functional|Docker apagado produce error claro|tester|❌
# AC-005|static|git status confirma árbol limpio tras análisis|verifier|❌
