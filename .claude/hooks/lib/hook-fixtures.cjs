// Apoio aos testes dos hooks (node --test): repo git descartável em os.tmpdir(),
// gh falso no PATH e execução do hook com JSON no stdin. Nunca toca o repo real.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const which = (bin) => {
  const r = spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' });
  return (r.stdout || '').trim();
};

const GIT_BIN = which('git');

// Ambiente isolado: sem config global/sistema do usuário, identidade fixa, sem assinatura.
const isolatedEnv = (extra = {}) => ({
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
  ...extra,
});

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    env: isolatedEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const commit = (cwd, file, content = file) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', `test: add ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
};

const created = [];
process.on('exit', () => created.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const makeTmp = (prefix = 'ddc-hook-') => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  created.push(dir);
  return dir;
};

// remote bare com main + clone de trabalho em main, com origin/main rastreado.
const makeRepo = ({ withOrigin = true, pushMain = true } = {}) => {
  const root = makeTmp();
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'README.md', 'hello\n');
  if (withOrigin) {
    const remote = path.join(root, 'remote.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'remote', 'add', 'origin', remote);
    if (pushMain) {
      git(repo, 'push', '-q', '-u', 'origin', 'main');
      git(repo, 'fetch', '-q', 'origin');
    }
  }
  return { root, repo };
};

// Diretório bin com um `gh` falso. Modos por FAKE_GH_MODE; argumentos vão para FAKE_GH_LOG.
const makeFakeGh = (root) => {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const script = [
    '#!/bin/sh',
    'echo "$@" >> "${FAKE_GH_LOG:-/dev/null}"',
    // `pr view` só responde no modo view; os outros modos imitam `gh pr checks --json name,bucket`.
    'if [ "$FAKE_GH_MODE" = view ]; then',
    '  if [ "$1 $2" = "pr view" ]; then printf "%s" "$FAKE_GH_VIEW"; exit 0; fi',
    '  exit 1',
    'fi',
    'case "$FAKE_GH_MODE" in',
    '  fail) echo \'[{"name":"build","bucket":"fail"},{"name":"lint","bucket":"pass"}]\'; exit 1;;',
    '  cancel) echo \'[{"name":"build","bucket":"cancel"}]\'; exit 1;;',
    '  pending) echo \'[{"name":"build","bucket":"pending"}]\'; exit 8;;',
    '  pass) echo \'[{"name":"build","bucket":"pass"},{"name":"e2e","bucket":"skipping"}]\'; exit 0;;',
    // Sem check nenhum o gh real sai 1 com "no checks reported on the '<b>' branch" e sem JSON.
    '  nojson) echo "no checks reported on the \'feat/x\' branch" >&2; exit 1;;',
    '  empty) echo \'[]\'; exit 0;;',
    '  skiponly) echo \'[{"name":"e2e","bucket":"skipping"}]\'; exit 0;;',
    '  neterr) echo "error connecting to api.github.com" >&2; exit 1;;',
    'esac',
    'exit 1',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(bin, 'gh'), script, { mode: 0o755 });
  return bin;
};

// PATH só com git (para o caso "gh ausente").
const makeGitOnlyPath = (root) => {
  const bin = path.join(root, 'gitonly');
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync(GIT_BIN, path.join(bin, 'git'));
  return bin;
};

const runHook = (hookPath, input, { env = {}, cwd, timeout = 30000 } = {}) => {
  const r = spawnSync(process.execPath, [hookPath], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: isolatedEnv(env),
    cwd: cwd || os.tmpdir(),
    encoding: 'utf8',
    timeout,
  });
  let json = null;
  let jsonError = null;
  try {
    json = r.stdout ? JSON.parse(r.stdout) : null;
  } catch (e) {
    jsonError = e;
  }
  return { status: r.status, signal: r.signal, error: r.error, stdout: r.stdout, stderr: r.stderr, json, jsonError };
};

// Silêncio só vale "allow" quando o hook terminou: sem erro de spawn nem timeout, exit 0
// e stdout vazio ou JSON. Teste de entrada inválida olha status/stdout, não usa isto.
const decisionOf = (result) => {
  if (result.error) throw new Error(`hook did not run: ${result.error.code || ''} ${result.error.message}`);
  if (result.status !== 0) throw new Error(`hook exit ${result.status} (signal ${result.signal}): ${result.stderr || ''}`);
  if (result.jsonError) throw new Error(`hook wrote invalid JSON: ${result.stdout}`);
  return (result.json && result.json.hookSpecificOutput && result.json.hookSpecificOutput.permissionDecision) || 'allow';
};

module.exports = { GIT_BIN, git, commit, makeTmp, makeRepo, makeFakeGh, makeGitOnlyPath, runHook, decisionOf, isolatedEnv };
