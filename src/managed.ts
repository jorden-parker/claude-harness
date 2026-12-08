import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function managedSettingsDir(platform: NodeJS.Platform): string {
  if (process.env.HARNESS_MANAGED_DIR) return process.env.HARNESS_MANAGED_DIR;
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
  return "/etc/claude-code";
}

export function readManagedSettings(dir: string): { files: string[]; settings: Record<string, unknown> } {
  const files: string[] = [];
  const merged: Record<string, unknown> = {};
  const candidates = [join(dir, "managed-settings.json")];
  const dropIn = join(dir, "managed-settings.d");
  if (existsSync(dropIn)) {
    for (const name of readdirSync(dropIn).sort()) {
      if (name.endsWith(".json")) candidates.push(join(dropIn, name));
    }
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    files.push(file);
    try {
      Object.assign(merged, JSON.parse(readFileSync(file, "utf8")));
    } catch {
      // An unreadable policy file is reported by its presence alone.
    }
  }
  return { files, settings: merged };
}

export function managedConflicts(managed: Record<string, unknown>): string[] {
  const warnings: string[] = [];
  if ("attribution" in managed || "includeCoAuthoredBy" in managed) {
    warnings.push("Your organization sets commit and PR attribution, so the harness's attribution setting will have no effect.");
  }
  if (managed.allowManagedHooksOnly === true) {
    warnings.push("Only managed hooks may run, so the harness's test lock and check hooks won't fire.");
  }
  const pluginOnly = managed.strictPluginOnlyCustomization;
  if (pluginOnly !== undefined && pluginOnly !== false) {
    warnings.push("Customization is limited to plugins. The harness installs as a plugin, so this should be fine, but check /status after installing.");
  }
  if ("strictKnownMarketplaces" in managed) {
    warnings.push("Only approved plugin marketplaces are allowed, so installing the harness plugin may be refused.");
  }
  if (managed.allowManagedPermissionRulesOnly === true) {
    warnings.push("Only managed permission rules apply, so the harness's skills will still ask before using tools.");
  }
  if (managed.env && typeof managed.env === "object" && "HARNESS_WORK" in (managed.env as object)) {
    warnings.push("Your organization sets HARNESS_WORK, which overrides the harness work folder.");
  }
  return warnings;
}
