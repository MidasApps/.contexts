---
title: Container de Desenvolvimento
type: processes
status: active
scope: engineering
last_updated: 2026-11-17
---

# Container de Desenvolvimento

Este documento prescreve **por que** um projeto DDC roda o desenvolvimento dentro de um container com Claude Code, **como** esse container se relaciona com a imagem de deploy, **o que** ele isola e **até onde** vai a proteção. É a doutrina que a skill `devcontainer` aplica; a skill conduz as escolhas e gera os arquivos, este documento explica o modelo e os limites.

Referências relacionadas: `@.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md` (base Debian slim e `Dockerfile` em estágios), `@.contexts/engineering/processes/environments.md` (ambientes e paridade), `@.contexts/engineering/processes/deploy.md` (pipeline e imagem de deploy), `@.contexts/engineering/rules/security.md`, `@.contexts/engineering/contracts/secrets.md`.

---

## 1. Por quê

Dois motivos, nesta ordem:

1. **Segunda conta do Claude Code, isolada da do host.** O container tem o próprio Claude Code (CLI e extensão do VS Code), com conta, configuração, histórico, plugins e MCPs próprios. A conta do host continua no host. As duas trabalham no mesmo projeto ao mesmo tempo, e só a do container pode rodar sem confirmações (bypass, escolha do projeto).
2. **Paridade dev↔prod.** O container de dev e a imagem de deploy saem do **mesmo `Dockerfile`**, da mesma base e com o mesmo runtime. O que o dev testa é o que vai para a nuvem (ADR 0006).

O container de dev **não é um quinto ambiente**. Ele é uma forma de rodar o ambiente `local` de `@.contexts/engineering/processes/environments.md` §1: dados sintéticos, emuladores, `APP_ENV=local`, `NODE_ENV=development`. Todas as regras de `local` continuam valendo, inclusive nunca apontar para `dev`, `staging` ou `prod` reais.

---

## 2. Modelo

### 2.1. Um `Dockerfile`, estágios com dono

| Estágio | Origem | Dono | Reexecução da skill |
|---|---|---|---|
| `base` | `FROM` com a base Debian slim pinada (`node:<pin da MEMORY>-trixie-slim` para Node) e o runtime do app | projeto | nunca toca |
| `dev` | `base` + ferramentas de desenvolvimento, Claude Code, usuário não-root, firewall | skill, entre marcadores `# >>> devcontainer:dev` … `# <<< devcontainer:dev` | substitui só o bloco marcado |
| `emulators` | `base` + Java + `firebase-tools`, só quando o serviço `firebase` foi escolhido | skill, entre marcadores `devcontainer:emulators` | substitui ou remove o bloco marcado |
| `prod` (um ou mais alvos) | `base` + build e `CMD` de produção | projeto | nunca toca |

Regras:

- **Uma base, uma libc.** `dev` e `prod` herdam o mesmo `base`. Trocar a base de um sem o outro quebra a paridade (ADR 0006).
- **O projeto é dono do que vai para produção.** Sem deploy existente, `prod` nasce como esqueleto com `TODO(deploy)`; a partir daí é do projeto, como qualquer código de deploy (`@.contexts/engineering/processes/deploy.md`).
- **Bloco marcado não se edita à mão.** Mudança no estágio `dev` vem da skill (respostas novas) ou de mudança no modelo da skill. Edição manual entre marcadores some na próxima execução.
- **`prod` não depende do container de dev.** Script de firewall e lista de domínios entram no estágio `dev` por um contexto de build à parte; o build de `prod` funciona sem ele e não copia nada de `.devcontainer/`.
- **`Dockerfile` existente sem marcadores não é sobrescrito.** A reestruturação em estágios (preservando o build de produção) é proposta como diff e só é gravada com OK do dono.

**Exceção: paridade `dev-only`.** Projeto sem imagem de deploy própria (ex.: só Firebase Functions, cujo runtime é do Google, ADR 0004 E1) pode optar por um `Dockerfile` só de dev em `.devcontainer/`. É uma divergência consciente: vale a mesma base pinada, mas não há `prod` para comparar. Registrar o motivo no PR que adota o `dev-only` (exceção prevista no ADR 0006, item 2).

