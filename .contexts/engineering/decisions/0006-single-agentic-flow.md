# 0006. Fluxo agêntico único: bootstrap curto, ledger do plano e gates só no que já é obrigatório

- **Status:** proposed (vira accepted quando o dono aprovar o que segue em aberto: superpowers desligado em todo cliente e a substituição parcial da 0001; o gate de leitura de `.contexts` foi retirado na revisão de 2026-12-20)
- **Date:** 2026-12-15
- **Deciders:** dono do framework DDC / sessão de revisão do fluxo agêntico
- **Tags:** `harness`, `claude-code`, `hooks`, `git`, `worktree`, `bootstrap`
- **Supersedes:** em parte a [0001](0001-ddc-engineering-baseline-and-harness-enforcement.md): o conteúdo do SessionStart ("using-ddc completo + catálogo + tail do ledger"), o caminho do ledger (`.claude/agent-memory/progress.md`), os hooks `suggest-skills` e `grounding-warn` e o inventário de hooks. O resto da 0001 continua valendo.

## Context

A 0001 adotou o modelo do superpowers sem o plugin: bootstrap no SessionStart, skills de processo, ledger e hooks que sugerem ou avisam. Medido no uso real, o que só sugere quase não foi seguido, e o que bloqueia funcionou.

| Medida | Valor |
|---|---|
| Bootstrap do `using-ddc` no SessionStart | injetado em toda sessão |
| Skills e agentes do DDC usados | ~0 na janela; os despachos foram `general-purpose` e `Explore` |
| Sugestões do `suggest-skills` | dezenas na janela, com uso perto de 0; `.contexts/engineering/MEMORY.md` lido 1 vez em 27 sugestões |
| Worktrees abertos | dezenas por repo em dois outros clientes, a maioria limpa e já no main, sem PR, com merges locais pushados no main |
| Branches remotas mergeadas e não apagadas | presentes; `delete_branch_on_merge` desligado nos repos medidos |

Fonte: transcripts e repositórios do cliente A (e de mais dois clientes na linha de worktrees), janela 24/11–15/12/2026. Os dados brutos ficam fora do framework.

Outros fatos: o CLAUDE.md importava 7 arquivos de `business/` e `product/` que são template (6.053 caracteres em toda sessão e subagent, com uma instrução falsa no cliente que tem `product/<produto>/` preenchido); o SessionStart injetava 7.380 caracteres de `additionalContext`; o ledger central não pode ser escrito nos clientes (`.claude/` é só-leitura lá) e estava vazio; no GitHub Free com repo privado não existe proteção de branch no remote (403) e `gh pr merge` mergeia com CI vermelho; depois de squash merge o git não reconhece a branch como integrada (`branch -d`, `--merged` e `cherry` falham), e branch presa a worktree só sai depois de remover o worktree.

## Decision Drivers

- Bloquear pouco, e só o que a doutrina já exige, no ponto de não-retorno.
- Hook falha aberto: erro do hook nunca bloqueia (padrão do `guard-conventional-commit`).
- Rodar no GitHub Free, sem dependência externa nova.
- Cortar o que só custa contexto; escrever o nome das coisas no artefato que o agente executa.
- Nenhuma regra nova: cada mudança aponta a regra que já existia. Por isso não há gate de leitura de `.contexts`: a obrigação de ler já existe (rule `grounding`, using-ddc), mas um marcador por sessão com extensões, isenções e reconhecimento por regex seria política operacional nova, e a evidência não a sustenta (ver Revisão).

## Considered Options

1. **Manter a 0001 e refinar sugestões** (mais palavras-chave, mais texto no bootstrap). Rejeitada: instrução contra instrução, adesão medida perto de zero.
2. **Instalar dotcontext ou o PREVC do devflow.** Rejeitada: os gates deles dependem de o agente chamar o MCP; seria um terceiro fluxo, contra a 0001 ("sem dependência de plugin externo").
3. **Fluxo único do DDC, bootstrap curto por estado e dois hooks novos (`guard-trunk`, `close-merged-worktree`) que só aplicam regra existente.** Escolhida.

## Decision Outcome

Opção 3:

