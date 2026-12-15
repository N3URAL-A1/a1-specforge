#!/usr/bin/env bash
# Fixture: fixture suites leave no temp dirs behind (bug suite-tmpdir-leak, 2026-10-20).
#
# Static half (no bare mktemp) lives in a1-vault-fallback case L2. This is the runtime half:
# run real fast suites with TMPDIR pointing at a fresh private directory and assert it is
# empty afterwards. Plus helper cases for _test-fixtures/lib/tmp.sh (failure exit, read-only
# dirs, subshell registration, guard on a failed mktemp).
#
# Red-making change (H5): chmod -R instead of find in a1_fx_cleanup. (H6): dropping the BASH_SUBSHELL test.
# Red-making change: removing the cleanup of one suite, e.g. replacing the `mk_workdir WORK`
# line in a1-reservations/run-tests.sh with a bare-template `WORK="$(mktemp -d "${TMPDIR:-/tmp}/x.XXXXXX")"`,
# leaves a directory in the private TMPDIR: H4 (a1-reservations) goes red. Measured 2026-10-20.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FX_DIR="$(cd "$SUITE_DIR/.." && pwd)"
pass=0
fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; shift; for l in "$@"; do echo "      $l"; done; fail=$((fail + 1)); }

# The private parent for everything this suite creates: explicit template (BSD ignores $TMPDIR otherwise).
. "$FX_DIR/lib/tmp.sh" || exit 2
mk_workdir PARENT a1-tmp-hygiene
PARENT="$(cd "$PARENT" && pwd -P)" || exit 2
case "$PARENT" in */a1-tmp-hygiene.*) ;; *) echo "FAIL  harness: odd parent $PARENT" >&2; exit 2 ;; esac
cleanup_parent() { chmod -R u+w "$PARENT" 2>/dev/null; a1_fx_rm_tree "$PARENT"; a1_fx_cleanup; }
trap cleanup_parent EXIT

# fresh_tmp <name> — a new empty private TMPDIR under $PARENT.
fresh_tmp() { local d="$PARENT/$1"; mkdir -p "$d" && printf '%s' "$d"; }

# ---------- H1..H3: helper behaviour ----------
t="$(fresh_tmp h1)"
out="$(TMPDIR="$t" bash -c '. "$1/lib/tmp.sh" || exit 2; mk_workdir W a; mk_workdir V b; mk_tmpfile F c; echo "$W" "$V" "$F" >/dev/null; exit 3' _ "$FX_DIR" 2>&1)"; rc=$?
left="$(ls -A "$t")"
if [[ $rc -eq 3 && -z "$left" ]]; then ok "H1 failing script (exit 3) leaves its TMPDIR empty"
else bad "H1 failing script left entries or lost its exit code (rc=$rc)" "left: [$left]" "out: [$out]"; fi

t="$(fresh_tmp h2)"
TMPDIR="$t" bash -c '. "$1/lib/tmp.sh" || exit 2; mk_workdir W a; mkdir -p "$W/ro/sub"; touch "$W/ro/sub/f"; chmod 555 "$W/ro/sub" "$W/ro"' _ "$FX_DIR" >/dev/null 2>&1
left="$(ls -A "$t")"
if [[ -z "$left" ]]; then ok "H2 read-only subtree is removed (chmod before rm)"
else bad "H2 read-only subtree survived" "left: [$left]"; chmod -R u+w "$t" 2>/dev/null; fi

t="$(fresh_tmp h3)"
res="$(TMPDIR="$t" bash -c '. "$1/lib/tmp.sh" || exit 2; f() { mk_workdir IN sub; echo made; }; x="$(f)"; echo "$A1_FX_ROOT"' _ "$FX_DIR" 2>&1)"
left="$(ls -A "$t")"
if [[ -z "$left" && -n "$res" ]]; then ok "H3 dirs made inside a \$(...) subshell are still removed"
else bad "H3 subshell-made dir survived" "left: [$left]" "res: [$res]"; fi

# H3b: dir is under the TMPDIR template, not the BSD per-user dir (the macOS class).
t="$(fresh_tmp h3b)"
res="$(TMPDIR="$t" bash -c '. "$1/lib/tmp.sh" || exit 2; mk_workdir W a; echo "$W"' _ "$FX_DIR" 2>&1)"
t_real="$(cd "$t" && pwd -P)"
if [[ "$res" == "$t_real"/a1-fx-root.*/a.* ]]; then ok "H3b workdir lives under \$TMPDIR/a1-fx-root.*/ (not the BSD user temp dir)"
else bad "H3b workdir not under TMPDIR" "res: [$res]" "want prefix: [$t_real/a1-fx-root.]"; fi

# H3c: a suite with its own EXIT trap that calls a1_fx_cleanup keeps both behaviours.
t="$(fresh_tmp h3c)"
res="$(TMPDIR="$t" bash -c 'trap "echo own-trap-ran; a1_fx_cleanup" EXIT; . "$1/lib/tmp.sh" || exit 2; mk_workdir W a' _ "$FX_DIR" 2>&1)"
left="$(ls -A "$t")"
if [[ "$res" == *own-trap-ran* ]]; then ok "H3c the helper does not clobber an existing EXIT trap"
else bad "H3c existing EXIT trap was replaced" "res: [$res]"; fi
[[ -z "$left" ]] && ok "H3d existing trap + a1_fx_cleanup leaves TMPDIR empty" || bad "H3d dirs left after own trap" "left: [$left]"

# H3e: guard — an unusable TMPDIR aborts the suite (exit 2) instead of continuing with an empty path.
out="$(TMPDIR="$PARENT/does-not-exist" bash -c '. "$1/lib/tmp.sh"; echo SHOULD-NOT-RUN' _ "$FX_DIR" 2>&1)"; rc=$?
if [[ $rc -ne 0 && "$out" != *SHOULD-NOT-RUN* ]]; then ok "H3e unusable TMPDIR aborts before any case runs (rc=$rc)"
else bad "H3e unusable TMPDIR did not abort" "rc=$rc out: [$out]"; fi

# H5: a mode-000 subdir under `set -e` — chmod -R cannot enter it, a failing chmod must not stop the rm.
t="$(fresh_tmp h5)"
TMPDIR="$t" bash -c 'set -e; . "$1/lib/tmp.sh"; mk_workdir W a; mkdir -p "$W/locked/inner"; touch "$W/locked/inner/f"; chmod 000 "$W/locked"' _ "$FX_DIR" >/dev/null 2>&1
left="$(ls -A "$t")"
if [[ -z "$left" ]]; then ok "H5 mode-000 subdir under set -e: the root is removed"
else bad "H5 mode-000 subdir left the root behind" "left: [$left]"; chmod -R u+rwx "$t" 2>/dev/null; fi

