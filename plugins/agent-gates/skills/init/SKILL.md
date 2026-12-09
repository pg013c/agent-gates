---
name: init
description: Set up agent-gates in the current project - create .gates/config.json with the project's test command and test paths, copy the gates script for CI, keep the phase state out of git, then check that the test command runs. Use once per project, before /agent-gates:spec.
argument-hint: ""
---

# /agent-gates:init

Turns the gates on for this project. The hooks act only where `.gates/config.json` exists.

Gates script: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <command>` (below: `gates`).

## Steps

1. Check that the project is a git repository (`git rev-parse --show-toplevel`). If it is not, stop and tell the human: the gates make commits and read the history, so they need git.
2. Run `gates init`. It creates `.gates/config.json` (unless it exists), copies the script to `.gates/gates.mjs` for CI and adds `.gates/state.json` and `.gates/log.md` (the gate log) to `.gitignore`.
3. Work out the test setup from the project's files, without asking yet:
   - `testCommand`: the command that runs the whole fast test suite and exits non-zero on failure, e.g. `npm test --silent` when `package.json` has a `test` script, `pytest -q`, `go test ./...`, `vendor/bin/phpunit`.
   - `testPaths`: glob patterns that match the test files and nothing else, e.g. `test/**`, `**/*.test.*`, `tests/**`, `**/*_test.go`. Check them against the files that exist.
4. Show the human the proposed `testCommand` and `testPaths`, with one line on why each, and ask them to confirm or correct. Write the confirmed values into `.gates/config.json`; leave the other keys as they are.
5. Run the test command once and show the result:
   - it must finish and print a pass/fail result; if it hangs, waits for input or watches files, fix the command with the human;
   - if tests already fail, say so: the gates expect a green suite before the first red step.
6. Show what changed (`git status --short`) and suggest a commit of `.gates/` and `.gitignore`. Commit only if the human agrees.

Next: `/agent-gates:spec <feature>`.
