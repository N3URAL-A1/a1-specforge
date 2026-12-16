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

# A fake suite root (name + marker as tmp.sh writes them) inside the real, guarded suite root; deleted with it.
mk_workdir GUARD_W guard-w
GUARD_W="$(cd "$GUARD_W" && pwd -P)"
FAKE_ROOT="$GUARD_W/a1-fx-root.probe1"; mkdir -p "$FAKE_ROOT/home"
printf 'pid=1\nroot=%s\n' "$FAKE_ROOT" > "$FAKE_ROOT/.a1-fx-root"
GOOD_HOME="$FAKE_ROOT/home"; GOOD_STATE="$FAKE_ROOT/state"; GOOD_SOCK="$FAKE_ROOT/orch/tmux.sock"
G=(A1_FX_ROOT="$FAKE_ROOT" HOME="$GOOD_HOME" TMPDIR="$FAKE_ROOT" A1_OWNER_STATE_DIR="$GOOD_STATE")

guard_probe "accepts HOME, TMPDIR and state dir inside the suite root" 0 "" "${G[@]}"
guard_probe "accepts a tmux socket inside the suite root" 0 "" "${G[@]}" A1_OWNER_TMUX_SOCKET="$GOOD_SOCK"
guard_probe "tmux socket outside the suite root aborts" 2 tmux_socket_outside_sandbox "${G[@]}" A1_OWNER_TMUX_SOCKET="$GUARD_W/tmux.sock"
guard_probe "HOME equal to the passwd home aborts" 2 home_is_real_home "${G[@]}" HOME="$PASSWD_HOME"
guard_probe "HOME equal to the passwd home via a trailing slash aborts" 2 home_is_real_home "${G[@]}" HOME="$PASSWD_HOME/"
guard_probe "HOME outside the suite root aborts" 2 home_outside_sandbox "${G[@]}" HOME="$GUARD_W/other-home"
guard_probe "TMPDIR outside the suite root aborts" 2 tmpdir_outside_sandbox "${G[@]}" TMPDIR="$GUARD_W"
guard_probe "state dir outside the suite root aborts" 2 state_dir_outside_sandbox "${G[@]}" A1_OWNER_STATE_DIR="$GUARD_W/other-state"
guard_probe "state dir with .. escaping the suite root aborts" 2 state_dir_outside_sandbox "${G[@]}" A1_OWNER_STATE_DIR="$FAKE_ROOT/../escaped-state"
guard_probe "state dir equal to the suite root itself aborts" 2 state_dir_outside_sandbox "${G[@]}" A1_OWNER_STATE_DIR="$FAKE_ROOT"
guard_probe "state dir may be unset without --require-state" 0 "" "${G[@]}" A1_OWNER_STATE_DIR=
guard_probe "state dir unset aborts with --require-state" 2 state_dir_unset "${G[@]}" A1_OWNER_STATE_DIR= GUARD_ARGS=--require-state

# A symlink inside the root that points outside it must not launder the state dir.
ln -s "$GUARD_W" "$FAKE_ROOT/link-out"
guard_probe "state dir behind a symlink leaving the suite root aborts" 2 state_dir_outside_sandbox "${G[@]}" A1_OWNER_STATE_DIR="$FAKE_ROOT/link-out/owner-state"

