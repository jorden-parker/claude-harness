import { beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlan } from "../plugin/src/plan";
import { DEFAULT_ROUTING, loadRouting } from "../plugin/src/routing";
import { runnerSettings } from "../plugin/src/runner-settings";
import { runChange, type ClaudeCall, type RunOptions } from "../plugin/src/runner";

const PLAN = `# Plan: add verbose flag (from spec.md 2026-12-08)

## Repository guidance
- dev-tool: bun test (\`package.json:7\`)

## Steps
1. dev-tool · tests · Add tests for the --verbose flag
   Files: test/cli.test.ts
   Tests first: test/cli.test.ts covers --verbose
   Checks: bun test
2. dev-tool · edit · Implement the --verbose flag
   Files: src/cli.ts
   Tests first: none, step 1 wrote them
   Checks: bun test

## Questions
- none

## Risks
None.
`;

function git(cwd: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

type FakeBehaviour = {
  checksPassAfter?: (calls: ClaudeCall[]) => boolean;
  verdict?: (call: ClaudeCall, calls: ClaudeCall[]) => "pass" | "fail";
  cost?: number;
  sessionFails?: (call: ClaudeCall) => boolean;
  reviewText?: string;
};

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "runner-"));
  const workDir = join(root, "harness-work");
  const repo = join(root, "dev-tool");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  const changeDir = join(workDir, "changes", "2026-12-08-verbose-flag");
  mkdirSync(join(changeDir, "repos", "dev-tool"), { recursive: true });
  writeFileSync(join(changeDir, "intent.md"), "# Intent: verbose flag\nStatus: accepted\n");
  writeFileSync(join(changeDir, "spec.md"), "# Spec: verbose flag\nStatus: accepted\n");
  writeFileSync(join(changeDir, "plan.md"), PLAN);
  writeFileSync(join(changeDir, "repos", "dev-tool", "path"), repo + "\n");
  writeFileSync(join(changeDir, "repos", "dev-tool", "checks"), "bun test\n");
  const calls: ClaudeCall[] = [];
  const logs: string[] = [];

  function options(behaviour: FakeBehaviour = {}): RunOptions {
    return {
      changeDir,
      workDir,
      routing: DEFAULT_ROUTING,
      claude: (call) => {
        calls.push(call);
        const isReview = call.args.includes("--agent");
        const verdict = isReview ? (behaviour.verdict?.(call, calls) ?? "pass") : undefined;
        const result = isReview ? (behaviour.reviewText ?? `Blocking: none\nVERDICT: ${verdict}`) : "done";
        const failed = behaviour.sessionFails?.(call) ?? false;
        const cost = (behaviour.cost ?? 0.1) * (call.args.includes("--resume") ? 2 : 1);
        return {
          status: failed ? 1 : 0,
          stdout: JSON.stringify({ type: "result", subtype: failed ? "error_during_execution" : "success", is_error: failed, result, session_id: `session-${calls.length}`, total_cost_usd: cost }),
          stderr: "",
        };
      },
      runChecks: () => {
        const pass = behaviour.checksPassAfter ? behaviour.checksPassAfter(calls) : true;
        return { passed: pass, output: pass ? "4 pass" : "expected 2, got 3" };
      },
      now: () => new Date("2026-12-08T09:00:00Z"),
      log: (line) => logs.push(line),
    };
  }
  return { root, workDir, repo, changeDir, calls, logs, options };
}

const modelOf = (call: ClaudeCall) => call.args[call.args.indexOf("--model") + 1];
const executorCalls = (calls: ClaudeCall[]) => calls.filter((call) => !call.args.includes("--agent"));

describe("parsePlan", () => {
  test("reads each step's repository, task type and task", () => {
    const plan = parsePlan(PLAN);
    expect(plan.steps.map((step) => [step.number, step.repository, step.taskType])).toEqual([[1, "dev-tool", "tests"], [2, "dev-tool", "edit"]]);
    expect(plan.steps[1].task).toBe("Implement the --verbose flag");
    expect(plan.steps[1].body).toContain("Files: src/cli.ts");
  });

  test("treats 'none' as no open questions", () => {
    expect(parsePlan(PLAN).openQuestions).toEqual([]);
    expect(parsePlan(PLAN.replace("- none", "- Should --verbose imply --debug?")).openQuestions).toEqual(["Should --verbose imply --debug?"]);
  });
});

