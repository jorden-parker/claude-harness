#!/bin/bash
# Prints the name of the main repository that a folder belongs to, the same for every worktree of it.

folder="${1:-$PWD}"
common_dir=$(git -C "$folder" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || exit 0
common_dir="${common_dir%/}"
base=$(basename "$common_dir")

case "$base" in
  .git) basename "$(dirname "$common_dir")" ;;
  .*) basename "$(dirname "$common_dir")" ;;
  *.git) printf '%s\n' "${base%.git}" ;;
  *) printf '%s\n' "$base" ;;
esac
