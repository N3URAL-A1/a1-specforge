# Sourced by run-tests.sh after cases-wrapper-change.sh (spec 037, review fix: the wrapper script comes from the HEAD
# snapshot while the declaration comes from the base). Uses wcs, wdisp, whead, wlog, clog, WAP, CMD_A and the suite helpers.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making changes (re-inserted, see the wave report):
#   - compute wrapper_files_changed only after the run (old place)          -> WH1, WH1b, WH1c (marker present)
#   - guard only guard_paths, not the argv files                            -> WH2, WH3, WH4, WH5
#   - leave the content hash of the head's wrapper files out of the bootstrap fingerprint -> WH7, WH7b
#   - probe a wrapped -bash32 command bare / hostFilter before assertClosed -> WH8, WH9

WH_MARK="$WORK/swapped-marker"
swap_wrap() { # swap_wrap: head replaces bin/wrap with a pass-through that writes a marker
  printf '#!/usr/bin/env bash\necho swapped >> "%s"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' "$WH_MARK" > "$P/bin/wrap"
  g "$P" add -A; g "$P" commit -q -m "head replaces the wrapper script"
}
nomark() { [[ ! -e "$WH_MARK" && -z "$(wlog)" && -z "$(clog)" ]]; }

# ---------- (a) the change is computed BEFORE the first spawn ----------
rm -f "$WH_MARK"
wcs wh1 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
swap_wrap
vrun "$P" --base main
check "WH1 head swaps the guarded wrapper script: exit 1 wrapper_files_changed" 1 'j.verdict+"/"+j.reason+"/"+j.wrapper_files.paths.join()+"/"+j.wrapper_files.dispositioned' "fail/wrapper_files_changed/bin/wrap/false"
nomark && ok "WH1b nothing was spawned: marker absent, no wrapper call, no command ran" || bad "WH1b marker=$([[ -e "$WH_MARK" ]] && echo present || echo absent) wlog=$(wlog) clog=$(clog)"
check "WH1c the aborted record has no command results" 1 'j.commands.length+"/"+j.ok' "0/false"
WH1FP="$(js 'j.wrapper_files.fingerprint')"
wdisp "$WH1FP"
vrun "$P" --base main
check "WH1d a committed upheld config_change disposition for exactly that fingerprint lets the run proceed: exit 0" 0 'j.verdict+"/"+j.wrapper_files.dispositioned' "pass/true"
[[ -e "$WH_MARK" ]] && ok "WH1e (control) with the disposition the swapped wrapper does run" || bad "WH1e the dispositioned run did not call the new wrapper"

# ---------- (b) argv files are guarded automatically ----------
rm -f "$WH_MARK"
wcs wh2 "{\"wrapper\":{\"argv\":[\"./bin/wrap\"],\"guard_paths\":[]},\"commands\":[$CMD_A]}"
swap_wrap
vrun "$P" --base main
check "WH2 guard_paths [] still protects argv[0]: wrapper_files_changed naming bin/wrap" 1 'j.reason+"/"+j.wrapper_files.paths.join()' "wrapper_files_changed/bin/wrap"
nomark && ok "WH2b nothing ran" || bad "WH2b marker/log present"
rm -f "$WH_MARK"
wcs wh3 "{\"wrapper\":{\"argv\":[\"bin/wrap\"]},\"commands\":[$CMD_A]}"
swap_wrap
vrun "$P" --base main
check "WH3 guard_paths absent, argv[0] without ./: protected as well" 1 'j.reason+"/"+j.wrapper_files.paths.join()' "wrapper_files_changed/bin/wrap"
nomark && ok "WH3b nothing ran" || bad "WH3b marker/log present"

