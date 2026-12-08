import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const scripts = resolve(import.meta.dir, "..", "marketplace", "plugins", "harness", "scripts");

function runHook(script: string, input: object, env: Record<string, string>) {
  return spawnSync("bash", [join(scripts, script)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
  });
}

describe("test-lock hook", () => {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  const lockFile = join(dir, "locked");
  writeFileSync(lockFile, "/repo/test/bug.test.ts\n");

  test("does nothing outside a bug-fix run", () => {
    const result = runHook("test-lock.sh", { tool_input: { file_path: "/repo/test/bug.test.ts" } }, {});
    expect(result.status).toBe(0);
  });

  test("blocks an edit to a locked test with a reason", () => {
    const result = runHook("test-lock.sh", { tool_name: "Edit", tool_input: { file_path: "/repo/test/bug.test.ts", old_string: "a" } }, { HARNESS_TEST_LOCK: lockFile });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("locked");
  });

  test("allows edits to other files during a bug-fix run", () => {
    const result = runHook("test-lock.sh", { tool_input: { file_path: "/repo/src/bug.ts" } }, { HARNESS_TEST_LOCK: lockFile });
    expect(result.status).toBe(0);
  });

  test("resolves relative paths against the project folder", () => {
    const result = runHook("test-lock.sh", { tool_input: { file_path: "test/bug.test.ts" } }, { HARNESS_TEST_LOCK: lockFile, CLAUDE_PROJECT_DIR: "/repo" });
    expect(result.status).toBe(2);
  });
});

describe("run-checks hook", () => {
  test("does nothing when no checks are set", () => {
    expect(runHook("run-checks.sh", {}, {}).status).toBe(0);
  });

  test("lets Claude stop when the checks pass", () => {
    expect(runHook("run-checks.sh", {}, { HARNESS_CHECKS: "true" }).status).toBe(0);
  });

  test("sends Claude back with the failure output when checks fail", () => {
    const result = runHook("run-checks.sh", {}, { HARNESS_CHECKS: "echo 'expected 2, got 3'; exit 1" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("expected 2, got 3");
  });
});
