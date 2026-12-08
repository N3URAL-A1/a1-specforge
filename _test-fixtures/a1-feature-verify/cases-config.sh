# shellcheck shell=bash
# Cases C-* / S-bad-config: the two optional .a1/verify.json keys (FR-010). Sourced by run-tests.sh.

# S-bad-config: feature_verify and feature_map validated in the new reader only
newproj cb
rd() { OUT="$(node -e '
  const lib=require(process.argv[1]+"/_shared/lib/verify-feature-map.cjs"); const {VerifyError}=require(process.argv[1]+"/_shared/lib/verify-base.cjs");
  try { const c=lib.readFeatureConfig(JSON.parse(process.argv[2])); process.stdout.write(JSON.stringify({ok:true,c,frozen:Object.isFrozen(c)})); }
  catch (e) { process.stdout.write(JSON.stringify({ok:false,reason:e.reason,ve:e instanceof VerifyError,message:e.message})); }' "$LIBROOT" "$1")"; }
rd '{"feature_verify":"maybe"}'; check "S-bad-config feature_verify 'maybe' is bad_config naming feature_verify" 'j.ok+"|"+j.reason+"|"+j.ve+"|"+/feature_verify/.test(j.message)' "false|bad_config|true|true"
rd '{"feature_verify":true}'; check "S-bad-config feature_verify as boolean is bad_config" 'j.reason' "bad_config"
rd '{"feature_verify":"BLOCK"}'; check "S-bad-config feature_verify is case-sensitive" 'j.reason' "bad_config"
rd '{"feature_map":"../x.json"}'; check "S-bad-config feature_map with .. is bad_config" 'j.reason+"|"+/feature_map/.test(j.message)' "bad_config|true"
rd '{"feature_map":"/etc/passwd"}'; check "S-bad-config absolute feature_map is bad_config" 'j.reason' "bad_config"
rd '{"feature_map":""}'; check "S-bad-config empty feature_map is bad_config" 'j.reason' "bad_config"
rd '{"feature_map":5}'; check "S-bad-config non-string feature_map is bad_config" 'j.reason' "bad_config"
OUT="$(node -e 'const l=require(process.argv[1]+"/_shared/lib/verify-feature-map.cjs"); try{l.readFeatureConfig({feature_map:"x".repeat(10001)});process.stdout.write("{\"ok\":true}")}catch(e){process.stdout.write(JSON.stringify({ok:false,reason:e.reason}))}' "$LIBROOT")"
check "S-bad-config a 10001-char feature_map is bad_config (oversized)" 'j.reason' "bad_config"
rd '{"feature_verify":"block","feature_map":"docs/m.json"}'; check "S-bad-config control: block and a relative path read back" 'j.ok+"|"+j.c.feature_verify+"|"+j.c.feature_map+"|"+j.frozen' "true|block|docs/m.json|true"
rd '{"feature_verify":"warn"}'; check "S-bad-config control: warn reads back" 'j.c.feature_verify' "warn"
rd '{}'; check "S-bad-config keys absent: warn and the default map path" 'j.c.feature_verify+"|"+j.c.feature_map' "warn|.a1/verify/feature-map.json"
rd 'null'; check "S-bad-config no config at all behaves like an empty one" 'j.ok+"|"+j.c.feature_verify' "true|warn"
rd '[]'; check "S-bad-config a config that is an array is bad_config" 'j.reason' "bad_config"

# S-bad-config through the loader: a malformed .a1/verify.json is bad_config and runs zero entries
newproj cb2; SPY="$WORK/spy-marker2"; rm -f "$SPY"
printf '{"feature_verify":"maybe"}\n' > "$P/.a1/verify.json"
node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); m.features[0].reach=["touch",process.argv[3]]; fs.writeFileSync(process.argv[2], JSON.stringify(m));' "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json" "$SPY"
lm; check "S-bad-config verify.json with feature_verify 'maybe' makes the loader throw bad_config before reading the map" 'j.ok+"|"+j.reason' "false|bad_config"
printf '{"feature_verify":' > "$P/.a1/verify.json"; lm
check "S-bad-config truncated verify.json is bad_config (not valid JSON)" 'j.reason+"|"+/not valid JSON/.test(j.message)' "bad_config|true"
[[ ! -e "$SPY" ]] && ok "S-bad-config malformed configs ran zero entries (spy marker absent)" || bad "S-bad-config spy marker exists"
printf '{"feature_verify":"block"}\n' > "$P/.a1/verify.json"; lm
check "S-bad-config control: a valid config loads the map" 'j.ok+"|"+j.loaded' "true|true"

