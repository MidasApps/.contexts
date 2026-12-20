// node --test .claude/hooks/close-merged-worktree.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { GIT_BIN, git, commit, makeRepo, makeFakeGh, makeGitOnlyPath, runHook } = require('./lib/hook-fixtures.cjs');

const HOOK = path.join(__dirname, 'close-merged-worktree.cjs');
const skip = process.platform === 'win32' ? 'repos descartáveis e gh falso usam sh' : false;

// Repo com main publicado e um worktree limpo na branch feat/x, um commit à frente.
// O origin aponta para acme/app no GitHub (o hook só lê a URL, nunca contata o remote).
const fixture = ({ wtName = 'repo-wt-x' } = {}) => {
  const { root, repo } = makeRepo();
  git(repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
  const wt = path.join(root, wtName);
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wt, 'origin/main');
  const tip = commit(wt, 'x.txt');
  return { root, repo, wt, tip, bin: makeFakeGh(root) };
};

const prView = (f, over = {}) => ({
  state: 'MERGED',
  headRefName: 'feat/x',
  headRefOid: f.tip,
  baseRefName: 'main',
  isCrossRepository: false,
  headRepository: { name: 'app' },
  headRepositoryOwner: { login: 'acme' },
  url: 'https://github.com/acme/app/pull/7',
  ...over,
});

const afterMerge = (f, { cwd = f.repo, command = 'gh pr merge 7 --squash', projectDir = cwd, env = {}, tool = 'Bash', pathPrefix = '', ...pr } = {}) =>
  runHook(
    HOOK,
    { tool_name: tool, tool_input: { command }, cwd, session_id: 't' },
    {
      env: {
        PATH: `${pathPrefix}${f.bin}:${process.env.PATH}`,
        FAKE_GH_MODE: 'view',
        FAKE_GH_VIEW: JSON.stringify(prView(f, pr)),
        CLAUDE_PROJECT_DIR: projectDir,
        ...env,
      },
      cwd,
    }
  );

const context = (r) => (r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext) || '';
const branchExists = (repo) => git(repo, 'branch', '--list', 'feat/x') !== '';

test('closes a clean worktree whose tip is the merged PR head', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f);
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(f.wt), false);
  assert.equal(branchExists(f.repo), false);
  assert.match(context(r), /removido/);
});

// git.md §4 passo 9: a prova é ponta local IGUAL ao headRefOid; ancestral pode ser branch reaproveitada.
test('leaves a worktree whose tip is only an ancestor of the PR head', { skip }, () => {
  const f = fixture();
  const parent = f.tip;
  const head = commit(f.wt, 'y.txt');
  git(f.wt, 'reset', '-q', '--hard', parent);
  const r = afterMerge(f, { headRefOid: head });
  assert.equal(fs.existsSync(f.wt), true, context(r));
  assert.equal(branchExists(f.repo), true);
  assert.match(context(r), /não é o commit do PR/);
  assert.doesNotMatch(context(r), /branch -D|update-ref/);
});

test('leaves a dirty worktree intact and lists the files', { skip }, () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.wt, 'scratch.txt'), 'wip');
  const r = afterMerge(f);
  assert.equal(fs.existsSync(f.wt), true);
  assert.equal(branchExists(f.repo), true);
  assert.match(context(r), /scratch\.txt/);
  assert.match(context(r), /git worktree remove/);
});

// git worktree remove sem --force apaga também os arquivos ignorados: .env, dados de emulator, *.db.
const ignoring = (f, patterns) => {
  fs.writeFileSync(path.join(f.wt, '.gitignore'), `${patterns.join('\n')}\n`);
  git(f.wt, 'add', '.gitignore');
  git(f.wt, 'commit', '-q', '-m', 'chore: ignore local files');
  return git(f.wt, 'rev-parse', 'HEAD');
};
const write = (dir, rel, body = 'x') => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
};

