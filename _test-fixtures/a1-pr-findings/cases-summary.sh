#!/usr/bin/env bash
# Summary cases S1-S7 for `pr findings-summary` (_shared/lib/pr.cjs cmdPrFindingsSummary, FR-011). Sourced by run-tests.sh.
#
# Contract under test: the JSON gains schema_version, source_counts, merged_count, unverified_blocker_count.
#   v2 file (schema_version 2): each merged finding counts once (counts = array lengths, never merged_from); unverified_blocker_count
#     = BLOCKER entries with verification "unverified". Legacy file: schema_version 1 and the other three null.
#   Markdown: ` (<source>)` after the location (blocker/major) or after the title (inline minor) only when the entry has a source;
#     `\n  > unverified: <reasons>` on a BLOCKER only when verification is "unverified". Entries without source and verification
#     render byte-identical to main 4432a6a (golden S5a).

SM_EM="$(printf '\342\200\224')"

# sm_summary <worktree>: prints the findings-summary JSON (direct-path branch).
sm_summary() {
  node -e 'console.log(JSON.stringify(require(process.argv[1]).cmdPrFindingsSummary(["--worktree-path", process.argv[2]])))' \
    "$REPO_ROOT/_shared/lib/pr.cjs" "$1" 2>&1
}

# sm_wt <name> <findings json>: a worktree dir holding .a1-review/findings.json.
sm_wt() {
  local d="$WORK/sm-$1"
  mkdir -p "$d/.a1-review"
  printf '%s' "$2" > "$d/.a1-review/findings.json"
  printf '%s' "$d"
}

SM_V2='{"schema_version":2,"head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","summary":"R sum\n\nS sum",
"blocker":[
 {"title":"Merged one","file":"lib/a.cjs","line":5,"detail":"d1","source":"reinhard+samuel","verification":"verified",
  "merged_from":[{"source":"reinhard","severity":"blocker","title":"Merged one","file":"lib/a.cjs","line":5},{"source":"samuel","severity":"major","title":"S","file":"lib/a.cjs","line":5}]},
 {"title":"Ghost","file":"lib/b.cjs","line":7,"source":"reinhard","verification":"unverified","verification_reasons":["evidence_not_found","line_out_of_range"]},
 {"title":"Samuel only","file":"lib/c.cjs","line":2,"source":"samuel","verification":"verified"}],
"major":[{"title":"Maj","file":"lib/d.cjs","detail":"m","source":"samuel"}],
"minor":[{"title":"Min","file":"lib/e.cjs","line":3,"detail":"x","source":"reinhard"}],
"source_counts":{"reinhard":{"blocker":2,"major":0,"minor":1},"samuel":{"blocker":1,"major":1,"minor":0}},"merged_count":1}'

echo "== S1: a v2 file counts each merged finding once"
W="$(sm_wt v2 "$SM_V2")"
OUT="$(sm_summary "$W")"
cli_eq "S1 counts are the array lengths, merged_from is not counted" "$(jv "$OUT" 'j.counts')" '{"blocker":3,"major":1,"minor":1}'

echo "== S2: schema_version, source_counts, merged_count, unverified_blocker_count"
cli_eq "S2 new fields" "$(jv "$OUT" 'j.schema_version + "/" + j.merged_count + "/" + j.unverified_blocker_count')" "2/1/1"
cli_eq "S2 source_counts passed through" "$(jv "$OUT" 'j.source_counts')" '{"reinhard":{"blocker":2,"major":0,"minor":1},"samuel":{"blocker":1,"major":1,"minor":0}}'
cli_eq "S2 summary text kept" "$(jv "$OUT" 'JSON.stringify(j.summary)')" '"R sum\n\nS sum"'
cli_eq "S2 direct-path fields kept" "$(jv "$OUT" 'j.source + "/" + j.slug')" "direct-path/sm-v2"

echo "== S3: the source label shows on the markdown lines"
cli_eq "S3 blocker lines" "$(jv "$OUT" 'j.blocker_md.split("\n").filter((l) => l.startsWith("- ")).join("|")')" \
  "- **Merged one** $SM_EM \`lib/a.cjs:5\` (reinhard+samuel; also: S)|- **Ghost** $SM_EM \`lib/b.cjs:7\` (reinhard)|- **Samuel only** $SM_EM \`lib/c.cjs:2\` (samuel)"
