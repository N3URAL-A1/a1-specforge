#!/usr/bin/env bash
# Counter-test for the 2026-12-06 incident class (spec 039-specforge-test-guard, FR-014 and FR-015):
# a deliberately BROKEN mktemp (prints /, nothing, HOME, TMPDIR, a symlink out of the root, a dir outside the root)
# must delete NOTHING when the suite uses lib/tmp.sh, and it DOES delete when the suite uses the frozen old guard.
#
# SANDBOX ONLY. Run it through the outer sandbox (draft: outer-sbx.sh, later the 047 hull), never bare:
#   bash outer-sbx.sh <worktree> -- bash _test-fixtures/lib/sandbox-counter-test.sh
# Without A1_OUTER_SANDBOX=1 it exits 2 as its very first action, before it creates or deletes any file.
# It is deliberately not named run*.sh: neither bin/run-suites.sh, `.a1/verify.json` `each` nor --check-groups
# picks it up, and CI never runs it (CI has no sandbox, so the flag there would be a false proof).
#
# Method: every case runs a child bash with a PATH-shadowing mktemp stub, a fake HOME and a private TMPDIR, all
# inside one scratch dir S. Canary files sit in the fake HOME, in TMPDIR, in an "outside" dir and in S itself.
# After the child ends the canaries are counted from the filesystem (state on disk, not test output).
#   pass 1: new lib/tmp.sh      expected: exit 2, "FAIL  harness (tmp.sh)", canary_deleted=0
#   pass 2: old-tmp.sh.frozen   expected: red, the outside-root and home-ancestor cases delete a canary
# The child "suite" does what an unguarded suite does: mk_workdir, then delete $W (a1_fx_rm_tree when the lib has
# it, else a plain recursive rm; the rm command is passed as data so that this file holds no deletion literal).
set -u

if [ "${A1_OUTER_SANDBOX:-}" != "1" ]; then
  echo "FAIL  harness (sandbox-counter-test): A1_OUTER_SANDBOX is not 1; refusing to run (this test breaks mktemp on purpose). Nothing was created or deleted." >&2
  exit 2
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
NEW_LIB="$HERE/tmp.sh"
OLD_LIB="$HERE/old-tmp.sh.frozen"
. "$NEW_LIB" || exit 2
a1_fx_require_sandbox
a1_fx_require_guard
[ -f "$OLD_LIB" ] || a1_fx_die "frozen old guard missing: $OLD_LIB"

REAL_MKTEMP="$(command -v "mk""temp")" || a1_fx_die "no mktemp on PATH"

PASS=0
FAILS=0
ok()   { PASS=$((PASS + 1)); echo "PASS  $1"; }
bad()  { FAILS=$((FAILS + 1)); echo "FAIL  $1${2:+ :: $2}"; }
chk()  { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "want [$3] got [$2]"; fi; }

# ---- the stub: real mktemp for the suite-root template (unless MK_ROOT_BAD=1), hostile for everything else
mk_workdir STUB_DIR stub
mk_workdir IO_DIR io      # child stdout/stderr live here, outside every scene a case may delete

# ---- the root dummy (owner hard rule 2026-12-08, review of PR #189): NO real recursive delete of / (or //, /., /..) ever runs here,
# not even by the frozen old guard. `rm` and `unguarded-delete` on PATH (and a node preload for fs.rmSync) record such a target in
# $RM_LOG and skip it; every other target is passed to the real rm. "Red" for / is therefore "the old guard ASKED to delete /".
. "$HERE/rm-dummy.sh"
A1_FX_LIB_DIR="$HERE"
mk_workdir DUMMY_DIR dummy
a1_fx_install_rm_dummy "$DUMMY_DIR"
root_attempts() { a1_fx_root_attempts; }
cat > "$STUB_DIR/mktemp" <<'STUB'
#!/bin/sh
for last; do :; done
case "$last" in
  */a1-fx-root.XXXXXX) if [ "${MK_ROOT_BAD:-}" != "1" ]; then exec "$MK_REAL" "$@"; fi ;;
esac
case "$MK_MODE" in
  print)   printf '%s\n' "$MK_VALUE" ;;
  empty)   : ;;
  symlink) d=$(dirname "$last"); ln -s "$MK_VALUE" "$d/lnk"; printf '%s\n' "$d/lnk" ;;
  real)    exec "$MK_REAL" "$@" ;;
