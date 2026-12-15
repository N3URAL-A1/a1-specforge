#!/usr/bin/env bash
# Cases for `verify run` through the REAL hull and a real bwrap (spec 043 Wave 6: FR-015, FR-016, SC-004 at runner level). Sourced by run-tests.sh
# after cases-prefix-real.sh (uses rh_case, rh_run's tools, RH_MODE, RH_PATH, px_commit, check, ok, bad, skp, mk_workdir, SUITE_DIR, REPO_ROOT). Prints a
# named SKIP where no usable bwrap exists. Where only the user scope is missing, the pass-through stand-in of real-hull.sh is used (every mount,
# namespace and environment effect is real, the caps are not).
#
# The fixture repo has a command (bin/chk.sh) with the shape of ai-server deploy/k3s/tests/run-all.sh line 11: it aborts unless it runs inside the
# hull (A1_OUTER_SANDBOX=1 comes only from the hull's own --setenv) and unless realpath(TMPDIR) is below the repo's tmp prefix. The prefix is a
# fixture directory below the case dir, never the real /var/tmp/ai-server. So: the run passes only when the runner really started the command
# through the hull with the trusted config's prefix, and the same repo with the hull not required fails.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   required ignored by the runner (no hull at all)   -> VRA1, VRA3      hull not applied to the head side (no --base) -> VRA3
#   per-run prefix dir not removed (hull copy)         -> SC7a, SC7b, SC7c, SC7d
#   (the VRI arms moved to cases-integrity.sh, runner run-integrity.sh)
#   required ignored by the runner (wrapper alone)     -> VRN1

. "$SUITE_DIR/vra-lib.sh" || exit 2

