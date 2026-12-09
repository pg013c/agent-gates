import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp, isTestPath, parsePlan, parseSpec } from '../plugins/agent-gates/bin/gates.mjs';

const GATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../plugins/agent-gates/bin/gates.mjs');

function run(cwd, args, input) {
  const r = spawnSync(process.execPath, [GATES, ...args], {
    cwd,
    encoding: 'utf8',
    input,
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
  });
  return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout };
}

function sh(cwd, cmd) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd}\n${r.stderr}`);
  return r.stdout.trim();
}

const SPEC = `---
status: approved
---
# Discount
- **AC-1:** 10% discount from $100
- **AC-2:** no discount below $100
`;

const PLAN = `| Step | AC | Test |
|---|---|---|
| 1 | AC-1 | \`discount 10% from $100\` |
| 2 | AC-2 | \`no discount below $100\` |
`;

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-test-'));
  sh(dir, 'git init -q && git config user.email t@t && git config user.name t && git config commit.gpgsign false');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.mkdirSync(path.join(dir, 'docs/features/discount'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/features/discount/spec.md'), SPEC);
  fs.writeFileSync(path.join(dir, 'docs/features/discount/plan.md'), PLAN);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => 0;\n');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module","scripts":{"test":"node --test"}}\n');
  assert.equal(run(dir, ['init']).code, 0);
  fs.writeFileSync(
    path.join(dir, 'test/base.test.js'),
    "import { test } from 'node:test';\ntest('ok', () => {});\n",
  );
  sh(dir, 'git add -A && git commit -q -m init');
  return dir;
}

