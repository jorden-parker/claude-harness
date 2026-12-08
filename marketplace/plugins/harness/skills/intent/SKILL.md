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
2. Ask only for what is missing, a few questions at a time: the problem, what better looks like, which repositories are affected (with their local paths), constraints, and how we will know it works.
3. Read enough of each affected repository to name its test, lint and typecheck commands.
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
## Size
small | full, with one line on why
## Open questions
```

## Finish

Show the file and ask: "Does this capture it?" Edit the same file in place for corrections; git keeps the history. When the user confirms, set `Status: accepted` and commit it in the work folder following the user's commit conventions. Then say the next step: `/harness:plan <folder name>` for a full change, or implement it directly, tests first, for a small one.
