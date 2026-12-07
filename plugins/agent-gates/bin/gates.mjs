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
    throw new GateError(`git ${args.join(' ')} nie powiódł się:\n${r.stderr.trim()}`);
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
  if (!cfg) throw new GateError(`Brak ${CONFIG_FILE}. Uruchom najpierw: gates init`);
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

function changedFiles() {
  const tracked = git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

function featureDir(cfg, feature) {
  return path.join(root(), cfg.featuresDir, feature);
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
  if (!fs.existsSync(file)) throw new GateError(`Brak specyfikacji: ${path.relative(root(), file)}`);
  return parseSpec(fs.readFileSync(file, 'utf8'));
}

function readPlan(cfg, feature) {
  const file = path.join(featureDir(cfg, feature), 'plan.md');
  if (!fs.existsSync(file)) throw new GateError(`Brak planu: ${path.relative(root(), file)}`);
  return parsePlan(fs.readFileSync(file, 'utf8'));
}

function checkSpec(feature) {
  const cfg = requireConfig();
  const spec = readSpec(cfg, feature);
  const problems = [];
  if (spec.criteria.length === 0) problems.push('Specyfikacja nie ma żadnego kryterium AC-n.');
  if (spec.status !== 'approved') {
    problems.push(`Status specyfikacji to "${spec.status}". Zmienić go na "approved" może tylko człowiek.`);
  }
  if (problems.length) throw new GateError(`Bramka SPEC zamknięta:\n- ${problems.join('\n- ')}`);
  return spec;
}

function checkPlan(feature) {
  const cfg = requireConfig();
  const spec = checkSpec(feature);
  const rows = readPlan(cfg, feature);
  const problems = [];
  if (rows.length === 0) problems.push('Plan nie ma żadnego kroku w tabeli.');
  const covered = new Set(rows.flatMap((r) => r.criteria));
  for (const ac of spec.criteria) {
    if (!covered.has(ac)) problems.push(`${ac} nie ma kroku ani testu w planie.`);
  }
  for (const r of rows) {
    if (!r.test) problems.push(`Krok ${r.step} nie ma nazwy testu w \`backtickach\`.`);
    if (r.criteria.length === 0) problems.push(`Krok ${r.step} nie wskazuje żadnego AC.`);
    for (const ac of r.criteria) {
      if (!spec.criteria.includes(ac)) problems.push(`Krok ${r.step} wskazuje ${ac}, którego nie ma w specyfikacji.`);
    }
  }
  const steps = rows.map((r) => r.step);
  if (new Set(steps).size !== steps.length) problems.push('Numery kroków w planie się powtarzają.');
  if (problems.length) throw new GateError(`Bramka PLAN zamknięta:\n- ${problems.join('\n- ')}`);
  return { spec, rows };
}

// ---------- red / green ----------

function commit(message) {
  git(['add', '-A']);
  git(['commit', '--no-verify', '-q', '-m', message]);
  return git(['rev-parse', '--short', 'HEAD']);
}

function red(feature, stepArg) {
  const cfg = requireConfig();
  const step = Number(stepArg);
  const { rows } = checkPlan(feature);
  const row = rows.find((r) => r.step === step);
  if (!row) throw new GateError(`W planie nie ma kroku ${stepArg}.`);
  const current = state();
  if (current.phase === 'green') {
    throw new GateError(`Trwa faza green kroku ${current.feature}#${current.step}. Najpierw: gates green`);
  }

  const testFiles = changedFiles().filter((f) => isTestPath(f, cfg.testPaths));
  if (testFiles.length === 0) {
    throw new GateError('Bramka RED zamknięta: w zmianach nie ma żadnego pliku testów. Najpierw napisz testy.');
  }

  const result = runTests(cfg);
  if (result.passed) {
    throw new GateError(
      'Bramka RED zamknięta: testy przechodzą, zanim powstał kod.\n' +
        'Test, który nie może się nie udać, niczego nie dowodzi. Popraw test tak, żeby sprawdzał nowe zachowanie.',
    );
  }

  const sha = commit(
    `test(${feature}): krok ${step}, ${row.test} (red)\n\nRefs: ${row.criteria.join(', ')}\nGates: red ${feature}#${step}`,
  );
  saveState({ phase: 'green', feature, step, redCommit: sha, testFiles, stopBlocks: 0 });
  console.log(`RED ok: testy padają, commit ${sha}. Pliki testów zablokowane do końca fazy green:`);
  for (const f of testFiles) console.log(`  - ${f}`);
  console.log('\nOstatnie linie wyniku testów:\n' + result.output);
}

function green() {
  const cfg = requireConfig();
  const s = state();
  if (s.phase !== 'green') throw new GateError('Nie trwa żadna faza green. Zacznij od: gates red <feature> <krok>');

  const touched = changedFiles().filter((f) => isTestPath(f, cfg.testPaths));
  const sinceRed = git(['diff', '--name-only', s.redCommit, 'HEAD'])
    .split('\n')
    .filter((f) => f && isTestPath(f, cfg.testPaths));
  const changedTests = [...new Set([...touched, ...sinceRed])];
  if (changedTests.length) {
    throw new GateError(
      'Bramka GREEN zamknięta: od commita red zmieniły się pliki testów:\n' +
        changedTests.map((f) => `  - ${f}`).join('\n') +
        '\nPrzywróć je (git checkout ' + s.redCommit + ' -- <plik>) i popraw kod, nie testy.',
    );
  }

  const result = runTests(cfg);
  if (!result.passed) {
    throw new GateError('Bramka GREEN zamknięta: testy nadal padają.\n' + result.output);
  }

  const sha = commit(`feat(${s.feature}): krok ${s.step} (green)\n\nGates: green ${s.feature}#${s.step}`);
  clearState();
  console.log(`GREEN ok: wszystkie testy przechodzą, testy nietknięte od ${s.redCommit}, commit ${sha}.`);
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
      process.stderr.write(
        `agent-gates: faza green, testy są zablokowane (${locked.join(', ')}). ` +
          'Popraw kod tak, żeby przechodził testy w obecnej postaci. ' +
          'Jeśli test jest błędny, zatrzymaj się i wyjaśnij to człowiekowi.\n',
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
    process.stderr.write(
      `agent-gates: "${rel}" to plik testów, a trwa faza green kroku ${s.feature}#${s.step}. ` +
        'Popraw kod tak, żeby przechodził testy w obecnej postaci. ' +
        'Jeśli test jest błędny, zatrzymaj się i wyjaśnij to człowiekowi.\n',
    );
    return 2;
  }
  return 0;
}

function stop() {
  const cfg = config();
  if (!cfg) return 0;
  const s = state();
  if (s.phase === 'red') return 0;
  const result = runTests(cfg);
  if (result.passed) {
    if (s.phase === 'green' && s.stopBlocks) saveState({ ...s, stopBlocks: 0 });
    return 0;
  }
  const blocks = (s.stopBlocks ?? 0) + 1;
  if (blocks > MAX_STOP_BLOCKS) {
    saveState({ ...s, stopBlocks: 0 });
    process.stderr.write(`agent-gates: testy nadal padają po ${MAX_STOP_BLOCKS} próbach, oddaję sterowanie człowiekowi.\n`);
    return 0;
  }
  saveState({ ...s, stopBlocks: blocks });
  process.stdout.write(
    JSON.stringify({
      decision: 'block',
      reason:
        `agent-gates: nie kończ jeszcze, testy padają (próba ${blocks}/${MAX_STOP_BLOCKS}). ` +
        'Napraw kod albo powiedz wprost, czego nie udało się zrobić.\n\n' +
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

function evidence(feature) {
  const cfg = requireConfig();
  const { spec, rows } = checkPlan(feature);
  const found = pairs(trailers('HEAD'), cfg);
  const lines = ['| AC | Krok | Test | Red | Green | Wynik |', '|---|---|---|---|---|---|'];
  let ok = true;
  for (const ac of spec.criteria) {
    for (const r of rows.filter((x) => x.criteria.includes(ac))) {
      const p = found.get(`${feature}#${r.step}`) ?? {};
      let verdict = '✅ dowód';
      if (!p.red) verdict = '❌ brak commita red';
      else if (!p.green) verdict = '⏳ brak commita green';
      else if (p.testsChanged.length) verdict = `❌ test zmieniony po red (${p.testsChanged.join(', ')})`;
      if (!verdict.startsWith('✅')) ok = false;
      lines.push(`| ${ac} | ${r.step} | \`${r.test}\` | ${p.red ?? '-'} | ${p.green ?? '-'} | ${verdict} |`);
    }
  }
  console.log(lines.join('\n'));
  console.log(ok ? '\nWszystkie kryteria mają dowód.' : '\nNie wszystkie kryteria mają dowód.');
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
      if (!done) problems.push(`${feature}: ${ac} nie ma dowodu (brak pary red/green dla jego kroku)`);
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
        problems.push(`${key}: commit green bez commita red`);
        continue;
      }
      if (!p.green) {
        problems.push(`${key}: commit red bez commita green`);
        continue;
      }
      if (p.testsChanged.length) problems.push(`${key}: testy zmienione między red i green (${p.testsChanged.join(', ')})`);
      const dir = path.join(tmp, p.red);
      git(['worktree', 'add', '--detach', '-q', dir, p.red]);
      // Reuse installed dependencies instead of installing them per commit.
      const modules = path.join(root(), 'node_modules');
      if (fs.existsSync(modules) && !fs.existsSync(path.join(dir, 'node_modules'))) {
        fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'dir');
      }
      const atRed = runTests(cfg, dir);
      git(['worktree', 'remove', '--force', dir]);
      if (atRed.passed) problems.push(`${key}: w commicie red ${p.red} testy przechodziły, więc red niczego nie dowodzi`);
      else console.log(`${key}: red ${p.red} padał ✅, green ${p.green}`);
    }
    problems.push(...missingEvidence(cfg, found));
    const head = runTests(cfg);
    if (!head.passed) problems.push('HEAD: testy padają\n' + head.output);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    git(['worktree', 'prune'], { allowFail: true });
  }
  if (problems.length) {
    console.log(`\nVERIFY: ${problems.length} problem(ów):\n- ${problems.join('\n- ')}`);
    return 1;
  }
  console.log(`\nVERIFY ok: ${found.length} par red/green, każdy red padał, testy nietknięte, HEAD zielony.`);
  return 0;
}

// ---------- init and status ----------

function init() {
  const dir = path.join(root(), '.gates');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root(), CONFIG_FILE);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n');
  const gi = path.join(root(), '.gitignore');
  const current = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  if (!current.split('\n').includes(STATE_FILE)) {
    fs.appendFileSync(gi, `${current && !current.endsWith('\n') ? '\n' : ''}${STATE_FILE}\n`);
  }
  // A copy of this script in the project, so CI can run `node .gates/gates.mjs verify` without the plugin.
  fs.copyFileSync(fileURLToPath(import.meta.url), path.join(dir, 'gates.mjs'));
  console.log(
    `Gotowe: ${CONFIG_FILE} (ustaw testCommand i testPaths), .gates/gates.mjs dla CI, ${STATE_FILE} w .gitignore.`,
  );
}

