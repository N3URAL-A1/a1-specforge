# shellcheck shell=bash
# Cases S-*: feature-map schema and loader (FR-002, FR-005). Sourced by run-tests.sh.

# S-valid: the real valid copy loads; shape, frozen result, input untouched
newproj sv; cp "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json"; BEFORE="$(sha "$P/.a1/verify/feature-map.json")"
lm
check "S-valid loads: 3 features, ids in order, reach stays an argv array" 'j.ok+"|"+j.map.features.map(f=>f.id).join(",")+"|"+Array.isArray(j.map.features[0].reach)+"|"+j.map.features[0].reach.length' "true|gates-lint,help-only,vault-sync|true|4"
check "S-valid keeps expect.stdout, spec, timeout_ms; proposed entry has no reach" 'const f=j.map.features; f[0].expect.stdout+"|"+f[0].spec+"|"+f[0].timeout_ms+"|"+f[2].proposed+"|"+("reach" in f[2])' "ok|spec/033-verify-skill.md#fr-002|30000|true|false"
check "S-valid result is deep-frozen" 'j.frozen' "true"
[[ "$(sha "$P/.a1/verify/feature-map.json")" == "$BEFORE" ]] && ok "S-valid loading leaves the map file byte-unchanged" || bad "S-valid map file changed"
OUT="$(node -e '
  const lib=require(process.argv[1]+"/_shared/lib/verify-feature-map.cjs"); const fs=require("fs");
  const raw=JSON.parse(fs.readFileSync(process.argv[2],"utf8")); const before=JSON.stringify(raw);
  const r=lib.validateFeatureMap(raw);
  process.stdout.write(JSON.stringify({same:JSON.stringify(raw)===before, frozenIn:Object.isFrozen(raw), copy:r!==raw && r.features!==raw.features}))' "$LIBROOT" "$CORPUS/valid-map.json")"
check "S-valid validateFeatureMap returns a copy and does not mutate or freeze its input" 'j.same+"|"+j.frozenIn+"|"+j.copy' "true|false|true"

# S-cli: a cli entry with only argv reach and expect (no UI or HTTP field) loads clean; a selector field is rejected
newproj sc; edit_map 'f.splice(0, f.length, {id:"only-argv", title:"t", kind:"cli", reach:["true"], expect:{exit:0}, paths:["a.txt"]})'
lm; check "S-cli entry with only argv reach and expect loads clean" 'j.ok+"|"+j.map.features[0].id' "true|only-argv"
edit_map 'f.splice(0, f.length, {id:"only-argv", title:"t", kind:"cli", reach:["true"], expect:{exit:0}, paths:["a.txt"], selector:"#x"})'
lm; check "S-cli control: the same entry plus a selector field is bad_map (closed key set)" 'j.ok+"|"+j.reason+"|"+/selector/.test(j.message)' "false|bad_map|true"

# S-reach: reach as a string is rejected; the argv form of the same entry loads
newproj sr; edit_map 'f[1].reach="node _shared/a1-tools.cjs --help"'
lm; check "S-reach string reach is bad_map naming reach and the entry" 'j.ok+"|"+j.reason+"|"+/reach must be an argv array/.test(j.message)+"|"+/help-only/.test(j.message)+"|"+j.verify_error' "false|bad_map|true|true|true"
edit_map 'f[1].reach=[]'; lm; check "S-reach empty argv is bad_map" 'j.reason' "bad_map"
edit_map 'f[1].reach=["node", 5]'; lm; check "S-reach non-string argv item is bad_map" 'j.reason' "bad_map"
edit_map 'f[1].reach=["", "x"]'; lm; check "S-reach empty executable is bad_map" 'j.reason' "bad_map"
edit_map 'delete f[1].expect'; lm; check "S-reach reach without expect is bad_map" 'j.reason+"|"+/expect is required/.test(j.message)' "bad_map|true"
edit_map 'f[1].reach=["node","_shared/a1-tools.cjs","--help"]'; lm; check "S-reach control: argv form loads" 'j.ok' "true"

# S-dup: duplicate id
newproj sd; edit_map 'f[1].id=f[0].id'
lm; check "S-dup duplicate id is bad_map and names the id" 'j.ok+"|"+j.reason+"|"+/gates-lint/.test(j.message)' "false|bad_map|true"
edit_map 'f[1].id="help-two"'; lm; check "S-dup control: distinct ids load" 'j.ok' "true"

# S-kebab: non-kebab ids rejected, kebab ids accepted
newproj sk
for badid in 'Bad_Id' 'has space' '-lead' 'trail-' 'UP' 'a--b' '' '../x'; do
  edit_map "f[1].id=$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' -- "$badid")"; lm
  check "S-kebab id '$badid' is bad_map" 'j.ok+"|"+j.reason' "false|bad_map"
