# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, Wave 3: FR-007, FR-008, FR-012, FR-013, FR-014).
# Uses the suite helpers (newproj, stub, cfg, seal, check, g, vrun, ok, bad, WORK, TOOLS, REPO_ROOT) and wrapper-lib.sh.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
. "$REPO_ROOT/_test-fixtures/a1-verify/wrapper-lib.sh"

wl_stubs() { wlstub ok 0; wlstub ok2 0; }
wcs() { WSETUP_HOOK="${WCS_HOOK:-wl_stubs}" wsetup "$1" "$2"; export A1_FX_CLOG="$WORK/clog-$1"; : > "$A1_FX_CLOG"; }
CMD_A='{"id":"a","argv":["./bin/ok"]}'
CMD_B='{"id":"b","argv":["./bin/ok2"]}'
W2AP='{"argv":["./bin/wrap2"],"guard_paths":[]}'

# ---------- FR-007: head changes a base-declared wrapper ----------
wcs wc1 "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP}]}"
whead "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$W2AP}]}"
vrun "$P" --base main
check "WC1 head swaps a per-command wrapper: exit 1 verify_config_changed, field commands" 1 'j.reason+"/"+j.config_changed.fields.join()' "verify_config_changed/commands"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "WC1b both sides ran the base wrapper; wrap2 never acted" || bad "WC1b log: $(wlog)"
WC1FP="$(js 'j.config_changed.fingerprint')"
wdisp "$WC1FP"
vrun "$P" --base main
check "WC1c a committed upheld config_change disposition clears the change: exit 0" 0 'j.verdict+"/"+j.config_changed.dispositioned' "pass/true"

# ---------- FR-008: guard_paths ----------
guard_head() { printf '# changed by the PR\n' >> "$P/bin/wrap"; g "$P" add -A; g "$P" commit -q -m "head touches the wrapper script"; }
wcs wc2 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
wcommit_head
vrun "$P" --base main
check "WC2 guard file unchanged: pass, no wrapper_files record" 0 'j.verdict+"/"+(j.wrapper_files===undefined)' "pass/true"
wcs wc2b "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
guard_head
vrun "$P" --base main
check "WC2b guard_paths file changed in head: exit 1, reason wrapper_files_changed (guard_paths_changed)" 1 'j.reason+"/"+j.wrapper_files.paths.join()+"/"+j.wrapper_files.dispositioned' "wrapper_files_changed/bin/wrap/false"
WC2FP="$(js 'j.wrapper_files.fingerprint')"
check "WC2c the report carries a verify-config fingerprint" 1 'j.wrapper_files.fingerprint.startsWith("verify-config:.a1/verify.json:")' "true"
wdisp "$WC2FP" fx fx
vrun "$P" --base main
check "WC2d a disposition reviewed by its own author does not clear it: exit 1" 1 'j.reason+"/"+j.wrapper_files.dispositioned' "wrapper_files_changed/false"
wcs wc2e "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
guard_head
vrun "$P" --base main; WC2EFP="$(js 'j.wrapper_files.fingerprint')"
wdisp "$WC2EFP"
vrun "$P" --base main
check "WC2e committed, upheld, not self-reviewed disposition naming the fingerprint: exit 0" 0 'j.verdict+"/"+j.wrapper_files.dispositioned' "pass/true"
printf '# changed again\n' >> "$P/bin/wrap"; g "$P" commit -q -am "wrapper changes once more"
vrun "$P" --base main
check "WC2f the wrapper file changes again: the old disposition no longer matches (new fingerprint), exit 1" 1 "j.reason+\"/\"+(j.wrapper_files.fingerprint!==\"$WC2EFP\")" "wrapper_files_changed/true"
# a file outside guard_paths changing is not a wrapper change
wcs wc2g "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
mkdir -p "$P/other"; printf '# other\n' > "$P/other/wrap2"; g "$P" add -A; g "$P" commit -q -m "unguarded script (outside the wrapper's directory tree, which is guarded as a whole)"
vrun "$P" --base main
check "WC2g a script outside guard_paths changed: pass" 0 'j.verdict' "pass"

