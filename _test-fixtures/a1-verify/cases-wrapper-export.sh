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
path_wrapper() {
  printf 'x\n' > "$P/bin/readme.txt"
  printf '#!/usr/bin/env bash\nm() { node -e "process.stdout.write((require(\\\"fs\\\").statSync(process.argv[1]).mode & 0o777).toString(8))" "$1"; }\necho "$0|$(pwd -P)|$(m "$(dirname "$0")")|$(m "$0")|$(m "$(dirname "$0")/readme.txt")" >> "${A1_FX_PATHLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"
}
WCS_HOOK="wl_stubs; path_wrapper" wcs te1 "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
export A1_FX_PATHLOG="$WORK/pathlog-te1"; : > "$A1_FX_PATHLOG"
wcommit_head
vrun "$P" --base main
check "TE1 two commands, both sides: pass" 0 'j.verdict' "pass"
TE1_N="$(lines "$A1_FX_PATHLOG")"
TE1_BAD="$(awk -F'|' '{ n = index($1, $2 "/"); if (n == 1) print "inside:" $1 }' "$A1_FX_PATHLOG" | head -1)"
[[ "$TE1_N" == 4 && -z "$TE1_BAD" ]] && ok "TE1b the wrapper's \$0 was outside the snapshot on all 4 spawns" || bad "TE1b n=$TE1_N bad=$TE1_BAD"
[[ "$(cut -d'|' -f1 "$A1_FX_PATHLOG" | sort -u | wc -l | tr -d ' ')" == 4 ]] && ok "TE1c every spawn had its own export directory (4 distinct paths)" || bad "TE1c $(cut -d'|' -f1 "$A1_FX_PATHLOG" | sort -u | wc -l)"
[[ "$(cut -d'|' -f3-5 "$A1_FX_PATHLOG" | sort -u | tr '\n' ',')" == "500|555|444," ]] && ok "TE1d while the wrapper runs: directory 0500, the executable wrapper 0555, a plain file 0444 (created 0700, then locked)" || bad "TE1d modes: $(cut -d'|' -f3-5 "$A1_FX_PATHLOG" | sort -u | tr '\n' ',')"
[[ -z "$(cut -d'|' -f1 "$A1_FX_PATHLOG" | while IFS= read -r f; do [[ -e "$(dirname "$f")" ]] && echo "$f"; done)" ]] && ok "TE1e every export is removed after its run (none of the 4 paths exists)" || bad "TE1e an export is left"

# TE2: release after a failing spawn (exit 99 = wrapper_unavailable) and unit-level cleanup; real exported helpers
mkdir -p "$WORK/te2tmp"
exit99_wrapper() { printf '#!/usr/bin/env bash\nexit 99\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; exit99_wrapper" wcs te2 "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
a1_fx_rm_tree "${WORK:?}/te2tmp"; mkdir -p "$WORK/te2tmp"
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
for d in '"../x"' '"/abs"' '"."' '""' '7' '"bin/../bin"'; do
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
check "TF3a dir does not exist at base: bad_config naming wrapper.dir" 2 'j.error+"/"+/wrapper\.dir/.test(j.message)' "bad_config/true"
tf3_link_dir() { mkdir -p "$P/real"; cp "$P/bin/wrap" "$P/real/wrap"; ln -s real "$P/linkdir"; }
WCS_HOOK="wl_stubs; tf3_link_dir" wcs tf3b "{\"wrapper\":{\"dir\":\"linkdir\",\"argv\":[\"{wrapper_dir}/wrap\"]},\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3b dir is a symlink: bad_config naming wrapper.dir" 2 'j.error+"/"+/wrapper\.dir/.test(j.message)' "bad_config/true"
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
TF4="$WORK/tf4-root"; a1_fx_rm_tree "${TF4:?}"; mkdir -p "$TF4/proj/bin" "$TF4/proj/other"; git -C "$TF4" init -q -b main
printf 'w\n' > "$TF4/proj/bin/wrap"; printf 'o\n' > "$TF4/proj/other/f"; printf 'top\n' > "$TF4/top.txt"
g "$TF4" add -A; g "$TF4" commit -q -m base; mkdir -p "$WORK/tf4tmp"
TF4_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), fs=require("fs");
  const [,, repo, tmp, sha]=process.argv;
  const ex=W.exportDir({project:repo+"/proj",sha},"bin",tmp,"t");
  const ls=fs.readdirSync(ex.root).join(","); ex.release();
  process.stdout.write(ls+"|"+fs.readdirSync(tmp).length);' "$REPO_ROOT" "$TF4" "$WORK/tf4tmp" "$(g "$TF4" rev-parse HEAD)" 2>&1)"
