# shellcheck shell=bash
# Wave 2 (spec 033): `verify map init|check|sync`. Mutation proofs live here, not in run-tests.sh (a shared file of Wave 1).
# Inputs: corpus/map-a1-tools.cjs.txt is a byte-exact EXCERPT of the REAL _shared/a1-tools.cjs (`sed -n 407,801p`: function main()
# through the closing `emitExit(0, ...)`, i.e. the whole dispatcher chain with its 41 `group ===` branches, their require lines and the
# unknown-group usage branch; the file header, help text and helper functions are left out because the derivation reads none of them
# and their prose trips a realpath-check surface signature). It is still copied, not derived; I-live compares it with the live file. And corpus/map-lib-files.txt a copy of the
# real _shared/lib listing; fixtures plant one extra dispatcher branch or delete a module by text edit (corpus/map-helpers.sh).
# The expected group list comes from a grep of the dispatcher text, never from the derivation under test.
#
# Measured red 2026-12-02 (snapshot copy of _shared + _test-fixtures, ONE production change, suite run; case groups that went red):
#   verify-map-derive.cjs splitBranches(): dispatcher chain end not cut (tail require attributed to the last group) : I-print
#   verify-map-derive.cjs deriveGroups(): help-<g>.cjs / <g>-*.cjs fallback removed                      : I-print, D-clean, D-missing, D-sync (+4 more groups)
#   verify-map-derive.cjs deriveGroups(): modules named by `require(path.join(__dirname,'lib',..))` ignored : I-print, I-no-secret, D-missing, D-sync
#   verify-map-cli.cjs proposedEntry(): title reads process.env.A1_FX_SECRET                              : I-no-secret, D-no-secret
#   verify-map-cli.cjs cmdInit(): existing-map check disabled (--write overwrites)                        : I-exists (5 cases)
#   verify-map-cli.cjs cmdInit(): plain init also writes the file                                         : I-print, I-write, I-exists, I-config
#   verify-map-cli.cjs cmdCheck(): check rewrites the map                                                 : D-stale, D-reach, D-both (compact map bytes change)
#   verify-map-cli.cjs staleFindings(): paths_match_nothing rule removed                                  : D-stale, D-both, D-sync, D-prune
#   verify-map-cli.cjs staleFindings(): reach_unresolvable rule removed                                   : D-reach (4 cases)
#   verify-map-cli.cjs reachResolvable(): PATH hit without the executable-bit check                       : D-reach
#   verify-map-cli.cjs missingFindings(): finding dropped                                                 : D-missing, D-both, D-sync, D-prune
#   verify-map-cli.cjs missingFindings(): covered by entry id instead of entry paths                      : D-missing, D-sync
#   verify-map-cli.cjs cmdCheck(): always exit 0                                                          : D-stale, D-reach, D-both
#   verify-map-cli.cjs cmdSync(): file rewritten even when nothing changed                                : D-prune (compact map must stay byte-identical)
#   verify-map-cli.cjs cmdSync(): --prune ignored                                                         : D-prune
#   verify-map-cli.cjs cmdSync(): stale entries removed without --prune                                   : D-prune, D-sync
#   verify-map-cli.cjs proposedEntry(): id collision not suffixed                                         : D-sync (collision)
#   verify-map-cli.cjs proposedEntry(): `proposed: true` dropped                                          : D-sync, I-print
#   verify-map-cli.cjs cmdInit(): non-atomic write leaving a temp file                                    : I-write
#   verify-map-cli.cjs parseArgs(): --write accepted on check/sync                                        : D-usage
#   verify-map-cli.cjs parseArgs(): --prune accepted on init/check                                       : D-usage, I-usage
# Cases D-*: `verify map check` and `verify map sync` (FR-009, FR-005). Sourced by run-tests.sh. Helpers: corpus/map-helpers.sh.
. "$CORPUS/map-helpers.sh"

