import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parsePlan, type Plan, type PlanStep } from "./plan";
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

type SessionResult = { sessionId?: string; costUsd?: number; text: string; ok: boolean };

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
    const cost = json.total_cost_usd;
    const ok = output.status === 0 && json.subtype === "success" && json.is_error === false;
    const diagnostics = Array.isArray(json.errors) ? json.errors.join("\n") : "";
    return {
      sessionId: typeof json.session_id === "string" ? json.session_id : undefined,
      costUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : undefined,
      text: ok ? String(json.result ?? "") : [json.result, diagnostics, output.stderr].filter(Boolean).join("\n") || String(json.subtype ?? ""),
      ok,
    };
  } catch {
    return { text: `${output.stdout}\n${output.stderr}`.trim(), ok: false };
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

export function readyPlan(changeDir: string): Plan | string {
  const specPath = join(changeDir, "spec.md");
  const planPath = join(changeDir, "plan.md");
  if (!existsSync(specPath) || statusLine(readFileSync(specPath, "utf8")) !== "accepted") return "spec.md is missing or not accepted. Run /harness:spec first.";
  if (!existsSync(planPath)) return "plan.md is missing. Run /harness:plan first.";
  if (existsSync(join(changeDir, "DONE"))) return "this change is marked DONE.";
  const plan = parsePlan(readFileSync(planPath, "utf8"));
  if (plan.openQuestions.length > 0) return `plan.md has open questions: ${plan.openQuestions.join("; ")}`;
  if (plan.steps.length === 0) return "plan.md has no steps in the form `1. <repository> · <task type> · <what to do>`.";
  return plan;
}

function reviewVerdict(session: SessionResult): "VERDICT: pass" | "VERDICT: fail" | undefined {
  if (!session.ok) return undefined;
  const verdict = session.text.trimEnd().split("\n").at(-1)?.trim();
  if (verdict === "VERDICT: pass" || verdict === "VERDICT: fail") return verdict;
}

export function runChange(options: RunOptions): RunResult {
  const { changeDir, routing } = options;
  const change = basename(changeDir);
  let totalCostUsd = 0;

  const refuse = (message: string): RunResult => {
    options.log(`harness: ${message}`);
    return { status: "refused", totalCostUsd, message };
  };

  const plan = readyPlan(changeDir);
  if (typeof plan === "string") return refuse(plan);

  if (!Number.isFinite(routing.changeBudgetUsd) || routing.changeBudgetUsd <= 0) return refuse("changeBudgetUsd must be a finite, positive dollar amount.");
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
      const callClaude = (
        phase: "execute" | "resume" | "review", prompt: string, callModel: Model,
        extra: string[], previousCost = 0,
      ): SessionResult | RunResult => {
        const remaining = routing.changeBudgetUsd - totalCostUsd;
        if (remaining <= 0) {
          return { status: "over-budget", totalCostUsd, message: `The $${routing.changeBudgetUsd} run budget is spent, at step ${step.number}.` };
        }
        const callBudget = routing.stepBudgetUsd[callModel];
        if (!Number.isFinite(callBudget) || callBudget <= 0) return refuse(`stepBudgetUsd for ${callModel} must be a finite, positive dollar amount.`);
        const cap = Math.min(callBudget, remaining);
        const args = ["-p", prompt, "--model", callModel, "--effort", routing.stepEffort[callModel], "--output-format", "json", "--max-budget-usd", String(cap), "--permission-mode", "dontAsk", "--settings", settingsPath, ...extra];
        const session = parseSession(options.claude({ args, cwd: repoPath }));
        // Claude's reported session total includes earlier calls when resuming.
        const costUsd = session.costUsd === undefined || session.costUsd < previousCost ? null : session.costUsd - previousCost;
        const passed = phase === "review" ? reviewVerdict(session) === "VERDICT: pass" : undefined;
        logEntry({ step: step.number, phase, model: callModel, costUsd, ok: session.ok, sessionId: session.sessionId, passed });
        if (costUsd === null) {
          const path = join(changeDir, "handoffs", `step-${step.number}-${phase}-${callModel}.md`);
          writeHandoff(path, callModel, step, session);
          return { status: "needs-you", totalCostUsd, message: `Claude did not report a usable cost for step ${step.number} (${phase}). The reported spend excludes this call. See ${path}.` };
        }
        totalCostUsd += costUsd;
        return session;
      };

      const checksNow = (): ChecksResult => {
        const checks = options.runChecks(checksFile, repoPath);
        logEntry({ step: step.number, phase: "checks", model, passed: checks.passed });
        return checks;
      };

      const review = (): { passed: boolean; text: string } | RunResult => {
        const session = callClaude("review", reviewPrompt(step, changeDir, repoPath, startCommit), routing.reviewerModel, ["--agent", "harness:verifier"]);
        if ("status" in session) return session;
        const verdict = reviewVerdict(session);
        if (!verdict) {
          const path = join(changeDir, "handoffs", `step-${step.number}-review-${routing.reviewerModel}.md`);
          writeHandoff(path, routing.reviewerModel, step, session);
          return { status: "needs-you", totalCostUsd, message: `The verifier did not complete with a valid verdict for step ${step.number}. See ${path}.` };
        }
        return { passed: verdict === "VERDICT: pass", text: session.text };
      };

      options.log(`step ${step.number} (${step.taskType}) on ${model}`);
      const execution = callClaude("execute", executorPrompt(step, changeDir, handoff), model, []);
      if ("status" in execution) return execution;
      let session = execution;
      let checks = session.ok ? checksNow() : undefined;
      let reviewText: string | undefined;
      if (checks?.passed) {
        let verdict = review();
        if ("status" in verdict) return verdict;
        if (!verdict.passed && session.sessionId) {
          const resumePrompt = `A fresh-context reviewer found problems with this step. Fix the blocking findings, rerun the checks, and commit.\n\n${verdict.text}`;
          const resumed = callClaude("resume", resumePrompt, model, ["--resume", session.sessionId], session.costUsd);
          if ("status" in resumed) return resumed;
          session = resumed;
          checks = session.ok ? checksNow() : undefined;
          if (checks?.passed) verdict = review();
          if ("status" in verdict) return verdict;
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