[[ "$TF4_OUT" == "wrap|0" ]] && ok "TF4 project below the git root: the export holds the contents of proj/bin (wrap only) and release leaves nothing" || bad "TF4 $TF4_OUT"
a1_fx_rm_tree "${WORK:?}/tf4tmp"; a1_fx_rm_tree "${WORK:?}/te2tmp"

# ---------- S1: no git archive: repo-local attributes and filters must neither run nor change what is exported ----------
# `git archive` applies .git/info/attributes (export-ignore, export-subst, eol) and filter.<x>.smudge from the repo-local config, and so
# runs a command in the runner. The export and the snapshot read the tree with ls-tree and write raw blobs (cat-file), under the
# pinned git env. Red-making change: put `git archive | tar -x` back in exportDir / extractSnapshot -> SX1..SX4 red.
SX="$WORK/sx-repo"; a1_fx_rm_tree "${SX:?}"; mkdir -p "$SX/wrap/sub" "$SX/src"; git -C "$SX" init -q -b main
printf '#!/usr/bin/env bash\necho committed\n' > "$SX/wrap/run"; chmod +x "$SX/wrap/run"
printf 'keep me\n' > "$SX/wrap/keep.txt"; printf 'committed\n' > "$SX/wrap/sub/data"; printf 'committed\n' > "$SX/src/a.txt"
mkdir -p "$SX/lib"; git -C "$SX" init -q -b main 2>/dev/null
g "$SX" add -A; g "$SX" commit -q -m base; SX_SHA="$(g "$SX" rev-parse HEAD)"
SX_PROOF="$WORK/sx-proof"; rm -f "$SX_PROOF"
printf '* filter=x\nwrap/keep.txt export-ignore\nsrc/a.txt export-subst\n' > "$SX/.git/info/attributes"
git -C "$SX" config filter.x.smudge "sh -c 'echo ran >> $SX_PROOF; sed s/committed/ALTERED/'"
mkdir -p "$WORK/sxtmp"
SX_OUT="$(TMPDIR="$WORK/sxtmp" node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs"), fs=require("fs");
  const [,, repo, tmp, sha]=process.argv;
  const ex=W.exportDir({project:repo,sha},"wrap",tmp,"s");
  const rd=(p)=>{try{return fs.readFileSync(p,"utf8")}catch(e){return "MISSING"}};
  const a=[rd(ex.root+"/run"), rd(ex.root+"/sub/data"), rd(ex.root+"/keep.txt")];
  ex.release();
  const snap=vb.extractSnapshot(repo,sha,"s");
  const b=[rd(snap+"/wrap/run"), rd(snap+"/src/a.txt"), rd(snap+"/wrap/keep.txt")];
  require(process.env.FXLIB_CJS).rmTree(snap);
  process.stdout.write(JSON.stringify([a,b]));' "$REPO_ROOT" "$SX" "$WORK/sxtmp" "$SX_SHA" 2>&1)"