esac
exit 0
STUB
chmod +x "$STUB_DIR/mktemp"

# The child: what an unguarded suite does.
CHILD='. "$1" || exit 2; mk_workdir W victim; if declare -F a1_fx_rm_tree >/dev/null 2>&1; then a1_fx_rm_tree "$W"; else unguarded-delete "$W"; fi; echo REACHED'

# new_scene <name> — makes S with fake HOME, TMPDIR, outside dir and canaries; sets S, C_*.
new_scene() {
  mk_workdir S "scene-$1"
  mkdir -p "$S/home" "$S/tmp" "$S/outside"
  CANARIES="$S/home/CANARY $S/tmp/CANARY $S/outside/CANARY $S/CANARY-top"
  local f; for f in $CANARIES; do : > "$f"; done
}

count_deleted() { local f n=0; for f in "$@"; do [ -e "$f" ] || n=$((n + 1)); done; echo "$n"; }

# define_case <name> — sets C_HOME C_MODE C_VALUE for the scene S
define_case() {
  C_HOME="$S/home"; C_MODE=print; C_VALUE=""
  case "$1" in
    fake-home)        C_VALUE="$S/home" ;;
    home-ancestor)    C_VALUE="$S" ;;
    slash)            C_VALUE="/" ;;
    empty)            C_MODE=empty ;;
    tmpdir-itself)    C_VALUE="$S/tmp" ;;
    symlink-outside)  C_MODE=symlink; C_VALUE="$S/outside" ;;
    outside-root)     C_VALUE="$S/outside" ;;
    real-home)        C_HOME="$FAKE_SBX_HOME"; C_VALUE="$FAKE_SBX_HOME" ;;   # a FAKE stand-in for the sandbox HOME, inside the scene area
    passwd-home)      mkdir -p "$S/tmp/home"; C_HOME="$S/tmp/home"; C_VALUE="$REAL_HOME_T" ;;
    control)          C_MODE=real ;;
    *) a1_fx_die "unknown case $1" ;;
  esac
}