1. **Superpowers desligado no projeto.** `.claude/settings.json` tem `"enabledPlugins": {"superpowers@claude-plugins-official": false}`. O CLAUDE.md lista as skills do superpowers que não se usam, como reserva para quem religar o plugin no `settings.local.json`. Regra existente: 0001 ("sem dependência de plugin externo"; rejeitou o plugin cru e um `docs/superpowers/` paralelo).
2. **CLAUDE.md sem imports de template.** `business/` e `product/` passam a ser lidos sob demanda; `status: template` = indefinido; subpasta de produto vence a raiz (0003); ficam três defaults (PII sob LGPD, shadcn `new-york` com Radix, copy neutra). O catálogo vira ponteiros para `.claude/`.
3. **SessionStart curto e por estado** (substitui "using-ddc completo + catálogo + tail do ledger"). Sempre: as leis em uma linha cada, o ponteiro para a skill `using-ddc`, o fluxo em dois tamanhos (rápido e planejado) e os gates. Só quando há estado: contextos ainda template, ADRs do projeto (`app/docs/decisions/` ou `docs/decisions/`), o final do `docs/plans/*/progress.md` alterado na branch e até 5 worktrees para conferir (só relatório, sem rede). Saem o catálogo e o snapshot de pins do using-ddc (a matriz vive no MEMORY). 1.144 caracteres de `additionalContext` no framework puro na proposta; depois da revisão de 2026-12-20, que reescreveu as linhas de fluxo e gates, o bloco fixo tem 1.035 caracteres (medido num repo vazio) e, neste repo, com a linha de templates e a de ADRs do projeto, 1.369 (medido como os 7.380 de antes; ADRs do projeto e worktrees a conferir somam algumas centenas).
4. **Um ledger só:** `docs/plans/YYYY-MM-DD-<slug>/progress.md`, do plano (substitui `.claude/agent-memory/progress.md`, que foi apagado).
5. **Agente nomeado no plano.** O `writing-plans-ddc` ganha `**Non-goals:**`, `**Critérios de aceite:**` e `**Agent:**` por task. O plano roda inline ou delegado; só na modalidade delegada o `**Agent:**` é obrigatório e o Handoff despacha `Agent(subagent_type=<Agent da task>)` com o implementer-brief e revisão com `code-reviewer`.
6. **Inventário de hooks** (substitui a tabela da 0001):

| Hook | Evento | Bloqueia? | Regra que aplica |
|---|---|---|---|
| `session-start-announce` | SessionStart | Não | 0001 (bootstrap), com o conteúdo do item 3 |
| `guard-conventional-commit` | PreToolUse Bash/PowerShell | Sim | rule `commits` (inalterado) |
| `guard-trunk` | PreToolUse Bash/PowerShell (`git *`, `gh *`; no Bash também `rtk *`, `timeout *`) | Sim | `processes/git.md` §3 ("Sem direct push"; "Status checks verdes antes do merge"); `pull-requests.md` "CI gates". Nega push para main/master (refspec explícito, `:` matching, wildcard que cobre o trunk, `--all`/`--mirror`, ou sem refspec quando `@{push}`/upstream é `<remote>/main`; remote nunca fetchado conta como protegido se outro remote já tem o trunk; `--dry-run` passa), merge ou pull de outra branch com o main em checkout e `gh pr merge` sem CI verde: check em fail, cancel ou pending, inclusive com `--auto` (o GitHub só espera checks obrigatórios; sem proteção de branch, como no Free privado, o `--auto` mergearia na hora; quem tem required checks usa auto-merge pela UI), ou consulta que respondeu sem nenhum check verde. Erro técnico de `gh` (ausente, rede, auth) libera. Sem bypass: a exceção de CI documentada é executada pelo humano, no terminal dele |
| `close-merged-worktree` | PostToolUse Bash/PowerShell (`gh *`; no Bash também `rtk *`, `timeout *`) | Não | `git.md` §4 passo 9 e §21; skill `pull-requests` passo 7. Só age com PR `MERGED` do `origin` deste clone (sem `-R`, URL ou fork; base main/master) e ponta local **igual** ao `headRefOid`; revalida branch e worktree logo antes de remover e apaga a ref com `git update-ref -d refs/heads/<b> <sha>`; sem `worktree prune` global; nunca `--force`, nunca o worktree da sessão, nunca worktree com ignorado fora de `node_modules/`, `.next/`, `.turbo/` (o `git worktree remove` os apagaria), nunca push. Em dúvida, só relatório |
| `check-claude-md-size` | Stop | Não | inalterado |

`suggest-skills` (UserPromptSubmit e PostToolUse) e `grounding-warn` (Stop) saem: o primeiro sugeria por palavra do prompt (errado ou mudo) ou chegava um turno depois do Edit; o segundo relia o transcript inteiro a cada Stop e avisava depois do fato. A dica de contrato passa a vir das rules path-scoped nativas.

7. **Doutrina de git.** `git.md` §3 diz quais regras o `guard-trunk` aplica no Free privado (sem push direto nem force push no `main`, checks verdes antes do merge) e que approval e branch atualizada dependem do time e do CI; §4 cria a branch com `--no-track`, ganha a variante de worktree, `gh pr merge --squash --match-head-commit <sha>` e o fechamento do worktree (prova do passo 9: PR `MERGED` deste repo e `headRefOid` igual à ponta local; a ref sai com `git update-ref -d refs/heads/<b> <sha>`, condicional, nunca `branch -D`); §21 ganha a linha "Worktree" (`[gone]` e "contido" são sinais a conferir; `branch -d` não é prova). Nenhuma obrigação nova.

### Verificação (2026-12-15)

