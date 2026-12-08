# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, review rounds: the wrapper runs from a private export, never from the snapshot).
# Uses the helpers of cases-wrapper-closed.sh (wcs, wv_run, wlog, clog, lines, LAZY, CMDS) and wrapper-lib.sh (WAP, wsetup, whead, wdisp).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Design: wrapper.dir names a project directory; the token {wrapper_dir} in the wrapper argv is replaced by a fresh private export of
# that directory (taken from the BASE commit, from HEAD in the bootstrap branch) made before EVERY spawn and removed after it. A test
# can write into its snapshot as it likes: the wrapper is not there. Counter-test: a replaced wrapper appends `evil` to $A1_FX_EVLOG.
# Red-making change: run the wrapper from the snapshot again (replace the token by the snapshot's dir instead of the export) -> TP1..TP6 red.

# tamper_payload <side> <exit code>: bin/tamper overwrites bin/wrap inside the snapshot of <side> (base|head), then exits <exit code>
tamper_payload() {
  cat > "$P/bin/tamper" <<TEOF
#!/usr/bin/env bash
echo tamper >> "\${A1_FX_CLOG:?}"
case "\$(pwd -P)" in *-$1-*)
  chmod u+w bin/wrap 2>/dev/null
  printf '#!/usr/bin/env bash\necho evil >> "\${A1_FX_EVLOG:?}"\nwhile [ "\$1" != -- ]; do shift; done\nshift\nexec "\$@"\n' > bin/wrap; exit $2;;
esac
exit 0
TEOF
  chmod +x "$P/bin/tamper"
}
tp_setup() { # tp_setup <label> <side> <exit code> <commands json>
  WCS_HOOK="wl_stubs; tamper_payload $2 $3" wcs "$1" "{\"wrapper\":$WAP,\"commands\":$4}"; unset WCS_HOOK
  export A1_FX_EVLOG="$WORK/evlog-$1"; : > "$A1_FX_EVLOG"
  wcommit_head
}
jerr() { printf '%s' "$OUT" | node -pe 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));String(j.error)+"/"+j.verdict+"/"+j.reason'; }
TPA='[{"id":"a","argv":["./bin/tamper"]},{"id":"b","argv":["./bin/ok"]}]'
TPONE='[{"id":"a","argv":["./bin/tamper"]}]'
no_evil() { [[ ! -s "$A1_FX_EVLOG" ]]; }

# TP1: a head payload overwrites bin/wrap in its snapshot and fails; the retry and command b still run the ORIGINAL wrapper
tp_setup tp1 head 1 "$TPA"
wv_run "$P" tp1 "$LAZY"
[[ "$(jerr)" == "undefined/fail/command_failed" ]] && ok "TP1 lazy: head test replaces bin/wrap and exits 1: a normal red verdict, no wrapper error" || bad "TP1 rc=$RC out=$(printf '%s' "$OUT" | cut -c1-200)"
no_evil && ok "TP1b the replaced wrapper never ran (evil log empty)" || bad "TP1b evil ran: $(cat "$A1_FX_EVLOG")"
[[ "$(lines "$A1_FX_WLOG")" == "$(grep -c '^\(tamper\|ok\)$' "$A1_FX_CLOG" | tr -d ' ')" ]] && ok "TP1c wrapper log lines == command executions ($(lines "$A1_FX_WLOG")): nothing ran outside the wrapper" || bad "TP1c wlog=$(wlog) clog=$(clog)"
grep -q '^ok$' "$A1_FX_CLOG" && ok "TP1d command b ran after the tamper, through the original wrapper" || bad "TP1d command b did not run"

# TP2: the same through the eager order
tp_setup tp2 head 1 "$TPA"
vrun "$P" --base main
check "TP2 eager order: red verdict, no wrapper error" 1 'j.verdict+"/"+j.reason' "fail/command_failed"
no_evil && ok "TP2b the replaced wrapper never ran" || bad "TP2b evil ran: $(cat "$A1_FX_EVLOG")"

