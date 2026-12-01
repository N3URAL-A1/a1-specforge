# Part 50 (Wave 4) — `ci docs-paths`: helpers, exit codes, hostile values, glob handling (FR-020).
# Sourced by run-tests.sh; helpers defined here are used by parts 51 and 52.
# Fixture repos are real `git init` repos inside the suite workdir, independent of the host git config.

# gx <repo> <git args...> — git for fixture repos: no global config, no hooks, fixed identity and branch.
gx() {
  local d="$1"; shift
  GIT_CONFIG_GLOBAL=/dev/null git -C "$d" -c init.defaultBranch=main -c core.hooksPath=/dev/null \
    -c user.name=fixture -c user.email=fixture@example.invalid "$@" >/dev/null 2>&1
}
# mk_gitrepo <VAR> <label> — an empty git work tree.
mk_gitrepo() {
  mk_workdir "$1" "$2"
  local d; eval "d=\${$1}"
  gx "$d" init -q
}
# put <repo> <relpath> <content> — writes a file (parents created) and tracks it.
put() {
  mkdir -p "$(dirname "$1/$2")"
  printf '%s' "$3" > "$1/$2"
  gx "$1" add -- "$2"
}
# put_untracked <repo> <relpath> <content> — a file git does not know.
put_untracked() { mkdir -p "$(dirname "$1/$2")"; printf '%s' "$3" > "$1/$2"; }
# dp <dir> <args...> — runs `a1-tools ci docs-paths` with cwd <dir>; sets RC, OUT, ERR.
dp() {
  local d="$1"; shift
  OUT="$(cd "$d" && node "$TOOLS" ci docs-paths "$@" 2>"$WORK/stderr.txt")"; RC=$?
  ERR="$(cat "$WORK/stderr.txt")"
}
# dpj <dir> <args...> — same with --json.
dpj() { local d="$1"; shift; dp "$d" --json "$@"; }
# st <json> <path> — the status of one candidate.
st() { jx "$1" "(j.candidates.find(c => c.path === $(printf '%s' "$2" | node -e 'process.stdout.write(JSON.stringify(require("fs").readFileSync(0,"utf8")))'))||{}).status"; }

mk_gitrepo D1 dp-basic
put "$D1" src/app.js 'console.log("nothing named here");
'
put "$D1" data/a.json '{}
'
put "$D1" data/b.json '{}
'

# --- exit 0: all unread; output shape ---
dpj "$D1" 'data/*.json'
expect "50.1 all unread: exit 0, status unread for both" "0|unread|unread" "$RC|$(st "$OUT" data/a.json)|$(st "$OUT" data/b.json)"
expect "50.1b json shape: repo_root, candidates, counts" '["candidates","counts","repo_root"]' "$(jx "$OUT" 'Object.keys(j).sort()')"
expect "50.1c candidate shape: path, reader_count, readers, status" '["path","reader_count","readers","status"]' "$(jx "$OUT" 'Object.keys(j.candidates[0]).sort()')"
expect "50.1d counts" '{"candidates":2,"read":0,"unread":2}' "$(jx "$OUT" 'j.counts')"
dp "$D1" 'data/*.json'
expect "50.1e text output names each candidate with status: unread" "0|status: unread  data/a.json" "$RC|$(printf '%s\n' "$OUT" | grep -F 'data/a.json')"
dp "$D1" 'data/*.json' >/dev/null; FIRST="$OUT"; dp "$D1" 'data/*.json'
expect "50.1f two runs are byte-identical" "$FIRST" "$OUT"

# --- exit 2: usage ---
dp "$D1"
expect "50.2 no candidate: exit 2, stdout empty, usage on stderr" "2||1" "$RC|$OUT|$([[ "$ERR" == *"docs-paths"* ]] && echo 1 || echo 0)"
dp "$D1" --bogus x
expect "50.2b unknown flag: exit 2" "2" "$RC"
dp "$D1" --repo-root
expect "50.2c --repo-root without a value: exit 2" "2" "$RC"
dp "$D1" --json --json 'data/*.json'
expect "50.2d duplicate flag: exit 2" "2" "$RC"
dp "$D1" --repo-root relative/dir 'data/*.json'
expect "50.2e relative --repo-root: exit 2" "2" "$RC"
dp "$D1" --repo-root "$WORK/does-not-exist" 'data/*.json'
expect "50.2f missing --repo-root: exit 2" "2" "$RC"