# vra_case <name> <outer_sandbox json, @PFX@ stands for the prefix>: repo with main (config + chk.sh) and branch feat (one source change); prefix $VRA_PFX; run dirs in $CASE/base
vra_case() {
  rh_case "$1"
  VRA_PFX="$CASE/pfx/ai-server"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$VRA_PFX" "$CASE/base" || exit 2
  mkdir -p "$CASE/wt/bin" "$CASE/wt/src" && printf 'module.exports = 1;\n' > "$CASE/wt/src/app.js" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' '[ "${A1_OUTER_SANDBOX:-}" = 1 ] || { echo "not inside the hull" >&2; exit 4; }' \
    'PFX=$1' 'case "$(realpath "$TMPDIR")/" in "$PFX"/*) ;; *) echo "ABBRUCH - TMPDIR $TMPDIR is not under $PFX" >&2; exit 3;; esac' \
    'T="$TMPDIR/chk.$$"; mkdir -m 700 -- "$T" && echo ok > "$T/f" || exit 5' > "$CASE/wt/bin/chk.sh" || exit 2
  node -e 'console.log(JSON.stringify({ outer_sandbox: JSON.parse(process.argv[1].split("@PFX@").join(process.argv[2])), commands: [{ id: "chk", argv: ["bash", "bin/chk.sh", process.argv[2]] }] }))' "$2" "$VRA_PFX" > "$CASE/cfg.json" || exit 2
  px_commit "$(cat "$CASE/cfg.json")"
  local g=(git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t)
  "${g[@]}" checkout -q -b feat && printf 'module.exports = 2;\n' > "$CASE/wt/src/app.js" && "${g[@]}" commit -q -am head || exit 2
}


vra_base() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRA verify run through the real hull"; return 0; fi
  vra_case vra1 '{"required":true,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
  vra_run --base main
  check "VRA1 verify run --base with a required hull and a tmp prefix: the command passes (it needs the hull and a TMPDIR below the prefix)" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 500 "$CASE/err")"
  check "VRA2 after the run no a1-outer-* entry is left below the prefix and no run dir in the base dir" "$([[ "$(vra_left)" = 0/0 ]]; echo $?)" "left (prefix/base): $(vra_left)"
  vra_case vra1c '{"required":false,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
  vra_run
  check "VRA1c control: the same repo with the hull not required: the command aborts (not in the hull), verdict fail" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict')" = fail ]]; echo $?)" "rc=$RC out: $(head -c 300 "$CASE/out")"
  vra_case vra1d '{"required":true}'; mkdir -m 700 "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
  vra_run
  check "VRA1e control (the 043b situation): the hull is required but no tmp_prefixes are declared: TMPDIR is <run>/tmp and the ai-server style check fails" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict')" = fail ]]; echo $?)" "rc=$RC out: $(head -c 300 "$CASE/out")"
}
vra_base

vra_worktree() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRA verify run (work tree) through the real hull"; return 0; fi
  vra_case vra3 '{"required":true,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
  vra_run
  check "VRA3 verify run without --base (the command runs in the project work tree): through the hull, passes" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 500 "$CASE/err")"
  check "VRA4 the work tree is left as it was (no new entry, HEAD unchanged) and nothing is left below the prefix" "$([[ -z "$(git -C "$CASE/wt" status --porcelain)" && "$(vra_left)" = 0/0 ]]; echo $?)" "status: $(git -C "$CASE/wt" status --porcelain | head -3) left: $(vra_left)"
}
vra_worktree

vra_mutant "required ignored by the runner" vra_base VRA1 verify-wrapper.cjs "if (outer.required !== true && !named) return null;" "return null;"
vra_mutant "required ignored by the runner (work tree run)" vra_worktree VRA3 verify-wrapper.cjs "if (outer.required !== true && !named) return null;" "return null;"

# ---------- SC-007: cleanup after four kinds of run through the REAL hull with a declared tmp prefix ----------
# normal, failing, time-cap killed (the real RuntimeMaxSec of a real user scope; skipped by name with the pass-through stand-in) and SIGINT:
# afterwards no run dir in the base dir, no a1-outer-* entry below the prefix and no process of the payload (found by a token in its argv) is left.
sc7_case() { # sc7_case <name>: config repo with the prefix $SC_PFX; sets SC_TOKEN (a sleep duration nobody else uses)
  rh_case "$1"
  SC_PFX="$CASE/pfx/ai-server"; SC_TOKEN="6$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$SC_PFX" "$CASE/base" || exit 2
  px_commit "$(px_json "$SC_PFX")"
}
# sc7_payloads <token>: number of processes that ARE the payload `sleep <token>` (anchored at both ends: the hull
# itself is `bash .../outer-sandbox.sh <wt> -- sleep <token>` and carries the text too, so a plain substring match counted the hull as "the payload has started").
sc7_payloads() { pgrep -f -- "^sleep ${1//./\\.}\$" | wc -l | tr -d ' '; }
# sc7_procs_any <token>: every process whose command line holds `sleep <token>` (after the hull was reaped the wider match is the stronger leak check)
sc7_procs_any() { pgrep -f -- "sleep $1" | wc -l | tr -d ' '; }
sc7_left() { echo "$(find "$SC_PFX" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')/$(ls -A "$CASE/base" | wc -l | tr -d ' ')/$(sc7_procs_any "$SC_TOKEN")"; }

# The payload count does not take the hull's own command line for the payload (the wait of SC7d was a no-op because of it: the INT then went out at a
# random point of the hull's start; CI of PR 254 once saw SC7d red with rc=0). Needs no hull: a decoy process carries the hull-like words, a real sleep follows.
# Red-making change: sc7_payloads back to the substring match ("sleep $1" without ^) -> SC7P1.
SC7P_TOKEN="6$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))"
bash -c 'sleep 8; :' decoy-outer-sandbox.sh /wt -- sleep "$SC7P_TOKEN" >/dev/null 2>&1 & sc7p_decoy=$!
for i in $(seq 1 50); do tr '\0' ' ' < "/proc/$sc7p_decoy/cmdline" 2>/dev/null | grep -qF "sleep $SC7P_TOKEN" && break; sleep 0.1; done   # the decoy exists and carries the text (else SC7P1 would pass vacuously)
sc7p_c=$(sc7_payloads "$SC7P_TOKEN")
check "SC7P1 a process that only carries 'sleep <token>' in its arguments (the hull) is not counted as the payload" "$([[ -r "/proc/$sc7p_decoy/cmdline" && "$sc7p_c" = 0 ]]; echo $?)" "count=$sc7p_c decoy_alive=$([[ -r "/proc/$sc7p_decoy/cmdline" ]] && echo yes || echo no)"
sleep "$SC7P_TOKEN" & sc7p_real=$!
for i in $(seq 1 50); do [[ "$(sc7_payloads "$SC7P_TOKEN")" -ge 1 ]] && break; sleep 0.1; done
check "SC7P2 the real payload (argv starts with sleep <token>) is counted exactly once" "$([[ "$(sc7_payloads "$SC7P_TOKEN")" = 1 ]]; echo $?)" "count=$(sc7_payloads "$SC7P_TOKEN")"
pkill -P "$sc7p_decoy" 2>/dev/null   # the decoy's own child (my process), so no sleep 8 is left behind
kill "$sc7p_decoy" "$sc7p_real" 2>/dev/null; wait "$sc7p_decoy" "$sc7p_real" 2>/dev/null

sc7_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "SC7 cleanup after four kinds of run"; return 0; fi
  sc7_case sc7-ok;  rh_run "$CASE/wt" -- true
  check "SC7a normal run: exit 0, 0 prefix entries, 0 run dirs, 0 payload processes" "$([[ "$RC" -eq 0 && "$(sc7_left)" = 0/0/0 ]]; echo $?)" "rc=$RC left (prefix/base/procs): $(sc7_left) err: $(head -c 300 "$CASE/err")"
  sc7_case sc7-fail; rh_run "$CASE/wt" -- bash -c "sleep $SC_TOKEN & exit 7"
  check "SC7b failing run (exit 7, a background sleep started): the exit code passes through; 0 entries, 0 run dirs, 0 payload processes" "$([[ "$RC" -eq 7 && "$(sc7_left)" = 0/0/0 ]]; echo $?)" "rc=$RC left (prefix/base/procs): $(sc7_left)"
  if [[ "$RH_MODE" = full ]]; then
    sc7_case sc7-cap; RH_ENV=(A1_TEST_SECS=2); rh_run "$CASE/wt" -- sleep "$SC_TOKEN"; RH_ENV=()
    check "SC7c time-cap killed run (RuntimeMaxSec=2 of the real scope): not exit 0; 0 entries, 0 run dirs, 0 payload processes" "$([[ "$RC" -ne 0 && "$(sc7_left)" = 0/0/0 ]]; echo $?)" "rc=$RC left (prefix/base/procs): $(sc7_left) err: $(head -c 300 "$CASE/err")"
  else
    skp "SC7c time-cap run: needs the real user scope (RH_MODE=$RH_MODE has no RuntimeMaxSec)"
  fi
  sc7_case sc7-int
  local starter=(perl -e '$SIG{INT}="DEFAULT"; $SIG{TERM}="DEFAULT"; exec @ARGV or die "exec: $!"') pid i=0
  command -v perl >/dev/null 2>&1 || { skp "SC7d SIGINT run: no perl to start the hull with default signal dispositions"; return 0; }
  "${starter[@]}" env -i PATH="$RH_PATH" ${RH_HOSTP:+A1_OUTER_HOST_PATH="$RH_HOSTP"} XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    A1_OUTER_BASE="$CASE/base" bash "$SCRIPT" "$CASE/wt" -- sleep "$SC_TOKEN" >"$CASE/out" 2>"$CASE/err" &
  pid=$!
  while [[ "$(sc7_payloads "$SC_TOKEN")" -lt 1 && $i -lt 100 ]]; do sleep 0.1; i=$((i + 1)); done
  kill -INT "$pid" 2>/dev/null; wait "$pid"; RC=$?; i=0
  while [[ "$(sc7_procs_any "$SC_TOKEN")" -gt 0 && $i -lt 150 ]]; do sleep 0.1; i=$((i + 1)); done
  check "SC7d SIGINT run: the hull ends non-zero; 0 entries, 0 run dirs, 0 payload processes" "$([[ "$RC" -ne 0 && "$(sc7_left)" = 0/0/0 ]]; echo $?)" "rc=$RC left (prefix/base/procs): $(sc7_left) err: $(head -c 300 "$CASE/err")"
}
sc7_runs
if [[ "$RH_MODE" != none ]]; then
  gm_mutant "per-run prefix dir not removed after the run" sc7_runs SC7a 'osbx_rm_prefix_dir "$d" || { osbx_err "LEFTOVER prefix dir' 'true || { osbx_err "LEFTOVER prefix dir'
fi

# ---------- SK: unix socket paths below the hull's TMPDIR (a1-owner fixtures: followup-lib socketIn, pin tests, fake tmux sockets) ----------
# sun_path holds 108 bytes (socketIn refuses more than 100). Without a declared prefix TMPDIR is a SHORT fixed path inside the sandbox (the run's tmp
# dir is bound there too; what is writable does not change), not <base>/run.XXXXXX/tmp. The probe builds the longest realistic fixture path
# (<TMPDIR>/<suite root>/<suite root>/<test dir>/g/sk/4242.sock, names as tmp.sh makes them), checks its length and really binds a socket there.
SK_LIMIT=100
SK_PAYLOAD='d="$TMPDIR/a1-fx-root.AAAAAA/a1-fx-root.BBBBBB/ps-foreignfile.CCCCCC/g/sk"; f="$d/4242.sock"; mkdir -p "$d" && python3 -c "import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])" "$f" && echo "SOCK_OK ${#f} $TMPDIR"'
sk_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "SK unix socket path below TMPDIR"; return 0; fi
  rh_case sk1; mkdir -p -m 700 "$CASE/base" || exit 2
  rh_run "$CASE/wt" -- bash -c "$SK_PAYLOAD"
  local n; n="$(sed -n 's/^SOCK_OK \([0-9]*\) .*/\1/p' "$CASE/out")"
  if hull_tmp_below "$CASE"; then
    hull_tmp_skip "SK1"
    rh_run "$CASE/wt" -- bash -c 'printf "%s" "$TMPDIR"'   # the socket payload cannot bind at the fallback path (it is longer than a unix socket path allows): that is the reason for the SKIP above
    check "SK1h inside the outer hull TMPDIR is the run's own tmp dir (the measured fallback)" "$(hull_tmp_fallback "$(cat "$CASE/out")"; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  else check "SK1 default TMPDIR: a unix socket can be bound at the longest realistic fixture path and its path is at most $SK_LIMIT bytes" "$([[ -n "$n" && "$n" -le "$SK_LIMIT" ]]; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"; fi
  rh_case sk2; mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$CASE/base" "$CASE/pfx/ai-server" || exit 2
  px_commit "$(px_json "$CASE/pfx/ai-server")"
  rh_run "$CASE/wt" -- bash -c 'echo "TMPDIR $TMPDIR"'
  check "SK2 with a declared prefix TMPDIR stays below the prefix (the prefix rule wins over the short path)" "$(grep -q "^TMPDIR $CASE/pfx/ai-server/a1-outer-" "$CASE/out"; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
}
sk_runs
if [[ "$RH_MODE" != none ]]; then
  gm_mutant "long TMPDIR <run>/tmp restored" sk_runs SK1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_SHORT_TMP}"' '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_RUN/tmp}"'