### 2.2. Serviços de apoio sobem junto e são acessados pelo nome

Banco (Postgres com pgvector, imagem da `@.contexts/engineering/MEMORY.md`), emuladores do Firebase e outros serviços de apoio rodam como serviços extras do Compose do devcontainer.

- O app no container fala com eles **pelo nome do serviço** (`postgres:5432`, `firebase:8080`), nunca por `localhost` do host.
- Os endereços entram como **variáveis de ambiente** no serviço do workspace (`DATABASE_URL`, `FIRESTORE_EMULATOR_HOST`…), seguindo `@.contexts/engineering/processes/environments.md` §4–§5: o código lê o `env` validado no boot, não um endereço literal.
- Serviços de apoio **gerados pela skill** não publicam portas no host; um compose do projeto reaproveitado pode publicar, e a skill avisa quando a porta colide com o host. Encaminhamento para o navegador do host é escolha explícita (`forwardPorts`).
- Emuladores escutam em `0.0.0.0` e usam projeto `demo-*`, que não toca a nuvem. A troca de `host` no `firebase.json` do projeto é mostrada como diff antes de gravar.
- Credenciais dos serviços de apoio (`postgres/postgres`) são **só de desenvolvimento local**. Não são segredo, não vão para outro ambiente e não substituem `@.contexts/engineering/contracts/secrets.md`.
- Compose que o projeto já tem é **reaproveitado**, não duplicado: entra na lista de arquivos do devcontainer, e serviço do catálogo com o mesmo nome não é acrescentado.

### 2.3. Respostas do projeto × respostas do dev

As escolhas ficam em dois arquivos dentro de `.devcontainer/`, no formato `KEY=value`:

| Arquivo | Versionado | Conteúdo | Por quê |
|---|---|---|---|
| `devcontainer.answers.env` | sim | Estrutura (paridade, raiz do app, base, usuário), pacotes de sistema, serviços, portas, comando de dependências, extensões do VS Code do projeto, bypass de permissões, domínios extras do firewall | É política do projeto: todo dev que abre o container recebe o mesmo ambiente. Sem caminho, nome ou segredo de ninguém |
| `devcontainer.local.env` | não (`.gitignore`) | Marketplaces e plugins do Claude Code do dev, pasta compartilhada, firewall ligado/desligado | É preferência de quem está na máquina. Um segundo dev não vê diff |

Regras:

- **Mesmas respostas → mesmos arquivos.** A geração é determinística; rodar de novo com as mesmas respostas não muda nada.
- **Bypass é do projeto.** A extensão do VS Code lê o modo inicial de permissão do `devcontainer.json`, que é versionado. E o container é a camada de isolamento que justifica o bypass, logo a decisão é do projeto, não de cada dev.
- **Extensões pessoais do VS Code não entram no repositório.** Ficam nas configurações de usuário do VS Code do host (`dev.containers.defaultExtensions`), fora do projeto.
- **Nenhum caminho do host em arquivo versionado.** O caminho do workspace e da pasta compartilhada é gerado a cada abertura em arquivos ignorados pelo git (`.devcontainer/.env`, `docker-compose.compartilhada.yml`).

---

## 3. O que é isolado e o que é compartilhado

| Item | Host | Container |
|---|---|---|
| Binário do Claude Code | instalação do host | instalador nativo, na imagem (estágio `dev`) |
| Conta e config do Claude Code | `~/.claude` do host | volume próprio (`CLAUDE_CONFIG_DIR` aponta para ele); sobrevive a rebuild |
| Login do GitHub CLI (`gh`) | config do host | volume próprio; o git do container usa esse login |
| Histórico de shell | do host | volume próprio |
| Plugins do Claude Code | do host | os listados em `devcontainer.local.env`, instalados no volume da conta do container |
| MCPs de usuário | config do host | **não vão**: precisam ser adicionados de novo no container |
| `~/.ssh`, credenciais de nuvem, tokens, `.env` de fora do projeto | do host | **não montados** (o VS Code copia só o `.gitconfig`) |
| Código do projeto | mesma pasta | **compartilhado**, leitura e escrita, no mesmo caminho absoluto do host |
| Pasta compartilhada entre projetos (opcional) | ex.: a pasta-mãe do projeto | **compartilhada**, leitura e escrita, no mesmo caminho absoluto; entra nos diretórios adicionais do Claude do container |
| Rede e processos | do host | do container |
| Firewall de saída | nenhum | opcional (§5) |

