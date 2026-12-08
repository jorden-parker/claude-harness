import { beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const scripts = resolve(import.meta.dir, "..", "marketplace", "plugins", "harness", "scripts");

function git(cwd: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function runHook(script: string, input: object, env: Record<string, string>) {
  return spawnSync("bash", [join(scripts, script)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent", ...env },
  });
}

interface Fixture {
  workDir: string;
  repo: string;
  worktree: string;
  addChange(slug: string, files: { checks?: string; lockedTests?: string[] }, done?: boolean): void;
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "hooks-"));
  const workDir = join(root, "harness-work");
  const repo = join(root, "dev-tool");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  const worktree = join(repo, ".bar", "main");
  git(repo, "worktree", "add", "-q", "-b", "feature", worktree);
  return {
    workDir,
    repo,
    worktree,
    addChange(slug, files, done = false) {
      const repoFolder = join(workDir, "changes", slug, "repos", "dev-tool");
      mkdirSync(repoFolder, { recursive: true });
      if (files.checks) writeFileSync(join(repoFolder, "checks"), files.checks);
      if (files.lockedTests) writeFileSync(join(repoFolder, "locked-tests"), files.lockedTests.join("\n") + "\n");
      if (done) writeFileSync(join(workDir, "changes", slug, "DONE"), "");
    },
  };
}

describe("test-lock hook", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = makeFixture();
  });

  test("does nothing when no open change locks tests", () => {
    const result = runHook("test-lock.sh", { tool_input: { file_path: join(fixture.repo, "test/bug.test.ts") } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(0);
  });

  test("blocks an edit to a locked test with a reason", () => {
    fixture.addChange("2026-12-08-fix-crash", { lockedTests: ["test/bug.test.ts"] });
    const result = runHook("test-lock.sh", { tool_name: "Edit", tool_input: { file_path: join(fixture.repo, "test/bug.test.ts"), old_string: "a" } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("locked");
  });

  test("blocks the same test in a worktree of the repository", () => {
    fixture.addChange("2026-12-08-fix-crash", { lockedTests: ["test/bug.test.ts"] });
    const result = runHook("test-lock.sh", { tool_input: { file_path: join(fixture.worktree, "test/bug.test.ts") } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.worktree });
    expect(result.status).toBe(2);
  });

  test("allows edits to other files", () => {
    fixture.addChange("2026-12-08-fix-crash", { lockedTests: ["test/bug.test.ts"] });
    const result = runHook("test-lock.sh", { tool_input: { file_path: join(fixture.repo, "src/bug.ts") } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(0);
  });

  test("resolves relative paths against the project folder", () => {
    fixture.addChange("2026-12-08-fix-crash", { lockedTests: ["test/bug.test.ts"] });
    const result = runHook("test-lock.sh", { tool_input: { file_path: "test/bug.test.ts" } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(2);
  });

  test("ignores a change marked done", () => {
    fixture.addChange("2026-12-08-fix-crash", { lockedTests: ["test/bug.test.ts"] }, true);
    const result = runHook("test-lock.sh", { tool_input: { file_path: join(fixture.repo, "test/bug.test.ts") } }, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(0);
  });
});

describe("run-checks hook", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = makeFixture();
  });

  test("does nothing outside a planned change", () => {
    expect(runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo }).status).toBe(0);
  });

  test("lets Claude stop when the checks pass", () => {
    fixture.addChange("2026-12-08-add-flag", { checks: "true" });
    expect(runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo }).status).toBe(0);
  });

  test("sends Claude back with the failure output when checks fail", () => {
    fixture.addChange("2026-12-08-add-flag", { checks: "echo 'expected 2, got 3'; exit 1" });
    const result = runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("expected 2, got 3");
  });

  test("runs the checks at the root of the worktree Claude is working in", () => {
    fixture.addChange("2026-12-08-add-flag", { checks: "pwd; exit 1" });
    mkdirSync(join(fixture.worktree, "src"));
    const result = runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: join(fixture.worktree, "src") });
    expect(result.stderr).toContain(join(".bar", "main") + "\n");
  });

  test("uses the newest open change for the repository", () => {
    fixture.addChange("2026-12-01-earlier", { checks: "echo earlier-change; exit 1" });
    fixture.addChange("2026-12-08-latest", { checks: "echo latest-change; exit 1" });
    fixture.addChange("2026-12-09-finished", { checks: "echo finished-change; exit 1" }, true);
    const result = runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: fixture.repo });
    expect(result.stderr).toContain("latest-change");
    expect(result.stderr).not.toContain("earlier-change");
    expect(result.stderr).not.toContain("finished-change");
  });

  test("does nothing outside a repository", () => {
    const outside = mkdtempSync(join(tmpdir(), "plain-"));
    expect(runHook("run-checks.sh", {}, { HARNESS_WORK: fixture.workDir, CLAUDE_PROJECT_DIR: outside }).status).toBe(0);
  });
});
