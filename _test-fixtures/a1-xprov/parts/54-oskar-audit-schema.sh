#!/usr/bin/env bash
# Part 54 — spec 041 (feature 051): the Oskar consent route, shard d. Wave 0: the harness self-test. Wave 1 adds the audit-line and marker schema.
# Sourced by run-tests.sh (shard d). Expectations are literals written from the plan text, never read from the code under test.
#   H1  the owner guard refuses an unsafe HOME, TMPDIR, state dir or tmux socket with exit 2 and a named reason (probe in a child shell)
#   H2  the whole shard run aborts with exit 2 and a named reason when the inherited tmux socket lies outside the suite root
#   H3  the tree copy of make_oskar_tree is in test mode: TEST_MODE true, the fixture pin, owner-route on the private socket only
#   H4  the fixture delegation record matches its pinned sha256; hubs and transcript templates exist
#   H5  a mutant arm whose anchor is missing is reported FAIL, an anchor found once is applied, a file outside the suite root is refused

mk_workdir TMP54 "a1x54"
[[ -n "$TMP54" && -d "$TMP54" ]] || { echo "FAIL  part 54: mk_workdir failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
PASSWD_HOME_54="$REAL_PASSWD_HOME"
ROOT54="$(cd "$A1_FX_ROOT" && pwd -P)"
G54=(A1_FX_ROOT="$ROOT54" HOME="$ROOT54/home" TMPDIR="$ROOT54" A1_OWNER_STATE_DIR="$ROOT54/owner-state")

# --- H1 ---
probe54() { # <name> <want-rc> <want-reason|""> <VAR=value...>
  local name="$1" want="$2" reason="$3" out rc; shift 3
  out="$(xp_oskar_guard_probe "$@")"; rc=$?
  assert_rc "H1 guard: $name" "$want" "$rc" "$out"
  [[ -z "$reason" ]] || { case "$out" in *"guard: $reason"*) ok "H1 guard: $name names $reason" ;; *) bad "H1 guard: $name does not name $reason (got ${out:0:160})" ;; esac; }
}
probe54 "a safe environment passes" 0 "" "${G54[@]}"
probe54 "HOME equal to the passwd home aborts" 2 home_is_real_home "${G54[@]}" HOME="$PASSWD_HOME_54"
probe54 "TMPDIR outside the suite root aborts" 2 tmpdir_outside_sandbox "${G54[@]}" TMPDIR="$(dirname "$ROOT54")"
probe54 "state dir outside the suite root aborts" 2 state_dir_outside_sandbox "${G54[@]}" A1_OWNER_STATE_DIR="$(dirname "$ROOT54")/state"
probe54 "tmux socket outside the suite root aborts" 2 tmux_socket_outside_sandbox "${G54[@]}" A1_OWNER_TMUX_SOCKET="$(dirname "$ROOT54")/tmux.sock"
probe54 "state dir unset aborts" 2 state_dir_unset "${G54[@]}" A1_OWNER_STATE_DIR=

# --- H2: the real harness refuses to start shard d with a socket outside the root (child run; the marker stops recursion if the guard were missing) ---
if [[ -z "${A1_XP_D_SELFTEST:-}" ]]; then
  OUT54="$(A1_XP_D_SELFTEST=1 A1_OWNER_TMUX_SOCKET="$(dirname "$ROOT54")/outside.sock" bash "$SUITE/run-tests-d.sh" 2>&1)"; RC54=$?
  assert_rc "H2 shard d with an outside tmux socket aborts" 2 "$RC54" "${OUT54:0:200}"
  case "$OUT54" in *"guard: tmux_socket_outside_sandbox"*) ok "H2 the abort names tmux_socket_outside_sandbox" ;; *) bad "H2 the abort does not name its reason (got ${OUT54:0:200})" ;; esac
  case "$OUT54" in *"shard: d"*) bad "H2 the shard started its parts despite the unsafe socket" ;; *) ok "H2 no part ran before the abort" ;; esac
fi

# --- H3 ---
make_oskar_tree; T54="$TREE"
assert_eq "H3 the tree copy reports TEST_MODE === true" "$(node -p 'require(process.argv[1]).TEST_MODE === true' "$T54/_shared/lib/xprov-owner-home.cjs")" "true"
assert_eq "H3 the live owner-home module has no TEST_MODE" "$(node -p 'require(process.argv[1]).TEST_MODE === undefined' "$REPO_ROOT/_shared/lib/xprov-owner-home.cjs")" "true"
assert_eq "H3 the pin module of the tree copy is the fixture pin" "$(node -p 'require(process.argv[1]).FIXTURE_PIN === true' "$T54/_shared/lib/xprov-oskar-pin.cjs")" "true"
assert_eq "H3 owner-route of the tree copy uses the private socket only (no default tmux)" "$(xp_oskar_tree_problem "$T54")" ""
# the plain xprov tree is NOT in test mode: owner-route there would use the default tmux server (the reason for the combined fake)
make_tree; assert_eq "H3 the plain xprov fake has no TEST_MODE (control)" "$(node -p 'require(process.argv[1]).TEST_MODE === undefined' "$TREE/_shared/lib/xprov-owner-home.cjs")" "true"
assert_eq "H3 the tree check names the plain tree as not in test mode (control, the guard goes red)" "$(xp_oskar_tree_problem "$TREE" | head -n 1)" "tree_not_in_test_mode"

