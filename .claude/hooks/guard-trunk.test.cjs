// node --test .claude/hooks/guard-trunk.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { git, commit, makeRepo, makeTmp, makeFakeGh, makeGitOnlyPath, runHook, decisionOf } = require('./lib/hook-fixtures.cjs');

const HOOK = path.join(__dirname, 'guard-trunk.cjs');
const skip = process.platform === 'win32' ? 'repos descartáveis e gh falso usam sh' : false;

const bash = (command, cwd, env) => runHook(HOOK, { tool_name: 'Bash', tool_input: { command }, cwd, session_id: 't' }, { env });

// Um repo: main publicado, feature branch feat/x e um worktree para feat/y.
const fixture = () => {
  const { root, repo } = makeRepo();
  git(repo, 'switch', '-q', '-c', 'feat/x');
  commit(repo, 'x.txt');
  git(repo, 'switch', '-q', 'main');
  const wt = path.join(root, 'repo-wt-y');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/y', wt, 'origin/main');
  return { root, repo, wt };
};

test('git push', { skip }, async (t) => {
  const { repo, wt } = fixture();
  const cases = [
    ['git push origin main', repo, 'deny'],
    ['git push origin HEAD:main', wt, 'deny'],
    ['git push origin feat/y:refs/heads/main', wt, 'deny'],
    ['git push', repo, 'deny'],
    ['git push origin', repo, 'deny'],
    ['git push --all origin', wt, 'deny'],
    ['git push origin --delete main', wt, 'deny'],
    ['git push origin +main', wt, 'deny'],
    ['git -C ../repo push origin main', wt, 'deny'],
    ['git push origin feat/main-menu', wt, 'allow'],
    ['git push -u origin feat/y', wt, 'allow'],
    ['git push origin v1.2.3', wt, 'allow'],
    ['git push --tags', repo, 'allow'],
    ['git commit -m "git push origin main"', repo, 'allow'],
    ["git commit -m \"$(cat <<'EOF'\nfix: x\n\ngit push origin main\nEOF\n)\"", repo, 'allow'],
    ['echo done; git status', repo, 'allow'],
    ['git push origin main 2>&1', repo, 'deny'],
    ['git push origin feat/y 2>&1 | tail -3', wt, 'allow'],
    // `:` empurra as branches de mesmo nome dos dois lados (main incluso); o wildcard também.
    ['git push origin :', wt, 'deny'],
    ['git push origin +:', wt, 'deny'],
    ["git push origin 'refs/heads/*:refs/heads/*'", wt, 'deny'],
    ['git push origin refs/heads/*:refs/heads/*', wt, 'deny'],
    ['git push origin refs/heads/feat/*:refs/heads/feat/*', wt, 'allow'],
    // --dry-run não muda o remote.
    ['git push --dry-run origin HEAD:main', wt, 'allow'],
    ['git push -n origin main', repo, 'allow'],
  ];
  for (const [command, cwd, expected] of cases) {
    await t.test(`${expected}: ${command.split('\n')[0]}`, () => {
      const r = bash(command, cwd);
      assert.equal(r.status, 0);
      assert.equal(decisionOf(r), expected);
    });
  }
});

test('git push without refspec follows @{push} or the upstream', { skip }, async (t) => {
  const { root, repo, wt } = fixture();
  // git.md §4: `--no-track` deixa a branch nova sem upstream até o `push -u`.
  const free = path.join(root, 'repo-wt-z');
  git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 'feat/z', free, 'origin/main');
  const cases = [
    // feat/y foi criada de origin/main sem --no-track: o upstream é origin/main.
    ['git push', wt, {}, 'deny'],
    ['git push origin', wt, {}, 'deny'],
    ['git -c push.default=upstream push', wt, {}, 'deny'],
    ['git push', free, {}, 'allow'],
    ['git push --tags', wt, {}, 'allow'],
  ];
  for (const [command, cwd, , expected] of cases) {
    await t.test(`${expected}: ${command} in ${path.basename(cwd)}`, () => assert.equal(decisionOf(bash(command, cwd)), expected));
  }
  await t.test('push.default=upstream in the repo config denies', () => {
    git(wt, 'config', 'push.default', 'upstream');
    const r = bash('git push', wt);
    assert.equal(decisionOf(r), 'deny');
    assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /origin\/main/);
  });
  await t.test('push.default=current pushes to the same name: allow', () => {
    git(wt, 'config', 'push.default', 'current');
    assert.equal(decisionOf(bash('git push', wt)), 'allow');
  });
  await t.test('after push -u the upstream is the feature branch: allow', () => {
    git(free, 'push', '-q', '-u', 'origin', 'feat/z');
    assert.equal(decisionOf(bash('git push', free)), 'allow');
  });
});

