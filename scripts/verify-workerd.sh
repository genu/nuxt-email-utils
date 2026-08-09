#!/usr/bin/env bash
# The only verification that counts. Node-dev passes prove nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=8788

fail() { echo "FAIL: $1" >&2; exit 1; }

# Pre-flight. If anything already holds the port, wrangler's bind fails into a
# log nothing reads, curl talks to the STALE server, and every assertion below
# passes against code this run never built — a green PASS on unverified code,
# in the one check the plan says is the only one that counts. Abort instead.
# Uses bash's /dev/tcp rather than lsof so it works without extra tooling; the
# `if` condition is exempt from `set -e`.
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  exec 3>&-
  fail "port $PORT is already in use — a stale wrangler/workerd would serve an old build. Kill it and re-run."
fi

pnpm build

# CI=1 keeps wrangler non-interactive (no login/telemetry prompt).
# --compatibility-date is pinned to nuxt.config.ts's own compatibilityDate.
# Without it wrangler defaults to *today's* UTC date, and workerd refuses to
# boot when that is newer than the newest date its pinned binary knows:
# "This Worker requires compatibility date ..., but the newest date supported
# by this server binary is ...". That is a clock/version drift bug in the
# harness, not in the pipeline — see task-6-report.md.
CI=1 npx wrangler pages dev dist --port "$PORT" --compatibility-date=2025-07-15 \
  > /tmp/email-spike-wrangler.log 2>&1 &
# $! rather than %1: job control is off in non-interactive shells, so `kill %1`
# is unreliable there. A plain SIGTERM to wrangler is what actually reaps the
# workerd child — do NOT reach for `kill -- -$!` here, because with job control
# off bash does not give the background job its own process group (it inherits
# the script's), so no group with that PGID exists and the negative form always
# fails silently. The pre-flight check above is the real defence if this ever
# fails to clean up.
WRANGLER_PID=$!
trap 'kill "$WRANGLER_PID" 2>/dev/null || true' EXIT

HEADERS=$(mktemp)
BODY=$(curl -s -D "$HEADERS" --retry-connrefused --retry 30 --retry-delay 1 \
  --max-time 120 "http://localhost:$PORT/api/render")
TEXT=$(curl -s --max-time 30 "http://localhost:$PORT/api/render?format=text")

# NOTE on `grep -q … && fail` under `set -e`: bash exempts every command in an
# AND list except the one after the final `&&`, so a non-matching grep here does
# NOT abort the script — the remaining assertions still run. Verified directly;
# see task-6-report.md.
grep -q '412 Ellsworth Ave'  <<<"$BODY" || fail "address missing"
grep -q 'style="'            <<<"$BODY" || fail "no inlined styles"
# These two check that the @media block and the class attributes SURVIVE the
# chain — i.e. that we are not doing what nuxt-email-renderer does. They do NOT
# check that the preserved rule ever applies: an inlined base utility outranks
# it in every client, and the query is emitted in unsupported range syntax. See
# the notes in transform.ts and lower.ts. Responsive email is not verified here.
grep -q '@media'             <<<"$BODY" || fail "@media block was dropped from the output"
grep -q 'class="'            <<<"$BODY" || fail "class attributes were stripped, so preserved selectors could never match"
grep -q  '<!--\[-->'         <<<"$BODY" && fail "vue hydration markers present"
# -i on both: CSS function names are case-insensitive, and lowerColors passes
# forms it cannot parse through untouched, so `OKLCH(from …)` would evade a
# case-sensitive check. lower.ts's own regex is /gi for the same reason.
grep -qi 'var(--'            <<<"$BODY" && fail "unresolved css variables"
grep -qi 'oklch('            <<<"$BODY" && fail "unlowered oklch colors"
grep -q  'Base: 42150'       <<<"$TEXT" || fail "plaintext missing figures"

# No `|| true`: if the header ever stops being set, that is a real regression in
# the measurement this task exists to produce, not a cosmetic one. Asserting the
# header EXISTS is safe; asserting a timing VALUE would be a CI flake factory,
# so it is deliberately not done.
grep -i '^x-render-ms:' "$HEADERS" || fail "x-render-ms header missing; timings not measured"

# The committed samples are written from this run's own response, so they cannot
# drift from what workerd actually returns and their git diff becomes a
# regression signal. Only reached once every assertion above has passed.
mkdir -p samples
printf '%s' "$BODY" > samples/report.html
printf '%s' "$TEXT" > samples/report.txt

echo "PASS: workerd pipeline verified"
