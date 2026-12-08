import { describe, expect, test, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { install, uninstall, PLUGIN_ID, LEGACY_PLUGIN_ID, type Options, type CommandResult } from "../src/installer";
import { BLOCK_START } from "../src/claude-md";

const employerSettings = {
  model: "opus",
  permissions: { allow: ["Bash(make test)"], deny: ["Read(.env)"] },
  env: { CORP_PROXY: "http://proxy.example:8080" },
  apiKeyHelper: "/usr/local/bin/corp-key",
  extraKnownMarketplaces: { "corp-plugins": { source: { source: "github", repo: "corp/plugins" } } },
};

type Fixture = { home: string; managedDir: string; calls: string[][]; options: (overrides?: Partial<Options>) => Options };

function fakeClaude(calls: string[][], version = "2.1.339 (Claude Code)") {
  return (args: string[]): CommandResult => {
    calls.push(args);
    if (args[0] === "--version") return { status: 0, stdout: version, stderr: "" };
    return { status: 0, stdout: "ok", stderr: "" };
  };
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "harness-test-"));
  const home = join(root, "home");
  const managedDir = join(root, "managed");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(managedDir);
  process.env.HARNESS_MANAGED_DIR = managedDir;
  const calls: string[][] = [];
  return {
    home, managedDir, calls,
    options: (overrides = {}) => ({
      home,
      repoRoot: resolve(import.meta.dir, ".."),
      dryRun: false,
      platform: "linux",
      runClaude: fakeClaude(calls),
      now: new Date("2026-12-08T08:00:00Z"),
      log: () => {},
      ...overrides,
    }),
  };
}

const settingsPath = (home: string) => join(home, ".claude", "settings.json");
const claudeMdPath = (home: string) => join(home, ".claude", "CLAUDE.md");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

let fixture: Fixture;
beforeEach(() => {
  fixture = makeFixture();
});

