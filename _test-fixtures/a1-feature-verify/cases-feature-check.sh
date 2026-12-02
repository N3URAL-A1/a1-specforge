# shellcheck shell=bash
# Cases O-* (--out record, FR-007) and V-* (`verify check` rule, FR-008). Sourced by run-tests.sh.
# corpus/feature-verification.md is a byte copy of a real VERIFICATION.md (.a1/phases/027-lean-pipeline-s1) with a
# one-line JSON `verify_run` and an escaped quote in `goal`: exactly what a round trip through the YAML writer would re-quote.
. "$HERE/cases-feature-0lib.sh"
VER="$CORPUS/feature-verification.md"

# O: --out writes feature_verify and nothing else changes
frepo oa
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"],"exit":1,"expectExit":0}]
JSON
cp "$VER" "$P/V.md"
vf --all --out "$P/V.md"
check "O-1 --out reports the written path; the run with a failing entry exits 1" "$RC+'|'+j.out" "1|$P/V.md"
node -e '
  const {parseFrontmatter}=require(process.argv[1]+"/_shared/lib/io-frontmatter.cjs"); const fs=require("fs");
  const fm=parseFrontmatter(fs.readFileSync(process.argv[2],"utf8")).fm; let r=fm.feature_verify; if (typeof r==="string") r=JSON.parse(r);
  const a=r.features.alpha, b=r.features.beta;
  process.stdout.write([a.status,a.exit_code,/^[0-9a-f]{40}$/.test(a.head_sha),a.scope,b.status,b.exit_code,Object.keys(r.features).length].join("|"));' "$LIBROOT" "$P/V.md" > "$WORK/o1.txt"
[[ "$(cat "$WORK/o1.txt")" == "pass|0|true|all|fail|1|2" ]] && ok "O-1 feature_verify carries per feature id: status, exit code, head_sha, scope" || bad "O-1 record: $(cat "$WORK/o1.txt")"
# byte compare: the file minus its feature_verify line is the original, byte for byte (other keys, verify_run quoting, body)
grep -v '^feature_verify:' "$P/V.md" > "$WORK/stripped.md"
cmp -s "$WORK/stripped.md" "$VER" && ok "O-2 every other key (incl. the existing one-line verify_run) and the body are byte-unchanged" || { bad "O-2 bytes differ"; diff "$WORK/stripped.md" "$VER" | head -4 | cut -c1-160; }
[[ "$(grep -c '^feature_verify:' "$P/V.md")" == 1 && "$(grep -c '^verify_run:' "$P/V.md")" == 1 ]] && ok "O-2 exactly one feature_verify line and the original verify_run line" || bad "O-2 line counts"
# negative control for the byte compare: a tampered copy is detected
sed 's/^passed: 12/passed: 13/' "$P/V.md" | grep -v '^feature_verify:' | cmp -s - "$VER" && bad "O-2n tampered file not detected" || ok "O-2n negative control: a changed key makes the byte compare differ"
# second write: per-feature merge, scope of the new run, other feature kept
cp "$P/V.md" "$WORK/v-before.md"
g "$P" checkout -q -b feat; printf 'a2\n' >> "$P/src/a.txt"; g "$P" commit -q -am 'change a'
vf --affected --out "$P/V.md" --no-cache
node -e '
  const {parseFrontmatter}=require(process.argv[1]+"/_shared/lib/io-frontmatter.cjs"); const fs=require("fs");
  const rd=(f)=>{let r=parseFrontmatter(fs.readFileSync(f,"utf8")).fm.feature_verify; return typeof r==="string"?JSON.parse(r):r};
  const o=rd(process.argv[2]), n=rd(process.argv[3]);
  process.stdout.write([n.features.alpha.scope, n.features.alpha.head_sha!==o.features.alpha.head_sha, JSON.stringify(n.features.beta)===JSON.stringify(o.features.beta), n.features.beta.scope].join("|"));' "$LIBROOT" "$WORK/v-before.md" "$P/V.md" > "$WORK/o3.txt"
