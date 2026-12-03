# shellcheck shell=bash
# Mutation proofs for these cases: see the header of cases-map-check.sh.
# Cases I-*: `verify map init` (FR-003). Sourced by run-tests.sh. Helpers: corpus/map-helpers.sh.
. "$CORPUS/map-helpers.sh"

# I-print: one proposed entry per dispatcher group, no reach, nothing written
mk_fx ip; BEFORE="$(tree_sha)"; WANT="$(groups_independent)"
vm init; ONE="$OUT"
check "I-print exits 0, written false, no file" 'j.ok+"|"+j.written' "true|false"
[[ $RC -eq 0 && ! -e "$MAP" && ! -d "$P/.a1/verify" ]] && ok "I-print creates no map file and no directory" || bad "I-print wrote something (rc=$RC)"
[[ "$(tree_sha)" == "$BEFORE" ]] && ok "I-print leaves the whole tree byte-identical" || bad "I-print changed the tree"
check "I-print one entry per group: the group list equals the grep list of the dispatcher" 'j.map.features.map(f=>f.id).join(",")' "$WANT"
check "I-print every entry is proposed:true, kind cli, without reach and expect" 'j.map.features.every(f=>f.proposed===true&&f.kind==="cli"&&!("reach" in f)&&!("expect" in f))' "true"
check "I-print every entry has non-empty paths that all start with _shared/lib/ and name existing files" 'const fs=require("fs"); j.map.features.every(f=>f.paths.length>0&&f.paths.every(p=>p.startsWith("_shared/lib/")&&fs.existsSync("'"$P"'/"+p)))' "true"
check "I-print the verify group lists its modules (help-verify, verify-cli, verify-run) and not io.cjs" 'const p=j.map.features.find(f=>f.id==="verify").paths; p.includes("_shared/lib/help-verify.cjs")+"|"+p.includes("_shared/lib/verify-cli.cjs")+"|"+p.includes("_shared/lib/verify-run.cjs")+"|"+p.includes("_shared/lib/io.cjs")' "true|true|true|false"
check "I-print group git takes only its own modules (tail of the dispatcher is not attributed)" 'j.map.features.find(f=>f.id==="git").paths.join(",")' "_shared/lib/git-env.cjs,_shared/lib/git-safe.cjs,_shared/lib/intent-git.cjs"
mk_fx it; plant_tail_require; vm init
check "I-print a require after the dispatcher chain (unknown-group branch) is attributed to no group, not even the last one" 'j.map.features.find(f=>f.id==="git").paths.includes("_shared/lib/cost.cjs")+"|"+j.map.features.find(f=>f.id==="cost").paths.length' "false|1"
grep -q "require(path.join(__dirname, 'lib', 'cost.cjs'));" "$P/_shared/a1-tools.cjs" && ok "I-print control: the planted tail require is in the fixture dispatcher" || bad "I-print control: tail require not planted"
mk_fx ip; vm init
check "I-print group plan has the module required inside its branch although no file is named plan-*" 'j.map.features.find(f=>f.id==="plan").paths.includes("_shared/lib/depth-pass.cjs")' "true"
check "I-print shared helpers (io.cjs, emit-exit.cjs) belong to no entry" 'j.map.features.every(f=>!f.paths.includes("_shared/lib/io.cjs")&&!f.paths.includes("_shared/lib/emit-exit.cjs"))' "true"
vm init
[[ "$OUT" == "$ONE" ]] && ok "I-same two runs print byte-identical output" || bad "I-same outputs differ"

# I-live: the excerpt has not drifted from the live dispatcher: same group ids, and the real count is 41
mk_fx il2; vm init; EXC="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).map.features.map(f=>f.id).join(","))' "$OUT")"
LIVE="$(cd "$LIBROOT" && node "$TOOLS" verify map init --project "$LIBROOT" 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.parse(d).map.features.map(f=>f.id).join(",")))')"
[[ "$EXC" == "$LIVE" ]] && ok "I-live the excerpt and the live dispatcher derive the same group ids" || bad "I-live excerpt drifted (excerpt=$EXC live=$LIVE)"
[[ "$(echo "$LIVE" | tr ',' '\n' | wc -l | tr -d ' ')" == "41" ]] && ok "I-live the live dispatcher has exactly 41 groups" || bad "I-live live group count changed: $LIVE"

# I-valid: the printed map is accepted by the real loader once written
mk_fx iw; vm init --write; WROTE="$OUT"
check "I-write exits 0 with written true" 'j.ok+"|"+j.written' "true|true"
[[ $RC -eq 0 && -f "$MAP" ]] && ok "I-write creates .a1/verify/feature-map.json" || bad "I-write no file (rc=$RC)"
lm; check "I-write the file loads clean through the real loader and equals the printed map" 'const w=JSON.parse(process.argv[1]); j.ok+"|"+(JSON.stringify(j.map)===JSON.stringify(w.map))+"|"+j.map.features.length' "true|true|$(echo "$WANT" | tr ',' '\n' | wc -l | tr -d ' ')"
[[ -z "$(ls "$P/.a1/verify" | grep '\.tmp\.')" ]] && ok "I-write leaves no temp file behind (atomic rename)" || bad "I-write temp leftover"

