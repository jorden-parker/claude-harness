#!/bin/bash
# Prints the harness folder of the repository Claude is working in, from the newest change that isn't marked DONE.
# Prints nothing when there is no such change or the folder is not in a repository.

project_dir="${1:-${CLAUDE_PROJECT_DIR:-$PWD}}"
work_dir="${HARNESS_WORK:-$HOME/harness-work}"
repo_name=$("$(dirname "$0")/repo-name.sh" "$project_dir")
[ -z "$repo_name" ] && exit 0
[ -d "$work_dir/changes" ] || exit 0

for change in $(ls -1 "$work_dir/changes" | sort -r); do
  [ -e "$work_dir/changes/$change/DONE" ] && continue
  repo_folder="$work_dir/changes/$change/repos/$repo_name"
  if [ -d "$repo_folder" ]; then
    printf '%s\n' "$repo_folder"
    exit 0
  fi
done
