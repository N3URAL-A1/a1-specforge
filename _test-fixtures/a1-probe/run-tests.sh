#!/usr/bin/env bash
# Fixture suite: a1-probe — live probes (spec 020).
#
# HARNESS ONLY: isolation, helpers, loopback server, counters, summary (frozen after Wave 1; reopened once for the
# loopback stall tolerance, fix probe-n18-timeout 2026-12-02: srv_total backoff, srv_hold, reason notes).
# Every case lives in parts/NN-<group>.sh, sourced below in NN order. Later waves add a part and keep this
# file's helper contract. The only network the suite touches is server.cjs on 127.0.0.1 (ephemeral ports); the server
# is started with `node server.cjs & SRV_PID=$!` and killed by that PID only (never pkill).
#
# Mutation proofs run this suite against a git-archive snapshot of the repo (A1_FX_TOOLS points at the
# snapshot's a1-tools.cjs); the live tree is never mutated.

unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
SHARED="$(dirname "$TOOLS")"
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0

mk_workdir WORK probe
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/vlock.sh"
vlock_private "$WORK"   # review fix (Reinhard 2): a direct run never waits on the real per-uid lock
: "${WORK:?}"
# SEC-11: `probe run` reads only a committed, unmodified .a1/live-probes.yaml. The suite's WORK is one git work tree and
# probe() commits everything before each call (PROBE_NOCOMMIT=1 skips that, for the cases that need an unreviewed file).
export GIT_AUTHOR_NAME=fx GIT_AUTHOR_EMAIL=fx@example.invalid GIT_COMMITTER_NAME=fx GIT_COMMITTER_EMAIL=fx@example.invalid
git init -q "$WORK" || { echo "FAIL  harness: git init"; exit 2; }
commit_all() {
  git -C "$WORK" add -A -f >/dev/null 2>&1
  git -C "$WORK" -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --allow-empty -m fx >/dev/null 2>&1
  git -C "$WORK" update-ref refs/remotes/origin/main HEAD   # the fake "reviewed" state: what origin/main holds (SEC-11)
}

pass=0; fail=0; skipped=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }
skip() { echo "SKIP  $1"; skipped=$((skipped + 1)); }   # a skipped case is never counted as a pass
# A failing expect names the probe `reason` of the last JSON read by jf (02-net), so a flake explains itself.
# The note is cleared on every expect, so an assertion that reads no result never shows a stale reason.
LAST_REASON_FILE="$WORK/last.reason"
expect() {
  local note=""
  [[ -s "$LAST_REASON_FILE" ]] && note=" [reason: $(cat "$LAST_REASON_FILE")]"
  rm -f "$LAST_REASON_FILE"
  if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (expected '$2', got '$3')$note"; fi
}
# expect_has <name> <haystack> <fixed-string> / expect_lacks (same args)
expect_has()   { if grep -qF -- "$3" <<<"$2"; then ok "$1"; else bad "$1 (missing '$3' in: ${2:0:200})"; fi; }
expect_lacks() { if grep -qF -- "$3" <<<"$2"; then bad "$1 (found '$3')"; else ok "$1"; fi; }
# expect_count <name> <expected> <haystack> <fixed-string>  (count of matching lines)
expect_count() {
  local n; n="$(grep -cF -- "$4" <<<"$3")"
  if [[ "$n" == "$2" ]]; then ok "$1"; else bad "$1 (expected $2 lines with '$4', got $n)"; fi
}

SRV_PID=""; HTTP_PORT=""; TCP_PORT=""
stop_server() {
  if [[ -n "$SRV_PID" ]]; then kill "$SRV_PID" 2>/dev/null; wait "$SRV_PID" 2>/dev/null; SRV_PID=""; fi
  return 0
}
suite_exit() { stop_server; a1_fx_cleanup; }
trap suite_exit EXIT

# start_server [server args] — sets SRV_PID, HTTP_PORT, TCP_PORT.
start_server() {
  local out="$WORK/srv.$$.$RANDOM.out" i
  node "$SUITE_DIR/server.cjs" "$@" > "$out" 2>&1 &
  SRV_PID=$!
  for i in $(seq 1 100); do
    [[ -s "$out" ]] && break
    sleep 0.1
  done
  HTTP_PORT="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).http))' "$out" 2>/dev/null)"
  TCP_PORT="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).tcp))' "$out" 2>/dev/null)"
  if [[ -z "$HTTP_PORT" || -z "$TCP_PORT" ]]; then echo "FAIL  harness: loopback server did not start"; exit 2; fi
}

