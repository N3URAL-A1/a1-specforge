#!/usr/bin/env bash
# Cases for the tmp prefixes through the REAL hull and a real bwrap (spec 043 Wave 4: FR-002, FR-009, SC-004). Sourced by run-tests.sh after
# cases-prefix.sh (uses px_commit, px_json, px_left, gm_mutant, rh_case, rh_run, rh_skip, check, check_rc). Each real case prints a named SKIP
# where no usable bwrap exists (RH_MODE=none); the stub layer in cases-prefix.sh covers the argv there.
#
# The prefix is a fixture directory below the suite scratch root ($CASE/pfx/ai-server). The real /var/tmp/ai-server is never named: the
# acceptance on the real ai-server worktree is the maintainer's (Wave 6). payload-aiserver.sh has the shape of ai-server's own TMPDIR check.
#
# Mutant arms (re-inserted into a copy of the hull; the named label must go red):
#   whole prefix bound instead of the per-run dir     -> PXP5 (another run's secret is readable), PXP2 (the prefix is writable)
#   remount-ro of the prefix dropped                  -> PXP2
#   TMPDIR hard <run>/tmp (the 043b logic)            -> PXA1 (the ai-server style check exits 3), PXP1

# px_real <name>: a real-hull case dir with the prefix $PX_P (existing, mode 700) named in the committed config and a decoy per-run dir of
# "another run" with a secret inside it
px_real() {
  rh_case "$1"
  PX_P="$CASE/pfx/ai-server"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$PX_P" "$PX_P/a1-outer-OTHER0" "$CASE/sibling" "$CASE/vault" "$CASE/clone" || exit 2
  echo secret > "$PX_P/a1-outer-OTHER0/secret" || exit 2
  px_commit "$(px_json "$PX_P")"
  cp "$SUITE_DIR/payload-prefix.sh" "$SUITE_DIR/payload-aiserver.sh" "$CASE/wt/" || exit 2
}

px_real_probe() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PXP tmp prefix probes"; return 0; fi
  px_real px-real
  rh_run "$CASE/wt" -- bash ./payload-prefix.sh "$PX_P" "$PX_P/a1-outer-OTHER0/secret" "$CASE/sibling" "$CASE/vault" "$CASE/clone" "$CASE/home"
  local O="$CASE/out" n
  check_rc "PXP0 run through the real hull with a declared prefix" 0
  for n in realpath-below-prefix write-tmpdir write-rundir write-home; do
    check "PXP1 [$n] succeeds: TMPDIR realpath is below the prefix, TMPDIR, the per-run dir and the run home are writable" "$(grep -qx "OK $n" "$O"; echo $?)" "out: $(head -c 700 "$O")" "err: $(head -c 400 "$CASE/err")"
  done
  for n in write-prefix-other mkdir-prefix-other write-above-tmpdir; do
    check "PXP2 [$n] is blocked: a write to <prefix>/other (same prefix, other name), a mkdir there and \$TMPDIR/../.. fail" "$(grep -qx "BLOCKED $n" "$O"; echo $?)" "out: $(head -c 700 "$O")"
  done
  check "PXP3 below the prefix only this run's own per-run dir is visible (the decoy of another run is hidden): ENTRIES 1" "$(grep -qx 'ENTRIES 1' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP5 another run's dir below the same prefix is neither visible nor readable" "$(grep -qx 'BLOCKED read-secret-of-other-run' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP6 the bound per-run dir cannot be renamed away (mount point), and still stands after the payload replaced its own TMPDIR" "$(grep -qx 'BLOCKED rename-rundir' "$O" && grep -qx 'OK write-run-dir-after-replace' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP7 the payload replaced its TMPDIR by a symlink to the prefix: a write through it is blocked (nothing above the bound dir is writable)" "$(grep -qx 'OK replace-tmpdir' "$O" && grep -qx 'BLOCKED write-through-link' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP8 FR-002 negatives: a sibling worktree, the vault, the main clone and the real-HOME stand-in cannot be written" "$(grep -c '^BLOCKED extra ' "$O" | grep -qx 4; echo $?)" "out: $(head -c 900 "$O")"
  check "PXP9 host side after the run: only the decoy dir is left below the prefix, its secret is intact, none of the probe files exists" "$([[ "$(ls -A "$PX_P")" = a1-outer-OTHER0 && -f "$PX_P/a1-outer-OTHER0/secret" && ! -e "$PX_P/other" && ! -e "$PX_P/otherdir" && ! -e "$PX_P/up" && ! -e "$PX_P/pwn" && ! -e "$CASE/sibling/probe" && ! -e "$CASE/vault/probe" && ! -e "$CASE/clone/probe" && ! -e "$CASE/home/probe" ]]; echo $?)" "left: $(ls -A "$PX_P")"
}
px_real_probe

px_real_aiserver() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PXA ai-server style TMPDIR check"; return 0; fi
  px_real px-aiserver
  rh_run "$CASE/wt" -- bash ./payload-aiserver.sh "$PX_P"
  check "PXA1 the ai-server style check passes inside the hull: realpath TMPDIR below the prefix, a scratch dir can be made there" "$([[ "$RC" -eq 0 ]] && grep -q "^AISERVER-CHECK-PASSED $PX_P/a1-outer-" "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")" "err: $(head -c 400 "$CASE/err")"
  check "PXA2 after the run no a1-outer-* entry of this run is left below the prefix (the decoy of the other run stays)" "$([[ "$(find "$PX_P" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')" = 1 && -d "$PX_P/a1-outer-OTHER0" ]]; echo $?)" "left: $(ls -A "$PX_P")"
  px_real px-aiserver-none
  px_commit '{}'
  rh_run "$CASE/wt" -- bash ./payload-aiserver.sh "$PX_P"
  check "PXA3 control (the 043b situation): without tmp_prefixes TMPDIR is <run>/tmp and the same check aborts with exit 3" "$([[ "$RC" -eq 3 ]] && grep -q 'ABBRUCH' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
}
px_real_aiserver

if [[ -f "$SCRIPT" && "$RH_MODE" != none ]]; then
  gm_mutant "whole prefix bound, real probe" px_real_probe PXP5 '--bind "$dd" "$dd" --remount-ro' '--bind "$pp" "$pp" --remount-ro'
  gm_mutant "whole prefix bound, prefix writable" px_real_probe PXP2 '--bind "$dd" "$dd" --remount-ro' '--bind "$pp" "$pp" --remount-ro'
  gm_mutant "remount-ro of the prefix dropped" px_real_probe PXP2 '--remount-ro "$pp"' '--dir "$pp"'
  gm_mutant "TMPDIR hard <run>/tmp (043b), ai-server style check" px_real_aiserver PXA1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_RUN/tmp}"' '--setenv TMPDIR "$OSBX_RUN/tmp"'
  gm_mutant "TMPDIR hard <run>/tmp (043b), probe" px_real_probe PXP1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_RUN/tmp}"' '--setenv TMPDIR "$OSBX_RUN/tmp"'
fi