# D-clean: a fresh init map on an unchanged fixture is clean (exit 0, no findings, read-only)
mk_fx dp; vm init --write; BEFORE="$(tree_sha)"
vm check
NGROUPS="$(groups_independent | tr ',' '\n' | wc -l | tr -d ' ')"
check "D-proposed a fresh init map is not clean: exit 1, every entry is listed as proposed, none stale or missing (PR #158 review M1)" 'j.ok+"|"+j.proposed.length+"|"+j.stale.length+"|"+j.missing.length' "false|$NGROUPS|0|0"
[[ $RC -eq 1 && "$(tree_sha)" == "$BEFORE" ]] && ok "D-proposed rc 1 and the tree is byte-identical" || bad "D-proposed rc=$RC"
edit_fx_map 'f[0].reach=["true"]; f[0].expect={exit:0}; delete f[0].proposed'; vm check
check "D-proposed an entry that got its reach leaves the proposed list" 'j.proposed.includes("analyze")+"|"+j.proposed.length' "false|$((NGROUPS - 1))"
mk_fx dc; vm init --write; settle_fx_map; BEFORE="$(tree_sha)"
vm check
check "D-clean exits 0 with no stale, missing or proposed entry" 'j.ok+"|"+j.stale.length+"|"+j.missing.length+"|"+j.proposed.length' "true|0|0|0"
[[ $RC -eq 0 && "$(tree_sha)" == "$BEFORE" ]] && ok "D-clean rc 0 and tree byte-identical" || bad "D-clean rc=$RC"

# D-stale: a deleted module -> exactly that entry is stale (paths match nothing); nothing else reported
mk_fx ds; vm init --write; compact_fx_map; rm "$P/_shared/lib/cost.cjs"; BEFORE="$(tree_sha)"
vm check
check "D-stale deleted module: exactly one finding, the cost entry, reason paths_match_nothing" 'j.stale.length+"|"+j.stale[0].id+"|"+j.stale[0].reasons.join(",")+"|"+j.missing.length' "1|cost|paths_match_nothing|0"
[[ $RC -eq 1 && "$(tree_sha)" == "$BEFORE" ]] && ok "D-stale rc 1 and nothing written (tree sha identical)" || bad "D-stale rc=$RC"

# D-reach: unresolvable reach[0] is stale; argv on PATH, repo-relative existing path and absolute path are fine
mk_fx dr; vm init --write
edit_fx_map 'const set=(i,r)=>{f[i].reach=r; f[i].expect={exit:0}; delete f[i].proposed;}; set(0,["no-such-exe-zzz","x"]); set(1,["bin/nope"]); set(2,["node","-v"]); set(3,["bin/real-exe"]); set(4,["/bin/sh"]); set(5,["_shared/lib"])'
compact_fx_map; BEFORE="$(sha "$MAP")"; vm check
check "D-reach unresolvable names (not on PATH, missing repo path) are stale with reach_unresolvable" 'j.stale.map(s=>s.id+":"+s.reasons.join(",")).join(" ")' "analyze:reach_unresolvable check:reach_unresolvable"
check "D-reach controls: node (PATH), bin/real-exe (repo-relative), /bin/sh (absolute) and a directory path resolve" 'j.stale.length' "2"
[[ $RC -eq 1 && "$(sha "$MAP")" == "$BEFORE" ]] && ok "D-reach rc 1, map byte-unchanged" || bad "D-reach rc=$RC"
# a non-executable file on PATH does not count
mkdir -p "$WORK/pathdir"; printf 'x' > "$WORK/pathdir/plainfile"
edit_fx_map 'f[2].reach=["plainfile","a"]'
OUT="$(cd "$P" && PATH="$WORK/pathdir:$PATH" node "$TOOLS" verify map check --project "$P" 2>/dev/null)"; RC=$?
check "D-reach a non-executable file on PATH is unresolvable" 'j.stale.map(s=>s.id).join(",")' "analyze,check,checklist"

# D-both: two stale + two missing give exactly those four findings, exit 1, and nothing is written
mk_fx db; vm init --write; compact_fx_map; rm "$P/_shared/lib/cost.cjs" "$P/_shared/lib/pack.cjs"
add_group newgrp newgrp-core.cjs; add_group othergrp othergrp-main.cjs; BEFORE="$(tree_sha)"
vm check
check "D-both exactly N=2 stale (cost, pack)" 'j.stale.map(s=>s.id).sort().join(",")' "cost,pack"
check "D-both exactly M=2 missing (newgrp, othergrp) with their module" 'j.missing.map(m=>m.group+"="+m.paths.join("+")).sort().join(",")' "newgrp=_shared/lib/newgrp-core.cjs,othergrp=_shared/lib/othergrp-main.cjs"
[[ $RC -eq 1 && "$(tree_sha)" == "$BEFORE" ]] && ok "D-both rc 1 and the tree is byte-identical (check is read-only)" || bad "D-both rc=$RC"

