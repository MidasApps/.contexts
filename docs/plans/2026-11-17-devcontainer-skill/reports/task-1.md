# Task 1 — ADR 0006 e atualização da doutrina Alpine → Debian slim

- **Status:** DONE_WITH_CONCERNS
- **Commit:** `3cdf83eb` — `docs(contexts): adopt debian slim docker base and dev/prod stages` (branch `feat/devcontainer-skill`)

## Contexts lidos
- `.claude/skills/using-ddc/SKILL.md`, `.claude/skills/decisions/SKILL.md`
- `.contexts/engineering/decisions/README.md`, `0004-...md`, `0005-...md` (formato), headers de 0001/0002 (formato de `Superseded in part by`)
- `.contexts/engineering/stacks/runtime/node@26.md` (linhas 1–30, 255–290)
- `.claude/skills/deploy/SKILL.md`, `.contexts/engineering/MEMORY.md` (linhas 1–50, 150–164)
- Plano: Global Constraints + Task 1; spec §1–§4

## Arquivos
- Create: `.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md` — MADR completo (Context → Decision Drivers → Considered Options → Pros and Cons → Decision Outcome → Consequences → References), status `accepted`, data 2026-11-17, tags `engineering`/`stacks`/`docker`/`devcontainer`, `Supersedes: 0004 (in part: imagem node:26-alpine)`. Três opções (Alpine em tudo; Alpine prod + Debian dev; Debian slim em tudo — escolhida). Decisão em 3 itens conforme o plano; consequências incluem imagens maiores, fim de musl×glibc, migração via skill com diff, E1 intocada.
- Modify: `0004-...md` — só a linha de header `Superseded in part by: [0006] (imagem Docker node:26-alpine → node:26.10.0-trixie-slim)`. Corpo intacto.
- Modify: `decisions/README.md` — linha 0006 no índice; status da 0004 "accepted; imagem Docker superseded pela 0006"; `last_updated: 2026-11-17`.
- Modify: `stacks/runtime/node@26.md` — linha 268 (`node:26.10.0-trixie-slim`, link para ADR 0006) e bloco dockerfile (`FROM node:26.10.0-trixie-slim AS base`).
- Modify: `.claude/skills/deploy/SKILL.md` linha 20 — `node:26.10.0-trixie-slim`, ADR 0006.
- Modify: `MEMORY.md` — linha "ADRs:" ganha 0006.

## Verificação (evidência)
- Tag existe: `curl -s -o /dev/null -w "%{http_code}" https://hub.docker.com/v2/repositories/library/node/tags/26.10.0-trixie-slim` → `200`.
- `grep -rn "alpine" .contexts .claude` → 5 ocorrências, todas históricas:
  - `0004:8` (header Superseded in part by, citando o que foi substituído)
  - `0004:18` (corpo aceito da 0004, não editável)
  - `0006:7`, `0006:11`, `0006:27` (0006 citando o que substitui / opção considerada)
  - Nenhuma ocorrência restante em `node@26.md` ou `deploy/SKILL.md`.
- `ls .contexts/engineering/decisions/0006-*` → `0006-devcontainer-multi-stage-debian-base.md`.
- Links relativos: alvos de `0006` (`0004-...md`), README (`0006-...md`), `node@26.md` (`../../decisions/0006-...md`) e MEMORY (`decisions/0006-...md`) existem (`test -f` OK para todos).
- `git show --stat HEAD` → só os 6 arquivos da Task 1; `app/firebase.json` e `docs/` não staged.
- Progress ledger: **não** atualizado (instrução do controller).

## Concerns
1. **Escopo levemente ampliado em `MEMORY.md`:** além da linha "ADRs:", a seção `## Decisions` passou de "5 ADRs" para "6 ADRs" e ganhou a entrada 0006, para não deixar a própria MEMORY inconsistente. Reverter se o reviewer quiser estritamente só a linha "ADRs:".
2. **Status `accepted` direto:** o plano pede `accepted`; a skill `decisions` sugere `proposed` → `accepted` no merge. Segui o plano.
3. Fora do escopo, não tocado: `decisions/SKILL.md` ainda diz "existentes: 0001–0004" (já desatualizado antes desta task, 0005 existe); `CLAUDE.md`/`using-ddc` listam ADRs até 0005; `node@26.md` frontmatter `last_updated` continua 2026-09-28. Candidatos a follow-up.