# H6: a ( subshell ) calling a1_fx_cleanup must not wipe the parent's root ($$ is unchanged in subshells).
t="$(fresh_tmp h6)"
res="$(TMPDIR="$t" bash -c '. "$1/lib/tmp.sh" || exit 2; mk_workdir W a; ( a1_fx_cleanup ); [[ -d "$W" ]] && echo ALIVE || echo WIPED' _ "$FX_DIR" 2>&1)"
if [[ "$res" == ALIVE ]]; then ok "H6 a1_fx_cleanup in a subshell leaves the parent's root alone"
else bad "H6 subshell cleanup wiped the parent's root" "res: [$res]"; fi

# ---------- H4: real suites leave a private TMPDIR empty ----------
# Fast suites that were among the leakers; each runs with its own fresh TMPDIR and without the
# real vault. The suite's own result is not judged here (its own run does that) — only the leak.
SUITES=(a1-reservations a1-realpath-check a1-lane-split a1-glob-liveness a1-workflow-lint a1-fix)
for s in "${SUITES[@]}"; do
  script="$FX_DIR/$s/run-tests.sh"
  if [[ ! -f "$script" ]]; then bad "H4 $s: suite script missing ($script)"; continue; fi
  t="$(fresh_tmp "h4-$s")"
  out="$(cd "$FX_DIR/.." && env -u A1_VAULT_ROOT TMPDIR="$t" bash "$script" 2>&1)"; rc=$?
  left="$(ls -A "$t")"
  if [[ -z "$left" ]]; then ok "H4 $s leaves its private TMPDIR empty (suite rc=$rc)"
  else
    bad "H4 $s left entries in its TMPDIR" "left: [$(echo "$left" | head -5 | tr '\n' ' ')]"
    chmod -R u+w "$t" 2>/dev/null
  fi
  # Control: the suite actually ran (a crash at startup would also leave the dir empty).
  if echo "$out" | grep -qE '[0-9]+ passed, [0-9]+ failed'; then ok "H4c $s printed its summary line (not an empty run)"
  else bad "H4c $s printed no 'N passed, M failed' summary" "out: [$(echo "$out" | head -3 | tr '\n' ' ')]"; fi
done

# ---------- G1..G13: the deletion guard of lib/tmp.sh (spec 039-specforge-test-guard) ----------
# Every case runs in a child bash with a private TMPDIR and a FAKE HOME below $PARENT; the hostile mktemp stub prints a
# victim that also lies inside the private scratch, so a regression of the guard can only delete scratch, never real data.
# The cases that need the real "/" or the real HOME live in lib/sandbox-counter-test.sh (sandbox only).
# Red-making change: drop the "strictly below the root" check in _a1_fx_mk_result (G2, G3, G4 go red).
STUBBIN="$PARENT/stubbin"; mkdir -p "$STUBBIN"
cat > "$STUBBIN/mktemp" <<'STUB'
#!/bin/sh
for last; do :; done
case "$last" in
  */a1-fx-root.XXXXXX) exec "$MK_REAL" "$@" ;;
esac
case "$MK_MODE" in
  print)   printf '%s\n' "$MK_VALUE" ;;
  empty)   : ;;
  symlink) d=$(dirname "$last"); ln -s "$MK_VALUE" "$d/lnk"; printf '%s\n' "$d/lnk" ;;
  real)    exec "$MK_REAL" "$@" ;;
esac
exit 0
STUB
chmod +x "$STUBBIN/mktemp"
REAL_MKTEMP="$(command -v "mk""temp")"

# g_scene <name>: GS with a fake home, a private tmp, an outside dir and canary files.
g_scene() {
  GS="$PARENT/g-$1"; mkdir -p "$GS/home" "$GS/tmp" "$GS/outside"
  : > "$GS/home/CANARY"; : > "$GS/tmp/CANARY"; : > "$GS/outside/CANARY"; : > "$GS/CANARY-top"
}
g_canaries_ok() { [[ -e "$GS/home/CANARY" && -e "$GS/tmp/CANARY" && -e "$GS/outside/CANARY" && -e "$GS/CANARY-top" ]]; }
# g_run <mode> <value> <snippet>: child sources tmp.sh with fake HOME and private TMPDIR (G_HOME / G_TMPDIR override).
g_run() {
  G_OUT="$(env -u A1_OUTER_SANDBOX PATH="$GSHIM:$STUBBIN:$PATH" FAKE_PW_HOME="$REAL_HOME_H" HOME="${G_HOME:-$GS/home}" TMPDIR="${G_TMPDIR:-$GS/tmp}" G="$GS" \
    MK_REAL="$REAL_MKTEMP" MK_MODE="$1" MK_VALUE="$2" bash -c '. "$1/lib/tmp.sh" || exit 2; '"$3" _ "$FX_DIR" 2>"$PARENT/g-err.txt" </dev/null)"
  G_RC=$?; G_ERR="$(cat "$PARENT/g-err.txt")"
}
g_refused() { # g_refused <label> : last g_run must have exited 2 with the harness message and left every canary
  if [[ $G_RC -eq 2 && "$G_OUT" != *REACHED* && "$G_ERR" == *"FAIL  harness (tmp.sh)"* ]] && g_canaries_ok; then ok "$1"
  else bad "$1" "rc=$G_RC out=[$G_OUT] err=[$G_ERR] canaries_ok=$(g_canaries_ok && echo y || echo n)"; fi
}

# The "REAL home" of this suite is a FAKE one inside $PARENT (hard rule, owner 2026-12-08: no real path - real home, repo,
# worktree, vault - is ever a deletion target here, not even with a broken guard). A getent shim answers the account database
# query with it (node: a preload stubs os.userInfo, see c_run), so the guard's real-home protection is exercised unchanged.
REAL_HOME_H="$PARENT/realhome"; mkdir -p "$REAL_HOME_H"; : > "$REAL_HOME_H/CANARY"
GSHIM="$PARENT/getent-shim"; mkdir -p "$GSHIM"
printf '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n' > "$GSHIM/getent"; chmod +x "$GSHIM/getent"
real_home_roots() { ls -d "$REAL_HOME_H"/a1-fx-root.* 2>/dev/null | wc -l | tr -d ' '; }

g_scene g1
g_run real "" 'echo "$A1_FX_ROOT"; cat "$A1_FX_ROOT/.a1-fx-root"'
g1_root="$(printf '%s\n' "$G_OUT" | sed -n 1p)"; g1_pid="$(printf '%s\n' "$G_OUT" | sed -n 2p)"; g1_rootline="$(printf '%s\n' "$G_OUT" | sed -n 3p)"
g1_real="$(cd "$GS/tmp" && pwd -P)"
if [[ "$g1_root" == "$g1_real"/a1-fx-root.* && "$g1_pid" =~ ^pid=[0-9]+$ && "$g1_rootline" == "root=$g1_root" ]]; then ok "G1 root lives below the realpath of TMPDIR and holds a marker (pid=, root=)"
else bad "G1 root or marker wrong" "out: [$G_OUT]" "want root below $g1_real"; fi

