# Task 2 — Doc de processo `devcontainer` — report

**Status:** DONE_WITH_CONCERNS (concerns de baixo impacto, abaixo)
**Commit:** `8575b8bc docs(contexts): add devcontainer process` (branch `feat/devcontainer-skill`)

## Contexts lidos
- `.claude/skills/using-ddc/SKILL.md`
- `.contexts/engineering/processes/environments.md`, `.contexts/engineering/processes/rollback.md` (frontmatter), `.contexts/engineering/processes/deploy.md` (estilo de referências)
- `.contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md`
- `.contexts/engineering/rules/documentation.md`
- `docs/claude-code/deployment/devcontainer.md` (aviso de segurança da Anthropic)
- README de referência do `.devcontainer/` (somente leitura)
- Spec inteiro (§1, §2, §6.7, §7); plano: Global Constraints, Interfaces compartilhadas, Tasks 2 e 5–9 (para manter consistência de nomes e escopo)

## Arquivos
- Create: `.contexts/engineering/processes/devcontainer.md` (187 linhas)
- Modify: `.contexts/engineering/MEMORY.md` ("Processes — 8" → "9", linha nova de `devcontainer` exatamente como o plano pede)

## Conteúdo (seções)
Frontmatter (`title`, `type: processes`, `status: active`, `scope: engineering`, `last_updated: 2026-11-17`).
1. Por quê: segunda conta e paridade; o container é o ambiente `local`, não um quinto ambiente.
2. Modelo: tabela de estágios com dono (`base`/`prod` do projeto; `dev`/`emulators` da skill, entre marcadores); exceção `dev-only`; serviços acessados pelo nome via env, sem portas no host; respostas do projeto × do dev (bypass do projeto, conforme o ajuste do plano).
3. Isolado × compartilhado: tabela adaptada da referência, sem nada do `pn`.
4. Segurança e limites: proibidos (credenciais do host, Docker-in-Docker, bypass fora do container, sobrescrever sem diff, `/` e `$HOME`), o que fica exposto em bypass, aviso da Anthropic sobre exfiltração, limites conhecidos.
5. Firewall. 6. Pasta compartilhada. 7. Operação (Rebuild, rodar a skill de novo, bump de runtime, `--target prod`, revisão em PR). 8. Anti-patterns. 9. Referências cruzadas.

## Verify (saída real)
```
$ wc -l .contexts/engineering/processes/devcontainer.md
187 .contexts/engineering/processes/devcontainer.md          # ≤ 300 OK

# cada @-path do doc
OK .contexts/engineering/contracts/secrets.md
OK .contexts/engineering/decisions/0004-latest-stable-baseline-and-documented-exceptions.md
OK .contexts/engineering/decisions/0006-devcontainer-multi-stage-debian-base.md
OK .contexts/engineering/MEMORY.md
OK .contexts/engineering/processes/deploy.md
OK .contexts/engineering/processes/environments.md
OK .contexts/engineering/rules/security.md

# §§ citados de environments.md existem: "## 4. URLs canônicas", "## 5. Variáveis de ambiente", "### 5.2. Validação no boot"
# MEMORY tem a imagem citada: "pgvector/pgvector:0.8.6-pg18" (linhas 29, 41)

$ grep -niE 'walterfrey|/home/|pesquisa|\bpn\b|pn@|nxz|dataviz' devcontainer.md
139: ... (`WebFetch`, pesquisa na web) ...    # uso genérico da palavra, não o projeto
```
Link externo: https://code.claude.com/docs/en/devcontainer (o mesmo que o README de referência usa; não aberto nesta sessão).

## Concerns
1. **Estilo de referência:** os outros docs de processo usam a forma curta (`@processes/deploy`); este usa o caminho completo (`@.contexts/engineering/...`), que dá para conferir de forma mecânica (grounding) e é o que `rules/documentation.md` mostra nas referências. Se o revisor preferir a forma curta, a troca é mecânica.
2. **Skill ainda inexistente:** o doc cita "a skill `devcontainer`" pelo nome, sem caminho `@` (o `SKILL.md` só nasce na Task 9), igual ao ADR 0006.
3. **Afirmações vindas da referência** que as Tasks 5–7 precisam manter verdadeiras: só a falha em resolver a API da Anthropic aborta o firewall; a allowlist é copiada para a imagem, fora do workspace; serviços de apoio sem `ports` no host; o VS Code copia só o `.gitconfig`. Se alguma task mudar isso, este doc precisa mudar no mesmo PR.
4. **`dev-only`:** o doc diz para registrar o motivo da exceção no README gerado; o `README.md.tmpl` (Task 8) precisa ter onde colocar isso, ou a frase sai daqui.
5. Ledger não foi atualizado (fica com o controller, conforme o brief).
