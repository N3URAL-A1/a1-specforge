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
draft_block; run62 "$W62/draft.sh"
expect "62.5 the symlinked ci-audit.json target is not overwritten" "precious" "$(cat "$VICT/ci-audit.json")"
expect_has "62.5b the audit JSON is printed by the block (the section can still be composed)" '"counts"' "$OUT62"
expect_has "62.5c the exit code line is printed" "ci audit exit=0" "$OUT62"
expect "62.5d no temp file is left in TMPDIR by the block" "0" "$(find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'ci-audit.*' 2>/dev/null | wc -l | tr -d ' ')"
expect "62.5e nothing was written into the reviewed tree (the symlink is the only entry in .a1-review)" "ci-audit.json" "$(ls -A "$FX/.a1-review")"
