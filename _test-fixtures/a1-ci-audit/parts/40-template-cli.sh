# Part 40 (Wave 3) — `ci template`: render, create-only --write, branch validation (FR-001, AC-032-5.1,
# AC-032-1.2 write-refusal half). Sourced by run-tests.sh.

TEMPLATE_FILE="$REPO_ROOT/_shared/templates/ci/ci.yml.template"

# ci_template <args...> — runs `a1-tools ci template` with cwd $WORK; sets RC, OUT, ERR.
ci_template() {
  OUT="$(cd "$WORK" && node "$TOOLS" ci template "$@" 2>"$WORK/stderr.txt")"; RC=$?
  ERR="$(cat "$WORK/stderr.txt")"
}

# yaml_json <file> — the ci-yaml reader's value as JSON, or {"__error": reason} (the reader is the subset the audit uses).
yaml_json() {
  node -e '
const { parse } = require(process.argv[1]);
const r = parse(require("fs").readFileSync(process.argv[2], "utf8"));
process.stdout.write(JSON.stringify(r.ok ? r.value : { __error: r.reason, line: r.line }));
' "$LIB/ci-yaml.cjs" "$1"
}

# --- stdout render ---
ci_template
expect "40.1 render to stdout exits 0" "0" "$RC"
expect_has "40.1b default branch is main" "    branches: [main]" "$OUT"
expect_lacks "40.1c no placeholder left in the render" "{{DEFAULT_BRANCH}}" "$OUT"
printf '%s\n' "$OUT" > "$WORK/render-main.yml"
sed 's/{{DEFAULT_BRANCH}}/main/g' "$TEMPLATE_FILE" | cmp -s - "$WORK/render-main.yml" && ok "40.1d render is the template with only the placeholder replaced" || bad "40.1d render differs from the template beyond the placeholder"
[[ -z "$ERR" ]] && ok "40.1e render writes nothing to stderr" || bad "40.1e stderr: $ERR"
expect "40.1f render parses with the Wave 1 YAML reader (no CI-000 cause)" "null" "$(jx "$(yaml_json "$WORK/render-main.yml")" 'j.__error ?? null')"

ci_template --default-branch master
expect "40.2 --default-branch master exits 0" "0" "$RC"
expect_has "40.2b push limited to master (AC-032-5.1)" "    branches: [master]" "$OUT"
expect_lacks "40.2c main no longer present as a branch" "branches: [main]" "$OUT"
expect_has "40.2d the classifier receives the same default branch" "DEFAULT_BRANCH: master" "$OUT"

ci_template --default-branch release/1.0
printf '%s\n' "$OUT" > "$WORK/render-rel.yml"
expect "40.3 a branch with slash and dot is read back unchanged" '["release/1.0"]' "$(jx "$(yaml_json "$WORK/render-rel.yml")" 'j.on.push.branches')"
ci_template --default-branch true
printf '%s\n' "$OUT" > "$WORK/render-true.yml"
expect "40.3b a branch named like a YAML keyword stays a string" '["true"]' "$(jx "$(yaml_json "$WORK/render-true.yml")" 'j.on.push.branches')"
ci_template --default-branch 1.5
printf '%s\n' "$OUT" > "$WORK/render-num.yml"
expect "40.3c a number-like branch stays a string" '["1.5"]' "$(jx "$(yaml_json "$WORK/render-num.yml")" 'j.on.push.branches')"

# --- --write: create only ---
ci_template --default-branch master --write "$WORK/new/deep/ci.yml"
expect "40.4 --write to a missing path (missing parents) exits 0" "0" "$RC"
expect_has "40.4b stdout names the written path" "$WORK/new/deep/ci.yml" "$OUT"
expect_has "40.4c the file holds branches: [master] (AC-032-5.1)" "    branches: [master]" "$(cat "$WORK/new/deep/ci.yml" 2>/dev/null)"
ci_template --default-branch master
printf '%s\n' "$OUT" > "$WORK/render-master.yml"
cmp -s "$WORK/render-master.yml" "$WORK/new/deep/ci.yml" && ok "40.4d the written file equals the stdout render" || bad "40.4d written file differs from stdout render"

printf 'keep me %s\n' "$$" > "$WORK/existing.yml"
cp "$WORK/existing.yml" "$WORK/existing.before"
ci_template --write "$WORK/existing.yml"
expect "40.5 --write to an existing file exits 1" "1" "$RC"
cmp -s "$WORK/existing.yml" "$WORK/existing.before" && ok "40.5b existing file is byte-identical" || bad "40.5b existing file was changed"
[[ -z "$OUT" && -n "$ERR" ]] && ok "40.5c refusal: message on stderr, stdout empty" || bad "40.5c refusal streams (out='$OUT' err='$ERR')"
: > "$WORK/empty-existing.yml"
ci_template --write "$WORK/empty-existing.yml"
expect "40.5d an existing EMPTY file is also refused" "1|0" "$RC|$(wc -c < "$WORK/empty-existing.yml" | tr -d ' ')"

ln -s "$WORK/never-created.yml" "$WORK/dangling.yml"
ci_template --write "$WORK/dangling.yml"
expect "40.6 a dangling symlink target is refused (exit 1), not followed" "1|no" "$RC|$([[ -e "$WORK/never-created.yml" ]] && echo yes || echo no)"

printf 'x' > "$WORK/a-regular-file"
ci_template --write "$WORK/a-regular-file/ci.yml"
expect "40.7 --write below a regular file exits 2" "2" "$RC"

# --- hostile and invalid values: exit 2, nothing written ---
LONG100="$(printf 'a%.0s' $(seq 1 100))"
LONG101="$(printf 'a%.0s' $(seq 1 101))"
ci_template --default-branch "$LONG100"
expect "40.8 a 100 character branch is accepted" "0" "$RC"
n=0
for bad_branch in "../x" "a..b" "a b" "$LONG101" '$(x)' 'a;b' 'a`b' "a'b" 'a"b' 'a:b' 'a*b' 'a|b' "$(printf 'a\nb')" "$(printf 'a\tb')" '..' 'x/../y' 'a#b' 'a{b}' 'é'; do
  n=$((n + 1))
  rm -f "$WORK/hostile-$n.yml"
  ci_template --default-branch "$bad_branch" --write "$WORK/hostile-$n.yml"
  expect "40.9.$n hostile branch #$n exits 2 and writes nothing" "2|no" "$RC|$([[ -e "$WORK/hostile-$n.yml" ]] && echo yes || echo no)"
done
ci_template --default-branch ""
expect "40.9z empty branch exits 2" "2" "$RC"
ci_template --default-branch
expect "40.10 --default-branch without a value exits 2" "2" "$RC"
ci_template --default-branch --write "$WORK/x.yml"
expect "40.10b --default-branch taking a flag as its value exits 2" "2" "$RC"
ci_template --write
expect "40.10c --write without a value exits 2" "2" "$RC"
ci_template --no-such-flag
expect "40.10d unknown flag exits 2" "2" "$RC"
ci_template stray
expect "40.10e positional argument exits 2" "2" "$RC"
ci_template --default-branch a --default-branch b
expect "40.10f duplicate --default-branch exits 2" "2" "$RC"
[[ -n "$ERR" && -z "$OUT" ]] && ok "40.10g usage error: message on stderr, stdout empty" || bad "40.10g usage error streams (out='$OUT' err='$ERR')"