cli_eq "S3 major line" "$(jv "$OUT" 'j.major_md')" "- **Maj** $SM_EM \`lib/d.cjs\` (samuel)"$'\n  > m'
cli_eq "S3 inline minor line" "$(jv "$OUT" 'j.inline_minor_md')" "- \`lib/e.cjs:3\` $SM_EM Min (reinhard): x"

echo "== S4: an unverified BLOCKER shows 'unverified: <reasons>'"
cli_eq "S4 unverified line after the heading line" "$(jv "$OUT" 'j.blocker_md.split("\n").filter((l) => l.includes("unverified")).join("|")')" "  > unverified: evidence_not_found, line_out_of_range"
cli_eq "S4 verified entries carry no such line" "$(jv "$OUT" 'j.blocker_md.split("unverified").length - 1')" "1"
cli_eq "S4 line directly under its entry" "$(jv "$OUT" 'j.blocker_md.split("\n")[3]')" "  > unverified: evidence_not_found, line_out_of_range"

echo "== S5: a legacy file renders as before, with schema_version 1 and nulls"
SM_LEGACY='{"summary":"legacy sum","blocker":[{"title":"Null deref","file":"lib/a.cjs","line":12,"detail":"line1\nline2"},{"title":"No loc"}],"major":[{"title":"M one","file":"lib/b.cjs","detail":"d"}],"minor":[{"title":"minor t","file":"lib/c.cjs","line":3,"detail":"x"},{"title":"bare"}]}'
W="$(sm_wt legacy "$SM_LEGACY")"
OUT="$(sm_summary "$W")"
GOLD_B="- **Null deref** $SM_EM \`lib/a.cjs:12\`"$'\n  > line1\n  > line2\n'"- **No loc** $SM_EM \`(no location)\`"
GOLD_M="- **M one** $SM_EM \`lib/b.cjs\`"$'\n  > d'
GOLD_N="- \`lib/c.cjs:3\` $SM_EM minor t: x"$'\n'"- \`(no location)\` $SM_EM bare"
cli_eq "S5a blocker_md byte-identical to main 4432a6a" "$(jv "$OUT" 'j.blocker_md')" "$GOLD_B"
cli_eq "S5a major_md byte-identical" "$(jv "$OUT" 'j.major_md')" "$GOLD_M"
cli_eq "S5a inline_minor_md byte-identical" "$(jv "$OUT" 'j.inline_minor_md')" "$GOLD_N"
cli_eq "S5b legacy counts and summary" "$(jv "$OUT" 'j.counts.blocker + "/" + j.counts.major + "/" + j.counts.minor + "/" + j.summary')" "2/1/2/legacy sum"
cli_eq "S5c schema_version 1, the three new fields null" "$(jv "$OUT" 'j.schema_version + "/" + j.source_counts + "/" + j.merged_count + "/" + j.unverified_blocker_count')" "1/null/null/null"

echo "== S6: a legacy file whose entries carry source renders byte-identical to one without (no label) and is never rejected (review round 1)"
SM_LEGSRC='{"summary":"s","blocker":[{"title":"T","file":"lib/a.cjs","line":1,"source":"reinhard","verification":"unverified","verification_reasons":["x"],"merged_from":[{"source":"samuel","title":"Other"}]}],"major":[],"minor":[{"title":"m","file":"lib/b.cjs","source":"samuel"}]}'
W="$(sm_wt legsrc "$SM_LEGSRC")"
OUT="$(sm_summary "$W")"
cli_eq "S6 label, unverified line and also: hidden in a legacy file" "$(jv "$OUT" 'j.blocker_md + "|" + j.inline_minor_md')" "- **T** $SM_EM \`lib/a.cjs:1\`|- \`lib/b.cjs\` $SM_EM m"
cli_eq "S6 still legacy" "$(jv "$OUT" 'j.schema_version + "/" + j.unverified_blocker_count + "/" + j.counts.blocker')" "1/null/1"
SM_ODD='{"schema_version":"two","blocker":"nope","major":null,"source_counts":5}'
W="$(sm_wt odd "$SM_ODD")"
OUT="$(sm_summary "$W")"
cli_eq "S6b a hand-damaged file is not rejected" "$(jv "$OUT" 'j.counts.blocker + "/" + j.counts.major + "/" + j.schema_version')" "0/0/1"

