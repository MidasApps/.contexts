#!/usr/bin/env node
// PostToolUse(Bash|PowerShell) após `gh pr merge`: fecha o worktree e a branch local
// do PR quando o merge está provado (git.md §4 passo 9, §21; skill pull-requests).
// Prova: PR MERGED neste repo (origin = repo do PR, sem fork, sem -R/URL, destino
// main/master) e ponta local IGUAL ao headRefOid. Ancestral não basta: pode ser branch
// reaproveitada. Em qualquer dúvida, só relatório.
// Remoção: revalida branch e worktree logo antes, `git worktree remove` sem --force e
// `git update-ref -d refs/heads/<b> <sha>` (só apaga se a ponta ainda é o SHA provado).
// Nunca remove o worktree da sessão, worktree sujo nem worktree com ignorado que não seja
// cache inequívoco (lib/worktree-files.cjs); nunca roda prune global, nunca pusha.
// Não bloqueia: quando não pode agir, devolve o motivo e, se houver prova, os comandos.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { commandsFor, splitArgs, shellQuote } = require('./lib/shell-command.cjs');
const { preciousIgnoredFiles, describeFiles } = require('./lib/worktree-files.cjs');

const GIT_TIMEOUT_MS = 5000;
const GH_TIMEOUT_MS = 10000;
const TRUNKS = new Set(['main', 'master']);
const GH_VALUE_FLAGS = new Set(['-R', '--repo', '-b', '--body', '-F', '--body-file', '-t', '--subject', '--match-head-commit', '-A', '--author-email']);
const PR_FIELDS = 'state,headRefName,headRefOid,baseRefName,isCrossRepository,headRepository,headRepositoryOwner,url';

