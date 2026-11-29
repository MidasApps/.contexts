# Skill `devcontainer` Implementation Plan

> **For agentic workers:** Use skill `using-ddc` before coding. Prefer subagent-per-task
> with templates in `writing-plans-ddc` (implementer + task-reviewer). Track progress in
> `.claude/agent-memory/progress.md`.

**Goal:** Uma skill do framework DDC que instala, em qualquer projeto `.contexts`, o
desenvolvimento em container com Claude Code (segunda conta isolada) e paridade dev↔prod num
`Dockerfile` em estágios, guiada por perguntas de escolha com recomendação.

**Architecture:** O Claude do host conversa (detecção + perguntas + diff do `Dockerfile` de
deploy) e grava dois arquivos de respostas; um gerador bash puro (`render.sh`) transforma
respostas + modelos em arquivos, de forma determinística e idempotente. O gerador só escreve
blocos marcados no `Dockerfile` e os arquivos de `.devcontainer/`. Doutrina (porquê, limites)
mora em `.contexts/engineering/processes/devcontainer.md` e no ADR 0006.

**Tech Stack:** bash (host: só bash, git, Docker); imagem `node:26.10.0-trixie-slim` para
projetos Node (Debian slim, ADR 0006); Claude Code pelo instalador nativo
(`curl -fsSL https://claude.ai/install.sh | bash`); Postgres `pgvector/pgvector:0.8.6-pg18`;
emuladores Firebase com `firebase-tools` + Java.

**Spec:** `docs/superpowers/specs/2026-11-17-devcontainer-skill-design.md` (aprovado
2026-11-17). Implementação de referência a generalizar:
`/home/walterfrey/Documentos/code/pesquisa-negocio-dev/.devcontainer/` (somente leitura —
nunca modificar).

## Global Constraints

- Pins copiados de `@.contexts/engineering/MEMORY.md` em 2026-11-17: Node 26.10.0 /
  TypeScript 7.0.2 / ESLint 9.39.5 / Next 16.4.6 / React 19.3.0 / Zod 4.6.7 / Vitest 5.0.2 /
  Playwright 1.63.0 / Postgres 18.6 + pgvector 0.8.6 (`pgvector/pgvector:0.8.6-pg18`);
  Functions em `nodejs24` (E1).
- Pacote fora do `latest` só com linha de exceção no ADR 0004 (E1–E5). `git-delta` (0.18.2) e
  `zsh-in-docker` (1.2.0) vêm da referência: na Task 6, medir a última release estável
  (GitHub releases) e usar a última; divergência incompatível → reportar, não improvisar pin.
- **CI `framework-guard` (`.github/workflows/app-ci.yml`):** mudança em `.contexts/` ou
  `.claude/` viaja sozinha. Portanto:
  - Branch `feat/devcontainer-skill` (a partir de `origin/main`): **só** arquivos em
    `.contexts/` e `.claude/`.
  - Branch `docs/devcontainer-skill` separada: spec, este plano, `reports/` e a linha nova no
    `CLAUDE.md` da raiz (Task 11).
- Rules sempre-ativas aplicáveis: `@.claude/rules/security.md` (nada de credencial do host,
  nenhum segredo em arquivo gerado), `@.claude/rules/environments.md` (config por env; serviços
  por env var), `@.claude/rules/validation.md` (respostas validadas na borda do `render.sh`),
  `@.claude/rules/testing.md` (testes colocados, determinísticos, sem fixtures compartilhadas —
  factories que criam projetos em `mktemp -d`), `@.claude/rules/ai-friendly-code.md` (arquivos
  ≤ 500 linhas, funções ≤ 50), `@.claude/rules/commits.md` (scope `devcontainer` ou
  `contexts`), governance (`@.claude/rules/governance.md`: ADR antes da skill; ADR aceito só
  ganha linha de header).
- Anti-objetivos do spec (§2) são critérios de aceite: nenhum caminho/nome de usuário em
  arquivo versionado gerado; nunca montar `~/.ssh`, `~/.claude`, `~/.config/gcloud` do host;
  nunca sobrescrever `Dockerfile`/`firebase.json`/`.devcontainer/` existente sem diff + OK.
- Todos os scripts são chamados com `bash <script>` (não dependem de bit de execução, que se
  perde na cópia do `.claude/` para projetos).
- Sem `shellcheck` no host: verificação mínima é `bash -n`; se `docker` existir, rodar
  `docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:stable <arquivos>` como passo
  extra (não bloqueante se a imagem não baixar).

## Interfaces compartilhadas (referência para todas as tasks)

### Layout da skill

```
.claude/skills/devcontainer/
  SKILL.md
  scripts/
    detect.sh            detect.test.sh
    render.sh            render.test.sh
    lib/testing.sh       # assert_eq, assert_contains, assert_file, make_project (factory)
    lib/answers.sh       lib/answers.test.sh
    lib/write.sh         # write_file (create|update|unchanged + dry-run), ensure_lines
    lib/dockerfile.sh    lib/dockerfile.test.sh
    lib/compose.sh       lib/compose.test.sh    # devcontainer.json + docker-compose.yml
  templates/
    Dockerfile.skeleton
    dockerfile-dev.block
    dockerfile-emulators.block
    devcontainer/        # copiados como estão para <repo>/.devcontainer/
      initialize.sh post-create.sh post-start.sh claude-settings.sh
      install-claude-plugins.sh init-firewall.sh firewall-allowlist.txt
    README.md.tmpl
    services/postgres.yml services/firebase.yml
    answers.env.example local.env.example
```

### Arquivos de respostas (`KEY=value`, lidos com `source`, listas separadas por espaço)

`<repo>/.devcontainer/devcontainer.answers.env` — **versionado**, do projeto:

