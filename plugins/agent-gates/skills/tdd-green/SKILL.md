---
name: tdd-green
description: The green half of a plan step after /agent-gates:tdd-red - write the code that passes the locked tests without touching them, run gates green, which checks the tests are untouched and makes the green commit. Use when a red commit is waiting for its code.
argument-hint: ""
---

# /agent-gates:tdd-green

GREEN gate: the proof that the code meets the requirement is that it passes a test nobody bent to fit the code.

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`). The script makes the commit, not you.

## Steps

1. Run `gates status`. If no green phase is in progress, stop and tell the human to start with `/agent-gates:tdd-red <feature>`.
2. Read the step in `plan.md` and the locked tests from the red commit (`git show <red commit>`).
3. Write the smallest code change that makes the tests pass.
4. **Do not touch the test files.** The hook refuses the edit anyway. If you think a test is wrong, stop, explain it to the human and wait for a decision. Do not try to get around the lock through Bash.
5. Run `gates green`. The script checks that the tests are untouched since the red commit and that the whole suite passes, then makes the green commit and clears the phase.
6. If the gate is closed, read the reason and fix the code. Once you have changed code, the `Stop` hook will not let you stop while the tests fail.
7. Report: step, criteria, red and green commit hashes, anything surprising. Next: `/agent-gates:tdd <feature>` for the remaining steps, `/agent-gates:tdd-red <feature>` for one more step, or `/agent-gates:review <feature>` after the last step.
