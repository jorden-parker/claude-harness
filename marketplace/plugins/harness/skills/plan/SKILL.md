---
name: plan
description: Turn an accepted intent.md into plan.md using the planner agent.
disable-model-invocation: true
context: fork
agent: harness:planner
background: false
argument-hint: "[change folder name]"
---

Write the implementation plan for a change.

The harness work folder is in the `HARNESS_WORK` environment variable; if it is empty, use `~/harness-work`. The change folder is `changes/$ARGUMENTS` inside it. If no folder name was given, use the most recently modified folder under `changes/` whose intent.md says `Status: accepted`.

Read its intent.md, then read the affected repositories, and write plan.md next to it. Return a summary of under 150 words: the steps, which repository each touches, and the main risk.