# C-golden: `verify run` is unchanged (FR-010)
FXW="$WORK/golden"; mkdir -p "$FXW"
GOLD="$HERE/golden/verify-run.json"
bash "$HERE/fixture-run.sh" "$TOOLS" "$FXW" plain > "$WORK/run-plain.json" 2>"$WORK/run-plain.err"
[[ "$(cat "$WORK/run-plain.err")" == "rc=0" ]] && ok "C1 verify run on a verify.json without the new keys exits 0" || bad "C1 rc: $(cat "$WORK/run-plain.err")"
diff -q "$WORK/run-plain.json" "$GOLD" >/dev/null && ok "C2 verify run output without the new keys equals the golden captured from main before spec 033 (timing normalized)" || { bad "C2 output differs from golden"; diff "$WORK/run-plain.json" "$GOLD" | head -10; }
# C2n negative control: the golden compare is discriminating (a planted extra key and a planted verdict change both differ)
node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); j.feature_map=null; process.stdout.write(JSON.stringify(j,null,1)+"\n")' "$GOLD" > "$WORK/gold-extra.json"
diff -q "$WORK/run-plain.json" "$WORK/gold-extra.json" >/dev/null && bad "C2n a planted extra key is not detected by the golden compare" || ok "C2n negative control: a planted extra key makes the golden compare differ"
node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); j.commands[0].exit_code=1; process.stdout.write(JSON.stringify(j,null,1)+"\n")' "$GOLD" > "$WORK/gold-exit.json"
diff -q "$WORK/run-plain.json" "$WORK/gold-exit.json" >/dev/null && bad "C2n a planted exit-code change is not detected" || ok "C2n negative control: a planted exit_code change makes the golden compare differ"
# C2l live compare against the pre-change code when git can produce it (not in a snapshot without .git, not where main is absent)
BASEREF=""; for r in origin/main main master; do git -C "$REPO_ROOT" rev-parse -q --verify "$r^{commit}" >/dev/null 2>&1 && { BASEREF="$r"; break; }; done
if [[ -n "$BASEREF" && -z "${A1_FX_TOOLS:-}" ]] && git -C "$REPO_ROOT" cat-file -e "$BASEREF:_shared/lib/verify-run.cjs" 2>/dev/null && ! git -C "$REPO_ROOT" cat-file -e "$BASEREF:_shared/lib/verify-feature-map.cjs" 2>/dev/null; then
  mkdir -p "$WORK/mainsnap"; git -C "$REPO_ROOT" archive "$BASEREF" | tar -x -C "$WORK/mainsnap"
  bash "$HERE/fixture-run.sh" "$WORK/mainsnap/_shared/a1-tools.cjs" "$FXW" plain 2>/dev/null > "$WORK/run-main.json"
  diff -q "$WORK/run-plain.json" "$WORK/run-main.json" >/dev/null && ok "C2l verify run output equals the one of the git archive snapshot of $BASEREF (pre-033)" || bad "C2l output differs from the $BASEREF snapshot"
else
  ok "C2l live compare skipped (no pre-033 main reachable here; the committed golden C2 covers it)"
fi
# C3: the new keys are accepted by verify run and change nothing but the config digest
bash "$HERE/fixture-run.sh" "$TOOLS" "$FXW" keys > "$WORK/run-keys.json" 2>"$WORK/run-keys.err"
[[ "$(cat "$WORK/run-keys.err")" == "rc=0" ]] && ok "C3 verify run accepts feature_map and feature_verify (exit 0)" || bad "C3 rc: $(cat "$WORK/run-keys.err")"
node -e '
  const r=(f)=>JSON.parse(require("fs").readFileSync(f,"utf8")); const a=r(process.argv[1]), b=r(process.argv[2]);
  const strip=(o)=>{const c={...o}; for (const k of ["config_digest","head_sha","base_sha","report_copy"]) delete c[k]; return JSON.stringify(c)};
  process.stdout.write([a.verdict===b.verdict, strip(a)===strip(b), a.config_digest!==b.config_digest].join(","))' "$WORK/run-plain.json" "$WORK/run-keys.json" > "$WORK/c3.txt"
