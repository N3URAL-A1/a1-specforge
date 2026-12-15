#!/usr/bin/env bash
# Cases for the tmp prefixes and the trusted config source of the outer sandbox hull (spec 043 Wave 4: FR-009, FR-010, FR-011), stub layer:
# the hull builds the argv, creates and removes the per-run dirs on the real file system, the stub bwrap runs the command. Sourced by
# run-tests.sh after cases-network.sh (uses gm_mutant, case_start, run_osbx, check, check_rc, nothing_started, spawn_osbx, argv_seq).
# The probes through a REAL bwrap are in cases-prefix-real.sh.
#
# Every prefix lives below the case dir (the suite scratch root); no case names /var/tmp/ai-server or any other real path as a target.
#
# What is tested (labels):
#   PX1..PX6   layout: <prefix>/a1-outer-<runid> (mode 700), TMPDIR below it, only that dir bound, removed on every way out, parallel runs,
#              several prefixes, a missing prefix is created (parent exists), parents are never created
#   PXR*       FR-010 refusal matrix: one case per refusal class, exit 97, the prefix and the reason named, nothing started, no fallback
#   PXG*       the guarded removal of a per-run dir, called on hostile states (symlinked prefix, replaced dir, unregistered path)
#   PXC*       FR-011 config source: merge-base commit or --config-ref, never the worktree file; unresolvable ref and missing file = defaults
#   PXS*       the shape of outer_sandbox as the hull sees it (the runner's own check is in a1-verify/cases-outer-sandbox.sh)
#
# Mutant arms (re-inserted into a copy of the hull; the named label must go red):
#   prefix symlink check removed                -> PXR4, PXR5       ownership check removed               -> PXR12
#   `..` check removed                          -> PXR3             HOME ancestor check removed           -> PXR9b
#   whole prefix bound instead of the subdir    -> PX2c             fallback to <run>/tmp after a refusal -> PXR4 (nothing started)
#   config read from the worktree file          -> PXC2, PXC3       TMPDIR hard <run>/tmp (the 043b logic)-> PX1
#   removal guard bypassed / registry dropped   -> PXG1, PXG2, PXG4 unknown key accepted                  -> PXS2

px_ino() { node -p 'const s = require("fs").statSync(process.argv[1]); s.dev + ":" + s.ino' "$1"; }
px_mode() { node -p '(require("fs").statSync(process.argv[1]).mode & 0o777).toString(8)' "$1"; }
PX_SC="st""at -c"   # the hull text the mutant anchors below name (the hull is Linux-only; this file stays free of GNU-only literals)
PX_PAYLOAD_ENV='printenv TMPDIR; node -e '"'"'for (const p of process.argv.slice(1)) { const s = require("fs").statSync(p); console.log((s.mode & 0o777).toString(8) + " " + s.uid); }'"'"' "$TMPDIR" "$TMPDIR/.."; ls -A "$1" | wc -l'

# px_case <name>: a case with the prefix $PX_P (existing, mode 700, below $CASE/pfx) named in the committed config
px_case() {
  case_start "$1"
  PX_P="$CASE/pfx/ai-server"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$PX_P" || exit 2
  px_commit "$(px_json "$PX_P")"
}

# px_runid: the id of the run (the suffix of the run dir the hull made), from the bwrap argv
px_runid() { sed -n 's#.*/run\.\([A-Za-z0-9]\{6\}\)/home$#\1#p' "$CASE/log/bwrap.main.argv" 2>/dev/null | head -1; }
px_left() { ls -A "$1" 2>/dev/null | wc -l | tr -d ' '; }

