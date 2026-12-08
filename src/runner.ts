import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parsePlan, type PlanStep } from "./plan";
import type { Model, Routing } from "./routing";
import { RUNNER_SETTINGS_FILE, runnerSettings } from "./runner-settings";

export type ClaudeCall = { args: string[]; cwd: string };
export type ClaudeOutput = { status: number; stdout: string; stderr: string };
export type ChecksResult = { passed: boolean; output: string };

export type RunOptions = {
  changeDir: string;
  workDir: string;
  routing: Routing;
  claude: (call: ClaudeCall) => ClaudeOutput;
  runChecks: (checksFile: string, repoPath: string) => ChecksResult;
  now: () => Date;
  log: (line: string) => void;
};

export type RunStatus = "done" | "needs-you" | "over-budget" | "refused";
export type RunResult = { status: RunStatus; totalCostUsd: number; message: string };

type SessionResult = { sessionId?: string; costUsd: number; text: string; ok: boolean };

const CHECKS_OUTPUT_LINES = 80;

export function defaultClaude(call: ClaudeCall): ClaudeOutput {
  const result = spawnSync("claude", call.args, { cwd: call.cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) return { status: 127, stdout: "", stderr: result.error.message };
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function defaultRunChecks(checksFile: string, repoPath: string): ChecksResult {
  const result = spawnSync("bash", [checksFile], { cwd: repoPath, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return { passed: result.status === 0, output };
}

export function tail(text: string, lines = CHECKS_OUTPUT_LINES): string {
  return text.trimEnd().split("\n").slice(-lines).join("\n");
}

function statusLine(markdown: string): string | undefined {
  return markdown.match(/^Status:\s*(\w+)/m)?.[1];
}

function gitOutput(cwd: string, ...args: string[]): string {
  return spawnSync("git", args, { cwd, encoding: "utf8" }).stdout.trim();
}

function parseSession(output: ClaudeOutput): SessionResult {
  try {
    const json = JSON.parse(output.stdout);
    return {
      sessionId: json.session_id,
      costUsd: Number(json.total_cost_usd ?? 0),
      text: String(json.result ?? ""),
      ok: output.status === 0 && json.subtype === "success" && !json.is_error,
    };
  } catch {
    return { costUsd: 0, text: `${output.stdout}\n${output.stderr}`.trim(), ok: false };
  }
}

export function executorPrompt(step: PlanStep, changeDir: string, handoff?: string): string {
  const lines = [
    `You are carrying out step ${step.number} of a planned change. Work only on this step.`,
    "",
    step.body,
    "",
    `Read ${join(changeDir, "spec.md")} and ${join(changeDir, "plan.md")} first. Follow this repository's own guidance (its CLAUDE.md and the plan's Repository guidance).`,
    `Tests first: write the step's tests, run them and see them fail, and save the command and its failing output to ${join(changeDir, "red-run", `step-${step.number}.txt`)} before you implement. A bug fix's reproducing test must not change after that.`,
    "When the checks pass, commit the step following the commit conventions you were given. Do not push.",
    "Finish with two lines: what you changed, and the check command with its result.",
  ];
  if (handoff) {
    lines.push("", `A cheaper model tried this step first and did not finish it. Its work is still in the working tree. Read ${handoff} before you start, then continue from there or undo what is wrong.`);
  }
  return lines.join("\n");
}

function reviewPrompt(step: PlanStep, changeDir: string, repoPath: string, startCommit: string): string {
  return [
    `Review step ${step.number} of the change in ${changeDir}.`,
    `Repository: ${repoPath}. The step started at commit ${startCommit}; review \`git diff ${startCommit}\`.`,
    "",
    step.body,
  ].join("\n");
}

function writeHandoff(path: string, model: Model, step: PlanStep, session: SessionResult, checks?: ChecksResult, review?: string): void {
  const parts = [
    `# Handoff: step ${step.number} from ${model}`,
    "",
    "## What the last attempt reported",
    session.text || "(nothing)",
  ];
  if (checks && !checks.passed) parts.push("", "## Checks output (failing)", "```", tail(checks.output), "```");
  if (review) parts.push("", "## Review findings", review);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, parts.join("\n") + "\n");
}

export function runChange(options: RunOptions): RunResult {
  const { changeDir, routing } = options;
  const change = basename(changeDir);
  let totalCostUsd = 0;

  const refuse = (message: string): RunResult => {
    options.log(`harness: ${message}`);
    return { status: "refused", totalCostUsd, message };
  };

  const specPath = join(changeDir, "spec.md");
  const planPath = join(changeDir, "plan.md");
  if (!existsSync(specPath) || statusLine(readFileSync(specPath, "utf8")) !== "accepted") return refuse("spec.md is missing or not accepted. Run /cost-harness:spec first.");
  if (!existsSync(planPath)) return refuse("plan.md is missing. Run /cost-harness:plan first.");
  if (existsSync(join(changeDir, "DONE"))) return refuse("this change is marked DONE.");
  const plan = parsePlan(readFileSync(planPath, "utf8"));
  if (plan.openQuestions.length > 0) return refuse(`plan.md has open questions: ${plan.openQuestions.join("; ")}`);
  if (plan.steps.length === 0) return refuse("plan.md has no steps in the form `1. <repository> · <task type> · <what to do>`.");

  const baseSettings = existsSync(join(options.workDir, RUNNER_SETTINGS_FILE))
    ? JSON.parse(readFileSync(join(options.workDir, RUNNER_SETTINGS_FILE), "utf8"))
    : runnerSettings(options.workDir);

  const logEntry = (entry: object) => {
    appendFileSync(join(changeDir, "run-log.jsonl"), JSON.stringify({ time: options.now().toISOString(), ...entry }) + "\n");
  };

  const settingsFor = (repository: string, repoPath: string): string => {
    const gitDir = gitOutput(repoPath, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const settings = structuredClone(baseSettings);
    settings.sandbox ??= {};
    settings.sandbox.filesystem ??= {};
    settings.sandbox.filesystem.allowWrite = [...(settings.sandbox.filesystem.allowWrite ?? []), ...(gitDir ? [gitDir] : [])];
    const path = join(changeDir, "runs", `settings-${repository}.json`);
    mkdirSync(join(changeDir, "runs"), { recursive: true });
    writeFileSync(path, JSON.stringify(settings, null, 2));
    return path;
  };

  for (const step of plan.steps) {
    const repoFolder = join(changeDir, "repos", step.repository);
    const pathFile = join(repoFolder, "path");
    const checksFile = join(repoFolder, "checks");
    if (!existsSync(pathFile) || !existsSync(checksFile)) return refuse(`repos/${step.repository}/path and repos/${step.repository}/checks must exist for step ${step.number}.`);
    const repoPath = readFileSync(pathFile, "utf8").trim();
    const settingsPath = settingsFor(step.repository, repoPath);
    const startCommit = gitOutput(repoPath, "rev-parse", "HEAD");
    const ladder = routing.ladders[step.taskType];
    let handoff: string | undefined;
    let stepDone = false;

    for (const model of ladder) {
      const callClaude = (prompt: string, callModel: Model, extra: string[]): SessionResult | undefined => {
        const remaining = routing.changeBudgetUsd - totalCostUsd;
        if (remaining <= 0) return undefined;
        const cap = Math.min(routing.stepBudgetUsd[callModel], remaining);
        const args = ["-p", prompt, "--model", callModel, "--effort", routing.stepEffort[callModel], "--output-format", "json", "--max-budget-usd", String(cap), "--permission-mode", "dontAsk", "--settings", settingsPath, ...extra];
        const session = parseSession(options.claude({ args, cwd: repoPath }));
        totalCostUsd += session.costUsd;
        return session;
      };

      const checksNow = (): ChecksResult => {
        const checks = options.runChecks(checksFile, repoPath);
        logEntry({ step: step.number, phase: "checks", model, passed: checks.passed });
        return checks;
      };

      const review = (): { passed: boolean; text: string } | undefined => {
        const session = callClaude(reviewPrompt(step, changeDir, repoPath, startCommit), routing.reviewerModel, ["--agent", "cost-harness-verifier"]);
        if (!session) return undefined;
        const passed = /VERDICT:\s*pass/i.test(session.text);
        logEntry({ step: step.number, phase: "review", model: routing.reviewerModel, costUsd: session.costUsd, passed });
        return { passed, text: session.text };
      };

      options.log(`step ${step.number} (${step.taskType}) on ${model}`);
      const session = callClaude(executorPrompt(step, changeDir, handoff), model, []);
      if (!session) return { status: "over-budget", totalCostUsd, message: `The $${routing.changeBudgetUsd} change budget is spent, at step ${step.number}.` };
      logEntry({ step: step.number, phase: "execute", model, costUsd: session.costUsd, ok: session.ok, sessionId: session.sessionId });

      let checks = checksNow();
      let reviewText: string | undefined;
      if (checks.passed) {
        let verdict = review();
        if (!verdict) return { status: "over-budget", totalCostUsd, message: `The $${routing.changeBudgetUsd} change budget is spent, at step ${step.number}.` };
        if (!verdict.passed && session.sessionId) {
          const resumePrompt = `A fresh-context reviewer found problems with this step. Fix the blocking findings, rerun the checks, and commit.\n\n${verdict.text}`;
          const resumed = callClaude(resumePrompt, model, ["--resume", session.sessionId]);
          if (!resumed) return { status: "over-budget", totalCostUsd, message: `The $${routing.changeBudgetUsd} change budget is spent, at step ${step.number}.` };
          logEntry({ step: step.number, phase: "resume", model, costUsd: resumed.costUsd, ok: resumed.ok, sessionId: resumed.sessionId });
          checks = checksNow();
          verdict = checks.passed ? review() : { passed: false, text: verdict.text };
          if (!verdict) return { status: "over-budget", totalCostUsd, message: `The $${routing.changeBudgetUsd} change budget is spent, at step ${step.number}.` };
        }
        if (verdict.passed) {
          stepDone = true;
          break;
        }
        reviewText = verdict.text;
      }

      handoff = join(changeDir, "handoffs", `step-${step.number}-${model}.md`);
      writeHandoff(handoff, model, step, session, checks, reviewText);
    }

    if (!stepDone) {
      appendFileSync(join(options.workDir, "benchmark-candidates.md"), `- ${options.now().toISOString().slice(0, 10)} ${change} step ${step.number} (${step.taskType}): failed on ${ladder.join(", ")}. Handoffs and run-log.jsonl are in the change folder.\n`);
      return { status: "needs-you", totalCostUsd, message: `Step ${step.number} failed on every model (${ladder.join(", ")}). The last handoff is ${handoff}.` };
    }
  }

  return { status: "done", totalCostUsd, message: `All ${plan.steps.length} steps passed checks and review for $${totalCostUsd.toFixed(2)}. Review the diff before merging.` };
}
