# Contratos SDD-GL — SalesHub

Carpeta de especificaciones ejecutables bajo el protocolo **Spec-Driven Development with Gate/Loop (SDD-GL v0.7.0)**.

Todo nuevo desarrollo o fix se formaliza en un contrato (`contracts/FIX-ÁREA-NNN.md` o `contracts/FEAT-ÁREA-NNN.md`) con las secciones:

- **Header**: ID, Status (`DRAFT` | `APPROVED` | `RESOLVED`), Mode (`GATE` | `LOOP`), Gate-Mode (`EXPRESS` | `STRICT`), y huella de aprobación (`Approved-By`, `Approved-At`, `Approved-Hash`)
- **Depends On**: Contratos previos requeridos (si aplica)
- **Intent & User Story**: Objetivo concreto (una sola historia por contrato) y síntoma a resolver
- **Use Case**: Actor, Goal, Main Flow (hasta 9 pasos), Alternative Flows (`AF-XX`, hasta 5)
- **Business Rules**: Invariantes verificables (`BR-XXX`, hasta 7)
- **Acceptance Criteria**: Criterios `GIVEN/WHEN/THEN` (`AC-XXX`, hasta 8)
- **Technical Decisions / Entities Affected / Inferred Assumptions**: Decisiones de implementación, archivos impactados y supuestos trazados
- **Ambiguity Log**: Puntos de duda resueltos por el humano antes del loop
- **Completion Map**: Lista atómica por capas (`functional`, `static`, `security`, `arch`) y estado (`❌` | `⏳` | `✅`)

## Comandos del CLI SDD-GL

```powershell
sdd status                                          # estado de todos los contratos
sdd new "<título>" --type FEAT --area <ÁREA>        # crear contrato nuevo (FEAT|FIX)
sdd validate <ID>                                   # validación de Gate (checklist + contradicciones)
sdd approve <ID> --yes                              # aprobación humana (HO-Gate) con hash del spec
sdd review                                          # cobertura BR/AC sobre src/__tests__
sdd dashboard                                       # genera .sdd/dashboard.html
```

## Regla del HO-Gate

El humano es el único que puede autorizar el paso a ejecución autónoma:
`Status: DRAFT → APPROVED` + `Mode: GATE → LOOP`.