# ---------- FR-009: layout, TMPDIR, binds, removal ----------
px_stub_layout() {
  px_case px-layout
  run_osbx "$CASE/wt" -- bash -c "$PX_PAYLOAD_ENV" _ "$PX_P"
  local A="$CASE/log/bwrap.main.argv" id D; id=$(px_runid); D="$PX_P/a1-outer-$id"
  check_rc "PX0 run with a declared prefix" 0
  check "PX1 TMPDIR is <prefix>/a1-outer-<runid>/tmp (not <run>/tmp): the ai-server style check can pass" "$([[ -n "$id" && "$(sed -n 1p "$CASE/out")" = "$D/tmp" ]]; echo $?)" "id=$id out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  check "PX1b the per-run dir and its tmp are mode 700 and owned by the caller" "$([[ "$(sed -n 2,3p "$CASE/out" | sort -u)" = "700 $(id -u)" ]]; echo $?)" "out: $(head -c 300 "$CASE/out")"
  check "PX1c while the run is on, the prefix holds exactly the one per-run dir" "$([[ "$(sed -n 4p "$CASE/out")" = 1 ]]; echo $?)" "out: $(head -c 300 "$CASE/out")"
  check "PX1d after the run the per-run dir is gone, the prefix stays (mode 700) and the run dir below the base is gone" "$([[ "$(px_left "$PX_P")" = 0 && "$(px_mode "$PX_P")" = 700 && "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$PX_P")"
  check "PX2a the bwrap argv hides the prefix with a tmpfs, binds the per-run dir back and makes the rest read-only, in that order" "$(argv_seq "$A" --tmpfs "$PX_P" --bind "$D" "$D" --remount-ro "$PX_P"; echo $?)" "argv: $(tr '\n' ' ' < "$A" 2>/dev/null)"
  check "PX2b the setenv of TMPDIR names the per-run tmp" "$(argv_seq "$A" --setenv TMPDIR "$D/tmp"; echo $?)"
  check "PX2c the whole prefix is never bound (no --bind <prefix> <prefix>)" "$(! argv_seq "$A" --bind "$PX_P" "$PX_P"; echo $?)"
  case_start px-none
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  if hull_tmp_below "$CASE"; then
    hull_tmp_skip "PX3"
    check "PX3h inside the outer hull no outer_sandbox in the config: TMPDIR is the run's own tmp dir (the measured fallback)" "$(hull_tmp_fallback "$(cat "$CASE/out")"; echo $?)" "out: $(cat "$CASE/out")"
  else check "PX3 no outer_sandbox in the config: TMPDIR is the short fixed /var/tmp/o" "$([[ "$(cat "$CASE/out")" == /var/tmp/o ]]; echo $?)" "out: $(cat "$CASE/out")"; fi
  px_case px-fail
  run_osbx "$CASE/wt" -- bash -c 'exit 7'
  check "PX4 a failing command: its exit code comes through and the per-run dir is gone" "$([[ "$RC" -eq 7 && "$(px_left "$PX_P")" = 0 ]]; echo $?)" "rc=$RC left: $(ls -A "$PX_P")"
}
px_stub_layout

# the payload of the parallel case: leave a mark, wait for the other run's mark, print TMPDIR and the names below the prefix, then keep the dir
# alive until the other run has listed as well (a second barrier: neither run may remove its dir before both have looked)
PX_PAR='touch "$1"; w() { i=0; until [ -e "$1" ] || [ "$i" -gt 100 ]; do sleep 0.1; i=$((i+1)); done; }; w "$2"; printenv TMPDIR; ls -A "$3"; touch "$1.done"; w "$2.done"'
px_stub_parallel() {
  px_case px-par
  SPAWN_TAG=A spawn_osbx "$CASE/wt" -- bash -c "$PX_PAR" _ "$CASE/marks/a" "$CASE/marks/b" "$PX_P"; local pa=$SPID
  SPAWN_TAG=B spawn_osbx "$CASE/wt" -- bash -c "$PX_PAR" _ "$CASE/marks/b" "$CASE/marks/a" "$PX_P"; local pb=$SPID
  wait "$pa"; local ra=$?; wait "$pb"; local rb=$?
  local ta tb; ta=$(sed -n 1p "$CASE/outA"); tb=$(sed -n 1p "$CASE/outB")
  check "PX5 two parallel runs on one prefix: both run, TMPDIRs differ, both below the prefix" "$([[ "$ra" -eq 0 && "$rb" -eq 0 && -n "$ta" && "$ta" != "$tb" && "$ta" == "$PX_P/a1-outer-"*/tmp && "$tb" == "$PX_P/a1-outer-"*/tmp ]]; echo $?)" "ra=$ra rb=$rb ta=$ta tb=$tb errA: $(head -c 300 "$CASE/errA")"
  check "PX5b the two per-run dirs existed side by side and are both gone afterwards" "$([[ "$(sed -n '2,$p' "$CASE/outA" | wc -l | tr -d ' ')" = 2 && "$(px_left "$PX_P")" = 0 ]]; echo $?)" "seen: $(sed -n '2,$p' "$CASE/outA" | tr '\n' ' ') left: $(ls -A "$PX_P")"
}
px_stub_parallel