[[ "$(cat "$WORK/o3.txt")" == "affected|true|true|all" ]] && ok "O-3 a later --affected --out replaces only the re-run feature (scope affected, new head_sha), the other record stays" || bad "O-3 merge: $(cat "$WORK/o3.txt")"
grep -v '^feature_verify:' "$P/V.md" | cmp -s - "$VER" && ok "O-3 ... and every other byte is still the original" || bad "O-3 bytes differ after the second write"
# a file that does not exist yet and a file without frontmatter
rm -f "$P/new.md"; vf --all --out "$P/new.md" --no-cache
[[ "$(head -1 "$P/new.md")" == "---" && "$(grep -c '^feature_verify:' "$P/new.md")" == 1 ]] && ok "O-4 a missing --out file is created with a feature_verify frontmatter" || bad "O-4 new file: $(head -3 "$P/new.md" | cut -c1-80)"
printf '# plain\n\nbody only\n' > "$P/plain.md"; vf --all --out "$P/plain.md" --no-cache
[[ "$(tail -n 3 "$P/plain.md")" == "$(printf '# plain\n\nbody only')" && "$(head -1 "$P/plain.md")" == "---" ]] && ok "O-4 a file without frontmatter gets one in front, its body stays" || bad "O-4 plain: $(cat "$P/plain.md" | cut -c1-80)"
# a verify_run written by `verify run --out` style (an object) survives too
printf -- '---\nverdict: PASS\nverify_run: {"verdict":"pass","head_sha":"abc"}\n---\n\nbody\n' > "$P/vr.md"; cp "$P/vr.md" "$WORK/vr-orig.md"
vf --all --out "$P/vr.md" --no-cache
grep -v '^feature_verify:' "$P/vr.md" | cmp -s - "$WORK/vr-orig.md" && ok "O-5 an existing verify_run line survives --out byte for byte" || bad "O-5 verify_run changed"
# unreadable frontmatter is refused, the file is untouched
printf -- '---\nverdict: PASS\nno closing\n' > "$P/broken.md"; cp "$P/broken.md" "$WORK/broken-orig.md"
vf --all --out "$P/broken.md" --no-cache
[[ "$RC" == 2 ]] && cmp -s "$P/broken.md" "$WORK/broken-orig.md" && ok "O-6 frontmatter without closing --- is exit 2 and the file is unchanged" || bad "O-6 rc=$RC"