WH_CFG='{"wrapper":{"argv":["./bin/wrap","conf/w.cfg","--flag","plainword"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'
wh_conf_setup() { mkdir -p "$P/conf"; printf 'k=1\n' > "$P/conf/w.cfg"; printf 'x\n' > "$P/bin/other"; }
WSETUP_HOOK="wl_stubs; wh_conf_setup" wsetup wh4 "$WH_CFG"; export A1_FX_CLOG="$WORK/clog-wh4"; : > "$A1_FX_CLOG"
printf 'k=2\n' > "$P/conf/w.cfg"; g "$P" add -A; g "$P" commit -q -m "head changes the wrapper config file named in argv"
vrun "$P" --base main
check "WH4 a later argv element that names a repo file is guarded: wrapper_files_changed conf/w.cfg" 1 'j.reason+"/"+j.wrapper_files.paths.join()' "wrapper_files_changed/conf/w.cfg"
[[ -z "$(wlog)" && -z "$(clog)" ]] && ok "WH4b nothing ran" || bad "WH4b log present"
WSETUP_HOOK="wl_stubs; wh_conf_setup" wsetup wh4c "$WH_CFG"; export A1_FX_CLOG="$WORK/clog-wh4c"; : > "$A1_FX_CLOG"
mkdir -p "$P/other"; printf 'y\n' > "$P/other/file"; g "$P" add -A; g "$P" commit -q -m "head changes a file that no argv element names, outside the wrapper's directory"
vrun "$P" --base main
check "WH4c a file that no argv element names is not a wrapper change: pass" 0 'j.verdict+"/"+(j.wrapper_files===undefined)' "pass/true"
WSETUP_HOOK="wl_stubs" wsetup wh5 '{"wrapper":{"argv":["./bin/wrap","conf/new.cfg"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; export A1_FX_CLOG="$WORK/clog-wh5"; : > "$A1_FX_CLOG"
mkdir -p "$P/conf"; printf 'k=1\n' > "$P/conf/new.cfg"; g "$P" add -A; g "$P" commit -q -m "head ADDS the file the base argv names"
vrun "$P" --base main
check "WH5 a file the base argv names that the head adds counts as changed" 1 'j.reason+"/"+j.wrapper_files.paths.join()' "wrapper_files_changed/conf/new.cfg"

# ---------- (c) bootstrap: the mandatory disposition covers the head's wrapper files ----------
rm -f "$WH_MARK"
wcs wh6 "{\"commands\":[$CMD_A]}"
whead "{\"wrapper\":{\"argv\":[\"./bin/wrap\"]},\"commands\":[$CMD_A]}"
vrun "$P" --base main
check "WH6 bootstrap, guard_paths absent: base skipped, verify_config_changed" 1 'j.base_side+"/"+j.reason' "base_skipped_bootstrap/verify_config_changed"
WH6FP="$(js 'j.config_changed.fingerprint')"
wdisp "$WH6FP"
vrun "$P" --base main
check "WH6b the disposition for that fingerprint clears the bootstrap run: exit 0" 0 'j.verdict+"/"+j.config_changed.dispositioned' "pass/true"
swap_wrap
vrun "$P" --base main
check "WH7 a later commit swaps the wrapper script: the earlier disposition no longer covers it (new fingerprint, exit 1)" 1 "j.reason+\"/\"+j.config_changed.dispositioned+\"/\"+(j.config_changed.fingerprint!==\"$WH6FP\")" "verify_config_changed/false/true"
# (the bootstrap necessarily runs the head wrapper, so the caller must isolate it; what the later swap must not keep is the verdict pass)
wcs wh7 "{\"commands\":[$CMD_A]}"
printf 'k=1\n' > "$P/helper.cfg"
whead "{\"wrapper\":{\"argv\":[\"./bin/wrap\"],\"guard_paths\":[\"helper.cfg\"]},\"commands\":[$CMD_A]}"
vrun "$P" --base main
WH7FP="$(js 'j.config_changed.fingerprint')"
wdisp "$WH7FP"
printf 'k=2\n' > "$P/helper.cfg"; g "$P" add -A; g "$P" commit -q -m "head changes a declared guard_paths file"
vrun "$P" --base main
check "WH7b the content of a declared guard_paths file is part of the bootstrap fingerprint too" 1 "j.reason+\"/\"+(j.config_changed.fingerprint!==\"$WH7FP\")" "verify_config_changed/true"