const run = (bin, args, cwd, timeout) => {
  const r = spawnSync(bin, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { ok: !r.error && r.status === 0, out: (r.stdout || '').trim(), raw: r.stdout || '', err: (r.stderr || '').trim() };
};
const git = (dir, ...args) => run('git', args, dir, GIT_TIMEOUT_MS);

const realpath = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const samePath = (a, b) => realpath(a) === realpath(b);
const isInside = (child, parent) => {
  if (!child) return false;
  const rel = path.relative(realpath(parent), realpath(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// "github.com/acme/app" a partir de https://, ssh:// ou git@host:owner/repo(.git).
const remoteSlug = (url) => {
  const m = String(url || '').match(/^(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?([^/:\s]+)[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}/${m[3]}`.toLowerCase() : '';
};
const prUrlSlug = (url) => {
  const m = String(url || '').match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/\d+/i);
  return m ? `${m[1]}/${m[2]}/${m[3]}`.toLowerCase() : '';
};

const readMerge = ({ args, dir }) => {
  const { flags, positionals } = splitArgs(args.slice(1), GH_VALUE_FLAGS);
  const repo = flags.find((f) => f.name === '-R' || f.name === '--repo');
  const target = positionals[0];
  const ghArgs = ['pr', 'view', ...(target ? [target] : []), ...(repo ? ['--repo', repo.value] : []), '--json', PR_FIELDS];
  const r = run('gh', ghArgs, dir, GH_TIMEOUT_MS);
  if (!r.ok) return null;
  const pr = JSON.parse(r.out);
  if (!pr || pr.state !== 'MERGED' || !pr.headRefName || !pr.headRefOid) return null;
  return { pr, dir, explicitRepo: Boolean(repo), byUrl: /^https?:\/\//i.test(target || '') };
};

// Motivo para não agir sobre o clone local, ou null quando o PR é inequivocamente deste repo.
const foreignReason = ({ pr, dir, explicitRepo, byUrl }) => {
  if (explicitRepo) return 'o comando usou -R/--repo';
  if (byUrl) return 'o PR foi dado por URL';
  if (pr.isCrossRepository !== false) return 'o PR vem de fork';
  if (!TRUNKS.has(pr.baseRefName)) return `o destino do PR é ${pr.baseRefName || '?'}, não main/master`;
  const origin = remoteSlug(git(dir, 'remote', 'get-url', 'origin').out);
  if (!origin) return 'o origin deste clone não tem URL de repo reconhecível';
  const host = origin.split('/')[0];
  const head = `${host}/${(pr.headRepositoryOwner || {}).login}/${(pr.headRepository || {}).name}`.toLowerCase();
  if (prUrlSlug(pr.url) !== origin || head !== origin) return `o PR (${pr.url || '?'}) não é do origin deste clone (${origin})`;
  return null;
};

const listWorktrees = (dir) =>
  git(dir, 'worktree', 'list', '--porcelain')
    .out.split(/\n\n+/)
    .map((block) => {
      const line = (key) => (block.split('\n').find((l) => l.startsWith(`${key} `)) || '').slice(key.length + 1);
      return { path: line('worktree'), branch: line('branch') };
    })
    .filter((w) => w.path);

const refTip = (dir, branch) => git(dir, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).out;

// Ponta local diferente do PR: só diagnóstico, nenhum comando que apague.
const divergedMessage = ({ prefix, main, branch, tip, prSha, q }) => {
  const short = (sha) => sha.slice(0, 8);
  const ref = q(`refs/heads/${branch}`);
  const known = git(main, 'cat-file', '-e', `${prSha}^{commit}`).ok;
  const compare = known
    ? ` Compare: git log --oneline ${short(prSha)}..${ref} e git log --oneline ${ref}..${short(prSha)}.`
    : ' O commit do PR não está neste clone: rode git fetch origin e compare.';
  return `${prefix} A ponta local de ${branch} (${short(tip)}) não é o commit do PR (${short(prSha)}); não fechei e não há prova para apagar.${compare}`;
};

// Ignorados que o `git worktree remove` apagaria. files null = não deu para ler.
const ignoredState = (wt, q) => {
  const files = preciousIgnoredFiles(git, wt);
  if (files === null) return { block: true, note: ` Não consegui listar os arquivos ignorados de ${wt}; confira com git -C ${q(wt)} status --ignored antes de remover.` };
  if (!files.length) return { block: false, note: '' };
  return { block: true, note: ` Arquivos ignorados que o remove apagaria: ${describeFiles(files)}. Copie para fora do worktree o que precisar antes.` };
};

// Branch e worktree continuam como foram provados (outra sessão pode ter commitado no meio).
const unchanged = ({ main, target, branch, sha }) => {
  const now = listWorktrees(main).find((w) => samePath(w.path, target.path));
  return Boolean(now) && now.branch === `refs/heads/${branch}` && refTip(main, branch) === sha && git(target.path, 'rev-parse', 'HEAD').out === sha;
};

const removeWorktree = (ctx) => {
  const { prefix, main, target, sessionDirs, closeCmd, q } = ctx;
  const ignored = ignoredState(target.path, q);
  if (sessionDirs.some((d) => isInside(d, target.path))) {
    return `${prefix} O worktree ${target.path} é o diretório desta sessão; não removi.${ignored.note} Saia dele e rode: ${closeCmd}`;
  }
  const dirty = git(target.path, 'status', '--porcelain');
  if (!dirty.ok || dirty.out) {
    const files = dirty.out.split('\n').slice(0, 10).join('; ');
    return `${prefix} O worktree ${target.path} tem alterações não commitadas (${files || 'status ilegível'}); não removi.${ignored.note} Salve ou descarte e rode: ${closeCmd}`;
  }
  if (ignored.block) return `${prefix} Não removi o worktree ${target.path}.${ignored.note} Depois rode: ${closeCmd}`;
  if (!unchanged(ctx)) return `${prefix} A branch ou o worktree ${target.path} mudou durante a checagem (ponta agora ${refTip(main, ctx.branch).slice(0, 8) || 'ausente'}); não fechei.`;
  const removed = git(main, 'worktree', 'remove', target.path);
  if (!removed.ok) return `${prefix} git worktree remove falhou: ${removed.err}. Rode: ${closeCmd}`;
  return null;
};

const deleteBranch = ({ prefix, main, branch, sha, target }) => {
  if (listWorktrees(main).some((w) => w.branch === `refs/heads/${branch}`)) {
    return `${prefix} ${branch} ainda está em checkout em algum worktree; não apaguei a branch.`;
  }
  const deleted = git(main, 'update-ref', '-d', `refs/heads/${branch}`, sha);
  if (!deleted.ok) return `${prefix} A branch ${branch} não está mais em ${sha.slice(0, 8)} (${deleted.err}); não apaguei.`;
  const what = target ? `worktree ${target.path} removido e branch local ${branch} apagada` : `branch local ${branch} apagada`;
  return `${prefix} close-merged-worktree: ${what} (ponta = PR ${sha.slice(0, 8)}). A branch remota sai pelo delete_branch_on_merge do repo.`;
};

// Devolve a mensagem para o Claude (ou null quando não há nada a dizer).
const closeMerged = (merge, sessionDirs, powershell) => {
  const { pr, dir } = merge;
  const branch = pr.headRefName;
  if (TRUNKS.has(branch)) return null;
  const prefix = `PR de ${branch} está MERGED.`;
  const worktrees = listWorktrees(dir);
  if (!worktrees.length) return null;
  const main = worktrees[0].path;
  const tip = refTip(main, branch);
  if (!tip) return null; // branch local não existe: nada a fechar nem a relatar
  const foreign = foreignReason(merge);
  if (foreign) return `${prefix} Não provei que o PR é deste clone (${foreign}); só relatório, nada foi removido. Feche a partir do clone do repo do PR, com a prova do git.md §4 passo 9.`;
  const q = (value) => shellQuote(value, powershell);
  if (tip !== pr.headRefOid) return divergedMessage({ prefix, main, branch, tip, prSha: pr.headRefOid, q });
  const target = worktrees.find((w) => w.branch === `refs/heads/${branch}`);
  const deleteRef = `git update-ref -d ${q(`refs/heads/${branch}`)} ${tip}`;
  if (target && samePath(target.path, main)) {
    return `${prefix} A branch está em checkout no worktree principal; não fechei. Rode: git switch ${pr.baseRefName} && git pull --ff-only && ${deleteRef} (só apaga se a ponta ainda for o commit do PR).`;
  }
  const closeCmd = target ? `cd ${q(main)} && git worktree remove ${q(target.path)} && ${deleteRef}` : `cd ${q(main)} && ${deleteRef}`;
  const ctx = { prefix, main, target, branch, sha: tip, sessionDirs, closeCmd, q };
  return (target && removeWorktree(ctx)) || deleteBranch(ctx);
};

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const cmd = (input.tool_input && input.tool_input.command) || '';
  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const powershell = input.tool_name === 'PowerShell';
  const command = commandsFor('gh', cmd, cwd, { powershell }).find((c) => c.sub === 'pr' && c.args[0] === 'merge');
  const merge = command && fs.existsSync(command.dir) ? readMerge(command) : null;
  // O worktree não pode conter o diretório da sessão nem o do comando (depois de `cd`).
  const sessionDirs = [input.cwd, process.env.CLAUDE_PROJECT_DIR, command && command.dir].filter(Boolean);
  const message = merge ? closeMerged(merge, sessionDirs, powershell) : null;
  if (message) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: message } }));
  }
} catch {
  /* falha do hook nunca bloqueia nem apaga nada */
}
process.exit(0);