px_stub_several() {
  case_start px-several
  local p1="$CASE/pfx/one" p2="$CASE/pfx/two"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$p1" "$p2" || exit 2
  px_commit "$(px_json "$p1" "$p2")"
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR; ls -A "$1" "$2"' _ "$p1" "$p2"
  local id; id=$(px_runid)
  check "PX6 several prefixes: TMPDIR is below the FIRST one, both per-run dirs exist during the run" "$([[ "$(sed -n 1p "$CASE/out")" = "$p1/a1-outer-$id/tmp" && "$(grep -c "^a1-outer-$id$" "$CASE/out")" -eq 2 ]]; echo $?)" "out: $(cat "$CASE/out")"
  check "PX6b both are bound, each with its own tmpfs and read-only remount" "$(argv_seq "$CASE/log/bwrap.main.argv" --tmpfs "$p1" --bind "$p1/a1-outer-$id" "$p1/a1-outer-$id" --remount-ro "$p1" && argv_seq "$CASE/log/bwrap.main.argv" --tmpfs "$p2" --bind "$p2/a1-outer-$id" "$p2/a1-outer-$id" --remount-ro "$p2"; echo $?)"
  check "PX6c both are removed afterwards" "$([[ "$(px_left "$p1")" = 0 && "$(px_left "$p2")" = 0 ]]; echo $?)"
}
px_stub_several

px_stub_create() {
  case_start px-create
  local np="$CASE/pfx/new-prefix"
  mkdir -p -m 755 "$CASE/pfx" || exit 2
  px_commit "$(px_json "$np")"
  run_osbx "$CASE/wt" -- true
  check "PX7 a missing prefix is created with mode 700 when its parent exists, and stays after the run" "$([[ "$RC" -eq 0 && -d "$np" && "$(px_mode "$np")" = 700 && "$(px_left "$np")" = 0 ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  case_start px-noparent
  px_commit "$(px_json "$CASE/pfx/nope/deeper")"
  run_osbx "$CASE/wt" -- bash -c 'touch "$1"' _ "$CASE/marks/ran"
  check "PX8 the parent of a missing prefix is never created: exit 97, naming the prefix and the parent, nothing started" "$([[ "$RC" -eq 97 && ! -e "$CASE/pfx" ]] && nothing_started && grep -q "pfx/nope/deeper" "$CASE/err" && grep -qi 'parent' "$CASE/err"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
}
px_stub_create

