# 0006. Imagem base Debian slim e Dockerfile em estágios dev/prod

- **Status:** accepted
- **Date:** 2026-11-17
- **Deciders:** projeto DDC / dono do framework
- **Tags:** `engineering`, `stacks`, `docker`, `devcontainer`
- **Supersedes:** [0004](0004-latest-stable-baseline-and-documented-exceptions.md) (in part: imagem Docker `node:26-alpine` do item 3 da decisão). A política de última estável, o baseline Node 26.10.0 e as exceções E1–E5 da 0004 permanecem.

## Context

A 0004 fixou a imagem Docker de app/CI em `node:26-alpine`. O framework passa a ter uma skill `devcontainer` que instala, em qualquer projeto `.contexts`, o desenvolvimento em container com Claude Code (uma segunda conta isolada da do host) e quer **paridade dev↔prod**: o container de dev e a imagem de deploy saem do mesmo `Dockerfile`, da mesma base, com o mesmo runtime.

As ferramentas do container de dev são distribuídas para glibc/Debian: o instalador nativo do Claude Code, `iptables` (firewall de saída do container), `zsh-in-docker` e o `.deb` do `git-delta`. No Alpine (musl) elas exigem pacotes ou canais alternativos (o `.deb` não instala; o Claude Code pede `libgcc`, `libstdc++` e `ripgrep` à parte). Manter prod em Alpine e dev em Debian deixa dois runtimes de libc diferentes entre o que o dev testa e o que vai para a nuvem, que é exatamente a classe de bug que a paridade quer eliminar (módulos nativos, resolução de DNS, `locale`).

## Decision Drivers

- Paridade dev↔prod: mesma base, mesma libc e mesmo runtime nos dois estágios.
- Ferramentas do container de dev funcionando sem adaptação (Claude Code, `iptables`, `zsh-in-docker`, `git-delta`).
- Um único `Dockerfile` por projeto, sem divergência entre a imagem de dev e a de deploy.
- Pin exato do runtime, igual à `MEMORY.md` (Node 26.10.0), em vez de tag flutuante.
- Tamanho de imagem de prod como custo aceitável, não como critério principal.

## Considered Options

1. **Alpine em tudo** (status quo da 0004): dev e prod em `node:26-alpine`.
2. **Alpine em prod, Debian slim em dev**: cada estágio na base que lhe convém.
3. **Debian slim em tudo**: `node:26.10.0-trixie-slim` em `base`, com estágios `dev` e `prod` derivados.

## Pros and Cons of the Options

1. **Alpine em tudo**
   - \+ Imagem de prod menor.
   - − Ferramentas de dev frágeis em musl: o `.deb` do `git-delta` não instala e o Claude Code exige pacotes extras; cada ferramenta pede um caminho próprio de instalação.
   - − Módulos nativos compilados no dev para musl divergem de quem compila para glibc.
2. **Alpine em prod, Debian slim em dev**
   - \+ Dev funciona; prod continua pequena.
   - − Paridade parcial: o dev testa em glibc e o deploy roda em musl. Bug que só aparece em prod volta a ser possível.
   - − Dois `FROM` com bases diferentes no mesmo `Dockerfile`; o estágio `base` não pode ser compartilhado.
3. **Debian slim em tudo**
   - \+ Paridade total: `dev` e `prod` herdam o mesmo `base`.
   - \+ Ferramentas de dev instalam pelos canais oficiais (Debian).
   - − Imagem de prod maior (dezenas de MB a mais que Alpine).

## Decision Outcome

**Opção 3.** É a única que cumpre o driver principal (paridade) sem custo funcional; o custo é só tamanho de imagem.

1. A imagem base Docker de app e CI do framework é **Debian slim**. Para Node: **`node:<pin>-trixie-slim`**, onde `<pin>` é a versão de Node da `MEMORY.md` (hoje `node:26.10.0-trixie-slim`, conferida no Docker Hub em 2026-11-17). Bump de patch do Node atualiza a tag junto com a `MEMORY.md` e não pede ADR novo.
2. Projeto com container de dev usa **um** `Dockerfile` com estágios `base` → `dev` e `base` → `prod`. Exceção: projeto sem imagem de deploy própria (ex.: só Firebase Functions, runtime do Google, E1) pode usar um `Dockerfile` só de dev em `.devcontainer/` (`dev-only`), na mesma base pinada, com o motivo registrado no PR.
3. O estágio `dev` é gerado pela skill `devcontainer` entre marcadores no `Dockerfile`; `base` e `prod` pertencem ao projeto (sem deploy existente, `prod` sai como esqueleto com TODO).

## Consequences

- \+ Fim da classe de bugs musl × glibc entre dev e prod.
- \+ O container de dev usa as mesmas versões de runtime que o deploy.
- − Imagens de prod maiores (ordem de dezenas de MB).
- Projetos que já estão em Alpine migram quando rodarem a skill `devcontainer`: a troca de base é oferecida como escolha recomendada, com diff, nunca aplicada em silêncio.
- **Functions continuam em `nodejs24`** (E1 da 0004 intocada): o runtime de deploy de Firebase Functions é do Google, não deste `Dockerfile`.
- Passam a dizer `node:26.10.0-trixie-slim` com link para este ADR: `stacks/runtime/node@26.md` (seção "Versionamento e tooling"), a skill `deploy` e a lista de ADRs da `MEMORY.md`. A 0004 ganha a linha `Superseded in part by:` e o índice `decisions/README.md` ganha esta linha.
- Follow-up: doc de processo `processes/devcontainer.md` e a skill `devcontainer` referenciam este ADR.

## References

- [0004](0004-latest-stable-baseline-and-documented-exceptions.md), `MEMORY.md`, `stacks/runtime/node@26.md`
- https://hub.docker.com/_/node (tag `26.10.0-trixie-slim`)