describe("install", () => {
  test("keeps every existing setting and adds only the harness keys", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify(employerSettings, null, 2));
    install(fixture.options());
    const after = readJson(settingsPath(fixture.home));
    expect(after.model).toBe("opus");
    expect(after.permissions).toEqual(employerSettings.permissions);
    expect(after.apiKeyHelper).toBe("/usr/local/bin/corp-key");
    expect(after.extraKnownMarketplaces).toEqual(employerSettings.extraKnownMarketplaces);
    expect(after.env.CORP_PROXY).toBe("http://proxy.example:8080");
    expect(after.env.HARNESS_WORK).toBe(join(fixture.home, "harness-work"));
    expect(after.attribution).toBe(false);
  });

  test("uses the per-part attribution form on Claude Code older than 2.1.281", () => {
    install(fixture.options({ runClaude: fakeClaude(fixture.calls, "2.1.200 (Claude Code)") }));
    expect(readJson(settingsPath(fixture.home)).attribution).toEqual({ commit: "", pr: "", sessionUrl: false });
  });

  test("backs up the settings file before changing it", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify(employerSettings));
    install(fixture.options());
    const backups = readdirSync(join(fixture.home, ".claude")).filter((name) => name.includes("harness-backup"));
    expect(backups.length).toBe(1);
    expect(readJson(join(fixture.home, ".claude", backups[0]))).toEqual(employerSettings);
  });

  test("adds the marketplace and installs the plugin", () => {
    install(fixture.options());
    expect(fixture.calls).toContainEqual(["plugin", "marketplace", "add", resolve(import.meta.dir, "..")]);
    expect(fixture.calls).toContainEqual(["plugin", "install", PLUGIN_ID]);
  });

  test("updates an already installed plugin to the marketplace's version", () => {
    install(fixture.options());
    const calls = fixture.calls.map((args) => args.join(" "));
    expect(calls.indexOf(`plugin update ${PLUGIN_ID}`)).toBeGreaterThan(calls.indexOf(`plugin install ${PLUGIN_ID}`));
  });

  test("removes the plugin an earlier version installed as cost-harness", () => {
    install(fixture.options());
    expect(fixture.calls).toContainEqual(["plugin", "uninstall", LEGACY_PLUGIN_ID]);
  });

  test("appends the personal rules block after existing CLAUDE.md text", () => {
    writeFileSync(claudeMdPath(fixture.home), "# My notes\n\nKeep this.\n");
    install(fixture.options());
    const text = readFileSync(claudeMdPath(fixture.home), "utf8");
    expect(text.startsWith("# My notes\n\nKeep this.\n")).toBe(true);
    expect(text).toContain(BLOCK_START);
    expect(text).toContain("Conventional commits");
  });

  test("tells Claude not to re-read files it already has", () => {
    install(fixture.options());
    const text = readFileSync(claudeMdPath(fixture.home), "utf8");
    expect(text).toContain("Don't read a file again");
  });

  test("running install twice leaves one block and the original backup values", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify({ attribution: { commit: "mine" } }));
    install(fixture.options());
    install(fixture.options());
    const text = readFileSync(claudeMdPath(fixture.home), "utf8");
    expect(text.split(BLOCK_START).length).toBe(2);
    uninstall(fixture.options());
    expect(readJson(settingsPath(fixture.home)).attribution).toEqual({ commit: "mine" });
  });

  test("refuses a work folder inside a git repository", () => {
    const repo = join(fixture.home, "src", "some-repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    expect(() => install(fixture.options({ workDir: join(repo, "harness-work") }))).toThrow("inside the git repository");
    expect(existsSync(settingsPath(fixture.home))).toBe(false);
  });

  test("creates the work folder as a git repository", () => {
    install(fixture.options());
    const work = join(fixture.home, "harness-work");
    expect(existsSync(join(work, ".git"))).toBe(true);
    expect(existsSync(join(work, "changes"))).toBe(true);
    expect(existsSync(join(work, "repos.md"))).toBe(false);
  });

  test("starts sessions on Opus at low effort when you haven't chosen a model", () => {
    install(fixture.options());
    const settings = readJson(settingsPath(fixture.home));
    expect(settings.model).toBe("opus");
    expect(settings.effortLevel).toBe("low");
    uninstall(fixture.options());
    const after = readJson(settingsPath(fixture.home));
    expect(after.model).toBeUndefined();
    expect(after.effortLevel).toBeUndefined();
  });

  test("keeps a model or effort you or your employer already set, and says so", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify({ model: "sonnet", effortLevel: "high" }));
    const lines: string[] = [];
    install(fixture.options({ log: (line) => lines.push(line) }));
    const settings = readJson(settingsPath(fixture.home));
    expect(settings.model).toBe("sonnet");
    expect(settings.effortLevel).toBe("high");
    expect(lines.join("\n")).toContain("model is already");
    install(fixture.options());
    expect(readJson(settingsPath(fixture.home)).model).toBe("sonnet");
  });

  test("installs the planner, executor and verifier as your own agents, and removes them on uninstall", () => {
    install(fixture.options());
    const agentsDir = join(fixture.home, ".claude", "agents");
    for (const role of ["planner", "executor", "verifier"]) {
      const text = readFileSync(join(agentsDir, `harness-${role}.md`), "utf8");
      expect(text).toContain(`name: harness-${role}`);
    }
    uninstall(fixture.options());
    for (const role of ["planner", "executor", "verifier"]) expect(existsSync(join(agentsDir, `harness-${role}.md`))).toBe(false);
  });

  test("replaces agent files an earlier version installed under the old names", () => {
    const agentsDir = join(fixture.home, ".claude", "agents");
    install(fixture.options());
    const statePath = join(fixture.home, ".claude-harness", "install-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const oldFile = join(agentsDir, "cost-harness-planner.md");
    writeFileSync(oldFile, "old");
    state.createdAgents.push(oldFile);
    writeFileSync(statePath, JSON.stringify(state));
    install(fixture.options());
    expect(existsSync(oldFile)).toBe(false);
    expect(existsSync(join(agentsDir, "harness-planner.md"))).toBe(true);
  });

  test("writes the runner's routing table and permissions file once, keeping your edits", () => {
    install(fixture.options());
    const work = join(fixture.home, "harness-work");
    const routing = readJson(join(work, "routing.json"));
    expect(routing.ladders.debug).toEqual(["haiku", "opus"]);
    const runner = readJson(join(work, "runner-settings.json"));
    expect(runner.sandbox.enabled).toBe(true);
    expect(runner.permissions.allow).toContain(`Edit(/${work}/**)`);
    writeFileSync(join(work, "routing.json"), JSON.stringify({ changeBudgetUsd: 20 }));
    install(fixture.options());
    expect(readJson(join(work, "routing.json"))).toEqual({ changeBudgetUsd: 20 });
  });

  test("dry run changes nothing and runs no plugin commands", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify(employerSettings));
    const lines: string[] = [];
    install(fixture.options({ dryRun: true, log: (line) => lines.push(line) }));
    expect(readJson(settingsPath(fixture.home))).toEqual(employerSettings);
    expect(existsSync(claudeMdPath(fixture.home))).toBe(false);
    expect(existsSync(join(fixture.home, "harness-work"))).toBe(false);
    expect(fixture.calls.filter((args) => args[0] === "plugin")).toEqual([]);
    expect(lines.some((line) => line.includes("attribution"))).toBe(true);
  });

  test("refuses to touch a settings file that isn't valid JSON", () => {
    writeFileSync(settingsPath(fixture.home), "{ not json");
    expect(() => install(fixture.options())).toThrow();
    expect(readFileSync(settingsPath(fixture.home), "utf8")).toBe("{ not json");
  });

  test("warns when managed settings will override the harness", () => {
    writeFileSync(join(fixture.managedDir, "managed-settings.json"), JSON.stringify({ attribution: { commit: "corp" }, allowManagedHooksOnly: true }));
    const lines: string[] = [];
    install(fixture.options({ log: (line) => lines.push(line) }));
    expect(lines.some((line) => line.includes("attribution setting will have no effect"))).toBe(true);
    expect(lines.some((line) => line.includes("hooks won't fire"))).toBe(true);
  });
});

