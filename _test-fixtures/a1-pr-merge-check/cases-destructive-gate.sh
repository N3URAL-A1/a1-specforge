# Sourced by cases-needs-hull.sh (its last line), which run-tests.sh sources (spec 058-destructive-test-sandbox-gate, feature 065, Wave 1).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# Uses the helpers of run-tests.sh (ok, bad, mk_workdir, REPO_ROOT, TOOLS). Waves 2 and 3 extend this file and cases-destructive-doc.sh.
#
# The scanner (_shared/lib/destructive-scan.cjs) and the gate function (_shared/lib/verify-destructive.cjs) are proven by
# check-destructive-scan.cjs (node; the labels DS-C, DS-U, DS-F, DS-X, DG-U, DG-M). This file runs that check inside the suite, maps every
# PASS/FAIL line of it to ok/bad (label prefix "DG "), and holds the mutant arms W1-m1 to W1-m11 (nh_mutant style: one change in a copy of
# _shared, a needle that does not occur exactly once is a FAIL of the arm, never a silent skip).
# The check loads the modules through the A1_FX_TOOLS root, so the suite and the mutant arms use the same seam.
#
# RED-PROOF (Wave 1): see .a1/phases/065-destructive-test-sandbox-gate/evidence/wave-1.md (the check and this file run against `git archive origin/main`).

DG_CHECK="$REPO_ROOT/_test-fixtures/a1-pr-merge-check/check-destructive-scan.cjs"

# dg_run_check [cases]: runs the check against the tree TOOLS points at; DG_OUT holds its output, DG_RC its exit code.
dg_run_check() {
  DG_OUT="$(A1_FX_TOOLS="$TOOLS" A1_DG_CASES="${1:-}" node "$DG_CHECK" 2>&1)"; DG_RC=$?
}

dg_map_check() {
  local line n=0
  dg_run_check
  while IFS= read -r line; do
    case "$line" in
      "PASS  "*) ok "DG ${line#PASS  }"; n=$((n + 1)) ;;
      "FAIL  "*) bad "DG ${line#FAIL  }"; n=$((n + 1)) ;;
    esac
  done <<< "$DG_OUT"
  if (( n == 0 )); then bad "DG check-destructive-scan.cjs printed no case line (rc $DG_RC): $(printf '%s' "$DG_OUT" | head -c 300)"; fi
  if (( DG_RC != 0 )) && [[ "$DG_OUT" != *"FAIL  "* ]]; then bad "DG check-destructive-scan.cjs exited $DG_RC without a FAIL line"; fi
}
dg_map_check

# dg_mutant <name> <file under _shared/lib> <needle> <replacement> <case-label-prefixes, comma list> <label>...: every named label must report FAIL.
DG_MUT_N=0
dg_mutant() {
  local name="$1" file="$2" needle="$3" repl="$4" cases="$5" mdir out label; shift 5
  DG_MUT_N=$((DG_MUT_N + 1)); mk_workdir mdir "dg-mutant-$DG_MUT_N"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("needle found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$needle" "$repl" 2>&1)" || { bad "DG mutant $name: the needle was not applied: $out"; return 0; }
  out="$(A1_FX_TOOLS="$mdir/_shared/a1-tools.cjs" A1_DG_CASES="$cases" node "$DG_CHECK" 2>&1)"
  for label in "$@"; do
    case "$out" in *"FAIL  $label "*) ok "DG mutant $name: $label goes red (killed)" ;; *) bad "DG mutant $name: $label stayed green (survived)" ;; esac
  done
}
dg_mutant "W1-m1 rm-rf-var rule returns no hit" destructive-text.cjs "if (dyn) emit('rm-rf-var', ln);" "if (false) emit('rm-rf-var', ln);" "DS-C" "DS-C rm-rf-var"
dg_mutant "W1-m2 symlink check removed" destructive-scan.cjs "if (ent.mode === SYMLINK_MODE) {" "if (false) {" "DS-F1" "DS-F1"
dg_mutant "W1-m3 bootstrap skip removed" verify-destructive.cjs "if (sel.bootstrap === true) {" "if (false) {" "DG-U7" "DG-U7"
dg_mutant "W1-m4 active forced false" verify-destructive.cjs "const active = cmds.some((c) => bare(c, env));" "const active = false;" "DG-U4" "DG-U4"
dg_mutant "W1-m5 size check removed" destructive-scan.cjs "if (ent.size > MAX_FILE_BYTES) {" "if (false) {" "DS-F2" "DS-F2"
dg_mutant "W1-m6 js variable-target rule off" destructive-text.cjs "if (st.js && calls.rmTargetVariable(code, q0, rcode, 'js', st.gitAbove)) emit('rm-rf-var', ln);" "" "DS-C rm-rf-var,DS-U8 " "DS-C rm-rf-var" "DS-U8"

dg_mutant "W1-m7 a blank line keeps the git hand-over" destructive-text.cjs "if (txt === '') { st.gitNext = false; return; }" "if (txt === '') return;" "DS-U13 " "DS-U13"
dg_mutant "W1-m8 command strings over lines are not followed" destructive-text.cjs "    scanSplitCommands(bare, lang, emit, overdue);" "" "DS-U14" "DS-U14"
dg_mutant "W1-m9 a joined list is not a command" destructive-calls.cjs " || joinedVariable(code, blanked, lit, byStart)" "" "DS-U15" "DS-U15"
dg_mutant "W1-m10 a live name that is not UTF-8 is skipped" destructive-scan.cjs "if (badNameHides(ent, bins, exec)) {" "if (false) {" "DS-F12" "DS-F12"
dg_mutant "W1-m11 every rm call below a git hand-over is skipped" destructive-text.cjs "isGitsOwnRm(codeAbove(lines, i, lang), head.slice(0, m.index))" "handsToGit(codeAbove(lines, i, lang))" "DS-U16" "DS-U16"