# D-missing: a new branch alone -> missing only; a new module in an existing group -> that group missing with just the module
mk_fx dm; vm init --write; add_group fresh fresh-one.cjs; vm check
check "D-missing new dispatcher branch: one missing finding, zero stale" 'j.missing.length+"|"+j.missing[0].group+"|"+j.stale.length' "1|fresh|0"
mk_fx dm2; vm init --write; : > "$P/_shared/lib/verify-brandnew.cjs"; vm check
check "D-missing new module of an existing group: that group is missing with only the uncovered module" 'j.missing.length+"|"+j.missing[0].group+"|"+j.missing[0].paths.join(",")' "1|verify|_shared/lib/verify-brandnew.cjs"
mk_fx dm3; vm init --write; settle_fx_map; : > "$P/_shared/lib/io-extra-helper.cjs"; vm check
[[ $RC -eq 0 ]] && ok "D-missing a shared helper (no group prefix, not required by a branch) is not feature code" || bad "D-missing helper reported (rc=$RC)"
# an owner entry whose glob covers the new module clears the finding (coverage uses the entry paths, not ids)
mk_fx dm4; vm init --write; settle_fx_map; add_group fresh fresh-one.cjs; edit_fx_map 'f.push({id:"owner-fresh",title:"t",kind:"cli",paths:["_shared/lib/fresh-*.cjs"],reach:["true"],expect:{exit:0}})'; vm check
[[ $RC -eq 0 ]] && ok "D-missing a glob that covers the new module clears the finding" || bad "D-missing glob not honoured (rc=$RC)"

# D-uncovered: a CLI file no entry maps is reported under `uncovered` (report only: the exit code stays 0); covered files and non-CLI files are not (PR #158 review M4)
mk_fx du2; vm init --write; settle_fx_map; vm check
check "D-uncovered control: a settled map is clean and a mapped module is not listed" 'j.ok+"|"+j.uncovered.includes("_shared/lib/cost.cjs")+"|"+j.uncovered.includes("_shared/lib/io-extra-helper.cjs")' "true|false|false"
: > "$P/_shared/lib/io-extra-helper.cjs"; : > "$P/_shared/notes.md"; mkdir -p "$P/_shared/sub"; : > "$P/_shared/sub/deep.cjs"; vm check
check "D-uncovered an unmapped helper (also a nested one) is listed, a non-.cjs file under _shared is not" 'j.uncovered.includes("_shared/lib/io-extra-helper.cjs")+"|"+j.uncovered.includes("_shared/sub/deep.cjs")+"|"+j.uncovered.includes("_shared/notes.md")' "true|true|false"
[[ $RC -eq 0 ]] && ok "D-uncovered it is a report: check stays exit 0" || bad "D-uncovered rc=$RC"
edit_fx_map 'f[0].paths=[...f[0].paths,"_shared/lib/io-extra-helper.cjs"]'; vm check
check "D-uncovered an entry glob that covers the file removes it from the list" 'j.uncovered.includes("_shared/lib/io-extra-helper.cjs")' "false"

# D-nomap / bad map: exit 2 (no map, bad json, unsupported kind naming the kind - FR-005)
mk_fx dn; vm check; check "D-nomap check without a map is no_map" 'j.error' "no_map"
[[ $RC -eq 2 ]] && ok "D-nomap exit 2" || bad "D-nomap rc=$RC"
mk_fx dk; vm init --write; edit_fx_map 'f[1].kind="web"'; BEFORE="$(sha "$MAP")"; vm check
check "D-kind check on a web entry is unsupported_kind naming the kind" 'j.error+"|"+/"web"/.test(j.message)' "unsupported_kind|true"
[[ $RC -eq 2 && "$(sha "$MAP")" == "$BEFORE" ]] && ok "D-kind exit 2, map unchanged" || bad "D-kind rc=$RC"
printf '{not json' > "$MAP"; vm check; [[ $RC -eq 2 ]] && check "D-kind malformed map is bad_map" 'j.error' "bad_map" || bad "D-kind bad json rc=$RC"
mk_fx du; vm init --write; settle_fx_map; vm check; [[ $RC -eq 0 ]] && ok "D-usage control: check on a clean map is exit 0" || bad "D-usage control rc=$RC"
vm check --write; [[ $RC -eq 2 ]] && ok "D-usage --write on check is exit 2" || bad "D-usage rc=$RC"
vm sync --write; [[ $RC -eq 2 ]] && ok "D-usage --write on sync is exit 2" || bad "D-usage sync write rc=$RC"
vm check --prune; [[ $RC -eq 2 ]] && ok "D-usage --prune on check is exit 2" || bad "D-usage check prune rc=$RC"