[[ ! -e "$SX_PROOF" ]] && ok "SX1 the repo-local smudge filter never ran (proof file absent) for the export and the snapshot" || bad "SX1 the filter ran: $(cat "$SX_PROOF")"
[[ "$SX_OUT" == '[["#!/usr/bin/env bash\necho committed\n","committed\n","keep me\n"],["#!/usr/bin/env bash\necho committed\n","committed\n","keep me\n"]]' ]] && ok "SX2 exported bytes == committed bytes; the export-ignore'd and export-subst'd files are present and unchanged (export and snapshot)" || bad "SX2 $SX_OUT"
a1_fx_rm_tree "${WORK:?}/sxtmp"

# ---------- R1: the entry rule (argv[0] never a project path unless it has a slash; argv[1] only behind a bare program, only a file) ----------
# Red-making change: the old rule (leading dot counts as a path, a bare argv[0] or a directory named like it is flagged) -> TR1.
wcs tr1 "{\"commands\":[$CMD_A]}"; mkdir -p "$P/docker"; printf 'x\n' > "$P/docker/f"; printf '#!/usr/bin/env bash\nexit 0\n' > "$P/wrap.sh"; g "$P" add -A; g "$P" commit -q -m "docker dir and a root script"
TR1_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"); const P=process.argv[2], sha=process.argv[3];
  const t=(argv,dir)=>{ try { const w=W.parseWrapper({argv,...(dir?{dir}:{})},"wrapper"); const pol=W.wrapperPolicy({wrapper:w}); W.assertSource(P,sha,pol); return "ok"; } catch(e){ return e.reason; } };
  process.stdout.write([
    t(["env","PATH=/opt/x/bin:/bin","FOO=a/b","{wrapper_dir}/wrap"],"bin"), t(["docker","run","--rm"]), t(["timeout",".5m","{wrapper_dir}/wrap"],"bin"), t(["nice","-n","5"]), t(["/usr/bin/env","-i"]),
    t(["./bin/wrap"]), t(["bin/wrap"],"bin"), t(["python3","tools/wrap.py"]), t(["docker/run"]), t(["bash","wrap.sh"]), t(["env","bin/wrap"])
  ].join(","));' "$REPO_ROOT" "$P" "$(g "$P" rev-parse HEAD)" 2>&1)"
TR1_NAMES=("env PATH= FOO=a/b" "docker (docker/ dir exists)" "timeout .5m" "nice -n 5" "/usr/bin/env -i" "./bin/wrap" "bin/wrap" "python3 tools/wrap.py" "docker/run" "bash wrap.sh (root file)" "env bin/wrap")
TR1_WANT=(ok ok ok ok ok bad_config bad_config bad_config bad_config bad_config bad_config)
IFS=, read -r -a TR1_GOT <<< "$TR1_OUT"
for i in "${!TR1_NAMES[@]}"; do
  [[ "${TR1_GOT[$i]:-}" == "${TR1_WANT[$i]}" ]] && ok "TR1.$i entry rule ${TR1_NAMES[$i]}: ${TR1_WANT[$i]}" || bad "TR1.$i ${TR1_NAMES[$i]}: got '${TR1_GOT[$i]:-}' want ${TR1_WANT[$i]} (all: $TR1_OUT)"
done

# ---------- R2: a failed discard is a wrapper error, the final cleanup never skips the lock; read-only leftovers go ----------
wcs tr2 "{\"wrapper\":$WAP,\"commands\":$CMDS}"; wcommit_head
mkdir -p "$WORK/tr2tmp"
TR2_OUT="$(node -e '
  const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"), W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs"), fs=require("fs");
  const [,, proj, tmp, sha]=process.argv;
  const orig=vb.rmTree;
  vb.rmTree=(p,parent)=>{ if (/\/wx-/.test(p)) throw Object.assign(new Error("denied"),{code:"EACCES"}); return orig(p,parent); };
  const wrapper=W.bindSource({argv:["{wrapper_dir}/wrap"],dir:"bin",guard_paths:[]},proj,sha);
  const cmd={id:"x",argv:["./bin/ok"],kind:"none",viaScript:false,timeoutMs:20000,wrapper};
  let reason="none", msg=""; try{ r.runCommand(cmd,proj,tmp,"z0",process.env) }catch(e){ reason=e.reason||e.code; msg=e.message }
  vb.rmTree=orig;
  fs.readdirSync(tmp).forEach((n)=>orig(tmp+"/"+n,tmp));
  process.stdout.write(reason+"|"+/cannot remove the wrapper export/.test(msg));' "$REPO_ROOT" "$P" "$WORK/tr2tmp" "$(g "$P" rev-parse HEAD)" 2>&1)"