# ============================================================================================================================
# Wave 2: wiring in runVerify, the refusal reason, the preflight `verify destructive-check`, integration and parity cases (FR-002, FR-006,
# FR-007, FR-010, FR-012). Uses the helpers of run-tests.sh, cases-needs-hull.sh (nh_env, nh_verify_raw), cases-wrapper.sh (mw_base_ok, mw_logs),
# cases-bootstrap.sh (mb_base, mb_add_wrapper, mb_logs), cases-hull.sh (mh_tools, mh_pr, mh_hook) and the ci_evidence scene (cihook, ce, ran).
# Every call sets the checker env explicitly (bare: A1_OUTER_SANDBOX unset, hull: =1) through dg_call; a bare `mc` is not allowed here.
# Labels: DG1..DG15, DG-BARE, DG-HELP, DG-USAGE, P1..P9; mutant arms W2-m0..m12 at the end. Each fixture holds inert payload built by dg_payload
# from fragments (PD-9), in a file under tests/ of a fixture repo that nothing sources or executes; the suite there is a one-line `exit 0`.
# RED-PROOF (Wave 2): see .a1/phases/065-destructive-test-sandbox-gate/evidence/wave-2.md (run against `git archive origin/main`, A1_FX_TOOLS seam).
# ============================================================================================================================
DG_RM='r''m'; DG_MK='mk''temp'
dg_payload() {
  case "$1" in
    rm-rf-var) printf '%s -rf "$T"\n' "$DG_RM" ;;
    mktemp-d) printf 'd=$(%s -d)\n' "$DG_MK" ;;
    *) echo "dg_payload: no payload for $1" >&2; exit 2 ;;
  esac
}
dg_put_bad() { mkdir -p "$1/tests" || exit 2; { echo '#!/usr/bin/env bash'; dg_payload rm-rf-var; } > "$1/tests/lib.sh"; }
dg_put_good() { mkdir -p "$1/tests" || exit 2; { echo '#!/usr/bin/env bash'; echo 'a1_fx_rm_tree "${T:?}"'; } > "$1/tests/lib.sh"; }
# BASE_HOOKs of new_pr (the file is committed on main)
dg_h_bad() { dg_put_bad "$1"; }
dg_h_good() { dg_put_good "$1"; }
dg_h_wrap_bad() { mw_base_ok "$1"; dg_put_bad "$1"; }
dg_h_boot_bad() { mb_base "$1"; dg_put_bad "$1"; }
dg_h_ci_bad() { cihook "$1"; dg_put_bad "$1"; }
dg_h_seed_bad() { seed_fixes "$1"; dg_put_bad "$1"; }
dg_h_seed_good() { seed_fixes "$1"; dg_put_good "$1"; }
dg_h_destr() { printf '{"destructive_tests":true,"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$1/.a1/verify.json"; dg_put_bad "$1"; }
# head-side edits of $P (one more commit on feat)
dg_head_add() { dg_put_bad "$P"; g "$P" add -A; g "$P" commit -q -m "head adds the lib"; }
dg_head_drop() { g "$P" rm -q tests/lib.sh; g "$P" commit -q -m "head drops the lib"; }
dg_head_symlink() { local b; b="$(printf 'x' | g "$P" hash-object -w --stdin)"; g "$P" update-index --add --cacheinfo "120000,$b,tests/link.sh"; g "$P" commit -q -m "head adds a symlink entry"; }
dg_head_big() { mkdir -p "$P/tests"; { echo '#!/usr/bin/env bash'; head -c 1048600 /dev/zero | tr '\0' '#'; echo; } > "$P/tests/big.sh"; g "$P" add -A; g "$P" commit -q -m "head adds a big file"; }
dg_hook_head_bad() { dg_put_bad "$P"; }

# dg_call <bare|hull> <fn> [args]: the call with a private spawn log and lock dir; OUT, RC, ERR as set by the fn. TMPDIR is NOT changed (the
# outer hull's rm-guard derives its roots from it); the preload mkdtemp-log.cjs logs the a1-verify-* dirs the call itself creates (dg_state).
DG_N=0
dg_call() {
  local mode="$1" had_l=0 had_s=0 old_l="" old_s=""; shift
  DG_N=$((DG_N + 1)); DG_SPAWN="$WORK/dg-spawn-$DG_N"; DG_LOCK="$WORK/dg-lock-$DG_N"; DG_MKDTEMP="$WORK/dg-mkdtemp-$DG_N"
  : > "$DG_SPAWN"; : > "$DG_MKDTEMP"
  if [[ -v A1_VERIFY_LOCK_DIR ]]; then had_l=1; old_l="$A1_VERIFY_LOCK_DIR"; fi
  if [[ -v A1_VERIFY_SPAWN_LOG ]]; then had_s=1; old_s="$A1_VERIFY_SPAWN_LOG"; fi
  export A1_VERIFY_SPAWN_LOG="$DG_SPAWN" A1_VERIFY_LOCK_DIR="${DG_LOCK_OVERRIDE:-$DG_LOCK}"   # DG_LOCK_OVERRIDE: a case that needs a lock dir of its own (DG1b)
  NODE_OPTIONS="${NODE_OPTIONS:-} --require=\"$REPO_ROOT/_test-fixtures/a1-pr-merge-check/mkdtemp-log.cjs\"" A1_FX_MKDTEMP_LOG="$DG_MKDTEMP" nh_env "$mode" "$@"; local rc=$?
  if (( had_l )); then export A1_VERIFY_LOCK_DIR="$old_l"; else unset A1_VERIFY_LOCK_DIR; fi
  if (( had_s )); then export A1_VERIFY_SPAWN_LOG="$old_s"; else unset A1_VERIFY_SPAWN_LOG; fi
  return "$rc"
}
dg_mc() { local m="$1"; shift; dg_call "$m" mc "$@"; }
dg_vr() { local m="$1"; shift; dg_call "$m" nh_verify_raw "$@"; }
dg_pre_raw() { OUT="$(cd "$P" && node "$TOOLS" verify destructive-check --project "$P" "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
dg_pre_ci_raw() { OUT="$(cd "$P" && env -u A1_GH_BIN PATH="$WORK/bin:$PATH" A1_FX_CHECKS="$WORK/ci-green.json" node "$TOOLS" verify destructive-check --project "$P" "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
dg_pre() { local m="$1"; shift; dg_call "$m" dg_pre_raw "$@"; }
# nothing started: spawn log lines | lock dir entries | a1-verify-* dirs the call created | verify-cache entries of the project
dg_state() {
  local c=0; [[ -d "$P/.a1/verify-cache" ]] && c="$(ls -A "$P/.a1/verify-cache" | wc -l | tr -d ' ')"
  printf '%s|%s|%s|%s' "$(wc -l < "$DG_SPAWN" | tr -d ' ')" "$(ls -A "$DG_LOCK" 2>/dev/null | wc -l | tr -d ' ')" "$(wc -l < "$DG_MKDTEMP" | tr -d ' ')" "$c"
}
dg_refused() { js "j.error==='destructive_tests_bare'"; }
dg_msg() { js 'j.message' 2>/dev/null || true; }
dg_norm() { printf '%s' "$1" | node "$REPO_ROOT/_test-fixtures/a1-feature-verify/normalize-run.cjs"; }
DG_HINT='start through the hull (ai-harness testlib/hull-merge-check.sh); setting A1_OUTER_SANDBOX by hand is no sandbox'

# W2-m0: a copy of _shared whose runVerify has the gate call removed (the reference of every "byte-identical" case, FR-007)
dg_patch() { # <file> <needle> <replacement> [<needle> <replacement> ...]: each needle must occur exactly once, else exit 3
  node -e '
    const fs = require("fs"); const [f, ...pairs] = process.argv.slice(1); let s = fs.readFileSync(f, "utf8");
    for (let i = 0; i < pairs.length; i += 2) { const n = s.split(pairs[i]).length - 1; if (n !== 1) { console.error("needle found " + n + " times (want exactly 1): " + pairs[i]); process.exit(3); } s = s.replace(pairs[i], () => pairs[i + 1]); }
    fs.writeFileSync(f, s);' "$@"
}
DG_GATE_CALL='const destructive = vdest.destructiveGate(dgPlan, sel, process.env, { isBareRun });'
mk_workdir DG_M0DIR dg-m0; cp -R "$REPO_ROOT/_shared" "$DG_M0DIR/_shared" || exit 2
DG_M0_OK="$(dg_patch "$DG_M0DIR/_shared/lib/verify-run.cjs" "$DG_GATE_CALL" 'const destructive = { active: false, refuse: false };' 2>&1 && echo ok)"
DG_M0="$DG_M0DIR/_shared/a1-tools.cjs"
# dg_same <label> <bare|hull> <fn> [args]: the call against the real tree and against the no-gate copy: same exit code, same normalized stdout
dg_same() {
  local label="$1" mode="$2" o1 r1 o2 r2; shift 2
  dg_call "$mode" "$@"; o1="$OUT"; r1="$RC"
  TOOLS="$DG_M0" dg_call "$mode" "$@"; o2="$OUT"; r2="$RC"
  expect "$label: exit code equals the no-gate copy" "$r2" "$r1"
  expect "$label: normalized stdout equals the no-gate copy (not empty)" "$(dg_norm "$o2")" "$(dg_norm "$o1")"
  expect "$label: the stdout is a JSON object" "object" "$(printf '%s' "$o1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(typeof JSON.parse(s))}catch(e){console.log("not json")}})')"
}
expect "DG0 premise: the W2-m0 reference copy applied its needle exactly once" "ok" "$DG_M0_OK"