fi

# ---------- ARG: words of the command with a dollar sign reach the payload unchanged ----------
# systemd 259 expands ${VAR} and $$ in the words of `systemd-run --scope -- <cmd>` (an unknown name even prints an error). The hull hands the whole
# bwrap argv, the payload's words included, to systemd-run, so it must escape them where systemd expands. The probe passes a word full of dollars
# through `bash -c 'printf %s "$1"'` and demands the same bytes back (a runner command such as bash -c 'if [ "${A1_OUTER_SANDBOX:-}" = 1 ] ...' depends on it).
ARG_WORD='a${HOME}b ${#PATH} $$ $1 \$x $(echo no) `echo no` %h %%'
arg_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "ARG dollar signs in the command"; return 0; fi
  rh_case arg1; mkdir -p -m 700 "$CASE/base" || exit 2
  rh_run "$CASE/wt" -- bash -c 'printf "%s" "$1"' _ "$ARG_WORD"
  check "ARG1 a word with dollar signs, backticks and percent signs reaches the payload byte for byte" "$([[ "$(cat "$CASE/out")" == "$ARG_WORD" ]]; echo $?)" "got: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
}
arg_runs
if [[ "$RH_MODE" = bwrap ]]; then
  # spec 044: the stand-in scope is a pass-through that never expands words, so removing the escape cannot change the bytes: the arm has nothing to bind here (RH_MODE=full: it runs)
  skp "GM mutant systemd-run words not escaped: the stand-in user scope (RH_MODE=bwrap) does not expand words like systemd-run, so ARG1 cannot go red here; it runs where RH_MODE=full"