# ---------- FR-012 / FR-013 / FR-014: bootstrap ----------
# bootstrap_no_base_config: the base has no verify.json at all, the head adds one with a wrapper
wcs wc3 ""
whead "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
vrun "$P" --base main
check "WC3 bootstrap_no_base_config: base_side base_skipped_bootstrap, base_pass_count 0, exit 1 verify_config_first" 1 'j.base_side+"/"+j.base_pass_count+"/"+j.reason' "base_skipped_bootstrap/0/verify_config_first"
[[ "$(wlog)" == "head|./bin/wrap -- ./bin/ok;" && "$(clog)" == "ok;" ]] && ok "WC3b no base invocation; the head side ran once, wrapped with the head wrapper" || bad "WC3b wlog=$(wlog) clog=$(clog)"
check "WC3c nothing about the skipped base counts as a comparison (no pre_existing_red, base cache none)" 1 'j.pre_existing_red.length+"/"+j.cache.base' "0/none"
wdisp "$(js 'j.config_changed.fingerprint')"
vrun "$P" --base main
check "WC3d verdict pass only with the upheld config_change disposition (FR-014): exit 0, still base_skipped_bootstrap" 0 'j.verdict+"/"+j.base_side+"/"+j.base_pass_count' "pass/base_skipped_bootstrap/0"

# bootstrap_branch_head_wrapper: the base has a command set and no wrapper, the head declares one
wcs wc4 "{\"commands\":[$CMD_A]}"
whead "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
vrun "$P" --base main
check "WC4 bootstrap_branch_head_wrapper: base_side base_skipped_bootstrap, exit 1 verify_config_changed" 1 'j.base_side+"/"+j.reason+"/"+j.config_changed.fields.join()' "base_skipped_bootstrap/verify_config_changed/wrapper"
[[ "$(wlog)" == "head|./bin/wrap -- ./bin/ok;" && "$(clog)" == "ok;" ]] && ok "WC4b the bare base command never ran; head ran once through the head wrapper" || bad "WC4b wlog=$(wlog) clog=$(clog)"

# bootstrap_with_command_change: head also changes the command set; both reported, the skip still applies
wcs wc5 "{\"commands\":[$CMD_A]}"
whead "{\"wrapper\":$WAP,\"commands\":[$CMD_A,$CMD_B]}"
vrun "$P" --base main
check "WC5 bootstrap_with_command_change: both fields reported, skip applies" 1 'j.base_side+"/"+j.config_changed.fields.join()' "base_skipped_bootstrap/commands,wrapper"
[[ "$(wlog)" == "head|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok2;" ]] && ok "WC5b head side wrapped, no base invocation" || bad "WC5b log: $(wlog)"

# base_w1_head_w2_runs_w1: the exception never applies when the base declares a wrapper
wcs wc6 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
whead "{\"wrapper\":$W2AP,\"commands\":[$CMD_A]}"
vrun "$P" --base main
check "WC6 base_w1_head_w2_runs_w1: verify_config_changed (field wrapper), base side ran (no base_side marker)" 1 'j.reason+"/"+j.config_changed.fields.join()+"/"+j.base_side' "verify_config_changed/wrapper/undefined"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "WC6b W1 on base and head, W2 never acted" || bad "WC6b log: $(wlog)"

# per-command-only base wrapper, head adds a top-level one: the exception stays off
wcs wc7 "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP}]}"
whead "{\"wrapper\":$W2AP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP}]}"
vrun "$P" --base main
check "WC7 per-command wrapper at base, top-level added at head: no bootstrap, base side ran" 1 'j.reason+"/"+j.base_side' "verify_config_changed/undefined"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "WC7b the base declaration governs both sides" || bad "WC7b log: $(wlog)"

# a base wrapper without any command set: the head commands have no base wrapper to run under -> refused, nothing runs
wcs wc8 "{\"wrapper\":$WAP}"
whead "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
vrun "$P" --base main
check "WC8 base declares a wrapper but no command set: exit 2 wrapper_missing, nothing ran" 2 'j.error' "wrapper_missing"
[[ -z "$(wlog)" && -z "$(clog)" ]] && ok "WC8b nothing ran" || bad "WC8b wlog=$(wlog) clog=$(clog)"
