#!/usr/bin/env bash
# Cases for the two options the 043 runner needs (spec 043 Wave 5, FR-015): `--config-repo <dir>` runs a PLAIN directory (a runner snapshot, no
# git state) with the config read from a git work tree, and `--rw-path <dir>` binds a runner-provided scratch dir (the report file of a command)
# writable. Sourced by run-tests.sh after cases-helper.sh (uses case_start, run_osbx, px_commit, px_json, rh_case, rh_run, gm_mutant, check,
# check_rc, argv_seq, nothing_started, mark_ran). The stub layer checks the argv and the refusals, the real layer runs a real bwrap.
#
# Mutant arms (a hull copy with one change; the named label must go red):
#   .git entry of the plain dir accepted                -> PL5a          plain mode takes the git state from the plain dir -> PL1
#   nested-.git integrity check not skipped in plain    -> PL3           --rw-path bound read-only                         -> PLR2
#   --rw-path owner check removed                       -> RW3b          --rw-path group/world-writable check removed      -> RW3c

# pl_case <name>: config repo $CASE/wt (main, committed config naming no prefix), plain dir $CASE/snap, rw dir $CASE/rw (mode 700)
pl_case() {
  case_start "$1"
  px_commit '{"outer_sandbox":{}}'
  mkdir -m 755 "$CASE/snap" && mkdir -m 700 "$CASE/rw" || exit 2
  PL_SNAP="$(cd "$CASE/snap" && pwd -P)"; PL_RW="$(cd "$CASE/rw" && pwd -P)"
}

pl_stub() {
  pl_case pl-1
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" -- touch "$CASE/marks/ran"
  local A="$CASE/log/bwrap.main.argv" common; common="$(git -C "$CASE/wt" rev-parse --git-common-dir)"; common="$(cd "$CASE/wt" && realpath -- "$common")"
  check_rc "PL1 a plain directory with --config-repo: runs" 0
  check "PL1b the command ran, the plain dir is bound writable, chdir is the plain dir" "$(mark_ran && argv_seq "$A" --bind "$PL_SNAP" "$PL_SNAP" && argv_seq "$A" --chdir "$PL_SNAP"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
  check "PL2 no git bind: neither the common dir nor the git dir of the config repo is bound, no pointer-file overlay" "$(! grep -qF -- "$common" "$A"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
  check "PL2b the network is still off (--unshare-net) and the stub sees the usual caps" "$(argv_seq "$A" --unshare-net; echo $?)"
  pl_case pl-3
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" -- bash -c 'mkdir -p n/.git && : > n/.git/config'
  check_rc "PL3 a payload that plants a nested .git in the plain dir: exit 0 (no git state to protect, no exit 95)" 0
  pl_case pl-4
  mkdir -p "$PL_SNAP/.a1" && printf '{"outer_sandbox":{"network":"on"}}\n' > "$PL_SNAP/.a1/verify.json"
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" -- true
  check "PL4 the plain dir's own .a1/verify.json (network on) is ignored: the config comes from the repo (network off)" "$(argv_seq "$CASE/log/bwrap.main.argv" --unshare-net && ! grep -q WARNING "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  pl_case pl-4b
  px_commit '{"outer_sandbox":{"network":"on"}}'
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" --config-ref "$(git -C "$CASE/wt" rev-parse HEAD)" -- true
  check "PL4b network \"on\" committed in the config repo at --config-ref: honoured for the plain dir (no --unshare-net, one WARNING)" "$(! argv_seq "$CASE/log/bwrap.main.argv" --unshare-net && [[ "$(grep -c WARNING "$CASE/err")" -eq 1 ]]; echo $?)" "err: $(cat "$CASE/err")"
}
pl_stub

