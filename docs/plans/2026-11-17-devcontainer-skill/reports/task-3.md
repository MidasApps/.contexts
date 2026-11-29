# Task 3 — Helpers de teste e validação das respostas (`lib/answers.sh`) — report

**Status:** DONE_WITH_CONCERNS (concerns de baixo impacto, abaixo)
**Commit:** `efe648df feat(devcontainer): validate skill answers files` (branch `feat/devcontainer-skill`)

## Contexts lidos
- `.claude/skills/using-ddc/SKILL.md`, `.claude/skills/tdd/SKILL.md`
- Rules `testing`, `validation`, `ai-friendly-code` (sempre-ativas)
- Plano: Global Constraints, Interfaces compartilhadas inteira, Task 3; Tasks 4 e 7 (para os kinds do `make_project` servirem a elas)
- `.contexts/engineering/processes/devcontainer.md` (§2.3 respostas; §4 `/` e `$HOME` proibidos)
- Spec §6.4 (pasta compartilhada: `/` e `$HOME` recusados)
- Formato da referência `.devcontainer/` (somente leitura, só para imitar a forma no `make_project`)

## Arquivos (todos commitados)
| Arquivo | Linhas |
|---|---|
| `.claude/skills/devcontainer/scripts/lib/testing.sh` | 224 |
| `.claude/skills/devcontainer/scripts/lib/answers.sh` | 340 |
| `.claude/skills/devcontainer/scripts/lib/answers.test.sh` | 233 |
| `.claude/skills/devcontainer/templates/answers.env.example` | 54 |
| `.claude/skills/devcontainer/templates/local.env.example` | 23 |

## Interfaces públicas

### `lib/testing.sh` (fazer `source`)
```bash
assert_eq <esperado> <obtido> [msg]          # retorna 1 e conta falha se diferente
assert_contains <texto> <trecho> [msg]
assert_not_contains <texto> <trecho> [msg]
assert_file <caminho> [msg]                  # precisa ser arquivo regular
assert_no_file <caminho> [msg]               # nada existe no caminho
run_test <nome> <função>                     # subshell + TEST_TMPROOT=$(mktemp -d) exportado, apagado no fim
finish                                       # imprime "<n> passed, <m> failed"; exit 1 se m>0, senão exit 0
make_project <kind>                          # stdout: caminho do projeto novo (mktemp -d dentro de TEST_TMPROOT
                                             # quando definido); kind desconhecido → stderr + return 2
```
Contadores: `TESTS_PASSED`, `TESTS_FAILED`, `TEST_FAILURES` (falhas de asserção do teste corrente).
Asserções soltas fora de `run_test` também entram no total do `finish`.

Kinds do `make_project` (todos têm `.contexts/engineering/MEMORY.md` com a linha
`| Runtime | **Node.js 26.10.0** (Current) | ADR 0004. |`):
| Kind | Arquivos |
|---|---|
| `empty` | só o MEMORY.md |
| `node` | `package.json` (`engines.node ">=26.10.0"`, `scripts.dev "next dev -p 3000"`), `.nvmrc` `26.10.0`, `pnpm-lock.yaml` |
| `node-app-subdir` | os mesmos arquivos de `node` em `app/`; raiz sem `package.json` |
| `node-with-dockerfile` | `node` + `Dockerfile` `FROM node:24-alpine AS deps` / `FROM node:24-alpine AS runner` |
| `python` | `pyproject.toml` (`requires-python >=3.13`), `.python-version` `3.13` (sem lockfile) |
| `with-reference-devcontainer` | `node` + `.devcontainer/{devcontainer.json (dockerComposeFile), docker-compose.yml, Dockerfile FROM node:26.10.0-trixie, initialize.sh}`, sem marcadores, escrito em linha |

### `lib/answers.sh` (fazer `source`; seguro com `set -euo pipefail`)
```bash
load_answers <repo>     # exporta DC_*; opcionais sempre definidas (vazias), DC_SHARED_FOLDER=parent,
                        # DC_FIREWALL=off; obrigatórias ficam unset se faltarem. Retorna 0 (2 só sem <repo>).
                        # Problemas de leitura ficam guardados para o validate_answers.
validate_answers        # stderr: "DC_X: motivo" uma linha por erro, todos de uma vez; return 2 se houver, 0 se não
# Validadores reutilizáveis (recebem o NOME da chave; valor vazio = não informado → ok):
validate_required <chave>...
validate_enum <chave> <permitido>...
validate_pattern <chave> <regex> <motivo>
validate_relpath <chave>
validate_image_tag <chave>
validate_ports <chave>
validate_list_subset <chave> <permitido>...
validate_list_pattern <chave> <regex> <motivo>
```