# The suite root itself must be refused when unset or unsafe (fail closed).
guard_probe "suite root unset aborts" 2 suite_root_unset "${G[@]}" A1_FX_ROOT=
guard_probe "suite root equal to the passwd home aborts" 2 suite_root_unsafe "${G[@]}" A1_FX_ROOT="$PASSWD_HOME"
guard_probe "suite root that is an ancestor of the passwd home aborts" 2 suite_root_unsafe "${G[@]}" A1_FX_ROOT="$(dirname "$PASSWD_HOME")"
guard_probe "suite root '/' aborts" 2 suite_root_unsafe "${G[@]}" A1_FX_ROOT=/
guard_probe "suite root that is TMPDIR's parent aborts" 2 suite_root_unsafe "${G[@]}" A1_FX_ROOT="$GUARD_W" TMPDIR="$FAKE_ROOT"
guard_probe "suite root that does not exist aborts" 2 suite_root_unsafe "${G[@]}" A1_FX_ROOT="$GUARD_W/a1-fx-root.missing"
mkdir -p "$GUARD_W/a1-fx-root.nomarker/home"
guard_probe "suite root without the tmp.sh marker aborts" 2 suite_root_unsafe A1_FX_ROOT="$GUARD_W/a1-fx-root.nomarker" HOME="$GUARD_W/a1-fx-root.nomarker/home" TMPDIR="$GUARD_W/a1-fx-root.nomarker" A1_OWNER_STATE_DIR="$GUARD_W/a1-fx-root.nomarker/s"
mkdir -p "$GUARD_W/plainname/home"; printf 'pid=1\nroot=%s\n' "$GUARD_W/plainname" > "$GUARD_W/plainname/.a1-fx-root"
guard_probe "suite root not named like a tmp.sh root aborts" 2 suite_root_unsafe A1_FX_ROOT="$GUARD_W/plainname" HOME="$GUARD_W/plainname/home" TMPDIR="$GUARD_W/plainname" A1_OWNER_STATE_DIR="$GUARD_W/plainname/s"
mkdir -p "$GUARD_W/a1-fx-root.wrongmarker/home"; printf 'pid=1\nroot=/elsewhere\n' > "$GUARD_W/a1-fx-root.wrongmarker/.a1-fx-root"
guard_probe "suite root whose marker names another root aborts" 2 suite_root_unsafe A1_FX_ROOT="$GUARD_W/a1-fx-root.wrongmarker" HOME="$GUARD_W/a1-fx-root.wrongmarker/home" TMPDIR="$GUARD_W/a1-fx-root.wrongmarker" A1_OWNER_STATE_DIR="$GUARD_W/a1-fx-root.wrongmarker/s"

# The harness itself ran guarded: HOME is not the passwd home and everything lies below the root.
[[ "$HOME" != "$PASSWD_HOME" ]] && ok "guard: the suite HOME is not the passwd home" || bad "guard: the suite HOME is the passwd home"
owner_guard_check --require-state && ok "guard: the suite env passes its own guard" || bad "guard: the suite env fails its own guard"

# --- dispatch (owner-cli.cjs) -------------------------------------------------------------------------------
[[ "$(node -p "const c=require(process.argv[1]);c.SUBCOMMANDS.every((s)=>typeof c.HANDLERS[s]==='function')" "$REPO_ROOT/_shared/lib/owner-cli.cjs")" == "true" ]] \
  && ok "owner-cli: all 8 subcommands have a handler (no not_implemented left)" || bad "owner-cli: a subcommand has no handler"
owner_run withdraw
assert_rc "owner withdraw without a qid exits 2 (usage, no longer not_implemented)" 2 "$OWNER_RC" "$OWNER_OUT"
case "$OWNER_OUT" in *not_implemented*) bad "owner withdraw still answers not_implemented" ;; *) ok "owner withdraw does not answer not_implemented" ;; esac
owner_run bogus
assert_rc "owner with an unknown subcommand exits 2" 2 "$OWNER_RC" "$OWNER_OUT"
owner_run
assert_rc "owner without a subcommand exits 2" 2 "$OWNER_RC" "$OWNER_OUT"
if grep -q "require('child_process')\|require(\"child_process\")\|node:child_process" "$REPO_ROOT/_shared/lib/owner-cli.cjs"; then bad "owner-cli.cjs must not use child_process"; else ok "owner-cli.cjs has no child_process"; fi
[[ "$(node -p "require(process.argv[1]).SUBCOMMANDS.join(' ')" "$REPO_ROOT/_shared/lib/owner-cli.cjs")" == "ask answer pin verify status list remind withdraw show clear-gate" ]] \
  && ok "owner-cli registers the ten subcommands (spec 042 appends show, backlog 2 clear-gate)" || bad "owner-cli subcommand list differs"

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