done
for goodid in 'a' 'a1-x' '033-verify' 'test-fidelity'; do
  edit_map "f[1].id=\"$goodid\""; lm; check "S-kebab control: id '$goodid' loads" 'j.ok' "true"
done

# S-kind: kind other than cli is unsupported_kind naming the kind (FR-005); schema_version and the file stay unchanged
newproj sw; edit_map 'f[1].kind="web"'; BEFORE="$(sha "$P/.a1/verify/feature-map.json")"
lm; check "S-kind web is unsupported_kind naming web and the entry" 'j.ok+"|"+j.reason+"|"+/"web"/.test(j.message)+"|"+/help-only/.test(j.message)+"|"+j.verify_error' "false|unsupported_kind|true|true|true"
[[ "$(sha "$P/.a1/verify/feature-map.json")" == "$BEFORE" ]] && ok "S-kind a rejected load leaves the file (and its schema_version) byte-unchanged" || bad "S-kind file changed"
[[ "$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).schema_version))' "$P/.a1/verify/feature-map.json")" == "1" ]] && ok "S-kind schema_version read back from the file is 1" || bad "S-kind schema_version"
edit_map 'f[1].kind="web"; f[1].selector="#x"; f[1].url="http://x"'; lm
check "S-kind web entry with web-only keys is still unsupported_kind, not bad_map (kind is checked first)" 'j.reason' "unsupported_kind"
edit_map 'f[2].kind="http"'; lm; check "S-kind any non-cli kind (http) is unsupported_kind" 'j.reason+"|"+/"http"/.test(j.message)' "unsupported_kind|true"
edit_map 'delete f[1].kind'; lm; check "S-kind a missing kind is bad_map" 'j.reason' "bad_map"
edit_map 'f[1].kind="CLI"'; lm; check "S-kind kind is case-sensitive (CLI is unsupported_kind)" 'j.reason' "unsupported_kind"
edit_map 'f[1].kind="cli"'; lm; check "S-kind control: cli loads" 'j.ok' "true"
OUT="$(node -e 'const l=require(process.argv[1]+"/_shared/lib/verify-feature-map.cjs"); process.stdout.write(JSON.stringify({kinds:l.KINDS, frozen:Object.isFrozen(l.KINDS), v:l.SCHEMA_VERSION}))' "$LIBROOT")"
check "S-kind the closed set is exactly [cli], frozen, schema_version 1" 'JSON.stringify(j.kinds)+"|"+j.frozen+"|"+j.v' '["cli"]|true|1'

# S-shape: top-level, expect, paths, timeout, spec, unknown keys
newproj sx
edit_map 'm.schema_version=2'; lm; check "S-shape schema_version 2 is bad_map" 'j.reason' "bad_map"
edit_map 'delete m.schema_version'; lm; check "S-shape missing schema_version is bad_map" 'j.reason' "bad_map"
edit_map 'm.extra=1'; lm; check "S-shape unknown top-level key is bad_map" 'j.reason' "bad_map"
edit_map 'm.features="x"'; lm; check "S-shape features not an array is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].expect.exit=256'; lm; check "S-shape expect.exit 256 is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].expect.exit="0"'; lm; check "S-shape expect.exit as string is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].expect.stdout="("'; lm; check "S-shape expect.stdout that is not a valid pattern is bad_map" 'j.reason+"|"+/not a valid pattern/.test(j.message)' "bad_map|true"
edit_map 'f[0].expect.extra=1'; lm; check "S-shape unknown expect key is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].paths=["../etc/passwd"]'; lm; check "S-shape path glob with .. is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].paths=["/etc/passwd"]'; lm; check "S-shape absolute path glob is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].paths="x"'; lm; check "S-shape paths as a string is bad_map" 'j.reason' "bad_map"
edit_map 'delete f[0].paths'; lm; check "S-shape missing paths is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].timeout_ms=0'; lm; check "S-shape timeout_ms 0 is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].timeout_ms=86400001'; lm; check "S-shape timeout_ms above the cap is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].timeout_ms=86400000'; lm; check "S-shape control: timeout_ms at the cap loads" 'j.ok' "true"
edit_map 'f[0].proposed="yes"'; lm; check "S-shape proposed as a string is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].title=""'; lm; check "S-shape empty title is bad_map" 'j.reason' "bad_map"
edit_map 'f[0].title="x".repeat(10001)'; lm; check "S-shape 10001-char title is bad_map (oversized)" 'j.reason' "bad_map"
edit_map 'f[0].title="$(touch pwned); `id` <script>"'; lm
check "S-shape injection-shaped title loads as an inert string" 'j.ok+"|"+j.map.features[0].title' 'true|$(touch pwned); `id` <script>'
[[ ! -e "$P/pwned" && ! -e "$PWD/pwned" ]] && ok "S-shape injection-shaped title ran nothing" || bad "S-shape pwned file exists"