# --- H4 ---
REC54="$XP_OSKAR_DIR/record/2026-12-09-oskar-entscheidet-codex-pruefung.md"
PIN54="$T54/_shared/lib/xprov-oskar-pin.cjs"
assert_eq "H4 the fixture record matches the sha256 its fixture pin names" "$(sha256_of "$REC54")" "$(node -p 'require(process.argv[1]).DELEGATION_RECORD_SHA256[0]' "$PIN54")"
assert_eq "H4 the fixture record carries the frontmatter the pin requires" "$(node -p 'const f=require("fs").readFileSync(process.argv[1],"utf8").split("\n"); const p=require(process.argv[2]).REQUIRED_FRONTMATTER; Object.entries(p).every(([k,v])=>f.includes(k+": "+v))' "$REC54" "$PIN54")" "true"
for h54 in vf dup conflict body other nofm; do [[ -f "$XP_OSKAR_DIR/hubs/$h54.md" ]] && ok "H4 fixture hub $h54.md exists" || bad "H4 fixture hub $h54.md is missing"; done
assert_eq "H4 hub dup.md names cluster: vodafone twice" "$(grep -c '^cluster: vodafone$' "$XP_OSKAR_DIR/hubs/dup.md")" "2"
assert_eq "H4 hub body.md names cluster: vodafone only after the frontmatter" "$(awk 'BEGIN{n=0} /^---$/{n++; next} n<2 && /^cluster: vodafone/{c++} END{print c+0}' "$XP_OSKAR_DIR/hubs/body.md")" "0"
V54="$TMP54/vault"; xp_oskar_vault "$V54" repo54 vf && [[ -f "$V54/project/repo54.md" && -f "$V54/record/2026-12-09-oskar-entscheidet-codex-pruefung.md" ]] && ok "H4 xp_oskar_vault builds a fixture vault below the suite root" || bad "H4 xp_oskar_vault did not build the vault"
xp_oskar_vault "$TMP54/../../../elsewhere54" repo54 vf >/dev/null 2>&1; assert_rc "H4 xp_oskar_vault refuses a root outside the suite root" 2 $?
QID54=0123456789abcdef0123456789abcdef
xp_oskar_transcript top-level-envelope.jsonl.tpl "$QID54" bridge:session_X "$TMP54/tr.jsonl"
assert_eq "H4 a transcript template renders with the qid and the sender id" "$(grep -c "owner-answer:$QID54" "$TMP54/tr.jsonl")" "1"
assert_eq "H4 the envelope reader accepts the rendered top-level envelope" "$(node -p 'JSON.stringify(require(process.argv[1]).findAnswer(process.argv[2], { from: "bridge:session_X", qid: process.argv[3] }))' "$T54/_shared/lib/owner-transcript.cjs" "$TMP54/tr.jsonl" "$QID54")" '{"ok":true}'
xp_oskar_transcript nested-fake-tag.jsonl.tpl "$QID54" bridge:session_X "$TMP54/tr2.jsonl"
assert_eq "H4 the nested fake tag template is refused by the envelope reader" "$(node -p 'require(process.argv[1]).findAnswer(process.argv[2], { from: "bridge:session_X", qid: process.argv[3] }).ok' "$T54/_shared/lib/owner-transcript.cjs" "$TMP54/tr2.jsonl" "$QID54")" "false"

# --- H5: mutant-arm helper ---
printf 'alpha\nbeta\nbeta\n' > "$TMP54/m.txt"
xp_mutate_file "$TMP54/m.txt" alpha ALPHA; assert_rc "H5 an anchor found once is applied" 0 $?
assert_eq "H5 the applied anchor changed the file" "$(head -n 1 "$TMP54/m.txt")" "ALPHA"
xp_mutate_file "$TMP54/m.txt" beta BETA 2>/dev/null; assert_rc "H5 an anchor found twice is refused (rc 3)" 3 $?
xp_mutate_file "$TMP54/m.txt" missing X 2>/dev/null; assert_rc "H5 an anchor not found is refused (rc 3)" 3 $?
xp_mutate_file "$TMP54/does-not-exist" x y 2>/dev/null; assert_rc "H5 a missing file is refused (rc 3)" 3 $?
xp_mutate_file "$REPO_ROOT/_shared/lib/xprov-common.cjs" "'use strict';" "x" 2>/dev/null; assert_rc "H5 a file outside the suite root is refused (rc 2, never edited)" 2 $?
assert_eq "H5 the live tree file is untouched" "$(head -n 1 "$REPO_ROOT/_shared/lib/xprov-common.cjs")" "'use strict';"
assert_eq "H5 a missed anchor in xp_mutant_arm is reported as a FAIL line" "$( ( fail=0; bad() { fail=$((fail + 1)); }; xp_mutant_arm planted "$TMP54/m.txt" not-there X >/dev/null 2>&1; echo "$fail" ) )" "1"
assert_eq "H5 an applied anchor in xp_mutant_arm reports nothing" "$( ( fail=0; bad() { fail=$((fail + 1)); }; xp_mutant_arm planted "$TMP54/m.txt" ALPHA again >/dev/null 2>&1; echo "$fail" ) )" "0"