| Chave | Valores | Obrigatória |
|---|---|---|
| `DC_SCHEMA_VERSION` | `1` | sim |
| `DC_PROJECT_NAME` | `[a-z0-9-]+` | sim |
| `DC_APP_DIR` | caminho relativo à raiz do repo, `.` = raiz; sem `..`, não absoluto | sim |
| `DC_PARITY` | `stages` (Dockerfile do app com base/dev/prod) \| `dev-only` (`.devcontainer/Dockerfile`) | sim |
| `DC_BASE_IMAGE` | imagem com tag explícita (rejeita `:latest` e sem tag) | sim |
| `DC_DEV_USER` | usuário não-root; `node` se a base for `node:*`, senão `dev` | sim |
| `DC_SYSTEM_PACKAGES` | pacotes apt extras | não |
| `DC_SERVICES` | subconjunto de `postgres firebase` | não |
| `DC_PROJECT_COMPOSE` | caminho relativo de um compose existente a reaproveitar | não |
| `DC_FORWARD_PORTS` | inteiros 1–65535 | não |
| `DC_INSTALL_DEPS_CMD` | comando do post-create (ex.: `pnpm install --frozen-lockfile`) | não |
| `DC_VSCODE_EXTENSIONS` | ids `publisher.name` | não |
| `DC_BYPASS_PERMISSIONS` | `on` \| `off` | sim |
| `DC_FIREWALL_EXTRA_DOMAINS` | hostnames | não |

`<repo>/.devcontainer/devcontainer.local.env` — **no `.gitignore`**, do dev:

| Chave | Valores |
|---|---|
| `DC_CLAUDE_MARKETPLACES` | itens `nome\|fonte` (fonte: `owner/repo` ou caminho absoluto) |
| `DC_CLAUDE_PLUGINS` | itens `plugin@marketplace` |
| `DC_SHARED_FOLDER` | `parent` \| `off` \| caminho absoluto |
| `DC_FIREWALL` | `on` \| `off` |

> Ajuste em relação ao spec §7.1: **bypass** passou para o arquivo do projeto. A extensão do
> VS Code só lê o modo inicial de `claudeCode.initialPermissionMode`, que vive no
> `devcontainer.json` versionado; não há como torná-lo pessoal sem configuração de usuário do
> VS Code. É política do container (o container é o isolamento), então é do projeto.
> Extensões **pessoais** do host não vão para arquivo nenhum do repo: a skill oferece
> adicioná-las em `dev.containers.defaultExtensions` nas configurações de usuário do VS Code
> do host (fora do repo), com OK.

### CLIs

```
bash scripts/detect.sh --repo <dir>                # stdout: KEY=value, uma por linha; exit 0
bash scripts/render.sh --repo <dir> [--dry-run]    # stdout: "<create|update|unchanged|blocked> <path>"
  exit 0 ok · 2 respostas inválidas (stderr: "DC_X: <motivo>", uma por linha, todas de uma vez)
  exit 3 Dockerfile existente sem marcadores (precisa da reestruturação do Claude)
```

### Marcadores no Dockerfile (o `render.sh` só escreve entre eles)

```
# >>> devcontainer:dev — gerado pela skill devcontainer; não editar à mão
...
# <<< devcontainer:dev
# >>> devcontainer:emulators — ...
...
# <<< devcontainer:emulators
```

### Compose gerado (forma)

```yaml
# .devcontainer/docker-compose.yml (DC_PARITY=stages, DC_APP_DIR=app)
services:
  workspace:
    build:
      context: ../app
      dockerfile: Dockerfile
      target: dev
      additional_contexts:
        devcontainer: .          # init-firewall.sh e allowlist: COPY --from=devcontainer
      args: { TZ: "${TZ:-UTC}" }
    command: sleep infinity
    init: true
    cap_add: [NET_ADMIN, NET_RAW]
    environment:
      TZ: ${TZ:-UTC}
      CLAUDE_CONFIG_DIR: /home/<DC_DEV_USER>/.claude
      DEVCONTAINER_FIREWALL: ${DEVCONTAINER_FIREWALL:-off}
      # + endereços dos serviços (por nome), ex.:
      DATABASE_URL: postgres://postgres:postgres@postgres:5432/app
    volumes:
      - ${LOCAL_WORKSPACE_FOLDER:?rode .devcontainer/initialize.sh}:${LOCAL_WORKSPACE_FOLDER}:cached
      - claude-config:/home/<DC_DEV_USER>/.claude
      - command-history:/commandhistory
      - gh-config:/home/<DC_DEV_USER>/.config/gh
volumes: { claude-config: {}, command-history: {}, gh-config: {} }
```
`devcontainer.json#dockerComposeFile` = `["docker-compose.yml", <DC_PROJECT_COMPOSE relativo a
.devcontainer/ se houver>, <services/*.yml escolhidos>, "docker-compose.compartilhada.yml"]`.
Serviços do catálogo que já existem no compose do projeto **não** são adicionados.
Credenciais `postgres/postgres` são só de desenvolvimento local e o README gerado diz isso.

---

### Task 1: ADR 0006 e atualização da doutrina Alpine → Debian slim

**Contexts (Read first):**
- `@.claude/skills/decisions/SKILL.md`
- `@.contexts/engineering/decisions/README.md`
- `@.contexts/engineering/decisions/0004-latest-stable-baseline-and-documented-exceptions.md` (linha 17)
- `@.contexts/engineering/stacks/runtime/node@26.md` (linhas 16, 268–280)
- `@.claude/skills/deploy/SKILL.md` (linha 20)
- `@.contexts/engineering/MEMORY.md` (linha "ADRs:")
- Spec §3 e §4

**Files:**
- Create: `.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md`
- Modify: `.contexts/engineering/decisions/0004-latest-stable-baseline-and-documented-exceptions.md` (só header: `- **Superseded in part by:** [0006](0006-devcontainer-multi-stage-debian-base.md) (imagem Docker `node:26-alpine` → `node:26.10.0-trixie-slim`)`)
- Modify: `.contexts/engineering/decisions/README.md` (linha 0006 no índice; status da 0004 ganha "imagem Docker superseded pela 0006"; `last_updated`)
- Modify: `.contexts/engineering/stacks/runtime/node@26.md` (linha 268 e bloco 275–277: `node:26.10.0-trixie-slim`, com link para 0006)
- Modify: `.claude/skills/deploy/SKILL.md` (linha 20: `node:26.10.0-trixie-slim`, ADR 0006)
- Modify: `.contexts/engineering/MEMORY.md` (lista de ADRs ganha 0006)

