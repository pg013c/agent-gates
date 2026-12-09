# agent-gates

**The agent says "done". How do you know it's true?**

A Claude Code plugin with commands for init, spec, plan, red/green TDD and review. Each step after init ends at a gate. Whether the work may move on is decided by a script in a hook or in CI, not by the agent. The agent produces code and tests; git collects the evidence.

| Gate | What it checks | Enforced by |
|---|---|---|
| SPEC | the requirement has numbered AC-n criteria and a human approved it | `gates check-spec` |
| PLAN | every criterion has a step and a named test | `gates check-plan` |
| RED | a test named as in the plan exists and the tests **fail** before the code exists | `gates red`, which makes the commit itself |
| GREEN | the tests are **untouched** since the red commit and pass | `PreToolUse` hook blocks test edits, `gates green` checks the diff |
| STOP | the agent cannot stop while tests are red | `Stop` hook |
| REVIEW | every criterion has a red → green pair of commits | `gates evidence` |
| CI | at every red commit the tests really failed, every AC has a red/green pair, HEAD is green | `gates verify` in GitHub Actions |

One rule: **evidence instead of claims**. An instruction in a prompt tells the agent what to do. A gate checks whether it did.

## Install

In Claude Code:

```
/plugin marketplace add pg013c/agent-gates
/plugin install agent-gates@agent-gates
```

Requirements: Node 18+ and git. No other dependencies.

In the project where you want the gates:

```
node ~/.claude/plugins/marketplaces/agent-gates/plugins/agent-gates/bin/gates.mjs init
```

or run `/agent-gates:init`: the agent works out the test command and test paths, asks you to confirm them and checks that the tests run. `init` creates `.gates/config.json` (test command and test paths), copies the script to `.gates/gates.mjs` for CI and adds `.gates/state.json` and `.gates/log.md` to `.gitignore`. The hooks act only in projects that have `.gates/config.json`.

## Usage

```
/agent-gates:init                    test command and test paths → .gates/config.json
/agent-gates:spec discount-codes     interview → spec.md with AC-1, AC-2... (status: draft)
                                     you change the status to approved
/agent-gates:plan discount-codes     table: step → AC → test name, checked by the script
/agent-gates:tdd discount-codes      every remaining step: test fails → red commit → code → green commit
/agent-gates:tdd discount-codes 2    only step 2
/agent-gates:tdd-red discount-codes  only the red commit of the next step, then stop (tests locked)
/agent-gates:tdd-green               the code for the waiting red commit, then the green commit
/agent-gates:review discount-codes   evidence table, then a qualitative review
```

Example evidence table (`gates evidence discount-codes`; without a feature it shows every feature):

```
| AC   | Step | Test                              | Red     | Green   | Result           |
|------|------|-----------------------------------|---------|---------|------------------|
| AC-1 | 1    | `WINTER10 takes 10% off the total` | 4dce02e | f9645bf | ✅ proven        |
| AC-2 | 2    | `MINUS20 applies from $100`        | -       | -       | ❌ no red commit |
```

Every gate decision is also written to a checklist in `.gates/log.md` (`gates log` prints it):

```
## discount-codes

- ✅ **SPEC · Spec check**: status approved, 7 acceptance criteria.
- ✅ **PLAN · Plan check**: 4 step(s), every criterion has a step and a named test.
- ✅ **RED · Failing test first** (step 1): `WINTER10 takes 10% off…` exists and fails; commit 716a5f8, test files locked: test/cart.test.js.
- ⛔ **LOCK · Test files locked** (step 1): edit of test/cart.test.js refused, the green phase is in progress.
- ⛔ **GREEN · Code passes the tests** (step 1): the tests still fail.
- ✅ **GREEN · Code passes the tests** (step 1): the tests pass and are untouched since 716a5f8; commit 5d2b7ed.
```

A complete demo project, with every gate shown in its own stage: [agent-gates-demo](https://github.com/pg013c/agent-gates-demo).

## How the gates work

**Phase state** lives in `.gates/state.json` (not committed). `gates red` switches the phase to green and records which test files belong to the step. `gates green` clears the state.

**Test lock.** The `PreToolUse` hook on `Edit|Write|MultiEdit|NotebookEdit` refuses writes to a file matching `testPaths` while the green phase is in progress. On `Bash` it refuses commands that look like writes (`sed -i`, `tee`, `mv`, `rm`, `git checkout`..., and `>`/`>>` redirects into a locked file) and touch a locked file. Redirects such as `2>&1` or `> /tmp/out.txt` pass. The Bash lock is best effort: the real evidence is the `git diff red..green` check in `gates green` and in CI.

**Stop.** The `Stop` hook runs the tests when the agent wants to finish. If they fail, it returns `decision: block` with the test output and the agent keeps working. After 3 attempts it hands control back to the human so it does not loop forever, and the counter starts again. It also blocks when the agent has written a failing test but not yet run `gates red`, which is why the `tdd` skill says to write the test and run `gates red` in one go. One pause is allowed: right after the red commit, while nothing has changed since, the agent may stop, so `/agent-gates:tdd-red` can hand over before the code is written.

**Gate log.** Every decision of `check-spec`, `check-plan`, `red`, `green`, `evidence`, `verify` and both hooks is appended to `.gates/log.md` as one line: the result, the gate, what it checks and one sentence on this decision, grouped by feature. `red` re-runs the spec and plan checks, so they appear before every red; a line identical to the one just before it is not repeated. The log is written only when git ignores it: an untracked log would land in the red commit, and a dirty tree would end the pause allowed after red. In a project set up before 0.7.0, add `.gates/log.md` to `.gitignore` or run `gates init` again.

**Commits with trailers.** `gates red` and `gates green` commit by themselves with a `Gates: red <feature>#<step>` / `Gates: green <feature>#<step>` trailer. `evidence` and `verify` find the pairs in the history from those.

**Verify in CI.** For every red/green pair in `--base..HEAD`:
1. checks that no test file changed between red and green,
2. creates a `git worktree` at the red commit and runs the tests there: they **must fail**,
3. checks that every AC criterion of a feature with commits in the range has a red/green pair for its plan step,
4. finally runs the tests at HEAD: they must pass.

Point 3 means a PR with half of a feature's steps does not pass the gate. Ship a feature whole or split it into smaller specs.

Ready-made workflow: [examples/github-workflow.yml](examples/github-workflow.yml).

## Configuration

`.gates/config.json`:

```json
{
  "testCommand": "npm test --silent",
  "testPaths": ["**/*.test.*", "test/**"],
  "featuresDir": "docs/features"
}
```

## What the gates won't catch

- They cannot judge whether a test checks the **right** thing. `gates red` checks that a test with the plan's name exists, not what it asserts. A human still does that in review (and the agent in the second part of `/agent-gates:review`).
- They cannot tell that a spec is missing an example. If the criteria allow two readings, both implementations pass every gate.
- They do not stop a determined workaround in Bash in real time. `gates green` and CI do.
- `verify` runs the tests at every red commit, so with slow tests CI takes longer. For large projects set `testCommand` to a fast suite.

## Development

```
node --test 'tests/*.test.mjs'
claude plugin validate .
```

License: MIT.