g_scene g2; g_run print "$GS/outside" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G2 mktemp result outside the root: exit 2, canary kept"
g_scene g3; g_run print "$GS/home" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G3 mktemp result = fake HOME: exit 2, canary kept"
g_scene g3b; g_run print "$GS" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G3b mktemp result = ancestor of HOME: exit 2, canary kept"
g_scene g3c; g_run print "$GS/tmp" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G3c mktemp result = TMPDIR itself: exit 2, canary kept"
g_scene g4; g_run symlink "$GS/outside" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G4 mktemp result is a symlink out of the root: exit 2, canary kept"
g_scene g5; g_run empty "" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G5 mktemp prints nothing: exit 2, canary kept"

g_scene g6
g_run real "" 'mk_workdir W a; mkdir -p "$W/d/locked/inner"; : > "$W/d/locked/inner/f"; chmod 000 "$W/d/locked"; a1_fx_rm_tree "$W/d"; [[ ! -e "$W/d" && -d "$W" && -d "$A1_FX_ROOT" ]] && echo GONE; a1_fx_rm_tree "$G/outside"; echo REACHED'
if [[ $G_RC -eq 2 && "$G_OUT" == "GONE" ]] && g_canaries_ok; then ok "G6 a1_fx_rm_tree removes a tree with a mode-000 subdir below the root, refuses a path outside (exit 2, canary kept)"
else bad "G6 a1_fx_rm_tree behaviour wrong" "rc=$G_RC out=[$G_OUT] err=[$G_ERR]"; fi

g_scene g6b
g_run real "" 'mk_workdir W a; mkdir -p "$W/a" "$W/b"; : > "$W/a/f"; : > "$W/b/f"; a1_fx_rm_tree "$W/a" "$W/b"; echo "REACHED a=$([[ -e "$W/a/f" ]] && echo kept || echo gone) b=$([[ -e "$W/b/f" ]] && echo kept || echo gone)"'
if [[ $G_RC -eq 2 && "$G_OUT" != *REACHED* && "$G_ERR" == *"exactly one path"* ]]; then ok "G6b a1_fx_rm_tree with two arguments (an unquoted glob) exits 2 with the harness message and deletes nothing"
else bad "G6b a1_fx_rm_tree with two arguments" "rc=$G_RC out=[$G_OUT] err=[$G_ERR]"; fi

g_scene g7
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; ( a1_fx_rm_tree "$W/d" ); echo "sub=$? still=$([[ -d "$W/d" ]] && echo yes || echo no) root=$([[ -d "$W" ]] && echo yes || echo no)"; y="$(a1_fx_rm_tree "$W"; echo "cs=$?")"; echo "$y $([[ -d "$W" ]] && echo yes || echo no)"'
if [[ "$G_OUT" == "sub=0 still=no root=yes"$'\n'"cs=0 no" ]]; then ok "G7 a1_fx_rm_tree in ( ) and \$(...) of the owning process deletes a target below the root"; else bad "G7 subshell deletion below the root" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7b
g_run real "" 'mk_workdir W a; ( a1_fx_rm_tree "$G/outside" ); echo "sub=$?"; y="$( ( a1_fx_rm_tree "$G/home" ) 2>/dev/null; echo "cs=$?")"; echo "$y"'
if [[ "$G_OUT" == "sub=2"$'\n'"cs=2" ]] && g_canaries_ok; then ok "G7b a1_fx_rm_tree in a subshell with a target outside the root exits 2, canaries kept"; else bad "G7b subshell target outside the root" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7c
g_run real "" 'mk_workdir W a; export A1_FX_ROOT A1_FX_ROOT_PID; export -f $(declare -F | sed "s/^declare -f //"); bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$W"; echo "child=$? still=$([[ -d "$W" ]] && echo yes || echo no)"; bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$G/outside"; echo "child2=$?"'
if [[ "$G_OUT" == "child=2 still=yes"$'\n'"child2=2" ]] && g_canaries_ok; then ok "G7c a real child process (bash -c, guard exported) exits 2 for a target below the root and one outside, nothing deleted"; else bad "G7c child process deletion" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7d
g_run real "" 'mk_workdir W a; ln -s "$G/outside" "$W/lnk"; ( a1_fx_rm_tree "$W/lnk/CANARY" ); echo "sub=$?"; ( a1_fx_rm_tree "$W/lnk/" ); echo "sub2=$?"'
if [[ "$G_OUT" == "sub=2"$'\n'"sub2=0" ]] && g_canaries_ok; then ok "G7d in a subshell: a path through a symlink that leads outside the root exits 2; the symlink itself is removed as a link; every canary kept"; else bad "G7d symlink path in a subshell" "out: [$G_OUT] err: [$G_ERR]"; fi

