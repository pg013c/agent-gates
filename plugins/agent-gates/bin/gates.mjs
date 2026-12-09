#!/usr/bin/env node
// agent-gates: deterministic quality gates for coding agents.
// The agent writes code and tests; this script decides whether the work may move on.
// No dependencies: Node 18+ and git.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STATE_FILE = '.gates/state.json';
const CONFIG_FILE = '.gates/config.json';
const LOG_FILE = '.gates/log.md';
const MAX_STOP_BLOCKS = 3;
const DEFAULT_CONFIG = {
  testCommand: 'npm test',
  testPaths: ['**/*.test.*', '**/*.spec.*', 'test/**', 'tests/**', '__tests__/**'],
  featuresDir: 'docs/features',
};

class GateError extends Error {}

// ---------- helpers ----------

function git(args, opts = {}) {
  const r = spawnSync('git', args, { encoding: 'utf8', cwd: opts.cwd ?? root() });
  if (r.status !== 0 && !opts.allowFail) {
    throw new GateError(`git ${args.join(' ')} failed:\n${r.stderr.trim()}`);
  }
  return r.stdout.trim();
}

let rootCache;
function root() {
  if (rootCache) return rootCache;
  const base = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', cwd: base });
  rootCache = r.status === 0 ? r.stdout.trim() : base;
  return rootCache;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function config() {
  const file = path.join(root(), CONFIG_FILE);
  if (!fs.existsSync(file)) return null;
  return { ...DEFAULT_CONFIG, ...readJson(file, {}) };
}

function requireConfig() {
  const cfg = config();
  if (!cfg) throw new GateError(`${CONFIG_FILE} not found. Run first: gates init`);
  return cfg;
}

function state() {
  return readJson(path.join(root(), STATE_FILE), {});
}

function saveState(s) {
  const file = path.join(root(), STATE_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
}

function clearState() {
  fs.rmSync(path.join(root(), STATE_FILE), { force: true });
}

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else {
          re += '.*';
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

export function isTestPath(rel, patterns) {
  const p = rel.split(path.sep).join('/');
  return patterns.some((g) => globToRegExp(g).test(p));
}

function runTests(cfg, cwd = root()) {
  const env = { ...process.env, CI: process.env.CI ?? '1' };
  delete env.NODE_TEST_CONTEXT; // a parent node --test run would swallow the child's result
  const r = spawnSync(cfg.testCommand, { shell: true, encoding: 'utf8', cwd, timeout: 10 * 60 * 1000, env });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { passed: r.status === 0, output: tail(output, 40) };
}

// Resolve symlinks (macOS /var -> /private/var) even for a file that does not exist yet.
function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.join(real(path.dirname(p)), path.basename(p));
  }
}

function tail(text, lines) {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

// The plan's test name must appear in a changed test file, also when the code escapes its quotes.
function containsTestName(file, name) {
  const full = path.join(root(), file);
  if (!fs.existsSync(full)) return false;
  const text = fs.readFileSync(full, 'utf8');
  return [name, name.replace(/'/g, "\\'"), name.replace(/"/g, '\\"')].some((n) => text.includes(n));
}

function changedFiles() {
  const tracked = git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

function featureDir(cfg, feature) {
  return path.join(root(), cfg.featuresDir, feature);
}

// ---------- gate log ----------
// Every gate decision becomes one line of a markdown checklist in .gates/log.md, grouped by feature.
// The log is written only when git ignores it: an untracked log would land in the red commit
// (`git add -A`) and a dirty tree would end the allowed pause right after red.

const GATE_NAMES = {
  SPEC: 'Spec check',
  PLAN: 'Plan check',
  RED: 'Failing test first',
  GREEN: 'Code passes the tests',
  LOCK: 'Test files locked',
  STOP: 'No stopping on red',
  EVIDENCE: 'Evidence table',
  VERIFY: 'CI re-check',
};

let logMuted = false;
let logIgnored;

function logEnabled() {
  if (logMuted || !config()) return false;
  if (logIgnored === undefined) {
    logIgnored = spawnSync('git', ['check-ignore', '-q', LOG_FILE], { cwd: root() }).status === 0;
  }
  return logIgnored;
}

// One sentence per decision: the first line of a gate message, without the "X gate closed:" prefix.
function sentence(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  let first = lines[0].replace(/^[A-Z]+ gate closed:\s*/, '');
  if (!first && lines[1]) first = lines.slice(1).filter((l) => l.startsWith('- ')).map((l) => l.slice(2)).join(' ');
  first = first.replace(/^- /, '');
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

function logGate(gate, ok, text, { feature, step } = {}) {
  if (!logEnabled()) return;
  try {
    const file = path.join(root(), LOG_FILE);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const heading = `## ${feature ?? 'project'}`;
    const lines = current.split('\n');
    const lastHeading = lines.filter((l) => l.startsWith('## ')).pop();
    const where = step !== undefined ? ` (step ${step})` : '';
    const line = `- ${ok ? '✅' : '⛔'} **${gate} · ${GATE_NAMES[gate]}**${where}: ${sentence(text)}`;
    // A gate that re-runs an earlier one (check-plan runs the spec check) would repeat its line.
    if (lastHeading === heading && lines.filter(Boolean).pop() === line) return;
    let out = '';
    if (!current) out += '# Gate log\n';
    if (lastHeading !== heading) out += `\n${heading}\n\n`;
    out += `${line}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, out);
  } catch {
    // The log is a convenience; a gate never fails because it could not be written.
  }
}

// Runs a gate, logs its decision and passes the result or the GateError on.
function gated(gate, ctx, fn, okText) {
  try {
    const result = fn();
    logGate(gate, true, typeof okText === 'function' ? okText(result) : okText, ctx);
    return result;
  } catch (e) {
    if (e instanceof GateError) logGate(gate, false, e.message, ctx);
    throw e;
  }
}

function showLog() {
  const file = path.join(root(), LOG_FILE);
  if (!logEnabled()) {
    console.log(`The gate log is off: add ${LOG_FILE} to .gitignore (gates init does it).`);
    return;
  }
  if (!fs.existsSync(file)) console.log('The gate log is empty.');
  else console.log(fs.readFileSync(file, 'utf8').trimEnd());
}

// ---------- spec and plan ----------

export function parseSpec(text) {
  const status = /^status:\s*(\S+)/m.exec(text)?.[1] ?? 'draft';
  const criteria = [...text.matchAll(/\b(AC-\d+)\b/g)].map((m) => m[1]);
  return { status, criteria: [...new Set(criteria)] };
}

export function parsePlan(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 5) continue;
    const step = Number(cells[1]);
    if (!Number.isInteger(step) || step < 1) continue;
    const criteria = [...cells[2].matchAll(/AC-\d+/g)].map((m) => m[0]);
    const test = /`([^`]+)`/.exec(cells[3])?.[1] ?? '';
    rows.push({ step, criteria, test });
  }
  return rows;
}

function readSpec(cfg, feature) {
  const file = path.join(featureDir(cfg, feature), 'spec.md');
  if (!fs.existsSync(file)) throw new GateError(`Spec not found: ${path.relative(root(), file)}`);
  return parseSpec(fs.readFileSync(file, 'utf8'));
}

function readPlan(cfg, feature) {
  const file = path.join(featureDir(cfg, feature), 'plan.md');
  if (!fs.existsSync(file)) throw new GateError(`Plan not found: ${path.relative(root(), file)}`);
  return parsePlan(fs.readFileSync(file, 'utf8'));
}

function checkSpec(feature) {
  return gated('SPEC', { feature }, () => checkSpecRaw(feature), (spec) => `status approved, ${spec.criteria.length} acceptance criteria.`);
}

function checkSpecRaw(feature) {
  const cfg = requireConfig();
  const spec = readSpec(cfg, feature);
  const problems = [];
  if (spec.criteria.length === 0) problems.push('The spec has no AC-n criteria.');
  if (spec.status !== 'approved') {
    problems.push(`Spec status is "${spec.status}". Only a human may change it to "approved".`);
  }
  if (problems.length) throw new GateError(`SPEC gate closed:\n- ${problems.join('\n- ')}`);
  return spec;
}

function checkPlan(feature) {
  const spec = checkSpec(feature);
  return gated(
    'PLAN',
    { feature },
    () => checkPlanRaw(feature, spec),
    ({ rows }) => `${rows.length} step(s), every criterion has a step and a named test.`,
  );
}

function checkPlanRaw(feature, spec) {
  const cfg = requireConfig();
  const rows = readPlan(cfg, feature);
  const problems = [];
  if (rows.length === 0) problems.push('The plan table has no steps.');
  const covered = new Set(rows.flatMap((r) => r.criteria));
  for (const ac of spec.criteria) {
    if (!covered.has(ac)) problems.push(`${ac} has no step or test in the plan.`);
  }
  for (const r of rows) {
    if (!r.test) problems.push(`Step ${r.step} has no test name in \`backticks\`.`);
    if (r.criteria.length === 0) problems.push(`Step ${r.step} points to no AC.`);
    for (const ac of r.criteria) {
      if (!spec.criteria.includes(ac)) problems.push(`Step ${r.step} points to ${ac}, which is not in the spec.`);
    }
  }
  const steps = rows.map((r) => r.step);
  if (new Set(steps).size !== steps.length) problems.push('Step numbers in the plan repeat.');
  if (problems.length) throw new GateError(`PLAN gate closed:\n- ${problems.join('\n- ')}`);
  return { spec, rows };
}

// ---------- red / green ----------

function commit(message) {
  git(['add', '-A']);
  git(['commit', '--no-verify', '-q', '-m', message]);
  return git(['rev-parse', '--short', 'HEAD']);
}

// The first plan step that has no green commit yet, or undefined when every step is done.
function nextStep(cfg, feature, rows) {
  const found = pairs(trailers('HEAD'), cfg);
  return rows.find((r) => !found.get(`${feature}#${r.step}`)?.green);
}

function next(feature) {
  const cfg = requireConfig();
  logMuted = true;
  const { rows } = checkPlan(feature);
  const row = nextStep(cfg, feature, rows);
  if (!row) {
    console.log(`All ${rows.length} step(s) of ${feature} have a green commit. Next: /agent-gates:review ${feature}`);
    return;
  }
  console.log(`Next: step ${row.step} (${row.criteria.join(', ')}), test \`${row.test}\``);
}

function red(feature, stepArg) {
  const cfg = requireConfig();
  const { rows } = checkPlan(feature);
  if (stepArg === undefined) {
    const row = nextStep(cfg, feature, rows);
    if (!row) throw new GateError(`Every step of ${feature} already has a green commit.`);
    stepArg = String(row.step);
  }
  const step = Number(stepArg);
  const row = rows.find((r) => r.step === step);
  if (!row) throw new GateError(`The plan has no step ${stepArg}.`);
  return gated('RED', { feature, step }, () => redChecks(cfg, feature, step, row), (r) => r.logText);
}

function redChecks(cfg, feature, step, row) {
  const current = state();
  if (current.phase === 'green') {
    throw new GateError(`Green phase of ${current.feature}#${current.step} is in progress. First: gates green`);
  }

  const testFiles = changedFiles().filter((f) => isTestPath(f, cfg.testPaths));
  if (testFiles.length === 0) {
    throw new GateError('RED gate closed: no test file among the changes. Write the tests first.');
  }
  if (!testFiles.some((f) => containsTestName(f, row.test))) {
    throw new GateError(
      `RED gate closed: no test named \`${row.test}\` in the changed test files (${testFiles.join(', ')}).\n` +
        'Name the test exactly as in the plan, so the evidence table points to a test that exists.',
    );
  }

  const result = runTests(cfg);
  if (result.passed) {
    throw new GateError(
      'RED gate closed: the tests pass before any code was written.\n' +
        'A test that cannot fail proves nothing. Make the test check the new behaviour, ' +
        'or, if no failing test is possible, ask the human whether the criterion is needed at all.',
    );
  }

  const sha = commit(
    `test(${feature}): step ${step}, ${row.test} (red)\n\nRefs: ${row.criteria.join(', ')}\nGates: red ${feature}#${step}`,
  );
  saveState({ phase: 'green', feature, step, redCommit: sha, testFiles, stopBlocks: 0 });
  console.log(`RED ok: tests fail, commit ${sha}. Test files locked until the green phase ends:`);
  for (const f of testFiles) console.log(`  - ${f}`);
  console.log('\nLast lines of the test output:\n' + result.output);
  return { logText: `\`${row.test}\` exists and fails; commit ${sha}, test files locked: ${testFiles.join(', ')}.` };
}

function green() {
  const cfg = requireConfig();
  const s = state();
  if (s.phase !== 'green') throw new GateError('No green phase in progress. Start with: gates red <feature> <step>');
  return gated('GREEN', { feature: s.feature, step: s.step }, () => greenChecks(cfg, s), (r) => r.logText);
}

function greenChecks(cfg, s) {
  const touched = changedFiles().filter((f) => isTestPath(f, cfg.testPaths));
  const sinceRed = git(['diff', '--name-only', s.redCommit, 'HEAD'])
    .split('\n')
    .filter((f) => f && isTestPath(f, cfg.testPaths));
  const changedTests = [...new Set([...touched, ...sinceRed])];
  if (changedTests.length) {
    throw new GateError(
      'GREEN gate closed: test files changed since the red commit:\n' +
        changedTests.map((f) => `  - ${f}`).join('\n') +
        '\nRestore them (git checkout ' + s.redCommit + ' -- <file>) and fix the code, not the tests.',
    );
  }

  const result = runTests(cfg);
  if (!result.passed) {
    throw new GateError('GREEN gate closed: the tests still fail.\n' + result.output);
  }

  const sha = commit(`feat(${s.feature}): step ${s.step} (green)\n\nGates: green ${s.feature}#${s.step}`);
  clearState();
  console.log(`GREEN ok: all tests pass, tests untouched since ${s.redCommit}, commit ${sha}.`);
  return { logText: `the tests pass and are untouched since ${s.redCommit}; commit ${sha}.` };
}

// ---------- hooks ----------

function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

const WRITE_COMMAND = /(\bsed\s+-i|\btee\b|\bmv\b|\bcp\b|\brm\b|\btruncate\b|\bperl\s+-p?i|\bgit\s+(checkout|restore|apply))/;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `> file` and `>> file` write to that file; `2>&1` or `> /tmp/out` do not touch the tests.
function redirectsInto(cmd, file) {
  const names = [file, path.basename(file)].map(escapeRe).join('|');
  return new RegExp(`>>?\\s*["']?(?:\\S*/)?(?:${names})\\b`).test(cmd);
}

function guard() {
  const cfg = config();
  const s = state();
  if (!cfg || s.phase !== 'green') return 0;
  const input = readStdin();
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};

  if (tool === 'Bash') {
    const cmd = ti.command ?? '';
    const locked = (s.testFiles ?? []).filter((f) => cmd.includes(f) || cmd.includes(path.basename(f)));
    if (locked.length && (WRITE_COMMAND.test(cmd) || locked.some((f) => redirectsInto(cmd, f)))) {
      logGate('LOCK', false, `a Bash command writing to ${locked.join(', ')} refused, the green phase is in progress.`, s);
      process.stderr.write(
        `agent-gates: green phase, the tests are locked (${locked.join(', ')}). ` +
          'Fix the code so it passes the tests as they are. ' +
          'If a test is wrong, stop and explain it to the human.\n',
      );
      return 2;
    }
    return 0;
  }

  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return 0;
  const rel = path.relative(real(root()), real(path.resolve(root(), file)));
  if (rel.startsWith('..')) return 0;
  if (isTestPath(rel, cfg.testPaths)) {
    logGate('LOCK', false, `edit of ${rel} refused, the green phase is in progress.`, s);
    process.stderr.write(
      `agent-gates: "${rel}" is a test file and the green phase of ${s.feature}#${s.step} is in progress. ` +
        'Fix the code so it passes the tests as they are. ' +
        'If a test is wrong, stop and explain it to the human.\n',
    );
    return 2;
  }
  return 0;
}

function redPauseOnly(s) {
  const head = git(['rev-parse', 'HEAD'], { allowFail: true });
  const red = git(['rev-parse', '--verify', '-q', `${s.redCommit}^{commit}`], { allowFail: true });
  if (!head || head !== red) return false;
  return git(['status', '--porcelain', '--untracked-files=all'], { allowFail: true }) === '';
}

function stop() {
  const cfg = config();
  if (!cfg) return 0;
  const s = state();
  if (s.phase === 'red') return 0;
  // A pause between red and green is allowed: the red commit is the last commit and nothing has
  // changed since, so the green phase has not started yet (/agent-gates:tdd-red ends here).
  if (s.phase === 'green' && redPauseOnly(s)) {
    logGate('STOP', true, 'pause right after the red commit, nothing changed since; the agent may hand over.', s);
    return 0;
  }
  const result = runTests(cfg);
  if (result.passed) {
    if (s.phase === 'green') {
      if (s.stopBlocks) saveState({ ...s, stopBlocks: 0 });
      logGate('STOP', true, 'the tests pass, the agent may stop.', s);
    }
    return 0;
  }
  const blocks = (s.stopBlocks ?? 0) + 1;
  if (blocks > MAX_STOP_BLOCKS) {
    saveState({ ...s, stopBlocks: 0 });
    logGate('STOP', false, `the tests still fail after ${MAX_STOP_BLOCKS} attempts; control handed back to the human.`, s);
    process.stderr.write(`agent-gates: tests still fail after ${MAX_STOP_BLOCKS} attempts, handing control back to the human.\n`);
    return 0;
  }
  saveState({ ...s, stopBlocks: blocks });
  logGate('STOP', false, `the tests fail, the agent was sent back (attempt ${blocks}/${MAX_STOP_BLOCKS}).`, s);
  process.stdout.write(
    JSON.stringify({
      decision: 'block',
      reason:
        `agent-gates: do not stop yet, the tests fail (attempt ${blocks}/${MAX_STOP_BLOCKS}). ` +
        'Fix the code, or say plainly what you could not do.\n\n' +
        result.output,
    }),
  );
  return 0;
}

// ---------- evidence and verify ----------

function trailers(range) {
  const log = git(['log', '--format=%h%x09%B%x1e', range], { allowFail: true });
  const marks = [];
  for (const entry of log.split('\x1e')) {
    const [sha, body = ''] = entry.trim().split('\t');
    for (const m of body.matchAll(/^Gates: (red|green) (\S+)#(\d+)$/gm)) {
      marks.push({ sha, phase: m[1], feature: m[2], step: Number(m[3]) });
    }
  }
  return marks.reverse();
}

function pairs(marks, cfg) {
  const byKey = new Map();
  for (const m of marks) {
    const key = `${m.feature}#${m.step}`;
    const p = byKey.get(key) ?? { feature: m.feature, step: m.step };
    p[m.phase] = m.sha;
    byKey.set(key, p);
  }
  for (const p of byKey.values()) {
    if (p.red && p.green) {
      p.testsChanged = git(['diff', '--name-only', p.red, p.green])
        .split('\n')
        .filter((f) => f && isTestPath(f, cfg.testPaths));
    }
  }
  return byKey;
}

function features(cfg) {
  const dir = path.join(root(), cfg.featuresDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => fs.existsSync(path.join(dir, f, 'spec.md')) && fs.existsSync(path.join(dir, f, 'plan.md')))
    .sort();
}

function evidenceAll() {
  const cfg = requireConfig();
  const all = features(cfg);
  if (all.length === 0) throw new GateError(`No feature with spec.md and plan.md in ${cfg.featuresDir}.`);
  let code = 0;
  for (const f of all) {
    console.log(`## ${f}\n`);
    try {
      code = Math.max(code, evidence(f));
    } catch (e) {
      if (!(e instanceof GateError)) throw e;
      console.log(e.message);
      code = 1;
    }
    console.log('');
  }
  return code;
}

function evidence(feature) {
  const cfg = requireConfig();
  const { spec, rows } = checkPlan(feature);
  const found = pairs(trailers('HEAD'), cfg);
  const lines = ['| AC | Step | Test | Red | Green | Result |', '|---|---|---|---|---|---|'];
  let ok = true;
  let proven = 0;
  for (const ac of spec.criteria) {
    let acOk = true;
    for (const r of rows.filter((x) => x.criteria.includes(ac))) {
      const p = found.get(`${feature}#${r.step}`) ?? {};
      let verdict = '✅ proven';
      if (!p.red) verdict = '❌ no red commit';
      else if (!p.green) verdict = '⏳ no green commit';
      else if (p.testsChanged.length) verdict = `❌ test changed after red (${p.testsChanged.join(', ')})`;
      if (!verdict.startsWith('✅')) ok = acOk = false;
      lines.push(`| ${ac} | ${r.step} | \`${r.test}\` | ${p.red ?? '-'} | ${p.green ?? '-'} | ${verdict} |`);
    }
    if (acOk) proven++;
  }
  console.log(lines.join('\n'));
  console.log(ok ? '\nEvery criterion has evidence.' : '\nNot every criterion has evidence.');
  logGate(
    'EVIDENCE',
    ok,
    ok
      ? `every criterion has evidence (${spec.criteria.length} of ${spec.criteria.length}).`
      : `${proven} of ${spec.criteria.length} criteria have evidence.`,
    { feature },
  );
  return ok ? 0 : 1;
}

// Features touched in the range must have a red/green pair for every step of their plan.
// A feature whose spec or plan is gone from the repository is skipped.
function missingEvidence(cfg, found) {
  const problems = [];
  for (const feature of new Set(found.map((p) => p.feature))) {
    let spec, rows;
    try {
      spec = readSpec(cfg, feature);
      rows = readPlan(cfg, feature);
    } catch {
      continue;
    }
    for (const ac of spec.criteria) {
      const steps = rows.filter((r) => r.criteria.includes(ac));
      const done = steps.length > 0 && steps.every((r) => found.some((p) => p.feature === feature && p.step === r.step && p.red && p.green));
      if (!done) problems.push(`${feature}: ${ac} has no evidence (no red/green pair for its step)`);
    }
  }
  return problems;
}

function verify(base) {
  const cfg = requireConfig();
  const range = base ? `${base}..HEAD` : 'HEAD';
  const found = [...pairs(trailers(range), cfg).values()];
  const problems = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-verify-'));
  try {
    for (const p of found) {
      const key = `${p.feature}#${p.step}`;
      if (!p.red) {
        problems.push(`${key}: green commit without a red commit`);
        continue;
      }
      if (!p.green) {
        problems.push(`${key}: red commit without a green commit`);
        continue;
      }
      if (p.testsChanged.length) problems.push(`${key}: tests changed between red and green (${p.testsChanged.join(', ')})`);
      const dir = path.join(tmp, p.red);
      git(['worktree', 'add', '--detach', '-q', dir, p.red]);
      // Reuse installed dependencies instead of installing them per commit.
      const modules = path.join(root(), 'node_modules');
      if (fs.existsSync(modules) && !fs.existsSync(path.join(dir, 'node_modules'))) {
        fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'dir');
      }
      const atRed = runTests(cfg, dir);
      git(['worktree', 'remove', '--force', dir]);
      if (atRed.passed) problems.push(`${key}: tests passed at red commit ${p.red}, so the red proves nothing`);
      else console.log(`${key}: red ${p.red} failed ✅, green ${p.green}`);
    }
    problems.push(...missingEvidence(cfg, found));
    const head = runTests(cfg);
    if (!head.passed) problems.push('HEAD: tests fail\n' + head.output);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    git(['worktree', 'prune'], { allowFail: true });
  }
  if (problems.length) {
    console.log(`\nVERIFY: ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    logGate('VERIFY', false, `${problems.length} problem(s), the first: ${problems[0].split('\n')[0]}`);
    return 1;
  }
  console.log(`\nVERIFY ok: ${found.length} red/green pair(s), every red failed, tests untouched, HEAD green.`);
  logGate('VERIFY', true, `${found.length} red/green pair(s), every red failed, tests untouched, HEAD green.`);
  return 0;
}

// ---------- init and status ----------

function init() {
  const dir = path.join(root(), '.gates');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root(), CONFIG_FILE);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n');
  const gi = path.join(root(), '.gitignore');
  for (const entry of [STATE_FILE, LOG_FILE]) {
    const current = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
    if (!current.split('\n').includes(entry)) {
      fs.appendFileSync(gi, `${current && !current.endsWith('\n') ? '\n' : ''}${entry}\n`);
    }
  }
  // A copy of this script in the project, so CI can run `node .gates/gates.mjs verify` without the plugin.
  fs.copyFileSync(fileURLToPath(import.meta.url), path.join(dir, 'gates.mjs'));
  console.log(
    `Done: ${CONFIG_FILE} (set testCommand and testPaths), .gates/gates.mjs for CI, ${STATE_FILE} and ${LOG_FILE} in .gitignore.`,
  );
}

function status() {
  const s = state();
  if (!s.phase) console.log('No active phase. Next: gates red <feature> [step]');
  else console.log(`Phase ${s.phase}: ${s.feature}#${s.step}, red ${s.redCommit}, locked: ${(s.testFiles ?? []).join(', ')}`);
}

// ---------- main ----------

const USAGE = `gates <command>
  init                      create .gates/config.json
  check-spec <feature>      the spec has AC-n criteria and status approved
  check-plan <feature>      every AC has a step and a test in the plan
  next <feature>            the first plan step without a green commit
  red <feature> [step]      tests must fail; red commit, tests locked (default: next step)
  green                     tests untouched and passing; green commit
  status                    current phase
  evidence [feature]        evidence table AC → test → red → green (default: every feature)
  verify [--base <ref>]     CI: every red failed, tests untouched, HEAD green
  log                       the gate log: every gate decision as a checklist (.gates/log.md)
  hook guard | hook stop    Claude Code hooks (PreToolUse, Stop)`;

export function main(argv) {
  const [cmd, ...args] = argv;
  try {
    switch (cmd) {
      case 'init':
        init();
        return 0;
      case 'check-spec':
        checkSpec(need(args[0], 'feature'));
        console.log('SPEC ok.');
        return 0;
      case 'check-plan': {
        const { rows } = checkPlan(need(args[0], 'feature'));
        console.log(`PLAN ok: ${rows.length} step(s), every AC has a test.`);
        return 0;
      }
      case 'red':
        red(need(args[0], 'feature'), args[1]);
        return 0;
      case 'next':
        next(need(args[0], 'feature'));
        return 0;
      case 'green':
        green();
        return 0;
      case 'status':
        status();
        return 0;
      case 'log':
        showLog();
        return 0;
      case 'evidence':
        return args[0] ? evidence(args[0]) : evidenceAll();
      case 'verify': {
        const i = args.indexOf('--base');
        return verify(i >= 0 ? args[i + 1] : undefined);
      }
      case 'hook':
        if (args[0] === 'guard') return guard();
        if (args[0] === 'stop') return stop();
        throw new GateError('hook: guard or stop');
      default:
        console.log(USAGE);
        return cmd ? 1 : 0;
    }
  } catch (e) {
    if (e instanceof GateError) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }
}

function need(value, name) {
  if (!value) throw new GateError(`Missing argument: <${name}>\n\n${USAGE}`);
  return value;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('gates.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
