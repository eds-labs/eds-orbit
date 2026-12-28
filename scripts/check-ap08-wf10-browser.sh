#!/usr/bin/env bash
# Run only against the migrated worktree fixture and an existing local Web build.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mkdir -p .runtime/ap08/wf10-evidence

run_cases() {
  local browser="$1" group="$2" expected="$3"
  shift 3
  local output=".runtime/ap08/wf10-$browser-$group-results.json"
  local evidence=".runtime/ap08/wf10-evidence/$browser-$group.json"
  local status=0
  rm -f -- "$output" "$evidence"
  PLAYWRIGHT_BROWSER="$browser" PLAYWRIGHT_JSON_OUTPUT_FILE="$output" \
    pnpm exec playwright test --reporter=list,json \
      --output ".runtime/playwright-results/wf10-$browser-$group" "$@" || status=$?
  # Only stable case IDs and result counts leave the fixture. The raw report can
  # contain request/response details and is kept out of the acceptance artifact.
  node - "$output" "$evidence" "$expected" "$browser" "$group" "$(git rev-parse HEAD)" <<'JS'
const fs = require("node:fs");
const [report, evidence, count, browser, group, sha] = process.argv.slice(2);
const { stats, suites } = JSON.parse(fs.readFileSync(report, "utf8"));
function cases(suites) {
  return suites.flatMap((suite) => [
    ...(suite.specs ?? []).flatMap(({ id, tests }) =>
      tests.map(({ status }) => ({ id, status })),
    ),
    ...cases(suite.suites ?? []),
  ]);
}
const { expected, skipped, unexpected, flaky } = stats;
fs.writeFileSync(evidence, JSON.stringify({
  sha, browser, group, expected, skipped, unexpected, flaky, cases: cases(suites),
}, null, 2) + "\n");
if (!expected || skipped || unexpected || flaky || expected !== Number(count)) {
  console.error("Expected every WF.10 browser case to pass", { expected, skipped, unexpected, flaky });
  process.exit(1);
}
JS
  return "$status"
}

start_fixture() {
  local port="$1" api="$2" prefix="$3"
  export PLAYWRIGHT_BASE_URL="http://localhost:$port" ORBIT_API_ORIGIN="http://127.0.0.1:$api"
  for url in "$ORBIT_API_ORIGIN" "$PLAYWRIGHT_BASE_URL"; do
    if curl --silent --max-time 1 --output /dev/null "$url"; then
      echo "WF.10 fixture port is already in use at $url" >&2
      exit 1
    fi
  done
  node --import tsx scripts/ap08-order-list-fixture.ts seed

  node --import tsx scripts/ap08-order-list-fixture.ts serve > "$prefix-api.log" 2>&1 &
  pids+=("$!")
  node --import tsx scripts/ap08-order-list-fixture.ts worker > "$prefix-worker.log" 2>&1 &
  pids+=("$!")
  node apps/web/node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port "$port" > "$prefix-web.log" 2>&1 &
  pids+=("$!")

  for (( attempt=0; attempt<60; attempt++ )); do
    for pid in "${pids[@]}"; do
      if ! kill -0 "$pid" 2>/dev/null; then
        echo "WF.10 fixture exited; see $prefix-*.log" >&2
        exit 1
      fi
    done
    if curl --silent --fail --max-time 3 "$PLAYWRIGHT_BASE_URL/api/health/ready" >/dev/null; then return; fi
    sleep 1
  done
  echo "WF.10 fixture did not start" >&2
  exit 1
}

stop_services() {
  local pid
  [[ -n "${pids[*]:-}" ]] || return 0
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
}

run_dispatch() (
  local browser="$1" group="$2"
  pids=()
  trap stop_services EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  export E2E_AP08_MODE=studio E2E_AP08_UX_AUDIT=1 E2E_AP08_DISPATCH=1 E2E_AP08_WF04=1 E2E_AP08_WF05=1
  export E2E_AP08_WF06=1 E2E_AP08_WF07=1 E2E_AP08_WF08=1
  export E2E_SEED=.runtime/ap08/browser-workflows-user.json
  # Each group starts with its own API rate window and synthetic workspace.
  start_fixture 4336 4337 ".runtime/ap08/wf10-$browser-$group"
  case "$group" in
    shipping)
      run_cases "$browser" "$group" 3 apps/web/tests/ap08-shipment-workflow.spec.ts
      ;;
    workflows)
      run_cases "$browser" "$group" 5 --grep-invert "compact touch workflow editor" \
        apps/web/tests/ap08-order-review.spec.ts \
        apps/web/tests/ap08-erp-workflows.spec.ts \
        apps/web/tests/ap08-workflow-designer.spec.ts
      ;;
    touch)
      # Run low-level CDP pointer movements without recording scroll and DOM events.
      unset E2E_AP08_UX_AUDIT
      run_cases "$browser" "$group" 1 --grep "compact touch workflow editor" \
        apps/web/tests/ap08-workflow-designer.spec.ts
      ;;
  esac
)

run_batches() (
  local browser="$1"
  pids=()
  trap stop_services EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  unset E2E_AP08_WF04 E2E_AP08_WF05 E2E_AP08_WF06 E2E_AP08_WF07 E2E_AP08_WF08
  export E2E_AP08_MODE=studio E2E_AP08_UX_AUDIT=1 E2E_AP08_DELIVERY_FOLLOWUP=1
  export ORBIT_SALES_ORDER_REVIEW=false
  export E2E_SEED=.runtime/ap08/browser-user.json
  start_fixture 4320 4321 ".runtime/ap08/wf10-$browser-batches"
  run_cases "$browser" batches 5 apps/web/tests/ap08-delivery-batch.spec.ts
)

batches_only=false
if [[ "${1:-}" == "--batches-only" ]]; then
  batches_only=true
  shift
fi
if (($# == 0)); then set -- chromium webkit; fi
for browser in "$@"; do
  case "$browser" in chromium|webkit) ;; *) echo "Use chromium or webkit" >&2; exit 2 ;; esac
  if ! "$batches_only"; then
    run_dispatch "$browser" shipping
    run_dispatch "$browser" workflows
  fi
  run_batches "$browser"
done

if ! "$batches_only"; then
  for browser in "$@"; do run_dispatch "$browser" touch; done
fi
