# Sourced by run-tests.sh (bug 2026-10-21-locks-empty-lockfile-stolen; analysis 2026-12-22-quality F-004). Uses the
# suite helpers: make_repo, assert_eq, results, pass, fail, TOOLS, REPO_ROOT, WORK. Not named run*.sh on purpose:
# .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Every case sets A1_WORKTREE_REGISTRY to a file below $WORK. Red-making change per block (each measured on the
# code before the fix, numbers in the fix commit):
#   parallel prepare   the registry is read, changed and rewritten without a lock (an entry is lost)
#   held lock          same: prepare ignores a registry lock a live process holds
#   account home       see registry-lock-home.cjs

RL_PREPARES=12
RL_ROUNDS=3
RL_HOME_CASES=4
RL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

rl_entries() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).worktrees.length))' "$1" 2>&1; }
# rl_leftovers <registry> — lock and temp files left next to the registry (the lock dir itself stays).
rl_leftovers() { find "$(dirname "$1")" -path "$1.*" -type f | wc -l | tr -d ' '; }

# --- parallel prepare of distinct slugs on one repo: every entry is kept ---
for rl_round in $(seq 1 "$RL_ROUNDS"); do
  rl_repo="$WORK/rl-repo-$rl_round"; make_repo "$rl_repo"
  rl_reg="$WORK/rl-registry-$rl_round.json"; mkdir -p "$WORK/rl-out-$rl_round"
  rl_pids=()
  for rl_p in $(seq 1 "$RL_PREPARES"); do
    A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree prepare "$rl_repo" "rl-$rl_round-s$rl_p" > "$WORK/rl-out-$rl_round/$rl_p.out" 2>&1 &
    rl_pids+=("$!")
  done
  rl_bad=0
  for rl_pid in "${rl_pids[@]}"; do wait "$rl_pid" || rl_bad=$((rl_bad + 1)); done
  assert_eq "parallel-prepare round $rl_round: failed | entries | lock files left" "0|$RL_PREPARES|0" "$rl_bad|$(rl_entries "$rl_reg")|$(rl_leftovers "$rl_reg")"
done

# --- a registry lock held by a live process: prepare refuses and the registry stays as it was ---
rl_repo="$WORK/rl-repo-held"; make_repo "$rl_repo"
rl_reg="$WORK/rl-registry-held.json"
A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree prepare "$rl_repo" rl-held-one > /dev/null 2>&1
rl_before="$(cat "$rl_reg")"
mkdir -p "$rl_reg.lockdir"
printf '{"pid":%s,"createdAt":"%s"}' "$$" "$(node -e 'process.stdout.write(new Date().toISOString())')" > "$rl_reg.lockdir/registry.lock"
OUT=$(A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree prepare "$rl_repo" rl-held-two 2>&1); EX=$?
assert_eq "prepare-under-held-registry-lock: exit | names the lock | registry unchanged" "1|yes|yes" \
  "$EX|$(printf '%s' "$OUT" | grep -q 'could not acquire lock' && echo yes || echo no)|$([[ "$(cat "$rl_reg")" == "$rl_before" ]] && echo yes || echo no)"
rm -f "$rl_reg.lockdir/registry.lock"
OUT=$(A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree prepare "$rl_repo" rl-held-two 2>&1); EX=$?
assert_eq "prepare-after-lock-gone-control: exit | entries" "0|2" "$EX|$(rl_entries "$rl_reg")"

# --- every writer releases: enter, pr mark-status, exit handoff, gc leave no lock ---
rl_id="$(extract_field id "$OUT")"
A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree enter "$rl_id" > /dev/null 2>&1
rl_after_enter="$(rl_leftovers "$rl_reg")"
A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree exit "$rl_id" --mode handoff > /dev/null 2>&1
A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" pr mark-status "$rl_id" in-review > /dev/null 2>&1
rl_after_pr="$(rl_leftovers "$rl_reg")"
OUT=$(A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" pr mark-status no-such-entry in-review 2>&1); EX=$?
A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree gc > /dev/null 2>&1
assert_eq "registry writers release: enter | pr mark-status | failed mark-status exit | after fail and gc" "0|0|1|0" "$rl_after_enter|$rl_after_pr|$EX|$(rl_leftovers "$rl_reg")"
assert_eq "registry writers: status after enter, handoff, mark-status" "in-review" "$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String((r.worktrees.find((w)=>w.id===process.argv[2])||{}).status))' "$rl_reg" "$rl_id" 2>&1)"

# --- <registry>.lockdir exists as a file: one clear error, exit 1, nothing written (review round 1 of PR 301) ---
rl_reg="$WORK/rl-registry-lockdir-file.json"
printf 'x' > "$rl_reg.lockdir"
OUT=$(A1_WORKTREE_REGISTRY="$rl_reg" node "$TOOLS" worktree prepare "$rl_repo" rl-lockdir-file 2>&1); EX=$?
assert_eq "registry lock dir is a file: exit | names it | registry written" "1|yes|no" \
  "$EX|$(printf '%s' "$OUT" | grep -q 'lockdir is a file, not a directory' && echo yes || echo no)|$([[ -e "$rl_reg" ]] && echo yes || echo no)"

# --- the registry directly in the account home (stubbed to a scene dir): see registry-lock-home.cjs ---
mkdir -p "$WORK/rl-home"
rl_seen=0
while IFS= read -r rl_line; do
  case "$rl_line" in
    PASS*) results+=("$rl_line"); pass=$((pass + 1)); rl_seen=$((rl_seen + 1)) ;;
    FAIL*) results+=("$rl_line"); fail=$((fail + 1)); rl_seen=$((rl_seen + 1)) ;;
    *) results+=("      $rl_line") ;;
  esac
done < <(node "$RL_DIR/registry-lock-home.cjs" "$REPO_ROOT/_shared/lib/worktree-registry.cjs" "$WORK/rl-home" 2>&1)
assert_eq "registry-lock-home: every case ran" "$RL_HOME_CASES" "$rl_seen"
