# Skill `devcontainer` — design

- **Data:** 2026-11-17
- **Status:** rascunho para aprovação
- **Origem:** `.devcontainer/` do `pesquisa-negocio-dev` (derivado da referência da Anthropic,
  `docs/claude-code/deployment/devcontainer.md`)

## 1. Intenção e porquê

Uma skill do framework DDC que instala, em qualquer projeto que use `.contexts/`, o modo de
desenvolvimento em container com Claude Code. Dois motivos, nas palavras do dono:

1. **Rodar uma segunda conta do Claude ao lado da do host**, no mesmo projeto, isolada (conta,
   config, plugins, histórico próprios; bypass de permissões só dentro do container).
2. **Padronizar o ambiente para um possível deploy validado em nuvem**: o container de dev e a
   imagem de deploy saem do mesmo `Dockerfile`, da mesma base, com o mesmo runtime.

A skill precisa ser agnóstica de stack, de usuário (nenhum caminho, nome ou credencial fixos)
e de plugins, lendo do próprio projeto e do host o que já existe. O fluxo é limpo, simples e
guiado por perguntas de escolha: **tudo que for possível vira escolha do dev, sempre com uma
opção recomendada e o porquê**.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Em um projeto DDC sem container: gerar `Dockerfile` em estágios (`base`/`dev`/`prod`) e
  `.devcontainer/` completo, pronto para "Reopen in Container".
- Em um projeto que já tem configuração (ex.: `pesquisa-negocio-dev`): comparar com o modelo e
  perguntar item a item se ajusta.
- Mesmas respostas → mesmos arquivos (determinístico, testável).
- Terminar com o aviso **LEIA COM ATENÇÃO!!!** (§6.7).

**Não-objetivos**
- Gerar o estágio `prod` pronto por stack (sai como esqueleto com TODO quando não há deploy).
- Pipeline de CI/CD, `cloudbuild.yaml`, config do provedor de nuvem.
- Docker dentro do container (socket do host = root no host; anula o isolamento).
- Host Windows nativo (suportados: Linux, macOS, Windows via WSL2).
- Ambiente de dev rodando na nuvem (Codespaces etc.) — leitura 3 descartada no brainstorm.

**Anti-objetivos** (falha mesmo que "funcione")
- Copiar ou montar credenciais do host (`~/.ssh`, `~/.config/gcloud`, tokens, `.env`).
- Qualquer caminho/nome do usuário escrito em arquivo versionado.
- Sobrescrever `Dockerfile`, `.devcontainer/` ou `.gitignore` sem mostrar o diff e ter o OK.
- O `SKILL.md` repetir doutrina que já mora em `.contexts/` (princípio "não duplique").

## 3. Restrições

- **Host:** só `bash`, `git`, Docker e VS Code com Dev Containers. Sem `jq`, Node ou Python
  exigidos no host — o gerador é bash puro.
- **Versões:** runtime vem de `.contexts/engineering/MEMORY.md` do projeto (hoje Node 26.10.0
  em Docker; Functions `nodejs24`, E1) e dos manifestos (`package.json#engines`, `.nvmrc`,
  `pyproject.toml`…). Divergência entre eles e a MEMORY é **avisada**, não corrigida em
  silêncio (ex.: dataviz usa `node:24-alpine`).
- **Base (decidido pelo dono):** Debian slim (`node:<pin>-trixie-slim` para Node) em dev **e**
  prod. Claude Code, iptables, zsh-in-docker e `.deb` do git-delta são Debian; prod em musl e
  dev em glibc quebra a paridade. Isso **muda a doutrina**: o ADR 0006 substitui em parte o
  0004 (a imagem `node:26-alpine`) e o plano atualiza junto `stacks/runtime/node@26.md`, a
  skill `deploy`, a `MEMORY.md` e `decisions/README.md`. Em projeto cujo prod já é Alpine
  (ex.: dataviz), a troca de base é oferecida como escolha recomendada, com diff.
