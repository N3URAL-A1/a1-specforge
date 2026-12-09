# Cases: sandbox guard (FR-021), owner dispatch (wave 1), fake orchestrator helper (FR-004). Sourced by run-tests.sh.
# Every guard probe runs in a child bash with an explicit env; nothing here deletes a path (the suite root trap does).

GUARD_SH="$SUITE/lib/guard.sh"
PASSWD_HOME="$(node -p 'require("os").userInfo().homedir')"

# guard_probe <name> <expected-rc> <expected-reason|""> [VAR=value ...] — runs owner_guard_check [--require-state] in a child.
guard_probe() {
  local name="$1" want_rc="$2" want_reason="$3" out rc; shift 3
  out="$(env "$@" bash -c '. "$0"; owner_guard_check ${GUARD_ARGS:-}' "$GUARD_SH" 2>&1)"; rc=$?
  assert_rc "guard: $name" "$want_rc" "$rc" "$out"
  [[ -z "$want_reason" ]] || assert_contains "guard: $name names $want_reason" "$out" "guard: $want_reason"
}

mk_workdir GUARD_W guard-w
GOOD_HOME="$GUARD_W/home"; mkdir -p "$GOOD_HOME"
GOOD_STATE="$GUARD_W/state"

guard_probe "accepts HOME, TMPDIR and state dir inside the sandbox" 0 "" HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$GOOD_STATE"
guard_probe "HOME equal to the passwd home aborts" 2 home_is_real_home HOME="$PASSWD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$GOOD_STATE"
guard_probe "HOME equal to the passwd home via a trailing slash aborts" 2 home_is_real_home HOME="$PASSWD_HOME/" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$GOOD_STATE"
guard_probe "HOME outside the sandbox aborts" 2 home_outside_sandbox HOME="/var/tmp/ai-harness-not-the-root" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$GOOD_STATE"
guard_probe "TMPDIR outside the sandbox aborts" 2 tmpdir_outside_sandbox HOME="$GOOD_HOME" TMPDIR="/var/tmp" A1_OWNER_STATE_DIR="$GOOD_STATE"
guard_probe "state dir outside the sandbox aborts" 2 state_dir_outside_sandbox HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="/var/tmp/other-owner-state"
guard_probe "state dir with .. escaping the sandbox aborts" 2 state_dir_outside_sandbox HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$A1_OWNER_SANDBOX_ROOT/../escaped-owner-state"
guard_probe "state dir equal to the sandbox root itself aborts" 2 state_dir_outside_sandbox HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$A1_OWNER_SANDBOX_ROOT"
guard_probe "state dir without --require-state may be unset" 0 "" HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR=
guard_probe "state dir unset aborts with --require-state" 2 state_dir_unset HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR= GUARD_ARGS=--require-state

# A symlink inside the sandbox that points outside it must not launder the state dir.
ln -s /var/tmp "$GUARD_W/link-out"
guard_probe "state dir behind a symlink leaving the sandbox aborts" 2 state_dir_outside_sandbox HOME="$GOOD_HOME" TMPDIR="$GUARD_W" A1_OWNER_STATE_DIR="$GUARD_W/link-out/owner-state"

# The sandbox root is a constant: an env var of that name must not move it.
out="$(env A1_OWNER_SANDBOX_ROOT=/var/tmp HOME="$GOOD_HOME" TMPDIR="/var/tmp" A1_OWNER_STATE_DIR=/var/tmp/x bash -c '. "$0"; owner_guard_check' "$GUARD_SH" 2>&1)"; rc=$?
assert_rc "guard: the sandbox root cannot be moved by an environment variable" 2 "$rc" "$out"

# The harness itself ran guarded: HOME is not the passwd home and everything lies below the root.
[[ "$HOME" != "$PASSWD_HOME" ]] && ok "guard: the suite HOME is not the passwd home" || bad "guard: the suite HOME is the passwd home"
owner_guard_check --require-state && ok "guard: the suite env passes its own guard" || bad "guard: the suite env fails its own guard"

# --- dispatch (owner-cli.cjs) -------------------------------------------------------------------------------
for sub in ask answer pin verify status list remind withdraw; do
  owner_run "$sub"
  assert_rc "owner $sub (unimplemented) exits 2" 2 "$OWNER_RC" "$OWNER_OUT"
  assert_contains "owner $sub names not_implemented" "$OWNER_OUT" "not_implemented"
