---
name: review
description: Evidence-first review of a feature - first the table from gates evidence (every AC criterion → test → red commit → green commit → result), only then a qualitative code review. A criterion without evidence fails, however good the code looks. Use after the last /agent-gates:tdd step.
argument-hint: "<feature>"
---

# /agent-gates:review <feature>

REVIEW gate: the review starts from facts in git, not from the impression that "the code looks fine".

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`).

## Steps

1. Run `gates evidence <feature>` and paste the table into the report unchanged. A criterion with ❌ or ⏳ fails. Do not read it in the code's favour.
2. For every criterion with ✅ read the test and check that it really checks what the criterion in `spec.md` says. A test that passes but checks something else is a finding. So is a criterion whose examples leave its rule open to more than one reading.
3. Review the feature diff (`git diff <first red>^..HEAD`): bugs, edge cases outside the criteria, security, readability.
4. Write `docs/features/<feature>/review.md`:

   ```markdown
   # Review: <feature>

   ## Evidence
   <table from gates evidence>

   ## Findings
   | # | Severity | File:line | What is wrong | Proposal |
   |---|---|---|---|---|

   ## Verdict
   <ready to merge / needs work: what exactly>
   ```

5. Verdict "ready" only when every criterion has ✅ and there is no high-severity finding. The final decision is the human's.
6. Remind that in CI the same check runs as `gates verify --base <base branch>` and also runs the tests at every red commit. It also rejects a feature in which even one criterion has no red/green pair.
