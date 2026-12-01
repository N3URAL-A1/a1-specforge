# Part 41 (Wave 3) — structure of the rendered template (FR-002, FR-003, FR-004; edge case "docs-only PR on a
# required check: heavy job skipped, never pending"). The render is read through the Wave 1 YAML reader.
# Sourced by run-tests.sh.

ci_template --default-branch master
printf '%s\n' "$OUT" > "$WORK/shape-master.yml"
SHAPE_TEXT="$OUT"
SHAPE="$(yaml_json "$WORK/shape-master.yml")"
ci_template
printf '%s\n' "$OUT" > "$WORK/shape-main.yml"
SHAPE_MAIN="$(yaml_json "$WORK/shape-main.yml")"

# --- FR-002: triggers, concurrency, permissions, timeouts ---
expect "41.1 push is limited to the default branch (master)" '["master"]' "$(jx "$SHAPE" 'j.on.push.branches')"
expect "41.1b push is limited to main for the default render" '["main"]' "$(jx "$SHAPE_MAIN" 'j.on.push.branches')"
expect "41.1c push has no other filter that widens it" '["branches"]' "$(jx "$SHAPE" 'Object.keys(j.on.push)')"
expect "41.2 pull_request types" '["opened","synchronize","reopened","ready_for_review"]' "$(jx "$SHAPE" 'j.on.pull_request.types')"
expect "41.2b only push and pull_request trigger the workflow" '["push","pull_request"]' "$(jx "$SHAPE" 'Object.keys(j.on)')"
expect "41.3 cancel-in-progress is true for PR events only" '${{ github.event_name == '"'"'pull_request'"'"' }}' "$(jx "$SHAPE" 'j.concurrency["cancel-in-progress"]')"
expect "41.3b group: one per ref for PRs, one per commit for default-branch pushes" 'ci-${{ github.event_name == '"'"'pull_request'"'"' && github.ref || github.sha }}' "$(jx "$SHAPE" 'j.concurrency.group')"
expect "41.4 workflow permissions are contents: read only" '{"contents":"read"}' "$(jx "$SHAPE" 'j.permissions')"
expect "41.5 every job has a numeric timeout-minutes" "true" "$(jx "$SHAPE" 'Object.values(j.jobs).every(x => Number.isInteger(x["timeout-minutes"]) && x["timeout-minutes"] > 0)')"
expect "41.5b the template has three jobs: changes, one cheap, one heavy" "3" "$(jx "$SHAPE" 'Object.keys(j.jobs).length')"

# --- FR-003: classifier job and docs list ---
expect "41.6 job changes exists and outputs docs_only" "true" "$(jx "$SHAPE" 'j.jobs.changes && typeof j.jobs.changes.outputs.docs_only === "string" && j.jobs.changes.outputs.docs_only.includes("steps.") && j.jobs.changes.outputs.docs_only.includes("docs_only")')"
expect "41.6b changes has no checkout and no third-party action (no uses at all)" "true" "$(jx "$SHAPE" 'j.jobs.changes.steps.every(s => s.uses === undefined)')"
expect "41.6c changes lists the PR files through gh api" "true" "$(jx "$SHAPE" 'j.jobs.changes.steps.some(s => /gh api/.test(s.run || ""))')"
expect "41.6d changes job reads pull requests and uses the token for gh" "read|true" "$(jx "$SHAPE" 'j.jobs.changes.permissions["pull-requests"]')|$(jx "$SHAPE" 'j.jobs.changes.steps.some(s => s.env && /github\.token/.test(s.env.GH_TOKEN || ""))')"
expect "41.7 docs list is one workflow-level variable with exactly the two safe defaults" '[".github/ISSUE_TEMPLATE/**",".github/pull_request_template.md"]' "$(jx "$SHAPE" 'String(j.env.DOCS_PATHS).split("\n").filter(Boolean)')"
for forbidden in '**/*.md' '*.md' 'docs/**' 'LICENSE'; do
  expect_lacks "41.8 the template never contains $forbidden" "$forbidden" "$SHAPE_TEXT"