# ---------- FR-010: the refusal matrix ----------
# px_refused <label> <reason regexp> <prefix>...: config with the prefixes (already made by the caller), run, demand exit 97, the first prefix and
# the reason named, nothing started (the payload leaves no mark, no bwrap call, no run dir): no silent fallback to <run>/tmp.
px_refused() {
  local label=$1 re=$2; shift 2
  px_commit "$(px_json "$@")"
  run_osbx "$CASE/wt" -- bash -c 'touch "$1"' _ "$CASE/marks/ran"
  local last=${*: -1}   # the prefix that is expected to be refused (the last one named)
  check "$label: exit 97, '$last' and the reason named, nothing started, no fallback to <run>/tmp" "$([[ "$RC" -eq 97 ]] && nothing_started && grep -qF -- "$last" "$CASE/err" && grep -Eqi -- "$re" "$CASE/err"; echo $?)" "rc=$RC re=$re" "err: $(head -c 500 "$CASE/err")"
}
px_matrix_lexical() {
  px_case pxr-rel;     px_refused "PXR1 relative path" 'absolute' "pfx/ai-server"
  px_case pxr-dot;     px_refused "PXR2a '.' component" 'canonical' "$CASE/pfx/./ai-server"
  px_case pxr-slash;   px_refused "PXR2b trailing slash" 'canonical' "$CASE/pfx/ai-server/"
  px_case pxr-dslash;  px_refused "PXR2c double slash" 'canonical' "$CASE/pfx//ai-server"
  px_case pxr-dotdot;  px_refused "PXR3 '..' component" "contains '\\.\\.'" "$CASE/pfx/../pfx/ai-server"
  px_case pxr-sym;     ln -s "$PX_P" "$CASE/pfx/link"; px_refused "PXR4 the prefix itself is a symlink" 'symlink' "$CASE/pfx/link"
  px_case pxr-symdir;  ln -s "$CASE/pfx" "$CASE/lnk"; px_refused "PXR5 a symlink in the chain of the prefix" 'symlink' "$CASE/lnk/ai-server"
  px_case pxr-root;    px_refused "PXR6a /" 'is /' "/"
  local d
  for d in /etc /usr/local /var/tmp /tmp /var /home; do
    px_case pxr-sys; px_refused "PXR6b system dir $d" 'system director' "$d"
  done
}
px_matrix_lexical
px_matrix_places() {
  px_case pxr-home;    px_refused "PXR9a HOME itself" 'is HOME' "$CASE/home"
  px_case pxr-homeanc; px_refused "PXR9b an ancestor of HOME" 'ancestor of HOME' "$CASE"
  px_case pxr-homedes; mkdir -m 700 "$CASE/home/sub"; px_refused "PXR9c below HOME" 'below HOME' "$CASE/home/sub"
  px_case pxr-wt;      mkdir -m 700 "$CASE/wt/scratch"; px_refused "PXR10a below the worktree" 'overlaps the worktree' "$CASE/wt/scratch"
  px_case pxr-wtself;  px_refused "PXR10b the worktree itself" 'overlaps the worktree' "$CASE/wt"
  px_case pxr-base;    mkdir -m 700 "$CASE/base"; px_refused "PXR10c the base dir of the runs" 'overlaps the base dir' "$CASE/base"
  px_case pxr-dup;     px_refused "PXR10d the same prefix twice" 'overlaps the tmp prefix' "$PX_P" "$PX_P"
  px_case pxr-nest;    mkdir -m 700 "$PX_P/inner"; px_refused "PXR10e one prefix below another" 'overlaps the tmp prefix' "$PX_P" "$PX_P/inner"
  px_case pxr-file;    : > "$CASE/pfx/afile"; px_refused "PXR11 not a directory" 'not a directory' "$CASE/pfx/afile"
}
px_matrix_places
px_matrix_owner() {
  px_case pxr-own;     OSBX_ENV=("STUB_FOREIGN_PATH=$PX_P"); px_refused "PXR12 owned by another uid" 'owner|owned' "$PX_P"
  px_case pxr-mode;    chmod 777 "$PX_P"; px_refused "PXR13a world writable" 'writable' "$PX_P"
  px_case pxr-gmode;   chmod 770 "$PX_P"; px_refused "PXR13b group writable" 'writable' "$PX_P"
  px_case pxr-pown;    OSBX_ENV=("STUB_FOREIGN_PATH=$CASE/pfx"); px_refused "PXR14a missing prefix, parent owned by another uid" 'parent.*(owned|owner)|(owned|owner).*parent' "$CASE/pfx/fresh"
  px_case pxr-pmode;   chmod 777 "$CASE/pfx"; px_refused "PXR14b missing prefix, parent world writable" 'parent.*writable' "$CASE/pfx/fresh"
  px_case pxr-second;  px_refused "PXR15 the second prefix is the bad one: the first is not left behind" 'is /' "$PX_P" "/"
  check "PXR15b a refused second prefix leaves no per-run dir below the first" "$([[ "$(px_left "$PX_P")" = 0 ]]; echo $?)" "left: $(ls -A "$PX_P")"
}
px_matrix_owner