dg_case_1() {
  BASE_HOOK=dg_h_bad new_pr dg1 0 0; dg_head_drop; dg_mc bare
  expect "DG1 base unguarded, head fixed, bare merge-check: exit 2, error destructive_tests_bare" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
  expect "DG1 the message names side base, file:line:rule, the total, the exact hull hint; no side head, the reason prefix is not repeated" "unguarded destructive test code would run outside a sandbox; side base: tests/lib.sh:2:rm-rf-var; 1 finding(s), 0 unscannable; $DG_HINT" "$(dg_msg)"
  expect "DG1 nothing started: spawn log, lock dir, a1-verify tmp dir and verify cache are empty" "0|0|0|0" "$(dg_state)"
  expect "DG1 stderr names the reason once" "1" "$(printf '%s' "$ERR" | grep -o 'destructive_tests_bare' | wc -l | tr -d ' ')"
  DG_LOCK_OVERRIDE="$WORK/no-such-parent/lk" dg_mc bare
  expect "DG1b placement: with an unusable lock dir the refusal is still destructive_tests_bare (the gate runs before acquireVerifyLock, lock_unusable never comes first)" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
}
dg_case_1
dg_case_2() {
  new_pr dg2 0 0; dg_head_add; dg_mc bare
  expect "DG2 head only unguarded (base clean), bare merge-check: exit 2, destructive_tests_bare" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
  expect "DG2 the message names side head and no side base" "unguarded destructive test code would run outside a sandbox; side head: tests/lib.sh:2:rm-rf-var; 1 finding(s), 0 unscannable; $DG_HINT" "$(dg_msg)"
  expect "DG2 nothing started" "0|0|0|0" "$(dg_state)"
}
dg_case_2
dg_case_3() { # a plan whose commands run through the per-command hull is never bare (stub hull as in cases-hull.sh)
  local keep="$TOOLS"
  mh_tools "${NH_SRC_DIR:-$REPO_ROOT/_shared}"; MH_BASE_HULL=none
  MH_CFG='{"outer_sandbox":{"required":true},"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}'
  mh_pr dg3 dg_hook_head_bad; dg_mc bare
  expect "DG3 per-command hull plan, unguarded head, checker bare: no destructive_tests_bare, exit 0 ok" "false|0|true" "$(dg_refused)|$RC|$(js 'j.ok')"
  expect "DG3 premise: the commands went through the hull (ARGV lines, count at least 1)" "yes" "$([[ "$(grep -c '^ARGV' "$A1_FX_HULL_LOG")" -ge 1 ]] && echo yes || echo no)"
  TOOLS="$keep"
}
dg_case_3
dg_case_3b() { # A1_OUTER_SANDBOX=1 set by a plain process (no hull): trusted like spec 047, a documented known limit
  BASE_HOOK=dg_h_bad new_pr dg3b 0 0; dg_same "DG3b A1_OUTER_SANDBOX=1 alone (no hull), unguarded base and head" hull mc
  dg_call hull mc
  expect "DG3b the flag alone passes the gate (known limit, FR-007): no destructive_tests_bare, exit 0" "false|0" "$(dg_refused)|$RC"
}
dg_case_3b
dg_case_4() {
  BASE_HOOK=dg_h_good new_pr dg4 0 0; dg_same "DG4 guarded fixture, bare merge-check" bare mc
  expect "DG4 not refused, exit 0" "false|0" "$(dg_refused)|$RC"
}
dg_case_4
dg_case_5() {
  mw_logs dg5; BASE_HOOK=dg_h_wrap_bad new_pr dg5 0 0; dg_same "DG5 wrapper on every command, unguarded base and head, bare" bare mc
  expect "DG5 not refused, exit 0" "false|0" "$(dg_refused)|$RC"
}
dg_case_5
dg_case_6() { # bootstrap: the base declares no wrapper, the head adds one and drops the unguarded lib (all head commands wrapped)
  mb_logs dg6; BASE_HOOK=dg_h_boot_bad new_pr dg6 0 0; dg_put_good "$P"; mb_add_wrapper
  dg_same "DG6 bootstrap (unguarded base, guarded wrapped head), bare" bare mc
  expect "DG6 not refused; the base side was skipped by the bootstrap rule" "false|base_skipped_bootstrap" "$(dg_refused)|$(js 'j.suites.base_side')"
}
dg_case_6
dg_case_7() { # verify run without --base: the live work tree counts (untracked, not ignored)
  new_pr dg7 0 0; dg_put_bad "$P"; dg_vr bare
  expect "DG7 untracked unguarded file under tests/, no --base, bare: exit 2, destructive_tests_bare, side head" "2|destructive_tests_bare|side head: tests/lib.sh:2:rm-rf-var" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'side head: tests/lib.sh:2:rm-rf-var' && echo 'side head: tests/lib.sh:2:rm-rf-var' || echo no)"
  expect "DG7 nothing started" "0|0|0" "$(dg_state | cut -d'|' -f1-3)"
  dg_put_good "$P"; dg_vr bare
  expect "DG7 the live file fixed (HEAD has no lib): not refused, exit 0" "false|0" "$(dg_refused)|$RC"
}
dg_case_7
dg_case_8() { # a result-cache hit still passes the gate: the gate sits before the cache lookup
  new_pr dg8 0 0; dg_head_add; dg_vr hull --base main
  expect "DG8 first run hulled (gate inactive), cache on: exit 0, cache.head miss" "0|miss" "$RC|$(js 'j.cache.head')"
  dg_vr bare --base main
  expect "DG8 second run bare, same sha: refused with destructive_tests_bare (exit 2), the cache entry was not served" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
  dg_vr hull --base main
  expect "DG8 control: hulled again, same sha: cache.head hit (the entry exists, the refusal is the gate)" "0|hit" "$RC|$(js 'j.cache.head')"
}
dg_case_8
dg_case_9() {
  new_pr dg9a 0 0; dg_head_symlink; dg_vr bare --base main --no-cache
  expect "DG9a symlink entry in the head tree through verify run: exit 2, destructive_tests_bare, names the path, one unscannable" "2|destructive_tests_bare|true|true" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'tests/link.sh:unscannable(' && echo true || echo false)|$(dg_msg | grep -qF '0 finding(s), 1 unscannable' && echo true || echo false)"
  expect "DG9a nothing started" "0|0|0" "$(dg_state | cut -d'|' -f1-3)"
  new_pr dg9b 0 0; dg_head_big; dg_vr bare --base main --no-cache
  expect "DG9b file over 1 MiB: exit 2, destructive_tests_bare, names the path" "2|destructive_tests_bare|true" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'tests/big.sh:unscannable(' && echo true || echo false)"
  BASE_HOOK=dg_h_good new_pr dg9c 0 0
  A1_DESTRUCTIVE_SCAN_FAULT=tests/lib.sh dg_vr bare --base main --no-cache
  expect "DG9c forced scanner fault on one path: exit 2, destructive_tests_bare, names the path" "2|destructive_tests_bare|true" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'tests/lib.sh:unscannable(' && echo true || echo false)"
  dg_vr bare --base main --no-cache
  expect "DG9c control: the same fixture without the fault passes (exit 0)" "false|0" "$(dg_refused)|$RC"
  expect "DG9c control: a run that starts is counted (one a1-verify dir)" "1" "$(dg_state | cut -d'|' -f3)"
}
dg_case_9
dg_case_10() { # the ci_evidence path spawns nothing and scans nothing: the fault seam would refuse if the reader ran
  BASE_HOOK=dg_h_ci_bad new_pr dg10 0 0
  A1_DESTRUCTIVE_SCAN_FAULT=tests/lib.sh dg_call bare ce "$WORK/ci-green.json"
  expect "DG10 ci_evidence used (all checks green), unguarded base and head, bare, fault seam armed: exit 0, used true, no command ran" "0|true|no|false" "$RC|$(js 'j.ci_evidence.used')|$(ran)|$(dg_refused)"
  A1_DESTRUCTIVE_SCAN_FAULT=tests/lib.sh dg_call bare ce "$WORK/ci-green.json" --no-ci-evidence
  expect "DG10 premise: the forced local run (--no-ci-evidence) on the same scene is refused (the reader does run there)" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
}
dg_case_10
dg_case_11() { # --bug does not clear the refusal; it still clears a plain shared red (control)
  BASE_HOOK=dg_h_seed_good new_pr dg11c 1 1; dg_mc bare --bug "$NH_BUG"
  expect "DG11 control: a guarded fixture, red on both sides, --bug resolving: exit 0 (--bug clears the shared red)" "0|false" "$RC|$(dg_refused)"
  BASE_HOOK=dg_h_seed_bad new_pr dg11 1 1; dg_mc bare --bug "$NH_BUG"
  expect "DG11 the same with an unguarded lib: --bug does not clear it: exit 2, destructive_tests_bare" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
}
dg_case_11
dg_case_12() { # placement: wrapper_required still wins (the gate runs after the asserts) and nothing started
  BASE_HOOK=dg_h_destr new_pr dg12 0 0; dg_mc bare
  expect "DG12 destructive_tests true without a wrapper plus an unguarded lib: exit 2, error wrapper_required (not destructive_tests_bare)" "2|wrapper_required" "$RC|$(js 'j.error')"
  expect "DG12 nothing started" "0|0|0|0" "$(dg_state)"
}
dg_case_12
dg_case_13() { # no repository: the live files are what runs, so they are scanned
  P="$WORK/dg13"; a1_fx_rm_tree "${P:?}"; mkdir -p "$P/.a1" "$P/tests"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$P/suite.sh"; printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; dg_put_bad "$P"
  dg_vr bare --no-cache
  expect "DG13 no git repository, unguarded test lib, bare verify run: exit 2, destructive_tests_bare, side head" "2|destructive_tests_bare|yes" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'side head: tests/lib.sh:2:rm-rf-var' && echo yes || echo no)"
  dg_pre bare
  expect "DG13 the preflight: active, the head side was scanned, exit 1" "1|true|true|true" "$RC|$(js 'j.active')|$(js 'j.would_refuse')|$(js 'j.sides.head.scanned')"
  dg_put_good "$P"; dg_vr bare --no-cache
  expect "DG13b no git repository, guarded test lib: exit 0, verdict pass" "false|0|pass" "$(dg_refused)|$RC|$(js 'j.verdict')"
  dg_put_bad "$P"; git -C "$P" init -q -b main; dg_vr bare --no-cache
  expect "DG13c a repository with an unborn branch, unguarded test lib: exit 2, destructive_tests_bare" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
  a1_fx_rm_tree "${P:?}/.git"; printf 'gitdir: %s/dg13-no-such-gitdir\n' "$WORK" > "$P/.git"; dg_vr bare --no-cache
  expect "DG13e a .git file whose gitdir does not exist is no repository: the unguarded lib is found, exit 2" "2|destructive_tests_bare|yes" "$RC|$(js 'j.error')|$(dg_msg | grep -qF 'side head: tests/lib.sh:2:rm-rf-var' && echo yes || echo no)"
  dg_put_good "$P"; dg_vr bare --no-cache
  expect "DG13f the same dangling .git file with a guarded lib: exit 0, verdict pass" "false|0|pass" "$(dg_refused)|$RC|$(js 'j.verdict')"
  printf 'garbage\n' > "$P/.git"; dg_vr bare --no-cache
  expect "DG13d a .git entry that git cannot read: exit 2, destructive_tests_bare, unscannable (git), never 'no repository'" "2|destructive_tests_bare|yes" "$RC|$(js 'j.error')|$(dg_msg | grep -qF '(git):unscannable(' && echo yes || echo no)"
}
dg_case_13
dg_head_wrap_bad() { dg_put_bad "$P"; printf '{"wrapper":{"argv":["/usr/bin/env"]},"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; g "$P" add -A; g "$P" commit -q -m "head declares a pass-through wrapper"; }
dg_case_14() { # bootstrap: the wrapper comes from the head under review, so it does not switch the gate off
  BASE_HOOK=dg_h_good new_pr dg14 0 0; dg_head_wrap_bad; dg_mc bare
  expect "DG14 base without wrapper, head adds /usr/bin/env and an unguarded lib: exit 2, destructive_tests_bare" "2|destructive_tests_bare" "$RC|$(js 'j.error')"
  expect "DG14 nothing started" "0|0|0|0" "$(dg_state)"
  dg_pre bare --base main
  expect "DG14 the preflight agrees: exit 1, would_refuse true" "1|true" "$RC|$(js 'j.would_refuse')"
}
dg_case_14
# The suite argv is a script of the project that the -bash32 probe starts. It only notes the probe; the unguarded lib beside it is never run.
dg_put_probe() {
  mkdir -p "$1/tests"
  printf '#!/usr/bin/env bash\nif [ "${1:-}" = -c ]; then echo probe >> "${A1_FX_DG_PROBE:?}"; echo 3; fi\nexit 0\n' > "$1/tests/run.sh"; chmod +x "$1/tests/run.sh"
  printf '{"commands":[{"id":"unit-bash32","argv":["./tests/run.sh"]}]}\n' > "$1/.a1/verify.json"
}
dg_h_probe_bad() { dg_put_probe "$1"; dg_put_bad "$1"; }
dg_h_probe_good() { dg_put_probe "$1"; dg_put_good "$1"; }
dg_probes() { wc -l < "$A1_FX_DG_PROBE" | tr -d ' '; }
dg_case_15() { # the gate runs before the -bash32 probe of a project file
  export A1_FX_DG_PROBE="$WORK/dg-probe"; : > "$A1_FX_DG_PROBE"
  BASE_HOOK=dg_h_probe_bad new_pr dg15 0 0
  dg_vr bare --no-cache
  expect "DG15 bare verify run without --base, probe of a project script, unguarded lib: exit 2, not probed, spawn log empty" "2|destructive_tests_bare|0|0" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_state | cut -d'|' -f1)"
  dg_vr bare --base main --no-cache
  expect "DG15 the same with --base: exit 2, not probed, spawn log empty" "2|destructive_tests_bare|0|0" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_state | cut -d'|' -f1)"
  dg_pre bare
  expect "DG15 the preflight without --base: exit 1, nothing probed" "1|0" "$RC|$(dg_probes)"
  dg_pre bare --base main
  expect "DG15 the preflight with --base: exit 1, nothing probed" "1|0" "$RC|$(dg_probes)"
  dg_vr hull --no-cache
  expect "DG15b under A1_OUTER_SANDBOX=1 the script is probed as before" "0|1" "$RC|$(dg_probes)"
  : > "$A1_FX_DG_PROBE"; BASE_HOOK=dg_h_probe_good new_pr dg15c 0 0; dg_vr bare --no-cache
  expect "DG15c guarded lib, bare: probed once as before and the run passes" "0|1" "$RC|$(dg_probes)"
  unset A1_FX_DG_PROBE
}
dg_case_15
dg_case_15d() { # --base scans the commit, the probe starts the live file: that file is judged too
  export A1_FX_DG_PROBE="$WORK/dg-probe-live"; : > "$A1_FX_DG_PROBE"
  BASE_HOOK=dg_h_probe_good new_pr dg15d 0 0
  dg_payload rm-rf-var >> "$P/tests/run.sh" # uncommitted, and behind `exit 0`: judged as text, never reached
  dg_vr bare --base main --no-cache
  expect "DG15d the probed script differs from the commit and is unguarded: exit 2, destructive_tests_bare, not probed" "2|destructive_tests_bare|0|yes" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_msg | grep -qF 'tests/run.sh:' && echo yes || echo no)"
  unset A1_FX_DG_PROBE
}
dg_case_15d
# A required hull covers the commands, not the probe: it starts the project script bare. The hull is the recording stub of cases-hull.sh.
dg_h_probe_hull() { # BASE_HOOK: the hull is required; DG_HULL_PROBE=bad puts unguarded text into the probed script itself
  dg_put_probe "$1"; dg_put_good "$1"
  printf '{"outer_sandbox":{"required":true},"commands":[{"id":"unit-bash32","argv":["./tests/run.sh"]}]}\n' > "$1/.a1/verify.json"
  if [[ "$DG_HULL_PROBE" = bad ]]; then dg_payload rm-rf-var >> "$1/tests/run.sh"; fi
}
dg_case_15e() {
  local keep="$TOOLS"
  export A1_FX_DG_PROBE="$WORK/dg-probe-hull" A1_FX_HULL_LOG="$WORK/dg-hull-log"; : > "$A1_FX_DG_PROBE"; : > "$A1_FX_HULL_LOG"
  mh_tools "$(dirname "$keep")"
  DG_HULL_PROBE=bad BASE_HOOK=dg_h_probe_hull new_pr dg15e 0 0; dg_vr bare --base main --no-cache
  expect "DG15e required hull, unguarded probed script: exit 2, destructive_tests_bare, not probed" "2|destructive_tests_bare|0" "$RC|$(js 'j.error')|$(dg_probes)"
  : > "$A1_FX_DG_PROBE"; DG_HULL_PROBE=good BASE_HOOK=dg_h_probe_hull new_pr dg15e2 0 0; dg_vr bare --base main --no-cache
  expect "DG15e2 required hull, guarded probed script: probed once and the run passes" "0|1" "$RC|$(dg_probes)"
  TOOLS="$keep"; unset A1_FX_DG_PROBE A1_FX_HULL_LOG
}
dg_case_15e
dg_case_15f() { # the probed script sources test files: on a dirty tree the live test files are judged too
  export A1_FX_DG_PROBE="$WORK/dg-probe-dirty"; : > "$A1_FX_DG_PROBE"
  BASE_HOOK=dg_h_probe_good new_pr dg15f 0 0
  dg_put_bad "$P" # uncommitted: the scanned commit is clean, the probed script is unchanged
  dg_vr bare --base main --no-cache
  expect "DG15f dirty tree, unguarded live lib beside the probed script: exit 2, destructive_tests_bare, not probed" "2|destructive_tests_bare|0|yes" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_msg | grep -qF 'tests/lib.sh:' && echo yes || echo no)"
  unset A1_FX_DG_PROBE
}
dg_case_15f
dg_case_15g() { # the same with a required hull on every command: the gate is inactive, the probe still starts bare
  local keep="$TOOLS"
  export A1_FX_DG_PROBE="$WORK/dg-probe-hull-dirty" A1_FX_HULL_LOG="$WORK/dg-hull-log-dirty"; : > "$A1_FX_DG_PROBE"; : > "$A1_FX_HULL_LOG"
  mh_tools "$(dirname "$keep")"
  DG_HULL_PROBE=good BASE_HOOK=dg_h_probe_hull new_pr dg15g 0 0
  dg_put_bad "$P" # uncommitted
  dg_vr bare --base main --no-cache
  expect "DG15g required hull, good probed script, uncommitted unguarded lib: exit 2, destructive_tests_bare, not probed" "2|destructive_tests_bare|0|yes" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_msg | grep -qF 'tests/lib.sh:' && echo yes || echo no)"
  TOOLS="$keep"; unset A1_FX_DG_PROBE A1_FX_HULL_LOG
}
dg_case_15g
dg_case_15h() { # the only change of the tree is below .a1/: it is dirty for the probe all the same
  export A1_FX_DG_PROBE="$WORK/dg-probe-a1"; : > "$A1_FX_DG_PROBE"
  BASE_HOOK=dg_h_probe_good new_pr dg15h 0 0
  dg_put_bad "$P/.a1"
  dg_vr bare --base main --no-cache
  expect "DG15h the only change is an unguarded lib below .a1/: exit 2, destructive_tests_bare, not probed" "2|destructive_tests_bare|0|yes" "$RC|$(js 'j.error')|$(dg_probes)|$(dg_msg | grep -qF '.a1/tests/lib.sh:' && echo yes || echo no)"
  unset A1_FX_DG_PROBE
}
dg_case_15h

