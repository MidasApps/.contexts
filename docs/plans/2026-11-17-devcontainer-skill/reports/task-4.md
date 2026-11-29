# Task 4 — Detecção (`detect.sh`) — report

**Status:** DONE_WITH_CONCERNS (concerns de baixo impacto, abaixo)
**Commit:** `01796ed5 feat(devcontainer): detect project stack and host setup` (branch `feat/devcontainer-skill`)

## Contexts lidos
- Plano: Global Constraints, Interfaces compartilhadas (CLIs, arquivos de respostas), Task 3 e Task 4
- Spec §6.1–§6.4
- `.contexts/engineering/MEMORY.md` (linha `| Runtime | **Node.js 26.10.0** ...`)
- `lib/testing.sh`, `lib/answers.sh`, `lib/answers.test.sh`, `lib/testing.test.sh` (estilo e helpers)
- Rules `testing`, `security`, `ai-friendly-code`, `commits`
- Formato real de `claude plugin list` (do brief) e `claude plugin marketplace list` (rodado no host, só leitura)

## O que foi construído
| Arquivo | Linhas |
|---|---|
| `.claude/skills/devcontainer/scripts/detect.sh` | 334 |
| `.claude/skills/devcontainer/scripts/detect.test.sh` | 427 |

`bash detect.sh --repo <dir>` imprime as 20 chaves do plano, sempre na mesma ordem, uma por
linha, no formato `KEY='valor'` (listas separadas por espaço), e sai com 0. Uma função por
chave (`detect_*`). Usa só bash, find, grep, sed, awk, sort, tr, head, readlink e timeout.
`LC_ALL=C`. Nunca abre `.env*`: só procura nomes de manifesto, Dockerfile, compose,
`firebase.json` e `.vscode/extensions.json`. `claude` e `code` do host são opcionais. Rodam
com stdin fechado e `timeout 30`, e cada linha da saída passa por um regex estrito antes de
entrar no resultado. `testing.sh` e `testing.test.sh` não mudaram.

Os testes rodam com um `PATH` montado no `mktemp`. Ele tem links só para as ferramentas acima,
mais os `claude`/`code` falsos de cada teste. Assim o `claude`/`code` real do host nunca entra
num teste. Todo projeto vem de `make_project`.

## Testes
```
ok   - detects a ddc project
ok   - leaves memory node version empty outside ddc
ok   - reports node version from nvmrc and memory
ok   - reads memory version followed by a label
ok   - falls back to engines.node and npm lockfile
ok   - detects a python project
ok   - finds app dir in subfolder
ok   - lists root and subfolder candidates up to depth 2
ok   - reports existing dockerfile base and missing markers
ok   - reports markers and skips the platform flag
ok   - lists compose services
ok   - ignores services of the devcontainer compose
ok   - reports firebase.json
ok   - extracts vscode recommendations without jq
ok   - reports ports from package scripts
ok   - reports host timezone
ok   - lists only user-scope enabled host plugins
ok   - reports local and git marketplace sources
ok   - lists host vscode extensions
ok   - works without claude or code on PATH
ok   - prints every key once
ok   - never prints env file contents
ok   - rejects a missing repo argument
23 passed, 0 failed
```
- Red primeiro: 22 falhas com `detect.sh` ausente. Depois, uma falha nova (MEMORY com
  `**Node.js 24 LTS**`) antes de afrouxar o regex.
- Mutações manuais para checar que os testes pegam regressão:
  - sem o filtro de escopo/status: falha `lists only user-scope...`;
  - sem a exclusão de `.devcontainer/`: falha `ignores services...`;
  - sem `node_modules` ou `dist` no prune: falha `finds app dir...`. A primeira versão desse
    teste deixava a mutação passar, porque o fixture estava fundo demais. Corrigido.
- `lib/testing.test.sh`: 7 passed, 0 failed. `lib/answers.test.sh`: 22 passed, 0 failed.

## `bash -n`
OK em `detect.sh`, `detect.test.sh` e `lib/*.sh`.