# --- exit 2: not a git work tree ---
mk_workdir PLAIN dp-plain; mkdir -p "$PLAIN/src"; : > "$PLAIN/src/a.js"
dp "$PLAIN" --repo-root "$PLAIN" 'src/*.js'
expect "50.3 plain directory as --repo-root: exit 2, no stdout" "2|" "$RC|$OUT"
mk_workdir NOGIT dp-nogit
dp "$NOGIT" 'src/*.js'
expect "50.3b cwd with no .git above: exit 2" "2" "$RC"
dp "$D1" --repo-root "$D1/src" 'app.js'
expect "50.3c --repo-root is a subdirectory of a work tree, not its top level: exit 2" "2" "$RC"
mk_workdir FAKEGIT dp-fakegit; mkdir -p "$FAKEGIT/.git"
dp "$FAKEGIT" --repo-root "$FAKEGIT" 'a'
expect "50.3d an empty .git directory is not a work tree: exit 2" "2" "$RC"

# --- exit 2: no candidate matches a tracked file ---
dp "$D1" 'nothing/*.json'
expect "50.4 glob matching no tracked file: exit 2" "2" "$RC"
dp "$D1" 'data/*.json' 'nothing/**'
expect "50.4b one pattern without a match among matching ones: exit 2 (fail closed), no partial report" "2|" "$RC|$OUT"
put_untracked "$D1" data/untracked.json '{}'
dp "$D1" 'data/untracked.json'
expect "50.4c an untracked file is no candidate: exit 2" "2" "$RC"

# --- hostile values: all exit 2, nothing executed or created ---
dp "$D1" -- -rf
expect "50.5 leading dash after --: exit 2" "2" "$RC"
dp "$D1" -x
expect "50.5b leading dash: exit 2" "2" "$RC"
dp "$D1" '../etc/passwd'
expect "50.5c leading ..: exit 2" "2" "$RC"
dp "$D1" 'data/../src/app.js'
expect "50.5d inner .. segment: exit 2" "2" "$RC"
dp "$D1" '/etc/passwd'
expect "50.5e absolute path outside the repo: exit 2" "2" "$RC"
dp "$D1" '/'
expect "50.5f root path: exit 2" "2" "$RC"
dp "$D1" 'data//a.json'
expect "50.5g empty path segment: exit 2" "2" "$RC"
dp "$D1" '.'
expect "50.5h bare dot: exit 2" "2" "$RC"
dp "$D1" 'data\a.json'
expect "50.5i backslash: exit 2" "2" "$RC"
dp "$D1" "$(printf 'a\nb')"
expect "50.5j newline in a value: exit 2" "2" "$RC"
RCNUL="$(cd "$D1" && node -e 'require(process.argv[1]).cmdCi("docs-paths", ["data/a.json", "x\u0000y"])' "$LIB/ci-cli.cjs" >/dev/null 2>&1; echo $?)"
expect "50.5k NUL byte in a value: exit 2" "2" "$RCNUL"
dp "$D1" "$(printf 'a%.0s' $(seq 1 5000))"
expect "50.5l over-long value: exit 2" "2" "$RC"
dp "$D1" 'x;touch PWNED'
expect "50.5m shell syntax is a literal pattern: exit 2 (no match), nothing executed" "2|no" "$RC|$([[ -e "$D1/PWNED" ]] && echo yes || echo no)"
dp "$D1" '$(touch PWNED)'
expect "50.5n command substitution text is literal: exit 2, nothing executed" "2|no" "$RC|$([[ -e "$D1/PWNED" ]] && echo yes || echo no)"

