#!/usr/bin/env bash
# Cases for the git pointer files of a LINKED worktree (review fix, Samuel BLOCKER): the gitdir of a linked
# worktree is bound read-write, so sandboxed code could rewrite <gitdir>/commondir, <gitdir>/gitdir,
# <gitdir>/config.worktree or <wt>/.git (a plain file there) to point at a fake common dir with
# core.fsmonitor and run code OUTSIDE the sandbox at the next `git status`. The script binds these files
# read-only AFTER the rw binds (the later mount wins) and compares their hashes after the run (exit 95).
# Sourced by run-tests.sh.
#
# Red-making changes (each re-inserted into the script and proven red, see the wave report):
#   - drop the read-only overlays                           -> X1, X2
#   - put the overlays before the rw binds                  -> X1a
#   - drop the integrity comparison                         -> X3, X4, X5, X6
#   - exit another code than 95 / do not name the file      -> X3..X6
#   - bind a missing config.worktree anyway / create it     -> X2b

linked_case() { # linked_case <name>: a plain repo $CASE/wt with one commit and a linked worktree $LWT
  case_start "$1"
  git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init || exit 2
  git -C "$CASE/wt" worktree add -q "$CASE/lwt" -b lb || exit 2
  LWT="$CASE/lwt"
  LGD="$(git -C "$LWT" rev-parse --absolute-git-dir)"
  LCOMMON="$CASE/wt/.git"
}

linked_case x-argv
run_osbx "$LWT" -- true
A="$CASE/log/bwrap.main.argv"
check_rc "X0 run in a linked worktree" 0
rw_wt="$(argv_pos "$A" --bind "$LWT" "$LWT")"; rw_gd="$(argv_pos "$A" --ro-bind "$LGD" "$LGD")"
check "X0a the WHOLE per-worktree gitdir is bound read-only (index and all), never read-write" "$([[ -n "$rw_gd" ]] && ! argv_seq "$A" --bind "$LGD" "$LGD"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
check "X1 <wt>/.git (a file in a linked worktree) is overlaid read-only" "$(argv_seq "$A" --ro-bind "$LWT/.git" "$LWT/.git"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
check "X1a the overlays come after the rw binds of the worktree and its gitdir" "$(
  ok_=0; for f in "$LWT/.git" "$LGD/commondir" "$LGD/gitdir"; do
    p="$(last_argv_pos "$A" --ro-bind "$f" "$f")"; [[ -n "$p" && -n "$rw_wt" && -n "$rw_gd" && "$p" -gt "$rw_wt" && "$p" -gt "$rw_gd" ]] || ok_=1; done; echo $ok_)" "rw_wt=$rw_wt rw_gd=$rw_gd"
check "X2 commondir and gitdir of the linked gitdir are overlaid read-only" "$(argv_seq "$A" --ro-bind "$LGD/commondir" "$LGD/commondir" && argv_seq "$A" --ro-bind "$LGD/gitdir" "$LGD/gitdir"; echo $?)"
check "X2a config.worktree absent: not bound" "$(! grep -q 'config.worktree' "$A"; echo $?)"
check "X2b config.worktree absent: not created by the script" "$([[ ! -e "$LGD/config.worktree" ]]; echo $?)"
linked_case x-argv-cw
: > "$LGD/config.worktree"
run_osbx "$LWT" -- true
check "X2c config.worktree present: overlaid read-only" "$(argv_seq "$CASE/log/bwrap.main.argv" --ro-bind "$LGD/config.worktree" "$LGD/config.worktree"; echo $?)"

# payloads that change a protected file: exit 95, the file is named on stderr
int_case() { # int_case <label> <relative file under LWT or LGD> <shell snippet using $F>
  local label=$1 which=$2 snippet=$3 f
  linked_case x-int
  case "$which" in wt) f="$LWT/.git";; *) f="$LGD/$which";; esac
  [[ "$which" == config.worktree && "${4:-}" == present ]] && : > "$f"
  run_osbx "$LWT" -- bash -c "F=\"\$1\"; $snippet" _ "$f"
  check_rc "$label: a changed protected file ends with exit 95" 95
  check "$label b: stderr names the file" "$(grep -qF "$f" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  check "$label c: the run dir is still cleaned up" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)"
}
int_case "X3 commondir rewritten" commondir 'echo ../../../elsewhere > "$F"'
int_case "X4 <wt>/.git rewritten" wt 'echo "gitdir: /tmp/fake" > "$F"'
int_case "X5 gitdir file rewritten" gitdir 'echo /tmp/fake/.git > "$F"'
int_case "X6 config.worktree created (was absent)" config.worktree 'echo "[core]" > "$F"'
int_case "X6b config.worktree present, modified" config.worktree 'echo "[core]" >> "$F"' present
int_case "X6c a real change plus a failing command still ends with 95 (integrity wins over the command status)" commondir 'echo ../../../elsewhere > "$F"; exit 3'

