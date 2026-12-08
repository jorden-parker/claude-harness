export const PERSONAL_RULES = `
## Personal conventions (installed by claude-harness)

### Code
- Name variables and functions so the code explains itself.
- Don't add comments that restate the code. Comment only to explain why something non-obvious is done.

### Tests
- Build new features test-first: write the tests, run them and see them fail, then implement.
- For a bug fix, first write a test that reproduces the bug and confirm it fails for the expected reason. Then fix the code without changing that test.
- Before saying a task is done, run the checks and show the command and its output.

### Commits
- Conventional commits, subject line only, no body.
- Lowercase and under 50 characters, for example \`fix: handle empty config\`.
- If the repository documents its own commit convention, follow that instead.

### Harness
- Harness working files (intent.md, plan.md, run records) live in the folder named by the HARNESS_WORK environment variable, never in a code repository.
`;