- **Convenções DDC:** skill em layout plano `.claude/skills/devcontainer/SKILL.md`; arquivos
  150–500 linhas; Conventional Commits; ADR no formato do skill `decisions`.
- A skill roda no **Claude do host**, na raiz do projeto alvo, antes de o container existir.

## 4. Abordagens consideradas

| | Abordagem | Troca |
|---|---|---|
| A | Só `SKILL.md` + modelos; Claude preenche à mão | Flexível; resultado varia por execução, não testável |
| **B** | **Claude conversa e detecta; script bash gera a partir de modelos fixos** | **Determinístico e testável; dois artefatos para manter** |
| C | Wizard bash com `read`, skill só chama | Roda sem Claude; perde detecção, recomendações e a UI de escolhas |

**Escolhida: B.** O dono quer um processo que qualquer dev rode várias vezes em qualquer
projeto; só um gerador determinístico garante resultado igual e verificável. O Claude fica com
o que só ele faz bem: ler o projeto, explicar recomendações e reestruturar um `Dockerfile` de
deploy existente (caso que não cabe em modelo).

Decisões do brainstorm sobre a imagem:
- **Dev e prod no mesmo `Dockerfile`** (leitura 2): estágios `base` → `dev` e `base` → `prod`.
- **Sem deploy existente:** `prod` sai como **esqueleto** (herda `base`, `COPY`/`CMD` com TODO).
- **Serviços de apoio** (Postgres/pgvector, emuladores do Firebase…) **sobem junto**, como
  serviços extras no `docker-compose.yml` do devcontainer, e o app no container fala com eles
  **pelo nome do serviço** (ex.: `postgres:5432`, `firebase:8080`), não por `localhost` do host.
  Os endereços entram como env vars no serviço `workspace` (rule `environments`: config por
  env, nunca literal no código); emuladores precisam escutar em `0.0.0.0`. Na skill, quais
  serviços sobem continua sendo escolha, com os detectados marcados como recomendados.

## 5. Artefatos

### 5.1 No framework (este repositório)

```
.claude/skills/devcontainer/
  SKILL.md                  # fluxo da conversa (§6); referencia o doc de processo
  scripts/detect.sh         # detecção determinística → KEY=value no stdout
  scripts/render.sh         # respostas + modelos → arquivos no projeto alvo
  templates/                # modelos (§5.2), parametrizados por placeholders
.contexts/engineering/processes/devcontainer.md   # doutrina: porquê, isolamento, limites
.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md  # ADR (supersede parte do 0004)
```
Mais: atualizações de doutrina da troca Alpine → Debian (§3); entrada da skill no
`CLAUDE.md` (categoria Processes), no catálogo do hook
`suggest-skills` se ele tiver lista de skills, e no índice `decisions/README.md`.

### 5.2 No projeto alvo (gerados)

| Arquivo | Origem no pesquisa-negocio-dev | O que muda |
|---|---|---|
| `Dockerfile` (raiz, ou o caminho detectado) | `.devcontainer/Dockerfile` | Vira estágios `base`/`dev`/`prod`; pacotes do `dev` iguais aos atuais; `base` = runtime do projeto |
| `.devcontainer/devcontainer.json` | igual | Nome do projeto, extensões escolhidas, `forwardPorts` escolhidas, serviços em `runServices` |
| `.devcontainer/docker-compose.yml` | igual | `build.context: ..`, `target: dev`; serviços extras escolhidos (Postgres/pgvector, emuladores) |
| `.devcontainer/initialize.sh` | igual | Sem mudança de lógica (já é agnóstico) |
| `.devcontainer/post-create.sh` | igual | Mensagem genérica; instala dependências do projeto se escolhido (`pnpm install` etc.) |
| `.devcontainer/post-start.sh`, `claude-settings.sh` | iguais | Bypass vira opcional (escolha) |
| `.devcontainer/install-claude-plugins.sh` | igual | Listas de marketplaces/plugins vêm das respostas |
| `.devcontainer/init-firewall.sh`, `firewall-allowlist.txt` | iguais | Allowlist + domínios extras escolhidos |
| `.devcontainer/README.md` | igual | Gerado com as escolhas; sem texto do `pn` |
| `.devcontainer/devcontainer.answers.env` | — | **Novo**, versionado: respostas da última execução, sem segredo; vira default no próximo run |
| `.gitignore` | — | Acrescenta `.devcontainer/.env` e `.devcontainer/docker-compose.compartilhada.yml` |