Comportamento que as próximas tasks precisam saber:
- **Gramática estrita por linha**: `DC_CHAVE=valor` com valor `"..."` (sem `$`, crase, `\`, `"`),
  `'...'`, ou sem aspas só com `[A-Za-z0-9_.,:/@+=%-]`. Comentários `#` e linhas vazias ok;
  CRLF tolerado. Linha fora disso → `DC_ANSWERS_FILE:` / `DC_LOCAL_FILE: linha N fora do formato…`
  e a linha é ignorada (as demais carregam). Só então o conteúdo passa por `source` numa subshell
  que devolve `nome\0valor\0`; nunca `eval`. **O `render.sh`/SKILL que escreve respostas deve
  colocar listas entre aspas duplas.**
- Chave desconhecida → `DC_X: chave desconhecida em <arquivo>`; chave do outro arquivo →
  `DC_X: chave de <outro>, não de <este>` (e não é aplicada).
- Um erro por chave (o primeiro problema), na ordem fixa das verificações → saída determinística.
- `DC_DEV_USER`: `root` recusado; deve ser `node` se o nome da imagem (último segmento, sem tag) é
  `node`, senão `dev` (tabela do plano lida como regra).
- `DC_BASE_IMAGE`: aceita `@sha256:` depois da tag; `registry:5000/node` (sem tag) recusado.
- Arquivo versionado: qualquer palavra de qualquer chave do projeto começando com `/` → erro.
- `DC_SHARED_FOLDER`: `parent|off|/abs`; recusa `/`, `$HOME` (com ou sem `/` final) e caminhos com `.`/`..`.

## TDD — RED antes do GREEN
RED (answers.sh ainda inexistente):
```
answers.test.sh: linha 6: .../lib/answers.sh: Arquivo ou diretório inexistente
answers.test.sh: linha 49: load_answers: comando não encontrado
FAIL - accepts a minimal valid answers file
FAIL - rejects DC_APP_DIR that escapes the repo
... (todos)
0 passed, 13 failed
```
Primeiro GREEN: 12/13. A falha estava no próprio teste (`assert_not_contains postgres`, mas a
mensagem lista o catálogo); a asserção passou a conferir a lista de rejeitados (`redis`).
Depois mais dois ciclos red→green:
- `rejects root or home as shared folder` (doutrina §4/spec §6.4) — RED: 4 valores aceitos com exit 0.
- `example answers files are valid` (templates não divergem do esquema) — RED: `cp` sem template, 7 obrigatórias faltando.

## Verify (saída real, após o commit)
```
$ bash .claude/skills/devcontainer/scripts/lib/answers.test.sh
ok   - example answers files are valid
ok   - accepts a minimal valid answers file
ok   - rejects DC_APP_DIR that escapes the repo
ok   - rejects base image without explicit tag
ok   - rejects unknown service
ok   - rejects port out of range
ok   - reports every invalid field at once
ok   - rejects absolute paths in the versioned answers file
ok   - ignores missing local file and applies defaults
ok   - reads local preferences with absolute paths
ok   - rejects root or home as shared folder
ok   - rejects missing required keys
ok   - rejects dev user that does not match the base image
ok   - rejects unknown key
ok   - never executes answer file content
15 passed, 0 failed          (exit 0)

$ bash -n  testing.sh / answers.sh / answers.test.sh   → ok (3/3)
$ docker run koalaman/shellcheck:stable -s bash -x -S warning ...   → sem saída (0 warnings/errors)
  info apenas: SC2030/SC2031 (isolamento intencional do run_test em subshell), SC2329 (funções chamadas indiretamente)
```
Extra (manual): `set -euo pipefail` + cada kind do `make_project` + arquivo CRLF com aspas simples/duplas,
digest e `&&` no comando → carregou certo e acusou `DC_FIREWALL` no arquivo errado; nenhum `dc-*` sobra em `$TMPDIR`.

## Concerns
1. **Além da lista mínima de testes do plano**: acrescentei `rejects root or home as shared folder`
   (doutrina §4 e spec §6.4 exigem), `rejects unknown key`, `never executes answer file content`,
   `reads local preferences with absolute paths`, `rejects missing required keys`,
   `rejects dev user that does not match the base image` e `example answers files are valid`.
   Também acrescentei `run_test`, que não estava na lista de `testing.sh`, mas é o que dá a cada
   teste o `mktemp -d` próprio, a limpeza e o isolamento das variáveis exportadas.
2. **`DC_DEV_USER` estrito** (`node` ⇔ base `node:*`, senão `dev`). Se a Task 6 quiser outro usuário
   numa base não-node, é preciso afrouxar `_dc_validate_dev_user`.
3. **Gramática estrita**: valores com `$`, `~`, crase ou `\` são recusados, mesmo entre aspas
   (ex.: um `DC_INSTALL_DEPS_CMD` que use `$VAR`). É de propósito (nada se expande), mas a SKILL
   (Task 9) precisa avisar disso ao gravar respostas.
4. A checagem de `$HOME` em `DC_SHARED_FOLDER` usa o `$HOME` de quem roda o `render.sh` (o host), que
   é o certo, porque o arquivo local é do dev daquela máquina.
5. O ledger não foi atualizado (fica com o controller, conforme o brief).

## Review fixes

Review: Spec PASS, Quality CHANGES_REQUIRED (6 items). All fixed in one commit on top of `efe648df` (diff: `task-3-fix.diff`).

1. `LC_ALL=C` local to `load_answers` and `validate_answers`; test with accented values under a UTF-8 locale.
2. `expected_dev_user <image>` is the shared node/dev predicate; tests cover node and non-node bases and the mismatch.
3. Quoted values (both styles) forbid `" ' $ \` \ ~`; `validate_relpath` uses the allowlist `^[A-Za-z0-9._/-]+$`.
4. `run_test` fails on status 126/127 and on early exit; `testing.test.sh` self-test (7 tests).
5. Image refs: lowercase repository, explicit tag (not `latest`), optional `@sha256:<64 hex>`.
6. Host paths (`=/`, `~`) flagged inside words of the versioned file.

Evidence: `answers.test.sh` 22 passed, 0 failed; `testing.test.sh` 7 passed, 0 failed.
Note: the implementer agent ended before committing; the controller committed its working-tree fixes after re-running both suites.
