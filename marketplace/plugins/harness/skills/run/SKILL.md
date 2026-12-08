---
name: run
description: Run an accepted harness plan step by step as subagents in this session, so the user can watch and steer. Use after /cost-harness:plan when the user wants to supervise the run.
disable-model-invocation: true
argument-hint: "[change folder name]"
---

Run the plan for change `$ARGUMENTS` as subagents in this conversation. You orchestrate; the `cost-harness-executor` and `cost-harness-verifier` agents do the work. Do not edit code yourself.

## Before starting

1. Run `harness run $ARGUMENTS --dry-run`. It prints each step's model ladder from routing.json and the change budget. If it says the plan isn't ready, stop and say why.
2. Read `routing.json` in the harness work folder (`$HARNESS_WORK`, default `~/harness-work`) for the ladders and the reviewer model.
3. Show the user the steps and ladders in a few lines, then start.

## For each step, in order

Keep a short log: after every action below, append one JSON line to `run-log.jsonl` in the change folder with `time`, `step`, `phase` (execute, checks, review, resume), `model` and `passed` where it applies.

1. **Execute.** Get the brief with `harness prompt $ARGUMENTS <step>` (add `--handoff <file>` when escalating). Start the `cost-harness-executor` agent in the foreground with that brief as its prompt and the `model` parameter set to the first model in the step's ladder. Tell the user which step and model started.
2. **Checks.** When it returns, run `harness checks $ARGUMENTS <step>`. A non-zero exit means the checks failed.
3. **Review**, only if checks pass. Start the `cost-harness-verifier` agent with the reviewer model from routing.json. Give it the change folder, the repository path from `repos/<repository>/path`, the step text, and the commit the step started from (`git rev-parse HEAD` in the repository before step 1 of this step's execute).
4. **Decide**, without asking unless the user stepped in:
   - Checks pass and `VERDICT: pass`: the step is done. Tell the user in one line and go to the next step.
   - `VERDICT: fail` the first time: send the same executor the blocking findings with SendMessage so it continues with its context, then repeat checks and review once.
   - Checks fail, or review fails again after that one resume: write `handoffs/step-<n>-<model>.md` in the change folder with the executor's last report, the failing checks output or the review findings, and what it tried. Then go back to Execute with the next model in the ladder and `--handoff` pointing at that file.
   - No model left in the ladder: stop. Append the step to `benchmark-candidates.md` in the work folder and tell the user what failed and where the handoff is.

## While it runs

The user may interrupt at any point: answer, adjust the step or the model, and carry on from where you were. Keep your own messages to a line per action; the subagents' transcripts hold the detail. Never push.

## Finish

Report each step's model and result, and remind the user to review the diff before merging.