describe("routing", () => {
  test("starts every task type on Sonnet and escalates straight to Opus", () => {
    for (const ladder of Object.values(DEFAULT_ROUTING.ladders)) expect(ladder).toEqual(["sonnet", "opus"]);
    expect(DEFAULT_ROUTING.stepBudgetUsd).toEqual({ haiku: 0.5, sonnet: 2, opus: 4 });
    expect(DEFAULT_ROUTING.changeBudgetUsd).toBe(10);
  });

  test("reads routing.json from the work folder so results can retune it", () => {
    const dir = mkdtempSync(join(tmpdir(), "routing-"));
    writeFileSync(join(dir, "routing.json"), JSON.stringify({ ...DEFAULT_ROUTING, ladders: { ...DEFAULT_ROUTING.ladders, edit: ["haiku", "sonnet", "opus"] } }));
    expect(loadRouting(dir).ladders.edit).toEqual(["haiku", "sonnet", "opus"]);
    expect(loadRouting(mkdtempSync(join(tmpdir(), "empty-")))).toEqual(DEFAULT_ROUTING);
  });
});

describe("runner settings", () => {
  test("sandboxes commands, allows edits only in the repository and work folder, and denies secrets and pushes", () => {
    const settings = runnerSettings("/home/me/harness-work") as any;
    expect(settings.sandbox).toMatchObject({ enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false });
    expect(settings.permissions.allow).toContain("Edit(./**)");
    expect(settings.permissions.allow).toContain("Edit(//home/me/harness-work/**)");
    expect(settings.permissions.deny).toContain("Bash(git push *)");
    expect(settings.permissions.deny).toContain("Read(**/.env)");
  });
});

