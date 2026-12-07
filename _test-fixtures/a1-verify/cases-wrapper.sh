# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, Wave 1: FR-001, FR-002, FR-003, FR-009, FR-010).
# Uses the suite helpers: newproj, stub, cfg, seal, check, check_rc, g, vrun, ok, bad, WORK, TOOLS, REPO_ROOT.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Recording stub: bin/wrap is the wrapper. It logs `<side>|<its whole argv>` into $A1_FX_WLOG and then runs the
# command after `--`. side = base | head (the git-archive snapshot the call runs in) | live (no snapshot).
# The expected log lines are `[...wrapper.argv, "--", ...command.argv]` exactly.
#
# Planted-defect proofs are recorded in the wave report (defect re-inserted, case named).

. "$REPO_ROOT/_test-fixtures/a1-verify/wrapper-lib.sh"

# W1: top-level wrapper, two commands, base and head: 4 executions, all wrapped with the same wrapper
wsetup w1 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]},{\"id\":\"b\",\"argv\":[\"./bin/ok2\",\"x y\"]}]}"
wcommit_head
vrun "$P" --base main
check "W1 top-level wrapper: pass" 0 'j.verdict' "pass"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;base|./bin/wrap -- ./bin/ok2 x y;head|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok2 x y;" ]] && ok "W1b stub log: [...wrapper.argv, --, ...argv] for all 4 executions, none bare" || bad "W1b log: $(wlog)"
check "W1c record keeps the bare command argv and id (the wrapper is not part of the id)" 0 'j.commands.map(c=>c.id).join(",")' "a,b"

# W2: per-command wrapper replaces the top-level one for that command only
wsetup w2 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":{\"argv\":[\"./bin/wrap2\",\"--tag\"]}},{\"id\":\"b\",\"argv\":[\"./bin/ok2\"]}]}"
wcommit_head
vrun "$P" --base main
check "W2 per-command override: pass" 0 'j.verdict' "pass"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok2;base|./bin/wrap2 --tag -- ./bin/ok;head|./bin/wrap -- ./bin/ok2;head|./bin/wrap2 --tag -- ./bin/ok;" ]] && ok "W2b a: its own wrapper (with its extra arg), b: the top-level wrapper, on both sides" || bad "W2b log: $(wlog)"

# W3: base-only resolution (FR-002): the head rewrites / removes / adds the wrapper key, the executed argv stays the base's
wsetup w3 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"
printf '%s\n' '{"wrapper":{"argv":["./bin/wrap2"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}' > "$P/.a1/verify.json"; g "$P" commit -q -am "head rewrites the wrapper"
vrun "$P" --base main
check "W3 head swaps the wrapper: exit 1 verify_config_changed (field wrapper)" 1 'j.reason+"/"+j.config_changed.fields.join()' "verify_config_changed/wrapper"
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "W3b both sides ran the BASE wrapper, wrap2 never acted" || bad "W3b log: $(wlog)"
wsetup w3c "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"
printf '%s\n' '{"commands":[{"id":"a","argv":["./bin/ok"]}]}' > "$P/.a1/verify.json"; g "$P" commit -q -am "head removes the wrapper"
vrun "$P" --base main
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "W3c head removes the wrapper: both sides still wrapped" || bad "W3c log: $(wlog)"
check "W3d removal is reported as a config change in field wrapper" 1 'j.config_changed.fields.join()' "wrapper"
wsetup w3e "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":{\"argv\":[\"./bin/wrap\"]}}]}"
printf '%s\n' '{"wrapper":{"argv":["./bin/wrap2"]},"commands":[{"id":"a","argv":["./bin/ok"],"wrapper":{"argv":["./bin/wrap"]}}]}' > "$P/.a1/verify.json"; g "$P" commit -q -am "head adds a top-level wrapper"
vrun "$P" --base main
[[ "$(wlog)" == "base|./bin/wrap -- ./bin/ok;head|./bin/wrap -- ./bin/ok;" ]] && ok "W3e per-command wrapper in base, head adds a top-level one: base declaration governs" || bad "W3e log: $(wlog)"

# W3f: each-glob suites take the top-level wrapper, on the head side too (re-expanded on the HEAD tree)
mk_suite_a() { mkdir -p "$P/suites/a"; printf 'exit 0\n' > "$P/suites/a/run.sh"; }
WSETUP_HOOK=mk_suite_a wsetup w3f "{\"wrapper\":$WAP,\"each\":\"suites/*/run.sh\",\"argv_prefix\":[\"bash\"]}"
mkdir -p "$P/suites/b"; printf 'exit 0\n' > "$P/suites/b/run.sh"; g "$P" add -A; g "$P" commit -q -m "suite b"
vrun "$P" --base main
[[ "$(wlog)" == "base|./bin/wrap -- bash suites/a/run.sh;head|./bin/wrap -- bash suites/a/run.sh;head|./bin/wrap -- bash suites/b/run.sh;" ]] && ok "W3f each suites: wrapped on base (a) and on head (a plus the head-only b)" || bad "W3f log: $(wlog)"

# W4: invalid shapes are bad_config naming the key; nothing runs
badshape() { # badshape <label> <wrapper json> <where>
  wsetup "$1" "{\"wrapper\":$2,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"
  vrun "$P"
  check "W4 $1: exit 2 bad_config naming wrapper" 2 'j.error+"/"+/wrapper/.test(j.message)' "bad_config/true"
  [[ -z "$(wlog)" ]] && ok "W4 $1: nothing ran" || bad "W4 $1: log $(wlog)"
}
badshape w4a '{"argv":[]}'
badshape w4b '{"argv":["./bin/wrap",3]}'
badshape w4c '{"argv":["./bin/wrap",""]}'
badshape w4d '{"argv":["./bin/wrap"],"guard_paths":["/etc/passwd"]}'
badshape w4e '{"argv":["./bin/wrap"],"guard_paths":["bin/../../x"]}'
badshape w4f '"./bin/wrap"'
badshape w4g '["./bin/wrap"]'
badshape w4h '{"argv":["./bin/wrap"],"guard_paths":"bin/wrap"}'
badshape w4i '{"argv":["./bin/wrap"],"guard_paths":[7]}'
badshape w4j '{"argv":["./bin/wrap"],"surprise":true}'
badshape w4k '{"guard_paths":["bin/wrap"]}'
wsetup w4l "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":{\"argv\":[]}}]}"
vrun "$P"
check "W4l per-command invalid wrapper: exit 2 bad_config" 2 'j.error' "bad_config"

# W5: no opt-out (FR-009)
for optout in false null '{}' '0' '"none"'; do
  wsetup w5 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$optout}]}"
  vrun "$P"
  check "W5 per-command wrapper: $optout while a wrapper exists: exit 2 bad_config" 2 'j.error+"/"+/wrapper/.test(j.message)' "bad_config/true"
  [[ -z "$(wlog)" ]] && ok "W5 $optout: nothing ran" || bad "W5 $optout: log $(wlog)"