done
owner_run bogus
assert_rc "owner with an unknown subcommand exits 2" 2 "$OWNER_RC" "$OWNER_OUT"
owner_run
assert_rc "owner without a subcommand exits 2" 2 "$OWNER_RC" "$OWNER_OUT"
if grep -q "require('child_process')\|require(\"child_process\")\|node:child_process" "$REPO_ROOT/_shared/lib/owner-cli.cjs"; then bad "owner-cli.cjs must not use child_process"; else ok "owner-cli.cjs has no child_process"; fi
[[ "$(node -p "require(process.argv[1]).SUBCOMMANDS.join(' ')" "$REPO_ROOT/_shared/lib/owner-cli.cjs")" == "ask answer pin verify status list remind withdraw" ]] \
  && ok "owner-cli registers the eight subcommands" || bad "owner-cli subcommand list differs"

# Test mode is a property of the tree copy: the live module exports no TEST_MODE, the copy does.
[[ "$(node -p "require(process.argv[1]).TEST_MODE === undefined" "$REPO_ROOT/_shared/lib/xprov-owner-home.cjs")" == "true" ]] \
  && ok "live xprov-owner-home exports no TEST_MODE" || bad "live xprov-owner-home exports TEST_MODE"
[[ "$(env A1_OWNER_TEST_MODE=1 TEST_MODE=1 NODE_ENV=test node -p "require(process.argv[1]).TEST_MODE === undefined" "$REPO_ROOT/_shared/lib/xprov-owner-home.cjs")" == "true" ]] \
  && ok "no environment variable switches the live module into test mode" || bad "an environment variable switched test mode on"

# --- fake orchestrator --------------------------------------------------------------------------------------
. "$SUITE/lib/fake-orchestrator.sh"
orch_probe() { # prints "<session-exists> <pane command>" for tmux session =orchestrator on the private socket
  local cmd; cmd="$(env -u TMUX tmux -S "$A1_OWNER_TMUX_SOCKET" list-panes -t '=orchestrator' -F '#{pane_current_command}' 2>/dev/null)" || { echo "absent"; return; }
  echo "present $cmd"
}
owner_fake_orch_start; rc=$?
assert_rc "fake orchestrator starts" 0 "$rc"
SOCK_BEFORE_STOP="$A1_OWNER_TMUX_SOCKET"
[[ "$SOCK_BEFORE_STOP" == "$A1_FX_ROOT"/* ]] && ok "fake orchestrator socket lies below the suite root" || bad "socket outside the suite root: $SOCK_BEFORE_STOP"
[[ "$(orch_probe)" == "present claude" ]] && ok "fake orchestrator: session =orchestrator, pane command claude" || bad "fake orchestrator probe: $(orch_probe)"
env -u TMUX tmux -S "$SOCK_BEFORE_STOP" has-session -t '=orchestrator' 2>/dev/null && ok "fake orchestrator: exact-match session lookup works" || bad "exact session lookup failed"
owner_fake_orch_stop
env -u TMUX tmux -S "$SOCK_BEFORE_STOP" list-sessions >/dev/null 2>&1 && bad "private server still answers after stop" || ok "fake orchestrator: private server gone after stop"
owner_fake_orch_stop; assert_rc "fake orchestrator stop is idempotent" 0 "$?"

owner_fake_orch_start orchestrator othercmd
A1_OWNER_TMUX_SOCKET_SAVED="$A1_OWNER_TMUX_SOCKET"
[[ "$(orch_probe)" == "present othercmd" ]] && ok "fake orchestrator: wrong pane command variant" || bad "wrong-command variant: $(orch_probe)"
owner_fake_orch_stop
owner_fake_orch_start other claude
[[ "$(orch_probe)" == "absent" ]] && ok "fake orchestrator: wrong session name variant" || bad "wrong-session variant: $(orch_probe)"
owner_fake_orch_stop

# stop refuses a socket outside the suite root and does not touch the user's tmux.
A1_OWNER_TMUX_SOCKET="/var/tmp/not-below-root/tmux.sock" owner_fake_orch_stop 2>/dev/null; rc=$?
assert_rc "fake orchestrator stop refuses a foreign socket" 2 "$rc"
unset A1_OWNER_TMUX_SOCKET