- **Superpowers (item 1):** `claude plugin list` no worktree com este settings mostra `superpowers ... Status: ✘ disabled`; no checkout sem o settings novo mostra `✔ enabled`. Logo, `false` no projeto vence `true` no usuário. A ausência do bootstrap do superpowers numa sessão nova não foi conferida nesta implementação.
- **Glob da rule `caching`:** trocado `app/**` por `**/src/app/**`, `**/app/**/route.ts`, `**/app/**/page.tsx` e `**/app/**/layout.tsx` (cobre Next com `app/` sem `src/`); a carga por `InstructionsLoaded` não foi conferida nesta implementação.
- **Hooks:** `node --test .claude/hooks/` (174 testes, contando subtests, depois da revisão; eram 181 com o `require-context-read`) em repos descartáveis (remote bare, worktree, `gh` falso no PATH). O helper dos testes falha quando o hook tem erro de spawn, exit diferente de 0, timeout ou JSON inválido, para que silêncio não passe por "allow".

## Consequences

- **Bom:** o `additionalContext` do SessionStart cai de 7.380 para cerca de 1,1 mil a 1,4 mil caracteres (1.035 fixos mais as linhas de estado); CLAUDE.md mais imports cai de 3.754 + 6.053 para 2.174 + 0 caracteres; o main deixa de receber merge local ou PR vermelho nos clientes Free; worktree e branch local fecham no merge; o ledger existe onde o plano é escrito.
- **Ruim:** os hooks de git custam alguns spawns de git e um de `gh` em `gh pr merge`.
- **Ruim:** repo sem CI nenhum não mergeia mais pelo agente (`gh pr merge` sem check verde é negado); o humano mergeia no terminal ou pela UI.
- **Neutro:** o relatório de worktrees é sinal, não prova. Upstream `[gone]` e "contido em origin/main" vêm com a checagem `gh pr view <b> --json state,headRefOid` e o comando condicional `git update-ref -d refs/heads/<b> <sha>`, nunca `branch -D` nem `branch -d` como prova; worktree recém-criado sem commit próprio sai rotulado "sem commits ainda", sem comando de remoção, porque pode ser o diretório de outra sessão.
- **Ruim:** `close-merged-worktree` recusa fechar worktree com qualquer ignorado fora de `node_modules/`, `.next/` e `.turbo/`; `build/`, `dist/`, `coverage/`, `.tscache/`, `*.tsbuildinfo` e afins fazem o humano fechar à mão (na dúvida sobre dado local, não apaga).
- **Neutro:** `guard-trunk` não é interpretador de shell: `cd` para diretório com espaço antes do comando não é seguido (o comando é avaliado no diretório anterior). Limite conhecido.
- **Neutro:** quem quiser o superpowers num projeto liga no `.claude/settings.local.json`; a linha do CLAUDE.md continua valendo.
- Em aberto, fora desta decisão: negar `git commit` no main, Stop que bloqueia com alteração não commitada, rules sempre-ativas passarem a path-scoped e a medição de um mês do `subagent_type`.

## Revisão (2026-12-20)

Revisão externa (Codex) antes do aceite. Mudou:

- **Gate de leitura removido.** O `require-context-read` saiu (hook, teste, settings). Motivos: 0 bloqueios em 73 edits simulados na sessão principal (benefício medido nulo); o marcador registrava intenção, não leitura (`echo .contexts/x`, Read de arquivo inexistente e prompt de Agent liberavam); era global por sessão entre repos; sem `/tmp` gravável, a leitura não marcava e o Edit seguinte voltava a ser negado (fail-closed na prática); e ignorava as dispensas do using-ddc. A obrigação de ler continua no using-ddc.
- **`guard-trunk`:** `--auto` com check pending volta a ser negado; consulta sem nenhum check verde é negada; push `:` e wildcard que cobre o trunk são negados; `--dry-run` passa.
- **`close-merged-worktree`:** ponta igual (não ancestral), identidade do repo, revalidação antes de remover, `update-ref -d` condicional, sem `prune` global, comandos com aspas de shell e só quando há prova; `build/`, `dist/`, `coverage/` bloqueiam.
- **`session-start-announce`:** porcelain `-z` sem `trim`, cauda do ledger com limite real, orçamento de 4 s para as partes opcionais, leitura parcial dos arquivos.
- **Fechamento do PR:** checklist de evidências e reconciliação de merge feito fora da sessão na skill `pull-requests`; `verification-before-completion` aponta para ela quando a entrega inclui publicar.

## References

- [0001](0001-ddc-engineering-baseline-and-harness-enforcement.md), [0003](0003-cross-doc-convention-conflicts-resolved.md)
- `@.contexts/engineering/processes/git.md` (§3, §4, §21), `@.contexts/engineering/processes/pull-requests.md`
- `.claude/hooks/` (scripts e testes), `.claude/settings.json`, `.claude/agents/claude-hooks.md` (tabela canônica)
- Doc oficial de hooks: code.claude.com/docs/en/hooks