# DG-BARE: the gate has ONE bare-ness decision; the fallback copy in verify-destructive.cjs equals the real isBareRun on every arm
dg_case_bare() {
  local got
  got="$(node -e '
    const root = require("path").dirname(process.argv[1]);
    const run = require(root + "/lib/verify-run.cjs"); const vd = require(root + "/lib/verify-destructive.cjs");
    const cmds = [{}, { wrapper: { argv: ["w"] } }, { hull: { bin: "h" } }, { wrapper: { argv: ["w"] }, hull: { bin: "h" } }];
    const envs = [{}, { A1_OUTER_SANDBOX: "1" }, { A1_OUTER_SANDBOX: "0" }, { A1_OUTER_SANDBOX: "" }, { A1_OUTER_SANDBOX: "true" }];
    const bad = []; let n = 0;
    for (const c of cmds) for (const e of envs) { n += 1; if (typeof run.isBareRun !== "function") { bad.push("isBareRun is not exported"); continue; } if (run.isBareRun(c, e) !== vd.localIsBareRun(c, e)) bad.push(JSON.stringify([c, e])); }
    console.log(n + "|" + bad.join(";"));' "$TOOLS" 2>&1)"
  expect "DG-BARE isBareRun is exported by verify-run.cjs and the fallback of verify-destructive.cjs equals it on 20 cmd/env arms" "20|" "$got"
}
dg_case_bare
dg_case_help() {
  local vh usage
  vh="$(nh_doc_text "$(cd "$(dirname "$TOOLS")/.." && pwd)" help-verify.cjs VERIFY_HELP)"
  usage="$(cd "$WORK" && node "$TOOLS" verify 2>&1 >/dev/null)"
  has() { grep -qF -- "$2" <<<"$1" && echo yes || echo no; }
  expect "DG-HELP VERIFY_HELP names the subcommand, the reason, the hull hint, --pr, the flag limit and the gitlink limit" "yes|yes|yes|yes|yes|yes" "$(has "$vh" 'verify destructive-check')|$(has "$vh" 'destructive_tests_bare')|$(has "$vh" "$DG_HINT")|$(has "$vh" '--pr <n>')|$(has "$vh" 'the flag is a declaration, not proof')|$(has "$vh" 'gitlink')"
  expect "DG-USAGE the usage string of cmdVerify names the subcommand with its flags" "yes" "$(has "$usage" 'verify destructive-check [--base <ref>] [--project <dir>] [--pr <n>]')"
}
dg_case_help

