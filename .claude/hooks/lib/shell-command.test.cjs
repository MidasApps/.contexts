// node --test .claude/hooks/lib/shell-command.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { commandsFor } = require('./shell-command.cjs');

const gitCalls = (cmd, opts) => commandsFor('git', cmd, '/tmp', opts).map((c) => [c.sub, ...c.args].join(' '));

test('joins bash line continuations before splitting', () => {
  assert.deepEqual(gitCalls('git push \\\n  origin main'), ['push origin main']);
  assert.deepEqual(gitCalls('git push \\\r\n origin \\\n main'), ['push origin main']);
});

test('joins PowerShell backtick continuations only for PowerShell', () => {
  assert.deepEqual(gitCalls('git push origin `\n main', { powershell: true }), ['push origin main']);
  // Em Bash a crase abre substituição de comando: a linha de dentro continua sendo um comando.
  assert.deepEqual(gitCalls('echo `\ngit push origin main\n`'), ['push origin main']);
});

test('strips subshell parentheses around the command', () => {
  assert.deepEqual(gitCalls('(git push origin main)'), ['push origin main']);
  assert.deepEqual(gitCalls('(cd repo && git push origin main)'), ['push origin main']);
  assert.deepEqual(gitCalls('{ git push origin main; }'), ['push origin main']);
});

test('keeps reflog and upstream shorthands intact', () => {
  assert.deepEqual(gitCalls('git merge @{u}'), ['merge @{u}']);
  assert.deepEqual(gitCalls('(git merge @{upstream})'), ['merge @{upstream}']);
});

test('skips wrapper prefixes that do not change the program', async (t) => {
  const cases = [
    'rtk git push origin main',
    'rtk proxy git push origin main',
    'nohup git push origin main',
    'nice git push origin main',
    'nice -n 10 git push origin main',
    'env FOO=1 git push origin main',
    'env -i FOO=1 git push origin main',
    'timeout 60 git push origin main',
    'timeout -k 5 60s git push origin main',
    'timeout --signal=KILL 1m git push origin main',
    'FOO=1 rtk proxy timeout 30 git push origin main',
  ];
  for (const cmd of cases) {
    await t.test(cmd, () => assert.deepEqual(gitCalls(cmd), ['push origin main']));
  }
});

test('gh behind wrappers is found too', () => {
  const calls = commandsFor('gh', 'rtk gh pr merge 12 --squash', '/tmp');
  assert.deepEqual(calls.map((c) => [c.sub, ...c.args]), [['pr', 'merge', '12', '--squash']]);
});

test('text in quotes and heredocs is still not a command', () => {
  assert.deepEqual(gitCalls('echo "git push origin main"'), []);
  assert.deepEqual(gitCalls("cat <<'EOF'\nline \\\ngit push origin main\nEOF\n"), []);
});