# ---- child opt-in (owner decision 2026-12-08): a1_fx_child_env hands the owner's root to children; a child may delete below it only
# when the marker names the owner AND the owner is a live ancestor of the child. Env variables alone never suffice.
# EXPF exports every guard function so that a plain `bash -c` child can call them (the child does not source tmp.sh).
EXPF='export -f $(declare -F | sed "s/^declare -f //")'
g_scene g7e
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; a1_fx_child_env; '"$EXPF"'; bash -c "a1_fx_rm_tree \"\$1\"; echo child=\$?" _ "$W/d"; echo "gone=$([[ -e "$W/d" ]] && echo no || echo yes)"'
if [[ "$G_OUT" == "child=0"$'\n'"gone=yes" ]]; then ok "G7e child process WITH opt-in (a1_fx_child_env) deletes a tree below the owner's root"; else bad "G7e child with opt-in" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7f
g_run real "" 'mk_workdir W a; a1_fx_child_env; '"$EXPF"'; bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$G/outside"; echo "o=$?"; bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$G/home"; echo "h=$?"; bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$W/../../outside"; echo "d=$?"'
if [[ "$G_OUT" == "o=2"$'\n'"h=2"$'\n'"d=2" ]] && g_canaries_ok; then ok "G7f child WITH opt-in: a target outside the root (also via ..) exits 2, canaries kept"; else bad "G7f opt-in child, target outside" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7g
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; '"$EXPF"'; bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$W/d"; echo "child=$? still=$([[ -d "$W/d" ]] && echo yes || echo no)"'
if [[ "$G_OUT" == "child=2 still=yes" ]]; then ok "G7g child process WITHOUT opt-in exits 2, nothing deleted"; else bad "G7g child without opt-in" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7h
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; a1_fx_child_env; '"$EXPF"'
 P="$G/other"; mkdir -p "$P"
 # (1) a foreign owner: another live process with its own guard root, forged variables point at it (marker and pid are real, but it is no ancestor)
 bash -c '"'"'. "$1/lib/tmp.sh"; mk_workdir O own; mkdir -p "$O/victim"; printf "%s\n%s\n" "$A1_FX_ROOT" "$$" > "$2/foreign"; sleep 30'"'"' _ "$1" "$P" &
 FP=$!; i=0; while [[ ! -s "$P/foreign" && $i -lt 100 ]]; do sleep 0.1; i=$((i+1)); done
 FR="$(sed -n 1p "$P/foreign")"; FPID="$(sed -n 2p "$P/foreign")"
 A1_FX_PARENT_ROOT="$FR" A1_FX_PARENT_PID="$FPID" bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$FR/own"* 2>/dev/null; echo "foreign=$? victim=$(ls -d "$FR"/own.*/victim >/dev/null 2>&1 && echo kept || echo gone)"
 # (2) the real owner pid and root, but the child is detached into another tree (setsid -f): the chain no longer leads to the owner
 rm -f "$P/det"; A1_FX_PARENT_ROOT="$A1_FX_ROOT" A1_FX_PARENT_PID="$$" setsid -f bash -c '"'"'( a1_fx_rm_tree "$1" ) 2>/dev/null; echo "rc=$?" > "$2"'"'"' _ "$W/d" "$P/det" 2>/dev/null; i=0; while [[ ! -s "$P/det" && $i -lt 100 ]]; do sleep 0.1; i=$((i+1)); done
 echo "detached=$(cat "$P/det" 2>/dev/null) d=$([[ -d "$W/d" ]] && echo kept || echo gone)"
 kill $FP 2>/dev/null; wait $FP 2>/dev/null; true'
if [[ "$G_OUT" == "foreign=2 victim=kept"$'\n'"detached=rc=2 d=kept" ]]; then ok "G7h forged opt-in variables without a parent link (a live foreign owner; the real owner seen from a setsid-detached process) exit 2, nothing deleted"; else bad "G7h forged environment" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7i
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; '"$EXPF"'
 sleep 0 & DP=$!; wait $DP
 D="$G/tmp/a1-fx-root.dead"; mkdir -p "$D/inner"; printf "pid=%s\nroot=%s\n" "$DP" "$D" > "$D/.a1-fx-root"
 A1_FX_PARENT_ROOT="$D" A1_FX_PARENT_PID="$DP" bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$D/inner"; echo "dead=$? inner=$([[ -d "$D/inner" ]] && echo kept || echo gone)"
 a1_fx_child_env; A1_FX_PARENT_ROOT="$G/outside" bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$G/outside/CANARY"; echo "noroot=$?"
 A1_FX_PARENT_PID="99999999" bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$W/d"; echo "badpid=$? d=$([[ -d "$W/d" ]] && echo kept || echo gone)"
 M="$G/tmp/a1-fx-root.liar"; mkdir -p "$M/inner"; printf "pid=4242\nroot=%s\n" "$M" > "$M/.a1-fx-root"
 A1_FX_PARENT_ROOT="$M" bash -c "a1_fx_rm_tree \"\$1\"; echo REACHED" _ "$M/inner"; echo "liar=$? inner=$([[ -d "$M/inner" ]] && echo kept || echo gone)"'
if [[ "$G_OUT" == "dead=2 inner=kept"$'\n'"noroot=2"$'\n'"badpid=2 d=kept"$'\n'"liar=2 inner=kept" ]] && g_canaries_ok; then ok "G7i marker pid dead, root without marker, wrong pid: exit 2, nothing deleted"; else bad "G7i dead pid / forged root" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g7j
g_run real "" 'mk_workdir W a; mkdir -p "$W/d"; ( a1_fx_child_env ) ; bash -c "echo \"env=\${A1_FX_PARENT_ROOT:-none}\""; a1_fx_child_env; echo "set=$([[ "$A1_FX_PARENT_ROOT" == "$A1_FX_ROOT" && "$A1_FX_PARENT_PID" == "$$" ]] && echo yes || echo no)"; bash -c ". \"\$1/lib/tmp.sh\" && a1_fx_child_env; echo REACHED" _ "$1" ; echo "second=$?"'
if [[ "$G_OUT" == "env=none"$'\n'"set=yes"$'\n'"REACHED"$'\n'"second=0" ]]; then ok "G7j a1_fx_child_env exports root and pid for the owner only (own guard in a child that sourced tmp.sh works too)"; else bad "G7j child_env export" "out: [$G_OUT] err: [$G_ERR]"; fi
# node twin: a node child of the owner with opt-in deletes below the root; without opt-in, outside, forged, dead pid, detached it refuses
if command -v node >/dev/null 2>&1; then
  printf "const os = require('os'); const u = os.userInfo; os.userInfo = (...a) => ({ ...u.apply(os, a), homedir: process.env.FAKE_PW_HOME });\n" > "$PARENT/userinfo-stub.js"
  printf "const {rmTree}=require(process.argv[2]); try{rmTree(process.argv[3]);console.log('deleted')}catch(e){console.log('refused')}\n" > "$PARENT/child-rm.js"
  NODE_RM="node -r $PARENT/userinfo-stub.js $PARENT/child-rm.js $FX_DIR/lib/safe-tmp.cjs"
  g_scene g7k
  g_run real "" 'NODE_RM="'"$NODE_RM"'"; mk_workdir W a; mkdir -p "$W/d" "$W/e" "$W/e2"
 echo "noopt=$($NODE_RM "$W/e") $([[ -d "$W/e" ]] && echo kept || echo gone)"
 a1_fx_child_env
 echo "opt=$($NODE_RM "$W/d") $([[ -d "$W/d" ]] && echo kept || echo gone)"
 echo "outside=$($NODE_RM "$G/outside") $($NODE_RM "$W/../../home") $($NODE_RM "$G")"
 sleep 0 & DP=$!; wait $DP; D="$G/tmp/a1-fx-root.dead"; mkdir -p "$D/inner"; printf "pid=%s\nroot=%s\n" "$DP" "$D" > "$D/.a1-fx-root"
 echo "dead=$(A1_FX_PARENT_ROOT="$D" A1_FX_PARENT_PID="$DP" $NODE_RM "$D/inner") $([[ -d "$D/inner" ]] && echo kept || echo gone)"
 rm -f "$G/det"; setsid -f bash -c "$NODE_RM \"$W/e2\" > \"$G/det\""; i=0; while [[ ! -s "$G/det" && $i -lt 100 ]]; do sleep 0.1; i=$((i+1)); done
 echo "detached=$(cat "$G/det" 2>/dev/null) $([[ -d "$W/e2" ]] && echo kept || echo gone)"'
  if [[ "$G_OUT" == "noopt=refused kept"$'\n'"opt=deleted gone"$'\n'"outside=refused refused refused"$'\n'"dead=refused kept"$'\n'"detached=refused kept" ]] && g_canaries_ok; then ok "G7k node child (safe-tmp.cjs rmTree): opt-in deletes below the owner's root; no opt-in, outside, dead marker pid and a detached process are refused"; else bad "G7k node child opt-in" "out: [$G_OUT] err: [$G_ERR]"; fi