Usar a mesma conta do host ou uma segunda conta é só qual login o dev faz dentro do container. O volume próprio existe sempre, porque montar o `~/.claude` do host é proibido (§4).

---

## 4. Segurança e limites

O container é a camada de isolamento que permite rodar o Claude Code em **bypass de permissões** (sem confirmações). Esse isolamento tem fronteira clara, e ela precisa ser entendida antes de ligar o bypass.

### 4.1. Proibido

- **Montar credenciais do host** no container: `~/.ssh`, `~/.claude`, `~/.config/gcloud`, tokens, `.env`. Logins (`claude`, `gh`) são feitos **dentro** do container e ficam em volumes próprios.
- **Docker dentro do container** (socket do host montado ou Docker-in-Docker). O socket do host dá ao container root sobre a máquina e anula o isolamento.
- **Bypass fora do container.** O bypass vale só nas configurações de usuário da conta do container. O `.claude/settings.json` do projeto é compartilhado com o host e não recebe modo de permissão.
- **Sobrescrever `Dockerfile`, `.devcontainer/`, `firebase.json` ou `.gitignore` existentes sem diff e OK.**
- **Pasta compartilhada em `/` ou no `$HOME` inteiro.** São recusados.

### 4.2. O que fica exposto em bypass

Sem confirmação, o Claude do container pode ler, alterar e apagar:

- **Todo o projeto**, inclusive `.env` locais e o índice do git.
- **Toda a pasta compartilhada**, inclusive `.env` e segredos de outros projetos que estiverem nela.
- **As credenciais que vivem no container**: a conta do Claude Code e o login do `gh`.
- **A rede**, salvo com o firewall ligado (§5).