**Interfaces:**
- Consumes: decisão do dono (spec §3).
- Produces: ADR 0006 que as Tasks 2 e 9 referenciam.

- [ ] **Step 1: Read contexts** acima.
- [ ] **Step 2: Escrever ADR 0006** no formato MADR completo (Context → Decision Drivers →
  Considered Options → Decision Outcome → Consequences → References). Conteúdo:
  - Status `accepted`, Date `2026-11-17`, Tags `engineering`, `stacks`, `docker`,
    `devcontainer`; `Supersedes: [0004](...) (in part: imagem Docker node:26-alpine)`.
  - Decisão: (1) imagem base Docker de app/CI do framework é Debian slim, para Node
    `node:26.10.0-trixie-slim`; (2) projetos com container de dev usam **um** `Dockerfile` com
    estágios `base` → `dev` e `base` → `prod`; (3) estágio `dev` é gerado pela skill
    `devcontainer` entre marcadores; `base`/`prod` são do projeto.
  - Opções: manter Alpine em tudo (ferramentas de dev frágeis em musl); Alpine prod + Debian
    dev (paridade parcial); Debian slim em tudo (escolhida).
  - Consequências: imagens de prod maiores (~dezenas de MB); fim da classe de bugs
    musl×glibc; projetos em Alpine migram quando rodarem a skill (troca oferecida com diff);
    Functions continuam `nodejs24` (E1 intocada).
- [ ] **Step 3: Aplicar as edições** nos arquivos de Modify (só as linhas citadas).
- [ ] **Step 4: Verificar**: `grep -rn "node:26-alpine" .contexts .claude` → só ocorrências
  históricas (texto da 0004 aceita, 0006 citando o que substitui). Links relativos da 0006 e
  do README abrem (Read de cada alvo).
- [ ] **Step 5: Append progress ledger.**
- [ ] **Step 6: Commit** `docs(contexts): adopt debian slim docker base and dev/prod stages`
  (body: por quê + `Refs: ADR 0006`).

**Verify:** `grep -rn "alpine" .contexts .claude` revisado à mão; `ls .contexts/engineering/decisions/0006-*`.

---

### Task 2: Doc de processo `devcontainer`

**Contexts (Read first):**
- `@.contexts/engineering/processes/environments.md`, `@.contexts/engineering/processes/rollback.md` (formato de frontmatter)
- `@.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md`
- `docs/claude-code/deployment/devcontainer.md` (aviso de segurança da Anthropic)
- `/home/walterfrey/Documentos/code/pesquisa-negocio-dev/.devcontainer/README.md` (tabela isolado×compartilhado, limites)
- Spec §1, §2, §6.7

**Files:**
- Create: `.contexts/engineering/processes/devcontainer.md` (≤ 300 linhas)
- Modify: `.contexts/engineering/MEMORY.md` (seção "Processes — 8 fluxos" → 9, linha nova `- [devcontainer](processes/devcontainer.md) — Container de dev com segunda conta do Claude, Dockerfile base/dev/prod, serviços por nome`)

**Interfaces:**
- Produces: doutrina que `SKILL.md` (Task 9) referencia em vez de repetir.

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Escrever o doc** com frontmatter (`title`, `type: processes`, `status: active`,
  `scope: engineering`, `last_updated: 2026-11-17`) e seções: Por quê (segunda conta;
  paridade dev↔prod); Modelo (estágios, quem é dono de cada bloco, serviços por nome via env,
  dois arquivos de respostas); O que é isolado × compartilhado (tabela adaptada da
  referência, sem nada do `pn`); Segurança e limites (bypass só no container; o que fica
  exposto; nunca montar credenciais; sem Docker-in-Docker; aviso da Anthropic sobre
  exfiltração em bypass); Firewall; Pasta compartilhada; Operação (Rebuild quando mudar
  Dockerfile/allowlist/montagens; rodar a skill de novo para ajustar). Referenciar ADR 0006,
  `processes/environments.md`, `processes/deploy.md`.
- [ ] **Step 3: Atualizar MEMORY.**
- [ ] **Step 4: Verificar** que todo `@`/link do doc existe (Read/ls de cada).
- [ ] **Step 5: Append progress ledger.**
- [ ] **Step 6: Commit** `docs(contexts): add devcontainer process`.

**Verify:** `wc -l .contexts/engineering/processes/devcontainer.md` ≤ 300; links conferidos.

---

### Task 3: Helpers de teste e validação das respostas (`lib/answers.sh`)

**Contexts (Read first):**
- `@.claude/rules/testing.md`, `@.claude/rules/validation.md`, `@.claude/rules/ai-friendly-code.md`
- Seção "Arquivos de respostas" deste plano

**Files:**
- Create: `.claude/skills/devcontainer/scripts/lib/testing.sh`
- Create: `.claude/skills/devcontainer/scripts/lib/answers.sh`
- Test: `.claude/skills/devcontainer/scripts/lib/answers.test.sh`
- Create: `.claude/skills/devcontainer/templates/answers.env.example`, `templates/local.env.example` (todas as chaves, comentadas em português)

