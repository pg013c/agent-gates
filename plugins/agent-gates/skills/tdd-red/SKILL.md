---
name: tdd-red
description: The red half of one plan step - write the test that must fail, run gates red, which makes the red commit and locks the test files, then stop and hand over. Use when the red and green phases should be separate, e.g. to inspect the lock before the code is written; continue with /agent-gates:tdd-green.
argument-hint: "<feature> [step]"
---

# /agent-gates:tdd-red <feature> [step]

RED gate: the proof that a test checks something is that it failed first. This command ends right after the red commit; `/agent-gates:tdd-green` writes the code.

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`). The script makes the commit, not you.

## Steps

1. Run `gates status`. If the green phase of another step is in progress, stop and tell the human to finish it with `/agent-gates:tdd-green` first.
2. Take step `[step]`, or without it the next step from `gates next <feature>`. Read it in `plan.md` with the criteria it points to.
3. Write a test named exactly as in the plan. The test checks the behaviour from the criterion, not implementation details.
4. Add only the stubs without which the test will not load (a function signature that does nothing or throws "not implemented"). No logic.
5. Run `gates red <feature> <step>` with the step's number. Always write the test and run the gate, even if you expect the criterion to hold already: the gate decides, not you.
   - If the gate is closed because the tests pass: the test checks nothing. Fix the test once if it missed the behaviour, but do not bend it (impossible inputs, assertions on internals) just to make it fail. If no honest failing test is possible, the criterion already holds or cannot be broken: stop, remove your test and stub, show the gate's message and ask the human whether the spec needs to change.
   - If it passes: the script makes the red commit, records the green phase in `.gates/state.json` and locks the test files.
6. Do not end your turn between writing the test and `gates red`: the `Stop` hook sees failing tests and will not let you stop. Right after the red commit you may stop, as long as you change nothing else.
7. **Stop after the red commit. Do not write any code.** Report:
   - the red commit hash and the failing test,
   - the output of `gates status` (phase, step, locked test files),
   - next: `/agent-gates:tdd-green`.
