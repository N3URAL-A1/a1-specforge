# shellcheck shell=bash
# Cases K-*: the `verify feature` result cache (spec 033 FR-006). Sourced by run-tests.sh.
# The spy marker count is the measure: a cache hit leaves it where the first run put it.
. "$HERE/cases-feature-0lib.sh"
ST='j.features.map(f=>f.id+":"+f.status).join(",")'
cache_files() { ls "$P/.a1/verify-cache" 2>/dev/null | wc -l | tr -d ' '; }

frepo kc
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
vf --all
check "K-1 first run: cache miss, both pass" "$RC+'|'+j.cache+'|'+j.cache_written+'|'+$ST" "0|miss|true|alpha:pass,beta:pass"
N1="$(spy_n)"
[[ "$N1" == 2 && "$(cache_files)" == 1 ]] && ok "K-1 two entries ran, one cache file written" || bad "K-1 spy=$N1 files=$(cache_files)"
vf --all
check "K-2 second run on the same HEAD sha and map hash: cache hit, same verdict" "$RC+'|'+j.cache+'|'+j.ok+'|'+$ST" "0|hit|true|alpha:pass,beta:pass"
[[ "$(spy_n)" == "$N1" ]] && ok "K-2 spy marker count unchanged: zero entry commands executed on the hit" || bad "K-2 spy $(spy_n) vs $N1"
vf --all --no-cache
check "K-3 --no-cache reports cache off and runs again" "$RC+'|'+j.cache+'|'+$ST" "0|off|alpha:pass,beta:pass"
[[ "$(spy_n)" == "$((N1 + 2))" ]] && ok "K-3 --no-cache executed both entries again (spy +2)" || bad "K-3 spy $(spy_n)"
N3="$(spy_n)"; vf --all
check "K-3 a plain run after --no-cache is still a hit (the first run's cache stays)" "$RC+'|'+j.cache" "0|hit"
[[ "$(spy_n)" == "$N3" ]] && ok "K-3 ... and executed nothing" || bad "K-3 spy moved to $(spy_n)"

# --no-cache neither reads nor writes
frepo kn
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
vf --all --no-cache; vf --all --no-cache
[[ "$(cache_files)" == 0 ]] && ok "K-4 --no-cache writes no cache file" || bad "K-4 files=$(cache_files)"
N="$(spy_n)"; vf --all
check "K-4 so the next plain run is a miss (it executes)" "$RC+'|'+j.cache" "0|miss"
[[ "$(spy_n)" == "$((N + 1))" ]] && ok "K-4 and the entry ran (spy +1): --no-cache had not stored anything" || bad "K-4 spy $(spy_n) vs $N"

# the key: HEAD sha, map hash, selection
frepo kk
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
vf --all; N="$(spy_n)"
vf alpha
check "K-5 another selection (one id) is its own key: miss" "j.cache" "miss"
[[ "$(spy_n)" == "$((N + 1))" ]] && ok "K-5 alpha ran again" || bad "K-5 spy $(spy_n)"
N="$(spy_n)"; printf 'a2\n' >> "$P/src/a.txt"; g "$P" commit -q -am 'new head'
vf --all
check "K-6 a new HEAD sha is a miss" "j.cache" "miss"
[[ "$(spy_n)" == "$((N + 2))" ]] && ok "K-6 both entries ran on the new HEAD" || bad "K-6 spy $(spy_n)"
N="$(spy_n)"; printf '\n' >> "$P/.a1/verify/feature-map.json"   # uncommitted: .a1/ is not a dirty tree, HEAD sha stays, only the map hash moves
vf --all
check "K-7 a changed map file (same HEAD sha, clean tree, new map hash) is a miss" "j.cache" "miss"
[[ "$(spy_n)" == "$((N + 2))" ]] && ok "K-7 both entries ran after the map changed" || bad "K-7 spy $(spy_n)"
vf --all
check "K-7 the uncommitted map change is dirty: it neither hits nor stores (PR #158 review M2)" "j.cache+'|'+j.cache_written" "miss|false"
g "$P" commit -q -am 'map newline'; vf --all; N="$(spy_n)"; vf --all
check "K-7 control: with the map committed and nothing changed since, the next call hits" "j.cache" "hit"
[[ "$(spy_n)" == "$N" ]] && ok "K-7 control executed nothing" || bad "K-7 control spy moved"