**Interfaces:**
- Produces: `load_answers <repo>` → exporta `DC_*` com defaults (`DC_SHARED_FOLDER=parent`,
  `DC_FIREWALL=off`, listas vazias); `validate_answers` → imprime em stderr todos os erros
  (`DC_X: motivo`) e retorna 2 se houver algum. `testing.sh`: `assert_eq`, `assert_contains`,
  `assert_not_contains`, `assert_file`, `assert_no_file`, `make_project <kind>` (kinds:
  `empty`, `node`, `node-app-subdir`, `node-with-dockerfile`, `python`,
  `with-reference-devcontainer`), contador de falhas e `finish` (exit 1 se falhou).

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Escrever `lib/testing.sh`.** `make_project` cria o projeto num `mktemp -d`
  com `.contexts/engineering/MEMORY.md` mínimo (linha `Runtime | **Node.js 26.10.0**`),
  `package.json`/`.nvmrc`/`pnpm-lock.yaml` conforme o kind; `node-with-dockerfile` escreve um
  Dockerfile de 2 estágios `FROM node:24-alpine AS deps` / `FROM node:24-alpine AS runner`;
  `with-reference-devcontainer` **escreve em linha** um `.devcontainer/` mínimo no formato da
  referência (`devcontainer.json` com `dockerComposeFile`, `docker-compose.yml`, `Dockerfile`
  com `FROM node:26.10.0-trixie`, `initialize.sh`), sem marcadores e sem ler nenhum caminho
  do host — o framework é distribuído e não pode citar caminho pessoal. Factory nova por teste, nada compartilhado.
- [ ] **Step 3: Escrever testes que falham** em `answers.test.sh`, um conceito por teste:
  - `accepts a minimal valid answers file` (exit 0, `DC_SHARED_FOLDER=parent` por default)
  - `rejects DC_APP_DIR that escapes the repo` (`../x` e `/abs` → `DC_APP_DIR:` no stderr)
  - `rejects base image without explicit tag` (`node` e `node:latest`)
  - `rejects unknown service` (`DC_SERVICES="postgres redis"`)
  - `rejects port out of range` (`70000`)
  - `reports every invalid field at once` (3 erros → 3 linhas, exit 2)
  - `rejects absolute paths in the versioned answers file` (qualquer valor começando com `/`
    em `devcontainer.answers.env` → erro: anti-objetivo de caminho do usuário)
  - `ignores missing local file and applies defaults`
- [ ] **Step 4: Rodar** `bash .claude/skills/devcontainer/scripts/lib/answers.test.sh` → FAIL.
- [ ] **Step 5: Implementar `lib/answers.sh`** (funções pequenas, `validate_enum`,
  `validate_relpath`, `validate_image_tag`, `validate_ports`, `validate_list_subset`).
  `source` só dentro de subshell controlada; nunca `eval` de valor.
- [ ] **Step 6: Rodar** → PASS; `bash -n` em todos os arquivos.
- [ ] **Step 7: Append ledger; commit** `feat(devcontainer): validate skill answers files`.

**Verify:** `bash .claude/skills/devcontainer/scripts/lib/answers.test.sh` → `0 failed`.

---

### Task 4: Detecção (`detect.sh`)

**Contexts (Read first):**
- Spec §6.2; seção CLIs deste plano
- `@.contexts/engineering/MEMORY.md` (formato da linha de Runtime)

**Files:**
- Create: `.claude/skills/devcontainer/scripts/detect.sh`
- Test: `.claude/skills/devcontainer/scripts/detect.test.sh`

**Interfaces:**
- Produces (stdout, `KEY=value`): `IS_DDC`, `APP_DIR_CANDIDATES` (dirs até profundidade 2 com
  `package.json`/`pyproject.toml`/`go.mod`/`Cargo.toml`, ignorando `node_modules`, `.git`,
  `.next`, `dist`), `RUNTIME` (`node|python|go|rust|unknown`), `RUNTIME_VERSION`
  (`.nvmrc` > `engines.node` > `.python-version`), `MEMORY_NODE_VERSION`,
  `PACKAGE_MANAGER` (`pnpm|npm|yarn|bun|pip|uv|poetry|none` pelo lockfile),
  `DOCKERFILES`, `DOCKERFILE_BASES` (`path=imagem` do primeiro `FROM`), `HAS_MARKERS`
  (`yes|no` por Dockerfile), `COMPOSE_FILES`, `COMPOSE_SERVICES` (nomes no nível 2 sob
  `services:`), `FIREBASE_JSON`, `HAS_DEVCONTAINER`, `HAS_ANSWERS`, `VSCODE_EXTENSIONS`
  (strings do array `recommendations` de `.vscode/extensions.json`, parse por regex sem jq),
  `PORTS` (de `-p N`/`--port N`/`PORT=N` nos scripts do `package.json`), `HOST_TZ`,
  `HOST_PLUGINS` / `HOST_MARKETPLACES` (de `claude plugin list` / `claude plugin marketplace
  list`, só escopo `user` habilitado; vazio se `claude` não existir), `HOST_EXTENSIONS`
  (`code --list-extensions`; vazio se não existir).
- Valores com espaço vêm entre aspas simples. Nunca imprime conteúdo de `.env*`.

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Testes que falham** (usam `make_project` + `PATH` com `claude`/`code` falsos
  escritos no `mktemp`, imprimindo saída no formato real do `claude plugin list` — copiar o
  formato de `❯ nome` / `Scope:` / `Status:` mostrado nesta sessão):
  - `detects a ddc project`; `reports node version from nvmrc and memory`
  - `finds app dir in subfolder` (`node-app-subdir` → `APP_DIR_CANDIDATES='app'`)
  - `reports existing dockerfile base and missing markers`
  - `lists compose services` (compose com `postgres` e `redis`)
  - `extracts vscode recommendations without jq`
  - `lists only user-scope enabled host plugins` (fake com um `project`/`disabled` e um
    `user`/`enabled` → só o segundo)
  - `works without claude or code on PATH` (variáveis vazias, exit 0)
  - `never prints env file contents` (`.env` com `SECRET=x` → saída não contém `SECRET`)
- [ ] **Step 3: Rodar** → FAIL. **Step 4: Implementar** (uma função por chave).
- [ ] **Step 5: Rodar** → PASS; `bash -n`; rodar contra
  `/home/walterfrey/Documentos/code/pesquisa-negocio-dev` e `../dataviz` (só leitura) e
  conferir a saída à mão.
- [ ] **Step 6: Ledger; commit** `feat(devcontainer): detect project stack and host setup`.

