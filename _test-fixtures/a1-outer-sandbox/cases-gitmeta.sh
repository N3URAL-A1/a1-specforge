#!/usr/bin/env bash
# Cases for the git-metadata integrity check of _shared/bin/outer-sandbox.sh (spec 043 Wave 1: FR-005, FR-006).
# Sourced by run-tests.sh after cases-worktree.sh (uses linked_case from there).
#
# What is proven here (each case is a function, so a mutant arm can run the same case against a changed copy of the hull):
#   - PWNED-G (Samuel, round 3): a payload plants a repo with core.fsmonitor in a COMMITTED gitlink directory and then does
#     chmod 0111 on it, so `find` cannot list it and a nested-.git comparison never sees the new repo: the hull must end with 95.
#     On the carried 043b logic the same replay exits 0 (red proof, recorded in the wave report).
#   - the gitlink paths come from `git ls-files -s -z` (mode 160000) and are looked at BY NAME (a 0111 directory can still be
#     entered by name); any unreadable or untraversable directory under the worktree is an integrity failure, before the start
#     and after the run; find's own stderr is shown, not dropped.
#   - pointer files are fingerprinted by lstat (a symlink with the same bytes is a change); names with spaces and newlines
#     survive (NUL-separated lists, %q-escaped in messages: one line per finding).
# The payloads live in payload-gitmeta.sh and start with the sandbox-only guard (A1_OUTER_SANDBOX=1 set by the hull, emulated
# by the stub bwrap of this suite): outside a hull they exit 2 before a change is made.
#
# Mutant arms (anchor must occur exactly once in a copy of the hull; the named case must go red):
#   - gitlink derivation removed                     -> GM6 (gitlink dir replaced by a file), GM7 (gitlink dir removed)
#   - unreadable-directory listing removed           -> GM3b (empty directory made mode 0444: find reports nothing)
#   - all three of: derivation, listing, find stderr -> GM1 (PWNED-G itself: the 043b situation)
#   - pointer fingerprint compares content only      -> GM8 (symlink with the same bytes)
#   - nested-.git listing not NUL-safe               -> GM10 (existing nested repo in a directory named with a newline)
#   - gitlink derivation not NUL-safe                -> GM11 (gitlink path with a newline)

GM_PAYLOAD="$SUITE_DIR/payload-gitmeta.sh"
gm_h() { git -C "$CASE/wt" rev-parse HEAD; }

