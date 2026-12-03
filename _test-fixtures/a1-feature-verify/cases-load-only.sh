# shellcheck shell=bash
# Cases L-* (PR #158 review round 3): the per-entry `load_only` globs. Modules an entry only loads (the runner `require`s them after the entry's
# own command) are covered for `verify map check` but are a map gap, not targeted coverage. Sourced by run-tests.sh.
. "$HERE/cases-feature-0lib.sh"
. "$CORPUS/map-helpers.sh"
ST='j.features.map(f=>f.id+":"+f.status+":"+f.reason).join(",")'

# L-1 schema: load_only is validated like paths
newproj lo1; edit_map 'f.splice(0, f.length, {id:"a", title:"t", kind:"cli", reach:["true"], expect:{exit:0}, paths:["a.txt"], load_only:["lib/*.cjs"]})'
lm; check "L-1 an entry with load_only loads and keeps the globs (frozen copy)" 'j.ok+"|"+j.map.features[0].load_only.join()+"|"+j.frozen' "true|lib/*.cjs|true"
edit_map 'f.splice(0, f.length, {id:"a", title:"t", kind:"cli", reach:["true"], expect:{exit:0}, paths:["a.txt"], load_only:["../x.cjs"]})'
lm; check "L-1 an unsafe load_only glob is bad_map (as for paths)" 'j.ok+"|"+j.reason+"|"+/unsafe path glob/.test(j.message)' "false|bad_map|true"
edit_map 'f.splice(0, f.length, {id:"a", title:"t", kind:"cli", reach:["true"], expect:{exit:0}, paths:["a.txt"], load_only:"lib/x.cjs"})'
lm; check "L-1 a non-array load_only is bad_map" 'j.ok+"|"+j.reason' "false|bad_map"

# L-2 runner: the load step runs after the entry's own command
lo_repo() { # lo_repo <label>: repo with _shared/lib/{good,bad}.cjs and a map entry whose paths hold src/a.txt and whose load_only holds the modules
  frepo "$1"
  mkdir -p "$P/_shared/lib"; printf 'module.exports = 1;\n' > "$P/_shared/lib/good.cjs"; printf 'module.exports = 2;\n' > "$P/_shared/lib/other.cjs"; printf 'text\n' > "$P/_shared/lib/note.md"
  g "$P" add -A; g "$P" commit -q -m libs
}
lo_map() { # lo_map <load_only json> (specs on stdin as for fmap; load_only added to the first entry)
  node "$CORPUS/feature-mkmap.cjs" "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json" "$SPY" || { bad "lo_map: mkmap failed"; return 1; }
  node -e 'const fs=require("fs"); const f=process.argv[1]; const m=JSON.parse(fs.readFileSync(f,"utf8")); m.features[0].load_only=JSON.parse(process.argv[2]); fs.writeFileSync(f, JSON.stringify(m,null,2)+"\n");' "$P/.a1/verify/feature-map.json" "$1"
  g "$P" add -A; g "$P" commit -q -m map
}
lo_repo lo2
lo_map '["_shared/lib/good.cjs","_shared/lib/*.md"]' <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
vf --all --no-cache
check "L-2 the command passes and the load_only module loads: pass (a .md match is not required)" "$RC+'|'+$ST" "0|alpha:pass:null"
printf 'throw new Error("broken at load");\n' > "$P/_shared/lib/good.cjs"; g "$P" commit -q -am 'break module'; rm -f "$SPY"
vf --all --no-cache
check "L-2 a load_only module that throws on require fails the entry with the distinct reason load_only_failed" "$RC+'|'+$ST" "1|alpha:fail:load_only_failed"
[[ "$(spy_n)" == 1 ]] && ok "L-2 the entry's own command ran once and the failure was not retried (deterministic)" || bad "L-2 spy $(spy_n)"
lo_repo lo2b
lo_map '["_shared/lib/good.cjs"]' <<'JSON'
[{"id":"alpha","paths":["src/a.txt"],"exit":1,"expectExit":0}]
JSON
vf --all --no-cache
check "L-2 control: the entry's own failure keeps its own reason (command_failed), the load step does not mask it" "$RC+'|'+$ST" "1|alpha:fail:command_failed"
lo_repo lo2c
lo_map '["_shared/lib/good.cjs"]' <<'JSON'
[{"id":"alpha","paths":["src/a.txt"],"script":"printf 'hello'","expect":{"exit":0,"stdout":"nomatch"}}]
JSON
vf --all --no-cache
check "L-2 control: the stdout check of the entry's own command is still judged first (stdout_mismatch)" "$RC+'|'+$ST" "1|alpha:fail:stdout_mismatch"

