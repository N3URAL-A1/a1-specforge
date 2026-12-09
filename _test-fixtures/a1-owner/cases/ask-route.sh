#!/usr/bin/env bash
# a1-owner case: ask route (spec 040 wave 2: FR-004, SC-004). Private tmux socket only (lib/fake-orchestrator.sh).
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/ask-case-lib.sh" || exit 2
ask_case_begin
. "$SUITE_DIR/lib/fake-orchestrator.sh"
LIB="$TREE/_shared/lib"
ARGS=(ask --question "Run the migration now?" --option yes --option no --recommended no)

# route_case <name> <expected-rc> <expected-route> [env assignments...] — runs ask with fresh state, asserts rc, route and 0 files.
route_case() {
  local name="$1" rc="$2" route="$3"; shift 3
  ask_scene route; ask_pin
  local t0 t1 out
  t0=$(date +%s%N)
  out="$(env "$@" node "$OWNER_TOOLS" owner "${ARGS[@]}" 2>"$ASK_STATE.err")"; local got=$?
  t1=$(date +%s%N)
  assert_rc "$name" "$rc" "$got" "$out"
  case "$out" in *"route=$route"*) ok "$name: prints route=$route" ;; *) bad "$name: no route=$route in: $out" ;; esac
  if [[ "$route" == dialog ]]; then
    case "$out" in *"route=oskar"*|*"[owner-question:"*) bad "$name: dialog route printed an oskar block" ;; *) ok "$name: no marker, no route=oskar" ;; esac
    [[ "$(ask_files)" -eq 0 ]] && ok "$name: no file written" || bad "$name: wrote $(ask_files) files"
  else
    [[ "$(ask_files)" -ge 1 ]] && ok "$name: record written" || bad "$name: no record written"
  fi
  ROUTE_MS=$(( (t1 - t0) / 1000000 ))
}

# 1. aiserver + session + claude pane -> oskar
owner_fake_orch_start orchestrator claude || bad "route: fake orchestrator (claude) did not start"
route_case "aiserver with orchestrator running claude" 0 oskar A1_HOST_ID=aiserver
# 2. other host ids -> dialog, and the probe is not even needed
route_case "host id mac with a running orchestrator" 3 dialog A1_HOST_ID=mac
route_case "host id unset" 3 dialog -u A1_HOST_ID
route_case "host id AISERVER (case differs)" 3 dialog A1_HOST_ID=AISERVER
route_case "host id aiserver2" 3 dialog A1_HOST_ID=aiserver2
route_case "host id empty" 3 dialog A1_HOST_ID=
owner_fake_orch_stop

# 3. no session at all (server running, other session name only): has-session fails
owner_fake_orch_start other-session claude || bad "route: fake orchestrator (other name) did not start"
route_case "aiserver, tmux up but no session named orchestrator" 3 dialog A1_HOST_ID=aiserver
owner_fake_orch_stop

# 4. session name that merely starts with orchestrator: the = prefix means exact match
owner_fake_orch_start orchestrator-old claude || bad "route: fake orchestrator (prefix name) did not start"
route_case "aiserver, session orchestrator-old only (exact match required)" 3 dialog A1_HOST_ID=aiserver
owner_fake_orch_stop

# 5. session exists but its pane runs sleep under its own name (claude exited)
owner_fake_orch_start orchestrator sleep || bad "route: fake orchestrator (sleep) did not start"
route_case "session orchestrator whose pane runs sleep" 3 dialog A1_HOST_ID=aiserver
owner_fake_orch_stop

# 6. no tmux server at all: the socket exists nowhere
ask_scene noserver
NOSOCK="$(dirname "$ASK_STATE")/none.sock"
route_case "no tmux server on the socket" 3 dialog A1_HOST_ID=aiserver A1_OWNER_TMUX_SOCKET="$NOSOCK"
[[ -e "$NOSOCK" ]] && bad "route: the probe created a socket file" || ok "route: the probe created no socket file"

# 7. SC-004: dialog route is fast and writes nothing
route_case "SC-004 host not aiserver" 3 dialog A1_HOST_ID=mac
[[ "$ROUTE_MS" -lt 1000 ]] && ok "SC-004: route=dialog on a foreign host in ${ROUTE_MS} ms (< 1000)" || bad "SC-004: route=dialog took ${ROUTE_MS} ms"
owner_fake_orch_start orchestrator sleep || bad "route: fake orchestrator (sleep) did not start"
route_case "SC-004 pane not claude" 3 dialog A1_HOST_ID=aiserver
[[ "$ROUTE_MS" -lt 1000 ]] && ok "SC-004: route=dialog with a dead claude pane in ${ROUTE_MS} ms (< 1000)" || bad "SC-004: dead-pane dialog took ${ROUTE_MS} ms"
owner_fake_orch_stop

# 8. a probe on a foreign host runs no tmux at all
owner_fake_orch_start orchestrator claude || bad "route: fake orchestrator did not start"
ask_tmux_shim
ask_scene hostshim; ask_pin
A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" A1_HOST_ID=mac node "$OWNER_TOOLS" owner "${ARGS[@]}" >/dev/null 2>&1
[[ ! -s "$ASK_TMUX_LOG" ]] && ok "a foreign host id starts no tmux process" || bad "tmux was called on a foreign host: $(cat "$ASK_TMUX_LOG")"
A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" A1_HOST_ID=aiserver node "$OWNER_TOOLS" owner "${ARGS[@]}" >/dev/null 2>&1
grep -q '^-S .* has-session -t =orchestrator$' "$ASK_TMUX_LOG" && ok "the probe is has-session -t =orchestrator on the private socket" || bad "has-session call not found: $(cat "$ASK_TMUX_LOG")"
grep -q "list-panes -s -t =orchestrator -F #{pane_pid} #{pane_current_command}" "$ASK_TMUX_LOG" && ok "the probe is list-panes -s -t =orchestrator -F '#{pane_pid} #{pane_current_command}'" || bad "list-panes call not found: $(cat "$ASK_TMUX_LOG")"
owner_fake_orch_stop