# S-real-path: a path resolved from config points at a real file; the loaded hash is the file's sha256
newproj srp; mkdir -p "$P/docs"; cp "$CORPUS/valid-map.json" "$P/docs/custom-map.json"
lm --cfg '{"feature_map":"docs/custom-map.json"}'
check "S-real-path feature_map from config resolves to the custom file" 'j.loaded+"|"+j.path' "true|$P/docs/custom-map.json"
[[ -f "$(js 'j.path')" ]] && ok "S-real-path the resolved path is an existing regular file" || bad "S-real-path resolved path is not a file"
check "S-real-path hash equals sha256sum of the file bytes" 'j.hash' "$(sha "$P/docs/custom-map.json")"
cp "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json"; edit_map 'f.pop()'
lm --cfg '{"feature_map":"docs/custom-map.json"}'
check "S-real-path negative control: the configured file wins over the default path (3 features, not 2)" 'j.map.features.length' "3"
lm --cfg '{}'; check "S-real-path default path .a1/verify/feature-map.json is used without the key (2 features)" 'j.path+"|"+j.map.features.length' "$P/.a1/verify/feature-map.json|2"

# S-missing: a missing file is handled (null), separate from the path assertions above
newproj sm
lm --cfg '{}'; check "S-missing no map file at the default path: ok, loaded false (caller sees null)" 'j.ok+"|"+j.loaded' "true|false"
lm --cfg '{"feature_map":"docs/nope.json"}'; check "S-missing configured path that does not exist: loaded false, no throw" 'j.ok+"|"+j.loaded' "true|false"

# S-bad-json: truncated JSON, a directory, a symlink out of the project, an oversized file; none runs an entry
newproj sj; SPY="$WORK/spy-marker"; rm -f "$SPY"
node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); m.features[0].reach=["touch",process.argv[3]]; const t=JSON.stringify(m,null,2); fs.writeFileSync(process.argv[2], t.slice(0, Math.floor(t.length/2)));' "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json" "$SPY"
lm; check "S-bad-json truncated map JSON is bad_map (named, VerifyError)" 'j.ok+"|"+j.reason+"|"+/not valid JSON/.test(j.message)+"|"+j.verify_error' "false|bad_map|true|true"
[[ ! -e "$SPY" ]] && ok "S-bad-json truncated map ran zero entries (spy marker absent)" || bad "S-bad-json spy marker exists"
newproj sjd; mkdir -p "$P/.a1/verify/feature-map.json"
lm; check "S-bad-json a map that is a directory is bad_map" 'j.ok+"|"+j.reason+"|"+/not a regular file/.test(j.message)' "false|bad_map|true"
newproj sjl; cp "$CORPUS/valid-map.json" "$WORK/outside-map.json"; ln -s "$WORK/outside-map.json" "$P/.a1/verify/feature-map.json"
lm; check "S-bad-json a symlink resolving outside the project is bad_map" 'j.reason+"|"+/outside the project/.test(j.message)' "bad_map|true"
newproj sjo; node -e 'process.stdout.write(JSON.stringify({schema_version:1,features:[],pad:"x".repeat(1100000)}))' > "$P/.a1/verify/feature-map.json"
lm; check "S-bad-json a map above 1 MiB is bad_map" 'j.reason+"|"+/larger than 1 MiB/.test(j.message)' "bad_map|true"
newproj sjn; printf 'null\n' > "$P/.a1/verify/feature-map.json"; lm; check "S-bad-json a map that is JSON null is bad_map" 'j.reason' "bad_map"
newproj sjc; cp "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json"; lm
check "S-bad-json control: the untouched valid copy loads" 'j.ok' "true"

# S-glob: pathMatches (small glob: * in a segment, ** across segments, literal otherwise)
OUT="$(node -e '
  const {pathMatches:m}=require(process.argv[1]+"/_shared/lib/verify-feature-map.cjs");
  const t=[["_shared/lib/verify-*.cjs","_shared/lib/verify-run.cjs"],["_shared/lib/verify-*.cjs","_shared/lib/sub/verify-x.cjs"],
    ["_shared/**/*.cjs","_shared/lib/sub/x.cjs"],["_shared/**/*.cjs","_shared/x.cjs"],["a/**","a/b/c"],["a/**","b/a/c"],
    ["a.b","a.b"],["a.b","axb"],["skills/a1-verify/**","skills/a1-verify/SKILL.md"],["skills/a1-verify/**","skills/a1-verify"],
    ["a(b)","a(b)"],["*.md","dir/x.md"],["*.md","x.md"]];
  process.stdout.write(JSON.stringify(t.map(([g,f])=>m(g,f))))' "$LIBROOT")"
check "S-glob * stays in a segment, ** crosses segments, dots and parens are literal" 'j.join(",")' "true,false,true,true,true,false,true,false,true,false,true,false,true"