done

# W6: bash32 variants pass through unchanged after `--` (edge case wrapper_bash32_passthrough)
wsetup w6 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"suite-b32\",\"argv\":[\"/bin/bash\",\"./bin/ok\"]},{\"id\":\"suite-b5\",\"argv\":[\"bash\",\"./bin/ok\"]}]}"
wcommit_head
vrun "$P" --base main
[[ "$(wlog)" == "base|./bin/wrap -- /bin/bash ./bin/ok;base|./bin/wrap -- bash ./bin/ok;head|./bin/wrap -- /bin/bash ./bin/ok;head|./bin/wrap -- bash ./bin/ok;" ]] && ok "W6 wrapper_bash32_passthrough: /bin/bash argv follows -- unchanged, on both sides" || bad "W6 log: $(wlog)"

# W7: a repo without wrapper and without destructive_tests runs bare, exactly as before (FR-010)
wsetup w7 '{"commands":[{"id":"a","argv":["./bin/wrap","--","./bin/ok"]}]}'
vrun "$P"
check "W7 no wrapper key: pass, the command argv is run as written (the stub is the command here)" 0 'j.verdict+"/"+(j.reasons||[]).length' "pass/0"
[[ "$(wlog)" == "live|./bin/wrap -- ./bin/ok;" ]] && ok "W7b exactly one execution, argv untouched" || bad "W7b log: $(wlog)"

# W8: the cache key separates wrapped from bare (a bare cached result can never serve a wrapped run)
W8="$(node -e '
  const r=require(process.argv[1]+"/_shared/lib/verify-run.cjs"); const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const mk=(cfg)=>r.resolveCommands(process.argv[2], cfg, undefined, null).commands;
  const bare=mk({commands:[{id:"a",argv:["./bin/ok"]}]});
  const wrapped=mk({wrapper:{argv:["./bin/wrap"]},commands:[{id:"a",argv:["./bin/ok"]}]});
  const wrapped2=mk({wrapper:{argv:["./bin/wrap2"]},commands:[{id:"a",argv:["./bin/ok"]}]});
  const h=(c)=>vb.commandHash(c,"e");
  process.stdout.write([h(bare)!==h(wrapped), h(wrapped)!==h(wrapped2), h(wrapped)===h(mk({wrapper:{argv:["./bin/wrap"]},commands:[{id:"a",argv:["./bin/ok"]}]}))].join(","));' "$REPO_ROOT" "$P" 2>&1)"
[[ "$W8" == "true,true,true" ]] && ok "W8 commandHash: bare != wrapped, wrapper A != wrapper B, same wrapper stable" || bad "W8 $W8"

# W9: plain verify run (no --base) takes the wrapper from the working-tree file
wsetup w9 "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"
vrun "$P"
[[ "$(wlog)" == "live|./bin/wrap -- ./bin/ok;" ]] && ok "W9 verify run without --base: wrapped from the working-tree file" || bad "W9 log: $(wlog)"

# W10: golden hash. The commandHash of a fixed command set WITHOUT a wrapper is byte-for-byte the value that
# `git show origin/main:_shared/lib/verify-base.cjs` produced before spec 037 (computed from a git archive of origin/main
# inside the sandbox, 2026-12-07), so every cached result of a repo without a wrapper stays valid.
W10="$(node -e '
  const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const cmds=[{id:"a",argv:["./bin/ok","x y"],kind:"none",timeoutMs:60000},{id:"b",argv:["node","--test"],kind:"tap",timeoutMs:120000}];
  process.stdout.write(vb.commandHash(cmds,"e")+","+vb.commandHash(cmds,""));' "$REPO_ROOT" 2>&1)"
[[ "$W10" == "ee7a3c42ae214c959c227ebbcc84949f,a58f20d72f7a6c3aa219eb894ad01a5d" ]] && ok "W10 golden: commandHash without a wrapper equals the pre-037 value of origin/main" || bad "W10 got $W10"
W10b="$(node -e '
  const vb=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  const c={id:"a",argv:["./bin/ok","x y"],kind:"none",timeoutMs:60000};
  process.stdout.write([vb.commandHash([c],"e")===vb.commandHash([{...c,wrapper:null}],"e"), vb.commandHash([c],"e")!==vb.commandHash([{...c,wrapper:{argv:["w"],guard_paths:[]}}],"e")].join(","));' "$REPO_ROOT" 2>&1)"
[[ "$W10b" == "true,true" ]] && ok "W10b wrapper null == no wrapper key; a wrapper changes the hash" || bad "W10b got $W10b"
