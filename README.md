# claude-harness

A Claude Code plugin for planning and running changes. By default, Opus writes the plan, Sonnet starts each implementation step, and Opus takes over when execution, checks, or review require escalation.

## Install

Needs [Bun](https://bun.sh) and Claude Code.

```sh
claude plugin marketplace add jorden-parker/claude-harness
claude plugin install harness@claude-harness
```

The plugin puts the `harness` command on the Bash tool's PATH while it is enabled. To use `harness run` from your own terminal, clone this repository and run `bun link` in it.

To update: `claude plugin marketplace update claude-harness && claude plugin update harness@claude-harness`, then start a new session or run `/reload-plugins`. To remove: `claude plugin uninstall harness@claude-harness`.

For the settings that go with it (attribution off, Opus at low effort, personal coding rules, Explore on Haiku), see [claude-defaults](https://github.com/jorden-parker/claude-defaults).

The work folder is `$HARNESS_WORK`, or `~/harness-work` when that is unset. `/harness:intent` creates it as a git repository on first use.

## How the hooks find their commands

The planner reads each repository's own guidance (CLAUDE.md, CONTRIBUTING, build files, CI) and writes, in the harness work folder:

```
changes/<date>-<slug>/repos/<repository>/checks         the check commands, run from the repository root
changes/<date>-<slug>/repos/<repository>/locked-tests   bug fixes only: reproducing tests, relative paths
```

`<repository>` is always the main repository's name, also when you work in a worktree, so `~/src/dev-tool/.bar/main` files under `dev-tool`. The hooks use the newest change for the repository that has no `DONE` file, and do nothing outside a planned change. Create an empty `DONE` file in a change folder once it's merged; `/harness:intent` asks about open ones.

## Running a change

Two ways to run an accepted plan:

- **Supervised: `/harness:run <change>`** in Claude Code. Your session starts an `executor` subagent per step on the model from `routing.json`, runs the checks, has the `verifier` review, resumes the executor once with review findings, and escalates with a handoff, all in front of you so you can interrupt and steer. Subagents use your session's permissions, and the unattended spending limits do not apply (each executor stops after 80 turns).
- **Unattended: `harness run <change>`** in a terminal, described below, with sandboxed Claude sessions and estimated spending limits.

```
/harness:intent  ->  /harness:spec  ->  /harness:plan  ->  harness run <change folder>
```

`harness run <change> --dry-run` shows each step's model and effort ladder, the reviewer, and estimated spending limits. For each step the runner:

1. Starts `claude -p` in the step's repository on the first model in its ladder, with `--permission-mode dontAsk`, `--max-budget-usd` and the runner settings file.
2. Runs the repository's checks after a successful executor call. If the executor or checks fail, it writes a handoff and moves to the next model.
3. When checks pass, runs the `verifier` in a fresh session. Completion requires a successful review whose final line is `VERDICT: pass`. A `VERDICT: fail` result gives the same executor one chance to fix the findings before escalation.
4. Stops if the top model fails (and adds the step to `benchmark-candidates.md`), the verifier cannot return a valid verdict, the reported cost is unavailable, or the run budget is spent.

The runner limits each execution, review and repair call to the smaller of its model's call limit and the remaining run budget. A resumed session reports cumulative cost, so the runner counts only the increase since its first call. Each invocation starts a fresh budget. Claude Code uses a client-side estimate and spending can exceed a limit before the CLI stops. [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference#flags)

Every call is logged to `run-log.jsonl` in the change folder. Steps are committed but never pushed; review the diff before merging.

Two optional files in the work folder override the defaults:

- `routing.json` sets each task type's model ladder, per-model call limits (`stepBudgetUsd`), per-model effort (`stepEffort`), the run budget (`changeBudgetUsd`), and the reviewer (`reviewerModel`). Every default ladder starts at Sonnet and escalates to Opus. The reviewer defaults to Sonnet and effort defaults to medium. Unattended limits are $2 per Sonnet call and $4 per Opus call, with $10 per run. You can still opt into Haiku in an override, with a default call limit of $0.50. Supervised model and effort overrides use the Agent tool and require Claude Code v2.1.292 or later. [Subagent effort settings](https://code.claude.com/docs/en/sub-agents#choose-an-effort-level)
- `runner-settings.json`: what runner sessions may do. Bash runs only inside the sandbox; edits are allowed in the repository and the work folder; `.env` files, `~/.ssh`, `~/.aws`, `git push` and web access are denied. Your own and your employer's settings still apply on top, and managed settings always win.

## What's in the plugin

| Piece | What it does |
| --- | --- |
| `/harness:intent` | Talks a change through and writes `changes/<date-slug>/intent.md` in the work folder |
| `/harness:spec` | Turns the accepted intent into `spec.md`: requirements, design, edge cases, acceptance criteria, applying each repository's guidance |
| `/harness:plan` | Runs the planner agent on Opus to write `plan.md` from the accepted spec: steps per repository, tests to write first, check commands |
| `harness:planner` agent | Reads code, writes only plan.md |
| `harness:verifier` agent | Reviews a finished step in a fresh context against spec.md and plan.md, runs the app when the repository documents how, and includes a security pass. Blocks only on correctness and security findings with evidence; style goes to notes |
| Test lock hook | During a bug fix, blocks edits to the reproducing tests the planner listed in the change folder |
| Check hook | When Claude tries to finish, runs the repository's checks from the change folder and sends it back on failure |

Both hooks do nothing in ordinary sessions; the runner turns them on per step.

## Tests

```sh
bun test
```
