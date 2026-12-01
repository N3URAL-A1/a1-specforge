# Part 51 (Wave 4) — SC-009 (docs-paths half) and AC-032-2.8: a fixture mirroring lomberg-duesseldorf.
# Markdown that is test input or build input is read; CLAUDE.md and .a1/phases/** are read by nothing.
# Sourced by run-tests.sh after part 50 (uses its helpers).

mk_gitrepo L1 dp-lomberg
put "$L1" CLAUDE.md '# project notes
'
put "$L1" .a1/phases/032/PLAN.md '# plan
'
put "$L1" .a1/phases/032/STATUS.md '# status
'
put "$L1" content/listings/haus-a.md '# Haus A
'
put "$L1" content/listings/haus-b.md '# Haus B
'
put "$L1" docs/operations/inquiry-forms.md '# inquiry forms
'
put "$L1" .a1/runbooks/014-kundenstimmen.md '# runbook
'
put "$L1" tests/inquiry-forms.test.js 'const doc = fs.readFileSync("docs/operations/inquiry-forms.md", "utf8");
'
put "$L1" scripts/build-listings.js 'const dir = "content/listings";
'
put "$L1" tests/runbook.test.js 'fs.readFileSync(".a1/runbooks/014-kundenstimmen.md");
'

dpj "$L1" docs/operations/inquiry-forms.md CLAUDE.md
expect "51.1 AC-032-2.8: exit 1, first read, second unread" "1|read|unread" "$RC|$(st "$OUT" docs/operations/inquiry-forms.md)|$(st "$OUT" CLAUDE.md)"
expect "51.1b the test file is the reader, with its line" '["tests/inquiry-forms.test.js:1"]' "$(jx "$OUT" '(j.candidates.find(c => c.path === "docs/operations/inquiry-forms.md")).readers')"
expect "51.1c the unread candidate has no readers" "[]" "$(jx "$OUT" '(j.candidates.find(c => c.path === "CLAUDE.md")).readers')"

dpj "$L1" CLAUDE.md '.a1/phases/**' 'content/listings/*.md' docs/operations/inquiry-forms.md
expect "51.2 SC-009: exit 1 for the lomberg candidate set" "1" "$RC"
expect "51.2b CLAUDE.md and the phase files are unread" "unread|unread|unread" "$(st "$OUT" CLAUDE.md)|$(st "$OUT" .a1/phases/032/PLAN.md)|$(st "$OUT" .a1/phases/032/STATUS.md)"
expect "51.2c the listings are read through the directory path, reader named" "read|read|[\"scripts/build-listings.js:1\"]" "$(st "$OUT" content/listings/haus-a.md)|$(st "$OUT" content/listings/haus-b.md)|$(jx "$OUT" '(j.candidates.find(c => c.path === "content/listings/haus-a.md")).readers')"
expect "51.2d the form doc is read" "read" "$(st "$OUT" docs/operations/inquiry-forms.md)"
expect "51.2e counts" '{"candidates":6,"read":3,"unread":3}' "$(jx "$OUT" 'j.counts')"
dp "$L1" CLAUDE.md docs/operations/inquiry-forms.md
expect "51.2f text output: read with reader line, unread without" "1|status: read  docs/operations/inquiry-forms.md|  tests/inquiry-forms.test.js:1|status: unread  CLAUDE.md" "$RC|$(printf '%s\n' "$OUT" | grep -F 'status: read')|$(printf '%s\n' "$OUT" | grep -F 'inquiry-forms.test.js')|$(printf '%s\n' "$OUT" | grep -F 'status: unread')"

# the reader file must be what makes it read: take it away and the doc is unread (exit 0)
gx "$L1" rm -q -f -- tests/inquiry-forms.test.js
dpj "$L1" docs/operations/inquiry-forms.md CLAUDE.md
expect "51.3 without the test file both are unread, exit 0" "0|unread|unread" "$RC|$(st "$OUT" docs/operations/inquiry-forms.md)|$(st "$OUT" CLAUDE.md)"
# the phases glob alone is the all-unread case the template extension relies on
dpj "$L1" '.a1/phases/**' CLAUDE.md
expect "51.3b phases and CLAUDE.md alone: exit 0" "0" "$RC"