fi
# G7l: the root's own marker is never a deletion target (it would unprotect the root for everything that follows)
g_scene g7l
g_run real "" 'mk_workdir W a; a1_fx_child_env; '"$EXPF"'; ( a1_fx_rm_tree "$A1_FX_ROOT/.a1-fx-root" ); echo "own=$? marker=$([[ -f "$A1_FX_ROOT/.a1-fx-root" ]] && echo kept || echo gone)"; bash -c "a1_fx_rm_tree \"\$1/.a1-fx-root\"" _ "$A1_FX_ROOT"; echo "child=$? marker=$([[ -f "$A1_FX_ROOT/.a1-fx-root" ]] && echo kept || echo gone)"; a1_fx_rm_tree "$W"; echo "later=$?"'
if [[ "$G_OUT" == "own=2 marker=kept"$'\n'"child=2 marker=kept"$'\n'"later=0" ]]; then ok "G7l the root marker (.a1-fx-root) is refused as a target by the owner and by an opt-in child; the guard keeps working"; else bad "G7l marker as target" "out: [$G_OUT] err: [$G_ERR]"; fi
g_scene g8; mkdir -p "$GS/tmp/a1-fx-root.stale/inner"; : > "$GS/tmp/a1-fx-root.stale/inner/precious"
g_run real "" 'mk_workdir W a'
if [[ -e "$GS/tmp/a1-fx-root.stale/inner/precious" && $(ls "$GS/tmp" | grep -c '^a1-fx-root\.') -eq 1 ]]; then ok "G8 a stale a1-fx-root.* dir without marker survives a full cleanup; the own root is gone"
else bad "G8 stale root was touched or own root left" "tmp: [$(ls "$GS/tmp" | tr '\n' ' ')]"; fi

g_scene g9
g_run real "" 'mk_workdir W a; printf "pid=1\nroot=%s\n" "$A1_FX_ROOT" > "$A1_FX_ROOT/.a1-fx-root"; a1_fx_rm_tree "$W"; echo REACHED'
g9_left="$(ls "$GS/tmp" | grep -c '^a1-fx-root\.')"
if [[ $G_RC -eq 2 && "$G_OUT" != *REACHED* && $g9_left -eq 1 ]]; then ok "G9 foreign pid in the marker: a1_fx_rm_tree exits 2 and cleanup leaves the root untouched"
else bad "G9 foreign marker pid not honoured" "rc=$G_RC out=[$G_OUT] root-dirs-left=$g9_left"; fi
chmod -R u+rwx "$GS/tmp" 2>/dev/null

g_scene g10; ln -s "$GS/tmp" "$GS/tmplink"
G_TMPDIR="$GS/tmplink" g_run real "" 'echo "$A1_FX_ROOT"'
g10_real="$(cd "$GS/tmp" && pwd -P)"
if [[ "$G_OUT" == "$g10_real"/a1-fx-root.* ]]; then ok "G10 TMPDIR is a symlink: the root is created below its realpath"; else bad "G10 symlinked TMPDIR" "out: [$G_OUT] want prefix $g10_real"; fi

g_scene g11
g11_roots="$(real_home_roots)"
G_TMPDIR="$REAL_HOME_H" g_run real "" 'echo REACHED'; g11a=$G_RC; g11a_out="$G_OUT"; g11a_err="$G_ERR"
G_TMPDIR="/" g_run real "" 'echo REACHED'; g11b=$G_RC
if [[ $g11a -eq 2 && "$g11a_out" != *REACHED* && "$g11a_err" == *"real home"* && $g11b -eq 2 && "$G_OUT" != *REACHED* && "$(real_home_roots)" == "$g11_roots" ]]; then ok "G11 TMPDIR = the REAL home (HOME faked) or TMPDIR = /: exit 2, nothing created"
else bad "G11 forbidden TMPDIR accepted" "home-rc=$g11a root-rc=$G_RC out=[$G_OUT] err=[$g11a_err]"; fi

g_scene g12; mkdir -p "$GS/tmp/home"; : > "$GS/tmp/home/CANARY"
G_HOME="$GS/tmp/home" g_run real "" 'mk_workdir W a; a1_fx_rm_tree "$W"; echo OK'
g12a="rc=$G_RC $G_OUT"
G_HOME="$GS/tmp/home" g_run real "" 'mk_workdir W a; a1_fx_rm_tree "$HOME"; echo REACHED'
g12b="rc=$G_RC"; [[ "$G_OUT" == *REACHED* ]] && g12b="reached"
mkdir -p "$GS/home/t"
G_TMPDIR="$GS/home/t" g_run real "" 'mk_workdir W a; a1_fx_rm_tree "$W"; echo OK'
if [[ "$g12a" == "rc=0 OK" && "$g12b" == "rc=2" && -e "$GS/tmp/home/CANARY" && $G_RC -eq 0 && "$G_OUT" == OK ]]; then ok "G12 HOME inside TMPDIR is accepted but HOME itself is not deletable (exit 2, canary kept); TMPDIR below HOME works"
else bad "G12 HOME/TMPDIR nesting" "a=[$g12a] rc=$G_RC out=[$G_OUT]"; fi

g_scene g13
g_run real "" 'a1_fx_require_sandbox; echo REACHED'; g13a=$G_RC; g13a_out="$G_OUT"
G_OUT="$(env A1_OUTER_SANDBOX=1 HOME="$GS/home" TMPDIR="$GS/tmp" bash -c '. "$1/lib/tmp.sh" || exit 2; a1_fx_require_sandbox; a1_fx_require_guard; echo OK' _ "$FX_DIR" 2>/dev/null </dev/null)"; g13b=$?
g_run real "" 'A1_FX_ROOT_PID=1; a1_fx_require_guard; echo REACHED'; g13c=$G_RC
if [[ $g13a -eq 2 && "$g13a_out" != *REACHED* && $g13b -eq 0 && $g13c -eq 2 ]]; then ok "G13 a1_fx_require_sandbox exits 2 without A1_OUTER_SANDBOX=1; a1_fx_require_guard exits 2 without an active guard; both pass when satisfied"
else bad "G13 require_*" "sandbox-missing rc=$g13a, satisfied rc=$g13b, guard-missing rc=$g13c"; fi

