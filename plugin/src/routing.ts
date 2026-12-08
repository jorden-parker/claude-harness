import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskType } from "./plan";

export type Model = "haiku" | "sonnet" | "opus";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type Routing = {
  ladders: Record<TaskType, Model[]>;
  stepBudgetUsd: Record<Model, number>;
  stepEffort: Record<Model, Effort>;
  changeBudgetUsd: number;
  reviewerModel: Model;
};

export const ROUTING_FILE = "routing.json";

// Interim Stage 2 benchmark results, Dec 8: Haiku is the cheapest correct model in every category,
// and Sonnet was never the cheapest fix after a Haiku failure, so every ladder goes Haiku -> Opus.
// The final repeat results retune routing.json, not this file.
export const DEFAULT_ROUTING: Routing = {
  ladders: {
    explore: ["haiku", "opus"],
    tests: ["haiku", "opus"],
    edit: ["haiku", "opus"],
    debug: ["haiku", "opus"],
  },
  stepBudgetUsd: { haiku: 0.5, sonnet: 2, opus: 4 },
  // Passed explicitly so runner steps don't inherit the main session's low effort; medium is Opus's default, as benchmarked.
  stepEffort: { haiku: "medium", sonnet: "medium", opus: "medium" },
  changeBudgetUsd: 10,
  reviewerModel: "sonnet",
};

export function loadRouting(workDir: string): Routing {
  const path = join(workDir, ROUTING_FILE);
  if (!existsSync(path)) return DEFAULT_ROUTING;
  const custom = JSON.parse(readFileSync(path, "utf8")) as Partial<Routing>;
  return {
    ladders: { ...DEFAULT_ROUTING.ladders, ...custom.ladders },
    stepBudgetUsd: { ...DEFAULT_ROUTING.stepBudgetUsd, ...custom.stepBudgetUsd },
    stepEffort: { ...DEFAULT_ROUTING.stepEffort, ...custom.stepEffort },
    changeBudgetUsd: custom.changeBudgetUsd ?? DEFAULT_ROUTING.changeBudgetUsd,
    reviewerModel: custom.reviewerModel ?? DEFAULT_ROUTING.reviewerModel,
  };
}