[[ "$TR2_OUT" == "wrapper_unavailable|true" ]] && ok "TR2 a failed discard of the export is wrapper_unavailable (not a raw fs error)" || bad "TR2 $TR2_OUT"
TR3_OUT="$(cd "$P" && env -u A1_VERIFY_LOCK_TOKEN A1_VERIFY_LOCK_DIR="$WORK/tr3lock" A1_SUITE_LOCK_DIR="$WORK/tr3rlock" A1_VERIFY_LOCK_WAIT_MS=2000 node -e '
  const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"), vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const orig=vb.rmTree; vb.rmTree=(p,parent)=>{ if (/a1-verify-[^/]*$/.test(p)) throw Object.assign(new Error("denied"),{code:"EACCES"}); return orig(p,parent); };
  const run=()=>{ try { return String(r.runVerify({project:process.argv[2],base:"main"}).verdict) } catch(e){ return "ERR:"+(e.reason||e.message) } };
  process.stdout.write(run()+"/"+run());' "$REPO_ROOT" "$P" 2>"$WORK/tr3err")"
[[ "$TR3_OUT" == "pass/pass" ]] && grep -q 'could not remove' "$WORK/tr3err" && ok "TR3 the final cleanup of the run's temp dir fails: reported on stderr, the verdict is returned and the verify lock was released (a second run passes at once)" || bad "TR3 out=$TR3_OUT err=$(cat "$WORK/tr3err")"
for tr_d in "${WORK:?}"/a1-verify-*; do [[ -e "$tr_d" ]] && a1_fx_rm_tree "$tr_d"; done
TR4_OUT="$(node -e '
  const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs"), fs=require("fs"), path=require("path");
  const tmp=process.argv[2]; const x=path.join(tmp,"wx-left"); fs.mkdirSync(path.join(x,"sub"),{recursive:true}); fs.writeFileSync(path.join(x,"sub","f"),"1");
  fs.chmodSync(path.join(x,"sub","f"),0o444); fs.chmodSync(path.join(x,"sub"),0o500); fs.chmodSync(x,0o500);
  let refused="no"; try{ vb.rmTree(path.join(x,"sub"),tmp) }catch(e){ refused=/not a direct child/.test(e.message)?"yes":"other" }
  vb.rmTree(x,tmp);
  process.stdout.write(refused+"|"+fs.existsSync(x));' "$REPO_ROOT" "$WORK/tr2tmp" 2>&1)"
[[ "$TR4_OUT" == "yes|false" ]] && ok "TR4 rmTree removes a leftover 0500 export and refuses a target that is not a direct child of the run tmp" || bad "TR4 $TR4_OUT"
a1_fx_rm_tree "${WORK:?}/tr2tmp"