# ---------- the guarded removal, called on hostile states ----------
PXG_VICTIM_FILE="keep-me"
px_guard_run() { # px_guard_run <target> -- <registry words>; status in RC
  local target=$1; shift 2
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 BASEDIR="$CASE/base" TARGET="$target" bash -c '. "$1" || exit 2; shift; OSBX_BASE=$BASEDIR; OSBX_PFX_DIRS=("$@"); osbx_rm_prefix_dir "$TARGET"; exit $?' \
    osbx-guard "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
px_victim() { mkdir -p "$CASE/victim/a1-outer-ABCDEF" && echo precious > "$CASE/victim/a1-outer-ABCDEF/$PXG_VICTIM_FILE" || exit 2; }
px_victim_ok() { [[ -f "$CASE/victim/a1-outer-ABCDEF/$PXG_VICTIM_FILE" && -f "$CASE/victim/keep" ]]; }
px_stub_guard() {
  local d reg
  case_start pxg-0; mkdir -m 700 "$CASE/pfx" "$CASE/pfx/a1-outer-ABCDEF" || exit 2
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$d")|$CASE/pfx"; rmdir "$d" || exit 2
  px_guard_run "$d" -- "$reg"
  check "PXG0 control: a per-run dir that is already gone is not an error" "$([[ "$RC" -eq 0 ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  # the prefix is a symlink to the directory that really holds the registered dir (same inode, so only the symlink rule can refuse)
  case_start pxg-1; mkdir -m 700 "$CASE/victim" && px_victim && echo precious > "$CASE/victim/keep" || exit 2
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$CASE/victim/a1-outer-ABCDEF")|$CASE/pfx"
  ln -s "$CASE/victim" "$CASE/pfx" || exit 2
  px_guard_run "$d" -- "$reg"
  check "PXG1 the prefix is a symlink: refused (1), the dir behind it is untouched" "$([[ "$RC" -eq 1 ]] && px_victim_ok && grep -qi 'symlink\|canonical' "$CASE/err"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  # the per-run dir itself is a symlink to the registered directory (same inode again)
  case_start pxg-2; mkdir -m 700 "$CASE/pfx" "$CASE/victim" && px_victim && echo precious > "$CASE/victim/keep" || exit 2
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$CASE/victim/a1-outer-ABCDEF")|$CASE/pfx"
  ln -s "$CASE/victim/a1-outer-ABCDEF" "$d" || exit 2
  px_guard_run "$d" -- "$reg"
  check "PXG2 the per-run dir is a symlink: refused, the target is untouched" "$([[ "$RC" -eq 1 ]] && px_victim_ok && grep -qi 'symlink' "$CASE/err"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  # another directory (other inode) at the registered path
  case_start pxg-3; mkdir -m 700 "$CASE/pfx" "$CASE/pfx/a1-outer-ABCDEF" || exit 2
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$d")|$CASE/pfx"
  mv "$d" "$d.old" && mkdir -m 700 "$d" && echo precious > "$d/keep" || exit 2   # the old dir stays alive, so the new one cannot reuse its inode number
  px_guard_run "$d" -- "$reg"
  check "PXG3 another directory (other inode) sits at the registered path: refused, content untouched" "$([[ "$RC" -eq 1 && -f "$d/keep" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  # a dir of the right name that was never registered; a registered dir with a foreign name; a registered HOME ancestor
  case_start pxg-4; mkdir -m 700 "$CASE/pfx" "$CASE/pfx/a1-outer-ABCDEF" "$CASE/pfx/a1-outer-ZZZZZZ" "$CASE/pfx/other" || exit 2
  echo precious > "$CASE/pfx/other/keep"; echo precious > "$CASE/pfx/a1-outer-ZZZZZZ/keep"
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$d")|$CASE/pfx"
  px_guard_run "$CASE/pfx/a1-outer-ZZZZZZ" -- "$reg"
  check "PXG4 a dir of the right name that this process did not create is refused, content untouched" "$([[ "$RC" -eq 1 && -f "$CASE/pfx/a1-outer-ZZZZZZ/keep" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  px_guard_run "$CASE/pfx/other" -- "$CASE/pfx/other|$(px_ino "$CASE/pfx/other")|$CASE/pfx"
  check "PXG5 a registered dir whose name is not a1-outer-<runid> is refused" "$([[ "$RC" -eq 1 && -f "$CASE/pfx/other/keep" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  px_guard_run "$CASE" -- "$CASE|$(px_ino "$CASE")|${CASE%/*}"
  check "PXG6 a registered path that is HOME's ancestor (the case dir above the fake HOME) is refused" "$([[ "$RC" -eq 1 && -d "$CASE/home" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  # positive: owned, registered, content with a mode-000 dir and a symlink out of it
  case_start pxg-5; mkdir -m 700 "$CASE/pfx" "$CASE/pfx/a1-outer-ABCDEF" "$CASE/victim" && px_victim && echo precious > "$CASE/victim/keep" || exit 2
  d="$CASE/pfx/a1-outer-ABCDEF"; reg="$d|$(px_ino "$d")|$CASE/pfx"
  mkdir -p "$d/tmp/deep" && : > "$d/tmp/deep/f" && ln -s "$CASE/victim" "$d/tmp/out" && chmod 000 "$d/tmp/deep" || exit 2
  px_guard_run "$d" -- "$reg"
  check "PXG7 the guarded removal removes its own dir (also a mode-000 subdir) and follows no symlink out of it" "$([[ "$RC" -eq 0 && ! -e "$d" && -d "$CASE/pfx" ]] && px_victim_ok; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
}
px_stub_guard

# end to end: the payload swaps its per-run dir for a symlink; the hull refuses to remove it (96) and names it, the target stays
px_stub_swap() {
  px_case px-swap
  mkdir -p "$CASE/victim" && echo precious > "$CASE/victim/keep" || exit 2
  run_osbx "$CASE/wt" -- bash -c 'D=$(dirname "$TMPDIR"); rmdir "$TMPDIR" "$D" && ln -s "$1" "$D"' _ "$CASE/victim"
  check "PX9 the per-run dir replaced by a symlink during the run: exit 96, the leftover named, the target untouched" "$([[ "$RC" -eq 96 && -f "$CASE/victim/keep" ]] && grep -q 'LEFTOVER' "$CASE/err" && grep -q "$PX_P/a1-outer-" "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 500 "$CASE/err")"
}
px_stub_swap

# ---------- FR-011: the config source ----------
# px_git <args...>: git in the case worktree
px_git() { git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t "$@"; }
px_stub_source() {
  # base (main) names prefix A, the branch changes it to B: what runs is A
  px_case pxc-base
  local a="$PX_P" b="$CASE/pfx/other-b"; mkdir -m 700 "$b" || exit 2
  px_commit "$(px_json "$b")" feat
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  check "PXC1 a branch that changes the prefix does not change what runs: TMPDIR is below the merge-base's prefix A" "$([[ "$(cat "$CASE/out")" == "$a/a1-outer-"*/tmp ]]; echo $?)" "out: $(cat "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  # an uncommitted edit of the worktree file is not read
  px_case pxc-wt
  printf '%s\n' "$(px_json "$CASE/pfx/not-this")" > "$CASE/wt/.a1/verify.json"
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  check "PXC2 an uncommitted edit of .a1/verify.json in the worktree is not read: TMPDIR stays below the committed prefix" "$([[ "$(cat "$CASE/out")" == "$PX_P/a1-outer-"*/tmp ]]; echo $?)" "out: $(cat "$CASE/out")"
  # a worktree file that names a prefix while the commits name none
  case_start pxc-wt2; px_commit '{}'
  mkdir -m 700 "$CASE/pfx" "$CASE/pfx/x" && printf '%s\n' "$(px_json "$CASE/pfx/x")" > "$CASE/wt/.a1/verify.json" || exit 2
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  if hull_tmp_below "$CASE"; then
    hull_tmp_skip "PXC3"
    check "PXC3 only the worktree file names a prefix: ignored, no per-run dir was made (the TMPDIR location is the named SKIP above)" "$([[ "$(px_left "$CASE/pfx/x")" = 0 ]]; echo $?)" "out: $(cat "$CASE/out")"
    check "PXC3h inside the outer hull TMPDIR is the run's own tmp dir (the measured fallback)" "$(hull_tmp_fallback "$(cat "$CASE/out")"; echo $?)" "out: $(cat "$CASE/out")"
  else check "PXC3 only the worktree file names a prefix: ignored, TMPDIR is /var/tmp/o and no per-run dir was made" "$([[ "$(cat "$CASE/out")" == /var/tmp/o && "$(px_left "$CASE/pfx/x")" = 0 ]]; echo $?)" "out: $(cat "$CASE/out")"; fi
  # --config-ref reads the given commit (here the branch commit with prefix B)
  px_case pxc-ref; mkdir -m 700 "$CASE/pfx/other-b" || exit 2
  px_commit "$(px_json "$CASE/pfx/other-b")" feat
  run_osbx "$CASE/wt" --config-ref HEAD -- bash -c 'printenv TMPDIR'
  check "PXC4 --config-ref HEAD reads that commit's config: TMPDIR is below prefix B" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" == "$CASE/pfx/other-b/a1-outer-"*/tmp ]]; echo $?)" "rc=$RC out: $(cat "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  run_osbx "$CASE/wt" --config-ref main -- bash -c 'printenv TMPDIR'
  check "PXC4b --config-ref main reads main's config: TMPDIR is below prefix A" "$([[ "$(cat "$CASE/out")" == "$PX_P/a1-outer-"*/tmp ]]; echo $?)" "out: $(cat "$CASE/out")"
  # unresolvable ref and missing file: the defaults
  run_osbx "$CASE/wt" --config-ref 0123456789abcdef0123456789abcdef01234567 -- bash -c 'printenv TMPDIR'
  if hull_tmp_below "$CASE"; then
    hull_tmp_skip "PXC5"
    check "PXC5 an unresolvable --config-ref gives the defaults (no prefix dir) and says so (the TMPDIR location is the named SKIP above)" "$([[ "$RC" -eq 0 ]] && grep -qi 'does not resolve' "$CASE/err"; echo $?)" "rc=$RC out: $(cat "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
    check "PXC5h inside the outer hull TMPDIR is the run's own tmp dir (the measured fallback)" "$(hull_tmp_fallback "$(cat "$CASE/out")"; echo $?)" "out: $(cat "$CASE/out")"
  else check "PXC5 an unresolvable --config-ref gives the defaults (TMPDIR /var/tmp/o, no prefix dir) and says so" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" == /var/tmp/o ]] && grep -qi 'does not resolve' "$CASE/err"; echo $?)" "rc=$RC out: $(cat "$CASE/out")" "err: $(head -c 300 "$CASE/err")"; fi
  case_start pxc-nofile; px_git commit -q --allow-empty -m empty
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  if hull_tmp_below "$CASE"; then
    hull_tmp_skip "PXC6"
    check "PXC6 no .a1/verify.json at the merge-base: defaults, exit 0 (the TMPDIR location is the named SKIP above)" "$([[ "$RC" -eq 0 ]]; echo $?)" "rc=$RC"
    check "PXC6h inside the outer hull TMPDIR is the run's own tmp dir (the measured fallback)" "$(hull_tmp_fallback "$(cat "$CASE/out")"; echo $?)" "out: $(cat "$CASE/out")"
  else check "PXC6 no .a1/verify.json at the merge-base: defaults" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" == /var/tmp/o ]]; echo $?)" "out: $(cat "$CASE/out")"; fi
  run_osbx "$CASE/wt" --config-ref -- true
  check_rc "PXC7 --config-ref without a value: usage, exit 97" 97
  run_osbx "$CASE/wt" --config-ref -x -- true
  check_rc "PXC7b --config-ref starting with a dash: exit 97" 97
  # the merge-base, not the tip: main moves on after the branch was made
  px_case pxc-mb; local c="$CASE/pfx/moved"; mkdir -m 700 "$c" || exit 2
  px_git checkout -q -b feat2 && px_git commit -q --allow-empty -m branch-work && px_git checkout -q main || exit 2
  printf '%s\n' "$(px_json "$c")" > "$CASE/wt/.a1/verify.json" && px_git commit -q -am "main moves on" && px_git checkout -q feat2 || exit 2
  run_osbx "$CASE/wt" -- bash -c 'printenv TMPDIR'
  check "PXC8 main moved on after the branch point: the merge-base's prefix runs, not main's tip" "$([[ "$(cat "$CASE/out")" == "$PX_P/a1-outer-"*/tmp ]]; echo $?)" "out: $(cat "$CASE/out")"
  # network "on" comes from the trusted config only
  case_start pxc-net; px_commit '{"outer_sandbox":{"network":"on"}}'
  run_osbx "$CASE/wt" -- true
  check "PXC9 network \"on\" in the config: no --unshare-net and the warning" "$([[ "$RC" -eq 0 ]] && ! grep -qx -- '--unshare-net' "$CASE/log/bwrap.main.argv" && grep -q 'WARNING: the network is ON' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
}
px_stub_source

