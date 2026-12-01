# Part 62 (fix round B) — the two a1-pr-review blocks that write into the reviewed tree, EXECUTED from the markdown:
#   01-detect.md step 1.4 (prepare .a1-review) and 03-draft.md step 3.2a (CI audit JSON).
# A reviewed branch can commit a symlink at `.a1-review` or `.a1-review/ci-audit.json`; the block must never write through it.
# The fenced block under the step heading is extracted (so the test breaks when the doc changes), `<worktree_path>`,
# `<worktree>`, `<repo>` and `<n>` are substituted, and it runs with bash against fixture git repos.
# RED proof: 62.1/62.2/62.3 turn red when the guard lines of 1.4 are removed (the victim file gains a `.gitignore`
# or the write goes through the symlink); 62.5 turns red when 3.2a writes `> "<worktree>/.a1-review/ci-audit.json"` again
# (the victim file is overwritten with the audit JSON).
# Sourced by run-tests.sh after part 50 (uses its helpers).

PRD="$REPO_ROOT/skills/a1-pr-review/workflows"
mk_workdir W62 pr-review-writes

# extract_block <markdown> <heading-prefix> <worktree> <out> — the first ```bash block after the heading, substituted.
extract_block() {
  node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const h = t.indexOf(process.argv[2]);
const f = h < 0 ? -1 : t.indexOf("```bash\n", h);
const e = f < 0 ? -1 : t.indexOf("\n```", f + 8);
if (e < 0) process.exit(3);
let b = t.slice(f + 8, e);
for (const [k, v] of [["<worktree_path>", process.argv[3]], ["<worktree>", process.argv[3]], ["<repo>", process.argv[5]], ["<n>", "1"]]) b = b.split(k).join(v);
process.stdout.write(b + "\n");
' "$1" "$2" "$3" "" "$REPO_ROOT" > "$4"
}

# fixture repo with a victim directory next to it; $1 = name; prints nothing, sets FX (repo) and VICT (victim dir)
mk62() {
  FX="$W62/$1"; VICT="$W62/$1-victim"
  mkdir -p "$FX" "$VICT"
  gx "$FX" init -q
  printf 'precious\n' > "$VICT/ci-audit.json"
  printf 'precious\n' > "$VICT/.gitignore"
  put "$FX" README.txt 'x
'
}
run62() { ( cd "$FX" && bash "$1" >"$W62/out.txt" 2>&1 ); RC62=$?; OUT62="$(cat "$W62/out.txt")"; }

extract_block "$PRD/01-detect.md" "### 1.4" "$W62/R_PLACEHOLDER" "$W62/detect.tpl"
expect "62.0 the 1.4 block was extracted and writes .a1-review/.gitignore" "0" "$([[ -s "$W62/detect.tpl" ]] && grep -q '.gitignore' "$W62/detect.tpl" && echo 0 || echo 1)"
extract_block "$PRD/03-draft.md" "### 3.2a" "$W62/R_PLACEHOLDER" "$W62/draft.tpl"
expect "62.0b the 3.2a block was extracted and calls ci audit" "0" "$([[ -s "$W62/draft.tpl" ]] && grep -q 'ci audit' "$W62/draft.tpl" && echo 0 || echo 1)"
detect_block() { extract_block "$PRD/01-detect.md" "### 1.4" "$FX" "$W62/detect.sh"; }
draft_block() { extract_block "$PRD/03-draft.md" "### 3.2a" "$FX" "$W62/draft.sh"; }

# 62.1 a tracked symlink at .a1-review pointing at a victim directory
mk62 s1
ln -s "$VICT" "$FX/.a1-review"; gx "$FX" add -- .a1-review
detect_block; run62 "$W62/detect.sh"
expect "62.1 tracked symlink .a1-review: STOP with exit 1" "1" "$RC62"
expect_has "62.1b the STOP line names the symlink" "STOP" "$OUT62"
expect "62.1c the victim .gitignore is untouched" "precious" "$(cat "$VICT/.gitignore")"

# 62.2 an (untracked) symlink at .a1-review/.gitignore
mk62 s2
mkdir -p "$FX/.a1-review"; ln -s "$VICT/.gitignore" "$FX/.a1-review/.gitignore"
detect_block; run62 "$W62/detect.sh"
expect "62.2 .a1-review/.gitignore is a symlink: STOP with exit 1, victim untouched" "1|precious" "$RC62|$(cat "$VICT/.gitignore")"

# 62.3 the branch tracks a file below .a1-review (also with another case spelling)
mk62 s3
put "$FX" .a1-review/findings.json '{}
'
detect_block; run62 "$W62/detect.sh"
expect "62.3 tracked .a1-review/findings.json: STOP with exit 1" "1" "$RC62"
mk62 s3b
put "$FX" .A1-Review/findings.json '{}
'
detect_block; run62 "$W62/detect.sh"
expect "62.3b tracked .A1-Review (other case): STOP with exit 1" "1" "$RC62"