Com o build context na raiz, `init-firewall.sh` e a allowlist entram no estágio `dev` via
`COPY .devcontainer/...`; o `prod` não copia nada de `.devcontainer/`.

## 6. Fluxo da skill

### 6.1 Pré-checagem
Raiz tem `.contexts/`? (senão: avisa que a skill é para projetos DDC e pergunta se segue).
`docker` e `bash` no host? Mudanças não commitadas em `Dockerfile`/`.devcontainer/`? → avisa e
pergunta se segue.

### 6.2 Detecção (`detect.sh`, sem perguntar)
Stack e versões; `Dockerfile`(s) existentes e base deles; `docker-compose.yml`/`firebase.json`
(serviços candidatos); `.devcontainer/` existente; `.vscode/extensions.json` (recomendações);
`code --list-extensions` do host (opcional); `claude plugin list` + `marketplace list` do host
(plugins de escopo user, habilitados); scripts de `package.json` com porta; fuso. O Claude
mostra um resumo curto do que achou antes das perguntas.

### 6.3 Modo
- **Novo:** segue para as perguntas.
- **Já configurado:** compara cada item (§5.2) com o que o modelo geraria e, para cada
  diferença, pergunta *manter / ajustar ao modelo / ver diff*, com recomendação. Se existir
  `devcontainer.answers.env`, as respostas dele viram os defaults.

### 6.4 Perguntas (AskUserQuestion; até 4 por tela; opção recomendada primeiro com
"(Recomendado)"; descrição diz o porquê e a troca)

1. **Estrutura** — paridade dev↔prod (Dockerfile em estágios vs Dockerfile só de dev) · base
   (Debian slim recomendado / manter a base atual com aviso de paridade parcial) · raiz do app
   e local do `Dockerfile` (quando há mais de um candidato). A conta separada não é pergunta
   (§7.6).
2. **Ambiente** — runtime e versão (detectada, com aviso se diverge da MEMORY) · pacotes de
   sistema extras (detectados: python3, zip…) · serviços que sobem junto (recomendado: subir
   junto os detectados) · portas encaminhadas · instalar dependências no post-create.
3. **Ferramentas** — extensões VS Code (do `.vscode` marcadas; do host opcionais) · plugins do
   Claude (do host marcados; plugins com bot/canal, como `discord`, desmarcados com aviso de
   token disputado; marketplace local só funciona se o caminho estiver montado).
4. **Segurança e rede** — pasta compartilhada (pasta-mãe / outra / desligada; `/` e `$HOME`
   recusados) · firewall de saída (desligado / ligado + domínios extras) · bypass de
   permissões como padrão no container (recomendado: sim, o container é o isolamento).

### 6.5 Prévia e Dockerfile existente
Grava as respostas em `devcontainer.answers.env`, roda `render.sh --dry-run` e lista os
arquivos que serão criados/alterados. Se já há `Dockerfile` de deploy, **o Claude** o
reestrutura em estágios (preservando o build de prod), mostra o diff e só grava com OK.

### 6.6 Geração e verificação
`render.sh` grava os arquivos; depois: `bash -n` em todos os scripts, `docker compose config`
no compose gerado. Oferece como escolha `docker build --target dev` (e `--target prod` quando
não é esqueleto) para validar já.

### 6.7 Aviso final — **LEIA COM ATENÇÃO!!!**
Bloco em destaque, sempre exibido, com:
- Logins a fazer **dentro** do container: `claude` com a segunda conta; `gh auth login`.
  Ficam em volumes próprios e sobrevivem a rebuild.
