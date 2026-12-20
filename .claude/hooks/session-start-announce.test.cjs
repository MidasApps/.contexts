// node --test .claude/hooks/session-start-announce.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { GIT_BIN, git, commit, makeRepo, makeTmp, runHook } = require('./lib/hook-fixtures.cjs');

const HOOK = path.join(__dirname, 'session-start-announce.cjs');
const skip = process.platform === 'win32' ? 'repos descartáveis usam sh' : false;

const start = (projectDir, raw, env = {}) =>
  runHook(HOOK, raw ?? { source: 'startup', cwd: projectDir }, { env: { CLAUDE_PROJECT_DIR: projectDir, ...env }, cwd: projectDir });
const contextOf = (r) => r.json.hookSpecificOutput.additionalContext;

test('a clean repo gets the short bootstrap within 1500 characters', { skip }, () => {
  const { repo } = makeRepo();
  const r = start(repo);
  assert.equal(r.status, 0);
  assert.ok(Buffer.byteLength(r.stdout) <= 1500, `${Buffer.byteLength(r.stdout)} bytes`);
  assert.match(contextOf(r), /skill `using-ddc`/);
  assert.doesNotMatch(contextOf(r), /Plano ativo|Worktrees para|Decisões do projeto/);
});

test('lists template contexts and project decisions when they exist', { skip }, () => {
  const { repo } = makeRepo();
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  };
  write('.contexts/business/vision.md', '---\nstatus: template\n---\n# Visão\n');
  write('.contexts/product/vision.md', '---\nstatus: template\n---\n# Visão\n');
  write('.contexts/product/acme/vision.md', '---\nstatus: active\n---\n# Acme\n');
  write('app/docs/decisions/0001-a.md', '# a');
  write('app/docs/decisions/0002-b.md', '# b');
  const text = contextOf(start(repo));
  assert.match(text, /business\/ 1 template/);
  assert.match(text, /product\/acme\/ preenchido/);
  assert.match(text, /2 ADRs em `app\/docs\/decisions\/`/);
});

test('shows the tail of the plan ledger changed on the branch', { skip }, () => {
  const { repo } = makeRepo();
  git(repo, 'switch', '-q', '-c', 'feat/plan');
  const long = Array.from({ length: 80 }, (_, i) => `- 2026-12-15 | Task ${i + 1} complete | commits: a..b`).join('\n');
  commit(repo, 'docs/plans/2026-12-15-x/progress.md', `# Progress\n${long}\n`);
  const text = contextOf(start(repo));
  assert.match(text, /Plano ativo: `docs\/plans\/2026-12-15-x\/progress\.md`/);
  assert.match(text, /Task 80 complete/);
  assert.doesNotMatch(text, /Task 1 complete/);
});