# absolute path INSIDE the repo is accepted and reported repo-relative
dpj "$D1" "$D1/data/a.json"
expect "50.5o absolute path inside the repo is made repo-relative" "0|[\"data/a.json\"]" "$RC|$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D1" "$D1/../$(basename "$D1")/data/a.json"
expect "50.5p absolute path with .. is refused even if it resolves inside" "2" "$RC"
# a leading ./ is normalised
dpj "$D1" './data/a.json'
expect "50.5q leading ./ is accepted" "0|[\"data/a.json\"]" "$RC|$(jx "$OUT" 'j.candidates.map(c => c.path)')"
# host git environment must not redirect the command
OUT="$(cd "$D1" && GIT_DIR=/nonexistent GIT_WORK_TREE=/nonexistent node "$TOOLS" ci docs-paths --json 'data/*.json' 2>/dev/null)"; RC=$?
expect "50.5r GIT_DIR / GIT_WORK_TREE from the environment are ignored" "0|2" "$RC|$(jx "$OUT" 'j.candidates.length')"

# --- glob semantics: only * ** ? are metacharacters, expansion is over tracked files in JS ---
mk_gitrepo D2 dp-globs
put "$D2" src/a.js 'x'
put "$D2" src/b.js 'x'
put "$D2" src/deep/c.js 'x'
put "$D2" 'app/(group)/page.tsx' 'x'
put "$D2" 'lib/[id].ts' 'x'
put "$D2" 'top.js' 'x'
dpj "$D2" 'src/*.js'
expect "50.6 * does not cross a slash" '["src/a.js","src/b.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'src/**'
expect "50.6b ** crosses slashes" '["src/a.js","src/b.js","src/deep/c.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" '**/*.js'
expect "50.6c **/ also matches the top level" '["src/a.js","src/b.js","src/deep/c.js","top.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'src/?.js'
expect "50.6d ? is one non-slash character" '["src/a.js","src/b.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'app/(group)/page.tsx'
expect "50.6e parentheses are literal" "0|1" "$RC|$(jx "$OUT" 'j.candidates.length')"
dpj "$D2" 'lib/[id].ts'
expect "50.6f brackets are literal, not a character class" "0|[\"lib/[id].ts\"]" "$RC|$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'lib/[a-z].ts'
expect "50.6g a bracket expression is NOT expanded: no match, exit 2" "2" "$RC"
dpj "$D2" 'src'
expect "50.6h a literal directory expands to the tracked files below it" '["src/a.js","src/b.js","src/deep/c.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'src/' 'src/a.js'
expect "50.6i overlapping patterns report each file once, sorted" '["src/a.js","src/b.js","src/deep/c.js"]' "$(jx "$OUT" 'j.candidates.map(c => c.path)')"
dpj "$D2" 'src/a.js' 'src/a.js'
expect "50.6j the same pattern twice reports the file once" "1" "$(jx "$OUT" 'j.candidates.length')"
dpj "$D2" 'src/a.j'
expect "50.6k a literal prefix is not a match (no implicit trailing *)" "2" "$RC"

# --- candidate cap: a runaway glob is refused, not spawned ---
mk_gitrepo D3 dp-cap
node -e '
const fs = require("fs"); const d = process.argv[1] + "/many"; fs.mkdirSync(d);
for (let i = 0; i < 1001; i++) fs.writeFileSync(d + "/f" + i + ".txt", "x");
' "$D3"
gx "$D3" add many
dp "$D3" 'many/*.txt'
expect "50.7 more than 1000 candidates: exit 2, no report" "2|" "$RC|$OUT"
dpj "$D3" 'many/f1?.txt'
expect "50.7b a narrower glob over the same tree still works" "0|10" "$RC|$(jx "$OUT" 'j.candidates.length')"

# a leading dash is refused even when a tracked file of that very name exists (it must not reach git as an option)
mk_gitrepo D4 dp-dashfile
put "$D4" -rf.txt 'x'
put "$D4" ok.txt 'x'
dp "$D4" -- -rf.txt
expect "50.8 a tracked file named -rf.txt is still refused as a leading-dash value: exit 2" "2|" "$RC|$OUT"
dp "$D4" -rf.txt
expect "50.8b same without --: exit 2" "2" "$RC"
dp "$D4" './-rf.txt'
expect "50.8c ./-rf.txt is refused too (the dash is checked after the ./ is dropped): exit 2" "2" "$RC"
dp "$D4" ok.txt
expect "50.8d (control) the other tracked file is reported: exit 0" "0" "$RC"