[[ "$(cat "$WORK/c3.txt")" == "true,true,true" ]] && ok "C3b with the keys the output differs from the plain run only in config_digest , the commit shas and the sha-named report copy (the digest does differ)" || bad "C3b $(cat "$WORK/c3.txt")"

# D-dispatch: verify map / verify feature reach their lazy modules; usage names both; an absent module is not masked
DSP="$WORK/dispatch"; a1_fx_rm_tree "${DSP:?}"; mkdir -p "$DSP"; cp -R "$LIBROOT/_shared" "$DSP/_shared"
rm -f "$DSP/_shared/lib/verify-map-cli.cjs" "$DSP/_shared/lib/verify-feature-cli.cjs"
(cd "$DSP" && node _shared/a1-tools.cjs verify map init >"$WORK/o" 2>"$WORK/e"); RC=$?; OUT="$(cat "$WORK/o")"
[[ "$RC" -ne 0 && "$(cat "$WORK/e")" == *"Cannot find module"* && "$OUT" != *not_available* ]] && ok "D1 verify map with the module absent fails loudly (no dead not_available shim, PR #158 review)" || bad "D1 rc=$RC out=$OUT err=$(head -c 200 "$WORK/e")"
(cd "$DSP" && node _shared/a1-tools.cjs verify feature --all >"$WORK/o" 2>"$WORK/e"); RC=$?; OUT="$(cat "$WORK/o")"
[[ "$RC" -ne 0 && "$(cat "$WORK/e")" == *"Cannot find module"* && "$OUT" != *not_available* ]] && ok "D1b verify feature with the module absent fails loudly" || bad "D1b rc=$RC out=$OUT err=$(head -c 200 "$WORK/e")"
printf "'use strict';\nmodule.exports = { cmdVerifyMap: (a) => { process.stdout.write('MAP:' + JSON.stringify(a)); process.exit(0); } };\n" > "$DSP/_shared/lib/verify-map-cli.cjs"
printf "'use strict';\nmodule.exports = { cmdVerifyFeature: (a) => { process.stdout.write('FEATURE:' + JSON.stringify(a)); process.exit(0); } };\n" > "$DSP/_shared/lib/verify-feature-cli.cjs"
GOT="$(cd "$DSP" && node _shared/a1-tools.cjs verify map init --write 2>&1)"
[[ "$GOT" == 'MAP:["init","--write"]' ]] && ok "D2 verify map calls cmdVerifyMap with the remaining args" || bad "D2 got $GOT"
GOT="$(cd "$DSP" && node _shared/a1-tools.cjs verify feature --affected --base x 2>&1)"
[[ "$GOT" == 'FEATURE:["--affected","--base","x"]' ]] && ok "D2b verify feature calls cmdVerifyFeature with the remaining args" || bad "D2b got $GOT"
printf "'use strict';\nthrow new Error('boom inside module');\n" > "$DSP/_shared/lib/verify-map-cli.cjs"
(cd "$DSP" && node _shared/a1-tools.cjs verify map init >"$WORK/o" 2>"$WORK/e"); RC=$?
[[ "$RC" -ne 0 && "$(cat "$WORK/e")" == *"boom inside module"* && "$(cat "$WORK/o")" != *not_available* ]] && ok "D3 a real error inside the module is not masked as not_available" || bad "D3 rc=$RC err=$(head -c 200 "$WORK/e")"
(cd "$REPO_ROOT" && node "$TOOLS" verify bogus >"$WORK/o" 2>"$WORK/e"); RC=$?
[[ "$RC" -eq 2 && "$(cat "$WORK/e")" == *"verify map ("* && "$(cat "$WORK/e")" == *"verify feature ("* && "$(cat "$WORK/e")" == *"verify run"* ]] && ok "D4 the verify usage lists map and feature next to the existing subcommands (exit 2)" || bad "D4 rc=$RC"