Aviso da Anthropic ([devcontainer](https://code.claude.com/docs/en/devcontainer)): com `--dangerously-skip-permissions`, o devcontainer **não impede um projeto malicioso de exfiltrar tudo o que estiver acessível no container, incluindo as credenciais do Claude Code**. Use o container de dev só com repositórios confiáveis e acompanhe o que o Claude faz.

Para reduzir a exposição: pasta compartilhada menor ou desligada; firewall ligado; nenhum segredo de produção em arquivo do projeto (`@.contexts/engineering/contracts/secrets.md`).

### 4.3. Limites conhecidos

- **Duas sessões na mesma pasta** (host e container) disputam os mesmos arquivos e o mesmo índice do git. Para trabalho paralelo de verdade, abra o container a partir de um `git worktree` separado.
- **Plugins com bot ou canal** (ex.: `discord`) não devem rodar no host e no container ao mesmo tempo: dois processos com o mesmo token disputam as mensagens.
- **Marketplace local de plugins** só funciona no container se o caminho dele estiver montado (projeto ou pasta compartilhada).
- **Host suportado:** Linux, macOS e Windows via WSL2. Windows nativo não é suportado.

---

## 5. Firewall de saída

Opcional, escolhido por dev em `devcontainer.local.env`. Ligado, aplica **default-deny** na saída: só passam DNS, SSH, a rede do host (que inclui a rede do compose, então serviços como `postgres` e `firebase` seguem acessíveis pelo nome), o GitHub e os domínios da lista de permissão (os exigidos pelo Claude Code, o registro de pacotes, o VS Code e os domínios extras do projeto).

- A lista de permissão é **copiada para dentro da imagem**, fora do workspace. Quem está dentro do container não consegue ampliá-la; mudar exige editar a lista no host e reconstruir.
- Domínios extras do projeto são resposta versionada (`devcontainer.answers.env`): todo dev com firewall ligado tem a mesma lista.
- Entre os domínios da lista, só `api.anthropic.com` aborta a inicialização se não resolver; os demais viram aviso. Falhas de infraestrutura do próprio firewall (faixas do GitHub, rede do host, verificação final) também abortam.
- **Troca:** com o firewall ligado, ferramentas que buscam páginas a partir do container (`WebFetch`, pesquisa na web) falham fora da lista. Projetos que dependem disso deixam o firewall desligado e compensam com pasta compartilhada menor e repositório confiável (§4.2).

---

## 6. Pasta compartilhada

Opcional, escolhida por dev (`parent`, um caminho absoluto, ou `off`). Montada no **mesmo caminho absoluto do host**, com leitura e escrita, para que o Claude do container leia e grave outros projetos e o host veja as mudanças na hora.

- O mesmo caminho absoluto (em vez de `/workspace`) mantém iguais nos dois lados os caminhos de marketplaces locais, scripts e referências entre projetos.
- O arquivo de Compose que monta a pasta é gerado a cada abertura e não é versionado, porque o caminho é do dev e o Compose não tem volume condicional.
- A pasta entra nos diretórios adicionais do Claude do container, para as ferramentas de arquivo a tratarem como área de trabalho.
- É a maior fonte de exposição em bypass (§4.2). Na dúvida, aponte para uma pasta menor ou desligue.

---

## 7. Operação

- **Abrir:** "Dev Containers: Reopen in Container" no VS Code, com Docker rodando no host. Na primeira abertura, fazer `claude` (com a conta escolhida) e `gh auth login` dentro do container.
- **Rebuild Container** (reabrir não basta) quando mudar: `Dockerfile` (qualquer estágio usado pelo dev), lista de permissão do firewall, firewall ligado/desligado, pasta compartilhada ou qualquer montagem.
- **Ajustar escolhas:** rodar a skill `devcontainer` de novo. As respostas gravadas viram os defaults, cada diferença com o modelo é perguntada (manter, ajustar ou ver diff), e só os blocos marcados e os arquivos de `.devcontainer/` são regenerados.
- **Atualizar runtime:** bump de patch na `@.contexts/engineering/MEMORY.md` → atualizar o pin do `FROM` do estágio `base` (ADR 0006) → Rebuild. Dev e prod sobem juntos.
- **Validar a imagem de deploy** com `docker build --target prod` sempre que `base` mudar, antes do PR (ADR 0006).
- **Revisar em PR** como qualquer mudança de infraestrutura: `devcontainer.answers.env`, `Dockerfile` e `.devcontainer/` são versionados; `devcontainer.local.env`, `.devcontainer/.env` e o Compose da pasta compartilhada não podem aparecer no `git status`.

---

## 8. Anti-patterns

- Montar `~/.ssh` ou credenciais de nuvem "só para dar `git push`" → `gh auth login` dentro do container.
- Socket do Docker do host no container "para rodar testes de integração" → serviços de apoio no Compose, acessados pelo nome.
- `Dockerfile` de dev separado do de deploy com bases diferentes → estágios `dev` e `prod` sobre o mesmo `base` (ADR 0006).
- App no container apontando para `localhost:5432` do host → `DATABASE_URL` com o nome do serviço.
- Editar à mão o bloco entre marcadores → mudar a resposta e rodar a skill de novo.
- Caminho do host, nome de usuário ou plugin pessoal em arquivo versionado → `devcontainer.local.env` ou configurações de usuário do VS Code.
- Ligar bypass e montar a pasta pessoal inteira como compartilhada → pasta mínima ou `off`.
- Tratar o container como ambiente novo (`APP_ENV=devcontainer`) → é `local`.

---

## 9. Referências cruzadas

- `@.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md` — base Debian slim, estágios e dono de cada bloco.
- `@.contexts/engineering/decisions/0004-latest-stable-baseline-and-documented-exceptions.md` — última estável e E1 (Functions em `nodejs24`).
- `@.contexts/engineering/processes/environments.md` — os quatro ambientes; o container é `local`.
- `@.contexts/engineering/processes/deploy.md` — pipeline e imagem de deploy (estágio `prod`).
- `@.contexts/engineering/rules/security.md` — credenciais fora do repositório e do container.
- `@.contexts/engineering/contracts/secrets.md` — onde segredos vivem.
- `@.contexts/engineering/MEMORY.md` — pins de runtime e da imagem de Postgres.
- Anthropic, Development containers: https://code.claude.com/docs/en/devcontainer
