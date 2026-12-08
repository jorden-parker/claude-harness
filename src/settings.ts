import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";

export type JsonObject = Record<string, unknown>;

export type PreviousValue = { present: boolean; value?: unknown };

export function readSettings(path: string): JsonObject {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (text.trim() === "") return {};
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${path} does not hold a JSON object`);
  }
  return parsed as JsonObject;
}

export function writeSettings(path: string, settings: JsonObject): void {
  writeFileSync(path, JSON.stringify(settings, null, 2) + "\n");
}

export function backupFile(path: string, now: Date): string | undefined {
  if (!existsSync(path)) return undefined;
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const backupPath = `${path}.harness-backup-${stamp}`;
  copyFileSync(path, backupPath);
  return backupPath;
}

function splitKey(key: string): string[] {
  return key.split(".");
}

export function getKey(settings: JsonObject, key: string): PreviousValue {
  let node: unknown = settings;
  for (const part of splitKey(key)) {
    if (node === null || typeof node !== "object" || !(part in (node as JsonObject))) {
      return { present: false };
    }
    node = (node as JsonObject)[part];
  }
  return { present: true, value: node };
}

export function setKey(settings: JsonObject, key: string, value: unknown): void {
  const parts = splitKey(key);
  let node = settings;
  for (const part of parts.slice(0, -1)) {
    const child = node[part];
    if (child === undefined) {
      node[part] = {};
    } else if (child === null || typeof child !== "object" || Array.isArray(child)) {
      throw new Error(`cannot set ${key}: ${part} is not an object`);
    }
    node = node[part] as JsonObject;
  }
  node[parts[parts.length - 1]] = value;
}

export function deleteKey(settings: JsonObject, key: string): void {
  const parts = splitKey(key);
  const parents: JsonObject[] = [settings];
  for (const part of parts.slice(0, -1)) {
    const child = parents[parents.length - 1][part];
    if (child === null || typeof child !== "object") return;
    parents.push(child as JsonObject);
  }
  delete parents[parents.length - 1][parts[parts.length - 1]];
  for (let depth = parents.length - 1; depth > 0; depth--) {
    if (Object.keys(parents[depth]).length > 0) break;
    delete parents[depth - 1][parts[depth - 1]];
  }
}

export function restoreKey(settings: JsonObject, key: string, previous: PreviousValue): void {
  if (previous.present) setKey(settings, key, previous.value);
  else deleteKey(settings, key);
}
