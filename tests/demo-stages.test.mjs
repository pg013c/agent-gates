import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO, 'scripts/demo-stages.sh');

function sh(cwd, cmd) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('demo-stages builds the three starting points of the webinar', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-stages-'));
  const r = sh(REPO, `bash "${SCRIPT}" "${base}"`);
  assert.equal(r.code, 0, r.out);

  const d0 = path.join(base, 'demo-0');
  assert.equal(sh(d0, 'git rev-list --count HEAD').out.trim(), '1');
  assert.match(sh(d0, 'node .gates/gates.mjs check-plan kody-rabatowe').out, /PLAN ok/);

  const d2 = path.join(base, 'demo-2');
  assert.match(sh(d2, 'node .gates/gates.mjs status').out, /Faza green: kody-rabatowe#2/);
  assert.notEqual(sh(d2, 'npm test --silent').code, 0, 'step 2 waits for its code, so tests fail');
  assert.equal(sh(d2, 'git status --porcelain').out.trim(), '');

  const d3 = path.join(base, 'demo-3');
  assert.match(sh(d3, 'node .gates/gates.mjs status').out, /Brak aktywnej fazy/);
  const ev = sh(d3, 'node .gates/gates.mjs evidence kody-rabatowe').out;
  assert.equal((ev.match(/✅ dowód/g) ?? []).length, 3, ev);
  assert.match(ev, /AC-4 .*❌ brak commita red/);
  const v = sh(d3, 'node .gates/gates.mjs verify --base "$(git rev-list --max-parents=0 HEAD)"');
  assert.equal(v.code, 1, v.out);
  assert.match(v.out, /VERIFY: 1 problem/);
  assert.match(v.out, /AC-4 nie ma dowodu/);

  // A second run refuses to overwrite what is there, unless asked.
  assert.notEqual(sh(REPO, `bash "${SCRIPT}" "${base}"`).code, 0);
  assert.equal(sh(REPO, `bash "${SCRIPT}" "${base}" --force`).code, 0);
});