**Verify:** `bash .claude/skills/devcontainer/scripts/detect.test.sh` → `0 failed`.

---

### Task 5: Scripts de runtime do container (templates/devcontainer/)

**Contexts (Read first):**
- Todos os arquivos de `/home/walterfrey/Documentos/code/pesquisa-negocio-dev/.devcontainer/`
- `@.contexts/engineering/processes/devcontainer.md`; seção "Arquivos de respostas"

**Files:**
- Create: `.claude/skills/devcontainer/templates/devcontainer/{initialize.sh,post-create.sh,post-start.sh,claude-settings.sh,install-claude-plugins.sh,init-firewall.sh,firewall-allowlist.txt}`
- Test: `.claude/skills/devcontainer/templates/devcontainer/runtime.test.sh`

**Interfaces:**
- Consumes (em runtime, no projeto alvo): `.devcontainer/devcontainer.local.env` e
  `.devcontainer/devcontainer.answers.env`; env vars `DEVCONTAINER_FIREWALL`,
  `DEVCONTAINER_PASTA_COMPARTILHADA` continuam sobrepondo (compatibilidade com a referência).
- Produces: arquivos **estáticos** (sem placeholder), copiados como estão pelo `render.sh`.

Diferenças obrigatórias em relação à referência:
- `initialize.sh`: lê `DC_SHARED_FOLDER`/`DC_FIREWALL` do local.env (default `parent`/`off`),
  env var sobrepõe; mantém recusa de `/` e `$HOME`; fuso default `UTC` se não detectar (a
  referência fixava `America/Sao_Paulo`).
- `install-claude-plugins.sh`: listas vêm de `DC_CLAUDE_MARKETPLACES`/`DC_CLAUDE_PLUGINS`;
  marketplace com fonte em caminho absoluto que não existe no container → aviso e pula.
- `claude-settings.sh`: bypass e alias só se `DC_BYPASS_PERMISSIONS=on`; com `off`, remove a
  chave `defaultMode` se for `bypassPermissions` e remove o alias marcado.
- `post-create.sh`: roda `install-claude-plugins.sh`, depois `DC_INSTALL_DEPS_CMD` (se houver)
  no `DC_APP_DIR`; mensagem final aponta para `.devcontainer/README.md`. Sem texto do `pn`.
- `firewall-allowlist.txt`: lista da referência **sem** os comentários sobre o `pn`. Domínios
  extras são acrescentados pelo `render.sh` numa seção marcada (Task 8).
- `init-firewall.sh`: igual à referência.

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Testes que falham** (`runtime.test.sh`; rodam `initialize.sh` e
  `install-claude-plugins.sh` num repo em `mktemp`, com `claude` falso que grava os argumentos
  recebidos num arquivo):
  - `initialize writes env with workspace path and default firewall off`
  - `initialize honors DC_SHARED_FOLDER=off from local env`
  - `initialize lets DEVCONTAINER_FIREWALL override local env`
  - `initialize refuses home as shared folder`
  - `plugins installer adds only listed marketplaces and plugins`
  - `plugins installer skips local marketplace path that does not exist`
  - (claude-settings usa `jq`, que só existe no container: testar na Task 11)
- [ ] **Step 3: FAIL. Step 4: Implementar** a partir da referência.
- [ ] **Step 5: PASS; `bash -n`; `grep -rn "walterfrey\|pesquisa\|/pn\b\|pn@" templates/`
  → vazio.**
- [ ] **Step 6: Ledger; commit** `feat(devcontainer): add generic container runtime scripts`.

**Verify:** `bash .claude/skills/devcontainer/templates/devcontainer/runtime.test.sh` → `0 failed`.

---

### Task 6: Dockerfile — esqueleto e blocos marcados (`lib/dockerfile.sh`)

**Contexts (Read first):**
- `@.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md`
- `/home/walterfrey/Documentos/code/pesquisa-negocio-dev/.devcontainer/Dockerfile`
- `docs/claude-code/deployment/devcontainer.md`; `@.contexts/engineering/processes/deploy.md`
- Seção "Marcadores" deste plano

**Files:**
- Create: `.claude/skills/devcontainer/templates/Dockerfile.skeleton`, `templates/dockerfile-dev.block`, `templates/dockerfile-emulators.block`
- Create: `.claude/skills/devcontainer/scripts/lib/dockerfile.sh`
- Test: `.claude/skills/devcontainer/scripts/lib/dockerfile.test.sh`

**Interfaces:**
- Produces: `render_dockerfile <path> <dry_run>` → cria do esqueleto se ausente; se existe com
  marcadores, substitui só o conteúdo entre eles; se existe sem marcadores, retorna 3.
  Bloco `emulators` presente só se `firebase` ∈ `DC_SERVICES` (removido entre marcadores se
  saiu da lista).

Conteúdo:
- `Dockerfile.skeleton`:
  ```dockerfile
  # syntax=docker/dockerfile:1
  FROM @@DC_BASE_IMAGE@@ AS base
  WORKDIR /app
  # TODO(deploy): dependências de sistema que o app precisa em runtime.

  # >>> devcontainer:dev — gerado pela skill devcontainer; não editar à mão
  # <<< devcontainer:dev

  FROM base AS prod
  # TODO(deploy): copiar manifestos, instalar dependências de produção, build e CMD.
  # Ver .contexts/engineering/processes/deploy.md e ADR 0006.
  COPY . .
  CMD ["sh", "-c", "echo 'TODO(deploy): defina o CMD de produção' >&2; exit 1"]
  ```
  (com `DC_PARITY=dev-only`, vai para `.devcontainer/Dockerfile` sem o estágio `prod`.)
