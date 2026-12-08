#!/bin/bash
# Blocks edits to locked test files during a bug-fix run.
# Inactive unless HARNESS_TEST_LOCK names a file listing locked paths, one absolute path per line.

[ -z "${HARNESS_TEST_LOCK:-}" ] && exit 0
[ -f "$HARNESS_TEST_LOCK" ] || exit 0

input=$(cat)
target=$(printf '%s' "$input" | sed -E -n 's/.*"(file_path|notebook_path)"[[:space:]]*:[[:space:]]*"([^"]*)".*/\2/p' | head -n 1)
[ -z "$target" ] && exit 0

case "$target" in
  /*) ;;
  *) target="${CLAUDE_PROJECT_DIR:-$PWD}/$target" ;;
esac

while IFS= read -r locked || [ -n "$locked" ]; do
  [ -z "$locked" ] && continue
  if [ "$target" = "$locked" ]; then
    echo "harness: $target is locked for this bug fix. The reproducing test must stay as written; change the code so it passes." >&2
    exit 2
  fi
done < "$HARNESS_TEST_LOCK"

exit 0