# G14: fake HOME below TMPDIR, the target is the REAL home (and an ancestor of it): exit 2, canaries kept
g_scene g14; mkdir -p "$GS/tmp/home"
G_HOME="$GS/tmp/home" g_run real "" 'a1_fx_rm_tree "'"$REAL_HOME_H"'"; echo REACHED'
g_refused "G14 HOME faked below TMPDIR: a1_fx_rm_tree of the REAL home exits 2 with the harness message, canary kept"
G_HOME="$GS/tmp/home" g_run real "" 'a1_fx_rm_tree "'"$(dirname "$REAL_HOME_H")"'"; echo REACHED'
g_refused "G14b HOME faked: a1_fx_rm_tree of an ancestor of the real home exits 2, canary kept"
# G15: a broken mktemp hands back the REAL home as workdir while HOME is faked
g_scene g15; mkdir -p "$GS/tmp/home"
G_HOME="$GS/tmp/home" g_run print "$REAL_HOME_H" 'mk_workdir W v; a1_fx_rm_tree "$W"; echo REACHED'
g_refused "G15 mktemp result = the REAL home (HOME faked): exit 2, canary kept"
# G16: a root handed back by mktemp that is non-empty (existing dir) is never adopted, its content survives
MK_FN="mk""temp"
g_scene g16; mkdir -p "$GS/tmp/a1-fx-root.pre"; : > "$GS/tmp/a1-fx-root.pre/precious"
env -u A1_OUTER_SANDBOX GS="$GS" PATH="$STUBBIN:$PATH" HOME="$GS/home" TMPDIR="$GS/tmp" MK_REAL="$REAL_MKTEMP" MK_MODE=real MK_VALUE="" \
  bash -c "$MK_FN"'() { echo "$GS/tmp/a1-fx-root.pre"; }; export -f '"$MK_FN"'; . "$1/lib/tmp.sh"; echo REACHED' _ "$FX_DIR" > "$PARENT/g16.out" 2> "$PARENT/g16.err" </dev/null; g16rc=$?
if [[ $g16rc -eq 2 && "$(cat "$PARENT/g16.out")" != *REACHED* && "$(cat "$PARENT/g16.err")" == *"not empty"* && -e "$GS/tmp/a1-fx-root.pre/precious" ]]; then ok "G16 non-empty directory returned as the root: exit 2, not adopted, content kept"
else bad "G16 existing dir adopted as the root" "rc=$g16rc err=[$(cat "$PARENT/g16.err")]"; fi

# ---------- C1..C7: lib/safe-tmp.cjs (spec 039 FR-008), same rules for node tests ----------
if command -v node >/dev/null 2>&1; then
  cat > "$PARENT/cjs-cases.js" <<'JS'