# ---------- the shape of outer_sandbox as the hull sees it ----------
px_shape() { # px_shape <label> <verify.json text> <what the message must name>
  case_start pxs; px_commit "$2"
  run_osbx "$CASE/wt" -- bash -c 'touch "$1"' _ "$CASE/marks/ran"
  check "$1: exit 97, nothing started, the message names $3" "$([[ "$RC" -eq 97 ]] && nothing_started && grep -Eqi -- "$3" "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 400 "$CASE/err")"
}
px_stub_shape() {
  px_shape "PXS1 not valid JSON (that names outer_sandbox)" '{ "outer_sandbox": not json' 'not valid JSON'
  px_shape "PXS2 unknown key inside outer_sandbox" '{"outer_sandbox":{"tmp_prefix":["/x"]}}' 'unknown key'
  px_shape "PXS3 network other than off/on" '{"outer_sandbox":{"network":"maybe"}}' 'network'
  px_shape "PXS4 tmp_prefixes not an array" '{"outer_sandbox":{"tmp_prefixes":"/x"}}' 'tmp_prefixes'
  px_shape "PXS5 outer_sandbox not an object" '{"outer_sandbox":true}' 'object'
  px_shape "PXS6 required not a boolean" '{"outer_sandbox":{"required":"yes"}}' 'required'
  case_start pxs-ok; px_commit '{"outer_sandbox":{"required":true,"network":"off","tmp_prefixes":[]}}'
  run_osbx "$CASE/wt" -- true
  check_rc "PXS7 a valid empty declaration runs (the hull itself does not act on required)" 0
}
px_stub_shape

