---
name: spec
description: Turn an accepted intent.md into spec.md, the requirements and design for a harness change. Use after /cost-harness:intent and before /cost-harness:plan.
disable-model-invocation: true
argument-hint: "[change folder name]"
---

Write the requirements and design spec for a change. Do not change any code.

## Where it goes

The harness work folder is in the `HARNESS_WORK` environment variable; if it is empty, use `~/harness-work`. The change folder is `changes/$ARGUMENTS` inside it. If no folder name was given, use the most recently modified folder under `changes/` whose intent.md says `Status: accepted` and that has no spec.md yet. Write spec.md next to intent.md. Name repositories with `"${CLAUDE_PLUGIN_ROOT}/scripts/repo-name.sh" <path>`.

## How to write it

intent.md says what is wanted and why. spec.md decides what will be built and how it fits the existing code, so a planner can turn it into steps without asking.

1. Read intent.md, including its Context found.
2. Apply each affected repository's guidance as constraints while you write, not afterwards: its CLAUDE.md, AGENTS.md, `.claude/rules/`, CONTRIBUTING, and any skills available to you for security, design or style.
3. For anything the design depends on that intent.md doesn't already cite, send the Explore agent specific questions (the interfaces, data shapes and callers involved) and design from its cited findings.
4. Settle every open question from intent.md. Ask the user the ones only they can answer, a few at a time, offering choices where the code suggests them.
5. Where two rules or constraints conflict and you can't satisfy both, say so under Concerns instead of choosing quietly.

## Template

```markdown
# Spec: <title> (from intent.md <date>)
Status: draft

## Requirements
- <what the change must do, one testable statement each>
## Design
<how it fits the existing code: components, interfaces, data, with `file:line` references>
## Edge cases
- <input or state> → <expected behaviour>
## Acceptance criteria
- <a checkable statement, such as "bun test passes and `cl version` prints the version">
## Out of scope
## Concerns
- <conflicting rules, risks or policies, or "none">
## Decisions
- <open question from intent.md> → <answer and who decided>
```

## Finish

Show the file and ask: "Is this what should be built?" Edit the same file in place for corrections. When the user confirms, set `Status: accepted` and commit it in the work folder following the user's commit conventions. If the build changes what the spec says later, update spec.md rather than letting the two drift. Then say the next step: `/cost-harness:plan <folder name>`.
