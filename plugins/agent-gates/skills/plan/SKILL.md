---
name: plan
description: Implementation plan for an approved spec - a table of steps in which every AC criterion has a step and a named test, checked by a script (gates check-plan). Use after /agent-gates:spec, before /agent-gates:tdd.
argument-hint: "<feature>"
---

# /agent-gates:plan <feature>

PLAN gate: every acceptance criterion has a step and a test before the first line of code. A script checks it, not the agent.

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`).

## Steps

1. Run `gates check-spec <feature>`. If the gate is closed, stop and show the reason.
2. Read `spec.md` and the code it touches.
3. Write `docs/features/<feature>/plan.md`. What matters most is the table the script reads:

   ```markdown
   # Plan: <feature>

   | Step | AC | Test | Files |
   |---|---|---|---|
   | 1 | AC-1 | `test name exactly as in the code` | src/..., test/... |
   | 2 | AC-2, AC-3 | `...` | ... |

   ## Notes
   <decisions and risks, briefly>
   ```

   - One step = one red/green pair of commits, small and independent.
   - The test name in `backticks` is exactly the name the test will have in the code.
   - Steps in the order they can be done.
   - Make the planning decisions yourself and write them down under Notes: how to group criteria, which step goes first, what a stub looks like. A criterion that cannot fail on its own (it already holds, or holds as soon as another step is done) goes into the test of a step that does fail; say so in Notes.
   - Do not ask the human about planning choices. Ask only when the spec contradicts itself or cannot be planned as written.
4. Run `gates check-plan <feature>`. If it lists gaps, fix the plan and run it again until it passes.
5. Show the table and the Notes to the human. Do not commit. Next: `/agent-gates:tdd <feature>` (every step) or `/agent-gates:tdd-red <feature>` (one red commit, then stop).