## shellcheck (`koalaman/shellcheck:stable`, `-s bash`)
- `detect.sh`: limpo (exit 0).
- `detect.test.sh`: só avisos de nível `info`, todos intencionais:
  - SC1091: `source` de `lib/testing.sh`;
  - SC2016: aspas simples no script falso que o teste gera.
- Com `-S warning`: limpo.

## Saída contra os repos reais (só leitura; nada foi escrito neles)
As chaves `HOST_*` são as mesmas nos dois repos. A lista de `HOST_EXTENSIONS` foi encurtada
(50 extensões) e o caminho local de marketplace foi trocado por `<host>`.

`pesquisa-negocio-dev`:
```
IS_DDC='no'
APP_DIR_CANDIDATES=''
RUNTIME='unknown'
RUNTIME_VERSION=''
MEMORY_NODE_VERSION=''
PACKAGE_MANAGER='none'
DOCKERFILES='.devcontainer/Dockerfile'
DOCKERFILE_BASES='.devcontainer/Dockerfile=node:26.10.0-trixie'
HAS_MARKERS='.devcontainer/Dockerfile=no'
COMPOSE_FILES=''
COMPOSE_SERVICES=''
FIREBASE_JSON=''
HAS_DEVCONTAINER='yes'
HAS_ANSWERS='no'
VSCODE_EXTENSIONS='anthropic.claude-code'
PORTS=''
HOST_TZ='America/Sao_Paulo'
HOST_PLUGINS='caveman@caveman cli-anything@cli-anything discord@claude-plugins-official pn@plugins-locais superpowers@claude-plugins-official'
HOST_MARKETPLACES='caveman|JuliusBrussee/caveman claude-plugins-official|anthropics/claude-plugins-official cli-anything|HKUDS/CLI-Anything plugins-locais|<host>/pesquisa-negocio-dev'
HOST_EXTENSIONS='antfu.browse-lite anthropic.claude-code ... xyz.local-history'
```
Conferido à mão:
- Não tem `.contexts/` nem manifesto de app até a profundidade 2.
- O único Dockerfile é o da referência.
- Os composes ficam todos em `.devcontainer/` e por isso não contam.
- Dos plugins, só os de escopo user e habilitados aparecem. O plugin repetido
  (`devflow`, project/disabled) ficou de fora.

`dataviz`:
```
IS_DDC='yes'
APP_DIR_CANDIDATES='.'
RUNTIME='node'
RUNTIME_VERSION=''
MEMORY_NODE_VERSION='24'
PACKAGE_MANAGER='pnpm'
DOCKERFILES='Dockerfile landing/nxz-intelligence/Dockerfile'
DOCKERFILE_BASES='Dockerfile=node:24-alpine landing/nxz-intelligence/Dockerfile=node:24-alpine'
HAS_MARKERS='Dockerfile=no landing/nxz-intelligence/Dockerfile=no'
COMPOSE_FILES='docker-compose.yml'
COMPOSE_SERVICES='dataviz'
FIREBASE_JSON='firebase.json'
HAS_DEVCONTAINER='no'
HAS_ANSWERS='no'
VSCODE_EXTENSIONS=''
PORTS='3005'
HOST_TZ='America/Sao_Paulo'
(HOST_* iguais ao bloco acima)
```
Conferido à mão:
- O repo não tem `.nvmrc` nem `engines`, então `RUNTIME_VERSION` vem vazio. Está correto.
- O MEMORY do dataviz diz `**Node.js 24 LTS** (Krypton, pin ~24.18)`, o que dá `24`.
- `"dev": "next dev --turbopack --port 3005"`, o que dá a porta 3005.
- O compose tem um serviço, `dataviz`.
- `Dockerfile.dockerignore` não foi contado como Dockerfile.

Bônus, neste repo: `APP_DIR_CANDIDATES='app app/scripts'`, `RUNTIME_VERSION='26.10.0'` e
`MEMORY_NODE_VERSION='26.10.0'`.

## Desvios do plano (e porquê)
1. **Todo valor vem entre aspas simples**, não só os que têm espaço. É uniforme e pode ser lido
   com `source`, porque `'` é escapado como `'\''`. Também bate com o texto do próprio plano
   (`APP_DIR_CANDIDATES='app'`).
