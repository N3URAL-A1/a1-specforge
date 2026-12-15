#!/usr/bin/env bash
# Cases for the runner's handling of the hull's integrity endings (spec 043 Wave 6 fix round 1, Samuel SEC-1), through the REAL hull and a real bwrap. Sourced by
# run-integrity.sh after real-hull.sh and vra-lib.sh (uses rh_case, px_commit, vra_run, vra_js, vra_mutant, RH_MODE, check). Split from cases-activation.sh to keep every runner
# of this suite under the 120 s budget. Prints a named SKIP where no usable bwrap exists.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   hull exit 95/96 not mapped by the runner           -> VRI1   hull killed at once on the timeout (no SIGTERM first) -> VRI2

# ---------- VRI ----------
# A payload that changes the pointer file of a committed gitlink makes the hull end with exit 95 (post-check). The runner must end the run with outer_sandbox_integrity: no second spawn
# (no retry, no second side), no verdict, the hull's INTEGRITY line in the message. The same when the payload tampers and then sleeps past the runner's timeout: the hull gets SIGTERM
# first, forwards it, runs its post-check and says 95; a plain timeout without tampering stays an ordinary timeout verdict. Nothing is left in the base dir either way.
VRI_TOKEN="8$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))"
vri_case() { # vri_case <name> <payload body>: repo with a committed gitlink `sub` (own .git pointer file) and one required-hull command bin/t.sh; run in the work tree
  rh_case "$1"; mkdir -m 700 "$CASE/base" "$CASE/tmp" "$CASE/tmp/vlock" || exit 2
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
vri_procs() { pgrep -f -- "^sleep $VRI_TOKEN" | wc -l | tr -d ' '; }
VRI_TAMPER='printf "gitdir: /elsewhere\n" > sub/.git'

vri_run1() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRI integrity endings through the real hull"; return 0; fi
  vri_case vri1 "$VRI_TAMPER"; vra_run
  check "VRI1 the payload rewrites a gitlink's .git file: the hull says 95, the runner stops with outer_sandbox_integrity (INTEGRITY line in the message), exit 2" "$([[ "$RC" -eq 2 && "$(vra_js 'j.error')" = outer_sandbox_integrity && "$(vra_js '/INTEGRITY/.test(j.message)')" = true ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")"
  check "VRI1b one spawn only (no retry of the red command, no second side) and nothing left in the base dir" "$([[ "$(vri_spawns)" -eq 1 && "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 ]]; echo $?)" "spawns=$(vri_spawns) base: $(ls -A "$CASE/base")"
  VRA_ENV=()
}
vri_run2() {
  local t0
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRI integrity endings through the real hull"; return 0; fi
  vri_case vri2 "$VRI_TAMPER; exec sleep $VRI_TOKEN"; t0=$SECONDS; vra_run --timeout-ms 2000
  check "VRI2 tamper, then sleep past the runner's timeout: SIGTERM first, the hull's post-check runs and says 95: outer_sandbox_integrity" "$([[ "$RC" -eq 2 && "$(vra_js 'j.error')" = outer_sandbox_integrity && "$(vra_js '/INTEGRITY/.test(j.message)')" = true ]]; echo $?)" "rc=$RC out: $(head -c 500 "$CASE/out")"
  check "VRI2b no run dir and no payload process left, and the run was back within the grace period" "$([[ "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 && "$(vri_procs)" = 0 && $((SECONDS - t0)) -lt 45 ]]; echo $?)" "base: $(ls -A "$CASE/base") procs=$(vri_procs) elapsed=$((SECONDS - t0))"
  VRA_ENV=()
}
vri_run34() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "VRI integrity endings through the real hull"; return 0; fi
  vri_case vri3 "exec sleep $VRI_TOKEN"; vra_run --timeout-ms 2000
  check "VRI3 control: a plain timeout (nothing tampered): the ordinary verdict fail/timeout, no error, nothing left" "$([[ "$RC" -eq 1 && "$(vra_js 'j.verdict+"/"+j.reason')" = fail/timeout && "$(ls -A "$CASE/base" | wc -l | tr -d ' ')" = 0 && "$(vri_procs)" = 0 ]]; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")"
  vri_case vri4 "true"; vra_run
  check "VRI4 control: nothing tampered, exit 0: pass" "$([[ "$RC" -eq 0 && "$(vra_js 'j.verdict')" = pass ]]; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")"
  VRA_ENV=()
}
vri_runs() { vri_run1; vri_run2; vri_run34; }
vri_runs
# each mutant arm runs only the case it must turn red (a full vri_runs per arm cost 45 s each)
vra_mutant "hull exit 95/96 not mapped by the runner" vri_run1 VRI1 verify-wrapper.cjs "HULL_INTEGRITY_EXITS.includes(r.status) && " "false && "
vra_mutant "hull killed at once on the timeout (no SIGTERM first)" vri_run2 VRI2 verify-run.cjs "if (spec.termGraceMs > 0) {" "if (false) {"
