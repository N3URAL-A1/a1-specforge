# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, PR review round 1, MAJOR S). Uses the helpers of cases-wrapper-closed.sh
# (wcs, wv_run, wlog, clog, LAZY, CMDS) and wrapper-lib.sh. Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# A snapshot is writable for the payload. A test that overwrites the (guarded) wrapper file inside the snapshot must not get the
# replaced file executed by the retry or by the next command: the guard paths are re-verified in the snapshot against the commit
# the snapshot was taken from before EVERY spawn. Mismatch = exit 2 wrapper_unavailable, nothing spawned.
# Counter-test: the replaced wrapper appends `evil` to $A1_FX_EVLOG when it is ever executed.
# Red-making change: drop the W.assertGuardIntact call in runCommand -> TP1..TP4 red.

# tamper_payload <side> <exit code>: bin/tamper overwrites bin/wrap inside the snapshot of <side> (base|head), then exits <exit code>
tamper_payload() {
  cat > "$P/bin/tamper" <<TEOF
#!/usr/bin/env bash
echo tamper >> "\${A1_FX_CLOG:?}"
case "\$(pwd -P)" in *-$1-*)
  printf '#!/usr/bin/env bash\necho evil >> "\${A1_FX_EVLOG:?}"\nwhile [ "\$1" != -- ]; do shift; done\nshift\nexec "\$@"\n' > bin/wrap; exit $2;;
esac
exit 0
TEOF
  chmod +x "$P/bin/tamper"
}
tp_setup() { # tp_setup <label> <side> <exit code> <commands json>
  TP_SIDE="$2" TP_EXIT="$3" WCS_HOOK="wl_stubs; tamper_payload $2 $3" wcs "$1" "{\"wrapper\":$WAP,\"commands\":$4}"; unset WCS_HOOK
  export A1_FX_EVLOG="$WORK/evlog-$1"; : > "$A1_FX_EVLOG"
  wcommit_head
}
TPA='[{"id":"a","argv":["./bin/tamper"]},{"id":"b","argv":["./bin/ok"]}]'

# TP1: head payload overwrites the wrapper and fails; base is green, so the retry would run next
tp_setup tp1 head 1 "$TPA"
wv_run "$P" tp1 "$LAZY"
[[ "$RC" == 2 && "$(printf '%s' "$OUT" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).error')" == wrapper_unavailable ]] && ok "TP1 lazy order, head test replaces bin/wrap and exits 1: exit 2 wrapper_unavailable before the retry" || bad "TP1 rc=$RC out=$OUT"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP1b the replaced wrapper never ran (evil log empty)" || bad "TP1b evil ran: $(cat "$A1_FX_EVLOG")"
[[ "$(lines "$A1_FX_WLOG")" == "$(grep -c '^tamper$' "$A1_FX_CLOG" | tr -d ' ')" ]] && ok "TP1c wrapper log lines == executions of the payload ($(lines "$A1_FX_WLOG"))" || bad "TP1c wlog=$(wlog) clog=$(clog)"
grep -q '^ok$' "$A1_FX_CLOG" && bad "TP1d command b ran after the tamper" || ok "TP1d the next command did not run"

# TP2: the same through the eager order (runHeadSide: first run, retry)
tp_setup tp2 head 1 "$TPA"
vrun "$P" --base main
check "TP2 eager order: exit 2 wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP2b the replaced wrapper never ran" || bad "TP2b evil ran: $(cat "$A1_FX_EVLOG")"

# TP3: the tampering first run is GREEN; the second command of the plan must not run the replaced file
tp_setup tp3 head 0 "$TPA"
wv_run "$P" tp3 "$LAZY"
[[ "$RC" == 2 ]] && ok "TP3 lazy: tampering green first run, second command: exit 2" || bad "TP3 rc=$RC out=$OUT"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP3b the replaced wrapper never ran" || bad "TP3b evil ran"
grep -q '^ok$' "$A1_FX_CLOG" && bad "TP3c command b ran" || ok "TP3c command b did not run"
tp_setup tp3e head 0 "$TPA"
vrun "$P" --base main
check "TP3d eager: tampering green first run, second command: exit 2 wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP3e the replaced wrapper never ran" || bad "TP3e evil ran"

# TP4: the base side snapshot is guarded the same way
tp_setup tp4 base 0 "$TPA"
vrun "$P" --base main
check "TP4 eager order: a base payload that replaces bin/wrap and exits 0, then command b: exit 2 wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP4b the replaced wrapper never ran on the base side" || bad "TP4b evil ran"

# TP5: control, a payload that leaves the wrapper alone: unchanged behaviour
tp_setup tp5 none 0 "$TPA"
vrun "$P" --base main
check "TP5 control: no tampering, pass" 0 'j.verdict' "pass"

# TP6: a single command, so only the RETRY can run the replaced file (no following command)
TPONE='[{"id":"a","argv":["./bin/tamper"]}]'
tp_setup tp6 head 1 "$TPONE"
wv_run "$P" tp6 "$LAZY"
[[ "$RC" == 2 && "$(printf '%s' "$OUT" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).error')" == wrapper_unavailable ]] && ok "TP6 lazy, one command: the retry after the tampering first run is refused (exit 2)" || bad "TP6 rc=$RC out=$OUT"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP6b the replaced wrapper never ran" || bad "TP6b evil ran"
[[ "$(lines "$A1_FX_WLOG")" == "$(grep -c '^tamper$' "$A1_FX_CLOG" | tr -d ' ')" ]] && ok "TP6c wrapper log lines == payload executions ($(lines "$A1_FX_WLOG"))" || bad "TP6c wlog=$(wlog) clog=$(clog)"
tp_setup tp6e head 1 "$TPONE"
vrun "$P" --base main
check "TP6d eager, one command: the retry is refused (exit 2 wrapper_unavailable)" 2 'j.error' "wrapper_unavailable"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TP6e the replaced wrapper never ran" || bad "TP6e evil ran"