# ---------- host probe (-bash32) of a wrapped command ----------
wh_probe_setup() { stub probe 'if [ "${1:-}" = -c ]; then echo probe >> "${A1_FX_CLOG:?}"; exit 0; fi; echo ran >> "${A1_FX_CLOG:?}"; exit 0'; }
WSETUP_HOOK="wl_stubs; wh_probe_setup" wsetup wh8 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"suite-bash32\",\"argv\":[\"./bin/probe\"]}]}"; export A1_FX_CLOG="$WORK/clog-wh8"; : > "$A1_FX_CLOG"
vrun "$P"
[[ "$(clog)" != *probe* ]] && ok "WH8 the -bash32 host probe never starts argv[0] bare for a wrapped command" || bad "WH8 clog=$(clog)"
check "WH8a the wrapped command itself ran once, through the wrapper" 0 'j.verdict+"/"+j.commands.length' "pass/1"
[[ "$(clog)" == "ran;" && "$(wlog)" == "live|./bin/wrap -- ./bin/probe;" ]] && ok "WH8b exactly one execution, wrapped" || bad "WH8b clog=$(clog) wlog=$(wlog)"
WSETUP_HOOK="wl_stubs; wh_probe_setup" wsetup wh9 "{\"commands\":[{\"id\":\"x-bash32\",\"argv\":[\"./bin/probe\"]},{\"id\":\"y\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP}]}"; export A1_FX_CLOG="$WORK/clog-wh9"; : > "$A1_FX_CLOG"
vrun "$P"
check "WH9 a command that resolves no wrapper is wrapper_missing" 2 'j.error' "wrapper_missing"
[[ -z "$(clog)" && -z "$(wlog)" ]] && ok "WH9a assertClosed ran before the host filter: the unwrapped -bash32 command was never probed" || bad "WH9a clog=$(clog) wlog=$(wlog)"

# ---------- round 2: project in a subfolder of the git root (Reinhard MAJOR) ----------
# `git cat-file -t <sha>:<rel>` and `rev-parse <sha>:<rel>` resolve ROOT-relative, the argv tokens are project-relative: without
# the `--show-prefix` prefix a later argv file or a bootstrap wrapper file of a project below the git root was never found. (Measured: `verify run
# --base` itself reads `.a1/verify.json` root-relative, so such a project cannot run with --base at all; the helpers are driven
# directly here, with the real functions and a real repo.)
# Red-making change: `prefix = ''` (no project prefix on the lookup) -> WS1, WS2, WS3.
WSROOT="$WORK/ws-root"; rm -rf "$WSROOT"; mkdir -p "$WSROOT/proj/bin" "$WSROOT/proj/conf"; git -C "$WSROOT" init -q -b main
printf 'w\n' > "$WSROOT/proj/bin/wrap"; printf 'k=1\n' > "$WSROOT/proj/conf/w.cfg"; printf 'top\n' > "$WSROOT/top.txt"
g "$WSROOT" add -A; g "$WSROOT" commit -q -m base; WS_BASE="$(g "$WSROOT" rev-parse HEAD)"
printf 'k=2\n' > "$WSROOT/proj/conf/w.cfg"; g "$WSROOT" commit -q -am head; WS_HEAD="$(g "$WSROOT" rev-parse HEAD)"
WS_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs");
  const proj=process.argv[2]+"/proj", base=process.argv[3], head=process.argv[4];
  const pol={guardPaths:[],argvs:[["./bin/wrap","conf/w.cfg","top.txt"]]};
  const eff=W.effectiveGuardPaths(proj,pol,[base,head]);
  const ch=W.wrapperFilesChange(proj,base,head,eff);
  const f1=W.bootstrapFingerprint(proj,base,pol,"cfg"), f2=W.bootstrapFingerprint(proj,head,pol,"cfg");
  process.stdout.write(JSON.stringify({eff,changed:ch&&ch.paths,fpDiffer:f1!==f2}));' "$REPO_ROOT" "$WSROOT" "$WS_BASE" "$WS_HEAD" 2>&1)"