# srv_total — requests the loopback server has counted so far (not counting /__count itself).
# One GET per attempt with its own timeout (SRV_TOTAL_TMO_MS, default 2000), up to SRV_TOTAL_ATTEMPTS (default 4) attempts
# with SRV_TOTAL_PAUSE_S (default 1) between them, so the attempts span ~11 s. Why: this host loses loopback connects in
# WINDOWS of several seconds under memory pressure (fix probe-n18-timeout, measured 2026-12-02: 27 failures inside one ~6 s
# window, none outside), so an immediate retry lands in the same window; an unbounded get waits ~127 s for the kernel.
# /__count is not counted, so a retry never moves the number. When every attempt fails nothing is papered over: it prints
# -1 (no real count is negative, so every equality assert on it fails), writes to stderr and marks the run failed
# (a final harness failure is added even where -1 - -1 would cancel out).
SRV_TOTAL_TMO_MS="${SRV_TOTAL_TMO_MS:-2000}"
SRV_TOTAL_ATTEMPTS="${SRV_TOTAL_ATTEMPTS:-4}"
SRV_TOTAL_PAUSE_S="${SRV_TOTAL_PAUSE_S:-1}"
SRV_TOTAL_FAILED="$WORK/srv_total.failed"
srv_total_once() {
  node -e 'const t=+process.argv[2];const q=require("http").get({host:"127.0.0.1",port:+process.argv[1],path:"/__count",timeout:t},r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>{try{process.stdout.write(String(JSON.parse(b).total))}catch(e){process.exit(1)}})});q.on("timeout",()=>q.destroy(new Error("timeout")));q.on("error",()=>process.exit(1))' "$HTTP_PORT" "$SRV_TOTAL_TMO_MS" 2>/dev/null
}
srv_total() {
  local n i=1
  while :; do
    n="$(srv_total_once)" && { printf '%s' "$n"; return 0; }
    [[ $i -ge $SRV_TOTAL_ATTEMPTS ]] && break
    i=$((i + 1)); sleep "$SRV_TOTAL_PAUSE_S"
  done
  echo "ERROR  harness: srv_total failed $SRV_TOTAL_ATTEMPTS times (port $HTTP_PORT, ${SRV_TOTAL_TMO_MS} ms each)" >&2
  echo "srv_total failed (port $HTTP_PORT)" >> "$SRV_TOTAL_FAILED"
  printf '%s' -1
}
# srv_hold <ms> — fault injection: the server holds EVERY request (also /__count) for the next <ms> ms, like a stall window.
# The 5 s timeout really aborts (http.get's `timeout` only emits an event); a non-zero exit means no window was set, so the
# caller must check it: `srv_hold N || bad "harness: srv_hold failed"`.
srv_hold() {
  node -e 'const q=require("http").get({host:"127.0.0.1",port:+process.argv[1],path:"/__hold?ms="+process.argv[2],timeout:5000},r=>{r.resume();r.on("end",()=>process.exit(0))});q.on("timeout",()=>q.destroy(new Error("timeout")));q.on("error",()=>process.exit(1))' "$HTTP_PORT" "$1"
}
# srv_drop <ms> — fault injection: for the next <ms> ms the server never answers (and never counts) any request except
# /__count and /__hold (a lost connect). Same abort/exit contract as srv_hold: `srv_drop N || bad "harness: srv_drop failed"`.
srv_drop() {
  node -e 'const q=require("http").get({host:"127.0.0.1",port:+process.argv[1],path:"/__hold?drop=1&ms="+process.argv[2],timeout:5000},r=>{r.resume();r.on("end",()=>process.exit(0))});q.on("timeout",()=>q.destroy(new Error("timeout")));q.on("error",()=>process.exit(1))' "$HTTP_PORT" "$1"
}

# put <case> — stdin becomes <WORK>/<case>/.a1/live-probes.yaml; sets D to the project dir.
put() {
  D="$WORK/$1"; : "${D:?}"
  mkdir -p "$D/.a1"
  cat > "$D/.a1/live-probes.yaml"
}

# probe <args...> — sets RC, OUT (stdout), ERR (stderr). Fixed env: no allow-loopback unless the caller sets it.
probe() {
  local o="$WORK/o.$$" e="$WORK/e.$$"
  [[ "${PROBE_NOCOMMIT:-}" == "1" ]] || commit_all
  node "$TOOLS" probe "$@" > "$o" 2> "$e"; RC=$?
  OUT="$(cat "$o")"; ERR="$(cat "$e")"
}

# reject <name> <code-or-key> — last `probe` call must be a parse-time rejection: exit 2, stderr names
# <code-or-key>, no "not implemented" (that would mean the stub, i.e. the file parsed), no request sent.
reject() {
  expect "$1 exits 2" "2" "$RC"
  expect_has "$1 names '$2'" "$ERR" "$2"
  expect_lacks "$1 was rejected, not stubbed" "$ERR" "not implemented"
  expect "$1 sent no request" "0" "$(srv_total)"
}
# accept <name> — the file parsed and policy passed: the run stops at the address guard (exit 2,
# blocked_host) because these calls do not set A1_PROBE_ALLOW_LOOPBACK, so no request is ever sent.
accept() {
  expect "$1 parses (address guard exit 2)" "2" "$RC"
  expect_has "$1 reaches the address guard" "$ERR" "blocked_host"
  expect "$1 sent no request" "0" "$(srv_total)"
}

start_server
for part in "$SUITE_DIR"/parts/[0-9][0-9]-*.sh; do
  # shellcheck disable=SC1090
  . "$part"
done
stop_server

if [[ -s "$SRV_TOTAL_FAILED" ]]; then bad "harness: srv_total failed ($(wc -l < "$SRV_TOTAL_FAILED" | tr -d ' ') time(s)), counts were not measured"; fi
echo "a1-probe: $pass passed, $fail failed, skipped=$skipped"
[[ $fail -eq 0 ]]
