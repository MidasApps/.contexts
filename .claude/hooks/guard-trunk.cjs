#!/usr/bin/env node
// PreToolUse(Bash|PowerShell): nada chega ao main fora de PR verde (git.md §3/§4,
// pull-requests.md "CI gates"). Nega, por permissionDecision "deny":
//   1. git push com destino main/master: refspec explícito, `:` (matching), wildcard que
//      cobre o trunk, --all/--mirror, ou sem refspec quando @{push} (ou o upstream) é
//      <remote>/main — inclusive remote nunca fetchado quando outro remote já tem o trunk.
//      `--dry-run`/`-n` passa: não muda o remote;
//   2. git merge/pull de outra branch com o main em checkout;
//   3. gh pr merge sem CI verde: check em fail, cancel ou pending, inclusive com --auto
//      (o GitHub só espera checks obrigatórios; sem proteção de branch, como no Free
//      privado, o --auto mergearia na hora: git.md §3), ou consulta que respondeu sem
//      nenhum check verde ("no checks reported", lista vazia, só skipped).
// Falha aberta: repo sem trunk em nenhum remote, HEAD sem commit, erro técnico de git/gh
// (gh ausente, rede, auth) → libera.
// Limite conhecido: não é um interpretador de shell; `cd "dir com espaço"` antes do
// comando não é seguido (o comando é avaliado no diretório anterior).
// Sem bypass: a exceção de CI documentada fica com o humano, no terminal dele.
const fs = require('fs');
const { spawnSync } = require('child_process');
const { commandsFor, splitArgs } = require('./lib/shell-command.cjs');

const TRUNKS = new Set(['main', 'master']);
const BAD_BUCKETS = new Set(['fail', 'cancel', 'pending']);
const GIT_TIMEOUT_MS = 3000;
const GH_TIMEOUT_MS = 7000;

const run = (bin, args, cwd, timeout) => {
  const r = spawnSync(bin, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), error: r.error };
};
const git = (dir, ...args) => run('git', args, dir, GIT_TIMEOUT_MS);

const repoState = (dir) => {
  if (!dir || !fs.existsSync(dir) || !git(dir, 'rev-parse', '--show-toplevel').ok) return null;
  return {
    hasHead: git(dir, 'rev-parse', '--verify', '-q', 'HEAD').ok,
    branch: git(dir, 'symbolic-ref', '--short', '-q', 'HEAD').out, // '' = detached
    remotes: new Set(git(dir, 'remote').out.split(/\s+/).filter(Boolean)),
  };
};

const remoteHasTrunk = (dir, remote) =>
  [...TRUNKS].some((t) => git(dir, 'rev-parse', '--verify', '-q', `refs/remotes/${remote}/${t}`).ok);