function status() {
  const s = state();
  if (!s.phase) console.log('Brak aktywnej fazy. Następny krok: gates red <feature> <krok>');
  else console.log(`Faza ${s.phase}: ${s.feature}#${s.step}, red ${s.redCommit}, zablokowane: ${(s.testFiles ?? []).join(', ')}`);
}

// ---------- main ----------

const USAGE = `gates <komenda>
  init                      utwórz .gates/config.json
  check-spec <feature>      specyfikacja ma kryteria AC-n i status approved
  check-plan <feature>      każde AC ma krok i test w planie
  red <feature> <krok>      testy muszą padać; commit red, blokada testów
  green                     testy nietknięte i zielone; commit green
  status                    bieżąca faza
  evidence <feature>        tabela dowodów AC → test → red → green
  verify [--base <ref>]     CI: każdy red padał, testy nietknięte, HEAD zielony
  hook guard | hook stop    hooki Claude Code (PreToolUse, Stop)`;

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
        console.log(`PLAN ok: ${rows.length} kroków, każde AC ma test.`);
        return 0;
      }
      case 'red':
        red(need(args[0], 'feature'), need(args[1], 'krok'));
        return 0;
      case 'green':
        green();
        return 0;
      case 'status':
        status();
        return 0;
      case 'evidence':
        return evidence(need(args[0], 'feature'));
      case 'verify': {
        const i = args.indexOf('--base');
        return verify(i >= 0 ? args[i + 1] : undefined);
      }
      case 'hook':
        if (args[0] === 'guard') return guard();
        if (args[0] === 'stop') return stop();
        throw new GateError('hook: guard albo stop');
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
  if (!value) throw new GateError(`Brakuje argumentu: <${name}>\n\n${USAGE}`);
  return value;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('gates.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
