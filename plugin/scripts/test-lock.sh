#!/bin/bash
# Blocks edits to the reproducing tests of an open bug fix.
# The planner lists them, relative to the repository root, in changes/<change>/repos/<repository>/locked-tests.

project_dir="${CLAUDE_PROJECT_DIR:-$PWD}"
repo_folder=$("$(dirname "$0")/open-change.sh" "$project_dir")
[ -f "$repo_folder/locked-tests" ] || exit 0

input=$(cat)
target=$(printf '%s' "$input" | sed -E -n 's/.*"(file_path|notebook_path)"[[:space:]]*:[[:space:]]*"([^"]*)".*/\2/p' | head -n 1)
[ -z "$target" ] && exit 0

case "$target" in
  /*) ;;
  *) target="$project_dir/$target" ;;
esac
# Resolve symlinks (macOS /var -> /private/var) through the deepest folder that exists.
physical_path() {
  local path="$1" rest=""
  while [ ! -d "$path" ] && [ "$path" != "/" ]; do
    rest="/$(basename "$path")$rest"
    path=$(dirname "$path")
  done
  printf '%s%s\n' "$(cd "$path" && pwd -P)" "$rest"
}
target=$(physical_path "$target")

worktree_root=$(physical_path "$(git -C "$project_dir" rev-parse --show-toplevel)")
while IFS= read -r locked || [ -n "$locked" ]; do
  [ -z "$locked" ] && continue
  if [ "$target" = "$worktree_root/$locked" ]; then
    echo "harness: $locked is locked for this bug fix. The reproducing test must stay as written; change the code so it passes." >&2
    exit 2
  fi
done < "$repo_folder/locked-tests"

exit 0