# ---------- P1..P9: the preflight against the real run ----------
dg_case_p1() {
  BASE_HOOK=dg_h_bad new_pr dgp1 0 0; dg_head_drop; dg_pre bare --base main
  expect "P1 bare, unguarded base: the preflight exits 1, would_refuse true, the base finding is listed" "1|true|tests/lib.sh:2:rm-rf-var" "$RC|$(js 'j.would_refuse')|$(js "j.sides.base.findings.map(f=>f.path+':'+f.line+':'+f.rule).join()")"
  expect "P1 the preflight started nothing (spawn log, lock dir, tmp dir, cache)" "0|0|0|0" "$(dg_state)"
  expect "P1 the head side is clean and was scanned, the reason is destructive_tests_bare" "0|true|destructive_tests_bare" "$(js 'j.sides.head.findings.length')|$(js 'j.sides.head.scanned')|$(js 'j.reason')"
  local pre="$RC"; dg_mc bare
  expect "P1 parity: the real merge-check refuses (exit 2 destructive_tests_bare) exactly when the preflight exits 1" "1|2|true" "$pre|$RC|$(dg_refused)"
}
dg_case_p1
dg_case_p2() {
  BASE_HOOK=dg_h_bad new_pr dgp2 0 0; dg_pre hull --base main
  expect "P2 hulled (A1_OUTER_SANDBOX=1): the preflight exits 0, inactive, would_refuse false" "0|false|false" "$RC|$(js 'j.would_refuse')|$(js 'j.active')"
  local pre="$RC"; dg_mc hull
  expect "P2 parity: the real run is not refused" "0|false" "$pre|$(dg_refused)"
}
dg_case_p2
dg_case_p3() {
  mw_logs dgp3; BASE_HOOK=dg_h_wrap_bad new_pr dgp3 0 0; dg_pre bare --base main
  expect "P3 wrapper on every command: the preflight exits 0, inactive" "0|false|false" "$RC|$(js 'j.would_refuse')|$(js 'j.active')"
  local pre="$RC"; dg_mc bare
  expect "P3 parity: the real run is not refused" "0|false" "$pre|$(dg_refused)"
}
dg_case_p3
dg_case_p4() { # Q1 = A: --pr makes the preflight call the exported ciDecision
  BASE_HOOK=dg_h_ci_bad new_pr dgp4 0 0
  dg_call bare dg_pre_ci_raw --base main --pr 7
  expect "P4 ci_evidence with --pr (gh stub): the preflight exits 0, ci_evidence used, the findings (base and head, 2) stay listed as info" "0|true|false|2" "$RC|$(js 'j.ci_evidence.used')|$(js 'j.would_refuse')|$(js 'j.findings')"
  expect "P4 the preflight started nothing" "0|0|0|0" "$(dg_state)"
  local pre="$RC"; dg_call bare ce "$WORK/ci-green.json"
  expect "P4 parity: the real merge-check takes the CI path and is not refused" "0|true|false" "$pre|$(js 'j.ci_evidence.used')|$(dg_refused)"
  dg_pre bare --base main
  expect "P4b without --pr the CI shortcut counts as not used (conservative): exit 1, would_refuse true" "1|true" "$RC|$(js 'j.would_refuse')"
}
dg_case_p4
dg_case_p5() {
  mb_logs dgp5; BASE_HOOK=dg_h_boot_bad new_pr dgp5 0 0; dg_put_good "$P"; mb_add_wrapper; dg_pre bare --base main
  expect "P5 bootstrap (unguarded base without wrapper, guarded wrapped head): the preflight exits 0" "0|false" "$RC|$(js 'j.would_refuse')"
  local pre="$RC"; dg_mc bare
  expect "P5 parity: the real run is not refused" "0|false" "$pre|$(dg_refused)"
}
dg_case_p5
dg_case_p6() {
  new_pr dgp6 0 0
  dg_pre bare --base main --pr abc
  expect "P6 --pr abc: exit 2, error usage" "2|usage" "$RC|$(js 'j.error')"
  dg_pre bare --base main stray
  expect "P6 an unexpected argument: exit 2, error usage" "2|usage" "$RC|$(js 'j.error')"
  dg_pre bare --base no-such-ref
  expect "P6 an unresolvable --base: exit 2" "2" "$RC"
  dg_pre bare --out x.md
  expect "P6 a flag of another subcommand (--out): exit 2, error usage" "2|usage" "$RC|$(js 'j.error')"
  OUT="$(cd "$P" && node "$TOOLS" verify destructive-check --project "$WORK/no-such-dir" --base main 2>/dev/null)"; RC=$?
  expect "P6 --project that does not exist: exit 2, error usage" "2|usage" "$RC|$(js 'j.error')"
}
dg_case_p6
dg_case_p7() {
  BASE_HOOK=dg_h_good new_pr dgp7 0 0; dg_pre bare --base main --phase pr-7
  expect "P7 --phase is accepted through the facade (registry invoke row): exit 0, ok" "0|true" "$RC|$(js 'j.ok')"
}
dg_case_p7
dg_case_p8() {
  BASE_HOOK=dg_h_good new_pr dgp8 0 0
  A1_DESTRUCTIVE_SCAN_FAULT=tests/lib.sh dg_pre bare --base main
  expect "P8 an unscannable entry while active (the same path on both sides): exit 2, would_refuse true, 2 unscannable" "2|true|2" "$RC|$(js 'j.would_refuse')|$(js 'j.unscannable')"
  local pre="$RC"; A1_DESTRUCTIVE_SCAN_FAULT=tests/lib.sh dg_mc bare
  expect "P8 parity: the real run is refused (exit 2 destructive_tests_bare)" "2|2|true" "$pre|$RC|$(dg_refused)"
}
dg_case_p8
dg_case_p9() {
  BASE_HOOK=dg_h_good new_pr dgp9 0 0; dg_pre bare --base main
  expect "P9 guarded fixture, bare: active, no findings, exit 0" "0|true|false|0" "$RC|$(js 'j.active')|$(js 'j.would_refuse')|$(js 'j.findings')"
  dg_pre bare
  expect "P9 without --base (live tree): exit 0 as well" "0" "$RC"
}
dg_case_p9
dg_h_ci_env() { dg_h_ci_bad "$1"; node -e 'const fs = require("fs"); const f = process.argv[1]; const c = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...c, requires_env: ["A1_FX_DG_NEVER_SET"] }) + "\n");' "$1/.a1/verify.json"; }
dg_case_p10() { # an earlier assert stops the prelude: with green CI the real merge-check runs nothing, so the preflight passes too
  BASE_HOOK=dg_h_ci_env new_pr dgp10 0 0
  dg_call bare dg_pre_ci_raw --base main --pr 7
  expect "P10 requires_env unset and green CI: the preflight exits 0 and names env_missing as the prelude reason" "0|false|true|env_missing" "$RC|$(js 'j.would_refuse')|$(js 'j.ci_evidence.used')|$(js 'j.prelude.reason')"
  local pre="$RC"; dg_call bare ce "$WORK/ci-green.json"
  expect "P10 parity: the real merge-check takes the CI path" "0|true" "$pre|$(js 'j.ci_evidence.used')"
  dg_pre bare --base main
  expect "P10b without --pr the prelude reason stands: exit 2, env_missing" "2|env_missing" "$RC|$(js 'j.error')"
}
dg_case_p10

