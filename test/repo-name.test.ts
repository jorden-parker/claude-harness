import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoNameScript = resolve(import.meta.dir, "..", "marketplace", "plugins", "harness", "scripts", "repo-name.sh");

function git(cwd: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function repoName(folder: string) {
  return spawnSync("bash", [repoNameScript, folder], { encoding: "utf8" }).stdout.trim();
}

function repoWithCommit(parent: string, name: string) {
  const folder = join(parent, name);
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q", "-b", "main");
  git(folder, "commit", "-q", "--allow-empty", "-m", "init");
  return folder;
}

describe("repo-name", () => {
  const root = mkdtempSync(join(tmpdir(), "names-"));

  test("names a plain clone after its folder", () => {
    const folder = repoWithCommit(root, "dev-tool");
    expect(repoName(folder)).toBe("dev-tool");
    mkdirSync(join(folder, "src"));
    expect(repoName(join(folder, "src"))).toBe("dev-tool");
  });

  test("names a worktree inside the repository after the main repository", () => {
    const folder = repoWithCommit(root, "api");
    git(folder, "worktree", "add", "-q", "-b", "feature", join(folder, ".bar", "main"));
    expect(repoName(join(folder, ".bar", "main"))).toBe("api");
  });

  test("names a worktree elsewhere on disk after the main repository", () => {
    const folder = repoWithCommit(root, "web");
    git(folder, "worktree", "add", "-q", "-b", "fix", join(root, "elsewhere", "fix-login"));
    expect(repoName(join(root, "elsewhere", "fix-login"))).toBe("web");
  });

  test("names worktrees of a hidden bare repository after its parent folder", () => {
    const source = repoWithCommit(root, "source");
    const project = join(root, "billing");
    mkdirSync(project);
    git(project, "clone", "-q", "--bare", source, ".bare");
    git(join(project, ".bare"), "worktree", "add", "-q", join(project, "main"), "main");
    expect(repoName(join(project, "main"))).toBe("billing");
  });

  test("drops the .git suffix of a bare repository", () => {
    const source = repoWithCommit(root, "origin-src");
    git(root, "clone", "-q", "--bare", source, "payments.git");
    git(join(root, "payments.git"), "worktree", "add", "-q", join(root, "payments-main"), "main");
    expect(repoName(join(root, "payments-main"))).toBe("payments");
  });

  test("prints nothing outside a repository", () => {
    const outside = mkdtempSync(join(tmpdir(), "plain-"));
    expect(repoName(outside)).toBe("");
  });
});