const fs = require('fs'), path = require('path');
const { mkWork, rmTree, rmTreeMust } = require(process.env.LIB);
const g = process.env.G, c = process.argv[2];
const throws = (p) => { try { rmTree(p); return false; } catch (e) { return /FAIL  harness \(safe-tmp\.cjs\)/.test(String(e.message)); } };
if (c === 'basic') { const w = mkWork('lbl'); const ok = w.startsWith(fs.realpathSync(process.env.TMPDIR) + path.sep + 'a1-fx-root.'); rmTree(w); console.log(ok && !fs.existsSync(w) ? 'OK' : 'BAD'); }
if (c === 'refuse') {
  const w = mkWork('lbl'); const root = path.dirname(w);
  const all = [g + '/home', g, g + '/outside', g + '/tmp', root, '', path.join(w, '..', '..', '..', 'outside')].map(throws);
  console.log(all.every(Boolean) && fs.existsSync(w) ? 'OK' : 'BAD ' + JSON.stringify(all));
}
if (c === 'foreign') { const w = mkWork('lbl'); const root = path.dirname(w); fs.writeFileSync(path.join(root, '.a1-fx-root'), 'pid=1\nroot=' + root + '\n'); console.log(throws(w) && fs.existsSync(w) ? 'OK' : 'BAD'); }
if (c === 'symlink') { const w = mkWork('lbl'); fs.symlinkSync(g + '/outside', path.join(w, 'lnk')); rmTree(path.join(w, 'lnk')); console.log(!fs.existsSync(path.join(w, 'lnk')) && fs.existsSync(g + '/outside/CANARY') ? 'OK' : 'BAD'); }
if (c === 'locked') { const w = mkWork('lbl'); fs.mkdirSync(path.join(w, 'd/locked/inner'), { recursive: true }); fs.writeFileSync(path.join(w, 'd/locked/inner/f'), ''); fs.chmodSync(path.join(w, 'd/locked'), 0); rmTree(path.join(w, 'd')); console.log(!fs.existsSync(path.join(w, 'd')) && fs.existsSync(w) ? 'OK' : 'BAD'); }
if (c === 'marker') { const w = mkWork('lbl'); const root = path.dirname(w); const t = throws(path.join(root, '.a1-fx-root')); console.log(t && fs.existsSync(path.join(root, '.a1-fx-root')) && !(() => { try { rmTree(w); return false; } catch (e) { return true; } })() ? 'OK' : 'BAD'); }
if (c === 'result') {
  const w = mkWork('lbl'); const f = path.join(w, 'f'); fs.writeFileSync(f, '');
  const a = rmTree(f), b = rmTree(f), c2 = path.join(w, 'ghost');
  let must = false; try { rmTreeMust(c2); } catch (e) { must = /does not exist/.test(String(e.message)) && /FAIL  harness \(safe-tmp\.cjs\)/.test(String(e.message)); }
  fs.writeFileSync(f, ''); const d = rmTreeMust(f);
  console.log(a === true && b === false && must && d === true && !fs.existsSync(f) ? 'OK' : 'BAD ' + JSON.stringify([a, b, must, d]));
}
if (c === 'stale') { mkWork('lbl'); console.log('OK'); }
if (c === 'realhome') { const r = process.env.REALHOME; console.log(throws(r) && throws(path.dirname(r)) && fs.existsSync(r) ? 'OK' : 'BAD'); }
if (c === 'homeintmp') { const w = mkWork('lbl'); const ok = w.startsWith(fs.realpathSync(process.env.TMPDIR) + path.sep); const hh = throws(process.env.HOME); rmTree(w); console.log(ok && hh && !fs.existsSync(w) && fs.existsSync(process.env.HOME + '/CANARY') ? 'OK' : 'BAD ' + ok + hh); }
if (c === 'tmpisreal') { try { mkWork('lbl'); console.log('BAD'); } catch (e) { console.log(/FAIL  harness \(safe-tmp\.cjs\)/.test(String(e.message)) && /real home/.test(String(e.message)) ? 'OK' : 'BAD ' + e.message); } }
if (c === 'adopt') { try { mkWork('lbl'); console.log('BAD adopted'); } catch (e) { console.log(/not empty/.test(String(e.message)) && fs.existsSync(g + '/tmp/a1-fx-root.pre/precious') ? 'OK' : 'BAD ' + e.message); } }
if (c === 'badtmp') { try { mkWork('lbl'); console.log('BAD'); } catch (e) { console.log(/FAIL  harness \(safe-tmp\.cjs\)/.test(String(e.message)) ? 'OK' : 'BAD ' + e.message); } }
JS
  printf "const os = require('os'); const u = os.userInfo; os.userInfo = (...a) => ({ ...u.apply(os, a), homedir: process.env.FAKE_PW_HOME });\n" > "$PARENT/userinfo-stub.js"
  c_run() { # c_run <case>: node child with fake HOME and private TMPDIR (C_TMPDIR / C_HOME override); os.userInfo stubbed (fake real home)
    C_OUT="$(env FAKE_PW_HOME="$REAL_HOME_H" HOME="${C_HOME:-$GS/home}" TMPDIR="${C_TMPDIR:-$GS/tmp}" G="$GS" REALHOME="$REAL_HOME_H" LIB="$FX_DIR/lib/safe-tmp.cjs" node -r "$PARENT/userinfo-stub.js" "$PARENT/cjs-cases.js" "$1" 2>&1 </dev/null)"; C_RC=$?
  }
  g_scene c1; ln -s "$GS/tmp" "$GS/tmplink"; C_TMPDIR="$GS/tmplink" c_run basic; c1="$C_OUT"; C_TMPDIR=""
  [[ "$c1" == OK && -z "$(ls "$GS/tmp" | grep -v '^CANARY$')" ]] && ok "C1 mkWork under a symlinked TMPDIR returns a dir below the realpath, rmTree removes it, the root is gone at exit" || bad "C1 safe-tmp.cjs basic" "out: [$c1] tmp: [$(ls "$GS/tmp" | tr '\n' ' ')]"
  g_scene c2; c_run refuse
  [[ "$C_OUT" == OK ]] && g_canaries_ok && ok "C2 rmTree throws for fake HOME, ancestor, outside dir, TMPDIR, the root itself, empty and a ../ escape; canaries kept" || bad "C2 rmTree refusals" "out: [$C_OUT]"
  g_scene c3; c_run foreign; chmod -R u+rwx "$GS/tmp" 2>/dev/null
  [[ "$C_OUT" == OK && $(ls "$GS/tmp" | grep -c '^a1-fx-root\.') -eq 1 ]] && ok "C3 foreign pid in the marker: rmTree throws, the exit handler leaves the root" || bad "C3 foreign marker pid" "out: [$C_OUT]"
  g_scene c4; c_run symlink
  [[ "$C_OUT" == OK ]] && ok "C4 rmTree on a symlink removes the link, not its target" || bad "C4 symlink" "out: [$C_OUT]"
  g_scene c5; c_run locked
  [[ "$C_OUT" == OK ]] && ok "C5 rmTree removes a tree with a mode-000 subdir" || bad "C5 mode-000" "out: [$C_OUT]"
  g_scene c5b; c_run marker
  [[ "$C_OUT" == OK ]] && ok "C5b rmTree refuses the root marker file as a target; the guard keeps working" || bad "C5b marker as target" "out: [$C_OUT]"
  g_scene c5c; c_run result
  [[ "$C_OUT" == OK ]] && ok "C5c rmTree returns true (removed) / false (absent); rmTreeMust throws for an absent path and returns true otherwise" || bad "C5c rmTree result" "out: [$C_OUT]"
  g_scene c6; mkdir -p "$GS/tmp/a1-fx-root.stale"; : > "$GS/tmp/a1-fx-root.stale/precious"; c_run stale
  [[ -e "$GS/tmp/a1-fx-root.stale/precious" ]] && ok "C6 a stale a1-fx-root.* dir without marker survives the exit handler" || bad "C6 stale root deleted"
  g_scene c7; c7_roots="$(real_home_roots)"; C_TMPDIR="$REAL_HOME_H" c_run tmpisreal; c7="$C_OUT"; C_TMPDIR=""
  [[ "$c7" == OK && "$(real_home_roots)" == "$c7_roots" ]] && ok "C7 TMPDIR = the REAL home (HOME faked): mkWork throws with the real-home message and creates nothing" || bad "C7 TMPDIR = real home accepted" "out: [$c7]"
  g_scene c8; mkdir -p "$GS/tmp/home"; : > "$GS/tmp/home/CANARY"; C_HOME="$GS/tmp/home" c_run homeintmp; c8="$C_OUT"; C_HOME=""
  [[ "$c8" == OK ]] && ok "C8 HOME below TMPDIR: mkWork works (SEC-4, same rule as tmp.sh), the fake HOME itself is not deletable, its canary stays" || bad "C8 HOME below TMPDIR" "out: [$c8]"
  g_scene c9; C_HOME="$GS/tmp/home"; mkdir -p "$GS/tmp/home"; c_run realhome; c9="$C_OUT"; C_HOME=""
  [[ "$c9" == OK ]] && ok "C9 HOME faked: rmTree refuses the REAL home and its parent, the real home stays" || bad "C9 real home not protected" "out: [$c9]"
  # C10: a root handed back non-empty by fs.mkdtempSync is never adopted (the stub preload returns an existing dir)
  g_scene c10; mkdir -p "$GS/tmp/a1-fx-root.pre"; : > "$GS/tmp/a1-fx-root.pre/precious"
  cat > "$PARENT/mkd-stub.js" <<'JS'
const fs = require('fs'); const orig = fs.mkdtempSync;
fs.mkdtempSync = (p, ...a) => (/a1-fx-root\.$/.test(String(p)) ? process.env.PRE : orig(p, ...a));
JS
  C10_OUT="$(env FAKE_PW_HOME="$REAL_HOME_H" HOME="$GS/home" TMPDIR="$GS/tmp" G="$GS" PRE="$GS/tmp/a1-fx-root.pre" LIB="$FX_DIR/lib/safe-tmp.cjs" node -r "$PARENT/userinfo-stub.js" -r "$PARENT/mkd-stub.js" "$PARENT/cjs-cases.js" adopt 2>&1 </dev/null)"
  [[ "$C10_OUT" == OK ]] && ok "C10 non-empty directory returned as the root: mkWork throws, content kept" || bad "C10 existing dir adopted by safe-tmp.cjs" "out: [$C10_OUT]"
else
  bad "C0 node is required for the safe-tmp.cjs cases"
fi

