# Part 61 (fix round B) — step 1h of skills/a1-new-project/workflows/01-bootstrap.md EXECUTED: the first
# `if ... fi` of the fenced bash block (the "render only when no workflow exists" check) is extracted from the
# markdown, `<repo>` is replaced by this checkout, and it runs against five workflow directories with bash and
# (when installed) zsh. The test breaks when the doc changes its check.
# RED proof: put `ls "$PROOT"/.github/workflows/*.yml "$PROOT"/.github/workflows/*.yaml` back as the condition:
# 61.3 (only x.yml) and 61.4 (only x.yaml) turn red (the unmatched glob makes ls fail, ci.yml is rendered next to a workflow)
# and 61.6 (only ci.yml: the render is attempted over it, ci template --write refuses, exit 1).
# Sourced by run-tests.sh.

BOOT="$REPO_ROOT/skills/a1-new-project/workflows/01-bootstrap.md"
mk_workdir B61 bootstrap-1h
node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const h = t.indexOf("## 1h. CI cost guard");
const f = t.indexOf("```bash\n", h);
const e = t.indexOf("\n```", f + 8);
if (h < 0 || f < 0 || e < 0) process.exit(3);
const lines = t.slice(f + 8, e).split("\n");
const start = lines.findIndex((l) => /^if /.test(l));
const end = lines.findIndex((l, i) => i > start && /^fi$/.test(l));
if (start < 0 || end < 0) process.exit(4);
process.stdout.write(lines.slice(start, end + 1).join("\n").split("<repo>").join(process.argv[2]) + "\n");
' "$BOOT" "$REPO_ROOT" > "$B61/check.sh"
expect "61.0 the 1h check block was extracted from the markdown" "0" "$([[ -s "$B61/check.sh" ]] && grep -q 'ci template --write' "$B61/check.sh" && echo 0 || echo 1)"
expect_lacks "61.0b the extracted check does not rely on ls with two globs" ".yml \"\$PROOT\"/.github/workflows/*.yaml" "$(cat "$B61/check.sh")"

# run_1h <shell> <case> <setup...> — builds a project root, runs the block; prints "rendered" or "kept" or "rc=N".
run_1h() {
  local sh="$1" name="$2"; shift 2
  local root="$B61/$sh-$name"
  mkdir -p "$root"
  case "$name" in
    nodir) ;;
    empty) mkdir -p "$root/.github/workflows" ;;
    yml) mkdir -p "$root/.github/workflows"; : > "$root/.github/workflows/x.yml" ;;
    yaml) mkdir -p "$root/.github/workflows"; : > "$root/.github/workflows/x.yaml" ;;
    cionly) mkdir -p "$root/.github/workflows"; printf 'name: ci\n' > "$root/.github/workflows/ci.yml" ;;
    both) mkdir -p "$root/.github/workflows"; : > "$root/.github/workflows/x.yml"; : > "$root/.github/workflows/y.yaml" ;;
  esac
  ( cd "$root" && PROOT="$root" "$sh" "$B61/check.sh" >/dev/null 2>&1 ); local rc=$?
  if [[ $rc -ne 0 ]]; then echo "rc=$rc"; elif grep -qs A1_CI_PLACEHOLDER "$root/.github/workflows/ci.yml"; then echo rendered; else echo kept; fi
}
for sh in bash zsh; do
  if ! command -v "$sh" >/dev/null 2>&1; then ok "61.skip $sh is not installed; its cases are skipped"; continue; fi
  expect "61.1 [$sh] no .github/workflows directory: the template is rendered" "rendered" "$(run_1h "$sh" nodir)"
  expect "61.2 [$sh] empty workflows directory: rendered" "rendered" "$(run_1h "$sh" empty)"
  expect "61.3 [$sh] only x.yml: kept (no ci.yml next to it)" "kept" "$(run_1h "$sh" yml)"
  expect "61.4 [$sh] only x.yaml: kept" "kept" "$(run_1h "$sh" yaml)"
  expect "61.6 [$sh] only ci.yml (a re-run): the block succeeds, nothing is rendered over it" "kept" "$(run_1h "$sh" cionly)"
  expect "61.5 [$sh] x.yml and y.yaml: kept" "kept" "$(run_1h "$sh" both)"
done