linked_case x-legit
run_osbx "$LWT" -- bash -c 'echo x > "$1/HEAD.tmp"; rm -f "$1/HEAD.tmp"; cat "$2" > /dev/null; cat "$1/commondir" > /dev/null; exit 4' _ "$LGD" "$LWT/.git"
check_rc "X7 reading the pointer files and writing other gitdir files is fine: the command's own status" 4

# plain repo: unchanged behaviour
case_start x-plain
run_osbx "$CASE/wt" -- true
A="$CASE/log/bwrap.main.argv"
check "X8 plain repo: no pointer-file overlays" "$(! grep -Eq 'commondir|config.worktree|/gitdir$' "$A"; echo $?)"
check "X8a plain repo: the common .git is still ro-bound as before" "$(argv_seq "$A" --ro-bind "$CASE/wt/.git" "$CASE/wt/.git"; echo $?)"
case_start x-plain2
run_osbx "$CASE/wt" -- bash -c 'echo y > "$1/index.tmp"; rm -f "$1/index.tmp"' _ "$CASE/wt/.git"
check_rc "X8b plain repo: no integrity check fires" 0

# ---------- round 2 (Samuel BLOCKER): gitlinks and nested .git entries, same-bytes rewrite, dangling symlinks ----------
# Red-making changes: gitdir bound rw -> X0a; drop the nested-entry comparison -> N-cases; fp1 without lstat -> X10, X10b.
linked_case x-same
run_osbx "$LWT" -- bash -c 'f="$1/commondir"; cat "$f" > "$f.tmp"; cat "$f.tmp" > "$f"; rm -f "$f.tmp"; exit 3' _ "$LGD"
check_rc "X6d a rewrite of a protected file to the SAME bytes is no change: the command's own status 3, no 95" 3

linked_case x-dangling
run_osbx "$LWT" -- bash -c 'ln -s /nowhere "$1/config.worktree"' _ "$LGD"
check_rc "X10 a dangling symlink created where config.worktree was absent is a change (not hashed as ABSENT): exit 95" 95
check "X10a stderr names it" "$(grep -qF "$LGD/config.worktree" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
linked_case x-dangling2
: > "$LGD/config.worktree"
run_osbx "$LWT" -- bash -c 'rm -f "$1/config.worktree"; ln -s /nowhere "$1/config.worktree"' _ "$LGD"
# X10b: the fingerprint is taken by lstat. A content hash would follow the (dangling) link, fail and read like an absent
# file; the file existed before, so "LINK /nowhere" against its hash is a change.
check_rc "X10b a file replaced by a dangling symlink is a change: exit 95" 95

# nested repositories: a gitlink in the index plus a nested repo with core.fsmonitor, or an existing submodule's .git swapped
nested_case() { # nested_case <name>: linked worktree; $H = a commit id; PW = the file the planted fsmonitor would create
  linked_case "$1"
  H="$(git -C "$LWT" rev-parse HEAD)"; PW="$CASE/PWNED"
}
evil_cfg() { printf '[core]\n\tfsmonitor = touch %s; false\n' "$PW"; }
nested_case n-gitlink
run_osbx "$LWT" -- bash -c 'git update-index --add --cacheinfo "160000,$1,evil" && mkdir evil && git -C evil init -q && printf "[core]\n\tfsmonitor = touch %s; false\n" "$2" >> evil/.git/config' _ "$H" "$PW"
check_rc "N1 a gitlink added to the index plus a nested repo with core.fsmonitor: exit 95" 95
check "N1a stderr names the gitlink and the nested .git entry" "$(grep -q 'evil' "$CASE/err" && grep -qF "$LWT/evil/.git" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
# N1b: the hull's own host-side git calls are `git ls-files` with core.fsmonitor emptied and a find over the tree; it never
# runs `git status` over the planted repo, which it only fingerprints. The marker that the planted core.fsmonitor would create
# must therefore be absent after the run.
check "N1b nothing of the planted repo ran on the host (the hull fingerprints the planted repo, it never runs git status in it)" "$([[ ! -e "$PW" ]]; echo $?)"

