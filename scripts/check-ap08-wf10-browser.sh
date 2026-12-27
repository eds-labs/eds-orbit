#!/usr/bin/env bash
# Run only against the migrated worktree fixture and an existing local Web build.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

export E2E_AP08_MODE=studio E2E_AP08_UX_AUDIT=1 E2E_AP08_DISPATCH=1 E2E_AP08_WF04=1 E2E_AP08_WF05=1
export E2E_AP08_WF06=1 E2E_AP08_WF07=1 E2E_AP08_WF08=1
export E2E_SEED=.runtime/ap08/browser-workflows-user.json
export PLAYWRIGHT_BASE_URL=http://localhost:4336 ORBIT_API_ORIGIN=http://127.0.0.1:4337
mkdir -p .runtime/ap08

pids=()
stop_services() {
  local pid
  if [[ -z "${pids[*]:-}" ]]; then return; fi
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
  pids=()
}
trap stop_services EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

run_cases() {
  local browser="$1" group="$2"
  shift 2
  local output=".runtime/ap08/wf10-$browser-$group-results.json"
  PLAYWRIGHT_BROWSER="$browser" PLAYWRIGHT_JSON_OUTPUT_FILE="$output" \
    pnpm exec playwright test --reporter=list,json \
      --output ".runtime/playwright-results/wf10-$browser-$group" "$@"
  node -e '
    const { stats } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    if (!stats.expected || stats.skipped || stats.unexpected || stats.flaky) {
      console.error("Expected every WF.10 browser case to pass", stats);
      process.exit(1);
    }
  ' "$output"
}

if (($# == 0)); then set -- chromium webkit; fi
for browser in "$@"; do
  case "$browser" in chromium|webkit) ;; *) echo "Use chromium or webkit" >&2; exit 2 ;; esac
  for url in "$ORBIT_API_ORIGIN" "$PLAYWRIGHT_BASE_URL"; do
    if curl --silent --max-time 1 --output /dev/null "$url"; then
      echo "WF.10 fixture port is already in use at $url" >&2
      exit 1
    fi
  done
  node --import tsx scripts/ap08-order-list-fixture.ts seed
  workspace=$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.env.E2E_SEED, "utf8")).workspaceId)')
  prefix=".runtime/ap08/wf10-$browser"

  node --import tsx scripts/ap08-order-list-fixture.ts serve > "$prefix-api.log" 2>&1 &
  pids+=("$!")
  WORKER_WORKSPACE_ALLOWLIST="$workspace" WORKER_HEALTH_FILE="$prefix-worker-health.json" \
    node --import tsx scripts/ap08-order-list-fixture.ts worker > "$prefix-worker.log" 2>&1 &
  pids+=("$!")
  node apps/web/node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 4336 > "$prefix-web.log" 2>&1 &
  pids+=("$!")

  for (( attempt=0; attempt<60; attempt++ )); do
    for pid in "${pids[@]}"; do
      if ! kill -0 "$pid" 2>/dev/null; then
        echo "WF.10 fixture exited; see $prefix-*.log" >&2
        exit 1
      fi
    done
    if curl --silent --fail "$ORBIT_API_ORIGIN/health" >/dev/null &&
       curl --silent --fail "$PLAYWRIGHT_BASE_URL/" >/dev/null; then break; fi
    sleep 1
  done
  if (( attempt == 60 )); then echo "WF.10 fixture did not start" >&2; exit 1; fi

  run_cases "$browser" shipping apps/web/tests/ap08-shipment-workflow.spec.ts
  # The shipping setup and authoring suites use the same local client address.
  # Allow the normal API write-rate window to expire between the two groups.
  sleep 60
  run_cases "$browser" workflows \
    apps/web/tests/ap08-order-review.spec.ts \
    apps/web/tests/ap08-erp-workflows.spec.ts \
    apps/web/tests/ap08-workflow-designer.spec.ts
  stop_services
done
