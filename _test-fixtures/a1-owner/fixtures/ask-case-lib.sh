#!/usr/bin/env bash
# Shared setup of the a1-owner `ask` cases (spec 040 wave 2). Source it; do not execute it.
#   . "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/ask-case-lib.sh" || exit 2
#   ask_case_begin        harness mode: nothing to do. Standalone mode: guarded scratch root, tree copy, ok/bad/assert_*, owner_run.
#   ask_scene <label>     fresh state dir below the suite root in A1_OWNER_STATE_DIR (not created); sets ASK_STATE
#   ask_files             number of regular files below ASK_STATE (0 when the dir does not exist)
#   ask_rec <qid> <field> a field of the question record (via node)
#   ask_tmux_shim         tmux shim that logs every tmux call to ASK_TMUX_LOG, then runs the real tmux; callers pass it as
#                         A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" (the probes ignore the caller PATH; test mode only)
#   ask_case_end          standalone mode: prints the results and exits with the status; harness mode: returns
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/case-lib.sh" || exit 2

ASK_STANDALONE=0
ask_case_begin() {
  ASK_ORIG_STATE="${A1_OWNER_STATE_DIR:-}"
  export A1_FX_ROOT   # the store checks the guarded suite root from the environment of the CLI process
  if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" && -n "${TREE:-}" ]]; then return 0; fi
  ASK_STANDALONE=1
  owner_case_standalone_setup
  export A1_FX_ROOT
  OWNER_TOOLS="$TREE/_shared/a1-tools.cjs"
  pass=0; fail=0; results=()
  ok()  { results+=("PASS  $1"); pass=$((pass + 1)); }
  bad() { results+=("FAIL  $1"); fail=$((fail + 1)); }
  assert_rc() {
    local name="$1" expected="$2" actual="$3" detail="${4:-}"
    if [[ "$actual" -eq "$expected" ]]; then ok "$name (exit $actual)"
    else bad "$name: expected exit $expected, got $actual${detail:+ — $detail}"; fi
  }
  assert_contains() { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1: output lacks '$3' (got: ${2:0:200})" ;; esac; }
  owner_run() { OWNER_OUT="$(node "$OWNER_TOOLS" owner "$@" 2>&1)"; OWNER_RC=$?; }
}

ask_case_end() {
  unset A1_HOST_ID
  [[ -n "$ASK_ORIG_STATE" ]] && export A1_OWNER_STATE_DIR="$ASK_ORIG_STATE"
  [[ $ASK_STANDALONE -eq 1 ]] || return 0
  printf '%s\n' "${results[@]}"
  echo "----"
  echo "a1-owner ask case: $pass passed, $fail failed"
  [[ $fail -eq 0 ]]
  exit $?
}

# Same-host stdout only: OWNER_OUT of owner_run merges stderr; this keeps them apart.
ask_run() { OWNER_OUT="$(node "$OWNER_TOOLS" owner "$@" 2>"$ASK_STATE.err")"; OWNER_RC=$?; OWNER_ERR="$(cat "$ASK_STATE.err" 2>/dev/null)"; }

ask_scene() {
  local w
  mk_workdir w "owner-ask-$1"
  ASK_STATE="$w/state"; export A1_OWNER_STATE_DIR="$ASK_STATE"
}

# pin.json is the Oskar pin (a precondition of route=oskar), not something `ask` wrote: it is not counted here.
ask_files() { if [[ -d "$ASK_STATE" ]]; then find "$ASK_STATE" -type f ! -name pin.json | wc -l | tr -d ' '; else echo 0; fi; }

# Best effort: writes pin.json for the pane of =orchestrator on $A1_OWNER_TMUX_SOCKET into the current state dir
# (the way `owner pin` records pane pid and start time). Extra args go to fixtures/pin-fixture.cjs. Silent when there is no such pane.
ask_pin() { [[ -n "${A1_OWNER_TMUX_SOCKET:-}" ]] || return 0; node "$FIXTURES/pin-fixture.cjs" "$TREE" "$A1_OWNER_TMUX_SOCKET" "$@" 2>/dev/null; return 0; }

# Number of question records (q-*.json) below ASK_STATE; independent of nullglob.
ask_qrecs() { if [[ -d "$ASK_STATE" ]]; then find "$ASK_STATE" -maxdepth 1 -type f -name 'q-*.json' | wc -l | tr -d ' '; else echo 0; fi; }

ask_rec() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=r[process.argv[2]];console.log(typeof v==="string"?v:JSON.stringify(v))' "$ASK_STATE/q-$1.json" "$2"; }

# Marker qid of a printed block (first line carrying [owner-question:<qid>]).
ask_qid_of() { printf '%s\n' "$1" | sed -n 's/.*\[owner-question:\([0-9a-f]\{32\}\)\].*/\1/p' | head -1; }

# A shim named tmux that appends its argument vector to ASK_TMUX_LOG and then runs the real tmux
# (with --no-exec: exits 1 without running anything, for scenes where no tmux may be reached at all).
ask_tmux_shim() {
  local w real
  real="$(command -v tmux)" || return 2
  mk_workdir w owner-ask-shim
  mkdir -p "$w/bin"
  ASK_TMUX_LOG="$w/tmux.log"; : > "$ASK_TMUX_LOG"
  if [[ "${1:-}" == "--no-exec" ]]; then
    printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> %q\nexit 1\n' "$ASK_TMUX_LOG" > "$w/bin/tmux"
  else
    printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> %q\nexec %q "$@"\n' "$ASK_TMUX_LOG" "$real" > "$w/bin/tmux"
  fi
  chmod 755 "$w/bin/tmux"
  ASK_SHIM_BIN="$w/bin"
}
