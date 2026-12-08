# claude-harness

A Claude Code harness for doing work on the cheapest model that can do it reliably, with checks that decide when to bring in a stronger one.

It installs the planning skills, the planner and verifier agents, two hooks, personal coding rules, attribution settings, and a runner that sends each planned step to the cheapest model that can do it.

## Install

Needs [Bun](https://bun.sh) and Claude Code.

```sh
git clone https://github.com/jorden-parker/claude-harness.git ~/src/claude-harness
cd ~/src/claude-harness
bun link                    # puts the `harness` command on your PATH (~/.bun/bin)
harness install --dry-run   # shows every change, makes none
harness install
```

To remove everything the installer added and restore your earlier settings: `harness uninstall` (also takes `--dry-run`). Your harness-work folder is kept.

Keep the clone where it is: Claude Code loads the plugin from this folder.

To update: `harness update`. It switches the clone to `main`, pulls, refreshes the plugin (`claude plugin marketplace update claude-harness` and `claude plugin update cost-harness@claude-harness`), and reapplies the install. Then start a new session, or run `/reload-plugins` in an open one.

Install does six things:

1. Reports managed settings from your organization that would override or block part of the harness. It never changes them. Settings delivered by the admin console or an MDM profile aren't visible to the installer; run `/status` in Claude Code to see them.
2. Installs the `harness` plugin from this repository's marketplace.
3. Backs up `~/.claude/settings.json` and sets only its own keys: `attribution` off (commits, pull requests and the session link), `env.HARNESS_WORK`, and, only if you have not set them already, `model: opus` with `effortLevel: low` for the main session. Every other setting is left as it was.
4. Adds personal rules to `~/.claude/CLAUDE.md` inside a marked block: self-describing names, no comments that restate code, tests first, short lowercase conventional commits.
5. Writes `~/.claude/agents/Explore.md`, which replaces Claude Code's built-in Explore agent with the same agent on Haiku, as the [subagent docs](https://code.claude.com/docs/en/sub-agents#built-in-subagents) suggest. If you already have an Explore agent there, it is left alone. It also writes `cost-harness-planner`, `cost-harness-executor` and `cost-harness-verifier` there as your own agents, so they show in `/agents` and you can ask for them by name, for example "use the cost-harness-planner agent to plan changes/2026-12-08-subtract".
6. Creates `~/harness-work` (or `--work-dir <path>`) as a git repository for intent, spec and plan files, outside any code repository.

## How the hooks find their commands

The planner reads each repository's own guidance (CLAUDE.md, CONTRIBUTING, build files, CI) and writes, in the harness work folder:

```
changes/<date>-<slug>/repos/<repository>/checks         the check commands, run from the repository root
changes/<date>-<slug>/repos/<repository>/locked-tests   bug fixes only: reproducing tests, relative paths
```

`<repository>` is always the main repository's name, also when you work in a worktree, so `~/src/dev-tool/.bar/main` files under `dev-tool`. The hooks use the newest change for the repository that has no `DONE` file, and do nothing outside a planned change. Create an empty `DONE` file in a change folder once it's merged; `/cost-harness:intent` asks about open ones.

## Running a change

Two ways to run an accepted plan:

- **Supervised: `/cost-harness:run <change>`** in Claude Code. Your session starts an `executor` subagent per step on the model from `routing.json`, runs the checks, has the `verifier` review, resumes the executor once with review findings, and escalates with a handoff, all in front of you so you can interrupt and steer. Subagents use your session's permissions, and there is no hard dollar cap per step (each executor stops after 80 turns).
- **Unattended: `harness run <change>`** in a terminal, described below, with sandboxed sessions and hard spending caps.

```
/cost-harness:intent  ->  /cost-harness:spec  ->  /cost-harness:plan  ->  harness run <change folder>
```

`harness run <change> --dry-run` shows each step's model ladder and spending caps. For each step the runner:

1. Starts `claude -p` in the step's repository on the first model in its ladder, with `--permission-mode dontAsk`, `--max-budget-usd` and the runner settings file.
2. Runs the repository's checks. If they fail, it writes a handoff file and moves one model up.
3. When checks pass, runs the `verifier` agent once in a fresh session. If it fails the step, the runner resumes the same session once with the findings; if it still fails, it moves one model up with a handoff.
4. Stops for you if the top model fails (and adds the step to `benchmark-candidates.md`), or when the change budget is spent.

Every call is logged to `run-log.jsonl` in the change folder. Steps are committed but never pushed; review the diff before merging.

Two files in the work folder control it. The installer writes them once and never overwrites your edits:

- `routing.json`: the model ladder for each task type (explore, tests, edit, debug), per-step caps (Haiku $0.50, Sonnet $2, Opus $4), the $10 change cap, and the reviewer model. The defaults come from interim benchmark results: Haiku first everywhere, escalating straight to Opus; Sonnet was never the cheapest fix.
- `runner-settings.json`: what runner sessions may do. Bash runs only inside the sandbox; edits are allowed in the repository and the work folder; `.env` files, `~/.ssh`, `~/.aws`, `git push` and web access are denied. Your own and your employer's settings still apply on top, and managed settings always win.

## Uninstall

```sh
harness uninstall --dry-run
harness uninstall
```

Removes the plugin, the CLAUDE.md block and the Explore override it added, and puts the two settings back to what they were before install. The work folder stays, because it holds your change history.

## What's in the plugin

| Piece | What it does |
| --- | --- |
| `/cost-harness:intent` | Talks a change through and writes `changes/<date-slug>/intent.md` in the work folder |
| `/cost-harness:spec` | Turns the accepted intent into `spec.md`: requirements, design, edge cases, acceptance criteria, applying each repository's guidance |
| `/cost-harness:plan` | Runs the planner agent on Opus to write `plan.md` from the accepted spec: steps per repository, tests to write first, check commands |
| `cost-harness-planner` agent | Reads code, writes only plan.md |
| `cost-harness-verifier` agent | Reviews a finished step in a fresh context against spec.md and plan.md, runs the app when the repository documents how, and includes a security pass. Blocks only on correctness and security findings with evidence; style goes to notes |
| Test lock hook | During a bug fix, blocks edits to the reproducing tests the planner listed in the change folder |
| Check hook | When Claude tries to finish, runs the repository's checks from the change folder and sends it back on failure |

Both hooks do nothing in ordinary sessions; the runner turns them on per step.

## Tests

```sh
bun test
```
