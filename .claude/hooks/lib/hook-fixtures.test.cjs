// node --test .claude/hooks/lib/hook-fixtures.test.cjs
// Silêncio só vale como "allow" quando o hook terminou de fato: exit 0, sem erro de
// spawn, sem timeout e com stdout vazio ou JSON válido.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeTmp, runHook, decisionOf } = require('./hook-fixtures.cjs');

const hookFile = (body) => {
  const file = path.join(makeTmp(), 'hook.cjs');
  fs.writeFileSync(file, body);
  return file;
};

test('a silent hook that exits 0 is allow', () => {
  assert.equal(decisionOf(runHook(hookFile('process.exit(0);'), {})), 'allow');
});

test('a deny is read from the JSON output', () => {
  const body = `process.stdout.write(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny' } }));`;
  assert.equal(decisionOf(runHook(hookFile(body), {})), 'deny');
});

test('a hook that crashed is not read as allow', () => {
  assert.throws(() => decisionOf(runHook(hookFile('throw new Error("boom");'), {})), /exit/);
});

test('a hook that exits non-zero without output is not read as allow', () => {
  assert.throws(() => decisionOf(runHook(hookFile('process.exit(2);'), {})), /exit 2/);
});

test('a hook with invalid JSON on stdout is not read as allow', () => {
  assert.throws(() => decisionOf(runHook(hookFile('process.stdout.write("{oops");'), {})), /JSON/);
});

test('a hook that timed out is not read as allow', () => {
  const r = runHook(hookFile('setTimeout(() => {}, 5000);'), {}, { timeout: 200 });
  assert.throws(() => decisionOf(r), /timeout|ETIMEDOUT|SIGTERM/i);
});

test('a hook that could not be spawned is not read as allow', () => {
  assert.throws(() => decisionOf({ error: new Error('spawn ENOENT'), status: null, stdout: '', json: null }), /ENOENT/);
});
