#!/bin/bash
# Stop hook: keeps Claude working until the open change's checks pass for this repository.
# The planner writes the command to changes/<change>/repos/<repository>/checks in the harness work folder.

project_dir="${CLAUDE_PROJECT_DIR:-$PWD}"
repo_folder=$("$(dirname "$0")/open-change.sh" "$project_dir")
[ -f "$repo_folder/checks" ] || exit 0

worktree_root=$(git -C "$project_dir" rev-parse --show-toplevel)
output=$(cd "$worktree_root" && bash "$repo_folder/checks" 2>&1)
status=$?
[ "$status" -eq 0 ] && exit 0

printf 'harness: the checks in %s failed. Fix the code and finish again.\n\n%s\n' "$repo_folder/checks" "$(printf '%s\n' "$output" | tail -n 80)" >&2
exit 2