test('a named remote never fetched is protected when another remote has the trunk', { skip }, async (t) => {
  const { root, repo, wt } = fixture();
  git(root, 'init', '-q', '--bare', '-b', 'main', path.join(root, 'upstream.git'));
  git(repo, 'remote', 'add', 'upstream', path.join(root, 'upstream.git'));
  await t.test('git push upstream main -> deny', () => assert.equal(decisionOf(bash('git push upstream main', repo)), 'deny'));
  await t.test('git push upstream HEAD:master -> deny', () => assert.equal(decisionOf(bash('git push upstream HEAD:master', wt)), 'deny'));
  await t.test('git push upstream feat/y -> allow', () => assert.equal(decisionOf(bash('git push upstream feat/y', wt)), 'allow'));
});

test('shell forms that hide the push are still read', { skip }, async (t) => {
  const { repo } = fixture();
  const cases = [
    ['Bash', 'git push \\\n  origin main'],
    ['Bash', `(cd ${repo} && git push origin main)`],
    ['Bash', '(git push origin main)'],
    ['Bash', 'rtk git push origin main'],
    ['Bash', 'rtk proxy git push origin main'],
    ['Bash', 'timeout 60 git push origin main'],
    ['Bash', 'nohup git push origin main'],
    ['PowerShell', 'git push origin `\n main'],
  ];
  for (const [tool, command] of cases) {
    await t.test(`${tool}: ${command.replace(/\n/g, '⏎')}`, () => {
      const r = runHook(HOOK, { tool_name: tool, tool_input: { command }, cwd: repo, session_id: 't' });
      assert.equal(decisionOf(r), 'deny');
    });
  }
});

test('deny reason points to the doctrine and the right command', { skip }, () => {
  const { repo } = fixture();
  const r = bash('git push origin main', repo);
  const reason = r.json.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /git\.md/);
  assert.match(reason, /gh pr merge <n> --squash/);
});

test('git merge and pull with main checked out', { skip }, async (t) => {
  const { repo, wt } = fixture();
  const cases = [
    ['git merge feat/x', repo, 'deny'],
    ['cd ../repo && git merge feat/x', wt, 'deny'],
    ['git merge --no-ff -m "chore(integ): merge feat/x" feat/x', repo, 'deny'],
    ['git pull origin feat/x', repo, 'deny'],
    ['git merge --ff-only origin/main', repo, 'allow'],
    ['git merge @{u}', repo, 'allow'],
    ['git merge --abort', repo, 'allow'],
    ['git pull', repo, 'allow'],
    ['git pull --rebase origin main', repo, 'allow'],
    ['git merge feat/x', wt, 'allow'],
    ['git merge --ff-only origin/main 2>&1', repo, 'allow'],
    ['git pull origin main 2>&1 | tail -5', repo, 'allow'],
    ['git pull > /dev/null', repo, 'allow'],
    ['git merge feat/x 2>&1', repo, 'deny'],
  ];
  for (const [command, cwd, expected] of cases) {
    await t.test(`${expected}: ${command} in ${path.basename(cwd)}`, () => {
      const r = bash(command, cwd);
      assert.equal(r.status, 0);
      assert.equal(decisionOf(r), expected);
    });
  }
});