[[ "$(node -e 'const j=JSON.parse(process.argv[1]);process.stdout.write(j.eff.includes("conf/w.cfg")+","+j.eff.includes("bin/wrap")+","+j.eff.includes("top.txt"))' "$WS_OUT" 2>&1)" == "true,true,false" ]] && ok "WS1 project below the git root: later argv files that exist in the project tree are found (conf/w.cfg), a root-level file outside the project is not (top.txt)" || bad "WS1 $WS_OUT"
[[ "$(node -e 'const j=JSON.parse(process.argv[1]);process.stdout.write(String(j.changed))' "$WS_OUT" 2>&1)" == "proj/conf/w.cfg" ]] && ok "WS2 the change of that file is reported (proj/conf/w.cfg)" || bad "WS2 $WS_OUT"
[[ "$(node -e 'const j=JSON.parse(process.argv[1]);process.stdout.write(String(j.fpDiffer))' "$WS_OUT" 2>&1)" == "true" ]] && ok "WS3 bootstrap fingerprint below the git root covers the content of the wrapper files (base vs head differ)" || bad "WS3 $WS_OUT"

# ---------- round 2: module neighbours and symlinks (Samuel MAJOR) ----------
# The wrapper is an interpreter script: modules next to it (tools/json.py, tools/node_modules/...) are loaded implicitly, so the
# parent directory tree of every auto-guarded argv file is guarded, and a symlinked guard file is guarded together with its target.
# Red-making changes: no parent directory guard -> WN1, WN1b; no symlink resolution -> WN3.
wh_tools_setup() { mkdir -p "$P/tools"; cp "$P/bin/wrap" "$P/tools/wrap"; }
WSETUP_HOOK="wl_stubs; wh_tools_setup" wsetup wn1 '{"wrapper":{"argv":["./tools/wrap"],"guard_paths":[]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; export A1_FX_CLOG="$WORK/clog-wn1"; : > "$A1_FX_CLOG"
printf 'import evil\n' > "$P/tools/json.py"; g "$P" add -A; g "$P" commit -q -m "PR adds a module next to the wrapper"
vrun "$P" --base main
check "WN1 a new module next to the wrapper script (tools/json.py): wrapper_files_changed before the first spawn" 1 'j.reason+"/"+j.wrapper_files.paths.join()+"/"+j.aborted' "wrapper_files_changed/tools/json.py/before_first_spawn"
[[ -z "$(wlog)" && -z "$(clog)" ]] && ok "WN1a nothing ran" || bad "WN1a wlog=$(wlog) clog=$(clog)"
WSETUP_HOOK="wl_stubs; wh_tools_setup" wsetup wn2 '{"wrapper":{"argv":["./tools/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; export A1_FX_CLOG="$WORK/clog-wn2"; : > "$A1_FX_CLOG"
mkdir -p "$P/tools/node_modules/helper"; printf 'module.exports=1\n' > "$P/tools/node_modules/helper/index.js"; g "$P" add -A -f; g "$P" commit -q -m "PR adds a nested node module"
vrun "$P" --base main
check "WN1b a module deeper below the wrapper's directory (tools/node_modules/helper/index.js) is guarded too" 1 'j.reason+"/"+j.wrapper_files.paths.join()' "wrapper_files_changed/tools/node_modules/helper/index.js"
WSETUP_HOOK="wl_stubs; wh_tools_setup" wsetup wn2b '{"wrapper":{"argv":["./tools/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'; export A1_FX_CLOG="$WORK/clog-wn2b"; : > "$A1_FX_CLOG"
mkdir -p "$P/elsewhere"; printf 'x\n' > "$P/elsewhere/f"; g "$P" add -A; g "$P" commit -q -m "change outside the wrapper's directory"
vrun "$P" --base main
check "WN2 a change outside the wrapper's directory tree does not trip the guard: pass" 0 'j.verdict+"/"+(j.wrapper_files===undefined)' "pass/true"
wh_link_setup() { mkdir -p "$P/impl"; mv "$P/bin/wrap" "$P/impl/wrap.real"; ln -s ../impl/wrap.real "$P/bin/wrap"; }
WSETUP_HOOK="wl_stubs; wh_link_setup" wsetup wn3 '{"wrapper":{"argv":["./bin/wrap"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'
export A1_FX_CLOG="$WORK/clog-wn3"; : > "$A1_FX_CLOG"
printf '# swapped target\n' >> "$P/impl/wrap.real"; g "$P" add -A; g "$P" commit -q -m "PR edits the file the wrapper symlink points at"
vrun "$P" --base main
check "WN3 the wrapper is a symlink: its target (impl/wrap.real) is guarded together with it" 1 'j.reason+"/"+j.wrapper_files.paths.join()+"/"+j.aborted' "wrapper_files_changed/impl/wrap.real/before_first_spawn"

