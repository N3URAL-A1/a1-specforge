# Part 60 (Wave 5) — the rule table of _shared/ci-cost-guard.md (the owner document) must match RULES of
# _shared/lib/ci-audit-rules.cjs: same ids, same severities, in both directions, each id once.
# The checker drives the real exported RULES; a planted mismatch in a copy of the document must be caught.

DOC="$REPO_ROOT/_shared/ci-cost-guard.md"

# rule_table_diff <doc> — prints one line per mismatch (nothing when the table matches); exit 0 always.
rule_table_diff() {
  node -e '
const fs = require("fs");
const { RULES } = require(process.argv[1]);
let text; try { text = fs.readFileSync(process.argv[2], "utf8"); } catch (e) { console.log("doc unreadable: " + e.code); process.exit(0); }
const docRows = new Map(); const problems = [];
for (const line of text.split("\n")) {
  const m = /^\|\s*(CI-\d{3})\s*\|\s*([A-Za-z]+)\s*\|/.exec(line);
  if (!m) continue;
  if (docRows.has(m[1])) problems.push("duplicate row " + m[1]);
  docRows.set(m[1], m[2]);
}
for (const r of RULES) {
  if (!docRows.has(r.id)) problems.push("missing in doc: " + r.id);
  else if (docRows.get(r.id) !== r.severity) problems.push("severity " + r.id + ": doc " + docRows.get(r.id) + " lib " + r.severity);
}
const known = new Set(RULES.map((r) => r.id));
for (const id of docRows.keys()) if (!known.has(id)) problems.push("not in lib: " + id);
if (RULES.length === 0) problems.push("RULES is empty");
console.log(problems.join("\n"));
' "$LIB/ci-audit-rules.cjs" "$1"
}

D60="$(rule_table_diff "$DOC")"
expect "60.1 owner doc rule table matches RULES (ids and severities, both directions)" "" "$D60"

mk_workdir W60 rule-table
if [[ -f "$DOC" ]]; then
  # planted mismatches in copies of the real document
  sed 's/^| CI-004 | warn /| CI-004 | error /' "$DOC" > "$W60/sev.md"
  expect_has "60.2 planted severity mismatch is detected" "severity CI-004" "$(rule_table_diff "$W60/sev.md")"
  grep -v '^| CI-013 ' "$DOC" > "$W60/missing.md"
  expect_has "60.3 planted missing row is detected" "missing in doc: CI-013" "$(rule_table_diff "$W60/missing.md")"
  { cat "$DOC"; echo '| CI-099 | error | planted |'; } > "$W60/extra.md"
  expect_has "60.4 planted extra row is detected" "not in lib: CI-099" "$(rule_table_diff "$W60/extra.md")"
  { cat "$DOC"; echo '| CI-001 | error | planted duplicate |'; } > "$W60/dup.md"
  expect_has "60.5 planted duplicate row is detected" "duplicate row CI-001" "$(rule_table_diff "$W60/dup.md")"
else
  bad "60.2-60.5 owner doc missing: $DOC"
fi
expect_has "60.6 a missing doc is a mismatch, not a pass" "doc unreadable" "$(rule_table_diff "$W60/nope.md")"

# Required checks (fix round B): the owner doc must say that all three jobs are required status checks and why,
# and that the PR's own workflow version runs. RED proof: delete the section "Required checks and the limit of the
# classifier" from the document: 60.7 and 60.7b turn red.
DOC_TEXT="$(cat "$DOC")"
expect_has "60.7 the owner doc names all three jobs as required checks, never test alone" 'Make all three jobs required status checks in branch protection: `changes`, `lint` and `test`. Never' "$DOC_TEXT"
expect_has "60.7b the owner doc states the pull_request own-workflow limit" "malicious author" "$DOC_TEXT"
expect_has "60.7c the owner doc states that a skipped required check counts as success" "required check counts as success" "$(printf '%s' "$DOC_TEXT" | tr '\n' ' ' | tr -s ' ')"
