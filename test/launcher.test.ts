import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

test("runs the CLI directly and through a relative launcher symlink", () => {
  const launcher = resolve(import.meta.dir, "..", "plugin", "bin", "harness");
  const directory = mkdtempSync(join(tmpdir(), "harness launcher "));
  try {
    symlinkSync(relative(realpathSync(directory), launcher), join(directory, "harness"));
    for (const executable of [launcher, join(directory, "harness")]) {
      const result = spawnSync(executable, [], { cwd: directory, encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Usage: harness run");
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});