test('keeps a worktree with ignored files that cannot be regenerated', { skip }, () => {
  const f = fixture();
  const tip = ignoring(f, ['.env*', '*.db', 'emulator-data/', 'node_modules/']);
  write(f.wt, '.env.local', 'SECRET=1');
  write(f.wt, 'data/local.db');
  write(f.wt, 'emulator-data/firestore/x.json');
  write(f.wt, 'node_modules/pkg/index.js');
  const r = afterMerge(f, { headRefOid: tip });
  assert.equal(fs.existsSync(path.join(f.wt, '.env.local')), true, context(r));
  assert.equal(branchExists(f.repo), true);
  const text = context(r);
  assert.match(text, /\.env\.local/);
  assert.match(text, /data\/local\.db/);
  assert.match(text, /emulator-data\//);
  assert.doesNotMatch(text, /node_modules/);
  assert.match(text, /git worktree remove/);
});

test('removes a worktree whose only ignored files are unambiguous caches', { skip }, () => {
  const f = fixture();
  const tip = ignoring(f, ['node_modules/', '.next/', '.turbo/']);
  write(f.wt, 'node_modules/pkg/index.js');
  write(f.wt, 'app/.next/cache/x');
  write(f.wt, '.turbo/cache/y');
  const r = afterMerge(f, { headRefOid: tip });
  assert.equal(fs.existsSync(f.wt), false, context(r));
  assert.equal(branchExists(f.repo), false);
});

// build/, dist/, coverage/ podem guardar dado local (build/local.db, build/.env.local): na dúvida, preserva.
test('keeps a worktree with ignored build, dist or coverage dirs', { skip }, async (t) => {
  for (const dir of ['build', 'dist', 'coverage']) {
    await t.test(dir, () => {
      const f = fixture();
      const tip = ignoring(f, [`${dir}/`]);
      write(f.wt, `${dir}/local.db`);
      const r = afterMerge(f, { headRefOid: tip });
      assert.equal(fs.existsSync(path.join(f.wt, dir, 'local.db')), true, context(r));
      assert.equal(branchExists(f.repo), true);
      assert.match(context(r), new RegExp(`${dir}/`));
    });
  }
});

test('an ignored file inside a tracked dir named like build output is still kept', { skip }, () => {
  const f = fixture();
  write(f.wt, 'tools/build/run.sh', 'echo');
  const tip = ignoring(f, ['.env*']);
  write(f.wt, 'tools/build/.env', 'SECRET=1');
  const r = afterMerge(f, { headRefOid: tip });
  assert.equal(fs.existsSync(path.join(f.wt, 'tools/build/.env')), true, context(r));
  assert.match(context(r), /tools\/build\/\.env/);
});

test('the session worktree message also warns about ignored files', { skip }, () => {
  const f = fixture();
  const tip = ignoring(f, ['.env*']);
  write(f.wt, '.env.local', 'SECRET=1');
  const r = afterMerge(f, { cwd: f.wt, headRefOid: tip });
  assert.match(context(r), /diretório desta sessão/);
  assert.match(context(r), /\.env\.local/);
});

test('leaves the session worktree intact and gives the commands', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f, { cwd: f.wt });
  assert.equal(fs.existsSync(f.wt), true);
  assert.equal(branchExists(f.repo), true);
  assert.match(context(r), /diretório desta sessão/);
  assert.match(context(r), new RegExp(`git update-ref -d 'refs/heads/feat/x' ${f.tip}`));
  assert.doesNotMatch(context(r), /branch -D/);
});

test('leaves a worktree whose tip is ahead of the PR head', { skip }, () => {
  const f = fixture();
  const merged = f.tip;
  commit(f.wt, 'later.txt');
  const r = afterMerge(f, { headRefOid: merged });
  assert.equal(fs.existsSync(f.wt), true);
  assert.match(context(r), /não é o commit do PR/);
  assert.doesNotMatch(context(r), /branch -D|update-ref|worktree remove/);
});

