#!/usr/bin/env node
/**
 * SessionStart (startup|resume|clear|compact|fork): resumo curto do DDC + estado.
 * Sempre: leis em uma linha cada, ponteiro para a skill using-ddc, fluxo em dois
 * tamanhos e os gates. Só quando há estado: contextos ainda template, ADRs do
 * projeto, o progress.md do plano alterado na branch e worktrees para conferir
 * (nunca sugere `branch -D` nem `branch -d` como prova; worktree sem commit próprio é só
 * rotulado). As partes opcionais dividem um orçamento curto de tempo; o bootstrap não
 * depende de nenhum spawn e sai sempre. Lê só cabeçalho e cauda dos arquivos.
 * Só lê: sem rede, sem apagar nada. Qualquer erro omite o bloco e sai com 0.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { preciousIgnoredFiles, describeFiles } = require('./lib/worktree-files.cjs');
const { shellQuote: q } = require('./lib/shell-command.cjs');

const OPTIONAL_BUDGET_MS = 4000;
const GIT_TIMEOUT_MS = 3000;
const HEAD_BYTES = 800;
const LEDGER_TAIL_CHARS = 1500;
const MAX_WORKTREE_LINES = 5;
const MAX_STATUS_CHECKS = 15;
const PLAN_LEDGER = /^docs\/plans\/[^/]+\/progress\.md$/;

const ALWAYS = [
  'DDC: `.contexts/` é a fonte única de verdade e `.claude/` só a operacionaliza. Protocolo completo: skill `using-ddc`.',
  'Leis: 1) atualize e referencie `.contexts/`, sem duplicar doutrina; 2) confira path, símbolo, versão e contrato no disco antes de afirmar; 3) doutrina e processo antes de stack; 4) não invente `@.contexts/...`, diga "não encontrei"; 5) evidência fresca antes de dizer pronto (`verification-before-completion`).',
  'Fluxo rápido (ajuste, fix, docs): branch de origin/main → ler os `.contexts` do path → TDD se há comportamento → verificar → commit convencional → PR → `gh pr merge <n> --squash` com checks verdes.',
  'Fluxo planejado (multi-step): o mesmo, com `writing-plans-ddc` antes de implementar; execução inline ou delegada (na delegada, `Agent` nomeado por task); ledger em `docs/plans/<YYYY-MM-DD-slug>/progress.md`.',
  'Gates: push ou merge no main são negados; `gh pr merge` sem CI verde também (check fail, cancel ou pending, inclusive com `--auto`, ou nenhum check reportado). Fechamento do PR: skill `pull-requests`.',
];

const startedAt = Date.now();
const budgetLeft = () => OPTIONAL_BUDGET_MS - (Date.now() - startedAt);

// `raw` é o stdout intacto (porcelain começa com espaço); `out` é aparado, para valor simples.
// Sem orçamento, nem chama o git.
const run = (cwd, ...args) => {
  const left = budgetLeft();
  if (left < 50) return { ok: false, out: '', raw: '' };
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: Math.min(GIT_TIMEOUT_MS, left), windowsHide: true });
  const raw = r.stdout || '';
  return { ok: !r.error && r.status === 0, out: raw.trim(), raw };
};

// Lê só `bytes` do começo (ou do fim) do arquivo, sem carregar o resto.
const readPart = (file, bytes, fromEnd = false) => {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(bytes, size);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, fromEnd ? size - length : 0);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
};
const readHead = (file) => readPart(file, HEAD_BYTES);
const isTemplate = (file) => /^status:\s*template\b|^>\s*\*\*TEMPLATE\b/m.test(readHead(file));
const mdFiles = (dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md');
  } catch {
    return [];
  }
};
const subdirs = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
};

// "business/ 6 template" ou "product/ 3 template; preenchidos: vision, persona".
const describeFolder = (root, rel) => {
  const files = mdFiles(path.join(root, rel));
  if (!files.length) return null;
  const filled = files.filter((f) => !isTemplate(path.join(root, rel, f))).map((f) => f.replace(/\.md$/, ''));
  const templates = files.length - filled.length;
  if (!filled.length) return `${rel}/ ${templates} template`;
  if (!templates) return `${rel}/ preenchido`;
  return `${rel}/ ${templates} template; preenchidos: ${filled.join(', ')}`;
};

const contextsState = (root) => {
  const base = path.join(root, '.contexts');
  const folders = ['business', 'product', ...subdirs(path.join(base, 'product')).map((d) => `product/${d}`)];
  const parts = folders.map((rel) => describeFolder(base, rel)).filter(Boolean);
  if (!parts.some((p) => p.includes('template'))) return null;
  return `Negócio e produto (\`.contexts/\`, leitura sob demanda): ${parts.join(' · ')}. Template = indefinido, não invente; subpasta de produto vence a raiz.`;
};

const decisionsState = (root) => {
  for (const rel of ['app/docs/decisions', 'docs/decisions']) {
    let count = 0;
    try {
      count = fs.readdirSync(path.join(root, rel)).filter((f) => /^\d{3,4}-.+\.md$/.test(f)).length;
    } catch {
      continue;
    }
    if (count) return `Decisões do projeto: ${count} ADRs em \`${rel}/\` (o \`ls\` é o índice; grep pelo tema antes de mudar convenção). Framework: \`.contexts/engineering/decisions/\`.`;
  }
  return null;
};

const trunkRef = (root) => ['origin/main', 'origin/master'].find((ref) => run(root, 'rev-parse', '--verify', '-q', ref).ok);

// Paths do `git status --porcelain -z`: "XY path\0"; em rename/cópia vem depois o path de origem.
const statusPaths = (raw) => {
  const entries = raw.split('\0');
  const paths = [];
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].length < 4) continue;
    paths.push(entries[i].slice(3));
    if (/^(?:[RC].|.[RC])/.test(entries[i])) i++;
  }
  return paths;
};

// No máximo LEDGER_TAIL_CHARS do fim; corta a linha parcial do começo quando há quebra.
const ledgerTail = (file) => {
  const text = readPart(file, LEDGER_TAIL_CHARS * 4, true).trim();
  if (text.length <= LEDGER_TAIL_CHARS) return text;
  const cut = text.slice(-LEDGER_TAIL_CHARS);
  const newline = cut.indexOf('\n');
  return newline >= 0 ? cut.slice(newline + 1) : cut;
};

// progress.md de plano alterado na branch (commitado ou não); o mais recente vence.
const planState = (root, base) => {
  const changed = new Set();
  if (base) run(root, 'diff', '--name-only', '-z', `${base}...HEAD`, '--', 'docs/plans').raw.split('\0').forEach((f) => changed.add(f));
  statusPaths(run(root, 'status', '--porcelain', '-z', '--untracked-files=all', '--', 'docs/plans').raw).forEach((f) => changed.add(f));
  const ledgers = [...changed].filter((f) => PLAN_LEDGER.test(f) && fs.existsSync(path.join(root, f)));
  if (!ledgers.length) return null;
  const latest = ledgers.sort((a, b) => fs.statSync(path.join(root, b)).mtimeMs - fs.statSync(path.join(root, a)).mtimeMs)[0];
  const tail = ledgerTail(path.join(root, latest));
  return `Plano ativo: \`${latest}\` (final do ledger; não refaça task concluída, confira com git log):\n${tail}`;
};

const parseWorktrees = (root) =>
  run(root, 'worktree', 'list', '--porcelain')
    .out.split(/\n\n+/)
    .map((block) => {
      const lines = block.split('\n');
      const field = (key) => (lines.find((l) => l.startsWith(`${key} `)) || '').slice(key.length + 1);
      return {
        path: field('worktree'),
        head: field('HEAD'),
        branch: field('branch').replace(/^refs\/heads\//, ''),
        prunable: lines.some((l) => l.startsWith('prunable')),
      };
    })
    .filter((w) => w.path);

const samePath = (a, b) => {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return false;
  }
};

// Ignorados que um `git worktree remove` apagaria (.env*, dados de emulator), para o aviso.
const ignoredNote = (wtPath) => {
  const files = preciousIgnoredFiles(run, wtPath);
  if (files === null) return ' (não li os ignorados: confira antes de remover)';
  return files.length ? ` (o remove apagaria os ignorados ${describeFiles(files, 4)}: copie antes)` : '';
};

// Commit feito nesta branch, pelo reflog: `commit`, `cherry-pick`, `revert` ou merge que
// não é fast-forward. Criar, `pull` ou `rebase` em fast-forward não contam.
const OWN_COMMIT = /^(commit|cherry-pick|revert)\b|^merge (?!.*Fast-forward)/;
const hasOwnHistory = (root, branch) =>
  run(root, 'reflog', 'show', '--format=%gs', `refs/heads/${branch}`).out.split('\n').some((subject) => OWN_COMMIT.test(subject));

// A prova é a do git.md §4 passo 9: PR MERGED com headRefOid igual à ponta local. Depois
// de squash, `branch -d` e `--merged` não provam integração ao trunk; o comando sugerido
// apaga a ref só se ela ainda está nessa ponta.
const proofThenClose = (wt, remove) =>
  `confira gh pr view ${q(wt.branch)} --json state,headRefOid (MERGED e headRefOid = ${wt.head.slice(0, 8)}); só então ${remove} e git update-ref -d ${q(`refs/heads/${wt.branch}`)} ${wt.head}`;

// Uma linha do relatório, ou null. Upstream [gone] e "contido" são sinais, não prova.
const describeWorktree = ({ root, main, base, wt, gone, merged }) => {
  const label = `- ${wt.path} [${wt.branch || 'detached'}]`;
  const status = run(wt.path, 'status', '--porcelain');
  if (!status.ok) return null;
  const dirty = status.out ? ' (sujo: salve antes)' : '';
  const remove = `git -C ${q(main)} worktree remove ${q(wt.path)}`;
  if (wt.branch && gone.has(wt.branch)) {
    const ahead = base ? run(root, 'rev-list', '--count', `${base}..refs/heads/${wt.branch}`).out : '?';
    return `${label} upstream apagado, ${ahead} commits fora de ${base || 'origin/main'}${dirty}: sinal, não prova de merge; ${proofThenClose(wt, remove)}${ignoredNote(wt.path)}`;
  }
  if (status.out) return null;
  if (wt.branch && merged.has(wt.branch)) {
    if (!hasOwnHistory(root, wt.branch)) return `${label} sem commits ainda (pode estar em uso por outra sessão; nada a fazer)`;
    return `${label} contido em ${base}: ${proofThenClose(wt, remove)}${ignoredNote(wt.path)}`;
  }
  if (!wt.branch && base && run(root, 'merge-base', '--is-ancestor', wt.head, base).ok) {
    return `${label} detached contido em ${base}: se não está em uso, ${remove}${ignoredNote(wt.path)}`;
  }
  return null;
};

// Worktrees sem trabalho fora do main: upstream [gone], branch contida em origin/main ou detached contido.
const worktreesState = (root, base, sessionDir) => {
  const all = parseWorktrees(root);
  if (all.length < 2) return null;
  const main = all[0].path;
  const gone = new Set(
    run(root, 'for-each-ref', '--format=%(refname:short)%09%(upstream:track)', 'refs/heads')
      .out.split('\n')
      .filter((l) => l.includes('[gone]'))
      .map((l) => l.split('\t')[0])
  );
  const merged = new Set(base ? run(root, 'branch', '--format=%(refname:short)', '--merged', base).out.split('\n') : []);
  const found = [];
  let checks = 0;
  for (const wt of all.slice(1)) {
    if (budgetLeft() < 50) break; // orçamento esgotado: relatório parcial
    if (wt.prunable || samePath(wt.path, sessionDir) || checks >= MAX_STATUS_CHECKS) continue;
    const candidate = (wt.branch && (gone.has(wt.branch) || merged.has(wt.branch))) || (!wt.branch && base);
    if (!candidate) continue;
    checks++;
    const line = describeWorktree({ root, main, base, wt, gone, merged });
    if (line) found.push(line);
  }
  if (!found.length) return null;
  // Os que pedem ação primeiro; "sem commits ainda" só ocupa o que sobrar.
  const ordered = [...found.filter((l) => !l.includes('sem commits ainda')), ...found.filter((l) => l.includes('sem commits ainda'))];
  const shown = ordered.slice(0, MAX_WORKTREE_LINES);
  return `Worktrees para conferir (${shown.length} de ${found.length}, só relatório; nada foi apagado):\n${shown.join('\n')}`;
};

const section = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

let input = {};
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8')) || {};
} catch {
  /* stdin opcional */
}

try {
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || path.resolve(__dirname, '../..');
  const isRepo = section(() => run(root, 'rev-parse', '--show-toplevel').ok);
  const base = isRepo ? section(() => trunkRef(root)) : null;
  const blocks = [
    ALWAYS.join('\n'),
    section(() => contextsState(root)),
    section(() => decisionsState(root)),
    isRepo ? section(() => planState(root, base)) : null,
    isRepo ? section(() => worktreesState(root, base, input.cwd || root)) : null,
  ].filter(Boolean);
  const additionalContext = blocks.join('\n\n');
  // Claude Code lê hookSpecificOutput; o formato top-level fica para harnesses genéricos.
  const nested = Boolean(process.env.CLAUDE_PROJECT_DIR) || Boolean(process.env.CLAUDECODE);
  const payload = nested ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } } : { additionalContext };
  process.stdout.write(JSON.stringify(payload));
} catch {
  /* nunca falha a sessão */
}
process.exit(0);
