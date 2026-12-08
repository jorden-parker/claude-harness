#!/usr/bin/env bun
import { homedir } from "node:os";
import { resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePlan } from "./plan";
import { loadRouting } from "./routing";
import { runChange, defaultClaude, defaultRunChecks, executorPrompt, readyPlan, tail } from "./runner";

const USAGE = `Usage: harness run <change folder> [--dry-run]
       harness prompt <change folder> <step> [--handoff <file>]
       harness checks <change folder> <step>

  run         Run a planned change step by step, routing each step to a model
  --dry-run   Show each step's model ladder and the budget without running
  prompt      Print the brief for one step's executor subagent (used by /harness:run)
  checks      Run the checks for one step's repository; exits non-zero on failure`;

function workFolder(): string {
  return process.env.HARNESS_WORK || join(homedir(), "harness-work");
}

function changeFolder(changeName: string): string {
  return existsSync(changeName) ? resolve(changeName) : join(workFolder(), "changes", changeName);
}

function findStep(changeDir: string, stepNumber: string) {
  const plan = parsePlan(readFileSync(join(changeDir, "plan.md"), "utf8"));
  const step = plan.steps.find((candidate) => candidate.number === Number(stepNumber));
  if (!step) throw new Error(`plan.md has no step ${stepNumber}`);
  return step;
}

function stepCommand(command: string, args: string[]): number {
  const [changeName, stepNumber] = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--handoff");
  if (!changeName || !stepNumber) {
    console.error(`harness ${command} needs a change folder and a step number`);
    return 1;
  }
  const changeDir = changeFolder(changeName);
  const step = findStep(changeDir, stepNumber);
  if (command === "prompt") {
    const handoffIndex = args.indexOf("--handoff");
    console.log(executorPrompt(step, changeDir, handoffIndex >= 0 ? args[handoffIndex + 1] : undefined));
    return 0;
  }
  const repoFolder = join(changeDir, "repos", step.repository);
  const repoPath = readFileSync(join(repoFolder, "path"), "utf8").trim();
  const checks = defaultRunChecks(join(repoFolder, "checks"), repoPath);
  console.log(`${checks.passed ? "PASS" : "FAIL"}: checks for ${step.repository} (${repoPath})\n${tail(checks.output)}`);
  return checks.passed ? 0 : 1;
}

function run(changeName: string | undefined, dryRun: boolean): number {
  const workDir = workFolder();
  if (!changeName) {
    console.error("harness run needs a change folder name, for example 2026-12-08-verbose-flag");
    return 1;
  }
  const changeDir = changeFolder(changeName);
  const routing = loadRouting(workDir);
  if (dryRun) {
    const plan = readyPlan(changeDir);
    if (typeof plan === "string") {
      console.error(`Not ready: ${plan}`);
      return 1;
    }
    for (const step of plan.steps) {
      const ladder = routing.ladders[step.taskType].map((model) => `${model} (${routing.stepEffort[model]}, $${routing.stepBudgetUsd[model]}/call)`).join(" -> ");
      console.log(`step ${step.number} · ${step.repository} · ${step.taskType}: ${ladder}`);
    }
    console.log(`Unattended run budget: $${routing.changeBudgetUsd}. Reviewer: ${routing.reviewerModel} (${routing.stepEffort[routing.reviewerModel]}, $${routing.stepBudgetUsd[routing.reviewerModel]}/call).`);
    return 0;
  }
  const result = runChange({
    changeDir, workDir, routing,
    claude: defaultClaude,
    runChecks: defaultRunChecks,
    now: () => new Date(),
    log: (line) => console.log(line),
  });
  console.log(`${result.status}: ${result.message} (spent $${result.totalCostUsd.toFixed(2)})`);
  return result.status === "done" ? 0 : 1;
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const dryRun = rest.includes("--dry-run");
  if (command === "run") return run(rest.find((arg) => !arg.startsWith("--")), dryRun);
  if (command === "prompt" || command === "checks") return stepCommand(command, rest);
  console.log(USAGE);
  return command ? 1 : 0;
}

process.exit(main(process.argv.slice(2)));
