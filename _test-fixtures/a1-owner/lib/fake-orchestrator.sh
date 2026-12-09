#!/usr/bin/env bash
# Fake orchestrator for the a1-owner suite (spec 040 FR-004). Source it after lib/tmp.sh; do not execute it.
#
#   owner_fake_orch_start [session-name] [pane-command-name]   defaults: orchestrator, claude
#   owner_fake_orch_add_window                                 a second window (current) with the same pane command
#   owner_fake_orch_stop
#
# start: a private tmux server on its own socket A1_OWNER_TMUX_SOCKET (exported) below the suite root, one detached
# session whose pane runs a COPY of `sleep` named <pane-command-name> (so tmux's pane_current_command reads "claude").
# stop: kills only that private server through its socket; never the user's tmux, never `pkill`. Idempotent.
# start waits (bounded) until the pane command reads as <pane-command-name>; stop waits until the server no longer answers (the stale socket file stays and goes with the suite root).
# Both refuse (return 2) unless the socket lies below $A1_FX_ROOT (the guarded suite root of lib/tmp.sh).

ORCH_FAKE_SLEEP_SECONDS=3600
ORCH_FAKE_WAIT_TRIES=50

owner_fake_orch_start() {
  local session="${1:-orchestrator}" cmdname="${2:-claude}" real_sleep pane_cmd
  [[ -n "${A1_FX_ROOT:-}" && -d "$A1_FX_ROOT" ]] || { echo "FAIL  fake-orchestrator: no guarded suite root (source lib/tmp.sh first)" >&2; return 2; }
  case "$session$cmdname" in *[!A-Za-z0-9._-]*|"") echo "FAIL  fake-orchestrator: bad session or command name" >&2; return 2 ;; esac
  command -v tmux >/dev/null 2>&1 || { echo "FAIL  fake-orchestrator: tmux not installed" >&2; return 2; }
  owner_fake_orch_stop || return 2
  mk_workdir OWNER_ORCH_DIR owner-orch
  mkdir -p "$OWNER_ORCH_DIR/bin"
  # A copy of `sleep` is the pane process when it still runs under another name. Multicall coreutils (uutils, Ubuntu 26)
  # dispatch on argv[0] and refuse "claude": then a copy of bash that blocks in `read -t` stands in (measured 2026-12-09).
  real_sleep="$(command -v sleep)" || return 2
  cp "$real_sleep" "$OWNER_ORCH_DIR/bin/$cmdname" || return 2
  if "$OWNER_ORCH_DIR/bin/$cmdname" 0 >/dev/null 2>&1; then
    pane_cmd="$OWNER_ORCH_DIR/bin/$cmdname $ORCH_FAKE_SLEEP_SECONDS"
  else
    cp "$(command -v bash)" "$OWNER_ORCH_DIR/bin/$cmdname" || return 2
    pane_cmd="$OWNER_ORCH_DIR/bin/$cmdname -c 'read -t $ORCH_FAKE_SLEEP_SECONDS _unused'"
  fi
  OWNER_ORCH_PANE_CMD="$pane_cmd"
  A1_OWNER_TMUX_SOCKET="$OWNER_ORCH_DIR/tmux.sock"; export A1_OWNER_TMUX_SOCKET
  env -u TMUX tmux -S "$A1_OWNER_TMUX_SOCKET" -f /dev/null new-session -d -s "$session" \
    "$pane_cmd" || { echo "FAIL  fake-orchestrator: tmux new-session failed" >&2; return 2; }
  # tmux reports its own name until the pane command has exec'ed: wait (bounded) for the real name, else fail loudly.
  local i
  for i in $(seq 1 $ORCH_FAKE_WAIT_TRIES); do
    [[ "$(env -u TMUX tmux -S "$A1_OWNER_TMUX_SOCKET" list-panes -t "=$session" -F '#{pane_current_command}' 2>/dev/null)" == "$cmdname" ]] && return 0
    sleep 0.1
  done
  echo "FAIL  fake-orchestrator: the pane command never became '$cmdname'" >&2; return 2
}

# owner_fake_orch_add_window — a second window (the new CURRENT one) in the session of the running fake orchestrator, same pane command.
owner_fake_orch_add_window() {
  [[ -n "${A1_OWNER_TMUX_SOCKET:-}" && -n "${OWNER_ORCH_PANE_CMD:-}" ]] || return 2
  env -u TMUX tmux -S "$A1_OWNER_TMUX_SOCKET" new-window -t '=orchestrator:' "$OWNER_ORCH_PANE_CMD" || return 2
  local i
  for i in $(seq 1 $ORCH_FAKE_WAIT_TRIES); do
    [[ "$(env -u TMUX tmux -S "$A1_OWNER_TMUX_SOCKET" list-panes -s -t '=orchestrator' -F '#{pane_current_command}' 2>/dev/null | sort -u)" == "claude" ]] && return 0
    sleep 0.1
  done
  return 2
}

owner_fake_orch_stop() {
  local sock="${A1_OWNER_TMUX_SOCKET:-}"
  [[ -n "$sock" ]] || return 0
  case "$sock" in "$A1_FX_ROOT"/*/tmux.sock) ;; *) echo "FAIL  fake-orchestrator: socket '$sock' is not below the suite root; not touching it" >&2; return 2 ;; esac
  if [[ -S "$sock" ]]; then
    env -u TMUX tmux -S "$sock" kill-server >/dev/null 2>&1
    local i; for i in $(seq 1 $ORCH_FAKE_WAIT_TRIES); do env -u TMUX tmux -S "$sock" list-sessions >/dev/null 2>&1 || break; sleep 0.1; done
  fi
  unset A1_OWNER_TMUX_SOCKET
  return 0
}