- `dockerfile-dev.block`: `FROM base AS dev`; `ARG TZ`, `ARG CLAUDE_CODE_VERSION=latest`,
  `ARG GIT_DELTA_VERSION`, `ARG ZSH_IN_DOCKER_VERSION` (últimas estáveis medidas no Step 1);
  `USER root`; apt da referência (`less git procps sudo fzf zsh man-db unzip gnupg2 gh
  iptables ipset iproute2 dnsutils aggregate jq nano vim curl wget ca-certificates`) +
  `@@DC_SYSTEM_PACKAGES@@`; usuário `@@DC_DEV_USER@@` (se a base for `node:*`, reusa `node`;
  senão `useradd -m -u 1000 -s /bin/zsh dev`); `/commandhistory`, `~/.claude`,
  `~/.config/gh` com dono certo; git-delta `.deb`; `USER @@DC_DEV_USER@@`; zsh-in-docker;
  Claude Code nativo (`curl -fsSL https://claude.ai/install.sh | bash -s
  "$CLAUDE_CODE_VERSION"`, `PATH` com `~/.local/bin`); `USER root`;
  `COPY --from=devcontainer init-firewall.sh /usr/local/bin/`,
  `COPY --from=devcontainer firewall-allowlist.txt /usr/local/etc/devcontainer/`; sudoers só
  para o firewall; `USER @@DC_DEV_USER@@`; `ENV DEVCONTAINER=true SHELL=/bin/zsh`.
- `dockerfile-emulators.block`: `FROM base AS emulators`; Java headless
  (`openjdk-21-jre-headless` ou o disponível em trixie — confirmar no Step 1);
  `npm install -g firebase-tools@<versão do devDependencies do projeto, senão última estável
  medida>`; `WORKDIR` = caminho do workspace via ARG; `CMD firebase emulators:start
  --project demo-local` (projeto `demo-*` não toca nuvem).

- [ ] **Step 1: Read contexts**; medir últimas estáveis de git-delta e zsh-in-docker e o
  pacote Java de trixie (`docker run --rm debian:trixie-slim apt-cache policy
  openjdk-21-jre-headless` ou equivalente). Registrar no report.
- [ ] **Step 2: Testes que falham:**
  - `creates dockerfile from skeleton with base dev and prod stages`
  - `replaces only the marked block and keeps prod untouched` (Dockerfile com `prod`
    customizado + marcadores → `prod` byte a byte igual)
  - `is idempotent` (2ª execução → `unchanged`)
  - `returns 3 when existing dockerfile has no markers` (e não altera o arquivo)
  - `adds emulators block only when firebase service is selected` / `removes it when deselected`
  - `uses node user for node base and creates dev user otherwise`
  - `dev-only parity writes .devcontainer/Dockerfile without prod stage`
- [ ] **Step 3: FAIL. Step 4: Implementar** (substituição de placeholder por parameter
  expansion `${tpl//@@KEY@@/$val}`; recorte entre marcadores com `awk`, sem `sed -i`).
- [ ] **Step 5: PASS; `bash -n`.**
- [ ] **Step 6: Ledger; commit** `feat(devcontainer): render dockerfile stages between markers`.

**Verify:** `bash .claude/skills/devcontainer/scripts/lib/dockerfile.test.sh` → `0 failed`.

---

### Task 7: `devcontainer.json`, `docker-compose.yml` e serviços (`lib/compose.sh`)

**Contexts (Read first):**
- `@.claude/rules/environments.md`; `@.contexts/engineering/processes/environments.md`
- `@.contexts/engineering/MEMORY.md` (imagem pgvector)
- Referência: `devcontainer.json`, `docker-compose.yml`
- Seção "Compose gerado" deste plano; spec §4 (serviços por nome)

**Files:**
- Create: `.claude/skills/devcontainer/templates/services/postgres.yml`, `templates/services/firebase.yml`
- Create: `.claude/skills/devcontainer/scripts/lib/compose.sh`
- Test: `.claude/skills/devcontainer/scripts/lib/compose.test.sh`

**Interfaces:**
- Produces: `render_devcontainer_json`, `render_compose` (strings; quem grava é `write.sh`).
  `devcontainer.json`: `name`, `dockerComposeFile` (ordem da seção "Compose gerado"),
  `service: workspace`, `runServices: [workspace, <serviços>]`, `shutdownAction:
  stopCompose`, `initializeCommand: bash .devcontainer/initialize.sh`, `workspaceFolder:
  ${localWorkspaceFolder}`, `remoteUser: DC_DEV_USER`, `updateRemoteUserUID: true`,
  `postCreateCommand`/`postStartCommand`, `waitFor: postStartCommand`, `forwardPorts`,
  `customizations.vscode.extensions` (sempre inclui `anthropic.claude-code`, sem duplicata,
  ordenado), settings `claudeCode.useTerminal: true`, e se bypass `on`:
  `claudeCode.allowDangerouslySkipPermissions: true`,
  `claudeCode.initialPermissionMode: bypassPermissions`; perfis zsh/bash.
- `services/postgres.yml`: serviço `postgres` (`pgvector/pgvector:0.8.6-pg18`, env
  `POSTGRES_PASSWORD=postgres`, `POSTGRES_DB=app`, volume `postgres-data`, healthcheck
  `pg_isready`, **sem** `ports` publicados no host); acrescenta ao `workspace`:
  `DATABASE_URL`, `depends_on: postgres: condition: service_healthy`.
- `services/firebase.yml`: serviço `firebase` (build `target: emulators`, mesmo
  context/additional_contexts do workspace, monta o workspace, sem `ports` no host);
  `workspace` ganha `FIRESTORE_EMULATOR_HOST=firebase:8080`,
  `FIREBASE_AUTH_EMULATOR_HOST=firebase:9099`, `FIREBASE_STORAGE_EMULATOR_HOST=firebase:9199`
  (portas lidas do `firebase.json` do projeto quando definidas).
