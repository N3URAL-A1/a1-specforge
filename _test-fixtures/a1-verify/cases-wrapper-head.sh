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
printf 'y\n' >> "$P/bin/other"; g "$P" add -A; g "$P" commit -q -m "head changes a file that no argv element names"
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
# (the bootstrap necessarily runs the head wrapper, inside the outer sandbox by contract; what the later swap must not keep is the verdict pass)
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
