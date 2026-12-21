---
name: writing-plans-ddc
description: >
  Use quando houver spec/requisitos multi-step antes de implementar — plano bite-sized
  com Global Constraints da MEMORY, contexts obrigatórios por task e steps testáveis.
  Keywords: plan, plano, implementation plan, writing plans, tasks, checklist.
---

# Writing Plans (DDC)

Escreve plano de implementação para um executor com **zero contexto** do monorepo e
gosto duvidoso: paths exatos, contexts a ler, código/testes onde couber, DRY, YAGNI, TDD.

**Announce:** “Using writing-plans-ddc to create the implementation plan.”

**Pré-requisito:** `using-ddc` — classifique o pedido e leia SSOT relevante antes de planejar.
Se ainda não há design/spec e a feature é net-new, alinhe escopo (e skill `sdd` / tech-lead) antes.
Pedido ambíguo → uma pergunta por vez antes de escrever o plano; decisão durável → skill `decisions`.

## Onde salvar

```
docs/plans/YYYY-MM-DD-<feature-kebab>.md                     # plano ({PLAN_PATH})
docs/plans/YYYY-MM-DD-<feature-kebab>/reports/task-<N>.md    # report do implementer ({REPORT_PATH})
docs/plans/YYYY-MM-DD-<feature-kebab>/reports/task-<N>.diff  # diff da task ({DIFF_PATH}: `git diff <BASE_SHA>..<HEAD_SHA> > ...`)
docs/plans/YYYY-MM-DD-<feature-kebab>/progress.md            # ledger do plano (o SessionStart mostra o final dele)
```

- Planos são **efêmeros** (execução). Não são SSOT.
- Doutrina durável (API, schema, produto) → `.contexts/` ou ADR em `engineering/decisions/`.
- Cada plano **linka** `@.contexts/...` em vez de copiar doutrina.

## Header obrigatório

```markdown
# [Feature] Implementation Plan

> **For agentic workers:** Use skill `using-ddc` before coding. Execute inline or delegated;
> when delegated, use the templates in `writing-plans-ddc` (implementer + task-reviewer) and
> dispatch the **Agent** named on each task. Track progress in `docs/plans/YYYY-MM-DD-<feature-kebab>/progress.md`.

**Goal:** [uma frase]

**Non-goals:** [o que fica de fora]

**Critérios de aceite:** [verificáveis, um por linha]

**Architecture:** [2–3 frases]

**Tech Stack:** [pins — copiar de MEMORY, não inventar versões]

## Global Constraints

- Pins copiados de `@.contexts/engineering/MEMORY.md` no dia do plano (ex. 2026-09-28: Node 26.10.0 / TypeScript 7.0.2 / ESLint 9.39.5 / Next 16.3.6 / React 19.3.0 / Zod 4.6.5 / Vitest 5.0.2 / Playwright 1.63.0; Functions em `nodejs24`)
- Pacote fora do `latest` só se houver linha de exceção no ADR 0004 (E1–E5); incompatibilidade nova → reportar, não improvisar pin
- [contratos e rules que amarram o plano — paths @.contexts exatos]
- [compliance / multi-tenant / region se aplicável]

---
```

## Por task

```markdown
### Task N: [nome]

**Agent:** backend | frontend | full-stack | data-architect | qa | devops  <!-- obrigatório na execução delegada; na inline é referência -->

**Contexts (Read first):**
- `@.contexts/engineering/...`
- `@.contexts/engineering/...`

**Files:**
- Create: `exact/path`
- Modify: `exact/path`
- Test: `exact/path`

**Interfaces:**
- Consumes: ...
- Produces: ...

- [ ] **Step 1: Read contexts** — listar paths (não pular)
- [ ] **Step 2: Write failing test** (se comportamento novo)
- [ ] **Step 3: Run test — expect FAIL**
- [ ] **Step 4: Minimal implementation**
- [ ] **Step 5: Run test — expect PASS** (+ typecheck se TS)
- [ ] **Step 6: Append progress ledger**
- [ ] **Step 7: Commit** (Conventional Commits)

**Verify (verification-before-completion):**
- Comando(s): `...`
- Expected: ...
```

## Regras do plano

- Sem TBD / “add validation” / “similar to Task N” sem código
- Paths reais (Glob se incerto)
- Process skills first; stack skills depois
- Task = unidade com ciclo de teste e review possível
- Se o spec cobrir vários subsistemas independentes: **planos separados**

## Self-review do plano

1. Toda requirement do spec tem task?
2. Global Constraints batem com MEMORY (versões)?
3. Cada task tem Contexts obrigatórios? Se a execução puder ser delegada, cada task tem **Agent:**?
4. Placeholders? Eliminar.

## Handoff

Após salvar o plano, oferecer:

1. **Subagent-driven** (recomendado) — por task, despache `Agent(subagent_type=<Agent da task>, prompt=implementer-brief preenchido)`;
   revise com `Agent(subagent_type=code-reviewer, prompt=task-reviewer-brief preenchido)`.
   Templates: `implementer-brief.md`, `task-reviewer-brief.md` nesta pasta. `{PLAN_PATH}`, `{REPORT_PATH}` e `{DIFF_PATH}` seguem os paths de **Onde salvar**.
2. **Inline** — executar na sessão com checkpoints e `verification-before-completion`.

## Progress ledger

Após cada task completa e review limpa, append no ledger do plano,
`docs/plans/YYYY-MM-DD-<feature-kebab>/progress.md` (um ledger só; depois de compact ou resume,
confie nele e no `git log`, não na memória do chat):

```markdown
- YYYY-MM-DD | Task N complete | plan: docs/plans/... | commits: abc..def | review: clean
```

## Referências

- `@.contexts/engineering/MEMORY.md`
- `@.contexts/engineering/decisions/0001-ddc-engineering-baseline-and-harness-enforcement.md` (harness, plans, ledger)
- `@.contexts/engineering/decisions/0003-cross-doc-convention-conflicts-resolved.md` (qual doc vence)
- `@.contexts/engineering/decisions/0004-latest-stable-baseline-and-documented-exceptions.md` (versões)
- `@.contexts/engineering/decisions/0006-single-agentic-flow.md` (ledger do plano, agente por task na execução delegada)
- `@.contexts/engineering/practices/sdd.md` / skill `sdd`
- Skills: `using-ddc`, `verification-before-completion`, `tdd`
