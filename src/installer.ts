import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  readSettings, writeSettings, backupFile, getKey, setKey, restoreKey, type PreviousValue,
} from "./settings";
import { installBlock, removeBlock } from "./claude-md";
import { managedSettingsDir, readManagedSettings, managedConflicts } from "./managed";
import { attributionOffValue } from "./version";
import { PERSONAL_RULES } from "./personal-rules";
import { EXPLORE_AGENT } from "./explore-agent";
import { DEFAULT_ROUTING, ROUTING_FILE } from "./routing";
import { RUNNER_SETTINGS_FILE, runnerSettings } from "./runner-settings";

export const MARKETPLACE_NAME = "claude-harness";
export const PLUGIN_ID = `harness@${MARKETPLACE_NAME}`;
// Installed as your own agents in ~/.claude/agents, so they load like any agent you write yourself.
export const HARNESS_AGENT_ROLES = ["planner", "executor", "verifier"] as const;

// Versions 0.3.0 to 0.4.2 named the plugin `cost-harness`.
export const LEGACY_PLUGIN_ID = `cost-harness@${MARKETPLACE_NAME}`;

// Benchmark Dec 8: on exploration, the closest measured task to talking a change through,
// Opus at low effort solved 6 of 6 at $0.12 per task against Sonnet's 6 of 7 at $0.20.
export const MAIN_SESSION_DEFAULTS = { model: "opus", effortLevel: "low" } as const;

export type CommandResult = { status: number; stdout: string; stderr: string };
export type RunClaude = (args: string[]) => CommandResult;

export type Options = {
  home: string;
  repoRoot: string;
  workDir?: string;
  dryRun: boolean;
  platform: NodeJS.Platform;
  runClaude: RunClaude;
  now: Date;
  log: (line: string) => void;
};

type InstallState = {
  version: 1;
  previousSettings: Record<string, PreviousValue>;
  pluginKeysAbsent: string[];
  addedMarketplace: boolean;
  installedPlugin: boolean;
  createdClaudeMd: boolean;
  createdExploreAgent: boolean;
  createdAgents?: string[];
  workDir: string;
};

