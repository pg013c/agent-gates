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
# Rabat
- **AC-1:** 10% rabatu od 100 zł
- **AC-2:** brak rabatu poniżej 100 zł
`;

const PLAN = `| Krok | AC | Test |
|---|---|---|
| 1 | AC-1 | \`rabat 10% od 100 zł\` |
| 2 | AC-2 | \`brak rabatu poniżej 100 zł\` |
`;

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-test-'));
  sh(dir, 'git init -q && git config user.email t@t && git config user.name t && git config commit.gpgsign false');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.mkdirSync(path.join(dir, 'docs/features/rabat'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/features/rabat/spec.md'), SPEC);
  fs.writeFileSync(path.join(dir, 'docs/features/rabat/plan.md'), PLAN);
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
test('rabat 10% od 100 zł', () => assert.equal(discount(100), 10));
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
    { step: 1, criteria: ['AC-1'], test: 'rabat 10% od 100 zł' },
    { step: 2, criteria: ['AC-2'], test: 'brak rabatu poniżej 100 zł' },
  ]);
});

test('spec gate needs human approval', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'docs/features/rabat/spec.md'), SPEC.replace('approved', 'draft'));
  const r = run(dir, ['check-spec', 'rabat']);
  assert.equal(r.code, 1);
  assert.match(r.out, /tylko człowiek/);
});

test('plan gate finds a criterion without a test', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'docs/features/rabat/plan.md'), PLAN.split('\n').slice(0, 3).join('\n'));
  const r = run(dir, ['check-plan', 'rabat']);
  assert.equal(r.code, 1);
  assert.match(r.out, /AC-2 nie ma kroku/);
});

test('red refuses without test changes and with passing tests', () => {
  const dir = project();
  assert.match(run(dir, ['red', 'rabat', '1']).out, /nie ma żadnego pliku testów/);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), "import { test } from 'node:test';\ntest('x', () => {});\n");
  const r = run(dir, ['red', 'rabat', '1']);
  assert.equal(r.code, 1);
  assert.match(r.out, /testy przechodzą, zanim powstał kod/);
});

test('full cycle: red, guard, stop, green, evidence, verify', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  const r = run(dir, ['red', 'rabat', '1']);
  assert.equal(r.code, 0, r.out);
  assert.match(sh(dir, 'git log -1 --format=%B'), /Gates: red rabat#1/);

  const edit = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'test/price.test.js') } });
  assert.equal(run(dir, ['hook', 'guard'], edit).code, 2);
  const codeEdit = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(dir, 'src/price.js') } });
  assert.equal(run(dir, ['hook', 'guard'], codeEdit).code, 0);
  const bash = JSON.stringify({ tool_name: 'Bash', tool_input: { command: "sed -i '' 's/10/0/' test/price.test.js" } });
  assert.equal(run(dir, ['hook', 'guard'], bash).code, 2);
  const readOnly = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat test/price.test.js' } });
  assert.equal(run(dir, ['hook', 'guard'], readOnly).code, 0);

  const stop = run(dir, ['hook', 'stop'], '{}');
  assert.equal(JSON.parse(stop.stdout).decision, 'block');

  assert.match(run(dir, ['green']).out, /testy nadal padają/);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => (v >= 100 ? v * 0.1 : 0);\n');
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');
  const g = run(dir, ['green']);
  assert.equal(g.code, 0, g.out);

  const ev = run(dir, ['evidence', 'rabat']);
  assert.match(ev.out, /\| AC-1 \| 1 .*✅ dowód/);
  assert.match(ev.out, /\| AC-2 \| 2 .*❌ brak commita red/);
  assert.equal(ev.code, 1);

  const partial = run(dir, ['verify']);
  assert.equal(partial.code, 1, partial.out);
  assert.match(partial.out, /rabat: AC-2 nie ma dowodu/);

  fs.writeFileSync(
    path.join(dir, 'test/price2.test.js'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { discount } from '../src/price.js';\n" +
      "test('brak rabatu poniżej 100 zł', () => assert.equal(discount(99), -1));\n",
  );
  assert.equal(run(dir, ['red', 'rabat', '2']).code, 0);
  fs.writeFileSync(path.join(dir, 'src/price.js'), 'export const discount = (v) => (v >= 100 ? v * 0.1 : -1);\n');
  assert.equal(run(dir, ['green']).code, 0);

  const v = run(dir, ['verify']);
  assert.equal(v.code, 0, v.out);
  assert.match(v.out, /VERIFY ok: 2 par/);
});

test('guard blocks redirects into a locked test, not stderr redirects', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST);
  assert.equal(run(dir, ['red', 'rabat', '1']).code, 0);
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
  assert.equal(run(dir, ['red', 'rabat', '1']).code, 0);
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), FAILING_TEST.replace('10)', '0)'));
  const r = run(dir, ['green']);
  assert.equal(r.code, 1);
  assert.match(r.out, /zmieniły się pliki testów/);
});

test('verify catches a red commit whose tests passed', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/price.test.js'), "import { test } from 'node:test';\ntest('x', () => {});\n");
  sh(dir, 'git add -A && git commit -q -m "fake red" -m "Gates: red rabat#1"');
  sh(dir, 'git commit -q --allow-empty -m "fake green" -m "Gates: green rabat#1"');
  const r = run(dir, ['verify']);
  assert.equal(r.code, 1);
  assert.match(r.out, /red niczego nie dowodzi/);
});

test('stop hook gives up after three blocks', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'test/base.test.js'), "import { test } from 'node:test';\ntest('x', () => { throw new Error('boom'); });\n");
  for (let i = 1; i <= 3; i++) assert.equal(JSON.parse(run(dir, ['hook', 'stop'], '{}').stdout).decision, 'block');
  assert.equal(run(dir, ['hook', 'stop'], '{}').stdout, '');
  // The next stop starts a fresh count instead of staying disabled for good.
  assert.equal(JSON.parse(run(dir, ['hook', 'stop'], '{}').stdout).decision, 'block');
});