# dirty tree: never read, never written
printf 'dirty\n' >> "$P/src/b.txt"
FILES="$(cache_files)"; N="$(spy_n)"; vf --all
check "K-8 a dirty tree does not read the cache (miss) and reports it" "j.cache+'|'+j.cache_written" "miss|false"
[[ "$(spy_n)" == "$((N + 2))" && "$(cache_files)" == "$FILES" ]] && ok "K-8 entries ran and no cache file was added" || bad "K-8 spy=$(spy_n) files=$(cache_files) was $FILES"
git -C "$P" checkout -q -- src/b.txt

# K-12: a dirty or untracked file under .a1/verify/** (the entries' fixtures) is a dirty tree too
frepo kx
mkdir -p "$P/.a1/verify/fixtures"; printf 'fx\n' > "$P/.a1/verify/fixtures/f.txt"; g "$P" add -A; g "$P" commit -q -m fixture
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
vf --all; vf --all; N="$(spy_n)"
check "K-12 control: clean fixture, the second call hits" "j.cache" "hit"
printf 'changed\n' >> "$P/.a1/verify/fixtures/f.txt"; FILES="$(cache_files)"; vf --all
check "K-12 a modified tracked fixture under .a1/verify/ is dirty: miss, nothing stored" "j.cache+'|'+j.cache_written" "miss|false"
[[ "$(spy_n)" == "$((N + 1))" && "$(cache_files)" == "$FILES" ]] && ok "K-12 the entry ran again and no cache file was added" || bad "K-12 spy=$(spy_n) files=$(cache_files)"
git -C "$P" checkout -q -- .a1/verify/fixtures/f.txt; printf 'new\n' > "$P/.a1/verify/fixtures/untracked.txt"; vf --all
check "K-12 an untracked file under .a1/verify/ is dirty too" "j.cache+'|'+j.cache_written" "miss|false"
rm -f "$P/.a1/verify/fixtures/untracked.txt"

# only all-pass results are cached: a failing set, a flaky set and an unrunnable one are re-run every time
frepo kr
fmap <<'JSON'
[{"id":"red","paths":["src/a.txt"],"exit":1,"expectExit":0}]
JSON
vf --all; N="$(spy_n)"
[[ "$RC" == 1 && "$(cache_files)" == 0 ]] && ok "K-9 a failing run stores nothing" || bad "K-9 rc=$RC files=$(cache_files)"
vf --all
check "K-9 and the next call runs the failing entry again (miss)" "j.cache" "miss"
[[ "$(spy_n)" == "$((N + 2))" ]] && ok "K-9 red entry executed again (two attempts)" || bad "K-9 spy $(spy_n)"
frepo kf
fmap <<'JSON'
[{"id":"wobbly","paths":["src/a.txt"],"script":"f=$TMPDIR/flaky; if [ -e $f ]; then exit 0; else touch $f; exit 1; fi"}]
JSON
vf --all
[[ "$RC" == 0 && "$(cache_files)" == 0 ]] && ok "K-10 a flaky (green after retry) run is not cached" || bad "K-10 rc=$RC files=$(cache_files)"
frepo ku
fmap <<'JSON'
[{"id":"good","paths":["src/a.txt"]},{"id":"draft","paths":["src/a.txt"],"proposed":true,"noreach":true}]
JSON
vf --affected --base main
vf --all
[[ "$(cache_files)" == 0 ]] && ok "K-11 a set with an unrunnable entry is not cached" || bad "K-11 files=$(cache_files)"

# a cache from an earlier run cannot hide a map that no longer loads
frepo kb
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
vf --all
node -e 'const fs=require("fs"); const f=process.argv[1]; const m=JSON.parse(fs.readFileSync(f,"utf8")); m.features[0].kind="web"; fs.writeFileSync(f, JSON.stringify(m));' "$P/.a1/verify/feature-map.json"
g "$P" commit -q -am 'bad kind'
vf --all
check "K-12 after a cached green run, a map with an unsupported kind is still exit 2 (the loader runs before the cache)" "$RC+'|'+j.error" "2|unsupported_kind"
