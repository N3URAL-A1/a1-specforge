# Part 53 (fix round B) — `ci docs-paths`: the first path segment is a needle, and reader names are escaped.
# Sourced by run-tests.sh after part 50 (uses its helpers).
#
# RED proof, segments: drop the `segHits` concatenation in readersFor() (or the second grepAll call in
# buildReport) of _shared/lib/ci-docs-paths.cjs: 53.1, 53.2 and 53.3 turn red (status unread, exit 0), 53.5 stays green.
# RED proof, names: replace `shown(r.file)` and `shown(c)` in buildReport by the raw values: 53.7 and 53.8 turn red.

mk_gitrepo G1 dp-segments
put "$G1" content/listings/haus.md '# Haus
'
put "$G1" docs/guide.md '# guide
'
put "$G1" docs/ops/run.md '# run
'
put "$G1" notes/todo.md '# todo
'
put "$G1" astro.config.mjs "const posts = glob('content/**/*.md');
"
put "$G1" mkdocs.yml 'site_name: x
docs_dir: docs
'
put "$G1" scripts/lint.sh 'for f in docs/ops/*.md; do echo "$f"; done
'
# lines that mention the word `notes` only glued to other characters, or only in a longer word
put "$G1" scripts/other.sh 'echo notebook denotes keynotes notes_old notes.txt xnotes
'

dpj "$G1" content/listings/haus.md
expect "53.1 an Astro glob names only the top-level directory (content/**): read, reader named" "1|read|[\"astro.config.mjs:1\"]" "$RC|$(st "$OUT" content/listings/haus.md)|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$G1" docs/guide.md
expect "53.2 mkdocs docs_dir: docs (token at the end of the line): read, only that reader (docs/ops/*.md in lint.sh names another directory)" "1|read|[\"mkdocs.yml:2\"]" "$RC|$(st "$OUT" docs/guide.md)|$(jx "$OUT" 'j.candidates[0].readers')"
dpj "$G1" docs/ops/run.md
expect "53.3 a shell loop over docs/ops/*.md reads docs/ops/run.md through the ancestor directory (two segments); mkdocs docs_dir reads it too" "1|read|[\"mkdocs.yml:2\",\"scripts/lint.sh:1\"]" "$RC|$(st "$OUT" docs/ops/run.md)|$(jx "$OUT" 'j.candidates[0].readers')"
put "$G1" scripts/loop2.sh 'for f in docs/*.md; do echo "$f"; done
'
dpj "$G1" docs/guide.md
expect "53.3b for f in docs/*.md reads docs/guide.md through the segment form seg/ (both readers listed)" "1|[\"mkdocs.yml:2\",\"scripts/loop2.sh:1\"]" "$RC|$(jx "$OUT" 'j.candidates[0].readers')"
dp "$G1" docs/guide.md
expect_has "53.3c text output names the reader" "scripts/loop2.sh:1" "$OUT"

dpj "$G1" notes/todo.md
expect "53.5 a top-level segment that appears nowhere as a token stays unread, exit 0" "0|unread|[]" "$RC|$(st "$OUT" notes/todo.md)|$(jx "$OUT" 'j.candidates[0].readers')"
# token forms: quote, backtick, slash, whitespace, line start and end
for form in "\"notes\"" "'notes'" '`notes`' 'cd notes' 'notes' 'a/notes' 'x = notes/*.md' 'ls ./notes/' 'notes/' 'p="notes/${f}"' 'a:notes/**'; do
  mk_gitrepo G2 dp-seg-form
  put "$G2" notes/todo.md 'x'
  put "$G2" r.txt "$form
"
  dpj "$G2" notes/todo.md
  expect "53.6 token form '$form' counts as a reader" "1" "$RC"
done
for form in 'notebook' 'notes_old' 'keynotes' 'notes.txt' '(notes)' 'notes-old' 'notes/x.js' 'xnotes/' 'dir=notes'; do
  mk_gitrepo G2 dp-seg-neg
  put "$G2" notes/todo.md 'x'
  put "$G2" r.txt "$form
"
  dpj "$G2" notes/todo.md
  expect "53.6b glued form '$form' is not a reader (the limit is documented in the module header)" "0" "$RC"
done
# a glob over a DIFFERENT directory below the same top-level one does not read this file
mk_gitrepo G4 dp-seg-sibling
put "$G4" docs/guide.md 'x'
put "$G4" docs/ops/run.md 'x'
put "$G4" scripts/lint.sh 'for f in docs/ops/*.md; do echo "$f"; done
'
dpj "$G4" docs/guide.md
expect "53.6e docs/ops/*.md does not read docs/guide.md (precision: seg/ must be followed by a non-name character)" "0|unread" "$RC|$(st "$OUT" docs/guide.md)"
# a first segment with regex metacharacters is literal
mk_gitrepo G3 dp-seg-meta
put "$G3" 'a.b+c/x.txt' 'x'
put "$G3" r1.txt 'aXb+c is not it
'
dpj "$G3" 'a.b+c/x.txt'
expect "53.6c metacharacters in the segment are literal (aXb+c does not read a.b+c)" "0" "$RC"
put "$G3" r2.txt 'cd a.b+c
'
dpj "$G3" 'a.b+c/x.txt'
expect "53.6d the literal segment as a token reads" "1" "$RC"