describe("runChange", () => {
  let fixture: ReturnType<typeof makeFixture>;
  beforeEach(() => {
    fixture = makeFixture();
  });

  test("runs each step on Sonnet first with its budget cap, without prompts, in the repository", () => {
    const result = runChange(fixture.options());
    expect(result.status).toBe("done");
    const executors = executorCalls(fixture.calls);
    expect(executors.map(modelOf)).toEqual(["sonnet", "sonnet"]);
    const first = executors[0];
    expect(first.cwd).toBe(fixture.repo);
    expect(first.args).toContain("-p");
    expect(first.args[first.args.indexOf("--max-budget-usd") + 1]).toBe("2");
    expect(first.args[first.args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(first.args[first.args.indexOf("--output-format") + 1]).toBe("json");
    expect(first.args).toContain("--settings");
    expect(first.args[first.args.indexOf("--effort") + 1]).toBe("medium");
  });

  test("tells the executor the step, the files to read and where to save the failing test run", () => {
    runChange(fixture.options());
    const prompt = executorCalls(fixture.calls)[0].args[1];
    expect(prompt).toContain("Add tests for the --verbose flag");
    expect(prompt).toContain(join(fixture.changeDir, "spec.md"));
    expect(prompt).toContain(join(fixture.changeDir, "red-run", "step-1.txt"));
  });

  test("reviews each step in a fresh session with the verifier after checks pass", () => {
    runChange(fixture.options());
    const reviews = fixture.calls.filter((call) => call.args.includes("--agent"));
    expect(reviews.length).toBe(2);
    expect(reviews[0].args[reviews[0].args.indexOf("--agent") + 1]).toBe("harness:verifier");
    expect(reviews[0].args).not.toContain("--resume");
  });

  test("escalates one tier with a handoff file when checks still fail", () => {
    const result = runChange(fixture.options({ checksPassAfter: (calls) => executorCalls(calls).length >= 2 }));
    expect(result.status).toBe("done");
    const executors = executorCalls(fixture.calls);
    expect(executors.slice(0, 2).map(modelOf)).toEqual(["sonnet", "opus"]);
    const handoff = join(fixture.changeDir, "handoffs", "step-1-sonnet.md");
    expect(readFileSync(handoff, "utf8")).toContain("expected 2, got 3");
    expect(executors[1].args[1]).toContain(handoff);
  });

  test("resumes the same session once with the review findings before escalating", () => {
    let reviews = 0;
    runChange(fixture.options({ verdict: () => (++reviews === 1 ? "fail" : "pass") }));
    const executors = executorCalls(fixture.calls);
    expect(executors[1].args).toContain("--resume");
    expect(executors[1].args[executors[1].args.indexOf("--resume") + 1]).toBe("session-1");
    expect(modelOf(executors[1])).toBe("sonnet");
    expect(executors[1].args[1]).toContain("VERDICT: fail");
    const lines = readFileSync(join(fixture.changeDir, "run-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.find((line) => line.phase === "resume").costUsd).toBe(0.1);
  });

  test("escalates when the review still fails after the resume", () => {
    let reviews = 0;
    runChange(fixture.options({ verdict: () => (++reviews <= 2 ? "fail" : "pass") }));
    expect(executorCalls(fixture.calls).slice(0, 3).map(modelOf)).toEqual(["sonnet", "sonnet", "opus"]);
  });

  test("stops for you when Opus fails, and records the step as a benchmark candidate", () => {
    const result = runChange(fixture.options({ checksPassAfter: () => false }));
    expect(result.status).toBe("needs-you");
    expect(executorCalls(fixture.calls).map(modelOf)).toEqual(["sonnet", "opus"]);
    expect(readFileSync(join(fixture.workDir, "benchmark-candidates.md"), "utf8")).toContain("2026-12-08-verbose-flag step 1");
  });

  test("escalates a failed executor even if the checks would pass", () => {
    const result = runChange(fixture.options({ sessionFails: (call) => !call.args.includes("--agent") && modelOf(call) === "sonnet" }));
    expect(result.status).toBe("done");
    expect(fixture.calls.slice(0, 3).map(modelOf)).toEqual(["sonnet", "opus", "sonnet"]);
    expect(fixture.calls[1].args[1]).toContain("step-1-sonnet.md");
  });

  test("escalates a failed repair and preserves its diagnostics", () => {
    let reviews = 0;
    const result = runChange(fixture.options({
      verdict: () => (++reviews === 1 ? "fail" : "pass"),
      sessionFails: (call) => call.args.includes("--resume"),
    }));
    expect(result.status).toBe("done");
    expect(executorCalls(fixture.calls).slice(0, 3).map(modelOf)).toEqual(["sonnet", "sonnet", "opus"]);
    expect(fixture.calls[3].args[1]).toContain("step-1-sonnet.md");
  });

  test("does not accept a pass from a failed session or outside the final verdict line", () => {
    for (const behaviour of [
      { sessionFails: (call: ClaudeCall) => call.args.includes("--agent") },
      { reviewText: "Quoted example: VERDICT: pass\nNo verdict yet." },
      { reviewText: "VERDICT: passing would require another check" },
    ]) {
      const reviewFixture = makeFixture();
      const result = runChange(reviewFixture.options(behaviour));
      expect(result.status).toBe("needs-you");
      expect(result.message).toContain("valid verdict");
      expect(reviewFixture.calls).toHaveLength(2);
    }
  });

  test("stops spending if a Claude call returns no usable cost", () => {
    const options = fixture.options();
    const claude = options.claude;
    options.claude = (call) => ({ ...claude(call), stdout: "not JSON" });
    const result = runChange(options);
    expect(result.status).toBe("needs-you");
    expect(result.message).toContain("reported spend excludes this call");
    expect(fixture.calls).toHaveLength(1);
  });

  test("debug steps go from Sonnet straight to Opus", () => {
    writeFileSync(join(fixture.changeDir, "plan.md"), PLAN.replace("dev-tool · tests ·", "dev-tool · debug ·"));
    runChange(fixture.options({ checksPassAfter: () => false }));
    expect(executorCalls(fixture.calls).map(modelOf)).toEqual(["sonnet", "opus"]);
  });

  test("stops when the change budget is spent", () => {
    const result = runChange(fixture.options({ cost: 10, checksPassAfter: () => false }));
    expect(result.status).toBe("over-budget");
    const caps = executorCalls(fixture.calls).map((call) => Number(call.args[call.args.indexOf("--max-budget-usd") + 1]));
    expect(caps).toEqual([2]);
  });

  test("writes a run log line for every call", () => {
    runChange(fixture.options());
    const lines = readFileSync(join(fixture.changeDir, "run-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map((line) => line.phase)).toEqual(["execute", "checks", "review", "execute", "checks", "review"]);
    expect(lines[0]).toMatchObject({ step: 1, model: "sonnet", costUsd: 0.1 });
  });

  test("refuses a plan with open questions or a spec that isn't accepted", () => {
    writeFileSync(join(fixture.changeDir, "plan.md"), PLAN.replace("- none", "- Should --verbose imply --debug?"));
    expect(runChange(fixture.options()).status).toBe("refused");
    writeFileSync(join(fixture.changeDir, "plan.md"), PLAN);
    writeFileSync(join(fixture.changeDir, "spec.md"), "# Spec\nStatus: draft\n");
    expect(runChange(fixture.options()).status).toBe("refused");
    expect(fixture.calls.length).toBe(0);
  });

  test("lets the sandbox write to the repository's git folder, also from a worktree", () => {
    const worktree = join(fixture.root, "verbose-worktree");
    git(fixture.repo, "worktree", "add", "-q", "-b", "verbose", worktree);
    writeFileSync(join(fixture.changeDir, "repos", "dev-tool", "path"), worktree + "\n");
    runChange(fixture.options());
    const settingsPath = executorCalls(fixture.calls)[0].args[executorCalls(fixture.calls)[0].args.indexOf("--settings") + 1];
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(settings.sandbox.filesystem.allowWrite).toContain(join(realpathSync(fixture.repo), ".git"));
    expect(existsSync(settingsPath)).toBe(true);
  });
});
