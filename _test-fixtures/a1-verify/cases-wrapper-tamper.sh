# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, PR review round 1, MAJOR S). Uses the helpers of cases-wrapper-closed.sh
# (wcs, wv_run, wlog, clog, LAZY, CMDS) and wrapper-lib.sh. Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# A snapshot is writable for the payload. A test that overwrites the (guarded) wrapper file inside the snapshot must not get the
# replaced file executed by the retry or by the next command: the guard paths are re-verified in the snapshot against the commit
# the snapshot was taken from before EVERY spawn. Mismatch = exit 2 wrapper_unavailable, nothing spawned.
# Counter-test: the replaced wrapper appends `evil` to $A1_FX_EVLOG when it is ever executed.
# Red-making change: drop the `guard(cwd)` call in runCommand (verify-run.cjs; the checker is W.guardChecker) -> TP1..TP6 red.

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

# ---------- round 2 (owner decision): extra files in the snapshot are NOT a change ----------
# guardChecker verifies only what the commit holds below each guarded path (content id, mode class, symlink text, missing). A wrapper
# legitimately writes next to itself (python bytecode, a log, markers); those extra files must not stop the run. A NEW module planted
# by a test is not detected at run time (only PR-added ones, before the first spawn): named in the help.
# Red-making change: count extra files again (compare the whole walk, not only the committed files) -> TX1, TX2 red.
py_setup() {
  mkdir -p "$P/tools"
  printf 'import os, sys\nimport helper\nargs = sys.argv[1:]\ni = args.index("--")\nwith open(os.environ["A1_FX_WLOG"], "a") as f:\n    f.write("py|%%s\\n" %% helper.ident())\nos.execvp(args[i + 1], args[i + 1:])\n' > "$P/tools/wrap.py"
  printf 'def ident():\n    return "ok"\n' > "$P/tools/helper.py"
}
PYWAP='{"argv":["python3","./tools/wrap.py"]}'
tx_py() { # <label> <runner>
  unset PYTHONDONTWRITEBYTECODE
  WCS_HOOK="wl_stubs; py_setup" wcs "$1" "{\"wrapper\":$PYWAP,\"commands\":$CMDS}"; unset WCS_HOOK
  wcommit_head
}
tx_py tx1
vrun "$P" --base main
check "TX1 python wrapper imports its neighbour (bytecode written next to it), two commands, eager: pass" 0 'j.verdict' "pass"
tx_py tx1l
wv_run "$P" tx1l "$LAZY"
[[ "$RC" == 0 && "$(printf '%s' "$OUT" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).verdict')" == pass ]] && ok "TX1b the same in the lazy order: pass" || bad "TX1b rc=$RC out=$(printf '%s' "$OUT" | cut -c1-200)"

log_setup() {
  mkdir -p "$P/tools"
  printf '#!/usr/bin/env bash\necho run >> "$(dirname "$0")/wrap.log"\nbash "$(dirname "$0")/../bin/wrap" "$@"\n' > "$P/tools/wrap"; chmod +x "$P/tools/wrap"
  printf '#!/usr/bin/env bash\nf=".flaky"; case "$(pwd -P)" in *-head-*) if [ ! -e "$f" ]; then : > "$f"; echo flaky >> "${A1_FX_CLOG:?}"; exit 1; fi;; esac; echo flaky >> "${A1_FX_CLOG:?}"; exit 0\n' > "$P/bin/flaky"; chmod +x "$P/bin/flaky"
}
WCS_HOOK="wl_stubs; log_setup" wcs tx2 '{"wrapper":{"argv":["./tools/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]},{"id":"f","argv":["./bin/flaky"]}]}'; unset WCS_HOOK
wcommit_head
wv_run "$P" tx2 "$LAZY"
[[ "$(printf '%s' "$OUT" | node -pe 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));String(j.error)+"/"+j.reason+"/"+j.flaky.length')" == "undefined/new_flaky/1" ]] && ok "TX2 the wrapper appends to tools/wrap.log, two commands and a retry (the flaky command is retried: new_flaky): no wrapper_unavailable" || bad "TX2 rc=$RC out=$(printf '%s' "$OUT" | cut -c1-300)"