# L-3 map check: covered (no missing, exit unchanged), reported under load_only, a dead glob is stale
mk_fx lo3; vm init --write; settle_fx_map; vm check
check "L-3 control: a settled map has an empty load_only list" 'j.ok+"|"+j.load_only.length' "true|0"
edit_fx_map 'const c=f.find(e=>e.id==="cost"); c.load_only=c.paths; c.paths=["_shared/lib/cost-none-*.cjs"]'; vm check
check "L-3 the module moved to load_only stays covered (no missing finding) and is listed under load_only" 'j.missing.length+"|"+j.load_only.join()' "0|_shared/lib/cost.cjs"
[[ $RC -eq 1 ]] && check "L-3 (a paths glob that matches nothing is the only finding, as before)" 'j.stale.map(s=>s.id+":"+s.reasons.join()).join()' "cost:paths_match_nothing" || ok "L-3 exit stays 0 for a load-only gap"
edit_fx_map 'const c=f.find(e=>e.id==="cost"); c.paths=["_shared/lib/cost.cjs"]; c.load_only=["_shared/lib/cost-none-*.cjs"]'; vm check
check "L-3 a load_only glob that matches no file is stale (load_only_matches_nothing), exit 1" "$RC+'|'+j.stale.map(s=>s.id+':'+s.reasons.join()).join()" "1|cost:load_only_matches_nothing"
vm sync --prune
check "L-3 sync --prune never drops an entry for a dead load_only glob" "j.removed.length" "0"
edit_fx_map 'const c=f.find(e=>e.id==="cost"); c.load_only=["_shared/lib/cost.cjs"]; c.paths=["_shared/lib/cost.cjs"]'; vm check
check "L-3 a file in paths and load_only is plain coverage, not a load_only gap" 'j.load_only.length' "0"

# L-4 --affected names changed load-only files
lo_repo lo4
lo_map '["_shared/lib/good.cjs","_shared/lib/other.cjs"]' <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
g "$P" checkout -q -b feat; printf 'module.exports = 3;\n' > "$P/_shared/lib/other.cjs"; g "$P" commit -q -am 'change a load-only module'; rm -f "$SPY"
vf --affected --no-cache
check "L-4 a changed load-only module selects its entry (not the others), names the file, and is NOT an all_fallback (it is mapped)" "$RC+'|'+j.selection+'|'+j.load_only_files.join()+'|'+j.features.map(f=>f.id).join()" "0|affected|_shared/lib/other.cjs|alpha"
printf -- '---\nverdict: PASS\n---\nbody\n' > "$P/V.md"; vf --affected --no-cache --out "$P/V.md"
grep -q '"load_only_files":\["_shared/lib/other.cjs"\]' "$P/V.md" && ok "L-4 the --out record names the changed load-only file" || bad "L-4 record: $(grep feature_verify "$P/V.md" | cut -c1-240)"
g "$P" checkout -q main; g "$P" checkout -q -b feat2; printf 'a2\n' >> "$P/src/a.txt"; g "$P" commit -q -am 'change a path file'
vf --affected --no-cache
check "L-4 control: a changed paths file selects its entry and carries no load_only_files" "$RC+'|'+j.selection+'|'+(j.load_only_files===undefined)" "0|affected|true"
