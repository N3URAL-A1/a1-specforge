#!/usr/bin/env bash
# a1-owner case: the route needs a pin bound to the real Oskar pane (spec 040 FR-004, wave 5). Private tmux sockets only
# (lib/fake-orchestrator.sh): the first one is Oskar, the second one is a forged session named `orchestrator`.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/ask-case-lib.sh" || exit 2
ask_case_begin
. "$SUITE_DIR/lib/fake-orchestrator.sh"
RP_ARGS=(ask --question "Run the migration now?" --option yes --option no --recommended no)

# rp_route <name> <expected-route> — runs ask in the CURRENT scene (state dir) on the current socket; asserts route and the files.
rp_route() {
  local name="$1" route="$2" rc=0 before; before="$(ask_qrecs)"
  [[ "$route" == oskar ]] || rc=3
  OWNER_OUT="$(A1_HOST_ID=aiserver node "$OWNER_TOOLS" owner "${RP_ARGS[@]}" 2>/dev/null)"; local got=$?
  assert_rc "route-pin: $name" "$rc" "$got" "$OWNER_OUT"
  case "$OWNER_OUT" in *"route=$route"*) ok "route-pin: $name prints route=$route" ;; *) bad "route-pin: $name: no route=$route in: $OWNER_OUT" ;; esac
  if [[ "$route" == dialog ]]; then [[ "$(ask_qrecs)" -eq "$before" ]] && ok "route-pin: $name wrote no question record" || bad "route-pin: $name wrote a record"; fi
}

owner_fake_orch_start orchestrator claude || bad "route-pin: fake orchestrator did not start"
SOCK_OSKAR="$A1_OWNER_TMUX_SOCKET"

ask_scene rp-match; ask_pin
rp_route "the pin matches the running pane" oskar

ask_scene rp-nopin
rp_route "no pin file" dialog

ask_scene rp-delta; ask_pin --start-delta 1
rp_route "same pane pid, other start time (pid reuse)" dialog

ask_scene rp-otherpid; ask_pin --pane-pid 4000001
rp_route "pin names another pane pid" dialog

ask_scene rp-garbage; mkdir -p "$ASK_STATE"; chmod 700 "$ASK_STATE"; printf 'not json' > "$ASK_STATE/pin.json"; chmod 600 "$ASK_STATE/pin.json"
rp_route "unreadable pin" dialog

ask_scene rp-nopane; mkdir -p "$ASK_STATE"; chmod 700 "$ASK_STATE"; printf '{"version":1,"oskar_id":"oskar-old"}\n' > "$ASK_STATE/pin.json"; chmod 600 "$ASK_STATE/pin.json"
rp_route "old pin without pane pid and start time" dialog

ask_scene rp-mode; ask_pin; chmod 644 "$ASK_STATE/pin.json"
rp_route "pin file readable by others (unsafe)" dialog

# m3: the pinned pane sits in window 0, a second window is the current one: the whole session is inspected.
ask_scene rp-window; owner_fake_orch_add_window || bad "route-pin: the second window did not start"
ask_pin --target '=orchestrator:0'
rp_route "the pin names a pane of a non-current window" oskar
owner_fake_orch_stop; owner_fake_orch_start orchestrator claude || bad "route-pin: fake orchestrator did not restart"
SOCK_OSKAR="$A1_OWNER_TMUX_SOCKET"

# Forged: a session named orchestrator on a SECOND private socket, started by an outside process; Oskar's pin is not its pane.
ask_scene rp-forge; ask_pin
SAVED_STATE="$A1_OWNER_TMUX_SOCKET"; unset A1_OWNER_TMUX_SOCKET   # the second start must not stop Oskar's server
owner_fake_orch_start orchestrator claude || bad "route-pin: the forged orchestrator did not start"
SOCK_FORGED="$A1_OWNER_TMUX_SOCKET"
[[ "$SOCK_FORGED" != "$SOCK_OSKAR" && -n "$SOCK_FORGED" ]] && ok "route-pin: the forged session lives on a second socket" || bad "route-pin: no second socket"
A1_OWNER_TMUX_SOCKET="$SOCK_FORGED"; rp_route "forged session named orchestrator on a second socket" dialog
A1_OWNER_TMUX_SOCKET="$SOCK_OSKAR"; rp_route "control: Oskar's own socket with the same pin" oskar
A1_OWNER_TMUX_SOCKET="$SOCK_FORGED"; owner_fake_orch_stop
A1_OWNER_TMUX_SOCKET="$SOCK_OSKAR"; owner_fake_orch_stop

# Restart: stop Oskar, start a new one (new pane pid and start time): the old pin no longer matches.
owner_fake_orch_start orchestrator claude || bad "route-pin: the first orchestrator did not start"
ask_scene rp-restart; ask_pin
rp_route "before the restart" oskar
owner_fake_orch_stop
owner_fake_orch_start orchestrator claude || bad "route-pin: the restarted orchestrator did not start"
rp_route "after an Oskar restart with the old pin" dialog
owner_fake_orch_stop
ask_case_end