# 9. D-1: a production-mode tree (real owner-home module, no TEST_MODE) ignores A1_OWNER_TMUX_SOCKET and A1_OWNER_TMUX_BIN. Nothing
#    here runs a probe: in production mode it would reach the default tmux server of the user, which a test never does.
owner_fake_orch_start orchestrator claude || bad "route: fake orchestrator did not start"
ask_tmux_shim --no-exec
mk_workdir PROD prodtree
mkdir -p "$PROD"; cp -R "$REPO_ROOT/_shared" "$PROD/_shared"
[[ "$(node -p "require(process.argv[1]).TEST_MODE === true" "$PROD/_shared/lib/xprov-owner-home.cjs")" == "false" ]] && ok "the production tree copy is not in test mode" || bad "the production tree copy exports TEST_MODE"
PROD_SOCK_ARGS="$(node -e 'const r=require(process.argv[1]);console.log(JSON.stringify(r.socketArgs({ A1_OWNER_TMUX_SOCKET: process.env.A1_OWNER_TMUX_SOCKET })))' "$PROD/_shared/lib/owner-route.cjs")"
[[ "$PROD_SOCK_ARGS" == '{"ok":true,"args":[]}' ]] && ok "outside test mode the tmux socket variable is ignored (no -S argument)" || bad "production mode honoured A1_OWNER_TMUX_SOCKET: $PROD_SOCK_ARGS"
PROD_BIN="$(A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" node -p 'require(process.argv[1]).tmuxBinary(process.env)' "$PROD/_shared/lib/owner-proctree.cjs")"
[[ "$PROD_BIN" != "$ASK_SHIM_BIN/tmux" && "$PROD_BIN" == /* ]] && ok "outside test mode A1_OWNER_TMUX_BIN is ignored (binary: $PROD_BIN)" || bad "production mode honoured A1_OWNER_TMUX_BIN: $PROD_BIN"
TEST_SOCK_ARGS="$(node -e 'const r=require(process.argv[1]);console.log(JSON.stringify(r.socketArgs({ A1_OWNER_TMUX_SOCKET: "/x/s.sock" })))' "$LIB/owner-route.cjs")"
[[ "$TEST_SOCK_ARGS" == '{"ok":true,"args":["-S","/x/s.sock"]}' ]] && ok "control: the test-mode tree adds -S" || bad "test mode socketArgs: $TEST_SOCK_ARGS"
owner_fake_orch_stop

# 10. test mode without a socket variable fails closed to dialog (never the user's tmux)
ask_tmux_shim --no-exec
ask_scene nosocket; ask_pin
unset A1_OWNER_TMUX_SOCKET
A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" A1_HOST_ID=aiserver node "$OWNER_TOOLS" owner "${ARGS[@]}" >/dev/null 2>&1; RC=$?
assert_rc "test mode without A1_OWNER_TMUX_SOCKET gives dialog" 3 "$RC"
[[ ! -s "$ASK_TMUX_LOG" ]] && ok "test mode without a socket runs no tmux at all (the user's tmux is never reached)" || bad "tmux ran without a socket: $(cat "$ASK_TMUX_LOG")"

# 10b. m4: the route probes run with the fixed environment (no caller PATH, no TMUX, no TMUX_TMPDIR), like the lineage probe
owner_fake_orch_start orchestrator claude || bad "route: fake orchestrator did not start"
ask_tmux_shim
ENVLOG="$(dirname "$ASK_TMUX_LOG")/env.log"
printf '#!/usr/bin/env bash\nenv | grep -E "^(PATH|TMUX|TMUX_TMPDIR|ZZ_CALLER)=" | sort >> %q\nprintf "%%s\\n" "$*" >> %q\nexec %q "$@"\n' "$ENVLOG" "$ASK_TMUX_LOG" "$(command -v tmux)" > "$ASK_SHIM_BIN/tmux"
ask_scene envprobe; ask_pin
A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" A1_HOST_ID=aiserver TMUX=/evil/sock,1,0 TMUX_TMPDIR=/evil ZZ_CALLER=1 PATH="/evil/bin:$PATH" node "$OWNER_TOOLS" owner "${ARGS[@]}" >/dev/null 2>&1
if [[ "$(sort -u "$ENVLOG" | tr '\n' ' ')" == "PATH=/usr/bin:/bin " ]]; then ok "the route probes run with PATH=/usr/bin:/bin and no TMUX, TMUX_TMPDIR or caller variable"
else bad "route probe environment: $(sort -u "$ENVLOG" | tr '\n' ' ')"; fi
owner_fake_orch_stop

# 11. execFileSync with an argument array only
grep -q "execFileSync" "$LIB/owner-route.cjs" && ok "owner-route uses execFileSync" || bad "owner-route does not use execFileSync"
grep -Eq "\bexecSync\(|\bexec\(|\bspawn(Sync)?\(|shell:\s*true" "$LIB/owner-route.cjs" && bad "owner-route uses a shell-capable call" || ok "owner-route has no shell-capable call"

ask_case_end