# V: `verify check` rule
# vrepo <mode|none> <label> (map specs on stdin): repo with a committed map, branch feat changing src/a.txt, and a PASS
# VERIFICATION.md (real file, verdict and verify_run swapped) whose verify_run sits at the current HEAD.
vrepo() {
  local mode="$1"; frepo "$2"
  fmap
  if [[ "$mode" != none ]]; then fcfg "{\"feature_verify\":\"$mode\"}"; fi
  fbranch
  mkdir -p "$P/.a1/phases/x"; VF="$P/.a1/phases/x/VERIFICATION.md"
  node -e '
    const fs=require("fs"); let t=fs.readFileSync(process.argv[1],"utf8");
    t=t.replace(/^verdict: PARTIAL$/m,"verdict: PASS").replace(/^verify_run: .*$/m,"verify_run: "+JSON.stringify({verdict:"pass",head_sha:process.argv[3]}));
    fs.writeFileSync(process.argv[2],t);' "$VER" "$VF" "$(git -C "$P" rev-parse HEAD)"
  g "$P" add -A; g "$P" commit -q -m verification
}
# vbump <file>: a code commit touching <file>, then verify_run moved to the new HEAD (so only the feature record can be stale)
vbump() {
  printf '%b' "${2:-x\n}" >> "$P/$1"; g "$P" add -A; g "$P" commit -q -m "touch $1"
  node -e 'const fs=require("fs"); const f=process.argv[1]; fs.writeFileSync(f, fs.readFileSync(f,"utf8").replace(/^(verify_run: .*"head_sha":")[0-9a-f]{40}/m, "$1"+process.argv[2]));' "$VF" "$(git -C "$P" rev-parse HEAD)"
  g "$P" add -A; g "$P" commit -q -m "verify_run bump"
}
vc() { OUT="$(cd "$P" && node "$TOOLS" verify check "$VF" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
TWO='[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]'
GREEN='{"ok":true,"reasons":[]}'

vrepo block va <<< "$TWO"
vc
check "V-1 block, affected mapped feature without a record: exit 1 feature_verify_missing" "$RC+'|'+j.ok+'|'+j.reasons.join()" "1|false|feature_verify_missing"
[[ "$ERR" == *feature_verify_missing* && "$ERR" == *alpha* && "$ERR" != *beta* ]] && ok "V-1 the refusal names only the affected feature (alpha, not the untouched beta)" || bad "V-1 stderr: $ERR"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" && -z "$ERR" ]] && ok "V-2 block with a passing record of the affected feature (written by the real --affected --out): exit 0, output as before" || bad "V-2 rc=$RC out=$OUT err=$ERR"
check "V-2 control: the record covers alpha only, beta needs none (not affected)" "$RC" "0"

vrepo block vb <<< "$TWO"
vf beta --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vc
check "V-3 block: a record of the unaffected feature does not stand in for the affected one" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"

vrepo block vc2 <<< '[{"id":"alpha","paths":["src/a.txt"],"exit":1,"expectExit":0},{"id":"beta","paths":["src/b.txt"]}]'
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vc
check "V-4 block: a recorded failing run is exit 1 feature_verify_failed (not missing)" "$RC+'|'+j.reasons.join()" "1|feature_verify_failed"
[[ "$ERR" == *feature_verify_failed* && "$ERR" == *alpha* ]] && ok "V-4 the refusal names alpha" || bad "V-4 stderr: $ERR"

# staleness: code changed after the feature record is stale; a change under .a1/ only is not
vrepo block vd <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vbump src/c.txt
vc
check "V-5 block: code changed (a file no map entry owns, so only staleness can explain the refusal) after the feature record makes it stale (feature_verify_missing)" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"
vrepo block ve <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
mkdir -p "$P/.a1/notes"; vbump .a1/notes/n.txt
vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" ]] && ok "V-5 control: a later commit that touches only .a1/ keeps the record current (exit 0)" || bad "V-5 control rc=$RC out=$OUT"

# M1 (PR #158 review): the map and .a1/verify/** count as code for staleness; map_hash must match
vrepo block vm1 <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
mkdir -p "$P/.a1/verify/fixtures"; vbump .a1/verify/fixtures/f.txt
vc
check "V-12 block: a fixture under .a1/verify/ changed after the record makes it stale (map_hash is unchanged, so only the path rule can refuse)" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"
vrepo block vm2 <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vbump .a1/verify/feature-map.json '\n'
vc
check "V-12 block: a map-only commit after the record makes it stale" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"
vrepo block vm3 <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
printf '\n' >> "$P/.a1/verify/feature-map.json"   # uncommitted: no commit after head_sha touches the map, only the hash differs
vc
check "V-13 block: the record's map_hash differs from the current map (uncommitted edit): feature_verify_missing" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"
git -C "$P" checkout -q -- .a1/verify/feature-map.json; vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" ]] && ok "V-13 control: with the map restored the same record is current (exit 0)" || bad "V-13 control rc=$RC out=$OUT"
vrepo warn vm4 <<< "$TWO"
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
mkdir -p "$P/.a1/verify/fixtures"; vbump .a1/verify/fixtures/f.txt
vc
check "V-12 [warn] the same stale record warns, exit 0" "$RC+'|'+/feature_verify_missing: alpha/.test((j.warnings||[]).join())" "0|true"

# V-14 (round 2): the map file in the changed set makes EVERY entry affected, so re-pointing a path to a passing entry cannot clear it
vrepo block vmv <<< "$TWO"
node -e 'const fs=require("fs"); const f=process.argv[1]; const m=JSON.parse(fs.readFileSync(f,"utf8")); m.features[0].paths=["src/none.txt"]; m.features[1].paths=["src/b.txt","src/a.txt"]; fs.writeFileSync(f, JSON.stringify(m,null,2)+"\n");' "$P/.a1/verify/feature-map.json"
g "$P" add -A; g "$P" commit -q -m 'move a.txt to beta'
vf beta --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vc
check "V-14 block: src/a.txt re-pointed to beta, record for beta only: alpha is still demanded (map changed => all entries affected)" "$RC+'|'+j.reasons.join()+'|'+j.detail.join()" "1|feature_verify_missing|feature_verify_missing: alpha"
vf --all --out "$VF"; g "$P" add -A; g "$P" commit -q -m record2
vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" ]] && ok "V-14 control: records for both entries make the same state pass" || bad "V-14 control rc=$RC out=$OUT"

# warn mode and the absent key: exit 0, the output names the warning
for mode in warn none; do
  vrepo "$mode" "vw-$mode" <<< "$TWO"
  vc
  check "V-6 [$mode] missing record: exit 0, JSON warnings name feature_verify_missing and alpha" "$RC+'|'+j.ok+'|'+j.reasons.length+'|'+/feature_verify_missing: alpha/.test((j.warnings||[]).join())" "0|true|0|true"
  [[ "$ERR" == *"warning - feature_verify_missing: alpha"* ]] && ok "V-6 [$mode] stderr names the warning" || bad "V-6 [$mode] stderr: $ERR"
done
vrepo warn vwf <<< '[{"id":"alpha","paths":["src/a.txt"],"exit":1,"expectExit":0}]'
vf --affected --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
vc
check "V-6 [warn] a recorded failure warns feature_verify_failed, exit 0" "$RC+'|'+/feature_verify_failed: alpha/.test((j.warnings||[]).join())" "0|true"

# no map: today's output, unchanged, in every config
vrepo none vn <<< "$TWO"
g "$P" rm -q -f .a1/verify/feature-map.json; g "$P" commit -q -m 'drop map'
vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" && -z "$ERR" ]] && ok "V-7 no map file (no verify.json): exit 0, output exactly as before, no stderr" || bad "V-7 rc=$RC out=$OUT err=$ERR"
fcfg '{"feature_verify":"block"}'; vc
check "V-7 a configured feature_verify block with the map file missing refuses: feature_map_missing (PR #158 review M1)" "$RC+'|'+j.reasons.join()" "1|feature_map_missing"
[[ "$ERR" == *feature_map_missing* && "$ERR" == *.a1/verify/feature-map.json* ]] && ok "V-7 the refusal names the missing map path" || bad "V-7 stderr: $ERR"
fcfg '{"feature_map":"docs/other-map.json","feature_verify":"block"}'; vc
check "V-7 a configured feature_map path that does not exist refuses too and names that path" "$RC+'|'+j.reasons.join()+'|'+/docs\\/other-map.json/.test(j.detail.join())" "1|feature_map_missing|true"
fcfg '{"feature_verify":"warn"}'; vc
check "V-7 [warn] a configured warn with the map file missing: exit 0 and a warning" "$RC+'|'+j.ok+'|'+/feature_map_missing/.test((j.warnings||[]).join())" "0|true|true"
fcfg '{"commands":[{"id":"u","argv":["true"]}]}'; vc
[[ "$RC" == 0 && "$OUT" == "$GREEN" && -z "$ERR" ]] && ok "V-7 control: a verify.json without feature_verify and no map file is unchanged" || bad "V-7 ctl rc=$RC out=$OUT err=$ERR"

# a VERIFICATION.md that does not claim PASS never reaches the rule
vrepo block vp <<< "$TWO"
cp "$VER" "$VF"; vc
check "V-8 block, verdict PARTIAL: exit 0 with the existing note, rule not applied" "$RC+'|'+j.note" "0|file does not claim PASS"

# an affected proposed (unrunnable) entry has no record and can have none: block demands it (feature_verify_missing), warn warns
vrepo block vq <<< '[{"id":"alpha","paths":["src/a.txt"],"proposed":true,"noreach":true},{"id":"beta","paths":["src/b.txt"],"proposed":true,"noreach":true}]'
vc
check "V-9 block: an affected proposed entry (no reach) is feature_verify_missing, the unaffected proposed one is not named" "$RC+'|'+j.reasons.join()+'|'+j.detail.join()" "1|feature_verify_missing|feature_verify_missing: alpha"
vrepo warn vq2 <<< '[{"id":"alpha","paths":["src/a.txt"],"proposed":true,"noreach":true}]'
vc
check "V-9 [warn] the same case warns, exit 0" "$RC+'|'+/feature_verify_missing: alpha/.test((j.warnings||[]).join())" "0|true"

# a broken map fails loudly (exit 2), it is not read as "no map"
vrepo block vr <<< "$TWO"
printf '{"schema_version":1,"features":' > "$P/.a1/verify/feature-map.json"; vc
[[ "$RC" == 2 ]] && ok "V-10 a map that does not parse is exit 2 under verify check" || bad "V-10 rc=$RC out=$OUT"
node -e 'const fs=require("fs"); const f=process.argv[1]; const m={schema_version:1,features:[{id:"alpha",title:"t",kind:"web",paths:["src/a.txt"]}]}; fs.writeFileSync(f,JSON.stringify(m));' "$P/.a1/verify/feature-map.json"; vc
[[ "$RC" == 2 && "$ERR" == *'kind "web" is not supported'* ]] && ok "V-10 an unsupported kind is exit 2 naming it" || bad "V-10 kind rc=$RC err=$ERR"

# no resolvable base: every runnable entry counts as affected
vrepo block vs <<< "$TWO"
vf alpha --out "$VF"; g "$P" add -A; g "$P" commit -q -m record
g "$P" branch -q -m main trunk
vc
check "V-11 no main/origin/main/master: all entries are affected, so the missing beta blocks" "$RC+'|'+j.reasons.join()" "1|feature_verify_missing"
[[ "$ERR" == *beta* && "$ERR" != *alpha* ]] && ok "V-11 the refusal names beta only (alpha has its record)" || bad "V-11 stderr: $ERR"
