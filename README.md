# claude-harness

A Claude Code harness for doing work on the cheapest model that can do it reliably, with checks that decide when to bring in a stronger one.

A Claude Code plugin with the planning skills, the planner, executor and verifier agents, two hooks, and a runner that sends each planned step to the cheapest model that can do it.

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

- **Supervised: `/harness:run <change>`** in Claude Code. Your session starts an `executor` subagent per step on the model from `routing.json`, runs the checks, has the `verifier` review, resumes the executor once with review findings, and escalates with a handoff, all in front of you so you can interrupt and steer. Subagents use your session's permissions, and there is no hard dollar cap per step (each executor stops after 80 turns).
- **Unattended: `harness run <change>`** in a terminal, described below, with sandboxed sessions and hard spending caps.

```
/harness:intent  ->  /harness:spec  ->  /harness:plan  ->  harness run <change folder>
```

`harness run <change> --dry-run` shows each step's model ladder and spending caps. For each step the runner:

1. Starts `claude -p` in the step's repository on the first model in its ladder, with `--permission-mode dontAsk`, `--max-budget-usd` and the runner settings file.
2. Runs the repository's checks. If they fail, it writes a handoff file and moves one model up.
3. When checks pass, runs the `verifier` agent once in a fresh session. If it fails the step, the runner resumes the same session once with the findings; if it still fails, it moves one model up with a handoff.
4. Stops for you if the top model fails (and adds the step to `benchmark-candidates.md`), or when the change budget is spent.

Every call is logged to `run-log.jsonl` in the change folder. Steps are committed but never pushed; review the diff before merging.

Two optional files in the work folder override the defaults:

- `routing.json`: the model ladder for each task type (explore, tests, edit, debug), per-step caps (Haiku $0.50, Sonnet $2, Opus $4), the $10 change cap, and the reviewer model. The defaults come from interim benchmark results: Haiku first everywhere, escalating straight to Opus; Sonnet was never the cheapest fix.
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