# TX3: the cases that must stay red. exec-bit swap, symlink swap, deleted file in the snapshot.
tx_mut() { # <label> <shell mutation run from the snapshot>
  WCS_HOOK="wl_stubs; tamper_cmd '$2'" wcs "$1" "{\"wrapper\":$WAP,\"commands\":$TPA}"; unset WCS_HOOK
  wcommit_head
  vrun "$P" --base main
}
tamper_cmd() { printf '#!/usr/bin/env bash\ncase "$(pwd -P)" in *-head-*) %s;; esac\nexit 0\n' "$1" > "$P/bin/tamper"; chmod +x "$P/bin/tamper"; }
tx_mut tx3a 'chmod -x bin/wrap'
check "TX3a exec-bit swap of the wrapper: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tx_mut tx3b 'rm bin/wrap; ln -s /bin/true bin/wrap'
check "TX3b the wrapper replaced by a symlink: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tx_mut tx3c 'rm bin/wrap'
check "TX3c the wrapper deleted: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tx_mut tx3d 'echo x > bin/extra-file'
check "TX3d an EXTRA file next to the wrapper is not a change: pass" 0 'j.verdict' "pass"

# TB1: bootstrap branch (the head declares the wrapper): the head snapshot is guarded too
WCS_HOOK="wl_stubs; tamper_payload head 0" wcs tb1 "{\"commands\":$TPA}"; unset WCS_HOOK
export A1_FX_EVLOG="$WORK/evlog-tb1"; : > "$A1_FX_EVLOG"
whead "{\"wrapper\":$WAP,\"commands\":$TPA}"
vrun "$P" --base main
TB1FP="$(js 'j.config_changed.fingerprint')"
wdisp "$TB1FP"
vrun "$P" --base main
check "TB1 bootstrap branch (disposition upheld), the payload replaces the head wrapper: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ ! -s "$A1_FX_EVLOG" ]] && ok "TB1b the replaced head wrapper never ran" || bad "TB1b evil ran"

# TG1: a gitlink path inside a guarded directory must stay an empty directory (git archive leaves one); a file or a populated dir there is a change
GL="$WORK/gl-root"; rm -rf "$GL"; mkdir -p "$GL/tools" "$GL/snap"; git -C "$GL" init -q -b main
printf 'w\n' > "$GL/tools/wrap"; g "$GL" add -A
g "$GL" update-index --add --cacheinfo "160000,$(g "$GL" rev-parse HEAD 2>/dev/null || printf '%040d' 1),tools/sub" 2>/dev/null || g "$GL" update-index --add --cacheinfo "160000,$(printf '%040d' 1),tools/sub"
g "$GL" commit -q -m base; GL_SHA="$(g "$GL" rev-parse HEAD)"
GL_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), fs=require("fs");
  const [,, proj, sha, snap]=process.argv;
  const chk=W.guardChecker(proj,sha,["tools"]);
  const t=(setup)=>{fs.rmSync(snap,{recursive:true,force:true});fs.mkdirSync(snap+"/tools/sub",{recursive:true});fs.writeFileSync(snap+"/tools/wrap","w\n");setup();try{chk(snap);return "ok"}catch(e){return e.reason}};
  process.stdout.write([t(()=>{}), t(()=>fs.writeFileSync(snap+"/tools/sub/x","y")), t(()=>{fs.rmSync(snap+"/tools/sub",{recursive:true});fs.writeFileSync(snap+"/tools/sub","f")}), t(()=>fs.rmSync(snap+"/tools/sub",{recursive:true}))].join("|"));' "$REPO_ROOT" "$GL" "$GL_SHA" "$GL/snap" 2>&1)"
[[ "$GL_OUT" == "ok|wrapper_unavailable|wrapper_unavailable|ok" ]] && ok "TG1 gitlink path: empty dir (or absent) ok, populated dir or a file there: wrapper_unavailable" || bad "TG1 $GL_OUT"
# TG2: a read error of the checker (EACCES) is wrapper_unavailable, not a raw internal error (skipped as root: root reads everything)
if [[ "$(id -u)" != 0 ]]; then
  GL2_OUT="$(node -e '
    const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), fs=require("fs");
    const [,, proj, sha, snap]=process.argv;
    fs.rmSync(snap,{recursive:true,force:true});fs.mkdirSync(snap+"/tools/sub",{recursive:true});fs.writeFileSync(snap+"/tools/wrap","w\n");fs.chmodSync(snap+"/tools/wrap",0);
    let r="ok"; try{W.guardChecker(proj,sha,["tools"])(snap)}catch(e){r=e.reason+"/"+/EACCES/.test(e.message)}
    fs.chmodSync(snap+"/tools/wrap",0o644); process.stdout.write(r);' "$REPO_ROOT" "$GL" "$GL_SHA" "$GL/snap" 2>&1)"
  [[ "$GL2_OUT" == "wrapper_unavailable/true" ]] && ok "TG2 EACCES while re-verifying: wrapper_unavailable naming EACCES" || bad "TG2 $GL2_OUT"
fi