# ---------- B1..B3: the path guards of the bin scripts (slim, scene targets only; the full matrix is lib/allowlist-guard-test.sh) ----------
# rs_rm_below (bin/run-suites-proc.sh), at_rm_below (bin/affected-trace.sh), gl_rm_below (bin/ci-install-gitleaks.sh) are cut out of the
# REAL scripts as text and run in a child bash with the getent shim (fake account home inside $PARENT). This runs bare, also in CI.
# A1_HYGIENE_BIN_DIR points the test at a copy of bin/ (defect proofs: a copy whose helper lacks the home check turns B1..B3 red).
BIN_DIR="${A1_HYGIENE_BIN_DIR:-$FX_DIR/../bin}"
B_TWIN="$FX_DIR/../_shared/bin/rm-guard.sh"   # the extracted functions call the shell twin of the deletion guard (spec 046); a function cut out as text does not load it
b_extract() { awk -v name="$2" '$0 ~ "^" name "\\(\\) \\{" { p = 1 } p { print } p && /^}/ { exit }' "$1"; }
b_scene() { # fresh scene: root/a1-x (content F), outside/a1-x (F), the fake account home (F)
  BS="$PARENT/b-$1"; mkdir -p "$BS/root/a1-x" "$BS/outside/a1-x" "$BS/home"; : > "$BS/root/a1-x/F"; : > "$BS/outside/a1-x/F"; : > "$REAL_HOME_H/F"
}
for b_spec in "rs_rm_below|run-suites-proc.sh|B1" "at_rm_below|affected-trace.sh|B2" "gl_rm_below|ci-install-gitleaks.sh|B3"; do
  b_fn="${b_spec%%|*}"; b_rest="${b_spec#*|}"; b_file="${b_rest%%|*}"; b_id="${b_rest##*|}"
  b_text="$(b_extract "$BIN_DIR/$b_file" "$b_fn")"
  if [[ -z "$b_text" ]]; then bad "$b_id $b_fn not found in $BIN_DIR/$b_file"; continue; fi
  b_run() { # <root> <target> <pattern>
    env -i PATH="$GSHIM:$PATH" FAKE_PW_HOME="$REAL_HOME_H" HOME="$BS/home" bash -c '. "$4"'$'\n'"$b_text"$'\n''"'"$b_fn"'" "$1" "$2" "$3" 2>/dev/null; echo "rc=$?"' _ "$1" "$2" "$3" "$B_TWIN" >/dev/null 2>&1 </dev/null
  }
  b_scene "$b_id-home"; b_run "$PARENT" "$REAL_HOME_H" "realhome"
  [[ -e "$REAL_HOME_H/F" ]] && ok "$b_id $b_fn refuses the (fake) account home as the target" || bad "$b_id $b_fn deleted the account home"
  b_scene "$b_id-aboveroot"; b_run "$REAL_HOME_H" "$REAL_HOME_H/a1-x" "a1-x*"; mkdir -p "$REAL_HOME_H/a1-x"; : > "$REAL_HOME_H/a1-x/F"; b_run "$REAL_HOME_H" "$REAL_HOME_H/a1-x" "a1-x*"
  [[ -e "$REAL_HOME_H/a1-x/F" ]] && ok "$b_id $b_fn refuses a root that is the account home" || bad "$b_id $b_fn works below the account home as root"
  a1_fx_rm_tree "$REAL_HOME_H/a1-x"
  b_scene "$b_id-outside"; b_run "$BS/root" "$BS/outside/a1-x" "a1-x*"
  [[ -e "$BS/outside/a1-x/F" ]] && ok "$b_id $b_fn refuses a target outside its root" || bad "$b_id $b_fn deleted a target outside its root"
  b_scene "$b_id-dotdot"; b_run "$BS/root" "$BS/root/a1-x/../../outside/a1-x" "a1-x*"
  [[ -e "$BS/outside/a1-x/F" ]] && ok "$b_id $b_fn resolves .. before the check (target outside via ..)" || bad "$b_id $b_fn followed .. out of its root"
  b_scene "$b_id-name"; mkdir -p "$BS/root/other"; : > "$BS/root/other/F"; b_run "$BS/root" "$BS/root/other" "a1-x*"
  [[ -e "$BS/root/other/F" ]] && ok "$b_id $b_fn refuses a name outside its pattern" || bad "$b_id $b_fn ignored the name pattern"
  b_scene "$b_id-control"; b_run "$BS/root" "$BS/root/a1-x" "a1-x*"
  [[ ! -e "$BS/root/a1-x" && -d "$BS/root" ]] && ok "$b_id $b_fn removes its own dir below its root (control)" || bad "$b_id $b_fn control: the own dir is still there"
done

# ---------- L1: self-test of the lint matcher (FR-010), hosted here (spec 039 FR-020b) ----------
if [[ -f "$SUITE_DIR/lint-selftest.sh" ]]; then
  lint_out="$(bash "$SUITE_DIR/lint-selftest.sh" 2>&1 </dev/null)"; lint_rc=$?
  lint_line="$(printf '%s\n' "$lint_out" | grep '^LINT-SELFTEST ' | tail -1)"
  echo "$lint_line"
  if [[ $lint_rc -eq 0 && "$lint_line" =~ ^LINT-SELFTEST\ cases=[1-9][0-9]*\ bad=[1-9][0-9]*\ good=[1-9][0-9]*$ ]]; then ok "L1 lint self-test: every planted bad line flagged, no good line flagged"
  else bad "L1 lint self-test failed (rc=$lint_rc)" "$(printf '%s\n' "$lint_out" | head -12)"; fi
else
  bad "L1 lint-selftest.sh missing"
fi

# ---------- L2: self-test of the production deletion lint (spec 046 FR-012), hosted here (no new suite dir) ----------
if [[ -f "$SUITE_DIR/prod-rm-lint-selftest.sh" ]]; then
  prod_out="$(bash "$SUITE_DIR/prod-rm-lint-selftest.sh" 2>&1 </dev/null)"; prod_rc=$?
  prod_line="$(printf '%s\n' "$prod_out" | grep '^PROD-RM-SELFTEST ' | tail -1)"
  echo "$prod_line"
  if [[ $prod_rc -eq 0 && "$prod_line" =~ ^PROD-RM-SELFTEST\ rules=9\ bad=[1-9][0-9]*\ good=[1-9][0-9]*\ missed=0$ ]]; then ok "L2 production lint self-test: every rule flags its fixture, no clean line is flagged, the ratchet is red both ways"
  else bad "L2 production lint self-test failed (rc=$prod_rc)" "$(printf '%s\n' "$prod_out" | head -12)"; fi
else
  bad "L2 prod-rm-lint-selftest.sh missing"
fi

echo "a1-tmp-hygiene: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
