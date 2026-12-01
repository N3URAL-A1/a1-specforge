# Part 52 (Wave 4) — the read rules of FR-020, one case per clause. Sourced after part 50.
# Needle set per candidate: full path, basename, ancestor directories with at least two segments.
# A reader is a tracked, non-Markdown, text file other than the candidate itself.

mk_gitrepo R1 dp-rules
put "$R1" data/full.json '{}'
put "$R1" config/settings.yaml 'a: 1'
put "$R1" content/listings/a.txt 'x'
put "$R1" a/b/c/deep.txt 'x'
put "$R1" public/x/y.txt 'x'
put "$R1" self/own.json 'own.json mentions itself'
put "$R1" docs/README.md 'x'
put "$R1" docs/guide.md 'x'
put "$R1" 'weird/dots.v1' 'x'
put "$R1" 'weird/axb.data' 'x'
put "$R1" 'dash/-weird.txt' 'x'

# one reader per clause, each line distinct so a wrong attribution shows up
put "$R1" readers/full.js 'load("data/full.json");
'
put "$R1" readers/base.js 'line one
use settings.yaml here
'
put "$R1" readers/dir.js 'const d = "content/listings";
'
put "$R1" readers/ancestor2.js 'path "a/b" is read dynamically
'
put "$R1" readers/root-only.js 'the words publicly, keycontent and a-b appear, and contents
'
put "$R1" readers/dashname.js 'cat -weird.txt
'

dpj "$R1" data/full.json
expect "52.1 full path hit: read, reader file:line" "1|read|[\"readers/full.js:1\"]" "$RC|$(st "$OUT" data/full.json)|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" config/settings.yaml
expect "52.2 basename hit: read, line 2" "1|[\"readers/base.js:2\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" content/listings/a.txt
expect "52.3 ancestor directory hit (two segments): read" "1|[\"readers/dir.js:1\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" a/b/c/deep.txt
expect "52.3b ancestor directory hit one level above the leaf directory: read" "1|[\"readers/ancestor2.js:1\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" public/x/y.txt
expect "52.4 the root segment as a glued substring is not a token (publicly, contents): unread" "0|unread|[]" "$RC|$(st "$OUT" public/x/y.txt)|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" content/listings/a.txt
expect_lacks "52.4b (control) the glued words in readers/root-only.js are not what made it read" "root-only.js" "$OUT"

# Markdown readers do not count (they document, they do not read)
put "$R1" notes/md-reader.md 'mentions own.json and data/full.json and sole-md.json
'
put "$R1" 'only/sole-md.json' '{}'
dpj "$R1" only/sole-md.json
expect "52.5 a Markdown file naming the candidate is no reader: unread, exit 0" "0|unread" "$RC|$(st "$OUT" only/sole-md.json)"
dpj "$R1" data/full.json
expect_lacks "52.5b Markdown never appears among readers" "md-reader.md" "$OUT"

# self reference
dpj "$R1" self/own.json
expect "52.6 the candidate naming itself is ignored: unread" "0|unread|[]" "$RC|$(st "$OUT" self/own.json)|$(jx "$OUT" 'j.candidates[0].readers')"
put "$R1" self/other.js 'require("own.json")
'
dpj "$R1" self/own.json
expect "52.6b another file naming it is a reader" "1|[\"self/other.js:1\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"

# untracked and binary files are not readers
mk_gitrepo R2 dp-readers-scope
put "$R2" t/target.json '{}'
put_untracked "$R2" untracked-reader.js 'target.json'
node -e 'require("fs").writeFileSync(process.argv[1] + "/bin.dat", Buffer.concat([Buffer.from("target.json"), Buffer.from([0, 1, 2, 0])]))' "$R2"
gx "$R2" add bin.dat
dpj "$R2" t/target.json
expect "52.7 an untracked file and a binary file are no readers: unread" "0|unread" "$RC|$(st "$OUT" t/target.json)"