# --- reader names with control characters never reach the terminal raw ---
ESCB="$(printf '\033')"; BELB="$(printf '\007')"; RLO="$(printf '\342\200\256')"; C1B="$(printf '\302\233')"
mk_gitrepo N1 dp-names
put "$N1" data/target.json '{}'
put "$N1" "scripts/r${ESCB}]0;pwned${BELB}${RLO}${C1B}.js" 'load("data/target.json");
'
dpj "$N1" data/target.json
RAWJ="$OUT"
expect "53.7 the hostile-named reader still makes the path read (exit 1, one reader)" "1|read|1" "$RC|$(st "$OUT" data/target.json)|$(jx "$OUT" 'j.candidates[0].reader_count')"
expect "53.7b JSON: no ESC, BEL, C1 or bidi byte in the output; the escapes are there" "clean|true" "$(node -e '
const t = require("fs").readFileSync(0, "utf8");
const raw = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/.test(t);
const esc = ["\\u001b", "\\u0007", "\\u202e", "\\u009b"].every((e) => t.includes(e));
process.stdout.write((raw ? "dirty" : "clean") + "|" + esc);
' <<< "$RAWJ")"
dp "$N1" data/target.json
RAWT="$OUT"
expect "53.8 text: no ESC, BEL, C1 or bidi byte in the output; the escapes are there; the line number stays" "clean|true" "$(node -e '
const t = require("fs").readFileSync(0, "utf8");
const raw = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/.test(t);
const esc = ["\\u001b", "\\u0007", "\\u202e", "\\u009b", ".js:1"].every((e) => t.includes(e));
process.stdout.write((raw ? "dirty" : "clean") + "|" + esc);
' <<< "$RAWT")"
# the same for a CANDIDATE name (tracked names with a bidi override or a C1 character are allowed candidates)
put "$N1" "data/cand${RLO}${C1B}.json" '{}'
dpj "$N1" 'data/cand*.json'
expect "53.9 a candidate name with bidi/C1 characters is escaped in JSON (parsed path holds the escapes, raw bytes absent)" "clean|true" "$(
  node -e '
const t = require("fs").readFileSync(0, "utf8");
const p = JSON.parse(t).candidates[0].path;
process.stdout.write((/[\u007f-\u009f\u202a-\u202e]/.test(t) ? "dirty" : "clean") + "|" + (p === "data/cand\\u202e\\u009b.json"));
' <<< "$OUT")"
dp "$N1" 'data/cand*.json'
expect "53.9b the same name in the text output" "clean|true" "$(
  node -e '
const t = require("fs").readFileSync(0, "utf8");
process.stdout.write((/[\u007f-\u009f\u202a-\u202e]/.test(t) ? "dirty" : "clean") + "|" + t.includes("cand\\u202e\\u009b.json"));
' <<< "$OUT")"

# A quoted path component is a token: join(cwd, '.a1', 'runbooks', ..) reads the whole top-level directory (documented over-report).
mk_gitrepo G5 dp-seg-join
put "$G5" .a1/phases/x/PLAN.md 'x'
put "$G5" .a1/runbooks/r.md 'x'
put "$G5" tests/r.test.ts "readFileSync(join(process.cwd(), '.a1', 'runbooks', 'r.md'))
"
dpj "$G5" '.a1/phases/**'
expect "53.10 a quoted top-level component reads everything below it (documented over-report)" "1|read" "$RC|$(st "$OUT" .a1/phases/x/PLAN.md)"

# 53.11: "one process for all candidates" (the header of ci-docs-paths.cjs): the number of `git grep` runs does not grow with the
# number of candidates. A `git` shim first on PATH (gitEnv() of the module keeps PATH) logs one line per `grep` call and execs the real git
# by absolute path. 53.11a proves the shim is the git that node resolves (a probe call is logged); 53.11b/c count.
# RED proof: in a copy of ci-docs-paths.cjs turn the call in buildReport into a per-candidate loop (`const hits = candidates.flatMap((c) => grepAll(root, needleMap.get(c), false))`):
# 1 candidate stays at 2 calls, 50 candidates give 51 calls: 53.11c red.
REAL_GIT="$(command -v git)"
SHIM="$WORK/git-shim"; SHIMLOG="$WORK/git-shim.log"
mkdir -p "$SHIM"
printf '#!/bin/bash\nfor a in "$@"; do if [ "$a" = grep ]; then echo grep >> "%s"; break; fi; done\nexec "%s" "$@"\n' "$SHIMLOG" "$REAL_GIT" > "$SHIM/git"
chmod +x "$SHIM/git"
mk_gitrepo G6 dp-one-process
put "$G6" src/user.js 'read("data/f1.json")
'
mkdir -p "$G6/data"; for i in $(seq 1 50); do printf '{}' > "$G6/data/f$i.json"; done; gx "$G6" add -A
: > "$SHIMLOG"
(cd "$G6" && PATH="$SHIM:$PATH" node -e 'require("child_process").execFileSync("git", ["-C", ".", "grep", "-q", "x"], { stdio: "ignore" })' 2>/dev/null)
expect "53.11a the shim is the git that node resolves through env.PATH (probe grep logged)" "1" "$(wc -l < "$SHIMLOG" | tr -d ' ')"
: > "$SHIMLOG"; PATH="$SHIM:$PATH" dpj "$G6" 'data/f1.json'
G6_ONE="$(wc -l < "$SHIMLOG" | tr -d ' ')"; G6_ONE_FACTS="$RC|$(jx "$OUT" 'j.counts.candidates')"
: > "$SHIMLOG"; PATH="$SHIM:$PATH" dpj "$G6" 'data/f*.json'
G6_MANY="$(wc -l < "$SHIMLOG" | tr -d ' ')"; G6_MANY_FACTS="$RC|$(jx "$OUT" 'j.counts.candidates')"
expect "53.11b the runs are real (1 and 50 candidates, exit 1 = read)" "1|1 1|50" "$G6_ONE_FACTS $G6_MANY_FACTS"
expect "53.11c two git grep runs (needles, first segments) for 1 candidate and for 50: one process per kind, not per candidate" "2 2" "$G6_ONE $G6_MANY"
