import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";

export const BLOCK_START = "<!-- claude-harness:start -->";
export const BLOCK_END = "<!-- claude-harness:end -->";

export function withBlock(existing: string, block: string): string {
  const wrapped = `${BLOCK_START}\n${block.trim()}\n${BLOCK_END}\n`;
  const without = withoutBlock(existing);
  if (without.trim() === "") return wrapped;
  return `${without.replace(/\s*$/, "")}\n\n${wrapped}`;
}

export function withoutBlock(existing: string): string {
  const start = existing.indexOf(BLOCK_START);
  const end = existing.indexOf(BLOCK_END);
  if (start === -1 || end === -1 || end < start) return existing;
  const before = existing.slice(0, start).replace(/\s*$/, "");
  const after = existing.slice(end + BLOCK_END.length).replace(/^\s*/, "");
  if (before === "") return after;
  if (after === "") return `${before}\n`;
  return `${before}\n\n${after}`;
}

export function installBlock(path: string, block: string): void {
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  writeFileSync(path, withBlock(existing, block));
}

export function removeBlock(path: string, deleteIfEmpty: boolean): void {
  if (!existsSync(path)) return;
  const remaining = withoutBlock(readFileSync(path, "utf8"));
  if (deleteIfEmpty && remaining.trim() === "") unlinkSync(path);
  else writeFileSync(path, remaining);
}
