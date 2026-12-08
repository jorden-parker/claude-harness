export const RUNNER_SETTINGS_FILE = "runner-settings.json";

export function runnerSettings(workDir: string): object {
  return {
    permissions: {
      allow: ["Read", "Glob", "Grep", "Edit(./**)", `Edit(/${workDir}/**)`],
      deny: [
        "Read(**/.env)",
        "Read(**/.env.*)",
        "Read(~/.aws/**)",
        "Read(~/.ssh/**)",
        "Bash(git push *)",
        "WebFetch",
        "WebSearch",
      ],
    },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [workDir] },
    },
  };
}
