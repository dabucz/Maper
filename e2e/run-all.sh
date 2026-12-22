#!/usr/bin/env bash
# Runs every browser suite against the dev server (bun run dev → http://localhost:5180).
# Needs Google Chrome installed (the suites launch it headless) and .env.local with SUPABASE_SECRET_KEY
# (accounts/trails/climbing create throwaway users through the admin API and delete them afterwards).
# Run the suites one at a time: parallel headless Chromes plus a cold Vite start cause timeouts.
#   bun run test:e2e            all suites
#   bun run test:e2e trails     only suites whose name contains "trails"
set -u
cd "$(dirname "$0")/.."
ENV=.env.local
FILTER="${1:-}"
curl -s -o /dev/null http://localhost:5180 || { echo "Dev server not running on :5180 (bun run dev)"; exit 1; }

suites=(
  "accounts|e2e/accounts/accounts.mjs $ENV"
  "list-picker|e2e/accounts/list-picker.mjs $ENV"
  "theme|e2e/theme/theme.mjs"
  "measure|e2e/measure/measure.mjs"
  "close-shape|e2e/measure/close.mjs"
  "trails|e2e/measure/trails.mjs $ENV"
  "inspect-satellite|e2e/inspect/places.mjs satellite"
  "inspect-map|e2e/inspect/places.mjs map"
  "inspect-google|e2e/inspect/places.mjs google"
  "inspect-behaviour|e2e/inspect/behave.mjs"
  "inspect-phone|e2e/inspect/phone.mjs"
  "climbing|e2e/climbing/climb.mjs $ENV"
)

failed=()
for entry in "${suites[@]}"; do
  name="${entry%%|*}"; cmd="${entry#*|}"
  [[ -n "$FILTER" && "$name" != *"$FILTER"* ]] && continue
  echo "=== $name"
  # shellcheck disable=SC2086
  if node $cmd 2>&1 | grep -E '✗|FAIL|passed|PASSED|Error' | grep -v '^\s*at '; [[ ${PIPESTATUS[0]} -ne 0 ]]; then
    failed+=("$name")
  fi
done

echo
if ((${#failed[@]})); then echo "FAILED: ${failed[*]}"; exit 1; else echo "All selected suites passed"; fi