echo "== S7: the registry branch carries the same fields"
W="$(sm_wt reg "$SM_V2")"
printf '{"version":1,"worktrees":[{"id":"reg-1","slug":"sm-reg-slug","status":"in-review","repo_root":"%s","worktree_path":"%s","branch":"b","created_at":"2026-12-15T00:00:00Z"}]}' "$WORK" "$W" > "$WORK/sm-registry.json"
OUT="$(A1_WORKTREE_REGISTRY="$WORK/sm-registry.json" node -e 'console.log(JSON.stringify(require(process.argv[1]).cmdPrFindingsSummary(["sm-reg-slug"])))' "$REPO_ROOT/_shared/lib/pr.cjs" 2>&1)"
cli_eq "S7 registry branch" "$(jv "$OUT" 'j.id + "/" + j.schema_version + "/" + j.merged_count + "/" + j.unverified_blocker_count + "/" + j.counts.blocker')" "reg-1/2/1/1/3"
cli_eq "S7 label and unverified line in the registry branch" "$(jv "$OUT" '(j.blocker_md.includes("(reinhard+samuel; also: S)") && j.blocker_md.includes("> unverified: evidence_not_found")) + ""')" "true"

echo "== S8 (review round 1): a merged entry shows the other source's title, legacy rendering stays"
SM_MRG='{"schema_version":2,"head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","summary":"s",
"blocker":[
 {"title":"Same title","file":"lib/a.cjs","line":5,"source":"reinhard+samuel","merged_from":[{"source":"reinhard","severity":"blocker","title":"Same title"},{"source":"samuel","severity":"blocker","title":"  Same   title "}]},
 {"title":"R wins","file":"lib/b.cjs","line":6,"source":"reinhard+samuel","merged_from":[{"source":"reinhard","severity":"blocker","title":"R wins"},{"source":"samuel","severity":"major","title":"Line one\nline `two` and a very long tail: AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}]},
 {"title":"S wins","file":"lib/c.cjs","line":7,"source":"reinhard+samuel","merged_from":[{"source":"reinhard","severity":"major","title":"R weaker title"},{"source":"samuel","severity":"blocker","title":"S wins"}]}],
"major":[],"minor":[{"title":"Min S","file":"lib/e.cjs","source":"reinhard+samuel","merged_from":[{"source":"reinhard","severity":"minor","title":"Min R"},{"source":"samuel","severity":"minor","title":"Min S"}]}],
"source_counts":{"reinhard":{"blocker":2,"major":0,"minor":1},"samuel":{"blocker":2,"major":0,"minor":1}},"merged_count":4}'
W="$(sm_wt merged "$SM_MRG")"
OUT="$(sm_summary "$W")"
cli_eq "S8a equal titles (after normalisation): nothing added" "$(jv "$OUT" 'j.blocker_md.split("\n")[0]')" "- **Same title** $SM_EM \`lib/a.cjs:5\` (reinhard+samuel)"
cli_eq "S8b the other title is printed on one line, whitespace collapsed, cut to 200 characters" "$(jv "$OUT" '(() => { const ls = j.blocker_md.split("\n"); const m = /\(reinhard\+samuel; also: (.*)\)$/.exec(ls[1]); return Boolean(m) && m[1].length === 200 && m[1].startsWith("Line one line `two` and a very long tail: AAAA") && ls[2].startsWith("- **S wins**") && ls.length === 3; })()')" "true"
cli_eq "S8c Samuel's title wins: Reinhard's is the also" "$(jv "$OUT" 'j.blocker_md.split("\n")[2]')" "- **S wins** $SM_EM \`lib/c.cjs:7\` (reinhard+samuel; also: R weaker title)"
cli_eq "S8d inline minor shows it too" "$(jv "$OUT" 'j.inline_minor_md')" "- \`lib/e.cjs\` $SM_EM Min S (reinhard+samuel; also: Min R)"
