import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { update, MARKETPLACE_NAME, PLUGIN_ID, LEGACY_PLUGIN_ID, type CommandResult } from "../src/installer";

function git(cwd: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

test("update moves an old branch clone to main, pulls, and refreshes the plugin", () => {
  const root = mkdtempSync(join(tmpdir(), "update-"));
  const origin = join(root, "origin");
  mkdirSync(origin);
  cpSync(resolve(import.meta.dir, "..", "marketplace"), join(origin, "marketplace"), { recursive: true });
  cpSync(resolve(import.meta.dir, "..", "agents"), join(origin, "agents"), { recursive: true });
  cpSync(resolve(import.meta.dir, "..", ".claude-plugin"), join(origin, ".claude-plugin"), { recursive: true });
  git(origin, "init", "-q", "-b", "main");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "init");
  git(origin, "branch", "feat/runner");
  const clone = join(root, "clone");
  git(root, "clone", "-q", "-b", "feat/runner", origin, clone);
  writeFileSync(join(origin, "NEW.md"), "new\n");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "feat: new skill");

  const home = join(root, "home");
  mkdirSync(join(home, ".claude"), { recursive: true });
  const calls: string[][] = [];
  const runClaude = (args: string[]): CommandResult => {
    calls.push(args);
    return { status: 0, stdout: args[0] === "--version" ? "2.1.339 (Claude Code)" : "ok", stderr: "" };
  };
  const lines: string[] = [];
  let reinstalledFrom = "";
  update({ home, repoRoot: clone, dryRun: false, platform: "linux", runClaude, now: new Date(), log: (line) => lines.push(line) }, (root) => { reinstalledFrom = root; });
  expect(reinstalledFrom).toBe(clone);

  expect(git(clone, "branch", "--show-current")).toBe("main");
  expect(git(clone, "log", "-1", "--format=%s")).toBe("feat: new skill");
  expect(calls).toContainEqual(["plugin", "marketplace", "update", MARKETPLACE_NAME]);
  expect(calls).toContainEqual(["plugin", "uninstall", LEGACY_PLUGIN_ID]);
  expect(PLUGIN_ID).toBe("harness@claude-harness");
  expect(LEGACY_PLUGIN_ID).toBe("cost-harness@claude-harness");
  expect(lines.join("\n")).toContain("/reload-plugins");
});