test('does nothing when the PR is still open', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f, { state: 'OPEN' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(fs.existsSync(f.wt), true);
});

test('does nothing without gh', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f, { env: { PATH: makeGitOnlyPath(f.root) } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(fs.existsSync(f.wt), true);
});

test('ignores commands that are not gh pr merge', { skip }, () => {
  const f = fixture();
  const r = runHook(HOOK, { tool_name: 'Bash', tool_input: { command: 'gh pr view 7' }, cwd: f.repo }, {
    env: { PATH: `${f.bin}:${process.env.PATH}`, FAKE_GH_MODE: 'view', FAKE_GH_VIEW: '{"state":"MERGED","headRefName":"feat/x","headRefOid":"x"}' },
  });
  assert.equal(r.stdout, '');
  assert.equal(fs.existsSync(f.wt), true);
});

test('invalid stdin exits 0 without output', () => {
  const r = runHook(HOOK, '{not json');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('a redirected merge without PR number still closes the worktree', { skip }, () => {
  const f = fixture();
  afterMerge(f, { command: 'gh pr merge --squash 2>&1 | tail -3' });
  assert.equal(fs.existsSync(f.wt), false);
});

test('never removes the session worktree, even when the command cds to main', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f, { cwd: f.wt, projectDir: f.repo, command: `cd ${f.repo} && gh pr merge 7 --squash` });
  assert.equal(fs.existsSync(f.wt), true);
  assert.match(context(r), /diretório desta sessão/);
});

test('never acts on a PR whose head is main', { skip }, () => {
  const f = fixture();
  const r = afterMerge(f, { headRefName: 'main', headRefOid: git(f.repo, 'rev-parse', 'main') });
  assert.equal(r.stdout, '');
  assert.equal(branchExists(f.repo), true);
});

test('rtk and timeout wrappers around gh pr merge still close the worktree', { skip }, async (t) => {
  for (const command of ['rtk gh pr merge 7 --squash', 'timeout 120 gh pr merge 7 --squash']) {
    await t.test(command, () => {
      const f = fixture();
      afterMerge(f, { command });
      assert.equal(fs.existsSync(f.wt), false);
    });
  }
});

// Achado 1: PR de outro repo (-R, URL, fork, outro destino) com branch homônima local.
test('only reports when the PR may belong to another repository', { skip }, async (t) => {
  const cases = [
    ['-R points to another repo', { command: 'gh pr merge 7 --squash -R acme/other' }],
    ['--repo=... form', { command: 'gh pr merge 7 --squash --repo=acme/app' }],
    ['PR given by URL', { command: 'gh pr merge https://github.com/acme/other/pull/7 --squash' }],
    ['head repo differs from origin', { headRepositoryOwner: { login: 'someone' } }],
    ['cross-repository PR (fork)', { isCrossRepository: true }],
    ['PR url in another repo', { url: 'https://github.com/acme/other/pull/7' }],
    ['base is not the trunk', { baseRefName: 'release/x' }],
  ];
  for (const [name, over] of cases) {
    await t.test(name, () => {
      const f = fixture();
      const r = afterMerge(f, over);
      assert.equal(fs.existsSync(f.wt), true, context(r));
      assert.equal(branchExists(f.repo), true);
      assert.match(context(r), /só relatório/);
    });
  }
  await t.test('no local branch with that name: stays silent', () => {
    const f = fixture();
    const r = afterMerge(f, { command: 'gh pr merge 7 --squash -R acme/other', headRefName: 'feat/elsewhere' });
    assert.equal(r.stdout, '');
  });
  await t.test('origin without a GitHub URL', () => {
    const f = fixture();
    git(f.repo, 'remote', 'set-url', 'origin', path.join(f.root, 'remote.git'));
    const r = afterMerge(f);
    assert.equal(fs.existsSync(f.wt), true, context(r));
    assert.match(context(r), /só relatório/);
  });
});