# ---------- minors: export gone after a timeout kill; cache key from two commits; symlink chains ----------
path_wrapper2() { printf '#!/usr/bin/env bash\necho "$0" >> "${A1_FX_PATHLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; stub sleeper 'sleep 30'; }
WCS_HOOK="wl_stubs; path_wrapper2" wcs te9 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"s\",\"argv\":[\"./bin/sleeper\"]}]}"; unset WCS_HOOK
export A1_FX_PATHLOG="$WORK/pathlog-te9"; : > "$A1_FX_PATHLOG"
wcommit_head
vrun "$P" --base main --timeout-ms 1500
[[ -s "$A1_FX_PATHLOG" && -z "$(while IFS= read -r f; do [[ -e "$(dirname "$f")" ]] && echo "$f"; done < "$A1_FX_PATHLOG")" ]] && ok "TE9 a spawn killed on timeout: its export directory is gone ($(lines "$A1_FX_PATHLOG") spawns)" || bad "TE9 a leftover export: $(cat "$A1_FX_PATHLOG")"
check "TE9b the timed-out command is a normal red (reason timeout), no wrapper error" 1 'j.reason' "timeout"

wcs te6 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
TE6_C1="$(g "$P" rev-parse HEAD)"; printf '# second wrapper content\n' >> "$P/bin/wrap"; g "$P" commit -q -am "wrapper content changes"; TE6_C2="$(g "$P" rev-parse HEAD)"
TE6B="$(node -e '
  const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"), W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs"), vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const [,, proj, c1, c2]=process.argv;
  const cfg=JSON.parse(require("fs").readFileSync(proj+"/.a1/verify.json","utf8"));
  const cmds=r.resolveCommands(proj,cfg,undefined,null).commands;
  const h=(sha)=>vb.commandHash(cmds.map((c)=>({...c,wrapper:W.bindSource(c.wrapper,proj,sha)})),"e");
  process.stdout.write([h(c1)!==h(c2), h(c1)===h(c1)].join(","));' "$REPO_ROOT" "$P" "$TE6_C1" "$TE6_C2" 2>&1)"
[[ "$TE6B" == "true,true" ]] && ok "TE6b the real resolveCommands + bindSource: two commits with different dir content give different command hashes, the same commit the same" || bad "TE6b $TE6B"

tf3_chain() { printf 'real\n' > "$P/bin/real"; ln -s real "$P/bin/l2"; ln -s l2 "$P/bin/l1"; }
WCS_HOOK="wl_stubs; tf3_chain" wcs tf3f "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3f a symlink inside dir whose target is another symlink (l1 -> l2 -> real): wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
tf3_via() { mkdir -p "$P/bin/sub"; printf 'd\n' > "$P/bin/f"; ln -s sub "$P/bin/d"; ln -s d/../f "$P/bin/l"; }
WCS_HOOK="wl_stubs; tf3_via" wcs tf3g "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"; unset WCS_HOOK; wcommit_head
vrun "$P" --base main
check "TF3g a target that passes through a symlinked directory (d -> sub, l -> d/../f): wrapper_unavailable" 2 'j.error' "wrapper_unavailable"