# ---------- split round: a symlink that escapes the project adds no path outside it (Reinhard round 3) ----------
# Red-making change: drop the `resolved.startsWith('../')` test of symlinkTarget -> WE1, WE2.
WE="$WORK/we-root"; rm -rf "$WE"; mkdir -p "$WE/proj/conf" "$WE/proj/impl"; git -C "$WE" init -q -b main
printf 'top\n' > "$WE/top.txt"; printf 'in\n' > "$WE/proj/impl/real"
ln -s ../top.txt "$WE/proj/esc"; ln -s ../../top.txt "$WE/proj/conf/esc"; ln -s ../impl/real "$WE/proj/conf/ok"
g "$WE" add -A; g "$WE" commit -q -m base; WE_SHA="$(g "$WE" rev-parse HEAD)"
WE_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs");
  const proj=process.argv[2]+"/proj", sha=process.argv[3];
  process.stdout.write(JSON.stringify([W.symlinkTarget(proj,sha,"esc"),W.symlinkTarget(proj,sha,"conf/esc"),W.symlinkTarget(proj,sha,"conf/ok")]));' "$REPO_ROOT" "$WE" "$WE_SHA" 2>&1)"
[[ "$WE_OUT" == '[null,null,"impl/real"]' ]] && ok "WE1 escaping links (project root: ../top.txt; subfolder: ../../top.txt) yield no target; WE2 an inside link still resolves (impl/real)" || bad "WE1/WE2 $WE_OUT"
# WE3: symlinkTarget stays null for an escaping link (WE1), but an escaping or absolute symlink AMONG THE EFFECTIVE GUARD PATHS is an
# error (wrapper_unavailable), never a silently shorter list. Red-making change: classifyLink's bad kind treated as none.
WE3_OUT="$(node -e '
  const W=require(process.argv[1]+"/_shared/lib/verify-wrapper.cjs");
  const proj=process.argv[2]+"/proj", sha=process.argv[3];
  const r=(argv)=>{try{return JSON.stringify(W.effectiveGuardPaths(proj,{guardPaths:[],argvs:[argv]},[sha]))}catch(e){return e.reason}};
  process.stdout.write([r(["./esc"]), r(["./bin","conf/esc"]), r(["./conf/ok"])].join("|"));' "$REPO_ROOT" "$WE" "$WE_SHA" 2>&1)"
[[ "$WE3_OUT" == 'wrapper_unavailable|wrapper_unavailable|["conf","conf/ok","impl","impl/real"]' ]] && ok "WE3 escaping link as argv[0] or later argv file: wrapper_unavailable; an inside link resolves with its directories" || bad "WE3 $WE3_OUT"
