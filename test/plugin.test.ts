import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const plugin = resolve(import.meta.dir, "..", "marketplace", "plugins", "harness");
const read = (path: string) => readFileSync(join(plugin, path), "utf8");
const readAgent = (path: string) => readFileSync(resolve(import.meta.dir, "..", "agents", path), "utf8");

describe("change flow files", () => {
  test("has intent, spec and plan skills in that order of hand-off", () => {
    expect(read("skills/intent/SKILL.md")).toContain("/cost-harness:spec");
    expect(read("skills/spec/SKILL.md")).toContain("name: spec");
    expect(read("skills/spec/SKILL.md")).toContain("/cost-harness:plan");
  });

  test("spec template covers the sections the reviewer checks", () => {
    const spec = read("skills/spec/SKILL.md");
    for (const section of ["## Requirements", "## Design", "## Edge cases", "## Acceptance criteria", "## Out of scope", "## Concerns"]) {
      expect(spec).toContain(section);
    }
  });

  test("planner plans from the accepted spec and records alternatives", () => {
    const planner = readAgent("planner.md");
    expect(planner).toContain("(from spec.md <date>)");
    expect(planner).toContain("## Alternatives considered");
    expect(read("skills/plan/SKILL.md")).toContain("spec.md says `Status: accepted`");
  });

  test("reviewer checks the spec, security and running behaviour", () => {
    const verifier = readAgent("verifier.md");
    expect(verifier).toContain("spec.md");
    expect(verifier).toContain("Security");
    expect(verifier).toContain("run the app");
  });
});

describe("supervised run", () => {
  test("has a run skill that drives executor and verifier subagents with the routed model", () => {
    const skill = read("skills/run/SKILL.md");
    expect(skill).toContain("cost-harness-executor");
    expect(skill).toContain("cost-harness-verifier");
    expect(skill).toContain("`model` parameter");
    expect(skill).toContain("SendMessage");
  });

  test("runs the checks hook when an executor subagent stops", () => {
    const hooks = JSON.parse(read("hooks/hooks.json"));
    expect(hooks.hooks.SubagentStop[0].matcher).toContain("executor");
    expect(readAgent("executor.md")).toContain("maxTurns: 80");
  });
});

test("plugin and package versions match, since Claude Code caches the plugin by version", () => {
  const pluginVersion = JSON.parse(read(".claude-plugin/plugin.json")).version;
  const packageVersion = JSON.parse(readFileSync(resolve(import.meta.dir, "..", "package.json"), "utf8")).version;
  expect(pluginVersion).toBe(packageVersion);
});

test("plan skill starts the planner as a visible foreground subagent instead of a hidden fork", () => {
  const skill = read("skills/plan/SKILL.md");
  expect(skill).not.toContain("context: fork");
  expect(skill).toContain("Delegate to the `cost-harness-planner` subagent in the foreground");
});

test("planner never plans a step that ends with failing checks", () => {
  expect(readAgent("planner.md")).toContain("Every step must end with its checks passing");
});

test("each agent's description tells the main model when to delegate to it", () => {
  for (const role of ["planner", "executor", "verifier"]) {
    expect(readAgent(`${role}.md`)).toMatch(/^description: Use proactively/m);
  }
});