const FAILING_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discount } from '../src/price.js';
test('discount 10% from $100', () => assert.equal(discount(100), 10));
`;

test('globs match test paths', () => {
  assert.ok(isTestPath('src/a.test.ts', ['**/*.test.*']));
  assert.ok(isTestPath('a.test.ts', ['**/*.test.*']));
  assert.ok(isTestPath('test/x/y.js', ['test/**']));
  assert.ok(!isTestPath('src/test.ts', ['**/*.test.*', 'test/**']));
  assert.equal(globToRegExp('src/*.js').test('src/a/b.js'), false);
});

test('spec and plan parsing', () => {
  assert.deepEqual(parseSpec(SPEC), { status: 'approved', criteria: ['AC-1', 'AC-2'] });
  assert.deepEqual(parsePlan(PLAN), [
    { step: 1, criteria: ['AC-1'], test: 'discount 10% from $100' },
    { step: 2, criteria: ['AC-2'], test: 'no discount below $100' },
  ]);
});

test('spec gate needs human approval', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'docs/features/discount/spec.md'), SPEC.replace('approved', 'draft'));
  const r = run(dir, ['check-spec', 'discount']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Only a human/);
});

test('plan gate finds a criterion without a test', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'docs/features/discount/plan.md'), PLAN.split('\n').slice(0, 3).join('\n'));
  const r = run(dir, ['check-plan', 'discount']);
  assert.equal(r.code, 1);
  assert.match(r.out, /AC-2 has no step/);
});

test('red refuses without test changes and with passing tests', () => {
  const dir = project();
  assert.match(run(dir, ['red', 'discount', '1']).out, /no test file/);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), "import { test } from 'node:test';\ntest('x', () => {});\n");
  const named = run(dir, ['red', 'discount', '1']);
  assert.equal(named.code, 1);
  assert.match(named.out, /no test named `discount 10% from \$100`/);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), "import { test } from 'node:test';\ntest('discount 10% from $100', () => {});\n");
  const r = run(dir, ['red', 'discount', '1']);
  assert.equal(r.code, 1);
  assert.match(r.out, /tests pass before any code/);
});

test('full cycle: red, guard, stop, green, evidence, verify', () => {
  const dir = project();
  assert.match(run(dir, ['next', 'discount']).out, /Next: step 1 /);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  // Without a step number, red takes the next step of the plan.
  const r = run(dir, ['red', 'discount']);
  assert.equal(r.code, 0, r.out);
  assert.match(sh(dir, 'git log -1 --format=%B'), /Gates: red discount#1/);

  const edit = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'test/price.test.js') } });
  assert.equal(run(dir, ['hook', 'guard'], edit).code, 2);
  const codeEdit = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(dir, 'src/price.js') } });
  assert.equal(run(dir, ['hook', 'guard'], codeEdit).code, 0);
  const bash = JSON.stringify({ tool_name: 'Bash', tool_input: { command: "sed -i '' 's/10/0/' test/price.test.js" } });
  assert.equal(run(dir, ['hook', 'guard'], bash).code, 2);
  const readOnly = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat test/price.test.js' } });
  assert.equal(run(dir, ['hook', 'guard'], readOnly).code, 0);

  // Right after the red commit, with nothing changed, the agent may stop: green has not started.
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');
  // Once work on the code has started and the tests still fail, it may not.
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = () => 0;\n');
  const stop = run(dir, ['hook', 'stop'], '{}');
  assert.equal(JSON.parse(stop.stdout).decision, 'block');

  assert.match(run(dir, ['green']).out, /tests still fail/);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => (v >= 100 ? v * 0.1 : 0);\n');
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');
  const g = run(dir, ['green']);
  assert.equal(g.code, 0, g.out);
  assert.match(run(dir, ['next', 'discount']).out, /Next: step 2 /);

  const all = run(dir, ['evidence']);
  assert.match(all.out, /## discount/);
  assert.equal(all.code, 1);
  const ev = run(dir, ['evidence', 'discount']);
  assert.match(ev.out, /\| AC-1 \| 1 .*✅ proven/);
  assert.match(ev.out, /\| AC-2 \| 2 .*❌ no red commit/);
  assert.equal(ev.code, 1);

  const partial = run(dir, ['verify']);
  assert.equal(partial.code, 1, partial.out);
  assert.match(partial.out, /discount: AC-2 has no evidence/);

  fs.writeFileSync(
    path.join(dir, 'test/price2.test.js'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { discount } from '../src/price.js';\n" +
      "test('no discount below $100', () => assert.equal(discount(99), -1));\n",
  );
  assert.equal(run(dir, ['red', 'discount', '2']).code, 0);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => (v >= 100 ? v * 0.1 : -1);\n');
  assert.equal(run(dir, ['green']).code, 0);

  const v = run(dir, ['verify']);
  assert.equal(v.code, 0, v.out);
  assert.match(v.out, /VERIFY ok: 2 red\/green pair/);
});

test('guard blocks redirects into a locked test, not stderr redirects', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  assert.equal(run(dir, ['red', 'discount', '1']).code, 0);
  const bash = (command) => run(dir, ['hook', 'guard'], JSON.stringify({ tool_name: 'Bash', tool_input: { command } })).code;
  assert.equal(bash('node --test test/price.test.js 2>&1 | tail -20'), 0);
  assert.equal(bash('node --test test/price.test.js > /tmp/out.txt'), 0);
  assert.equal(bash('echo "" > test/price.test.js'), 2);
  assert.equal(bash('cat x >> test/price.test.js'), 2);
  assert.equal(bash('rm test/price.test.js'), 2);
});

test('green refuses when a test was changed after red', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  assert.equal(run(dir, ['red', 'discount', '1']).code, 0);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST.replace('10)', '0)'));
  const r = run(dir, ['green']);
  assert.equal(r.code, 1);
  assert.match(r.out, /test files changed/);
});

test('verify catches a red commit whose tests passed', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), "import { test } from 'node:test';\ntest('x', () => {});\n");
  sh(dir, 'git add -A && git commit -q -m "fake red" -m "Gates: red discount#1"');
  sh(dir, 'git commit -q --allow-empty -m "fake green" -m "Gates: green discount#1"');
  const r = run(dir, ['verify']);
  assert.equal(r.code, 1);
  assert.match(r.out, /red proves nothing/);
});

test('stop hook gives up after three blocks', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/base.test.js'), "import { test } from 'node:test';\ntest('x', () => { throw new Error('boom'); });\n");
  for (let i = 1; i <= 3; i++) assert.equal(JSON.parse(run(dir, ['hook', 'stop'], '{}').stdout).decision, 'block');
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');
  // The next stop starts a fresh count instead of staying disabled for good.
  assert.equal(JSON.parse(run(dir, ['hook', 'stop'], '{}').stdout).decision, 'block');
});

test('gate log: a checklist of every gate decision in .gates/log.md', () => {
  const dir = project();
  const log = () => fs.readFileSync(path.join(dir, '.gates/log.md'), 'utf8');
  assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^\.gates\/log\.md$/m);

  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  assert.equal(run(dir, ['red', 'discount', '1']).code, 0);
  // The log is ignored by git: it is not in the red commit and the tree stays clean for the red pause.
  assert.doesNotMatch(sh(dir, 'git show --name-only --format= HEAD'), /log\.md/);
  assert.equal(sh(dir, 'git status --porcelain'), '');
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');

  const edit = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'test/price.test.js') } });
  assert.equal(run(dir, ['hook', 'guard'], edit).code, 2);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = () => 0;\n');
  run(dir, ['hook', 'stop'], '{}');
  assert.equal(run(dir, ['green']).code, 1);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => (v >= 100 ? v * 0.1 : 0);\n');
  assert.equal(run(dir, ['green']).code, 0);
  run(dir, ['evidence', 'discount']);

  const lines = log().split('\n');
  const checks = lines.filter((l) => l.startsWith('- '));
  assert.ok(lines.includes('## discount'), log());
  assert.match(checks[0], /^- ✅ \*\*SPEC · Spec check\*\*: status approved, 2 acceptance criteria\.$/);
  assert.match(checks[1], /^- ✅ \*\*PLAN · Plan check\*\*: /);
  assert.match(checks[2], /^- ✅ \*\*RED · Failing test first\*\* \(step 1\): `discount 10% from \$100` exists and fails; commit [0-9a-f]+/);
  assert.match(checks[3], /^- ✅ \*\*STOP · No stopping on red\*\* \(step 1\): pause right after the red commit/);
  assert.match(checks[4], /^- ⛔ \*\*LOCK · Test files locked\*\* \(step 1\): edit of test\/price\.test\.js refused/);
  assert.match(checks[5], /^- ⛔ \*\*STOP · No stopping on red\*\* \(step 1\): the tests fail, the agent was sent back \(attempt 1\/3\)\.$/);
  assert.match(checks[6], /^- ⛔ \*\*GREEN · Code passes the tests\*\* \(step 1\): the tests still fail\.$/);
  assert.match(checks[7], /^- ✅ \*\*GREEN · Code passes the tests\*\* \(step 1\): the tests pass and are untouched since [0-9a-f]+; commit [0-9a-f]+\.$/);
  assert.match(log(), /- ⛔ \*\*EVIDENCE · Evidence table\*\*: 1 of 2 criteria have evidence\./);

  // gates log prints it; next and status do not add lines.
  const before = log();
  run(dir, ['next', 'discount']);
  run(dir, ['status']);
  assert.equal(log(), before);
  assert.equal(run(dir, ['log']).stdout.trim(), before.trim());
});

test('gate log stays off when git does not ignore it', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, '.gitignore'), '.gates/state.json\n');
  sh(dir, 'git add -A && git commit -q -m "no log in gitignore"');
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  assert.equal(run(dir, ['red', 'discount', '1']).code, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.gates/log.md')));
  assert.match(run(dir, ['log']).out, /add \.gates\/log\.md to \.gitignore/);
});

test('gate log skips a line identical to the one before it', () => {
  const dir = project();
  run(dir, ['check-spec', 'discount']);
  run(dir, ['check-plan', 'discount']); // runs the spec check again
  const checks = fs.readFileSync(path.join(dir, '.gates/log.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
  assert.equal(checks.length, 2, checks.join('\n'));
  assert.match(checks[0], /SPEC/);
  assert.match(checks[1], /PLAN/);
  // The same check after another one is logged again: the chain before every red stays visible.
  run(dir, ['check-spec', 'discount']);
  assert.equal(fs.readFileSync(path.join(dir, '.gates/log.md'), 'utf8').split('\n').filter((l) => l.startsWith('- ')).length, 3);
});