- Nada do host foi copiado: SSH, nuvem, tokens, `.env`. Não monte isso no container.
- O que fica exposto em bypass: a pasta do projeto e a pasta compartilhada (incluindo `.env`
  de outros projetos nela), sem confirmação.
- MCPs de usuário do host precisam ser adicionados de novo no container.
- Mudou `Dockerfile`, allowlist ou pasta compartilhada → **Rebuild Container**.
- Como abrir: "Dev Containers: Reopen in Container".

## 7. Decisões tomadas após a revisão (chamadas do Claude, sujeitas a correção)

1. **Respostas do projeto × do dev.** Dois arquivos. `devcontainer.answers.env` (versionado):
   estrutura, runtime, pacotes, serviços, portas, extensões do `.vscode`, domínios extras da
   allowlist. `devcontainer.local.env` (no `.gitignore`): plugins/marketplaces do host,
   extensões do host, bypass, pasta compartilhada, firewall on/off. Os scripts de
   `.devcontainer/` leem o local em runtime (como a referência faz com `DEVCONTAINER_*`), então
   nenhum caminho ou preferência pessoal vai para arquivo versionado e um segundo dev não vê
   diff.
2. **Agnóstico de stack de verdade.** O estágio `dev` não depende de Node: Claude Code pelo
   instalador nativo (não `npm -g`), usuário não-root genérico criado no estágio (ou reuso do
   UID 1000 se a base já tiver um, como `node`), `updateRemoteUserUID: true`. Um só conjunto de
   modelos; testes com fixtures Node e Python.
3. **Emuladores do Firebase** viram serviço próprio `firebase`, construído de um estágio
   `emulators` do mesmo `Dockerfile` (`base` + Java + `firebase-tools`), montando o workspace.
   A troca de `host` para `0.0.0.0` no `firebase.json` é mostrada como diff e só gravada com OK
   (no host o efeito é só escutar em todas as interfaces).
4. **Compose existente é reaproveitado, não duplicado:** os serviços de um
   `docker-compose.yml` do projeto entram pela lista `dockerComposeFile` do devcontainer; a
   skill avisa se portas publicadas colidem com o host.
5. **App em subpasta** (ex.: `app/` com `package.json`): a skill distingue raiz do repositório
   (onde está `.contexts/`, montada como workspace) e raiz do app (onde ficam `Dockerfile` e
   build context). Se houver mais de um candidato, pergunta. `.dockerignore` entra nos
   artefatos (criado ou completado com diff): `.env*` exceto `.env.example`, `secrets/`,
   `node_modules`, `.git`. O próprio repositório do framework é alvo suportado.
6. **Sem pergunta "conta separada".** Montar o `~/.claude` do host é anti-objetivo, então o
   volume próprio é sempre gerado. Usar a mesma conta ou a segunda é só qual login o dev faz
   dentro do container; o aviso final diz isso.
7. **Quem é dono de cada parte do `Dockerfile`.** O `render.sh` só escreve entre marcadores
   (`# >>> devcontainer:dev` … `# <<< devcontainer:dev`, idem `emulators`). `base` e `prod`
   são do projeto: criados como esqueleto na primeira vez, nunca regenerados depois.
   Reexecução substitui só os blocos marcados, o que mantém a idempotência e preserva vários
   alvos de prod (ex.: `runner` e `jobs` do dataviz).

## 8. Deixado para quem constrói

- Formato exato dos placeholders e do `answers.env` (sugestão: `KEY=value`, listas separadas
  por espaço, lido com `source`).
- Como o `render.sh` lida com JSONC do `devcontainer.json` sem `jq` (gerar inteiro a partir do
  modelo, nunca editar o existente).
- Testes do gerador: projetos-exemplo em diretório temporário — vazio; Node sem Dockerfile;
  com Dockerfile de deploy; com `.devcontainer` estilo pesquisa-negocio-dev; reexecução
  idempotente (segunda execução com as mesmas respostas não muda nada).
- Texto do doc de processo e do ADR 0006, seguindo o skill `decisions`.