elif [[ "$RH_MODE" != none ]]; then
  gm_mutant "systemd-run words not escaped" arg_runs ARG1 'esc+=("${w//\$/\$\$}")' 'esc+=("$w")'
fi

# ---------- VRN: the 037 wrapper INSIDE the real hull, with a real nested bwrap (Reinhard M1, FR-018) ----------
# The runner starts [hull..., --, wrapper, --, command]. The wrapper comes from a private export bound read-only into the hull; it refuses to run outside the hull (A1_OUTER_SANDBOX=1
# comes only from the hull's own --setenv) and starts the command in a bwrap of its own (a stand-in for a real test-sandbox wrapper), nested in the hull's. The command proves both layers:
# it sees the nested hostname and the hull's marker. Where bwrap cannot be nested inside the hull on this host (measured first by a probe inside the hull) the case is a named SKIP.
vrn_case() {
  rh_case vrn; mkdir -m 700 "$CASE/base" "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
  local g=(git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t)
  mkdir -p "$CASE/wt/bin" "$CASE/wt/src" && printf 'module.exports = 1;\n' > "$CASE/wt/src/app.js" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' '[ "${A1_OUTER_SANDBOX:-}" = 1 ] || { echo "the wrapper runs outside the hull" >&2; exit 4; }' \
    'while [ "$1" != -- ]; do shift; done; shift' \
    'exec bwrap --ro-bind / / --dev /dev --proc /proc --unshare-uts --hostname nested -- "$@"' > "$CASE/wt/bin/wrap" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' '[ "$(hostname)" = nested ] || { echo "not inside the wrapper (hostname $(hostname))" >&2; exit 5; }' \
    '[ "${A1_OUTER_SANDBOX:-}" = 1 ] || { echo "not inside the hull" >&2; exit 6; }' > "$CASE/wt/bin/t.sh" || exit 2
  chmod 755 "$CASE/wt/bin/wrap" "$CASE/wt/bin/t.sh"
  px_commit '{"outer_sandbox":{"required":true},"wrapper":{"dir":"bin","argv":["{wrapper_dir}/wrap"]},"commands":[{"id":"t","argv":["bash","bin/t.sh"]}]}'
  "${g[@]}" checkout -q -b feat && printf 'module.exports = 2;\n' > "$CASE/wt/src/app.js" && "${g[@]}" commit -q -am head || exit 2
}
VRN_OK=0   # 1 once the nesting probe passed and VRN1 really ran: the mutant arm below is only meaningful then
vrn_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRN wrapper inside the real hull"; return 0; fi
  rh_case vrn-probe; mkdir -m 700 "$CASE/base" || exit 2
  rh_run "$CASE/wt" -- bwrap --ro-bind / / --dev /dev --proc /proc --unshare-uts --hostname nested -- hostname
  if [[ "$RC" -ne 0 || "$(cat "$CASE/out")" != nested ]]; then skp "VRN a bwrap nested inside the hull cannot be started on this host (probe: rc=$RC out=$(head -c 80 "$CASE/out") err=$(head -c 120 "$CASE/err")); FR-018 stays covered by the argv cases of a1-verify (HW1..HW5)"; return 0; fi
  VRN_OK=1; vrn_case; vra_run
  check "VRN1 wrapper and required hull: the wrapper runs inside the hull and starts the command in a bwrap of its own (hostname nested, hull marker set): pass" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
}
vrn_runs
if [[ "$RH_MODE" != none && "$VRN_OK" -ne 1 ]]; then
  skp "VRN mutant arm 'required ignored by the runner (wrapper alone)': VRN1 did not run here (no nested bwrap), so no mutant can turn it red"