test('ssh origin URLs match the PR repo', { skip }, () => {
  const f = fixture();
  git(f.repo, 'remote', 'set-url', 'origin', 'git@github.com:Acme/app.git');
  const r = afterMerge(f);
  assert.equal(fs.existsSync(f.wt), false, context(r));
});

// Achado 2: outra sessão commita na branch entre a leitura da ponta e a remoção.
test('a commit that lands during the checks keeps the branch and the worktree', { skip }, () => {
  const f = fixture();
  const shim = path.join(f.root, 'race-bin');
  fs.mkdirSync(shim);
  fs.writeFileSync(
    path.join(shim, 'git'),
    [
      '#!/bin/sh',
      'if [ "$1" = status ] && [ ! -e "$RACE_MARK" ]; then',
      '  : > "$RACE_MARK"',
      '  echo race > race.txt',
      '  "$REAL_GIT" add race.txt && "$REAL_GIT" -c commit.gpgsign=false commit -q -m "test: race"',
      'fi',
      'exec "$REAL_GIT" "$@"',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  const r = afterMerge(f, { pathPrefix: `${shim}:`, env: { REAL_GIT: GIT_BIN, RACE_MARK: path.join(f.root, 'race.mark') } });
  assert.equal(fs.existsSync(path.join(f.root, 'race.mark')), true, 'the shim ran');
  assert.equal(branchExists(f.repo), true, context(r));
  assert.notEqual(git(f.repo, 'rev-parse', 'feat/x'), f.tip);
  assert.equal(fs.existsSync(path.join(f.wt, 'race.txt')), true);
});

test('never prunes other worktrees', { skip }, () => {
  const f = fixture();
  const stale = path.join(f.root, 'repo-wt-stale');
  git(f.repo, 'worktree', 'add', '-q', '-b', 'feat/stale', stale, 'origin/main');
  fs.rmSync(stale, { recursive: true, force: true });
  const r = afterMerge(f);
  assert.equal(fs.existsSync(f.wt), false, context(r));
  assert.match(git(f.repo, 'worktree', 'list', '--porcelain'), /repo-wt-stale/);
});

// Achado 11: branch em checkout no principal só ganha comando quando a ponta é o PR.
test('branch checked out in the main worktree', { skip }, async (t) => {
  await t.test('tip equals the PR head: conditional delete with the SHA', () => {
    const { root, repo } = makeRepo();
    git(repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    git(repo, 'switch', '-q', '-c', 'feat/x');
    const tip = commit(repo, 'x.txt');
    const r = afterMerge({ repo, tip, bin: makeFakeGh(root) });
    assert.match(context(r), new RegExp(`git update-ref -d 'refs/heads/feat/x' ${tip}`));
    assert.doesNotMatch(context(r), /branch -D/);
    assert.equal(git(repo, 'rev-parse', 'feat/x'), tip);
  });
  await t.test('local commits after the PR: diagnostic only', () => {
    const { root, repo } = makeRepo();
    git(repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    git(repo, 'switch', '-q', '-c', 'feat/x');
    const merged = commit(repo, 'x.txt');
    commit(repo, 'later.txt');
    const r = afterMerge({ repo, tip: merged, bin: makeFakeGh(root) });
    assert.match(context(r), /não é o commit do PR/);
    assert.doesNotMatch(context(r), /branch -D|update-ref|worktree remove/);
  });
});

test('suggested commands quote paths for the shell', { skip }, () => {
  const f = fixture({ wtName: "it's wt" });
  fs.writeFileSync(path.join(f.wt, 'scratch.txt'), 'wip');
  const r = afterMerge(f);
  assert.equal(fs.existsSync(f.wt), true);
  assert.ok(context(r).includes(`git worktree remove '${f.root}/it'\\''s wt'`), context(r));
});