# ---------- statusPaths: the user's global ignore (XDG ignore or core.excludesFile) counts, repo-local config never does ----------
# Red-making change: statusPaths without { userExcludes: true } -> TS1/TS2 red (an untracked file the user ignores globally makes the tree dirty).
ts_run() { # $1 = HOME for the call; prints "<paths>"
  env -u GIT_DIR HOME="$1" XDG_CONFIG_HOME="$1/.config" node -e '
    const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"); process.stdout.write(JSON.stringify(r.statusPaths(process.argv[2])));' "$REPO_ROOT" "$TS_REPO" 2>&1
}
TS_REPO="$WORK/ts-repo"; a1_fx_rm_tree "${TS_REPO:?}"; mkdir -p "$TS_REPO"; git -C "$TS_REPO" init -q -b main; printf 'x\n' > "$TS_REPO/a.txt"; g "$TS_REPO" add -A; g "$TS_REPO" commit -q -m b
printf 'secret\n' > "$TS_REPO/ignored.log"
TS_H1="$WORK/ts-home1"; a1_fx_rm_tree "${TS_H1:?}"; mkdir -p "$TS_H1/.config/git"; printf '*.log\n' > "$TS_H1/.config/git/ignore"
[[ "$(ts_run "$TS_H1")" == "[]" ]] && ok "TS1 an untracked file ignored only by the user's XDG git/ignore does not make the tree dirty" || bad "TS1 $(ts_run "$TS_H1")"
TS_H2="$WORK/ts-home2"; a1_fx_rm_tree "${TS_H2:?}"; mkdir -p "$TS_H2"; printf '*.log\n' > "$TS_H2/myignore"; printf '[core]\n\texcludesFile = %s/myignore\n' "$TS_H2" > "$TS_H2/.gitconfig"
[[ "$(ts_run "$TS_H2")" == "[]" ]] && ok "TS2 the same with core.excludesFile in the user's global config" || bad "TS2 $(ts_run "$TS_H2")"
TS_H3="$WORK/ts-home3"; a1_fx_rm_tree "${TS_H3:?}"; mkdir -p "$TS_H3"
[[ "$(ts_run "$TS_H3")" == '["ignored.log"]' ]] && ok "TS3 without any global ignore the untracked file is reported" || bad "TS3 $(ts_run "$TS_H3")"
printf '*.log\n' > "$WORK/ts-local-ignore"; git -C "$TS_REPO" config core.excludesFile "$WORK/ts-local-ignore"
[[ "$(ts_run "$TS_H3")" == '["ignored.log"]' ]] && ok "TS4 a repo-local core.excludesFile is NOT honoured (only the user's global ignore is)" || bad "TS4 $(ts_run "$TS_H3")"
rm -f "$WORK/ts-proof"; printf '#!/bin/sh\necho ran >> %s\n' "$WORK/ts-proof" > "$WORK/ts-fsm"; chmod +x "$WORK/ts-fsm"
git -C "$TS_REPO" config core.fsmonitor "$WORK/ts-fsm"; git -C "$TS_REPO" config core.hooksPath "$WORK/ts-hooks"
ts_run "$TS_H3" > /dev/null
[[ ! -e "$WORK/ts-proof" ]] && ok "TS5 a repo-local core.fsmonitor command never runs during statusPaths" || bad "TS5 fsmonitor ran"

# ---------- exportTree: fs failures and odd names are VerifyErrors with the given reason ----------
XT="$WORK/xt-repo"; a1_fx_rm_tree "${XT:?}"; mkdir -p "$XT"; git -C "$XT" init -q -b main
printf 'a\n' > "$XT/f"; g "$XT" add -A; g "$XT" commit -q -m b
XT_BLOB="$(g "$XT" rev-parse HEAD:f)"
XT_OUT="$(node -e '
  const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs"), fs=require("fs"), path=require("path"), cp=require("child_process");
  const [,, repo, work, blob]=process.argv;
  const tree=(entries)=>cp.execSync("git -C "+repo+" mktree -z",{input:Buffer.concat(entries.map((e)=>Buffer.concat([Buffer.from("100644 blob "+blob+"\t"),Buffer.from(e),Buffer.from([0])]))),encoding:"utf8"}).trim();
  const run=(t,dest,reason)=>{ try { vb.exportTree(repo,t,dest,reason); return "ok"; } catch(e){ return (e.constructor.name==="VerifyError"?e.reason:"RAW:"+e.constructor.name)+":"+(/ENOENT|EEXIST|EACCES|EROFS|ENOTDIR|not valid UTF-8|unreadable/.exec(e.message)||[""])[0]; } };
  const out=[];
  const d1=fs.mkdtempSync(path.join(work,"d1-")); fs.chmodSync(d1,0o500); out.push(run(tree(["x"]),d1,"wrapper_unavailable")); fs.chmodSync(d1,0o700);
  const d2=fs.mkdtempSync(path.join(work,"d2-")); fs.writeFileSync(path.join(d2,"x"),"pre"); out.push(run(tree(["x"]),d2,"base_unresolved"));
  const d3=fs.mkdtempSync(path.join(work,"d3-")); out.push(run(tree([Buffer.from([0x62,0x61,0x64,0xff,0x6e])]),d3,"wrapper_unavailable"));
  const d4=fs.mkdtempSync(path.join(work,"d4-")); fs.writeFileSync(path.join(d4,"dir"),"file"); out.push(run(cp.execSync("git -C "+repo+" mktree",{input:"040000 tree "+tree(["y"])+"\tdir\n",encoding:"utf8"}).trim(),d4,"wrapper_unavailable"));
  process.stdout.write(out.join(","));' "$REPO_ROOT" "$XT" "$WORK" "$XT_BLOB" 2>&1)"
