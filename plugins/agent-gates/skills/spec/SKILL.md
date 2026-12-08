---
name: spec
description: Specify one feature through a short interview - goal, scope, out of scope and numbered, testable acceptance criteria (AC-1, AC-2...) in docs/features/<feature>/spec.md with status draft. Only a human sets status approved. Use at the start of every feature, before /agent-gates:plan.
argument-hint: "<feature> [description]"
---

# /agent-gates:spec <feature> [description]

SPEC gate: the requirement exists in writing and a human approved it. The agent does not start a plan from what it "thinks" needs doing.

Call the gates script like this: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`).

## Steps

1. If the project has no `.gates/config.json`, run `gates init` and ask the human for the test command (`testCommand`) and where the tests live (`testPaths`). Write the answers into the config.
2. `<feature>` is a short slug, e.g. `discount-codes`. Read the code the feature touches.
3. Ask at most 5 questions, one at a time, only about what the code cannot tell you: the goal, edge cases, what is out of scope.
4. Write `docs/features/<feature>/spec.md`:

   ```markdown
   ---
   status: draft
   ---
   # <Feature name>

   ## Goal
   <1-3 sentences: why and for whom>

   ## Acceptance criteria
   - **AC-1:** <one behaviour, checkable by a test: input → result>
   - **AC-2:** ...

   ## Out of scope
   - ...
   ```

   Each criterion is one behaviour an automated test can check, with at least one concrete example. No words like "fast", "convenient", "correctly".
5. Show the criteria to the human. **Do not change the status to `approved` yourself.** Ask the human to do it after reading.
6. After approval run `gates check-spec <feature>` and show the result. Next: `/agent-gates:plan <feature>`.
