---
name: intent
description: Capture a code change as intent.md in the harness work folder. Use when starting a new change with the harness.
disable-model-invocation: true
argument-hint: "[what you want to change]"
---

Capture the change the user describes as an intent file. Do not change any code.

## Where it goes

The harness work folder is in the `HARNESS_WORK` environment variable (run `echo "$HARNESS_WORK"`); if it is empty, use `~/harness-work`. Write the file to `changes/<YYYY-MM-DD>-<short-slug>/intent.md` inside it. Never write harness files into a code repository.

## How to capture it

1. Start from what the user wrote: $ARGUMENTS
2. Before asking anything, look first. Use the Explore agent on each affected repository to find the code involved, similar existing patterns, the tests that cover it, and the test, lint and typecheck commands. Your questions should come from what you found, not from guesses.
3. Interview the user until you could write the spec: the problem, what better looks like, constraints, what is out of scope, and how we will know it works. Ask a few questions at a time, and offer choices where the code suggests them.
4. Decide whether the change is small: one step, in one repository, in code that tests already cover.

## Template

```markdown
# Intent: <title>
Status: draft

## Problem
## Proposed outcome
## Affected repositories
- <name>: <local path> (checks: <command>)
## Constraints
## Acceptance criteria
- <a checkable statement, such as "bun test passes and `cl version` prints the version">
## Context found
- <files, patterns and tests found while exploring, with paths>
## Size
small | full, with one line on why
## Open questions
```

## Finish

Show the file and ask: "Does this capture it?" Edit the same file in place for corrections; git keeps the history. When the user confirms, set `Status: accepted` and commit it in the work folder following the user's commit conventions. Then say the next step: `/harness:plan <folder name>` for a full change, or implement it directly, tests first, for a small one.
