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
#   hull exit 95/96 not mapped by the runner           -> VRI1   hull killed at once on the timeout (no SIGTERM first) -> VRI2
#   required ignored by the runner (wrapper alone)     -> VRN1

VRA_TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"

# vra_case <name> <outer_sandbox json, @PFX@ stands for the prefix>: repo with main (config + chk.sh) and branch feat (one source change); prefix $VRA_PFX; run dirs in $CASE/base
vra_case() {
  rh_case "$1"
  VRA_PFX="$CASE/pfx/ai-server"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$VRA_PFX" "$CASE/base" "$CASE/vlock" || exit 2
  mkdir -p "$CASE/wt/bin" "$CASE/wt/src" && printf 'module.exports = 1;\n' > "$CASE/wt/src/app.js" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' '[ "${A1_OUTER_SANDBOX:-}" = 1 ] || { echo "not inside the hull" >&2; exit 4; }' \
    'PFX=$1' 'case "$(realpath "$TMPDIR")/" in "$PFX"/*) ;; *) echo "ABBRUCH - TMPDIR $TMPDIR is not under $PFX" >&2; exit 3;; esac' \
    'T="$TMPDIR/chk.$$"; mkdir -m 700 -- "$T" && echo ok > "$T/f" || exit 5' > "$CASE/wt/bin/chk.sh" || exit 2
  node -e 'console.log(JSON.stringify({ outer_sandbox: JSON.parse(process.argv[1].split("@PFX@").join(process.argv[2])), commands: [{ id: "chk", argv: ["bash", "bin/chk.sh", process.argv[2]] }] }))' "$2" "$VRA_PFX" > "$CASE/cfg.json" || exit 2
  px_commit "$(cat "$CASE/cfg.json")"
  local g=(git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t)
  "${g[@]}" checkout -q -b feat && printf 'module.exports = 2;\n' > "$CASE/wt/src/app.js" && "${g[@]}" commit -q -am head || exit 2
}

# vra_run [verify run args...]: the real runner in a cleared environment; JSON in $CASE/out, status in RC
vra_run() {
  env -i PATH="$RH_PATH" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    TMPDIR="$CASE/tmp" A1_OUTER_BASE="$CASE/base" A1_VERIFY_LOCK_DIR="$CASE/vlock" A1_VERIFY_LOCK_WAIT_MS=20000 ${VRA_ENV[@]+"${VRA_ENV[@]}"} \
    node "${VRA_TOOLS_USED:-$VRA_TOOLS}" verify run --project "$CASE/wt" --phase fx "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
vra_js() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(eval(process.argv[2]))' "$CASE/out" "$1" 2>/dev/null; }
vra_left() { echo "$(find "$VRA_PFX" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')/$(ls -A "$CASE/base" | wc -l | tr -d ' ')"; }

vra_base() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRA verify run through the real hull"; return 0; fi
  vra_case vra1 '{"required":true,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" || exit 2
  vra_run --base main
  check "VRA1 verify run --base with a required hull and a tmp prefix: the command passes (it needs the hull and a TMPDIR below the prefix)" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 500 "$CASE/err")"
  check "VRA2 after the run no a1-outer-* entry is left below the prefix and no run dir in the base dir" "$([[ "$(vra_left)" = 0/0 ]]; echo $?)" "left (prefix/base): $(vra_left)"
  vra_case vra1c '{"required":false,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" || exit 2
  vra_run
  check "VRA1c control: the same repo with the hull not required: the command aborts (not in the hull), verdict fail" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict')" = fail ]]; echo $?)" "rc=$RC out: $(head -c 300 "$CASE/out")"
  vra_case vra1d '{"required":true}'; mkdir -m 700 "$CASE/tmp" || exit 2
  vra_run
  check "VRA1e control (the 043b situation): the hull is required but no tmp_prefixes are declared: TMPDIR is <run>/tmp and the ai-server style check fails" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict')" = fail ]]; echo $?)" "rc=$RC out: $(head -c 300 "$CASE/out")"
}
vra_base

vra_worktree() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRA verify run (work tree) through the real hull"; return 0; fi
  vra_case vra3 '{"required":true,"tmp_prefixes":["@PFX@"]}'; mkdir -m 700 "$CASE/tmp" || exit 2
  vra_run
  check "VRA3 verify run without --base (the command runs in the project work tree): through the hull, passes" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 500 "$CASE/err")"
  check "VRA4 the work tree is left as it was (no new entry, HEAD unchanged) and nothing is left below the prefix" "$([[ -z "$(git -C "$CASE/wt" status --porcelain)" && "$(vra_left)" = 0/0 ]]; echo $?)" "status: $(git -C "$CASE/wt" status --porcelain | head -3) left: $(vra_left)"
}
vra_worktree

# mutant arms: the runner with one change; the real hull is the same
vra_mutant() { # vra_mutant <name> <fn> <label> <file under _shared/lib> <anchor> <replacement>
  local name=$1 fn=$2 want=$3 file=$4 anchor=$5 repl=$6 mdir out
  [[ "$RH_MODE" = none ]] && return 0
  mk_workdir mdir "vra-mutant"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$anchor" "$repl" 2>&1)" || { bad "VRA mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( VRA_TOOLS_USED="$mdir/_shared/a1-tools.cjs"; "$fn" 2>&1 )"
  case "$out" in *"FAIL  $want"*) ok "VRA mutant $name: $want goes red" ;; *) bad "VRA mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -4)" ;; esac
}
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
sc7_left() { echo "$(find "$SC_PFX" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')/$(ls -A "$CASE/base" | wc -l | tr -d ' ')/$(pgrep -f -- "sleep $SC_TOKEN" | wc -l | tr -d ' ')"; }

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
  "${starter[@]}" env -i PATH="$RH_PATH" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    A1_OUTER_BASE="$CASE/base" bash "$SCRIPT" "$CASE/wt" -- sleep "$SC_TOKEN" >"$CASE/out" 2>"$CASE/err" &
  pid=$!
  while [[ "$(pgrep -f -- "sleep $SC_TOKEN" | wc -l)" -lt 1 && $i -lt 100 ]]; do sleep 0.1; i=$((i + 1)); done
  kill -INT "$pid" 2>/dev/null; wait "$pid"; RC=$?; i=0
  while [[ "$(pgrep -f -- "sleep $SC_TOKEN" | wc -l)" -gt 0 && $i -lt 150 ]]; do sleep 0.1; i=$((i + 1)); done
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
  check "SK1 default TMPDIR: a unix socket can be bound at the longest realistic fixture path and its path is at most $SK_LIMIT bytes" "$([[ -n "$n" && "$n" -le "$SK_LIMIT" ]]; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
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
if [[ "$RH_MODE" != none ]]; then
  gm_mutant "systemd-run words not escaped" arg_runs ARG1 'esc+=("${w//\$/\$\$}")' 'esc+=("$w")'
fi

# ---------- VRI: the runner and the hull's integrity endings (Samuel SEC-1), REAL hull ----------
# A payload that changes the pointer file of a committed gitlink makes the hull end with exit 95 (post-check). The runner must end the run with outer_sandbox_integrity: no second spawn
# (no retry, no second side), no verdict, the hull's INTEGRITY line in the message. The same when the payload tampers and then sleeps past the runner's timeout: the hull gets SIGTERM
# first, forwards it, runs its post-check and says 95; a plain timeout without tampering stays an ordinary timeout verdict. Nothing is left in the base dir either way.
VRI_TOKEN="8$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))"
vri_case() { # vri_case <name> <payload body>: repo with a committed gitlink `sub` (own .git pointer file) and one required-hull command bin/t.sh; run in the work tree
  rh_case "$1"; mkdir -m 700 "$CASE/base" "$CASE/vlock" "$CASE/tmp" || exit 2
  local g=(git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t)
  mkdir -p "$CASE/wt/bin" "$CASE/wt/src" "$CASE/wt/sub" && printf 'module.exports = 1;\n' > "$CASE/wt/src/app.js" || exit 2
  printf '#!/usr/bin/env bash\n%s\n' "$2" > "$CASE/wt/bin/t.sh" || exit 2
  "${g[@]}" update-index --add --cacheinfo "160000,$("${g[@]}" rev-parse HEAD),sub" || exit 2
  px_commit '{"outer_sandbox":{"required":true},"commands":[{"id":"t","argv":["bash","bin/t.sh"]}]}'
  "${g[@]}" checkout -q -b feat && printf 'module.exports = 2;\n' > "$CASE/wt/src/app.js" && "${g[@]}" commit -q -am head || exit 2
  printf 'gitdir: ../nowhere\n' > "$CASE/wt/sub/.git" || exit 2   # after the commits: git would try to open the nested repository
  VRA_ENV=(A1_VERIFY_SPAWN_LOG="$CASE/spawns"); : > "$CASE/spawns"
}
vri_spawns() { wc -l < "$CASE/spawns" | tr -d ' '; }
vri_procs() { pgrep -f -- "sleep $VRI_TOKEN" | wc -l | tr -d ' '; }
VRI_TAMPER='printf "gitdir: /elsewhere\n" > sub/.git'

vri_runs() {
  local t0
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRI integrity endings through the real hull"; return 0; fi
  vri_case vri1 "$VRI_TAMPER"; vra_run
  check "VRI1 the payload rewrites a gitlink's .git file: the hull says 95, the runner stops with outer_sandbox_integrity (INTEGRITY line in the message), exit 2" "$([[ "$RC" -eq 2 && "$(vra_js 'j.error')" = outer_sandbox_integrity && "$(vra_js '/INTEGRITY/.test(j.message)')" = true ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")"
  check "VRI1b one spawn only (no retry of the red command, no second side) and nothing left in the base dir" "$([[ "$(vri_spawns)" -eq 1 && "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 ]]; echo $?)" "spawns=$(vri_spawns) base: $(ls -A "$CASE/base")"
  vri_case vri2 "$VRI_TAMPER; exec sleep $VRI_TOKEN"; t0=$SECONDS; vra_run --timeout-ms 2000
  check "VRI2 tamper, then sleep past the runner's timeout: SIGTERM first, the hull's post-check runs and says 95: outer_sandbox_integrity" "$([[ "$RC" -eq 2 && "$(vra_js 'j.error')" = outer_sandbox_integrity && "$(vra_js '/INTEGRITY/.test(j.message)')" = true ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")"
  check "VRI2b no run dir and no payload process left, and the run was back within the grace period" "$([[ "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 && "$(vri_procs)" = 0 && $((SECONDS - t0)) -lt 45 ]]; echo $?)" "base: $(ls -A "$CASE/base") procs=$(vri_procs) elapsed=$((SECONDS - t0))"
  vri_case vri3 "exec sleep $VRI_TOKEN"; vra_run --timeout-ms 2000
  check "VRI3 control: a plain timeout (nothing tampered): the ordinary verdict fail/timeout, no error, nothing left" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict+"/"+j.reason')" = fail/timeout && "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 && "$(vri_procs)" = 0 ]]; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")"
  vri_case vri4 "true"; vra_run
  check "VRI4 control: nothing tampered, exit 0: pass" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")"
  VRA_ENV=()
}
vri_runs
vra_mutant "hull exit 95/96 not mapped by the runner" vri_runs VRI1 verify-wrapper.cjs "HULL_INTEGRITY_EXITS.includes(r.status) && " "false && "
vra_mutant "hull killed at once on the timeout (no SIGTERM first)" vri_runs VRI2 verify-run.cjs "if (spec.termGraceMs > 0) {" "if (false) {"

# ---------- VRN: the 037 wrapper INSIDE the real hull, with a real nested bwrap (Reinhard M1, FR-018) ----------
# The runner starts [hull..., --, wrapper, --, command]. The wrapper comes from a private export bound read-only into the hull; it refuses to run outside the hull (A1_OUTER_SANDBOX=1
# comes only from the hull's own --setenv) and starts the command in a bwrap of its own (a stand-in for a real test-sandbox wrapper), nested in the hull's. The command proves both layers:
# it sees the nested hostname and the hull's marker. Where bwrap cannot be nested inside the hull on this host (measured first by a probe inside the hull) the case is a named SKIP.
vrn_case() {
  rh_case vrn; mkdir -m 700 "$CASE/base" "$CASE/vlock" "$CASE/tmp" || exit 2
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
vrn_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRN wrapper inside the real hull"; return 0; fi
  rh_case vrn-probe; mkdir -m 700 "$CASE/base" || exit 2
  rh_run "$CASE/wt" -- bwrap --ro-bind / / --dev /dev --proc /proc --unshare-uts --hostname nested -- hostname
  if [[ "$RC" -ne 0 || "$(cat "$CASE/out")" != nested ]]; then skp "VRN a bwrap nested inside the hull cannot be started on this host (probe: rc=$RC out=$(head -c 80 "$CASE/out") err=$(head -c 120 "$CASE/err")); FR-018 stays covered by the argv cases of a1-verify (HW1..HW5)"; return 0; fi
  vrn_case; vra_run
  check "VRN1 wrapper and required hull: the wrapper runs inside the hull and starts the command in a bwrap of its own (hostname nested, hull marker set): pass" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
}
vrn_runs
vra_mutant "required ignored by the runner (wrapper alone)" vrn_runs VRN1 verify-wrapper.cjs "if (outer.required !== true && !named) return null;" "return null;"
