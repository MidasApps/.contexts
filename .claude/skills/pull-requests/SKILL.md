---
name: pull-requests
description: "Use ao abrir/revisar pull requests. Keywords: pull request, pr, code review."
---
# Pull Requests

PRs são unidade de revisão e merge. Pequenos, focados, descritos claramente. Code review é diálogo técnico, não posturing.

## Essência
- **Pequeno:** alvo < 400 LOC reais (sem lockfile/gerado); acima de 800 LOC, dividir é obrigatório (incremental ou stacked). Exceção: codemod/regeneração, sinalizada no título.
- **Foco único:** uma intenção (feature, fix, refactor) por PR. Refactor + feature na mesma PR esconde mudanças.
- **Título** em Conventional Commits (`type(scope): description`) — vira a mensagem do squash commit em `main`.
- **Descrição** segue `.github/pull_request_template.md`: Summary, Changes, Why, How to test, Screenshots/Recordings, Risks (breaking, rollback, migrations), Checklist. Seção vazia é removida, não deixada com placeholder.
- **WIP** = PR em Draft, não título `WIP`.
- **CI verde** antes de pedir review. Reviewer não é debugger de lint.
- **Self-review:** ler o próprio diff antes de pedir review pega 50% dos problemas.
- **Reviewers:** code-owner do path + 1 cross-domain quando útil. Não pedir review pra 10 pessoas.
- **Code review etiquette:**
  - Pergunte > afirme ("could we…?", "what if…?").
  - Prefixos obrigatórios (rule `code-review`): `blocker:`, `issue:`, `suggestion:`, `nit:`, `question:`, `praise:`.
  - Aprovar com nits — não bloquear por estilo se há linter.
  - Sugerir via "GitHub suggested change" quando aplicável.
- **Merge strategy:** squash por padrão (`processes/git.md`); merge commit só quando auditoria exige histórico granular (não há release branches). Sync com `main` por rebase + `git push --force-with-lease`, nunca `git merge main` no PR.
- **SLA:** primeira review < 24h úteis; resposta do autor < 24h úteis.
- **Conventional commit** na mensagem final (ver rule `commits`).
- **Stacked PRs** para mudanças grandes: cada PR é review unit, próximo PR depende do anterior.

## Procedimento mínimo
1. Branch curta a partir de `main` atualizada, nome `<type>/<short-description>` (ex. `feat/orders-idempotency`).
2. Commits atômicos durante desenvolvimento.
3. Antes de marcar ready: `git fetch origin && git rebase origin/main`, CI local, self-review do diff.
4. Abrir PR (Draft enquanto WIP) com template preenchido.
5. Pedir review do code-owner; responder feedback em horas, não dias.
6. CI verde do SHA atual + approvals → `gh pr merge <n> --squash --match-head-commit <sha>` (`<sha>` = `headRefOid` que você conferiu: se alguém pushar no meio, o merge falha em vez de levar outra revisão). O hook `guard-trunk` nega check em fail, cancel ou pending e PR sem nenhum check verde reportado; espere com `gh pr checks <n> --watch --fail-fast`. **Sem `--auto` com check pendente:** o hook nega, porque o GitHub só espera checks obrigatórios e, sem proteção de branch (Free privado), o `--auto` mergearia na hora. Repo pago com required checks que queira auto-merge usa a UI do GitHub (processo `pull-requests`, § Auto-merge) ou ajusta o hook no projeto.
7. Fechar worktree e branch local: o hook `close-merged-worktree` faz isso depois do merge quando prova que o PR é deste clone e que a ponta local é o `headRefOid`; se recusar, a mensagem diz o motivo e, só com a prova, o comando condicional (`git update-ref -d refs/heads/<b> <sha>`). A branch remota sai pelo `delete_branch_on_merge` do repo.

## Fechamento: checklist de evidências

Entrega que inclui publicar só está pronta com a evidência de cada linha, fresca (skill `verification-before-completion`). Linha sem evidência é pendência explícita no relato, não "pronto".

| Etapa | Evidência |
|---|---|
| Branch | `git rev-parse --abbrev-ref HEAD` = `<type>/<slug>`, criada de `origin/main` atualizada |
| Commit | SHA de `git log -1 --format=%H`; header Conventional (hook `guard-conventional-commit`) |
| Push | `git rev-parse @{u}` = SHA local; upstream é `origin/<type>/<slug>`, nunca `main` |
| PR | `gh pr view <n> --json number,url,baseRefName,headRefName,headRefOid`: base `main`, head a branch, `headRefOid` = SHA local |
| CI | `gh pr checks <n>` verde para esse `headRefOid` (sem fail, cancel, pending; ao menos um pass) |
| Merge | `gh pr merge <n> --squash --match-head-commit <sha>`; depois `gh pr view <n> --json state` = `MERGED` |
| Worktree | mensagem do `close-merged-worktree` (removido) ou motivo registrado (sujo, sessão, ignorados) |
| Branch remota | `git ls-remote --heads origin <b>` vazio, ou pendência explícita (`delete_branch_on_merge` desligado) |

## Reconciliação: merge fora desta sessão

Merge pela UI, por outra pessoa ou auto-merge concluído depois não gera evento local, e o hook não roda. Ao retomar a branch (ou quando o SessionStart listar o worktree):

1. `git fetch --prune origin` e `gh pr view <b> --json state,headRefOid,baseRefName,url`.
2. Prova do hook, a mesma do `@.contexts/engineering/processes/git.md` §4 passo 9: `state` = `MERGED`, o PR é do `origin` deste clone, base `main`, e `git rev-parse refs/heads/<b>` = `headRefOid`. `git branch -d`, `--merged` e upstream `[gone]` não provam integração depois de squash.
3. Com a prova: do checkout principal, salve os ignorados que não se regeneram, `git worktree remove <wt>` (sem `--force`) e `git update-ref -d refs/heads/<b> <headRefOid>` (só apaga se a ponta ainda é essa).
4. Sem a prova (ponta diferente, commits locais depois do merge, PR de outro repo): não apague; compare com `git log --oneline <headRefOid>..<b>` e decida com o humano.

## Anti-patterns
- "Mega PR" de 3000 linhas → quebrar em série.
- Descrição "fix bug" → sem contexto, reviewer perde tempo.
- Ignorar feedback bloqueante e fazer merge → quebra confiança do time.
- Aprovar sem ler ("LGTM" em 3000 linhas em 30s) → review teatral.
- Argumentar estilo num PR → mover pra lint config; PR não é fórum de estilo.

## Mini-exemplo
```markdown
<!-- título: feat(orders): support idempotency-key header -->
## Summary
- Add Idempotency-Key support on POST /v1/orders to prevent double charge on client retry.

## Changes
- New `idempotency_keys` table (24h TTL).
- Middleware checks the key before the handler; replays the stored response on hit.

## Why
Closes #482.

## How to test
- [x] Integration: duplicate POST returns the same response/status
- [x] Load: 1000 concurrent same-key requests → 1 charge

## Risks
Feature-flagged via `IDEMPOTENCY_ENABLED`, off by default. Rollback = flip flag.

## Checklist
- [x] Tests adicionados/atualizados
- [x] Feature flag quando aplicável
```

---
**Detalhes/convenções específicas do projeto:** `@.contexts/engineering/processes/pull-requests.md`