test('repos where there is nothing to protect are allowed', { skip }, async (t) => {
  await t.test('repo without origin', () => {
    const { repo } = makeRepo({ withOrigin: false });
    assert.equal(decisionOf(bash('git push origin main', repo)), 'allow');
  });
  await t.test('first push to an empty remote (no origin/main yet)', () => {
    const { repo } = makeRepo({ pushMain: false });
    assert.equal(decisionOf(bash('git push -u origin main', repo)), 'allow');
  });
  await t.test('HEAD without commits', () => {
    const root = makeTmp();
    git(root, 'init', '-q', '-b', 'main');
    assert.equal(decisionOf(bash('git push origin main', root)), 'allow');
  });
  await t.test('detached HEAD merge', () => {
    const { repo } = fixture();
    git(repo, 'switch', '-q', '--detach', 'HEAD');
    assert.equal(decisionOf(bash('git merge feat/x', repo)), 'allow');
  });
  await t.test('not a git repository', () => {
    assert.equal(decisionOf(bash('git push origin main', makeTmp())), 'allow');
  });
});

test('gh pr merge reads gh pr checks', { skip }, async (t) => {
  const { root, repo } = fixture();
  const bin = makeFakeGh(root);
  const log = path.join(root, 'gh.log');
  const withGh = (mode) => ({ PATH: `${bin}:${process.env.PATH}`, FAKE_GH_MODE: mode, FAKE_GH_LOG: log });
  const cases = [
    ['fail', 'deny'],
    ['cancel', 'deny'],
    ['pending', 'deny'],
    ['pass', 'allow'],
  ];
  for (const [mode, expected] of cases) {
    await t.test(`${mode} -> ${expected}`, () => {
      const r = bash('gh pr merge 12 --squash', repo, withGh(mode));
      assert.equal(r.status, 0);
      assert.equal(decisionOf(r), expected);
      if (expected === 'deny') assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /build/);
    });
  }
  // Consulta que respondeu sem check verde não é prova de CI: nega. Erro técnico libera (fail-open).
  for (const [mode, expected] of [['nojson', 'deny'], ['empty', 'deny'], ['skiponly', 'deny'], ['neterr', 'allow']]) {
    await t.test(`${mode} -> ${expected}`, () => {
      const r = bash('gh pr merge 12 --squash', repo, withGh(mode));
      assert.equal(decisionOf(r), expected);
      if (expected === 'deny') assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /CI ainda não reportou/);
    });
  }
  // Sem proteção de branch (Free privado) o GitHub não espera check pending: --auto mergearia na hora.
  for (const [mode, expected] of [['pending', 'deny'], ['fail', 'deny'], ['cancel', 'deny'], ['pass', 'allow']]) {
    await t.test(`--auto with ${mode} -> ${expected}`, () => {
      assert.equal(decisionOf(bash('gh pr merge 12 --auto --squash', repo, withGh(mode))), expected);
    });
  }
  await t.test('--disable-auto is not a merge', () => {
    assert.equal(decisionOf(bash('gh pr merge 12 --disable-auto', repo, withGh('fail'))), 'allow');
  });
  await t.test('rtk gh pr merge is read like gh pr merge', () => {
    assert.equal(decisionOf(bash('rtk gh pr merge 12 --squash', repo, withGh('fail'))), 'deny');
  });
  await t.test('asks gh for the same PR and repo', () => {
    fs.writeFileSync(log, '');
    bash('gh pr merge 12 --squash -R acme/app', repo, withGh('pass'));
    assert.match(fs.readFileSync(log, 'utf8'), /pr checks 12 --repo acme\/app --json name,bucket/);
  });
  await t.test('redirected merge without a PR number still reads the checks', () => {
    const r = bash('gh pr merge --squash 2>&1', repo, withGh('fail'));
    assert.equal(decisionOf(r), 'deny');
  });
  await t.test('gh missing -> allow', () => {
    const r = bash('gh pr merge 12 --squash', repo, { PATH: makeGitOnlyPath(root) });
    assert.equal(r.status, 0);
    assert.equal(decisionOf(r), 'allow');
  });
  await t.test('gh pr view is not a merge', () => {
    assert.equal(decisionOf(bash('gh pr view 12', repo, withGh('fail'))), 'allow');
  });
});

test('fails open', { skip }, async (t) => {
  await t.test('invalid stdin', () => {
    const r = runHook(HOOK, 'not json');
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });
  await t.test('missing tool_input', () => {
    const r = runHook(HOOK, { tool_name: 'Bash' });
    assert.equal(r.status, 0);
    assert.equal(decisionOf(r), 'allow');
  });
});