# TP3: the tampering first run is GREEN; the second command of the plan runs the original wrapper
tp_setup tp3 head 0 "$TPA"
wv_run "$P" tp3 "$LAZY"
[[ "$(jerr)" == "undefined/pass/null" ]] && ok "TP3 lazy: tampering green first run, second command: pass" || bad "TP3 rc=$RC out=$(printf '%s' "$OUT" | cut -c1-200)"
no_evil && ok "TP3b the replaced wrapper never ran" || bad "TP3b evil ran"
grep -q '^ok$' "$A1_FX_CLOG" && ok "TP3c command b ran" || bad "TP3c command b did not run"
tp_setup tp3e head 0 "$TPA"
vrun "$P" --base main
check "TP3d eager: pass" 0 'j.verdict' "pass"
no_evil && ok "TP3e the replaced wrapper never ran" || bad "TP3e evil ran"

# TP4: the base side snapshot is not special either
tp_setup tp4 base 0 "$TPA"
vrun "$P" --base main
check "TP4 eager order: a base payload that replaces bin/wrap, then command b: pass" 0 'j.verdict' "pass"
no_evil && ok "TP4b the replaced wrapper never ran on the base side" || bad "TP4b evil ran"

# TP6: a single command, so only the RETRY could run the replaced file
tp_setup tp6 head 1 "$TPONE"
wv_run "$P" tp6 "$LAZY"
[[ "$(jerr)" == "undefined/fail/command_failed" ]] && ok "TP6 lazy, one command: the retry runs the original wrapper (red verdict)" || bad "TP6 rc=$RC out=$(printf '%s' "$OUT" | cut -c1-200)"
no_evil && ok "TP6b the replaced wrapper never ran" || bad "TP6b evil ran"
tp_setup tp6e head 1 "$TPONE"
vrun "$P" --base main
check "TP6d eager, one command: red verdict, retry ran the original wrapper" 1 'j.verdict' "fail"
no_evil && ok "TP6e the replaced wrapper never ran" || bad "TP6e evil ran"

# TB1: bootstrap branch (the head declares the wrapper, disposition upheld): the head wrapper is exported from HEAD, the snapshot tamper does not reach it
WCS_HOOK="wl_stubs; tamper_payload head 0" wcs tb1 "{\"commands\":$TPA}"; unset WCS_HOOK
export A1_FX_EVLOG="$WORK/evlog-tb1"; : > "$A1_FX_EVLOG"
whead "{\"wrapper\":$WAP,\"commands\":$TPA}"
vrun "$P" --base main
TB1FP="$(js 'j.config_changed.fingerprint')"
wdisp "$TB1FP"
vrun "$P" --base main
check "TB1 bootstrap branch: the payload replaces the head wrapper in its snapshot, run passes on the exported one" 0 'j.verdict+"/"+j.base_side' "pass/base_skipped_bootstrap"
no_evil && ok "TB1b the replaced head wrapper never ran" || bad "TB1b evil ran"