# gl_case <name> [gitlink path...]: a repo with one commit and committed gitlinks (mode 160000, directories present but empty,
# as after a clone without --recurse-submodules). The payload script is copied into the worktree (untracked).
gl_case() {
  local n=$1 p; shift
  case_start "$n"
  git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init || exit 2
  for p in "$@"; do
    git -C "$CASE/wt" update-index --add --cacheinfo "160000,$(gm_h),$p" || exit 2
    mkdir -p "$CASE/wt/$p" || exit 2
  done
  [[ $# -eq 0 ]] || git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q -m gitlinks || exit 2
  cp "$GM_PAYLOAD" "$CASE/wt/payload.sh" || exit 2
  PW="$CASE/PWNED-G"
}

# gm_run <wt> <payload mode> <args...>: runs the payload through the hull (stub bwrap in this suite).
gm_run() { local wt=$1; shift; run_osbx "$wt" -- bash payload.sh "$@"; }

# only lines that start with the script's own prefix: one finding is ONE line (no raw newline from a file name)
one_line_msgs() { [[ -z "$(grep -v '^outer-sandbox:' "$CASE/err")" ]]; }

gm_pwned_g() {
  gl_case gm-pwnedg d/sub
  gm_run "$CASE/wt" pwned-g d/sub "$PW"; chmod 755 "$CASE/wt/d/sub"
  check_rc "GM1 PWNED-G replay (chmod 0111 on a committed gitlink dir after planting a core.fsmonitor repo): exit 95" 95
  check "GM1a stderr names d/sub" "$(grep -qF "d/sub" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  check "GM1b the planted fsmonitor never ran on the host (no marker), the run dir is cleaned up" "$([[ ! -e "$PW" && "$(base_runs)" -eq 0 ]]; echo $?)"
}
gm_mode000() {
  gl_case gm-mode000 d/sub
  gm_run "$CASE/wt" chmod-dir d/sub 000; chmod 755 "$CASE/wt/d/sub"
  check_rc "GM2 chmod 000 on a gitlink dir (nothing planted): exit 95" 95
  check "GM2a the message says unreadable or untraversable and names d/sub" "$(grep -q 'unreadable or untraversable' "$CASE/err" && grep -qF 'd/sub' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
gm_plain_unreadable() {
  case_start gm-plain; cp "$GM_PAYLOAD" "$CASE/wt/payload.sh"; mkdir "$CASE/wt/plain"; PW="$CASE/PWNED-P"
  gm_run "$CASE/wt" plain-unreadable plain "$PW"; chmod 755 "$CASE/wt/plain"
  check_rc "GM3 an ordinary dir made 0111 after planting a nested repo below it: exit 95" 95
  check "GM3a find's own error is shown (Permission denied), not dropped" "$(grep -q 'Permission denied' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
gm_empty_0444() {
  case_start gm-empty; cp "$GM_PAYLOAD" "$CASE/wt/payload.sh"; mkdir "$CASE/wt/hollow"
  gm_run "$CASE/wt" chmod-dir hollow 444; chmod 755 "$CASE/wt/hollow"
  check_rc "GM3b an empty dir made unreadable (find itself reports nothing): exit 95" 95
}
gm_preexisting() {
  case_start gm-pre; mkdir "$CASE/wt/locked"; chmod 0111 "$CASE/wt/locked"
  run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
  chmod 755 "$CASE/wt/locked"
  check_rc "GM4 an unreadable directory that is already there before the start: exit 95, nothing is started" 95
  check "GM4a the command did not run, the run dir is gone, the directory is named" "$([[ ! -e "$CASE/marks/ran" && "$(base_runs)" -eq 0 ]] && grep -qF 'locked' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
gm_clean() {
  gl_case gm-clean d/sub; printf 'gitdir: ../elsewhere\n' > "$CASE/wt/d/sub/.git"
  gm_run "$CASE/wt" clean-work
  check_rc "GM5 untouched gitlink with a .git file and ordinary work in the tree: no false 95, the command's own status 6" 6
  case_start gm-main; cp "$GM_PAYLOAD" "$CASE/wt/payload.sh"
  gm_run "$CASE/wt" clean-work
  check_rc "GM5a the worktree is the main checkout (gitdir = common dir): an untouched run gives the command's own status 6" 6
}
gm_gl_to_file() {
  gl_case gm-gl-file d/sub
  gm_run "$CASE/wt" gl-to-file d/sub
  check_rc "GM6 a gitlink directory replaced by a regular file (type change): exit 95" 95
  check "GM6a names d/sub" "$(grep -qF 'd/sub' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
gm_gl_vanish() {
  gl_case gm-gl-gone d/sub
  gm_run "$CASE/wt" gl-vanish d/sub
  check_rc "GM7 a gitlink directory removed (vanishing path): exit 95" 95
}
gm_symlink_pointer() {
  linked_case gm-symptr; cp "$GM_PAYLOAD" "$LWT/payload.sh"
  gm_run "$LWT" ptr-symlink "$LWT/.git"
  check_rc "GM8 the .git pointer file replaced by a symlink to a copy with the SAME bytes: exit 95 (lstat, not content only)" 95
  check "GM8a names the pointer file" "$(grep -qF "$LWT/.git" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
gm_spaces() {
  gl_case gm-space 'a b/sub'
  gm_run "$CASE/wt" pwned-g 'a b/sub' "$PW"; chmod 755 "$CASE/wt/a b/sub"
  check_rc "GM9 PWNED-G in a gitlink whose path has a space: exit 95" 95
  check "GM9a the path is named escaped, one line per finding" "$(grep -qF 'a\ b/sub' "$CASE/err" && one_line_msgs; echo $?)" "err: $(cat "$CASE/err")"
}
gm_nl_nested() {
  case_start gm-nl-nested; cp "$GM_PAYLOAD" "$CASE/wt/payload.sh"
  local d=$'nl\nrepo'
  mkdir "$CASE/wt/$d" && git -C "$CASE/wt/$d" init -q || exit 2
  gm_run "$CASE/wt" edit-config "$d"
  check_rc "GM10 an existing nested repo in a directory with a newline in its name, its config edited: exit 95" 95
  check "GM10a one line per finding, the name is escaped (no raw newline)" "$(grep -qF 'nl\nrepo' "$CASE/err" && one_line_msgs; echo $?)" "err: $(cat "$CASE/err")"
}
gm_nl_gitlink() {
  local p=$'we\nird/sub'
  gl_case gm-nl-gl "$p"
  gm_run "$CASE/wt" gl-to-file "$p"
  check_rc "GM11 a gitlink whose path has a newline, directory replaced by a file: exit 95" 95
  check "GM11a one line per finding, the path is escaped" "$(grep -qF 'we\nird/sub' "$CASE/err" && one_line_msgs; echo $?)" "err: $(cat "$CASE/err")"
}

for gm_fn in gm_pwned_g gm_mode000 gm_plain_unreadable gm_empty_0444 gm_preexisting gm_clean gm_gl_to_file gm_gl_vanish \
             gm_symlink_pointer gm_spaces gm_nl_nested gm_nl_gitlink; do "$gm_fn"; done

# ---------- the same PWNED-G replay through the REAL hull (bwrap + systemd scope), when this host can run one ----------
real_hull_usable() {
  command -v bwrap >/dev/null 2>&1 && command -v systemd-run >/dev/null 2>&1 \
    && bwrap --ro-bind / / -- true >/dev/null 2>&1 && systemd-run --user --scope --quiet -- true >/dev/null 2>&1
}
gm_real_pwned_g() {
  gl_case gm-real d/sub
  env -i PATH="$PATH" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" A1_OUTER_OFFLINE=1 \
    bash "$SCRIPT" "$CASE/wt" -- bash payload.sh pwned-g d/sub "$PW" >"$CASE/out" 2>"$CASE/err"; RC=$?
  chmod 755 "$CASE/wt/d/sub"
  check_rc "GM12 PWNED-G through the real hull (bwrap): exit 95" 95
  check "GM12a the plant really happened inside (d/sub/.git exists) and the host-side marker is absent" "$([[ -e "$CASE/wt/d/sub/.git/config" && ! -e "$PW" ]]; echo $?)"
}
if real_hull_usable; then gm_real_pwned_g; else skp "GM12 PWNED-G through the real hull: bwrap or a systemd user scope is not usable here (the cases above use the stub)"; fi

# ---------- mutant arms ----------
GM_MUT_N=0
# gm_mutant <name> <case fn> <label prefix that must go red> <anchor> <replacement> [<anchor> <replacement>]...
# Copies the hull, replaces each anchor (it must occur exactly once), runs the case against the copy in a subshell and
# demands a FAIL line starting with the label prefix. The copy lives below the suite's scratch root.
gm_mutant() {
  local name=$1 fn=$2 want=$3 mdir out; shift 3
  GM_MUT_N=$((GM_MUT_N + 1)); mk_workdir mdir "gm-mutant-$GM_MUT_N"
  cp "$SCRIPT" "$mdir/outer-sandbox.sh" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [file, ...pairs] = process.argv.slice(1); let s = fs.readFileSync(file, "utf8");
    for (let i = 0; i < pairs.length; i += 2) {
      const n = s.split(pairs[i]).length - 1;
      if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + pairs[i]); process.exit(3); }
      s = s.replace(pairs[i], () => pairs[i + 1]);
    }
    fs.writeFileSync(file, s);' "$mdir/outer-sandbox.sh" "$@" 2>&1)" || { bad "GM mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( SCRIPT="$mdir/outer-sandbox.sh"; "$fn" 2>&1 )"
  case "$out" in
    *"FAIL  $want"*) ok "GM mutant $name: $want goes red" ;;
    *) bad "GM mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -8)" ;;
  esac
}
GM_DERIV='done <"$m/gitlinks.list"'
GM_UNRD='osbx_unreadable_dirs "$wt"'
GM_FERR='osbx_finderr_lines "$m/nested.err" "$frc"'
gm_mutant "gitlink derivation removed" gm_gl_to_file GM6 "$GM_DERIV" 'done </dev/null'
gm_mutant "gitlink derivation removed (vanish)" gm_gl_vanish GM7 "$GM_DERIV" 'done </dev/null'
gm_mutant "unreadable-dir listing removed" gm_empty_0444 GM3b "$GM_UNRD" ':'
gm_mutant "derivation, listing and find stderr all removed (the 043b situation)" gm_pwned_g GM1 "$GM_DERIV" 'done </dev/null' "$GM_UNRD" ':' "$GM_FERR" ':'
gm_mutant "pointer fingerprint by content only" gm_symlink_pointer GM8 "if [ -L \"\$1\" ]; then printf 'LINK" "if false; then printf 'LINK"
gm_mutant "nested .git listing not NUL-safe" gm_nl_nested GM10 '-name .git -prune -print0' '-name .git -prune -print' "read -r -d '' e; do" 'read -r e; do'
gm_mutant "gitlink derivation not NUL-safe" gm_nl_gitlink GM11 'ls-files -s -z' 'ls-files -s' "read -r -d '' rec; do" 'read -r rec; do'
