import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve(import.meta.dir, "..", "plugin", "src", "cli.ts");

function setUp(checks: string) {
  const workDir = mkdtempSync(join(tmpdir(), "cli-"));
  const repo = join(workDir, "repo");
  mkdirSync(repo);
  const changeDir = join(workDir, "changes", "2026-12-08-flag");
  mkdirSync(join(changeDir, "repos", "dev-tool"), { recursive: true });
  writeFileSync(join(changeDir, "spec.md"), "Status: accepted\n");
  writeFileSync(join(changeDir, "plan.md"), "# Plan\n\n## Steps\n1. dev-tool · edit · Add the flag\n   Files: src/cli.ts\n\n## Questions\n- none\n");
  writeFileSync(join(changeDir, "repos", "dev-tool", "path"), repo + "\n");
  writeFileSync(join(changeDir, "repos", "dev-tool", "checks"), checks);
  return { workDir, repo, changeDir };
}

function harness(workDir: string, ...args: string[]) {
  return spawnSync("bun", [cli, ...args], { encoding: "utf8", env: { ...process.env, HARNESS_WORK: workDir } });
}

describe("harness prompt", () => {
  test("prints the executor brief for a step, with the handoff when given", () => {
    const { workDir, changeDir } = setUp("true");
    const result = harness(workDir, "prompt", "2026-12-08-flag", "1", "--handoff", "/tmp/h.md");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Add the flag");
    expect(result.stdout).toContain(join(changeDir, "red-run", "step-1.txt"));
    expect(result.stdout).toContain("/tmp/h.md");
  });
});

describe("harness checks", () => {
  test("runs the step's repository checks in that repository and passes", () => {
    const { workDir } = setUp("pwd");
    const result = harness(workDir, "checks", "2026-12-08-flag", "1");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("repo");
  });

  test("fails with the tail of the output", () => {
    const { workDir } = setUp("echo 'expected 2, got 3'; exit 1");
    const result = harness(workDir, "checks", "2026-12-08-flag", "1");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("expected 2, got 3");
  });
});

describe("harness run --dry-run", () => {
  test("shows effective model and effort with partial routing overrides", () => {
    const { workDir } = setUp("true");
    writeFileSync(join(workDir, "routing.json"), JSON.stringify({ stepEffort: { opus: "high" } }));
    const result = harness(workDir, "run", "2026-12-08-flag", "--dry-run");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("sonnet (medium, $2/call) -> opus (high, $4/call)");
    expect(result.stdout).toContain("Reviewer: sonnet (medium, $2/call)");
  });

  test("refuses an unaccepted spec before displaying routing", () => {
    const { workDir, changeDir } = setUp("true");
    writeFileSync(join(changeDir, "spec.md"), "Status: draft\n");
    const result = harness(workDir, "run", "2026-12-08-flag", "--dry-run");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not accepted");
  });
});