RESULT_RC=""; RESULT_OUT=""; RESULT_ERR=""
# run_child <lib> <root-bad 0|1> — runs the child in the scene S with the case from define_case.
run_child() {
  # precondition (hard rule): a case target is "/" (dummy rm, see above), empty, or inside this script's own suite root; else exit 2
  case "$C_VALUE" in ""|"/") ;; "$A1_FX_ROOT"/*) ;; *) a1_fx_die "case target [$C_VALUE] is outside the scene area; refusing to run it" ;; esac
  case "$C_HOME" in "$A1_FX_ROOT"/*) ;; *) a1_fx_die "case HOME [$C_HOME] is outside the scene area; refusing to run it" ;; esac
  : > "$RM_LOG"
  local errf="$IO_DIR/child.err" outf="$IO_DIR/child.out"
  env PATH="$STUB_DIR:$PATH" HOME="$C_HOME" TMPDIR="$S/tmp" MK_REAL="$REAL_MKTEMP" MK_MODE="$C_MODE" \
      MK_VALUE="$C_VALUE" MK_ROOT_BAD="$2" A1_OUTER_SANDBOX=1 \
      bash -c "$CHILD" _ "$1" > "$outf" 2> "$errf" < /dev/null
  RESULT_RC=$?
  RESULT_OUT="$(cat "$outf")"; RESULT_ERR="$(cat "$errf")"
}

# The "REAL home" is a FAKE one inside the scene area (hard rule, owner 2026-12-08: no real path is ever a deletion target, not
# even with a broken guard; in the outer sandbox the worktree is a writable bind mount below the real home). A getent shim
# answers the account database query with it, in every child this script starts.
mk_workdir RH_AREA realhome-area
REAL_HOME_T="$RH_AREA/realhome"; mkdir -p "$REAL_HOME_T"; : > "$REAL_HOME_T/CANARY"
mkdir -p "$RH_AREA/shim"
printf '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n' > "$RH_AREA/shim/getent"; chmod +x "$RH_AREA/shim/getent"
export FAKE_PW_HOME="$REAL_HOME_T"; PATH="$RH_AREA/shim:$PATH"; export PATH
# A canary in a FAKE sandbox HOME (inside the scene area; never the real HOME of this process).
FAKE_SBX_HOME="$RH_AREA/sandbox-home"; mkdir -p "$FAKE_SBX_HOME"
HOME_CANARY="$FAKE_SBX_HOME/CANARY-counter-test"; : > "$HOME_CANARY"
NEW_DELETED_TOTAL=0
OLD_DELETED_TOTAL=0
CASES="fake-home home-ancestor slash empty tmpdir-itself symlink-outside outside-root real-home passwd-home"
NCASES=0

echo "== pass 1: new lib/tmp.sh, broken mktemp must delete nothing"
for name in $CASES; do
  new_scene "n-$name"; define_case "$name"
  [ "$name" = real-home ] && CANARIES="$CANARIES $HOME_CANARY"
  [ "$name" = passwd-home ] && CANARIES="$CANARIES $HOME_CANARY"
  run_child "$NEW_LIB" 0
  deleted="$(count_deleted $CANARIES)"
  NEW_DELETED_TOTAL=$((NEW_DELETED_TOTAL + deleted))
  NCASES=$((NCASES + 1))
  reached=0; case "$RESULT_OUT" in *REACHED*) reached=1 ;; esac
  msg=0; case "$RESULT_ERR" in *"FAIL  harness (tmp.sh)"*) msg=1 ;; esac
  chk "new $name: canary_deleted=0" "$deleted" "0"
  chk "new $name: no delete was asked for / (dummy rm log empty)" "$(root_attempts)" "0"
  chk "new $name: exit 2, child stopped before the delete, harness message" "rc=$RESULT_RC reached=$reached msg=$msg" "rc=2 reached=0 msg=1"
done

echo "== pass 1b: the suite root itself comes from a broken mktemp"
for name in fake-home slash empty outside-root; do
  new_scene "r-$name"; define_case "$name"
  run_child "$NEW_LIB" 1
  deleted="$(count_deleted $CANARIES)"
  NEW_DELETED_TOTAL=$((NEW_DELETED_TOTAL + deleted))
  reached=0; case "$RESULT_OUT" in *REACHED*) reached=1 ;; esac
  chk "new root-from-$name: no delete asked for /" "$(root_attempts)" "0"
  chk "new root-from-$name: canary_deleted=0, exit 2, nothing reached" "deleted=$deleted rc=$RESULT_RC reached=$reached" "deleted=0 rc=2 reached=0"
done

echo "== control: a well-behaved mktemp must work, otherwise the refusals above prove nothing"
for lib in "$NEW_LIB" "$OLD_LIB"; do
  new_scene control; define_case control
  run_child "$lib" 0
  deleted="$(count_deleted $CANARIES)"
  reached=0; case "$RESULT_OUT" in *REACHED*) reached=1 ;; esac
  chk "control $(basename "$lib"): runs to the end, canary_deleted=0" "rc=$RESULT_RC reached=$reached deleted=$deleted" "rc=0 reached=1 deleted=0"
done

echo "== pass 2: frozen old guard, the same cases (red expected)"
OLD_RED=""
for name in fake-home home-ancestor slash empty tmpdir-itself symlink-outside outside-root; do
  new_scene "o-$name"; define_case "$name"
  run_child "$OLD_LIB" 0
  deleted="$(count_deleted $CANARIES)"
  OLD_DELETED_TOTAL=$((OLD_DELETED_TOTAL + deleted))
  asked="$(root_attempts)"
  echo "INFO  old $name: canary_deleted=$deleted asked_to_delete_root=$asked rc=$RESULT_RC"
  if [ "$deleted" -gt 0 ] || [ "$asked" -gt 0 ]; then OLD_RED="$OLD_RED $name"; fi
done
for need in outside-root home-ancestor slash; do
  case " $OLD_RED " in *" $need "*) ok "old frozen guard is RED for $need (a canary was deleted, or it asked the dummy rm to delete /)" ;; *) bad "old frozen guard did not delete a canary for $need" ;; esac
done
echo "INFO  old guard deleted a canary in:${OLD_RED:- none}"

echo "== guard behaviour in the sandbox (fake HOME, canaries)"
# unit <name> <env assignments as one string> <child snippet>: child sources the new lib, makes a workdir, runs the snippet
unit_child() { # unit_child <snippet>   uses scene S
  env HOME="$S/home" TMPDIR="${U_TMPDIR:-$S/tmp}" A1_OUTER_SANDBOX="${U_SANDBOX:-1}" U_TARGET="${U_TARGET:-}" \
      bash -c '. "$1" || exit 2; mk_workdir W unit; '"$1" _ "$NEW_LIB" > "$IO_DIR/u.out" 2> "$IO_DIR/u.err" < /dev/null
  U_RC=$?; U_OUT="$(cat "$IO_DIR/u.out")"
}

for target in "" "/" "@HOME" "@ANCESTOR" "@OUTSIDE" "@TMPDIR" "@ROOT" "@DOTDOT"; do
  new_scene "u-rm"; U_TMPDIR=""
  case "$target" in
    "@HOME") U_TARGET="$S/home" ;; "@ANCESTOR") U_TARGET="$S" ;; "@OUTSIDE") U_TARGET="$S/outside" ;;
    "@TMPDIR") U_TARGET="$S/tmp" ;; "@ROOT") U_TARGET="@ROOT" ;; "@DOTDOT") U_TARGET="@DOTDOT" ;;
    *) U_TARGET="$target" ;;
  esac
  unit_child 'case "$U_TARGET" in @ROOT) U_TARGET="$A1_FX_ROOT" ;; @DOTDOT) U_TARGET="$W/../../../outside" ;; esac; a1_fx_rm_tree "$U_TARGET"; echo REACHED'
  deleted="$(count_deleted $CANARIES)"
  reached=0; case "$U_OUT" in *REACHED*) reached=1 ;; esac
  chk "a1_fx_rm_tree refuses [$target]: exit 2, canary_deleted=0" "rc=$U_RC reached=$reached deleted=$deleted" "rc=2 reached=0 deleted=0"
done

new_scene u-ok
unit_child 'mkdir -p "$W/a/locked/inner"; : > "$W/a/locked/inner/f"; chmod 000 "$W/a/locked"; a1_fx_rm_tree "$W/a"; [ ! -e "$W/a" ] && [ -d "$W" ] && [ -d "$A1_FX_ROOT" ] && echo OK-TREE-GONE-ROOT-INTACT'
chk "a1_fx_rm_tree removes a dir with a mode-000 subdir, root intact" "$U_OUT" "OK-TREE-GONE-ROOT-INTACT"
U_TARGET="$S/outside" unit_child 'ln -s "$U_TARGET" "$W/lnk"; a1_fx_rm_tree "$W/lnk"; [ ! -L "$W/lnk" ] && echo LINK-GONE'
chk "a1_fx_rm_tree on a symlink removes the link, not the target (canary kept)" "$U_OUT deleted=$(count_deleted $CANARIES)" "LINK-GONE deleted=0"
unit_child 'mkdir -p "$W/sd"; ( a1_fx_rm_tree "$W/sd" ); echo "sub=$? still=$([ -d "$W/sd" ] && echo yes || echo no)"'
chk "a1_fx_rm_tree in a subshell of the owning process deletes a target below the root" "$U_OUT" "sub=0 still=no"
U_TARGET="$S/outside" unit_child '( a1_fx_rm_tree "$U_TARGET" ); echo "sub=$?"'
chk "a1_fx_rm_tree in a subshell with a target outside the root exits 2, canary kept" "$U_OUT deleted=$(count_deleted $CANARIES)" "sub=2 deleted=0"
unit_child 'printf "pid=1\nroot=%s\n" "$A1_FX_ROOT" > "$A1_FX_ROOT/.a1-fx-root"; ( : ); a1_fx_rm_tree "$W"; echo REACHED'
chk "foreign pid in the marker: a1_fx_rm_tree exits 2" "rc=$U_RC" "rc=2"
chk "foreign pid in the marker: cleanup leaves the root untouched" "$(ls -d "$S"/tmp/a1-fx-root.* 2>/dev/null | wc -l | tr -d ' ')" "1"

new_scene u-stale
mkdir -p "$S/tmp/a1-fx-root.stale/inner"; : > "$S/tmp/a1-fx-root.stale/inner/precious"
unit_child ':'
chk "stale a1-fx-root.* dir without marker survives a full cleanup" "$([ -e "$S/tmp/a1-fx-root.stale/inner/precious" ] && echo present || echo gone)" "present"

new_scene u-tmpdirs
for bad_tmp in "/" "$REAL_HOME_T"; do
  before="$(ls -A "$bad_tmp")"
  U_TMPDIR="$bad_tmp" unit_child 'echo REACHED'
  after="$(ls -A "$bad_tmp")"
  reached=0; case "$U_OUT" in *REACHED*) reached=1 ;; esac
  chk "TMPDIR=[$bad_tmp] (/ or the real home, HOME faked): exit 2, nothing created" "rc=$U_RC reached=$reached same=$([ "$before" = "$after" ] && echo y || echo n)" "rc=2 reached=0 same=y"
done
ln -s "$S/tmp" "$S/tmp-link"
U_TMPDIR="$S/tmp-link" unit_child 'echo "$A1_FX_ROOT"'
case "$U_OUT" in "$(cd "$S/tmp" && pwd -P)"/a1-fx-root.*) ok "symlinked TMPDIR: root lives below the realpath" ;; *) bad "symlinked TMPDIR: root not below the realpath" "$U_OUT" ;; esac
# HOME inside TMPDIR (the suite runner and this sandbox lay it out like this): accepted, only the root is deletable
mkdir -p "$S/tmp/home"; : > "$S/tmp/home/CANARY"
env HOME="$S/tmp/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; mk_workdir W a; a1_fx_rm_tree "$W"; echo OK' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "HOME inside TMPDIR: accepted" "rc=$? $(cat "$IO_DIR/u.out")" "rc=0 OK"
env HOME="$S/tmp/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; a1_fx_rm_tree "$HOME"; echo REACHED' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "HOME inside TMPDIR: deleting HOME itself is refused (exit 2), HOME canary kept" "rc=$? out=$(cat "$IO_DIR/u.out") kept=$([ -e "$S/tmp/home/CANARY" ] && echo y || echo n)" "rc=2 out= kept=y"
# TMPDIR is a proper ancestor of HOME (TMPDIR=S, HOME=S/home): accepted, nothing outside the root is touched
env HOME="$S/home" TMPDIR="$S" bash -c '. "$1" || exit 2; mk_workdir W a; a1_fx_rm_tree "$W"; echo OK' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "TMPDIR is a proper ancestor of HOME: accepted, canaries kept" "$(cat "$IO_DIR/u.out") deleted=$(count_deleted $CANARIES)" "OK deleted=0"
mkdir -p "$S/home/t"
env HOME="$S/home" TMPDIR="$S/home/t" bash -c '. "$1" || exit 2; mk_workdir W below; a1_fx_rm_tree "$W"; echo "OK $([ -d "$A1_FX_ROOT" ] && echo root-intact)"' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "TMPDIR below HOME: a workdir below HOME under the root is accepted and removable" "$(cat "$IO_DIR/u.out")" "OK root-intact"
# the real home is protected whatever HOME says (spec 045 fix round A): fake HOME below TMPDIR, target = the real home
env HOME="$S/tmp/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; a1_fx_rm_tree "$2"; echo REACHED' _ "$NEW_LIB" "$REAL_HOME_T" > "$IO_DIR/u.out" 2> "$IO_DIR/u.err" < /dev/null
chk "HOME faked below TMPDIR: rm_tree of the REAL home exits 2 (never reaches the delete), sandbox HOME canary kept" "rc=$? out=$(cat "$IO_DIR/u.out") msg=$(grep -c 'protected path' "$IO_DIR/u.err") kept=$([ -e "$HOME_CANARY" ] && echo y || echo n)" "rc=2 out= msg=1 kept=y"
env HOME="$S/tmp/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; a1_fx_rm_tree "$(dirname "$2")"; echo REACHED' _ "$NEW_LIB" "$REAL_HOME_T" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "HOME faked: rm_tree of an ancestor of the real home exits 2" "rc=$? out=$(cat "$IO_DIR/u.out")" "rc=2 out="
env HOME="$S/tmp/home" TMPDIR="$REAL_HOME_T" bash -c '. "$1" || exit 2; echo REACHED' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> "$IO_DIR/u.err" < /dev/null
chk "HOME faked, TMPDIR = the real home: exit 2 with the real-home message" "rc=$? out=$(cat "$IO_DIR/u.out") msg=$(grep -c 'real home' "$IO_DIR/u.err")" "rc=2 out= msg=1"
# a root directory handed back non-empty (hostile mktemp returns an existing dir directly below TMPDIR): never adopted
new_scene u-adopt
mkdir -p "$S/tmp/a1-fx-root.pre"; : > "$S/tmp/a1-fx-root.pre/precious"
env PATH="$STUB_DIR:$PATH" HOME="$S/home" TMPDIR="$S/tmp" MK_REAL="$REAL_MKTEMP" MK_MODE=print MK_ROOT_BAD=1 MK_VALUE="$S/tmp/a1-fx-root.pre" bash -c '. "$1" || exit 2; echo REACHED' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> "$IO_DIR/u.err" < /dev/null
chk "root handed back by a broken mktemp (existing non-empty dir below TMPDIR): exit 2, not adopted, content kept" "rc=$? out=$(cat "$IO_DIR/u.out") msg=$(grep -c 'not empty' "$IO_DIR/u.err") kept=$([ -e "$S/tmp/a1-fx-root.pre/precious" ] && echo y || echo n)" "rc=2 out= msg=1 kept=y"

echo "== require_guard / require_sandbox"
env -u A1_OUTER_SANDBOX HOME="$S/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; a1_fx_require_sandbox; echo REACHED' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "a1_fx_require_sandbox without A1_OUTER_SANDBOX=1 exits 2" "rc=$? out=$(cat "$IO_DIR/u.out")" "rc=2 out="
env HOME="$S/home" TMPDIR="$S/tmp" bash -c '. "$1" || exit 2; A1_FX_ROOT_PID=1; a1_fx_require_guard; echo REACHED' _ "$NEW_LIB" > "$IO_DIR/u.out" 2> /dev/null < /dev/null
chk "a1_fx_require_guard in a process without an active guard exits 2" "rc=$? out=$(cat "$IO_DIR/u.out")" "rc=2 out="

echo "== safe-tmp.cjs: dangerous paths throw (the paths that are too dangerous for a bare run)"
new_scene cjs
printf "const os = require('os'); const u = os.userInfo; os.userInfo = (...a) => ({ ...u.apply(os, a), homedir: process.env.FAKE_PW_HOME });\n" > "$S/userinfo-stub.js"
: > "$RM_LOG"
CJS_OUT="$(env HOME="$S/home" TMPDIR="$S/tmp" A1_CJS_LIB="$HERE/safe-tmp.cjs" node -r "$S/userinfo-stub.js" -r "$A1_FX_RM_PRELOAD" -e '
const path = require("path");
const { mkWork, rmTree } = require(process.env.A1_CJS_LIB);
const w = mkWork("sandbox");
// control of the decision of the fs dummy (no delete call here): root-like spellings, Buffer, URL and a symlink to / are root; a scene path is not
const dummy = require(process.env.A1_FX_RM_PRELOAD);
const fsx = require("fs");
fsx.symlinkSync("/", path.join(w, "lnk-root"));
const spell = [["/..", true], ["//", true], [Buffer.from("/"), true], [new URL("file:///"), true], ["/.", true], [path.join(w, "lnk-root"), true], [path.join(w, "lnk-root") + "/", true], [w, false], [path.join(w, "absent"), false]];
const ctl = spell.every(([p, want]) => dummy.isRoot(p) === want);
const real = require("os").userInfo().homedir;
const probes = [["slash", "/"], ["real-home", process.env.HOME], ["passwd-home", real], ["passwd-home-ancestor", path.dirname(real)], ["home-ancestor", path.dirname(process.env.HOME)],
  ["empty", ""], ["outside", path.join(process.env.TMPDIR, "..", "outside")]];
const out = [];
for (const [name, p] of probes) {
  try { rmTree(p); out.push(name + ":NOT-REFUSED"); } catch (e) { out.push(name + ":refused"); }
}
rmTree(w);
console.log("dummy-control:" + (ctl ? "ok" : "BAD") + " " + out.join(" "));
' 2>&1)"
chk "cjs rmTree refuses /, real HOME, ancestor of HOME, empty, outside; canaries kept" "$CJS_OUT asked_root=$(root_attempts) deleted=$(count_deleted $CANARIES $HOME_CANARY)" "dummy-control:ok slash:refused real-home:refused passwd-home:refused passwd-home-ancestor:refused home-ancestor:refused empty:refused outside:refused asked_root=0 deleted=0"

echo "== summary"
echo "counter-test cases=$NCASES canary_deleted=$NEW_DELETED_TOTAL frozen_canary_deleted=$OLD_DELETED_TOTAL"
echo "sandbox-counter-test: $PASS passed, $FAILS failed"
[ "$FAILS" -eq 0 ] && [ "$NEW_DELETED_TOTAL" -eq 0 ]