done
expect_lacks "41.8b the workflows directory is not in the docs list" ".github/workflows/**" "$(jx "$SHAPE" 'j.env.DOCS_PATHS')"
expect_has "41.8c the classifier short-circuits the workflows directory" "case \"\$1\" in .github/workflows/*|" "$SHAPE_TEXT"
expect "41.9 a comment tells projects to extend the list only with unread paths from ci docs-paths" "true" "$(printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#' | grep -q 'ci docs-paths' && echo true || echo false)"
expect "41.9b the comment names the word unread" "true" "$(printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#.*unread' >/dev/null && echo true || echo false)"
expect "41.10 the classifier passes expression values through env, never into the script text" "true" "$(jx "$SHAPE" 'j.jobs.changes.steps.every(s => !String(s.run || "").includes("${{"))')"
expect "41.10b every expression is read through env in the classifier step" "true" "$(jx "$SHAPE" 'Object.values(j.jobs.changes.steps[0].env).filter(v => String(v).includes("${{")).length === 5')"

expect_has "41.10c the classifier also checks the previous name of a rename" "renamed from a non-docs path" "$SHAPE_TEXT"
expect_has "41.10d the classifier asks the API for previous_filename" "previous_filename" "$SHAPE_TEXT"

# --- FR-004: cheap and heavy job, skip conditions ---
expect "41.11 cheap job: timeout < 15, needs [changes]" '{"needs":["changes"],"lt15":true}' "$(jx "$SHAPE" '(x => ({needs: x.needs, lt15: x["timeout-minutes"] < 15}))(j.jobs.lint)')"
expect "41.12 heavy job: timeout >= 15, needs [changes, cheap]" '{"needs":["changes","lint"],"ge15":true}' "$(jx "$SHAPE" '(x => ({needs: x.needs, ge15: x["timeout-minutes"] >= 15}))(j.jobs.test)')"
expect "41.13 heavy if reads the classifier output (skipped job = success for a required check)" "true" "$(jx "$SHAPE" '/needs\.changes\.outputs\.docs_only\s*!=\s*.true./.test(j.jobs.test.if)')"
expect "41.13b heavy if skips drafts" "true" "$(jx "$SHAPE" '/github\.event\.pull_request\.draft\s*==\s*false/.test(j.jobs.test.if)')"
expect "41.13c heavy if still runs for non-PR events (default-branch push)" "true" "$(jx "$SHAPE" '/github\.event_name\s*!=\s*.pull_request./.test(j.jobs.test.if)')"
expect "41.13d heavy if uses no status function that would bypass the needs chain" "false" "$(jx "$SHAPE" '/always\(|cancelled\(/.test(j.jobs.test.if)')"
expect "41.13e the cheap job has no if (it runs on drafts and docs-only PRs)" "true" "$(jx "$SHAPE" 'j.jobs.lint.if === undefined')"
expect "41.14 no workflow-level or trigger-level paths / paths-ignore" "true" "$(jx "$SHAPE" '!Object.values(j.on).some(t => t && typeof t === "object" && ("paths" in t || "paths-ignore" in t)) && !("paths" in j) && !("paths-ignore" in j)')"
expect_lacks "41.14b no paths filter anywhere in the text" "paths-ignore" "$SHAPE_TEXT"
expect "41.15 every command of the cheap and heavy job carries A1_CI_PLACEHOLDER" "true" "$(jx "$SHAPE" '["lint","test"].every(n => j.jobs[n].steps.filter(s => s.run).length >= 1 && j.jobs[n].steps.filter(s => s.run).every(s => s.run.includes("A1_CI_PLACEHOLDER")))')"
expect "41.15b a placeholder command fails (a no-op job would be a gate that cannot fail)" "true" "$(jx "$SHAPE" '["lint","test"].every(n => j.jobs[n].steps.filter(s => s.run).every(s => /exit 1\s*$/.test(s.run)))')"
expect "41.16 the only third-party-free action is checkout, without persisted credentials" "true" "$(jx "$SHAPE" 'Object.values(j.jobs).flatMap(x => x.steps).filter(s => s.uses).every(s => /^actions\/checkout@v\d+$/.test(s.uses) && s.with["persist-credentials"] === false)')"

# --- required checks: a skipped test counts as success, so changes and lint must be required as well ---
expect "41.17 a comment at the test job says all three jobs are required status checks, never test alone" "true" "$(printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#' | grep -q 'make changes, lint and test ALL required status checks' && echo true || echo false)"
expect "41.17b the comment gives the reason (a failed lint skips test, a skipped required check is success)" "true" "$(printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#' | grep -q 'a skipped required check counts as' && echo true || echo false)"
expect "41.17c the comment names the pull_request own-workflow limit (mistakes, not a malicious author)" "true" "$(printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#' | grep -q 'not against a$' && printf '%s\n' "$SHAPE_TEXT" | grep -E '^ *#' | grep -q 'malicious author' && echo true || echo false)"
expect "41.17d the comment sits directly above the test job" "true" "$(printf '%s\n' "$SHAPE_TEXT" | awk '/^  test:/{print NR; exit}' | { read -r n; printf '%s\n' "$SHAPE_TEXT" | sed -n "$((n-8)),$((n-1))p" | grep -q 'ALL required status checks' && echo true || echo false; })"