else
  vra_mutant "required ignored by the runner (wrapper alone)" vrn_runs VRN1 verify-wrapper.cjs "if (outer.required !== true && !named) return null;" "return null;"
fi

# SEAM (spec 044, family A): only where the user scope is a stand-in (RH_MODE=bwrap, e.g. inside the outer hull; on a host with a user manager RH_MODE is full and nothing runs here).
# The hull looks its host tools up on a fixed PATH, so the stand-in is found only through the seam A1_OUTER_HOST_PATH. SEAM1 is the guard and its own mutant arm: with the seam the
# hull starts the command, with the seam removed it ends 99 (no user scope), so a change that drops the seam from the cases turns SEAM1 red.
if [[ "$RH_MODE" = bwrap ]]; then
  rh_case seam1; mkdir -m 700 "$CASE/base" || exit 2
  rh_run "$CASE/wt" -- true; seam_with=$RC
  seam_saved="$RH_HOSTP"; RH_HOSTP=""; rh_run "$CASE/wt" -- true; seam_without=$RC; RH_HOSTP="$seam_saved"
  check "SEAM1 stand-in scope: the hull starts with the seam A1_OUTER_HOST_PATH (rc 0) and ends 99 without it" "$([[ "$seam_with" -eq 0 && "$seam_without" -eq 99 ]]; echo $?)" "with=$seam_with without=$seam_without"
fi
