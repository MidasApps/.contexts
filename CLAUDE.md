# Projeto sob DDC Framework v1.1.1

## Negócio e produto (leitura sob demanda, sem import)
- `.contexts/business/` e `.contexts/product/` são lidos quando a tarefa toca o tema. O projeto volta a importar aqui só o arquivo que preencheu e quer sempre ativo.
- Arquivo com `status: template` no frontmatter é indefinido: não invente, declare a lacuna.
- Uma subpasta `.contexts/product/<produto>/` vence o template da raiz (ADR 0003: o mais específico vence).
- Até o projeto preencher: todo dado de usuário é PII sob LGPD; UI em Tailwind 4 + shadcn `new-york` com Radix, sem inventar tokens; copy neutra, clara e sem gíria.

## Rules, skills, agents e hooks
- Rules em `.claude/rules/`: sem `paths` carregam em todo turn; com `paths`, quando o arquivo bate o glob.
- Skills em `.claude/skills/<name>/SKILL.md` (invoque pelo `name:`); agents em `.claude/agents/`.
- Hooks em `.claude/settings.json`: session-start-announce (resumo + estado), guard-conventional-commit e guard-trunk (bloqueiam), close-merged-worktree (fecha worktree e branch após o merge, só com prova) e check-claude-md-size.

## Princípio operacional
Não duplique nada. Sempre referencie via `@.contexts/...`. Atualize o `.contexts/`
como single source of truth; `.claude/` apenas operacionaliza.

**Fluxo:** skill `using-ddc` → multi-step: `writing-plans-ddc` → execução inline ou delegada (na delegada, por task, `Agent(subagent_type=<Agent da task>)` com o implementer-brief e revisão com `code-reviewer`) → ledger `docs/plans/<YYYY-MM-DD-slug>/progress.md` → `verification-before-completion` antes de dizer pronto → PR e `gh pr merge --squash` com checks verdes (fechamento: skill `pull-requests`).

**Superpowers:** neste projeto o fluxo é o do DDC. Não use superpowers:brainstorming, writing-plans, subagent-driven-development, executing-plans, using-git-worktrees nem finishing-a-development-branch, mesmo se o plugin for religado no `settings.local.json`.

**ADRs:** índice em `.contexts/engineering/decisions/README.md` (0001 harness, 0003 qual doc vence, 0004 versões e exceções E1–E5, 0005 IDs do Firestore, 0006 fluxo agêntico) e `.contexts/engineering/MEMORY.md`. Decisões do projeto: `app/docs/decisions/` ou `docs/decisions/` (o SessionStart mostra qual existe).