export function defaultRunClaude(args: string[]): CommandResult {
  const result = spawnSync("claude", args, { encoding: "utf8" });
  if (result.error) return { status: 127, stdout: "", stderr: String(result.error.message) };
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function paths(options: Options) {
  const claudeDir = join(options.home, ".claude");
  return {
    claudeDir,
    settings: join(claudeDir, "settings.json"),
    claudeMd: join(claudeDir, "CLAUDE.md"),
    exploreAgent: join(claudeDir, "agents", "Explore.md"),
    stateDir: join(options.home, ".claude-harness"),
    state: join(options.home, ".claude-harness", "install-state.json"),
    marketplace: options.repoRoot,
    workDir: options.workDir ?? join(options.home, "harness-work"),
  };
}

function readState(statePath: string): InstallState | undefined {
  if (!existsSync(statePath)) return undefined;
  return JSON.parse(readFileSync(statePath, "utf8")) as InstallState;
}

function claudeVersion(runClaude: RunClaude): string | undefined {
  const result = runClaude(["--version"]);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function marketplaceDeclared(settingsPath: string): boolean {
  const declared = readSettings(settingsPath).extraKnownMarketplaces;
  return !!declared && typeof declared === "object" && MARKETPLACE_NAME in (declared as object);
}

function reportManaged(options: Options): void {
  const managed = readManagedSettings(managedSettingsDir(options.platform));
  if (managed.files.length === 0) {
    options.log("No managed settings file found. Settings from your organization's admin console or an MDM profile can't be seen from here; run /status in Claude Code to check.");
    return;
  }
  options.log(`Managed settings found: ${managed.files.join(", ")}. They always take precedence, and the installer never changes them.`);
  for (const warning of managedConflicts(managed.settings)) options.log(`  ! ${warning}`);
}

export function enclosingRepository(folder: string): string | undefined {
  let current = dirname(folder);
  while (true) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export function install(options: Options): void {
  const where = paths(options);
  const repository = enclosingRepository(where.workDir);
  if (repository) {
    throw new Error(`The work folder ${where.workDir} is inside the git repository ${repository}. Choose a folder outside any repository with --work-dir.`);
  }
  const priorState = readState(where.state);
  reportManaged(options);

  const version = claudeVersion(options.runClaude);
  if (!version) options.log("  ! The claude command wasn't found, so the plugin step will be skipped.");
  const harnessSettings: Record<string, unknown> = {
    attribution: attributionOffValue(version),
    "env.HARNESS_WORK": where.workDir,
  };
  const currentSettings = readSettings(where.settings);
  for (const [key, value] of Object.entries(MAIN_SESSION_DEFAULTS)) {
    const ownedByHarness = !!priorState && key in priorState.previousSettings;
    const existing = getKey(currentSettings, key);
    if (ownedByHarness || !existing.present) harnessSettings[key] = value;
    else options.log(`  ! Your ${key} is already ${JSON.stringify(existing.value)}, so it stays. The harness suggests ${JSON.stringify(value)} (/model opus, /effort low).`);
  }

  options.log(options.dryRun ? "Dry run: nothing will be changed." : "Installing claude-harness.");
  options.log(`- Plugin: add marketplace ${where.marketplace} and install ${PLUGIN_ID}`);
  for (const [key, value] of Object.entries(harnessSettings)) {
    options.log(`- ${where.settings}: set ${key} to ${JSON.stringify(value)}`);
  }
  options.log(`- ${where.claudeMd}: add or update the claude-harness block`);
  const exploreAgentOwned = priorState?.createdExploreAgent ?? false;
  const exploreAgentTaken = existsSync(where.exploreAgent) && !exploreAgentOwned;
  if (exploreAgentTaken) {
    options.log(`  ! ${where.exploreAgent} already exists, so Explore keeps its current model. The harness leaves it alone.`);
  } else {
    options.log(`- ${where.exploreAgent}: run the built-in Explore agent on Haiku`);
  }
  options.log(`- ${join(where.claudeDir, "agents")}: add harness-planner, harness-executor and harness-verifier if absent`);
  options.log(`- ${where.workDir}: create the work folder as a git repository if missing`);
  if (options.dryRun) return;

  const pluginKeys = ["enabledPlugins", "extraKnownMarketplaces"];
  const settingsBefore = readSettings(where.settings);
  const pluginKeysAbsent = priorState?.pluginKeysAbsent ?? pluginKeys.filter((key) => !(key in settingsBefore));
  let addedMarketplace = priorState?.addedMarketplace ?? false;
  let installedPlugin = priorState?.installedPlugin ?? false;
  if (version) {
    const alreadyDeclared = marketplaceDeclared(where.settings);
    const add = options.runClaude(["plugin", "marketplace", "add", where.marketplace]);
    if (add.status !== 0) throw new Error(`Adding the marketplace failed: ${add.stderr || add.stdout}`);
    addedMarketplace = addedMarketplace || !alreadyDeclared;
    const installed = options.runClaude(["plugin", "install", PLUGIN_ID]);
    if (installed.status !== 0) throw new Error(`Installing the plugin failed: ${installed.stderr || installed.stdout}`);
    installedPlugin = true;
    // install is a no-op when the plugin is already installed; update moves it to the version just added.
    options.runClaude(["plugin", "update", PLUGIN_ID]);
    if (options.runClaude(["plugin", "uninstall", LEGACY_PLUGIN_ID]).status === 0) options.log(`Removed the old plugin ${LEGACY_PLUGIN_ID}.`);
  }

  mkdirSync(where.claudeDir, { recursive: true });
  const settings = readSettings(where.settings);
  const backup = backupFile(where.settings, options.now);
  if (backup) options.log(`Backed up settings to ${backup}`);
  const previousSettings: Record<string, PreviousValue> = { ...(priorState?.previousSettings ?? {}) };
  for (const [key, value] of Object.entries(harnessSettings)) {
    if (!(key in previousSettings)) previousSettings[key] = getKey(settings, key);
    setKey(settings, key, value);
  }
  writeSettings(where.settings, settings);

  const createdClaudeMd = priorState?.createdClaudeMd ?? !existsSync(where.claudeMd);
  installBlock(where.claudeMd, PERSONAL_RULES);

  if (!exploreAgentTaken) {
    mkdirSync(dirname(where.exploreAgent), { recursive: true });
    writeFileSync(where.exploreAgent, EXPLORE_AGENT);
  }
  const createdExploreAgent = !exploreAgentTaken;

  for (const oldAgent of priorState?.createdAgents ?? []) {
    if (existsSync(oldAgent) && !HARNESS_AGENT_ROLES.some((role) => oldAgent.endsWith(`/harness-${role}.md`))) {
      unlinkSync(oldAgent);
      options.log(`Removed the old agent file ${oldAgent}.`);
    }
  }
  const createdAgents: string[] = [];
  for (const role of HARNESS_AGENT_ROLES) {
    const target = join(where.claudeDir, "agents", `harness-${role}.md`);
    const ownedBefore = priorState?.createdAgents?.includes(target) ?? false;
    if (existsSync(target) && !ownedBefore) {
      options.log(`  ! ${target} already exists and is left alone.`);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(options.repoRoot, "agents", `${role}.md`), "utf8"));
    createdAgents.push(target);
  }

  createWorkDir(where.workDir);

  mkdirSync(where.stateDir, { recursive: true });
  const state: InstallState = {
    version: 1, previousSettings, pluginKeysAbsent, addedMarketplace, installedPlugin, createdClaudeMd, createdExploreAgent, createdAgents, workDir: where.workDir,
  };
  writeFileSync(where.state, JSON.stringify(state, null, 2) + "\n");
  options.log("Done. Start a new Claude Code session, then run /harness:intent.");
}

function createWorkDir(workDir: string): void {
  mkdirSync(join(workDir, "changes"), { recursive: true });
  const readme = join(workDir, "README.md");
  if (!existsSync(readme)) {
    writeFileSync(readme, "# Harness work\n\nOne folder per change under changes/, holding intent.md, spec.md, plan.md and run records.\nrouting.json sets which model runs each task type, and the spending caps. runner-settings.json sets what runner sessions may do.\n");
  }
  const routing = join(workDir, ROUTING_FILE);
  if (!existsSync(routing)) writeFileSync(routing, JSON.stringify(DEFAULT_ROUTING, null, 2) + "\n");
  const runner = join(workDir, RUNNER_SETTINGS_FILE);
  if (!existsSync(runner)) writeFileSync(runner, JSON.stringify(runnerSettings(workDir), null, 2) + "\n");
  const keep = join(workDir, "changes", ".gitkeep");
  if (!existsSync(keep)) writeFileSync(keep, "");
  if (!existsSync(join(workDir, ".git"))) spawnSync("git", ["init", "-q", workDir]);
}

export function uninstall(options: Options): void {
  const where = paths(options);
  const state = readState(where.state);
  if (!state) {
    options.log("claude-harness isn't installed for this home folder (no install record found).");
    return;
  }
  options.log(options.dryRun ? "Dry run: nothing will be changed." : "Uninstalling claude-harness.");
  if (state.installedPlugin) options.log(`- Plugin: uninstall ${PLUGIN_ID}`);
  if (state.addedMarketplace) options.log(`- Plugin: remove marketplace ${MARKETPLACE_NAME}`);
  for (const [key, previous] of Object.entries(state.previousSettings)) {
    const action = previous.present ? `restore ${JSON.stringify(previous.value)}` : "remove";
    options.log(`- ${where.settings}: ${key}: ${action}`);
  }
  options.log(`- ${where.claudeMd}: remove the claude-harness block`);
  if (state.createdExploreAgent) options.log(`- ${where.exploreAgent}: remove, so Explore goes back to the session's model`);
  options.log(`- ${state.workDir}: kept, because it holds your change history`);
  if (options.dryRun) return;

  if (state.installedPlugin) {
    options.runClaude(["plugin", "uninstall", LEGACY_PLUGIN_ID]);
    const removed = options.runClaude(["plugin", "uninstall", PLUGIN_ID]);
    if (removed.status !== 0) options.log(`  ! Plugin uninstall reported: ${removed.stderr || removed.stdout}`);
  }
  if (state.addedMarketplace) {
    const removed = options.runClaude(["plugin", "marketplace", "remove", MARKETPLACE_NAME]);
    if (removed.status !== 0) options.log(`  ! Marketplace removal reported: ${removed.stderr || removed.stdout}`);
  }

  const settings = readSettings(where.settings);
  const backup = backupFile(where.settings, options.now);
  if (backup) options.log(`Backed up settings to ${backup}`);
  for (const [key, previous] of Object.entries(state.previousSettings)) restoreKey(settings, key, previous);
  for (const key of state.pluginKeysAbsent ?? []) {
    const value = settings[key];
    if (value && typeof value === "object" && Object.keys(value).length === 0) delete settings[key];
  }
  writeSettings(where.settings, settings);

  removeBlock(where.claudeMd, state.createdClaudeMd);
  if (state.createdExploreAgent && existsSync(where.exploreAgent)) unlinkSync(where.exploreAgent);
  for (const agentFile of state.createdAgents ?? []) if (existsSync(agentFile)) unlinkSync(agentFile);
  unlinkSync(where.state);
  options.log("Done.");
}

function gitIn(repoRoot: string, ...args: string[]): CommandResult {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  return { status: result.status ?? 1, stdout: (result.stdout ?? "").trim(), stderr: (result.stderr ?? "").trim() };
}

// Runs install from the freshly pulled code in a new process, so one update applies everything it brought.
function reinstallFromPulledCode(repoRoot: string): void {
  const result = spawnSync(process.execPath, [join(repoRoot, "src", "cli.ts"), "install"], { stdio: "inherit", env: process.env });
  if (result.status !== 0) throw new Error("install from the updated code failed; run harness install");
}

export function update(options: Options, reinstall: (repoRoot: string) => void = reinstallFromPulledCode): void {
  const repoRoot = options.repoRoot;
  const branch = gitIn(repoRoot, "branch", "--show-current").stdout;
  if (branch !== "main") {
    if (gitIn(repoRoot, "status", "--porcelain").stdout) throw new Error(`the clone is on ${branch} with uncommitted changes; commit or stash them, then run update again`);
    options.log(`Switching the clone from ${branch} to main.`);
    const checkout = gitIn(repoRoot, "checkout", "-q", "main");
    if (checkout.status !== 0) throw new Error(`git checkout main failed: ${checkout.stderr}`);
  }
  const pull = gitIn(repoRoot, "pull", "--ff-only", "-q");
  if (pull.status !== 0) throw new Error(`git pull failed: ${pull.stderr}`);
  options.log(`Clone is at ${gitIn(repoRoot, "log", "-1", "--format=%h %s").stdout}.`);

  const marketplace = options.runClaude(["plugin", "marketplace", "update", MARKETPLACE_NAME]);
  if (marketplace.status !== 0) options.log(`  ! claude plugin marketplace update: ${(marketplace.stderr || marketplace.stdout).trim()}`);
  if (options.runClaude(["plugin", "uninstall", LEGACY_PLUGIN_ID]).status === 0) options.log(`Removed the old plugin name ${LEGACY_PLUGIN_ID}.`);
  options.runClaude(["plugin", "update", PLUGIN_ID]);

  reinstall(repoRoot);
  options.log("Updated. In a session that is already open, run /reload-plugins.");
}