# 62.4 a clean tree: the directory and the self-ignoring .gitignore are created
mk62 s4
detect_block; run62 "$W62/detect.sh"
expect "62.4 clean tree: exit 0, .gitignore holds a star" "0|*" "$RC62|$(cat "$FX/.a1-review/.gitignore" 2>/dev/null)"
detect_block; run62 "$W62/detect.sh"
expect "62.4b a second run is idempotent: exit 0" "0" "$RC62"

# 62.5 3.2a: a tracked symlink .a1-review/ci-audit.json must not be written through
mk62 s5
mkdir -p "$FX/.github/workflows"
printf 'name: x\non: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo hi\n' > "$FX/.github/workflows/x.yml"
mkdir -p "$FX/.a1-review"; ln -s "$VICT/ci-audit.json" "$FX/.a1-review/ci-audit.json"
P5="$W62/tmp5"; mkdir -p "$P5"
draft_block; ( cd "$FX" && TMPDIR="$P5" bash "$W62/draft.sh" >"$W62/out.txt" 2>&1 ); RC62=$?; OUT62="$(cat "$W62/out.txt")"
expect "62.5 the symlinked ci-audit.json target is not overwritten" "precious" "$(cat "$VICT/ci-audit.json")"
expect_has "62.5b a clean audit prints the PR-body line, not raw JSON" "clean" "$OUT62"
expect_lacks "62.5b2 the raw JSON is not printed" '"counts"' "$OUT62"
expect_has "62.5c the exit code line is printed" "ci audit exit=0" "$OUT62"
expect "62.5d no temp file is left in the block's private TMPDIR" "0" "$(find "$P5" -mindepth 1 | wc -l | tr -d ' ')"
expect "62.5e nothing was written into the reviewed tree (the symlink is the only entry in .a1-review)" "ci-audit.json" "$(ls -A "$FX/.a1-review")"

# 62.6 a large audit result is summarised (50 lines + a count line), never cut off and reported as "did not run"
mk62 s6
mkdir -p "$FX/.github/workflows"
node -e 'let s = "on: workflow_dispatch\njobs:\n"; for (let i = 0; i < 400; i++) s += "  j" + i + ":\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n"; require("fs").writeFileSync(process.argv[1], s);' "$FX/.github/workflows/big.yml"
P6="$W62/tmp6"; mkdir -p "$P6"
draft_block; ( cd "$FX" && TMPDIR="$P6" bash "$W62/draft.sh" >"$W62/out.txt" 2>&1 ); RC62=$?; OUT62="$(cat "$W62/out.txt")"
expect "62.6 exit 0 and exactly 50 finding lines" "0|50" "$RC62|$(grep -c '^- CI-005' "$W62/out.txt")"
expect_has "62.6b the remainder is counted" "- ... 350 more" "$OUT62"
expect_lacks "62.6c a large result is not reported as did-not-run" "did not run" "$OUT62"
expect_has "62.6d the waived count line closes the output" "Waived: 0" "$OUT62"

# 62.7 mktemp fails: the step must not block (exit 0) and writes the did-not-run line
mk62 s7
draft_block; ( cd "$FX" && TMPDIR="$W62/does-not-exist" bash "$W62/draft.sh" >"$W62/out.txt" 2>&1 ); RC62=$?; OUT62="$(cat "$W62/out.txt")"
expect "62.7 mktemp failure: exit 0 (the step never blocks the PR)" "0" "$RC62"
expect_has "62.7b the did-not-run line is written" "CI cost guard audit did not run" "$OUT62"
# 62.8 a hostile file name (backtick, @mention) and a finding without a line: the name stays inside one code span, no `:null`
mk62 s8
mkdir -p "$FX/.github/workflows"
printf 'name: x\non: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n' > "$FX/.github/workflows/a\`@rob\`.yml"
ln -s does-not-exist "$FX/.github/workflows/dead.yml"
P8="$W62/tmp8"; mkdir -p "$P8"
draft_block; ( cd "$FX" && TMPDIR="$P8" bash "$W62/draft.sh" >"$W62/out.txt" 2>&1 ); RC62=$?; OUT62="$(cat "$W62/out.txt")"
expect "62.8 the file name carries no backtick inside the code span and sits in one span" "1" "$(grep -c '^- CI-005 error `.github/workflows/a@rob.yml:4` ' "$W62/out.txt")"
expect_lacks "62.8b the location is never printed outside a code span" "error .github" "$OUT62"
expect "62.8c a finding without a line prints the file only, in a code span" "1" "$(grep -c '^- CI-000 error `.github/workflows/dead.yml` ' "$W62/out.txt")"
expect_lacks "62.8d no :null in the output" ":null" "$OUT62"
# RED proof: 62.8 - put `x.file + ":" + x.line` back into 3.2a (62.8, 62.8c, 62.8d red).
# RED proof: 62.6 - put `head -c 65536 "$CI_JSON"` back (raw JSON, 62.5b2 red) or drop the .slice(0, 50) cap (62.6 red);
# 62.7 - put `exit 1` back into the mktemp failure branch (62.7 red).