# D-sync: adds proposed entries for the missing, keeps stale unless --prune, idempotent (D-sync-twice)
mk_fx dy; vm init --write; rm "$P/_shared/lib/cost.cjs"; add_group newgrp newgrp-core.cjs; add_group othergrp othergrp-main.cjs
edit_fx_map 'f[0].reach=["true"]; f[0].expect={exit:0}; f[0].title="owner title"; delete f[0].proposed'; EDITED="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1]));process.stdout.write(JSON.stringify(m.features[0]))' "$MAP")"
vm sync
check "D-sync adds exactly the M=2 missing groups as entries and removes nothing" 'j.changed+"|"+j.added.sort().join(",")+"|"+j.removed.length+"|"+j.stale_kept.join(",")' "true|newgrp,othergrp|0|cost"
lm
check "D-sync added entries are proposed:true, kind cli, no reach, with the module path" 'const f=j.map.features.filter(x=>x.id==="newgrp"||x.id==="othergrp"); f.length+"|"+f.every(x=>x.proposed===true&&x.kind==="cli"&&!("reach" in x))+"|"+f.find(x=>x.id==="newgrp").paths.join(",")' "2|true|_shared/lib/newgrp-core.cjs"
check "D-sync the stale entry stays without --prune, existing entries are kept" 'j.map.features.some(f=>f.id==="cost")+"|"+j.map.features.length' "true|$(groups_independent | tr "," "\n" | wc -l | tr -d " ")"
GOT="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1]));process.stdout.write(JSON.stringify(m.features[0]))' "$MAP")"
[[ "$GOT" == "$EDITED" ]] && ok "D-sync an owner-filled entry is unchanged" || bad "D-sync changed an owner entry"
BEFORE="$(sha "$MAP")"; vm sync
check "D-sync-twice second sync adds zero entries and reports changed false" 'j.changed+"|"+j.added.length+"|"+j.removed.length' "false|0|0"
[[ "$(sha "$MAP")" == "$BEFORE" ]] && ok "D-sync-twice map file byte-identical after the second sync" || bad "D-sync-twice file changed"
vm check; check "D-sync after sync the missing findings are gone, the stale one remains" 'j.missing.length+"|"+j.stale.map(s=>s.id).join(",")' "0|cost"
vm sync --prune
check "D-prune removes exactly the stale entry" 'j.removed.join(",")+"|"+j.added.length+"|"+j.changed' "cost|0|true"
lm; check "D-prune the entry is gone and the other entries remain" 'j.map.features.some(f=>f.id==="cost")+"|"+j.map.features.some(f=>f.id==="newgrp")' "false|true"
settle_fx_map; vm check; [[ $RC -eq 0 ]] && ok "D-prune the map is clean afterwards (check exit 0)" || bad "D-prune check rc=$RC"
# sync on an already clean map leaves the file byte-identical even with --prune (no rewrite, key order kept)
compact_fx_map; BEFORE="$(sha "$MAP")"; vm sync --prune; [[ $RC -eq 0 && "$(sha "$MAP")" == "$BEFORE" ]] && ok "D-prune on a clean map does not rewrite the file" || bad "D-prune rewrote a clean map"
# id collision: an entry already named like the group but not covering the new module gets a suffixed id
mk_fx dx; vm init --write; : > "$P/_shared/lib/verify-brandnew.cjs"; vm sync
check "D-sync id collision: the new entry for group verify takes id verify-2" 'j.added.join(",")' "verify-2"
settle_fx_map; vm check; [[ $RC -eq 0 ]] && ok "D-sync collision case is clean afterwards" || bad "D-sync collision check rc=$RC"
# sync without a map is no_map (exit 2) and creates nothing
mk_fx dz; vm sync; [[ $RC -eq 2 && ! -e "$MAP" ]] && ok "D-sync without a map is exit 2 and creates no file" || bad "D-sync no map rc=$RC"

# D-no-secret: check and sync never print or write an environment value
SENT="sentinel-$$-$RANDOM-secret"
mk_fx dq; vm init --write; add_group newgrp newgrp-core.cjs
A1_FX_SECRET="$SENT" vm check; S1="$OUT$ERR"
A1_FX_SECRET="$SENT" vm sync; S2="$OUT$ERR$(cat "$MAP")"
[[ "$S1$S2" != *"$SENT"* ]] && ok "D-no-secret check and sync output and map never contain the planted env value" || bad "D-no-secret sentinel leaked"