# -F: needles are fixed strings, not regular expressions
dpj "$R1" weird/dots.v1
expect "52.8 setup: dots.v1 is unread" "0" "$RC"
put "$R1" readers/regexlike.js 'dotsXv1 and axb-data
'
dpj "$R1" weird/dots.v1
expect "52.8b a regex match that is not a literal match does not count (fixed-string search)" "0|unread" "$RC|$(st "$OUT" weird/dots.v1)"
dpj "$R1" dash/-weird.txt
expect "52.9 a candidate whose name starts with a dash is searched as data, not as an option" "1|[\"readers/dashname.js:1\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"

# the basename rule is deliberately broad: a very common basename over-reports (safe direction)
put "$R1" tools/gen.js 'copy("README.md");
'
dpj "$R1" docs/README.md
expect "52.10 common basename README.md: any non-Markdown mention of the name makes docs/README.md read" "1|read|[\"tools/gen.js:1\"]" "$RC|$(st "$OUT" docs/README.md)|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$R1" docs/guide.md
expect "52.10b the same file set: guide.md is untouched by that mention" "0|unread" "$RC|$(st "$OUT" docs/guide.md)"

# reader cap and order
mk_gitrepo R3 dp-cap5
put "$R3" lib/shared.json '{}'
for n in g f e d c b a; do put "$R3" "r/$n.js" "use shared.json
"; done
put "$R3" r/z-multi.js 'x
y shared.json
shared.json again
'
dpj "$R3" lib/shared.json
expect "52.11 at most 5 readers, sorted by path, first five" '["r/a.js:1","r/b.js:1","r/c.js:1","r/d.js:1","r/e.js:1"]' "$(jx "$OUT" 'j.candidates[0].readers')"
expect "52.11b the report still says how many readers exist" "8" "$(jx "$OUT" 'j.candidates[0].reader_count')"
dp "$R3" lib/shared.json
expect "52.11c text output lists 5 readers and a remainder note" "5|1" "$(printf '%s\n' "$OUT" | grep -c '^  r/')|$(printf '%s\n' "$OUT" | grep -c 'more reader')"
put "$R3" r/zz-last.js 'a
b
c shared.json
'
dpj "$R3" lib/shared.json
expect "52.11d a reader keeps its FIRST matching line" '["r/a.js:1","r/b.js:1","r/c.js:1","r/d.js:1","r/e.js:1"]' "$(jx "$OUT" 'j.candidates[0].readers')"
mk_gitrepo R3b dp-cap5-multi
put "$R3b" lib/shared.json '{}'
put "$R3b" r/only.js 'a
b
shared.json
shared.json
'
dpj "$R3b" lib/shared.json
expect "52.11e one file with two matching lines is one reader, first line" '["r/only.js:3"]' "$(jx "$OUT" 'j.candidates[0].readers')"

# deterministic: same tree built in the opposite order gives the same bytes
mk_gitrepo R4a dp-order-a; mk_gitrepo R4b dp-order-b
for n in 1 2 3; do put "$R4a" "m/f$n.js" 'use t.json
'; done
put "$R4a" d/t.json '{}'
put "$R4b" d/t.json '{}'
for n in 3 2 1; do put "$R4b" "m/f$n.js" 'use t.json
'; done
dpj "$R4a" 'd/*.json' 'd/t.json'; A="$OUT"
dpj "$R4b" 'd/t.json' 'd/*.json'; B="$OUT"
expect "52.12 same tracked tree, other creation and argument order: identical output except repo_root" "$(jx "$A" '{...j, repo_root: ""}')" "$(jx "$B" '{...j, repo_root: ""}')"

# a tracked file whose name holds control characters is never a candidate and never reaches git grep
mk_gitrepo R5 dp-ctrl
put "$R5" ok.json '{}'
put "$R5" "$(printf 'bad\tname.json')" '{}'
dpj "$R5" '*.json'
expect "52.13 a tracked name with a control character is skipped, the rest is reported" "0|[\"ok.json\"]" "$RC|$(jx "$OUT" 'j.candidates.map(c => c.path)')"