2. **A lista de pastas ignoradas cresceu**: além de `node_modules .git .next dist`, também
   `.venv venv target .history`. A `.history` (extensão Local History do VS Code) guarda cópias
   de `package.json` e de Dockerfile, e o `pesquisa-negocio-dev` tem uma. Pastas ocultas não
   contam como candidato a app (por exemplo `.claude/...`, `.devcontainer/`).
3. **`COMPOSE_FILES` e `COMPOSE_SERVICES` ignoram `.devcontainer/`.** Esse compose é gerado pela
   skill, e o `workspace` dele não é candidato a serviço. `HAS_DEVCONTAINER` já diz que ele existe.
4. **`RUNTIME_VERSION` depende do runtime**:
   - Node: `.nvmrc` > `engines.node`;
   - Python: `.python-version`.
   O plano tem uma cadeia única, e por ela um projeto Node com `.python-version` mostraria a
   versão do Python. Os arquivos de versão são procurados primeiro no app e depois na raiz.
5. **Chaves por app**: `RUNTIME`, `RUNTIME_VERSION`, `PACKAGE_MANAGER` e `PORTS` vêm do primeiro
   candidato (`.` vem primeiro; sem candidato, usa a raiz). `PACKAGE_MANAGER` volta para o
   lockfile da raiz quando o app não tem o seu (monorepo). O lockfile do pip é
   `requirements.txt` ou `Pipfile.lock`.
6. **`HOST_MARKETPLACES`** tem só os marketplaces usados por `HOST_PLUGINS`, no mesmo formato
   `nome|fonte` de `DC_CLAUDE_MARKETPLACES`. A fonte vira:
   - `GitHub (x)`: `x`;
   - `Folder (x)`: `x`;
   - `Git (url)`: a URL.
   O `Built in` e a seção `From claude.ai:` ficam de fora.
7. **`MEMORY_NODE_VERSION`** aceita só a major quando o MEMORY a escreve assim
   (`**Node.js 24 LTS**` dá `24`), como no dataviz. O regex é ERE (`sed -E`, `grep -E`), para
   funcionar também com sed e grep BSD.
8. **Mais testes que os 10 do plano** (23 no total), para cobrir as escolhas acima e o uso
   inválido.
9. **Uso inválido** (sem `--repo`, argumento desconhecido, pasta inexistente) sai com exit 2 e
   uma mensagem em stderr. O plano só define exit 0.
10. **`timeout 30`** em `claude` e `code`, quando `timeout` existe, para a detecção não travar.

## Concerns / perguntas em aberto
- **Listas separadas por espaço** quebram com caminho que tem espaço (pasta de app, Dockerfile,
  marketplace local). Uma fonte de marketplace com espaço é descartada pelo regex. Os outros
  casos saem quebrados. O plano escolheu esse formato para todas as listas, então ficou assim.
- **`HOST_MARKETPLACES` pode ter caminho absoluto do host** (marketplace `Folder`). Ele só deve ir
  para o `devcontainer.local.env`, que fica no `.gitignore`. A skill (Task 9) precisa avisar
  que esse marketplace só funciona se o caminho estiver montado (spec §6.4).
- **`HOST_PLUGINS` inclui `discord@...`.** Desmarcar plugin de bot/canal é papel do `SKILL.md`
  (spec §6.4), não da detecção.
- **O `packageManager` do `package.json` não é lido** (por exemplo `pnpm@10.32.1` no dataviz).
  Ele poderia fixar a versão do corepack no Dockerfile. Fica para a Task 6/7, se for útil.
- Testado só em Linux com `mawk 1.3.4`. O regex do `❯` usa escape octal (`\342\235\257`), que
  mawk e gawk aceitam. macOS (awk BSD) não foi testado.
- **A ordem dos candidatos é alfabética** (`.` primeiro). Num repo com `app/` e `web/` sem
  manifesto na raiz, o "app principal" é `app`. A escolha final é pergunta da skill
  (spec §6.4, item 1).