# ---------- mutant arms W2-m0..m12 (a copy of _shared with the named change; every named label must report FAIL there) ----------
# dg_mutant2 <name> <file under _shared/lib> <case fn> <needle> <replacement> [<needle> <replacement> ...] -- <label>...
dg_mutant2() {
  local name="$1" file="$2" fn="$3" mdir out label; shift 3
  local -a pairs=()
  while [[ "$#" -gt 0 && "$1" != -- ]]; do pairs+=("$1"); shift; done; shift
  DG_MUT_N=$((DG_MUT_N + 1)); mk_workdir mdir "dg-mutant-$DG_MUT_N"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(dg_patch "$mdir/_shared/lib/$file" "${pairs[@]}" 2>&1)" || { bad "DG mutant $name: the needle was not applied: $out"; return 0; }
  out="$( TOOLS="$mdir/_shared/a1-tools.cjs"; NH_SRC_DIR="$mdir/_shared"; "$fn" 2>&1 )"
  for label in "$@"; do
    case "$out" in *"FAIL  $label "*) ok "DG mutant $name: $label goes red (killed)" ;; *) bad "DG mutant $name: $label stayed green (survived)" ;; esac
  done
}
dg_arm_12() { dg_case_1; dg_case_2; }
dg_arm_m2() { dg_case_1; }
dg_arm_m3() { dg_case_3b; dg_case_p2; }
dg_arm_m5() { dg_case_p4; }
dg_arm_m7() { dg_case_13; }
dg_arm_m8() { dg_case_15; }
dg_arm_m9() { dg_case_15d; }
dg_arm_m10() { dg_case_15e; }
dg_arm_m11() { dg_case_15f; dg_case_15g; }
dg_arm_m12() { dg_case_15h; }
DG_REFUSE_LINE="if (destructive.refuse) throw new VerifyError(destructive.reason, destructive.message.slice(destructive.reason.length + 2));"
# m0: the gate call removed (the byte-identical reference): the refusal cases must go red
dg_mutant2 "W2-m0 gate call removed from runVerify" verify-run.cjs dg_arm_12 "$DG_GATE_CALL" 'const destructive = { active: false, refuse: false };' -- DG1 DG2
dg_mutant2 "W2-m1 refusal throw disabled (the scan still runs)" verify-run.cjs dg_arm_12 "$DG_REFUSE_LINE" 'if (false) throw new VerifyError(destructive.reason, "x");' -- DG1 DG2
dg_mutant2 "W2-m2 gate moved after acquireVerifyLock" verify-run.cjs dg_arm_m2 "$DG_REFUSE_LINE" '' "const runEnv = { ...process.env, A1_VERIFY_LOCK_TOKEN: lock.token };" "const runEnv = { ...process.env, A1_VERIFY_LOCK_TOKEN: lock.token };
  if (destructive.refuse) throw new VerifyError(destructive.reason, destructive.message.slice(destructive.reason.length + 2));" -- DG1b