# I-exists: a second --write exits 1 and the file stays byte-unchanged; plain init on an existing map prints and writes nothing
BEFORE="$(sha "$MAP")"; BT="$(tree_sha)"
vm init --write
check "I-exists second --write exits 1 with error map_exists" 'j.ok+"|"+j.error' "false|map_exists"
[[ $RC -eq 1 ]] && ok "I-exists exit code is 1" || bad "I-exists rc=$RC"
[[ "$(sha "$MAP")" == "$BEFORE" && "$(tree_sha)" == "$BT" ]] && ok "I-exists map file and tree byte-unchanged" || bad "I-exists changed the file"
edit_fx_map 'f[0].reach=["true"]; f[0].expect={exit:0}; delete f[0].proposed'; BEFORE="$(sha "$MAP")"
vm init --write; [[ $RC -eq 1 && "$(sha "$MAP")" == "$BEFORE" ]] && ok "I-exists an edited (owner-filled) map is never overwritten" || bad "I-exists overwrote an edited map"
vm init; [[ $RC -eq 0 && "$(sha "$MAP")" == "$BEFORE" ]] && ok "I-exists plain init on an existing map prints (rc 0) and writes nothing" || bad "I-exists plain init rc=$RC"
# a dangling symlink at the map path still counts as existing (lstat), nothing is written through it
mk_fx il; mkdir -p "$P/.a1/verify"; ln -s "$WORK/elsewhere.json" "$MAP"
vm init --write; [[ $RC -eq 1 && ! -e "$WORK/elsewhere.json" ]] && ok "I-exists a dangling symlink at the map path is not written through" || bad "I-exists wrote through a symlink (rc=$RC)"

# I-config: feature_map in .a1/verify.json moves the write target; an unsafe value is bad_config (exit 2)
mk_fx ic; printf '{"feature_map":"docs/fmap.json"}\n' > "$P/.a1/verify.json"
vm init --write; [[ $RC -eq 0 && -f "$P/docs/fmap.json" && ! -e "$MAP" ]] && ok "I-config init --write honours feature_map" || bad "I-config rc=$RC"
mk_fx ic2; printf '{"feature_map":"../escape.json"}\n' > "$P/.a1/verify.json"
vm init --write; check "I-config feature_map with .. is bad_config, exit 2, nothing written" 'j.error' "bad_config"
[[ $RC -eq 2 && ! -e "$WORK/escape.json" ]] && ok "I-config exit 2 and no file outside the project" || bad "I-config rc=$RC"

# I-usage: usage and project errors are exit 2 (control: the same call without the defect works)
mk_fx iu
vm bogus; [[ $RC -eq 2 && "$ERR" == *"usage:"* ]] && ok "I-usage unknown subcommand is exit 2 with usage" || bad "I-usage bogus rc=$RC"
vm; [[ $RC -eq 2 ]] && ok "I-usage no subcommand is exit 2" || bad "I-usage empty rc=$RC"
vm init extra; [[ $RC -eq 2 ]] && ok "I-usage a stray argument is exit 2" || bad "I-usage extra rc=$RC"
vm init --prune; [[ $RC -eq 2 ]] && ok "I-usage --prune on init is exit 2" || bad "I-usage prune rc=$RC"
vm init --write --project; [[ $RC -eq 2 ]] && ok "I-usage --project without value is exit 2" || bad "I-usage project rc=$RC"
rm "$P/_shared/a1-tools.cjs"; vm init
check "I-usage a project without the dispatcher is no_dispatcher" 'j.error' "no_dispatcher"
[[ $RC -eq 2 ]] && ok "I-usage no dispatcher is exit 2" || bad "I-usage no_dispatcher rc=$RC"

# I-no-secret (D-no-secret): derivation reads no environment; a planted sentinel never reaches stdout, stderr or the map
SENT="sentinel-$$-$RANDOM-secret"
mk_fx is; A1_FX_SECRET="$SENT" vm init; S1="$OUT$ERR"
A1_FX_SECRET="$SENT" vm init --write; S2="$OUT$ERR$(cat "$MAP")"
[[ "$S1$S2" != *"$SENT"* ]] && ok "I-no-secret init output and written map never contain the planted env value" || bad "I-no-secret sentinel leaked"
# control: a sentinel that IS in the dispatcher text/lib listing shows up, so the absence above is meaningful
mk_fx isc; add_group newg "$SENT.cjs"; vm init
[[ "$OUT" == *"$SENT"* ]] && ok "I-no-secret control: a sentinel present in the repo is printed (the check can go red)" || bad "I-no-secret control: sentinel not found in output"