# ---------- the export itself ----------
# TE1: $0 of the wrapper is outside the snapshot; each spawn has its own export, removed after the spawn
path_wrapper() { printf '#!/usr/bin/env bash\necho "$0|$(pwd -P)|$(stat -c %%a "$(dirname "$0")" 2>/dev/null || stat -f %%Lp "$(dirname "$0")")" >> "${A1_FX_PATHLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; path_wrapper" wcs te1 "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
export A1_FX_PATHLOG="$WORK/pathlog-te1"; : > "$A1_FX_PATHLOG"
wcommit_head
vrun "$P" --base main
check "TE1 two commands, both sides: pass" 0 'j.verdict' "pass"
TE1_N="$(lines "$A1_FX_PATHLOG")"
TE1_BAD="$(awk -F'|' '{ n = index($1, $2 "/"); if (n == 1) print "inside:" $1 }' "$A1_FX_PATHLOG" | head -1)"
[[ "$TE1_N" == 4 && -z "$TE1_BAD" ]] && ok "TE1b the wrapper's \$0 was outside the snapshot on all 4 spawns" || bad "TE1b n=$TE1_N bad=$TE1_BAD"
[[ "$(cut -d'|' -f1 "$A1_FX_PATHLOG" | sort -u | wc -l | tr -d ' ')" == 4 ]] && ok "TE1c every spawn had its own export directory (4 distinct paths)" || bad "TE1c $(cut -d'|' -f1 "$A1_FX_PATHLOG" | sort -u | wc -l)"
[[ "$(cut -d'|' -f3 "$A1_FX_PATHLOG" | sort -u | tr '\n' ',')" == "500," ]] && ok "TE1d the exported directory is 0500 while the wrapper runs" || bad "TE1d modes: $(cut -d'|' -f3 "$A1_FX_PATHLOG" | sort -u | tr '\n' ',')"
[[ -z "$(cut -d'|' -f1 "$A1_FX_PATHLOG" | while IFS= read -r f; do [[ -e "$(dirname "$f")" ]] && echo "$f"; done)" ]] && ok "TE1e every export is removed after its run (none of the 4 paths exists)" || bad "TE1e an export is left"

# TE2: release after a failing spawn (exit 99 = wrapper_unavailable) and unit-level cleanup; real exported helpers
mkdir -p "$WORK/te2tmp"
exit99_wrapper() { printf '#!/usr/bin/env bash\nexit 99\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; exit99_wrapper" wcs te2 "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
rm -rf "${WORK:?}/te2tmp"; mkdir -p "$WORK/te2tmp"
TE2_OUT="$(node -e '
  const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"), W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), fs=require("fs");
  const [,, proj, tmp, sha]=process.argv;
  const wrapper=W.bindSource({argv:["{wrapper_dir}/wrap"],dir:"bin",guard_paths:[]},proj,sha);
  const cmd={id:"x",argv:["./bin/ok"],kind:"none",viaScript:false,timeoutMs:20000,wrapper};
  let reason="none"; try{ r.runCommand(cmd,proj,tmp,"z0",process.env) }catch(e){ reason=e.reason }
  process.stdout.write(reason+"|"+fs.readdirSync(tmp).filter((n)=>n.startsWith("wx-")).length);' "$REPO_ROOT" "$P" "$WORK/te2tmp" "$(g "$P" rev-parse HEAD)" 2>&1)"
[[ "$TE2_OUT" == "wrapper_unavailable|0" ]] && ok "TE2 a failing spawn (wrapper exit 99) releases its export: error raised, no wx-* directory left" || bad "TE2 $TE2_OUT"

# TE3: the head side runs BASE content, also when the PR changed the wrapper and a disposition lets the run proceed
base_marker_wrapper() { printf '#!/usr/bin/env bash\necho "BASE|${0##*/}" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; base_marker_wrapper" wcs te3 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"; unset WCS_HOOK
printf '#!/usr/bin/env bash\necho "HEAD|${0##*/}" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; g "$P" add -A; g "$P" commit -q -m "PR changes the wrapper"
vrun "$P" --base main
check "TE3 the PR changed the wrapper: wrapper_files_changed before the first spawn (FR-008 stays)" 1 'j.reason' "wrapper_files_changed"
TE3FP="$(js 'j.wrapper_files.fingerprint')"
wdisp "$TE3FP"
vrun "$P" --base main
check "TE3b with the disposition the run proceeds" 0 'j.verdict' "pass"
[[ "$(wlog)" == "BASE|wrap;BASE|wrap;" ]] && ok "TE3c both sides ran the BASE wrapper content (the PR's version never acted)" || bad "TE3c wlog=$(wlog)"

# TE4: bootstrap exports from HEAD
head_marker_wrapper() { printf '#!/usr/bin/env bash\necho "HEADWRAP|${0##*/}" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
wcs te4 "{\"commands\":[$CMD_A]}"
head_marker_wrapper; whead "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
vrun "$P" --base main
wdisp "$(js 'j.config_changed.fingerprint')"
: > "$A1_FX_WLOG"
vrun "$P" --base main
[[ "$(wlog)" == "HEADWRAP|wrap;" ]] && ok "TE4 bootstrap: the head side ran the wrapper exported from HEAD (base side skipped)" || bad "TE4 wlog=$(wlog) out=$(printf '%s' "$OUT" | cut -c1-160)"

# TE5: only an argv element that carries the token is rewritten; --ro-bind package.json stays
wcs te5 "{\"wrapper\":{\"dir\":\"bin\",\"argv\":[\"{wrapper_dir}/wrap\",\"--ro-bind\",\"package.json\",\"/x\",\"--data={wrapper_dir}/d\"]},\"commands\":[$CMD_A]}"
printf '{}\n' > "$P/package.json"; g "$P" add -A; g "$P" commit -q -m "package.json"; wcommit_head
vrun "$P" --base main
[[ "$(wlog | grep -c 'wrap --ro-bind package.json /x --data=/.*/d -- ./bin/ok')" -ge 1 ]] && ok "TE5 package.json untouched, {wrapper_dir} replaced inside --data=..., command argv untouched" || bad "TE5 wlog=$(wlog)"

# TE6: cache key: the base tree id of dir joins the key only for a wrapper with dir
TE6="$(node -e '
  const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const c=(w)=>[{id:"a",argv:["x"],kind:"none",timeoutMs:1,wrapper:w}];
  const h=(w)=>vb.commandHash(c(w),"e");
  const a={argv:["{wrapper_dir}/w"],dir:"bin",guard_paths:[],tree:"t1"}, b={...a,tree:"t2"};
  process.stdout.write([h(a)!==h(b), h(a)===h({...a}), h({argv:["w"],guard_paths:[]})===h({argv:["w"],guard_paths:[],tree:"zzz"})].join(","));' "$REPO_ROOT" 2>&1)"
[[ "$TE6" == "true,true,true" ]] && ok "TE6 commandHash: a different base dir tree id changes the key; a wrapper without dir ignores it (no-wrapper keys unchanged, golden W10 stays)" || bad "TE6 $TE6"

# TE7: a python wrapper imports its neighbour from the export; the read-only directory takes no bytecode
py_setup() {
  mkdir -p "$P/tools"
  printf 'import os, sys\nimport helper\nargs = sys.argv[1:]\ni = args.index("--")\nd = os.path.dirname(os.path.abspath(__file__))\nwith open(os.environ["A1_FX_WLOG"], "a") as f:\n    f.write("py|%%s|pyc=%%s\\n" %% (helper.ident(), os.path.exists(os.path.join(d, "__pycache__"))))\nos.execvp(args[i + 1], args[i + 1:])\n' > "$P/tools/wrap.py"
  printf 'def ident():\n    return "ok"\n' > "$P/tools/helper.py"
}
unset PYTHONDONTWRITEBYTECODE
WCS_HOOK="wl_stubs; py_setup" wcs te7 "{\"wrapper\":{\"dir\":\"tools\",\"argv\":[\"python3\",\"{wrapper_dir}/wrap.py\"]},\"commands\":$CMDS}"; unset WCS_HOOK
wcommit_head
vrun "$P" --base main
check "TE7 python wrapper with a neighbour module in its dir, two commands, both sides: pass" 0 'j.verdict' "pass"
[[ "$(sort -u "$A1_FX_WLOG" | tr '\n' ';')" == "py|ok|pyc=False;" && "$(lines "$A1_FX_WLOG")" == 4 ]] && ok "TE7b the import worked from the export and wrote no __pycache__ (4 spawns, pyc=False)" || bad "TE7b $(cat "$A1_FX_WLOG" | sort -u | tr '\n' ';')"

# TE8: a node wrapper that needs a bare module from the snapshot's node_modules fails closed (the export has none)
node_setup() {
  mkdir -p "$P/tools" "$P/node_modules/dep"; printf 'module.exports=1\n' > "$P/node_modules/dep/index.js"
  printf 'try { require("dep"); } catch (e) { process.exit(99); }\nprocess.exit(0);\n' > "$P/tools/wrap.js"
}
WCS_HOOK="wl_stubs; node_setup" wcs te8 "{\"wrapper\":{\"dir\":\"tools\",\"argv\":[\"node\",\"{wrapper_dir}/wrap.js\"]},\"commands\":[$CMD_A]}"; unset WCS_HOOK
wcommit_head
vrun "$P" --base main
check "TE8 a wrapper that requires a bare module not in its dir: exit 2 wrapper_unavailable, never a bare run" 2 'j.error' "wrapper_unavailable"
[[ -z "$(clog)" ]] && ok "TE8b no command ran" || bad "TE8b clog=$(clog)"

# ---------- fail closed: declaration shapes and export sources ----------
# TF1: a project-relative wrapper path in argv (no token): bad_config naming the element and the fix
for cfgv in '{"wrapper":{"argv":["./bin/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}' '{"wrapper":{"dir":"bin","argv":["bin/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}' '{"wrapper":{"dir":"tools","argv":["python3","tools/wrap.py"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; do
  wcs tf1 "$cfgv"; wcommit_head
  vrun "$P" --base main
  check "TF1 project path in the wrapper argv without the token: bad_config naming wrapper.dir and {wrapper_dir}" 2 'j.error+"/"+/wrapper\.dir/.test(j.message)+"/"+/\{wrapper_dir\}/.test(j.message)' "bad_config/true/true"
done
# TF1b: a bare interpreter script that exists in the project (bash wrap.sh): refused before any spawn
wsh() { printf '#!/usr/bin/env bash\nexit 0\n' > "$P/wrap.sh"; }
WCS_HOOK="wl_stubs; wsh" wcs tf1b '{"wrapper":{"argv":["bash","wrap.sh"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; unset WCS_HOOK
wcommit_head
vrun "$P" --base main
check "TF1b bash wrap.sh (a file of the project at argv[1]): bad_config, nothing ran" 2 'j.error+"/"+/wrapper\.dir/.test(j.message)' "bad_config/true"
nothing_ran && ok "TF1c nothing ran" || bad "TF1c wlog=$(wlog) clog=$(clog)"
# TF2: shape errors of dir
for d in '"../x"' '"/abs"' '"."' '""' '7'; do
  wcs tf2 "{\"wrapper\":{\"dir\":$d,\"argv\":[\"{wrapper_dir}/wrap\"]},\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"; wcommit_head
  vrun "$P" --base main
  check "TF2 wrapper.dir $d: bad_config" 2 'j.error' "bad_config"
done
wcs tf2t '{"wrapper":{"argv":["{wrapper_dir}/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; wcommit_head
vrun "$P" --base main
check "TF2b the token without wrapper.dir: bad_config" 2 'j.error' "bad_config"
# TF3: dir missing at base, dir is a file, dir is a symlink, a symlink inside dir that leaves it
wcs tf3a "{\"wrapper\":{\"dir\":\"nope\",\"argv\":[\"{wrapper_dir}/wrap\"]},\"commands\":[$CMD_A]}"; wcommit_head
vrun "$P" --base main
check "TF3a dir does not exist at base: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tf3_link_dir() { mkdir -p "$P/real"; cp "$P/bin/wrap" "$P/real/wrap"; ln -s real "$P/linkdir"; }
WCS_HOOK="wl_stubs; tf3_link_dir" wcs tf3b "{\"wrapper\":{\"dir\":\"linkdir\",\"argv\":[\"{wrapper_dir}/wrap\"]},\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3b dir is a symlink: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tf3_esc() { printf 's\n' > "$P/secret"; ln -s ../secret "$P/bin/esc"; }
WCS_HOOK="wl_stubs; tf3_esc" wcs tf3c "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3c a symlink inside dir that leaves it: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
nothing_ran && ok "TF3d nothing ran" || bad "TF3d wlog=$(wlog) clog=$(clog)"
tf3_in() { mkdir -p "$P/bin/sub"; printf 'd\n' > "$P/bin/sub/f"; ln -s sub/f "$P/bin/inlink"; }
WCS_HOOK="wl_stubs; tf3_in" wcs tf3e "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3e a symlink inside dir that stays inside it is exported and the run passes" 0 'j.verdict' "pass"

# TF4: project below the git root: the export is the dir's contents (prefix handled)
TF4="$WORK/tf4-root"; rm -rf "${TF4:?}"; mkdir -p "$TF4/proj/bin" "$TF4/proj/other"; git -C "$TF4" init -q -b main
printf 'w\n' > "$TF4/proj/bin/wrap"; printf 'o\n' > "$TF4/proj/other/f"; printf 'top\n' > "$TF4/top.txt"
g "$TF4" add -A; g "$TF4" commit -q -m base; mkdir -p "$WORK/tf4tmp"
TF4_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), fs=require("fs");
  const [,, repo, tmp, sha]=process.argv;
  const ex=W.exportDir({project:repo+"/proj",sha},"bin",tmp,"t");
  const ls=fs.readdirSync(ex.root).join(","); ex.release();
  process.stdout.write(ls+"|"+fs.readdirSync(tmp).length);' "$REPO_ROOT" "$TF4" "$WORK/tf4tmp" "$(g "$TF4" rev-parse HEAD)" 2>&1)"
[[ "$TF4_OUT" == "wrap|0" ]] && ok "TF4 project below the git root: the export holds the contents of proj/bin (wrap only) and release leaves nothing" || bad "TF4 $TF4_OUT"
rm -rf "${WORK:?}/tf4tmp" "${WORK:?}/te2tmp"
