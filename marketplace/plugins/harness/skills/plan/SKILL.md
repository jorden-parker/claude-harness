---
name: plan
description: Turn an accepted spec.md into plan.md using the planner agent.
disable-model-invocation: true
context: fork
agent: harness:planner
background: false
argument-hint: "[change folder name]"
---

Write the implementation plan for a change.

The harness work folder is in the `HARNESS_WORK` environment variable; if it is empty, use `~/harness-work`. The change folder is `changes/$ARGUMENTS` inside it. If no folder name was given, use the most recently modified folder under `changes/` whose spec.md says `Status: accepted`.

Name each repository with `"${CLAUDE_PLUGIN_ROOT}/scripts/repo-name.sh" <path>`, which gives the main repository's name even when the path is a worktree. Use that name everywhere, including folder names.

Read its spec.md and intent.md, then read the affected repositories, and write plan.md next to it. For each repository, also write `repos/<repository name>/path` and `repos/<repository name>/checks` in the change folder, and `repos/<repository name>/locked-tests` for a bug fix. Return a summary of under 150 words: the steps, which repository each touches, the main risk, and any open questions. If there are questions, say the plan isn't ready to run until they're answered. Otherwise ask "Run it?" and say the two ways: `/harness:run <change folder name>` runs the steps as subagents in this session, where the user can watch and steer; `harness run <change folder name>` in a terminal runs them unattended with hard spending caps.
