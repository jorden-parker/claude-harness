---
name: plan
description: Turn an accepted spec.md into plan.md by starting the planner agent as a subagent you can watch.
disable-model-invocation: true
argument-hint: "[change folder name]"
---

Get the implementation plan for a change written by the planner subagent. Don't plan or read the code yourself.

1. Find the change folder. The harness work folder is in the `HARNESS_WORK` environment variable; if it is empty, use `~/harness-work`. The change folder is `changes/$ARGUMENTS` inside it. If no folder name was given, use the most recently modified folder under `changes/` whose spec.md says `Status: accepted`. If spec.md isn't accepted, stop and point to `/cost-harness:spec`.
2. Delegate to the `cost-harness-planner` subagent in the foreground, so the user can watch it work and step in. Its prompt:
   - The absolute path of the change folder, and that it should read spec.md and intent.md there and write plan.md next to them.
   - That it should name each repository with `"${CLAUDE_PLUGIN_ROOT}/scripts/repo-name.sh" <path>`, which gives the main repository's name even when the path is a worktree, and use that name everywhere, including folder names.
   - That for each repository it should also write `repos/<repository name>/path` and `repos/<repository name>/checks` in the change folder, and `repos/<repository name>/locked-tests` for a bug fix.
   - That it should end with a summary of under 150 words: the steps, which repository each touches, the main risk, and any open questions.
3. When it returns, show its summary. If there are questions, ask them and say the plan isn't ready to run until they're answered; send the answers back to the same planner with SendMessage so it updates plan.md. Otherwise ask "Run it?" and give the two ways: `/cost-harness:run <change folder name>` runs the steps as subagents in this session, where the user can watch and steer; `harness run <change folder name>` in a terminal runs them unattended with hard spending caps.
