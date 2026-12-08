# claude-harness

- Run `bun test` before every commit.
- Claude Code copies the plugin into its cache keyed by version, so `claude plugin update` ignores changes made without a version bump. Bump `version` in both `package.json` and `marketplace/plugins/harness/.claude-plugin/plugin.json` in every commit that changes anything under `marketplace/`.
