#!/bin/bash
# Stop hook: keeps Claude working until the step's checks pass.
# Inactive unless HARNESS_CHECKS holds the check command, for example "bun test && bun run lint".

[ -z "${HARNESS_CHECKS:-}" ] && exit 0

output=$(bash -c "$HARNESS_CHECKS" 2>&1)
status=$?
[ "$status" -eq 0 ] && exit 0

printf 'harness: the checks failed (%s). Fix the code and finish again.\n\n%s\n' "$HARNESS_CHECKS" "$(printf '%s\n' "$output" | tail -n 80)" >&2
exit 2
