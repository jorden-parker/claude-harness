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

export const DEFAULT_ROUTING: Routing = {
  ladders: {
    explore: ["sonnet", "opus"],
    tests: ["sonnet", "opus"],
    edit: ["sonnet", "opus"],
    debug: ["sonnet", "opus"],
  },
  stepBudgetUsd: { haiku: 0.5, sonnet: 2, opus: 4 },
  // Set effort explicitly so execution and review use the same settings in both run modes.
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