test('an uncommitted plan ledger also counts', { skip }, () => {
  const { repo } = makeRepo();
  fs.mkdirSync(path.join(repo, 'docs/plans/2026-12-15-y'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/plans/2026-12-15-y/progress.md'), '- 2026-12-15 | Task 1 complete\n');
  assert.match(contextOf(start(repo)), /Task 1 complete/);
});

// Porcelain começa com espaço (" M path"): um trim no stdout comia a primeira letra do path.
test('a tracked ledger modified without staging counts', { skip }, () => {
  const { repo } = makeRepo();
  commit(repo, 'docs/plans/2026-12-15-z/progress.md', '- 2026-12-15 | Task 1 complete\n');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
  fs.appendFileSync(path.join(repo, 'docs/plans/2026-12-15-z/progress.md'), '- 2026-12-16 | Task 2 complete\n');
  const text = contextOf(start(repo));
  assert.match(text, /Plano ativo: `docs\/plans\/2026-12-15-z\/progress\.md`/);
  assert.match(text, /Task 2 complete/);
});

test('a long single-line ledger is cut to the tail limit', { skip }, () => {
  const { repo } = makeRepo();
  git(repo, 'switch', '-q', '-c', 'feat/plan');
  commit(repo, 'docs/plans/2026-12-15-w/progress.md', `${'x'.repeat(5000)}END`);
  const text = contextOf(start(repo));
  const ledger = text.slice(text.indexOf('Plano ativo'));
  assert.match(ledger, /END/);
  assert.ok(!ledger.includes('x'.repeat(1600)), `${ledger.length} characters of ledger`);
});

// Git lento (repo enorme, disco de rede): as partes opcionais param no orçamento, o bootstrap fica.
test('a slow git spends the optional budget and keeps the bootstrap', { skip }, () => {
  const { root, repo } = makeRepo();
  const wt = path.join(root, 'repo-wt-slow');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/slow', wt, 'origin/main');
  const bin = path.join(root, 'slow-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nsleep 1.5 </dev/null >/dev/null 2>&1\nexec "${GIT_BIN}" "$@"\n`, { mode: 0o755 });
  const startedAt = Date.now();
  const r = start(repo, undefined, { PATH: `${bin}:${process.env.PATH}` });
  const elapsed = Date.now() - startedAt;
  assert.match(contextOf(r), /skill `using-ddc`/);
  assert.ok(elapsed < 6500, `${elapsed} ms`);
});

const worktreeLines = (text) => text.split('\n').filter((l) => l.startsWith('- '));

test('a fresh worktree without commits is labeled, never offered for removal', { skip }, () => {
  const { root, repo } = makeRepo();
  const fresh = path.join(root, 'repo-wt-fresh');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/fresh', fresh, 'origin/main');
  const busy = path.join(root, 'repo-wt-busy');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/busy', busy, 'origin/main');
  commit(busy, 'wip.txt');
  const text = contextOf(start(repo));
  const lines = worktreeLines(text);
  assert.equal(lines.length, 1, text);
  assert.match(lines[0], /feat\/fresh/);
  assert.match(lines[0], /sem commits ainda/);
  assert.doesNotMatch(lines[0], /worktree remove|branch -D|para fechar/);
  assert.doesNotMatch(text, /Worktrees para fechar/);
  assert.equal(fs.existsSync(fresh), true);
});

test('a fresh worktree fast-forwarded to a newer main is still without commits', { skip }, () => {
  const { root, repo } = makeRepo();
  const fresh = path.join(root, 'repo-wt-fresh');
  git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 'feat/fresh', fresh, 'origin/main');
  commit(repo, 'main-advances.txt');
  git(repo, 'push', '-q', 'origin', 'main');
  git(fresh, 'fetch', '-q', 'origin');
  git(fresh, 'rebase', '-q', 'origin/main'); // fast-forward: segunda entrada no reflog, nenhum commit próprio
  const [line] = worktreeLines(contextOf(start(repo)));
  assert.match(line, /feat\/fresh/);
  assert.match(line, /sem commits ainda/);
  assert.doesNotMatch(line, /worktree remove/);
});

// git.md §21: `branch -d` não prova integração ao trunk depois de squash; o comando é condicional ao SHA.
test('a worktree contained in origin/main gets the PR check and a conditional delete, never -D', { skip }, () => {
  const { root, repo } = makeRepo();
  const done = path.join(root, 'repo-wt-done');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/done', done, 'origin/main');
  const tip = commit(done, 'done.txt');
  git(done, 'push', '-q', 'origin', 'feat/done:main'); // fast-forward: a branch fica contida em origin/main
  git(repo, 'fetch', '-q', 'origin');
  const lines = worktreeLines(contextOf(start(repo)));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /feat\/done/);
  assert.match(lines[0], /contido em origin\/main/);
  assert.match(lines[0], /gh pr view 'feat\/done' --json state,headRefOid/);
  assert.ok(lines[0].includes(`git update-ref -d 'refs/heads/feat/done' ${tip}`), lines[0]);
  assert.doesNotMatch(lines[0], /branch -[dD]/);
  assert.equal(fs.existsSync(done), true);
});

test('an upstream [gone] is a signal to check, with the commits not in main', { skip }, () => {
  const { root, repo } = makeRepo();
  const wt = path.join(root, 'repo-wt-gone');
  git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 'feat/gone', wt, 'origin/main');
  commit(wt, 'a.txt');
  git(wt, 'push', '-q', '-u', 'origin', 'feat/gone');
  commit(wt, 'b.txt'); // commit local depois do push, nunca mergeado
  git(wt, 'push', '-q', 'origin', '--delete', 'feat/gone');
  git(repo, 'fetch', '-q', '--prune', 'origin');
  const lines = worktreeLines(contextOf(start(repo)));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /feat\/gone/);
  assert.match(lines[0], /upstream apagado/);
  assert.match(lines[0], /2 commits fora de origin\/main/);
  assert.match(lines[0], /gh pr view 'feat\/gone' --json state,headRefOid/);
  assert.doesNotMatch(lines[0], /branch -D/);
});

test('warns about ignored files that a worktree remove would delete', { skip }, () => {
  const { root, repo } = makeRepo();
  const done = path.join(root, 'repo-wt-done');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/done', done, 'origin/main');
  commit(done, '.gitignore', '.env*\nnode_modules/\n');
  git(done, 'push', '-q', 'origin', 'feat/done:main');
  git(repo, 'fetch', '-q', 'origin');
  fs.writeFileSync(path.join(done, '.env.local'), 'SECRET=1');
  fs.mkdirSync(path.join(done, 'node_modules'));
  fs.writeFileSync(path.join(done, 'node_modules', 'x.js'), '');
  const [line] = worktreeLines(contextOf(start(repo)));
  assert.match(line, /\.env\.local/);
  assert.doesNotMatch(line, /node_modules/);
});

test('does not report the session worktree itself', { skip }, () => {
  const { root, repo } = makeRepo();
  const wt = path.join(root, 'repo-wt-here');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/here', wt, 'origin/main');
  assert.doesNotMatch(contextOf(start(wt)), /Worktrees para conferir|repo-wt-here/);
});

test('fails open', { skip }, async (t) => {
  await t.test('invalid stdin', () => {
    const { repo } = makeRepo();
    const r = start(repo, 'garbage');
    assert.equal(r.status, 0);
    assert.match(contextOf(r), /using-ddc/);
  });
  await t.test('repo without origin', () => {
    const { repo } = makeRepo({ withOrigin: false });
    assert.equal(start(repo).status, 0);
  });
  await t.test('directory that is not a repo', () => {
    assert.equal(start(makeTmp()).status, 0);
  });
});
