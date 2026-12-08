export type TaskType = "explore" | "tests" | "edit" | "debug";

export type PlanStep = {
  number: number;
  repository: string;
  taskType: TaskType;
  task: string;
  body: string;
};

export type Plan = { steps: PlanStep[]; openQuestions: string[] };

const STEP_HEADING = /^(\d+)\.\s+(.+?)\s+·\s+(explore|tests|edit|debug)\s+·\s+(.+)$/;

function section(markdown: string, heading: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end < 0 ? rest : rest.slice(0, end);
}

export function parsePlan(markdown: string): Plan {
  const steps: PlanStep[] = [];
  for (const line of section(markdown, "Steps")) {
    const heading = line.match(STEP_HEADING);
    if (heading) {
      steps.push({ number: Number(heading[1]), repository: heading[2], taskType: heading[3] as TaskType, task: heading[4].trim(), body: line });
    } else if (steps.length > 0 && line.trim()) {
      steps[steps.length - 1].body += `\n${line}`;
    }
  }

  const openQuestions = section(markdown, "Questions")
    .map((line) => line.replace(/^\s*-\s*/, "").trim())
    .filter((line) => line && !/^\(?none\)?\.?$/i.test(line));

  return { steps, openQuestions };
}
