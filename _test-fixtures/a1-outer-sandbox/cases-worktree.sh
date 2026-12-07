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
rw_wt="$(argv_pos "$A" --bind "$LWT" "$LWT")"; rw_gd="$(argv_pos "$A" --bind "$LGD" "$LGD")"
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
int_case "X6c a rewrite to the same bytes is no change, but a failing command still reports 95 for a real change" commondir 'echo ../../../elsewhere > "$F"; exit 3'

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