dg_mutant2 "W2-m3 bare decision ignores the env flag and the hull (active always)" verify-run.cjs dg_arm_m3 "return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';" 'return true;' -- DG3b P2
dg_mutant2 "W2-m4 reason string changed" verify-destructive.cjs dg_arm_m2 "const REASON = 'destructive_tests_bare';" "const REASON = 'destructive_tests_barred';" -- DG1
dg_mutant2 "W2-m5 preflight never asks ciDecision (--pr ignored)" verify-cli.cjs dg_arm_m5 "    ci = ciFor(opts, d);" "    ci = { checked: false, used: false, why: 'mutant' };" -- P4
dg_mutant2 "W2-m7 a git failure is not told apart from no repository" verify-destructive.cjs dg_arm_m7 "if (state.cause) return {" "if (false) return {" -- DG13d
dg_mutant2 "W2-m8 the gate is not asked before the -bash32 probe" verify-host.cjs dg_arm_m8 "host.beforeProbe(key);" "" -- DG15
dg_mutant2 "W2-m9 the live file of a probe is not judged" verify-destructive.cjs dg_arm_m9 "if (live.findings.length + live.unscannable.length === 0) return;" "return;" -- DG15d
dg_mutant2 "W2-m10 the probe of a hulled run is not judged" verify-destructive.cjs dg_arm_m10 "if (process.env[OUTER_SANDBOX_ENV] === '1') return;" "if (process.env[OUTER_SANDBOX_ENV] === '1' || !d.active) return;" -- DG15e
dg_mutant2 "W2-m11 a dirty live tree is not judged before a probe" verify-destructive.cjs dg_arm_m11 "if (!liveTreeRead && statusPaths(project).length > 0) judge(" "if (false) judge(" -- DG15f DG15g
dg_mutant2 "W2-m12 a change below .a1/ does not count as dirty" verify-destructive.cjs dg_arm_m12 "statusPaths(project).length > 0" "statusPaths(project).some((p) => !p.startsWith('.a1/'))" -- DG15h
dg_mutant "W2-m6 scanner spawns a shell" destructive-scan.cjs "const r = spawnSync('git', ['-C', project, 'ls-files'" "spawnSync('sh', ['-c', 'true']); const r = spawnSync('git', ['-C', project, 'ls-files'" "DS-X" "DS-X"

. "$(dirname "${BASH_SOURCE[0]}")/cases-destructive-doc.sh"
