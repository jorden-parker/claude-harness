#!/usr/bin/env bun
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { install, uninstall, update, defaultRunClaude, type Options } from "./installer";
import { parsePlan } from "./plan";
import { loadRouting } from "./routing";
import { runChange, defaultClaude, defaultRunChecks, executorPrompt, tail } from "./runner";

const USAGE = `Usage: harness <install|uninstall> [--dry-run] [--work-dir <path>]
       harness update
       harness run <change folder> [--dry-run]
       harness prompt <change folder> <step> [--handoff <file>]
       harness checks <change folder> <step>

  install     Install the harness plugin, settings and personal rules
  uninstall   Remove everything install added, restoring earlier values
  update      Pull the latest harness onto main, refresh the plugin and reapply install
  --dry-run   Show what would change without changing anything
  --work-dir  Where to keep harness working files (default: ~/harness-work)
  run         Run a planned change step by step, routing each step to a model
  prompt      Print the brief for one step's executor subagent (used by /cost-harness:run)
  checks      Run the checks for one step's repository; exits non-zero on failure`;

function workFolder(): string {
  return process.env.HARNESS_WORK || join(process.env.HARNESS_HOME ?? homedir(), "harness-work");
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
  const workDir = process.env.HARNESS_WORK || join(process.env.HARNESS_HOME ?? homedir(), "harness-work");
  if (!changeName) {
    console.error("harness run needs a change folder name, for example 2026-12-08-verbose-flag");
    return 1;
  }
  const changeDir = existsSync(changeName) ? resolve(changeName) : join(workDir, "changes", changeName);
  const routing = loadRouting(workDir);
  if (dryRun) {
    const plan = parsePlan(readFileSync(join(changeDir, "plan.md"), "utf8"));
    for (const step of plan.steps) {
      const ladder = routing.ladders[step.taskType].map((model) => `${model} ($${routing.stepBudgetUsd[model]})`).join(" -> ");
      console.log(`step ${step.number} · ${step.repository} · ${step.taskType}: ${ladder}`);
    }
    console.log(`Change budget: $${routing.changeBudgetUsd}. Reviewer: ${routing.reviewerModel}.`);
    if (plan.openQuestions.length > 0) console.log("Not ready: plan.md has open questions.");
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
  const workDirIndex = rest.indexOf("--work-dir");
  const workDir = workDirIndex >= 0 ? rest[workDirIndex + 1] : undefined;
  if (workDirIndex >= 0 && !workDir) {
    console.error("--work-dir needs a path");
    return 1;
  }

  const options: Options = {
    home: process.env.HARNESS_HOME ?? homedir(),
    repoRoot: resolve(dirname(import.meta.path), ".."),
    workDir: workDir ? resolve(workDir) : undefined,
    dryRun,
    platform: process.platform,
    runClaude: defaultRunClaude,
    now: new Date(),
    log: (line) => console.log(line),
  };

  try {
    if (command === "install") install(options);
    else if (command === "uninstall") uninstall(options);
    else if (command === "update") update(options);
    else {
      console.log(USAGE);
      return command ? 1 : 0;
    }
  } catch (error) {
    console.error(`harness: ${(error as Error).message}`);
    return 1;
  }
  return 0;
}

process.exit(main(process.argv.slice(2)));