pl_refused() { # pl_refused <label> <reason fragment> <hull args...>
  local label=$1 why=$2; shift 2
  run_osbx "$@" -- touch "$CASE/marks/ran"
  check_rc "$label: refused with exit 97" 97
  check "$label: nothing started, no run dir, stderr names the reason" "$(nothing_started && grep -Eqi -- "$why" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
pl_refusals() {
  pl_case pl-5; mkdir "$PL_SNAP/.git"
  pl_refused "PL5a the plain dir holds a .git entry (a work tree must not run in this mode)" '\.git entry' "$PL_SNAP" --config-repo "$CASE/wt"
  pl_case pl-5b; git init -q "$CASE/other"; pl_refused "PL5b --config-repo names a directory that is not the top of a git work tree" 'top level' "$PL_SNAP" --config-repo "$CASE/snap"
  pl_case pl-5c; pl_refused "PL5c --config-repo names a missing directory" 'not a directory' "$PL_SNAP" --config-repo "$CASE/missing"
  pl_case pl-5d; run_osbx "$PL_SNAP" --config-repo -- true; check_rc "PL5d --config-repo without a value: usage error 97" 97
  pl_case pl-5e; ln -s "$CASE/wt/.git" "$PL_SNAP/.git" 2>/dev/null
  pl_refused "PL5e a .git symlink in the plain dir counts as a .git entry" '\.git entry' "$PL_SNAP" --config-repo "$CASE/wt"
}
pl_refusals

rw_stub() {
  pl_case rw-1
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$PL_RW" -- true
  local A="$CASE/log/bwrap.main.argv" tp wp rp
  check_rc "RW1 --rw-path <dir>: runs" 0
  rp="$(argv_pos "$A" --bind "$PL_RW" "$PL_RW")"; tp="$(argv_pos "$A" --tmpfs /var/tmp)"; wp="$(argv_pos "$A" --bind "$PL_SNAP" "$PL_SNAP")"
  check "RW1a the directory is bound read-write, AFTER the tmpfs and the plain dir bind (the later mount wins)" "$([[ -n "$rp" && -n "$wp" && "$rp" -gt "$wp" && ( -z "$tp" || "$rp" -gt "$tp" ) ]] && ! argv_seq "$A" --ro-bind "$PL_RW" "$PL_RW"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
  mkdir -m 700 "$CASE/rw2"
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$PL_RW" --rw-path "$CASE/rw2" -- true
  check "RW1b repeatable: both directories bound read-write" "$(argv_seq "$CASE/log/bwrap.main.argv" --bind "$CASE/rw2" "$CASE/rw2" && argv_seq "$CASE/log/bwrap.main.argv" --bind "$PL_RW" "$PL_RW"; echo $?)"
}
rw_stub

rw_refusals() {
  pl_case rw-2; ln -s "$CASE/rw" "$CASE/rw-link"; mkdir -m 770 "$CASE/rw-g"; mkdir -m 757 "$CASE/rw-w"
  pl_refused "RW2a a relative path" 'absolute' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path rel/dir
  pl_refused "RW2b a missing directory" 'existing directory' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$CASE/missing"
  pl_refused "RW2c a symlink (not canonical)" 'canonical' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$CASE/rw-link"
  pl_refused "RW2d the root" 'root' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path /
  pl_refused "RW3a a system directory" 'protected path' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path /usr
  OSBX_ENV=("STUB_FOREIGN_PATH=$PL_RW")
  pl_refused "RW3b a directory of another user (the stat stub reports uid 99999)" 'another owner' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$PL_RW"
  OSBX_ENV=()
  pl_refused "RW3c a group-writable directory (770)" 'group or world writable' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$CASE/rw-g"
  pl_refused "RW3d a world-writable directory (757)" 'group or world writable' "$PL_SNAP" --config-repo "$CASE/wt" --rw-path "$CASE/rw-w"
  run_osbx "$PL_SNAP" --config-repo "$CASE/wt" --rw-path -- true; check_rc "RW4 --rw-path without a value: usage error 97" 97
}
rw_refusals

# the real hull: a plain dir, a real bwrap, a real report-style scratch dir
pl_real() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PLR plain directory and --rw-path through a real bwrap"; return 0; fi
  rh_case plr; local g=(git -C "$CASE/wt" -c user.name=t -c user.email=t@t)
  mkdir -m 755 "$CASE/snap" "$CASE/pfx" && mkdir -m 700 "$CASE/rw" "$CASE/pfx/ai-server" || exit 2
  px_commit "$(px_json "$CASE/pfx/ai-server")"
  cp "$SUITE_DIR/payload-plain.sh" "$CASE/snap/payload.sh" || exit 2
  rh_run "$CASE/snap" --config-repo "$CASE/wt" --rw-path "$CASE/rw" -- bash payload.sh "$CASE/snap" "$CASE/rw" "$CASE/wt"
  local O="$CASE/out"
  check_rc "PLR0 the real hull on a plain directory (a snapshot, no .git), config from the repo" 0
  check "PLR1 the plain dir is writable inside, a nested .git is accepted, the run ends with the payload's status (no exit 95)" "$(grep -qx 'OK write-snapshot' "$O" && grep -qx 'OK nested-git' "$O"; echo $?)" "out: $(head -c 400 "$O") err: $(head -c 300 "$CASE/err")"
  check "PLR2 the --rw-path dir is writable inside and the file shows on the host; a write into the config repo is blocked" "$(grep -qx 'OK write-rw' "$O" && [[ -e "$CASE/rw/report" ]] && grep -qx 'BLOCKED write-closed' "$O"; echo $?)" "out: $(head -c 400 "$O")"
  check "PLR2b nothing but the bound dir reaches the host: the write beside it (the sandbox's own tmpfs) is not on the host" "$([[ ! -e "$CASE/beside" && ! -e "$CASE/wt/probe" ]]; echo $?)"
  check "PLR3 the tmp prefix of the config repo applies to the plain dir: TMPDIR is below it" "$([[ "$(sed -n 's/^TMPDIR //p' "$O")" == "$CASE/pfx/ai-server/a1-outer-"* ]]; echo $?)" "out: $(head -c 400 "$O")"
  check "PLR4 after the run the per-run prefix dir is gone and the run dir below the base is gone" "$([[ "$(ls -A "$CASE/pfx/ai-server" | wc -l | tr -d ' ')" = 0 && "$(base_runs)" -eq 0 ]]; echo $?)"
}
pl_real

gm_mutant ".git entry of the plain dir accepted" pl_refusals PL5a '[ ! -e "$wt/.git" ] && [ ! -L "$wt/.git" ] ||' 'true ||'
gm_mutant "plain mode takes the git state from the plain dir" pl_stub PL1 'gwt=$(realpath -- "$OSBX_CONFIG_REPO" 2>/dev/null);' 'gwt=$wt;'
gm_mutant "nested-.git check not skipped in plain mode" pl_stub PL3 'if [ "$plain" = 0 ]; then   # a plain directory has no git state' 'if true; then   # a plain directory has no git state'
gm_mutant "--rw-path owner check removed" rw_refusals RW3b 'osbx_owned "$1" || { osbx_err "--rw-path' 'true || { osbx_err "--rw-path'
gm_mutant "--rw-path group/world-writable check removed" rw_refusals RW3c 'if osbx_gw_writable "$1"; then osbx_err "--rw-path' 'if false; then osbx_err "--rw-path'
if [[ "$RH_MODE" != none ]]; then
  gm_mutant "--rw-path bound read-only" pl_real PLR2 'bw+=(--bind "$rp" "$rp"); done   # a runner-provided scratch dir' 'bw+=(--ro-bind "$rp" "$rp"); done   # a runner-provided scratch dir'
fi