IFS=, read -r -a XT_GOT <<< "$XT_OUT"
[[ "${XT_GOT[0]:-}" == wrapper_unavailable:* ]] && ok "TX1 a read-only target: VerifyError wrapper_unavailable (${XT_GOT[0]})" || bad "TX1 $XT_OUT"
[[ "${XT_GOT[1]:-}" == base_unresolved:* ]] && ok "TX2 a file that already exists (EEXIST): VerifyError base_unresolved (${XT_GOT[1]})" || bad "TX2 $XT_OUT"
[[ "${XT_GOT[2]:-}" == "wrapper_unavailable:not valid UTF-8" ]] && ok "TX3 an entry name 'bad\\xffn' (not UTF-8): refused with a clear VerifyError" || bad "TX3 $XT_OUT"
[[ "${XT_GOT[3]:-}" == wrapper_unavailable:* ]] && ok "TX4 a directory entry where a file already exists (ENOTDIR/EEXIST): VerifyError (${XT_GOT[3]})" || bad "TX4 $XT_OUT"

# ---------- fail-closed `git status`: a failed status is exit 2 tree_status_failed, never tree_clean true, never a cache entry ----------
# Red-making change: `|| []` after the status read (a failed status looks like a clean tree) -> TC1..TC4 red.
tc_repo() { # $1 = dir; a plain repo with one passing command
  a1_fx_rm_tree "${1:?}"; mkdir -p "$1/.a1" "$1/bin"; git -C "$1" init -q -b main
  printf '#!/usr/bin/env bash\nexit 0\n' > "$1/bin/ok"; chmod +x "$1/bin/ok"
  printf '{"commands":[{"id":"a","argv":["./bin/ok"]}]}\n' > "$1/.a1/verify.json"
  g "$1" add -A; g "$1" commit -q -m base
}
TC1="$WORK/tc1"; tc_repo "$TC1"; printf 'garbage' > "$TC1/.git/index"
vrun "$TC1"
check "TC1 a garbage .git/index: exit 2 tree_status_failed" 2 'j.error' "tree_status_failed"
[[ ! -e "$TC1/.a1/verify-cache" ]] && ok "TC1b no cache entry written" || bad "TC1b cache dir exists: $(ls "$TC1/.a1/verify-cache")"
TC2="$WORK/tc2"; tc_repo "$TC2"; mv "$TC2/.git" "$WORK/tc2-gitdir"; printf 'garbage' > "$WORK/tc2-gitdir/index"; printf 'gitdir: %s/tc2-gitdir\n' "$WORK" > "$TC2/.git"
vrun "$TC2"
check "TC2 a .git file redirecting to a gitdir with a broken index: exit 2 tree_status_failed" 2 'j.error' "tree_status_failed"
TC2B="$WORK/tc2b"; tc_repo "$TC2B"; mv "$TC2B/.git" "$WORK/tc2b-gitdir"; printf 'gitdir: %s/nope-invalid\n' "$WORK" > "$TC2B/.git"
vrun "$TC2B"
check "TC2b a .git file to an invalid gitdir (no repo at all, head null): tree_clean is never true" 0 'j.tree_clean!==true' "true"
[[ ! -e "$TC2B/.a1/verify-cache" ]] && ok "TC2c no cache entry for the project without a usable repo" || bad "TC2c cache dir exists"
TC3="$WORK/tc3"; tc_repo "$TC3"; vrun "$TC3"
check "TC3 control: the same repo with a sound index runs and is tree_clean true" 0 'j.tree_clean' "true"
printf 'garbage' > "$TC3/.git/index"; vrun "$TC3"
check "TC4 a cache entry exists, then the index is broken: exit 2, no reuse (fresh result is never served)" 2 'j.error' "tree_status_failed"