nested_case n-nested
run_osbx "$LWT" -- bash -c 'mkdir evil && git -C evil init -q && printf "[core]\n\tfsmonitor = touch %s; false\n" "$1" >> evil/.git/config' _ "$PW"
check_rc "N2 a new nested .git entry anywhere below the worktree (no gitlink): exit 95" 95
check "N2a names the entry" "$(grep -qF "$LWT/evil/.git" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"

nested_case n-swap
git -C "$LWT" update-index --add --cacheinfo "160000,$H,sub"; mkdir "$LWT/sub"; echo "gitdir: ../elsewhere" > "$LWT/sub/.git"
run_osbx "$LWT" -- bash -c 'rm -f sub/.git && mkdir sub/.git && printf "[core]\n\tfsmonitor = touch %s; false\n" "$1" > sub/.git/config' _ "$PW"
check_rc "N3 variant (a): an existing submodule's .git FILE replaced by a dir holding core.fsmonitor: exit 95" 95
check "N3a names sub/.git, nothing ran" "$(grep -qF "$LWT/sub/.git" "$CASE/err" && [[ ! -e "$PW" ]]; echo $?)" "err: $(cat "$CASE/err")"

nested_case n-same
git -C "$LWT" update-index --add --cacheinfo "160000,$H,sub"; mkdir "$LWT/sub"; echo "gitdir: ../elsewhere" > "$LWT/sub/.git"
run_osbx "$LWT" -- bash -c 'echo work > sub/file; echo more >> file.txt; exit 6'
check_rc "N4 an untouched submodule .git and ordinary file changes: no 95, the command's status 6" 6
nested_case n-removed
git -C "$LWT" update-index --add --cacheinfo "160000,$H,sub"; mkdir "$LWT/sub"; echo "gitdir: ../elsewhere" > "$LWT/sub/.git"
run_osbx "$LWT" -- bash -c 'rm -f sub/.git'
check_rc "N5 an existing nested .git entry removed is a change as well: exit 95" 95

# a plain (non-linked) repo gets the same nested check
case_start n-plain
H="$(git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init && git -C "$CASE/wt" rev-parse HEAD)"
run_osbx "$CASE/wt" -- bash -c 'mkdir evil && git -C evil init -q'
check_rc "N6 plain repo: a new nested .git entry is caught too: exit 95" 95

# the startup probe of env --default-signal
case_start envprobe
OSBX_PATH="$STUBS/envstub:$STUBS:$TOOLS"
OSBX_ENV=("STUB_ENV_NO_DEFAULT_SIGNAL=1")
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "N7 an env without --default-signal (old coreutils): exit 99" 99
check "N7a nothing ran, no base dir, no run dir" "$(nothing_started && [[ ! -e "$CASE/base" ]] && grep -q 'default-signal' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"

# /var/tmp not hidden (tmpfs skipped, e.g. a symlink): a HOME below /var/tmp must then be hidden after all
case_start vt-skip
case "$CASE/" in
  /var/tmp/*)
    mkdir -p "$CASE/fakehome"
    # the real /var/tmp is visible in this case and holds sockets of the host: the socket scan (cases-hardening.sh SS) is switched off here
    env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" STUB_PASSWD_HOME="$CASE/fakehome" \
      bash -c '. "$1"; osbx_tmpfs_vartmp() { return 1; }; osbx_sock_mask() { return 0; }; shift; osbx_main "$@"; exit $?' _ "$SCRIPT" "$CASE/wt" -- true >"$CASE/out" 2>"$CASE/err"; RC=$?
    A="$CASE/log/bwrap.main.argv"
    check "N8 without the /var/tmp tmpfs a passwd HOME below /var/tmp is hidden by its own tmpfs" "$(! grep -qx -- '/var/tmp' "$A" && argv_seq "$A" --tmpfs "$CASE/fakehome"; echo $?)" "rc=$RC argv: $(tr '\n' ' ' < "$A")"
    ;;
  *) skp "N8 /var/tmp symlink case: this suite's scratch dir is not below /var/tmp";;
esac
