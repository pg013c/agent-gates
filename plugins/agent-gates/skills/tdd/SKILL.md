---
name: tdd
description: Implement the plan as red/green pairs of commits - for each step first tests that must fail (gates red), then code that passes them without changing the tests (gates green). Without a step number it runs every remaining step of the plan in order. In the green phase a hook blocks test edits, and the agent cannot stop while tests are red. Use for every implementation after /agent-gates:plan.
argument-hint: "<feature> [step]"
---

# /agent-gates:tdd <feature> [step]

TDD gate: the proof that a test checks something is that it failed first. The proof that the code meets the requirement is that it passes a test nobody bent to fit the code.

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`). The script makes the commits, not you.

## Which steps

- With `[step]`: that one step.
- Without it: every step of the plan that has no green commit yet, in order. `gates next <feature>` names the next one. Repeat Red and Green below for each step, without stopping in between, until `gates next` says every step is done.
- Stop early only when a gate needs a human decision (a RED gate that no honest test can pass, a test you think is wrong). Report how far you got.

## Red

1. Run `gates status`. If the green phase of another step is in progress, finish it first.
2. Read the step in `plan.md` and the criteria it points to.
3. Write a test named exactly as in the plan. The test checks the behaviour from the criterion, not implementation details.
4. Add only the stubs without which the test will not load (a function signature that does nothing or throws "not implemented"). No logic.
5. Run `gates red <feature> <step>` with the step's number. Always write the test and run the gate, even if you expect the criterion to hold already: the gate decides, not you.
   - If the gate is closed because the tests pass: the test checks nothing. Fix the test once if it missed the behaviour, but do not bend it (impossible inputs, assertions on internals) just to make it fail. If no honest failing test is possible, the criterion already holds or cannot be broken: stop, remove your test, show the gate's message and ask the human whether the spec needs to change.
   - If it passes: the script makes the red commit and locks the test files.
6. Do not end your turn between writing the test and `gates red`. The `Stop` hook sees failing tests and will not let you stop. If you must ask the human something before `gates red`, revert your test first.

## Green

1. Write the smallest code change that makes the tests pass.
2. **Do not touch the test files.** The hook will refuse the edit anyway. If you think a test is wrong, stop, explain it to the human and wait for a decision. Do not try to get around the lock through Bash.
3. Run `gates green`. The script checks that the tests are untouched since the red commit and that the whole suite passes, then makes the green commit.
4. If the gate is closed, read the reason and fix the code.

## At the end

- Report per step: criteria and both commit hashes, then anything surprising.
- Show `gates evidence <feature>`.
- When every step is done suggest `/agent-gates:review <feature>`.