# ---------- mutant arms ----------
if [[ -f "$SCRIPT" ]]; then
  PXM_SYM='[ -L "$d" ] && { osbx_pfx_no'
  gm_mutant "prefix symlink check removed" px_matrix_lexical PXR4 "$PXM_SYM" 'false && { osbx_pfx_no'
  gm_mutant "prefix symlink check removed (chain)" px_matrix_lexical PXR5 "$PXM_SYM" 'false && { osbx_pfx_no'
  gm_mutant "ownership check removed" px_matrix_owner PXR12 'osbx_owned "$p" ||' 'true ||'
  gm_mutant "parent ownership check removed" px_matrix_owner PXR14a 'osbx_owned "$d" ||' 'true ||'
  gm_mutant "group/world writable check removed" px_matrix_owner PXR13a 'osbx_gw_writable "$p" &&' 'false &&'
  gm_mutant ".. check removed" px_matrix_lexical PXR3 '*/../*) osbx_pfx_no' '*/../NEVER/*) osbx_pfx_no'
  gm_mutant "HOME ancestor check removed" px_matrix_places PXR9b 'case "$h/" in "$p/"*) osbx_pfx_no' 'case "$h/" in "$p/NEVER"*) osbx_pfx_no'
  gm_mutant "worktree overlap check removed" px_matrix_places PXR10a 'osbx_disjoint "$p" "${a#*=}" ||' 'true ||'
  gm_mutant "fallback to <run>/tmp after a refusal" px_matrix_lexical PXR6a 'osbx_prefix_make "$wt" "$common" "$gitdir" || return $OSBX_EXIT_SETUP' 'osbx_prefix_make "$wt" "$common" "$gitdir" || OSBX_TMPDIR=""'
  # inside the outer hull the location assertion of PXC3 is a named SKIP and its other assertion passes under the mutant by design; the case that goes red there is PXC3h
  gm_mutant "config read from the worktree file" px_stub_source "$(hull_tmp_below "${TMPDIR:-/tmp}" && echo PXC3h || echo PXC3)" 'osbx_git_in "$1" "$2" cat-file blob "$3:.a1/verify.json" 2>/dev/null' 'cat -- "$1/.a1/verify.json" 2>/dev/null'
  gm_mutant "config read from the worktree file (uncommitted edit)" px_stub_source PXC2 'osbx_git_in "$1" "$2" cat-file blob "$3:.a1/verify.json" 2>/dev/null' 'cat -- "$1/.a1/verify.json" 2>/dev/null'
  gm_mutant "TMPDIR hard <run>/tmp (043b)" px_stub_layout PX1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_SHORT_TMP}"' '--setenv TMPDIR "$OSBX_RUN/tmp"'
  gm_mutant "whole prefix bound instead of the subdir" px_stub_layout PX2c '--bind "$dd" "$dd" --remount-ro' '--bind "$pp" "$pp" --remount-ro'
  gm_mutant "removal guard: symlink and canonical checks bypassed" px_stub_guard PXG1 'osbx_rm_pre "$d" || return 1' 'OSBX_C=$d'
  gm_mutant "removal guard: registry, prefix-parent and inode check dropped" px_stub_guard PXG4 '[ -n "$rec" ] || { osbx_refuse "$d" "not a per-run dir this process created"; return 1; }' ':' "[ \"\$($PX_SC %d:%i -- \"\$c\" 2>/dev/null)\" = \"\$ino\" ] ||" 'true ||' '[ "${c%/*}" = "$pfx" ] ||' 'true ||' 'osbx_wipe "$c" "$pfx"' 'osbx_wipe "$c" "${c%/*}"'   # the registry gave the twin its root: without it the root is the parent of the dir (else the twin refuses on its own, an equivalent mutant)
  gm_mutant "removal guard: inode check dropped" px_stub_guard PXG3 "[ \"\$($PX_SC %d:%i -- \"\$c\" 2>/dev/null)\" = \"\$ino\" ] ||" 'true ||' '[ "${c%/*}" = "$pfx" ] ||' 'true ||'
  gm_mutant "unknown key accepted" px_stub_shape PXS2 'if(!["required","tmp_prefixes","network"].includes(k))' 'if(false)'
fi