- Serviço do catálogo cujo nome já está em `COMPOSE_SERVICES` do compose do projeto → não é
  incluído (sem duplicar); o compose do projeto entra no `dockerComposeFile`.

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Testes que falham:**
  - `always includes claude code extension once`
  - `lists compose files in order with project compose and selected services`
  - `skips catalog service already defined in project compose`
  - `sets service addresses by name in workspace environment`
  - `omits bypass settings when bypass is off`
  - `build context points to app dir with devcontainer additional context`
  - `generated json has no absolute host path` (sem `/home/`, sem `$HOME`)
  - Se `docker` existir: `generated compose passes docker compose config` (com `.env` de teste
    contendo `LOCAL_WORKSPACE_FOLDER`).
- [ ] **Step 3: FAIL. Step 4: Implementar** (JSON gerado inteiro por função; escape de string
  JSON por função `json_str`; nada de editar JSONC existente).
- [ ] **Step 5: PASS; `bash -n`.**
- [ ] **Step 6: Ledger; commit** `feat(devcontainer): render compose and devcontainer json`.

**Verify:** `bash .claude/skills/devcontainer/scripts/lib/compose.test.sh` → `0 failed`.

---

### Task 8: Orquestração `render.sh` (escrita, dry-run, ignores, README, idempotência)

**Contexts (Read first):**
- Seção CLIs deste plano; spec §5.2, §6.5, §6.6
- Libs das Tasks 3, 6, 7

**Files:**
- Create: `.claude/skills/devcontainer/scripts/lib/write.sh`
- Create: `.claude/skills/devcontainer/scripts/render.sh`
- Create: `.claude/skills/devcontainer/templates/README.md.tmpl`
- Test: `.claude/skills/devcontainer/scripts/render.test.sh`

**Interfaces:**
- `write_file <path> <content> <dry_run>` → imprime `create|update|unchanged <path relativo>`;
  em dry-run não grava. `ensure_lines <file> <lines...>` → acrescenta linhas que faltam
  (`.gitignore`: `.devcontainer/.env`, `.devcontainer/docker-compose.compartilhada.yml`,
  `.devcontainer/devcontainer.local.env`; `.dockerignore` no `DC_APP_DIR`: `.env*`,
  `!.env.example`, `secrets/`, `node_modules`, `.git`, `.devcontainer/.env`).
- `render.sh`: `load_answers` → `validate_answers` (exit 2) → Dockerfile (exit 3 sem
  marcadores; nada mais é gravado nesse caso, saída diz `blocked <Dockerfile>`) → copia
  `templates/devcontainer/*` → `devcontainer.json`, `docker-compose.yml`, `services/*.yml`
  escolhidos (e remove os que saíram) → seção marcada de domínios extras na allowlist →
  README a partir do `.tmpl` (lista de escolhas, logins, isolado×compartilhado, como
  reabrir) → ignores.

- [ ] **Step 1: Read contexts.**
- [ ] **Step 2: Testes que falham** (projeto por `make_project` + answers escritos pelo teste):
  - `dry run lists files and writes nothing`
  - `renders a complete devcontainer for an empty node project`
  - `second run with same answers reports everything unchanged` (idempotência)
  - `exits 2 with all validation errors and writes nothing`
  - `exits 3 for existing dockerfile without markers and writes nothing`
  - `adds ignore entries once`
  - `no generated tracked file contains the repo absolute path` (varre tudo menos `.env`)
  - `removes deselected service file`
  - `python project gets dev user and no node specifics` (fixture `python`, base
    `python:3.13-slim-trixie` — confirmar tag)
- [ ] **Step 3: FAIL. Step 4: Implementar.**
- [ ] **Step 5: PASS; todos os `*.test.sh` da skill PASS; `bash -n`; `wc -l` de cada arquivo ≤ 500.**
- [ ] **Step 6: Ledger; commit** `feat(devcontainer): orchestrate idempotent rendering`.

**Verify:** `for t in $(find .claude/skills/devcontainer -name '*.test.sh'); do bash "$t" || exit 1; done` → todos `0 failed`.

---

### Task 9: `SKILL.md` — fluxo da conversa

**Contexts (Read first):**
- `@.claude/skills/using-ddc/SKILL.md`, `@.claude/skills/deploy/SKILL.md` (formato de frontmatter/descrição)
- `@.contexts/engineering/processes/devcontainer.md`, ADR 0006
- Spec §6 inteiro e §7; seções "Arquivos de respostas" e "CLIs"

**Files:**
- Create: `.claude/skills/devcontainer/SKILL.md` (≤ 300 linhas)

**Interfaces:**
- Consumes: `detect.sh`, `render.sh`, AskUserQuestion.
- Produces: o fluxo que o dev usa.

Conteúdo obrigatório (com referências, sem copiar doutrina do doc de processo):
1. Frontmatter: `name: devcontainer`; `description` com gatilhos ("container de dev",
   "devcontainer", "segunda conta do Claude", "rodar em container", "paridade dev prod").
2. **Pré-checagem** (spec §6.1).
3. **Detecção:** `bash .claude/skills/devcontainer/scripts/detect.sh --repo "$PWD"`; resumo em
   ≤ 8 linhas ao dev.
4. **Modo novo × ajustar** (spec §6.3): com `.devcontainer/` existente, `render.sh --dry-run`
   com as respostas atuais (ou inferidas) e, para cada `update`, perguntar *manter / ajustar
   ao modelo / ver diff* (recomendação + porquê). Com a referência sem marcadores → caminho
   de reestruturação (item 6).
5. **Perguntas** em até 4 telas de AskUserQuestion (spec §6.4, já sem "conta separada"),
   cada uma com opção `(Recomendado)` primeiro e descrição com porquê e troca; defaults vêm
   de `detect.sh` e de respostas anteriores. Regras de recomendação: base Debian slim (ADR
   0006); serviços detectados marcados; plugins de escopo user marcados exceto os que usam
   bot/canal (ex.: `discord`) — desmarcados com aviso de token disputado; firewall
   desligado se o projeto usa WebFetch/pesquisa, senão ligado; bypass `on`. Extensões
   pessoais do host → oferecer `dev.containers.defaultExtensions` nas configurações de
   usuário do VS Code (fora do repo), só com OK.