const remoteHasRefs = (dir, remote) => Boolean(git(dir, 'for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/${remote}/`).out);
const anyRemoteHasTrunk = (dir) =>
  Boolean(git(dir, 'for-each-ref', '--count=1', '--format=%(refname)', ...[...TRUNKS].map((t) => `refs/remotes/*/${t}`)).out);

// Remote protegido: tem o trunk; ou nunca foi fetchado (sem ref local) num repo que já tem
// trunk publicado em outro remote. Repo novo com remote vazio fica livre para o primeiro push.
const remoteIsProtected = (dir, remote) =>
  remoteHasTrunk(dir, remote) || (!remoteHasRefs(dir, remote) && anyRemoteHasTrunk(dir));

const shortRef = (ref) => String(ref || '').replace(/^\+/, '').replace(/^refs\/heads\//, '');

const PUSH_VALUE_FLAGS = new Set(['--repo', '-o', '--push-option', '--receive-pack', '--exec']);

// Destino de `git push` sem refspec: @{push}; se não resolve, o upstream, exceto com
// push.default=current (vai para o mesmo nome). Devolve "<remote>/<branch>" ou ''.
const implicitPushTarget = (dir) => {
  const resolve = (rev) => {
    const r = git(dir, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', rev);
    return r.ok ? r.out : '';
  };
  const pushRef = resolve('@{push}');
  if (pushRef) return pushRef;
  const mode = git(dir, 'config', '--get', 'push.default').out;
  return mode === 'current' ? '' : resolve('@{upstream}');
};

const pushWithoutRefspec = (st, dir) => {
  if (TRUNKS.has(st.branch)) return `push sem refspec com ${st.branch} em checkout`;
  if (!st.branch) return null;
  const target = implicitPushTarget(dir);
  const slash = target.indexOf('/');
  const [remote, branch] = slash > 0 ? [target.slice(0, slash), target.slice(slash + 1)] : ['', ''];
  if (!TRUNKS.has(branch) || !st.remotes.has(remote)) return null;
  return `push sem refspec de ${st.branch} vai para ${target} (upstream da branch; crie a branch com --no-track ou rode git push -u origin ${st.branch})`;
};

// `refs/heads/*` ou `*` como destino cobre o trunk; `refs/heads/feat/*` não.
const globCoversTrunk = (dst) => {
  const re = new RegExp(`^${dst.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  return [...TRUNKS].some((t) => re.test(`refs/heads/${t}`) || re.test(t));
};

const pushTargetsTrunk = (args, st, dir) => {
  const { positionals, has } = splitArgs(args, PUSH_VALUE_FLAGS);
  if (has('--dry-run', '-n')) return null; // não muda o remote
  const [remoteArg, ...refspecs] = positionals;
  const upstreamRemote = st.branch ? git(dir, 'config', `branch.${st.branch}.remote`).out : '';
  const remote = remoteArg && st.remotes.has(remoteArg) ? remoteArg : upstreamRemote || 'origin';
  if (!remoteIsProtected(dir, remote)) return null;
  if (has('--all', '--branches', '--mirror')) return 'push de todas as branches (--all/--mirror) inclui o main';
  if (!refspecs.length) return has('--tags') ? null : pushWithoutRefspec(st, dir);
  const deleting = has('-d', '--delete');
  for (const spec of refspecs) {
    const raw = spec.replace(/^\+/, '');
    if (raw === ':') return `push matching (${spec}) inclui o ${st.branch && TRUNKS.has(st.branch) ? st.branch : 'main'}`;
    const dst = deleting ? raw : raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw;
    if (dst.includes('*') && globCoversTrunk(dst)) return `push com wildcard que cobre o main (${spec})`;
    const target = shortRef(dst === 'HEAD' || dst === '@' ? st.branch : dst);
    if (TRUNKS.has(target)) return `push com destino ${target} (${spec})`;
  }
  return null;
};

const MERGE_VALUE_FLAGS = new Set(['-m', '-F', '--file', '--message', '-s', '--strategy', '-X', '--strategy-option', '--into-name']);
const PULL_VALUE_FLAGS = new Set(['-s', '--strategy', '-X', '--strategy-option', '--depth', '-j', '--jobs', '--upload-pack']);
const SEQUENCER_FLAGS = ['--abort', '--continue', '--quit', '--skip'];

// Integrar o próprio upstream do trunk (origin/main, @{u}) é sincronizar, não mergear outra branch.
const isTrunkUpstream = (ref, branch) =>
  [`origin/${branch}`, '@{u}', '@{upstream}', `${branch}@{u}`, `${branch}@{upstream}`].includes(ref);

const mergeIntoTrunk = (sub, args, st) => {
  if (!TRUNKS.has(st.branch)) return null;
  const { positionals, has } = splitArgs(args, sub === 'merge' ? MERGE_VALUE_FLAGS : PULL_VALUE_FLAGS);
  if (has(...SEQUENCER_FLAGS)) return null;
  if (sub === 'merge') {
    const foreign = positionals.filter((p) => !isTrunkUpstream(p, st.branch));
    return foreign.length ? `git merge ${foreign.join(' ')} com ${st.branch} em checkout` : null;
  }
  const foreign = positionals.slice(1).filter((ref) => {
    const src = shortRef(ref.split(':')[0]);
    return !TRUNKS.has(src) && src !== st.branch;
  });
  return foreign.length ? `git pull de ${foreign.join(' ')} com ${st.branch} em checkout` : null;
};

const checkGit = ({ sub, args, dir }) => {
  if (!['push', 'merge', 'pull'].includes(sub)) return null;
  const st = repoState(dir);
  if (!st || !st.hasHead) return null;
  if (sub === 'push') return pushTargetsTrunk(args, st, dir);
  if (!st.branch) return null; // HEAD detached
  return mergeIntoTrunk(sub, args, st);
};

const GH_MERGE_VALUE_FLAGS = new Set(['-R', '--repo', '-b', '--body', '-F', '--body-file', '-t', '--subject', '--match-head-commit', '-A', '--author-email']);

// Resposta conhecida do gh quando o PR não tem check nenhum (exit 1, sem JSON).
const NO_CHECKS = /no (required )?checks reported/i;
const NOT_REPORTED = 'CI ainda não reportou nenhum check verde para este PR';

const checkGhMerge = ({ sub, args, dir }) => {
  if (sub !== 'pr' || args[0] !== 'merge') return null;
  const { flags, positionals, has } = splitArgs(args.slice(1), GH_MERGE_VALUE_FLAGS);
  if (has('--disable-auto')) return null; // cancela o auto-merge, não mergeia
  // --auto não muda nada aqui: sem proteção de branch o GitHub não espera check pending.
  const repo = flags.find((f) => f.name === '-R' || f.name === '--repo');
  const ghArgs = ['pr', 'checks', ...positionals.slice(0, 1), ...(repo ? ['--repo', repo.value] : []), '--json', 'name,bucket'];
  const pr = positionals[0] ? ` ${positionals[0]}` : '';
  const wait = `Espere com \`gh pr checks${pr} --watch --fail-fast\` e corrija o que falhar`;
  // Exit 8 (checks pendentes) também traz o JSON no stdout: vale o JSON, não o exit code.
  const r = run('gh', ghArgs, dir, GH_TIMEOUT_MS);
  if (r.error) return null; // gh ausente ou timeout: falha aberta
  let checks;
  try {
    checks = JSON.parse(r.out);
  } catch {
    return NO_CHECKS.test(r.err) ? `${NOT_REPORTED} (${r.err.split('\n')[0]}). ${wait}` : null; // outro erro: falha aberta
  }
  if (!Array.isArray(checks)) return null;
  const bad = checks.filter((c) => c && BAD_BUCKETS.has(c.bucket));
  if (bad.length) {
    const list = bad.slice(0, 6).map((c) => `${c.name} (${c.bucket})`).join(', ');
    return `gh pr merge com checks que não estão verdes: ${list}. ${wait}`;
  }
  if (!checks.some((c) => c && c.bucket === 'pass')) return `${NOT_REPORTED} (lista vazia ou só skipped). ${wait}`;
  return null;
};

const deny = (reason) => {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          `guard-trunk: ${reason}. O main só recebe código por PR com CI verde e squash merge ` +
          '(@.contexts/engineering/processes/git.md §3-§4). Faça push da sua branch <type>/<slug>, ' +
          'abra o PR (skill pull-requests) e use `gh pr merge <n> --squash` com os checks verdes.',
      },
    })
  );
};

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const cmd = (input.tool_input && input.tool_input.command) || '';
  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const opts = { powershell: input.tool_name === 'PowerShell' };
  const reason =
    commandsFor('git', cmd, cwd, opts).map(checkGit).find(Boolean) ||
    commandsFor('gh', cmd, cwd, opts).map(checkGhMerge).find(Boolean);
  if (reason) deny(reason);
} catch {
  /* falha do hook nunca bloqueia */
}
process.exit(0);
