# Sourced by run-tests.sh (bug 2026-10-21-locks-empty-lockfile-stolen; analysis 2026-12-22-quality F-001, F-002).
# Uses the suite helpers: assert_rc, pass, fail, TOOLS, REPO_ROOT, DIR. Not named run*.sh on purpose:
# .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making change per block (each measured on the code before the fix, numbers in the fix commit):
#   units        see lock-units.cjs
#   contention   the lock is created empty and filled in a second step, an unparseable lock counts as stale
#   claims       `check reservations --claim` reads and writes without the lock
#   held lock    same: the claim path ignores a lock a live process holds
# No sleep proves anything here: the contenders share a start time and the rounds are bounded.

LK_LOCKS="$REPO_ROOT/_shared/lib/locks.cjs"
LK_UNIT_CASES=16
LK_PROCS=8
LK_ITERATIONS=150
LK_ROUNDS=3
LK_CLAIMS=20
LK_SAME_CLAIMANTS=4
LK_SAME_ROUNDS=10
LK_START_DELAY_MS=400
mk_workdir LK_WORK lock

lk_expect() { # name expected actual
  if [[ "$2" == "$3" ]]; then echo "PASS  $1 ($3)"; pass=$((pass + 1)); else echo "FAIL  $1: expected '$2', got '$3'"; fail=$((fail + 1)); fi
}
# lk_wait_all <pid>... — sets LK_BAD (non-zero exits) and LK_OK (zero exits).
lk_wait_all() {
  local pid; LK_BAD=0; LK_OK=0
  for pid in "$@"; do if wait "$pid"; then LK_OK=$((LK_OK + 1)); else LK_BAD=$((LK_BAD + 1)); fi; done
}
lk_count() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).reservations.length))' "$1" 2>&1; }
# lk_leftovers <dir> — number of lock or lock temp files left in the directory.
lk_leftovers() { find "$1" -maxdepth 1 -name '*.lock*' | wc -l | tr -d ' '; }
lk_plant_live() { printf '{"pid":%s,"createdAt":"%s"}' "$$" "$(node -e 'process.stdout.write(new Date().toISOString())')" > "$1"; }

# --- unit cases ---
mkdir -p "$LK_WORK/units"
lk_seen=0
while IFS= read -r lk_line; do
  echo "$lk_line"
  case "$lk_line" in
    PASS*) pass=$((pass + 1)); lk_seen=$((lk_seen + 1)) ;;
    FAIL*) fail=$((fail + 1)); lk_seen=$((lk_seen + 1)) ;;
  esac
done < <(node "$DIR/lock-units.cjs" "$LK_LOCKS" "$LK_WORK/units" 2>&1)
lk_expect "lock-units: every case ran" "$LK_UNIT_CASES" "$lk_seen"

# --- contention: N processes x M lock/read/increment/write/release on one counter = N x M ---
for lk_round in $(seq 1 "$LK_ROUNDS"); do
  lk_d="$LK_WORK/cont-$lk_round"; mkdir -p "$lk_d"; printf '0' > "$lk_d/counter"
  lk_start="$(LK_DELAY="$LK_START_DELAY_MS" node -e 'process.stdout.write(String(Date.now() + Number(process.env.LK_DELAY)))')"
  lk_pids=()
  for lk_p in $(seq 1 "$LK_PROCS"); do
    node "$DIR/lock-worker.cjs" "$LK_LOCKS" "$lk_d/res.json" "$lk_d/counter" "$LK_ITERATIONS" "$lk_start" > "$lk_d/worker-$lk_p.out" 2>&1 &
    lk_pids+=("$!")
  done
  lk_wait_all "${lk_pids[@]}"
  lk_expect "contention round $lk_round: failed workers | counter | lock files left" "0|$((LK_PROCS * LK_ITERATIONS))|0" "$LK_BAD|$(cat "$lk_d/counter")|$(lk_leftovers "$lk_d")"
done

# --- parallel claims of distinct values: every claim is kept ---
for lk_round in $(seq 1 "$LK_ROUNDS"); do
  lk_d="$LK_WORK/claims-$lk_round"; mkdir -p "$lk_d"; lk_f="$lk_d/reservations.json"
  lk_pids=()
  for lk_p in $(seq 1 "$LK_CLAIMS"); do
    node "$TOOLS" check reservations --claim "migration:$lk_p" --by "spec-$lk_p" --file "$lk_f" > "$lk_d/claim-$lk_p.out" 2>&1 &
    lk_pids+=("$!")
  done
  lk_wait_all "${lk_pids[@]}"
  lk_expect "parallel distinct claims round $lk_round: failed | kept | lock files left" "0|$LK_CLAIMS|0" "$LK_BAD|$(lk_count "$lk_f")|$(lk_leftovers "$lk_d")"
done

# --- parallel claims of ONE value by different specs: exactly one wins ---
lk_same_bad_rounds=0
for lk_round in $(seq 1 "$LK_SAME_ROUNDS"); do
  lk_d="$LK_WORK/same-$lk_round"; mkdir -p "$lk_d"; lk_f="$lk_d/reservations.json"
  lk_pids=()
  for lk_p in $(seq 1 "$LK_SAME_CLAIMANTS"); do
    node "$TOOLS" check reservations --claim "migration:090" --by "spec-$lk_p" --file "$lk_f" > "$lk_d/claim-$lk_p.out" 2>&1 &
    lk_pids+=("$!")
  done
  lk_wait_all "${lk_pids[@]}"
  if [[ "$LK_OK|$LK_BAD|$(lk_count "$lk_f")" != "1|$((LK_SAME_CLAIMANTS - 1))|1" ]]; then
    lk_same_bad_rounds=$((lk_same_bad_rounds + 1)); echo "      same-value round $lk_round: ok=$LK_OK refused=$LK_BAD kept=$(lk_count "$lk_f")"
  fi
done
lk_expect "parallel claims of one value: rounds without exactly one winner (of $LK_SAME_ROUNDS)" "0" "$lk_same_bad_rounds"

# --- the claim path takes the lock: a lock held by a live process refuses the claim, nothing is written ---
lk_d="$LK_WORK/held"; mkdir -p "$lk_d"; lk_f="$lk_d/reservations.json"
lk_plant_live "$lk_f.lock"
OUT="$(node "$TOOLS" check reservations --claim migration:777 --by spec-held --file "$lk_f" 2>&1)"
assert_rc "claim-under-held-lock-refused" 1 $? "$OUT"
lk_expect "claim-under-held-lock: names the lock | registry written" "yes|no" "$(grep -q 'could not acquire lock' <<<"$OUT" && echo yes || echo no)|$([[ -e "$lk_f" ]] && echo yes || echo no)"
rm -f "$lk_f.lock"

# --- every exit of the claim path releases: first claim, idempotent re-claim, conflict ---
OUT="$(node "$TOOLS" check reservations --claim migration:777 --by spec-held --file "$lk_f" 2>&1)"
assert_rc "claim-after-lock-gone-control" 0 $? "$OUT"
lk_first_left="$(lk_leftovers "$lk_d")"
node "$TOOLS" check reservations --claim migration:777 --by spec-held --file "$lk_f" > /dev/null 2>&1
lk_idem_left="$(lk_leftovers "$lk_d")"
OUT="$(node "$TOOLS" check reservations --claim migration:777 --by spec-other --file "$lk_f" 2>&1)"
assert_rc "claim-conflict-still-exit-1" 1 $? "$OUT"
lk_expect "claim exits leave no lock: first | idempotent | conflict" "0|0|0" "$lk_first_left|$lk_idem_left|$(lk_leftovers "$lk_d")"