6. **Dockerfile existente sem marcadores:** o Claude reestrutura (garante estágio `base` com
   o runtime compartilhado, insere os marcadores vazios após ele, nomeia o estágio final de
   deploy `prod` sem mudar o conteúdo dele, oferece trocar a base Alpine pela Debian slim
   como escolha recomendada), mostra `git diff --no-index` do antes/depois e só grava com
   OK. Mesmo procedimento para `firebase.json` (`host: 0.0.0.0` nos emuladores).
7. **Gravar respostas**, `render.sh --dry-run`, mostrar a lista, OK, `render.sh`.
8. **Verificação:** `bash -n .devcontainer/*.sh`; `docker compose -f ... config` se houver
   Docker; oferecer (escolha) `docker build --target dev` e `--target prod` quando o prod não
   é esqueleto.
9. **Aviso final** — bloco literal com título `LEIA COM ATENÇÃO!!!`, conteúdo do spec §6.7
   (logins `claude` e `gh auth login` dentro do container; nada do host copiado; o que fica
   exposto em bypass; MCPs de usuário a refazer; Rebuild quando mudar Dockerfile/allowlist/
   montagens; como abrir). Exibido sempre, mesmo se o dev pulou etapas.
10. **Não fazer:** commit automático; montar credenciais; editar `base`/`prod` em reexecução.

- [ ] **Step 1: Read contexts. Step 2: Escrever. Step 3: Self-check** — cada item do spec §6
  e §7 tem passo no `SKILL.md`; nenhum parágrafo duplica o doc de processo (referência
  `@.contexts/engineering/processes/devcontainer.md`).
- [ ] **Step 4: Ledger; commit** `feat(devcontainer): add guided devcontainer skill`.

**Verify:** `wc -l .claude/skills/devcontainer/SKILL.md` ≤ 300; Read de cada path citado.

---

### Task 10: Registro no harness (hook de sugestão)

**Contexts (Read first):**
- `.claude/hooks/suggest-skills.cjs` (tabela de regex, linhas 60–80)
- `.claude/hooks/session-start-announce.cjs` (ver se o catálogo é estático)

**Files:**
- Modify: `.claude/hooks/suggest-skills.cjs` (linha nova:
  `[/\b(dev ?containers?|container de dev|segunda conta do claude)\b/, ['devcontainer'], [`${E}/processes/devcontainer.md`]]`)
- Modify: `.claude/hooks/session-start-announce.cjs` **só se** o catálogo for estático.
- Modify: `.claude/skills/decisions/SKILL.md` ("existentes: `0001`–`0004`" → até `0006`) e `.claude/skills/using-ddc/SKILL.md` (seção ADRs ganha a 0006) — listas defasadas apontadas na review da Task 1.

- [ ] **Step 1: Read.** **Step 2: Teste manual que falha:**
  `echo '{"prompt":"quero um devcontainer"}' | node .claude/hooks/suggest-skills.cjs` não
  sugere `devcontainer` (conferir o formato de entrada esperado no próprio hook).
- [ ] **Step 3: Editar. Step 4: Mesmo comando sugere `devcontainer` e o path.**
- [ ] **Step 5: Ledger; commit** `feat(devcontainer): suggest skill on devcontainer prompts`.

**Verify:** saída do comando do Step 4.

---

### Task 11: Verificação ponta a ponta + PR de docs

**Contexts (Read first):**
- `@.claude/skills/verification-before-completion/SKILL.md`
- Spec §2 (critérios) e §6.6

**Files:**
- Create: `docs/plans/2026-11-17-devcontainer-skill/reports/e2e.md`
- Modify (branch `docs/devcontainer-skill`): `CLAUDE.md` (lista Processes ganha `devcontainer`)

- [ ] **Step 1: Projeto Node vazio** (`make_project node` em `mktemp`): respostas com
  `postgres`, render, `docker compose -f .devcontainer/docker-compose.yml -f ... config`,
  `docker build --target dev` e `--target prod` (via compose para o dev; `docker build`
  puro para o prod, **sem** o contexto `devcontainer`, provando que o prod não depende dele).
  Dentro da imagem dev: `claude --version`, `zsh --version`, `gh --version`,
  `id -un` = `node`, `bash /…/claude-settings.sh` com `DC_BYPASS_PERMISSIONS` on/off e
  conferir `~/.claude/settings.json`.
- [ ] **Step 2: Subir de verdade** com `npx @devcontainers/cli up --workspace-folder <tmp>`
  (se disponível) e, no container: `psql "$DATABASE_URL" -c 'select 1'` resolve `postgres`
  pelo nome.
- [ ] **Step 3: Cópias descartáveis** (`cp -a` para `mktemp`, originais intocados) de
  `pesquisa-negocio-dev` e `dataviz`: `render.sh --dry-run` → pesquisa: `update` nos
  arquivos de `.devcontainer/` e `blocked` não ocorre (Dockerfile da referência fica em
  `.devcontainer/` → `dev-only`); dataviz: `blocked app/Dockerfile`/`Dockerfile` (sem
  marcadores), como esperado.
- [ ] **Step 4: Idempotência** — segundo render no projeto do Step 1 → tudo `unchanged`.
- [ ] **Step 5: Anti-objetivos** — `grep -rn "$HOME\|/home/" <tmp>/.devcontainer --exclude=.env --exclude=docker-compose.compartilhada.yml` → vazio; nenhum volume monta `~/.ssh`/`~/.claude`/`~/.config/gcloud`.
- [ ] **Step 6: Item manual para o dono** (registrar no report, não marcar como feito):
  abrir um projeto no VS Code → "Reopen in Container" → conferir que a extensão abre em
  bypass e o aviso **LEIA COM ATENÇÃO!!!** aparece no fim da skill.
- [ ] **Step 7: Report + ledger.** Branch `docs/devcontainer-skill`: commit do spec, plano,
  reports e `CLAUDE.md` (`docs(devcontainer): add design, plan and skill catalog entry`).
  PRs só quando o dono pedir.

**Verify:** report com comandos e saídas reais de cada step.
