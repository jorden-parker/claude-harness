---
name: run
description: Run an accepted harness plan step by step as subagents in this session, so the user can watch and steer. Use after /harness:plan when the user wants to supervise the run.
disable-model-invocation: true
argument-hint: "[change folder name]"
---

Run the plan for change `$ARGUMENTS` as subagents in this conversation. You orchestrate; the `harness:executor` and `harness:verifier` agents do the work. Do not edit code yourself.

## Before starting

1. Run `harness run $ARGUMENTS --dry-run`. If the command fails, stop and say why. Its output gives you the effective model and effort for each step's ladder and the reviewer, including defaults for missing settings.
2. Show the user the steps and ladders in a few lines, then start. The displayed dollar limits apply only to unattended runs.

## For each step, in order

Keep a short log: after every action below, append one JSON line to `run-log.jsonl` in the change folder with `time`, `step`, `phase` (execute, checks, review, resume), `model` and `passed` where it applies.

1. **Execute.** Get the brief with `harness prompt $ARGUMENTS <step>` (add `--handoff <file>` when escalating). Start the `harness:executor` agent in the foreground with that brief as its prompt and the `model` and `effort` parameters set to the current rung of the step's ladder. If this Claude Code version lacks either parameter, stop and explain that the requested routing requires an update. Tell the user which step and model started.
2. **Checks.** If the executor completes the step, run `harness checks $ARGUMENTS <step>`. A non-zero exit means the checks failed.
3. **Review**, only if checks pass. Start the `harness:verifier` agent with the reviewer `model` and `effort` from the dry run. Give it the change folder, the repository path from `repos/<repository>/path`, the step text, and the commit the step started from (`git rev-parse HEAD` in the repository before step 1 of this step's execute).
4. **Decide**, without asking unless the user stepped in:
   - A successful review must end with exactly `VERDICT: pass` or `VERDICT: fail` on its last non-empty line. If the verifier fails to run or returns no valid verdict, stop and report the reason and the reviewer output.
   - Checks pass and `VERDICT: pass`: the step is done. Tell the user in one line and go to the next step.
   - `VERDICT: fail` the first time: send the same executor the blocking findings with SendMessage so it continues with its context, then repeat checks and review once.
   - The executor fails or cannot finish, checks fail, or the review returns `VERDICT: fail` again after that one resume: write `handoffs/step-<n>-<model>.md` in the change folder with the executor's last report, the failing checks output or the review findings, and what it tried. Then go back to Execute with the next model in the ladder and `--handoff` pointing at that file.
   - No model left in the ladder: stop. Append the step to `benchmark-candidates.md` in the work folder and tell the user what failed and where the handoff is.

## While it runs

The user may interrupt at any point: answer, adjust the step or the model, and carry on from where you were. Keep your own messages to a line per action; the subagents' transcripts hold the detail. Never push.

## Finish

Report each step's model and result, and remind the user to review the diff before merging.