describe("Explore agent", () => {
  const explorePath = (home: string) => join(home, ".claude", "agents", "Explore.md");

  test("install overrides the built-in Explore agent to run on Haiku", () => {
    install(fixture.options());
    const text = readFileSync(explorePath(fixture.home), "utf8");
    expect(text).toContain("name: Explore");
    expect(text).toContain("model: haiku");
    expect(text).toContain("disallowedTools: Edit, Write, NotebookEdit");
    expect(text).toContain("at most five numbered findings");
  });

  test("leaves an existing Explore agent untouched through install and uninstall", () => {
    mkdirSync(join(fixture.home, ".claude", "agents"), { recursive: true });
    writeFileSync(explorePath(fixture.home), "mine");
    install(fixture.options());
    uninstall(fixture.options());
    expect(readFileSync(explorePath(fixture.home), "utf8")).toBe("mine");
  });

  test("uninstall removes the Explore override it added", () => {
    install(fixture.options());
    uninstall(fixture.options());
    expect(existsSync(explorePath(fixture.home))).toBe(false);
  });
});

describe("uninstall", () => {
  test("restores the settings file to its original values", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify(employerSettings));
    install(fixture.options());
    uninstall(fixture.options());
    expect(readJson(settingsPath(fixture.home))).toEqual(employerSettings);
  });

  test("removes the env object it created when nothing else is in it", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify({ model: "sonnet" }));
    install(fixture.options());
    uninstall(fixture.options());
    expect(readJson(settingsPath(fixture.home))).toEqual({ model: "sonnet" });
  });

  test("removes only the harness block from CLAUDE.md", () => {
    writeFileSync(claudeMdPath(fixture.home), "# My notes\n\nKeep this.\n");
    install(fixture.options());
    uninstall(fixture.options());
    expect(readFileSync(claudeMdPath(fixture.home), "utf8")).toBe("# My notes\n\nKeep this.\n");
  });

  test("deletes CLAUDE.md when install created it", () => {
    install(fixture.options());
    uninstall(fixture.options());
    expect(existsSync(claudeMdPath(fixture.home))).toBe(false);
  });

  test("uninstalls the plugin and keeps the work folder", () => {
    install(fixture.options());
    uninstall(fixture.options());
    expect(fixture.calls).toContainEqual(["plugin", "uninstall", PLUGIN_ID]);
    expect(existsSync(join(fixture.home, "harness-work", "changes"))).toBe(true);
  });

  test("leaves the corporate marketplace declaration alone", () => {
    writeFileSync(settingsPath(fixture.home), JSON.stringify(employerSettings));
    install(fixture.options());
    uninstall(fixture.options());
    expect(fixture.calls).toContainEqual(["plugin", "marketplace", "remove", "claude-harness"]);
    expect(fixture.calls.some((args) => args.includes("corp-plugins"))).toBe(false);
  });
});
