#!/usr/bin/env bun
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { install, uninstall, defaultRunClaude, type Options } from "./installer";

const USAGE = `Usage: harness <install|uninstall> [--dry-run] [--work-dir <path>]

  install     Install the harness plugin, settings and personal rules
  uninstall   Remove everything install added, restoring earlier values
  --dry-run   Show what would change without changing anything
  --work-dir  Where to keep harness working files (default: ~/harness-work)`;

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const dryRun = rest.includes("--dry-run");
  const workDirIndex = rest.indexOf("--work-dir");
  const workDir = workDirIndex >= 0 ? rest[workDirIndex + 1] : undefined;
  if (workDirIndex >= 0 && !workDir) {
    console.error("--work-dir needs a path");
    return 1;
  }

  const options: Options = {
    home: process.env.HARNESS_HOME ?? homedir(),
    repoRoot: resolve(dirname(import.meta.path), ".."),
    workDir: workDir ? resolve(workDir) : undefined,
    dryRun,
    platform: process.platform,
    runClaude: defaultRunClaude,
    now: new Date(),
    log: (line) => console.log(line),
  };

  try {
    if (command === "install") install(options);
    else if (command === "uninstall") uninstall(options);
    else {
      console.log(USAGE);
      return command ? 1 : 0;
    }
  } catch (error) {
    console.error(`harness: ${(error as Error).message}`);
    return 1;
  }
  return 0;
}

process.exit(main(process.argv.slice(2)));
