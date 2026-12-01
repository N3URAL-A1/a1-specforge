# Part 30 (Wave 2) — mutation proof (SC-003, rule part). For every rule id, a copy of the lib has that
# rule's detector line (marked `// ci-rule:<ID>`) commented out; the id's red case must lose exactly that
# id and every other finding must stay byte-identical. CI-009 is raised by the audit shell and has no
# marker: its `finding('CI-009', ...)` line is commented out by pattern (the part checks the copy differs).
# Behavioural mutants (a wildcard check widened, an always() guard dropped, ...) follow at the end.
# Sourced by run-tests.sh.

# mk_mutlib <VAR> <label> — a lib copy that holds the rules and waiver modules too.
mk_mutlib() {
  mk_libcopy "$1" "$2"
  local d; eval "d=\${$1}"
  cp "$LIB/ci-audit-rules.cjs" "$LIB/ci-audit-waiver.cjs" "$d/"
}
# mut_run <libcopy> <workflow-file|NONE> — audits through the copy; sets OUT, IDS.
mut_run() {
  [[ -n "${MCIR:-}" ]] || mk_repo MCIR mut-repo
  rm -f "$MCIR"/.github/workflows/*
  if [[ "$2" != NONE ]]; then cp "$2" "$MCIR/.github/workflows/ci.yml"; fi
  lib_audit "$1" "$MCIR" --json
  IDS="$(jx "$OUT" '[...new Set(j.findings.map(f => f.id))].sort().join(",")')"
}
# sedfile <file> <sed-expr> — rewrites in place, GNU/BSD neutral.
sedfile() { sed "$2" "$1" > "$1.new" && mv "$1.new" "$1"; }

# Generated reds for the two waiver rules.
MW="$WORK/mut-waiver"; mkdir -p "$MW"
{ printf '# ci-audit-waive: CI-004 reason: short\n'; cat "$CASES/19-ci013/green.yml"; } > "$MW/ci010.yml"
{ printf '# ci-audit-waive: CI-099 reason: an id that is not in the rule table\n'; cat "$CASES/19-ci013/green.yml"; } > "$MW/ci011.yml"

MUT_CASES=(
  "CI-000|$CASES/28-misc/ci000-root-list.yml"
  "CI-001|$CASES/11-ci001/red.yml"
  "CI-002|$CASES/14-ci002/red.yml"
  "CI-003|$CASES/13-ci003/red.yml"
  "CI-004|$CASES/19-ci013/green.yml"
  "CI-005|$CASES/15-ci005/red.yml"
  "CI-006|$CASES/16-ci006/red.yml"
  "CI-007|$CASES/17-ci007/red.yml"
  "CI-008|$CASES/18-ci008/red.yml"
  "CI-009|NONE"
  "CI-010|$MW/ci010.yml"
  "CI-011|$MW/ci011.yml"
  "CI-012|$CASES/28-misc/ci012-red.yml"
  "CI-013|$CASES/19-ci013/red.yml"
)

for entry in "${MUT_CASES[@]}"; do
  id="${entry%%|*}"; red="${entry#*|}"
  mk_mutlib BASE_L "mut-base-$id"
  mut_run "$BASE_L" "$red"
  base_ids="$IDS"; base_rest="$(jx "$OUT" "JSON.stringify(j.findings.filter(f => f.id !== '$id'))")"
  expect_has "30.$id.1 the unmutated copy reports $id on its red case" "$id" ",$base_ids,"
  mk_mutlib MUT_L "mut-$id"
  case "$id" in
    CI-009) target="$MUT_L/ci-audit.cjs"; marked=1; sedfile "$target" "/finding('CI-009'/ s|^|//|" ;;
    CI-010|CI-011) target="$MUT_L/ci-audit-waiver.cjs"; marked="$(grep -c "// ci-rule:$id\$" "$target")"; sedfile "$target" "/\/\/ ci-rule:$id\$/ s|^|//|" ;;
    *) target="$MUT_L/ci-audit-rules.cjs"; marked="$(grep -c "// ci-rule:$id\$" "$target")"; sedfile "$target" "/\/\/ ci-rule:$id\$/ s|^|//|" ;;
  esac
  expect "30.$id.2 exactly one detector line carries the marker" "1" "$marked"
  if ! cmp -s "$target" "$LIB/$(basename "$target")"; then ok "30.$id.3 the mutant differs from the real module"; else bad "30.$id.3 the mutation changed nothing"; fi
  mut_run "$MUT_L" "$red"
  expect_lacks "30.$id.4 mutant: $id is gone from its red case" ",$id," ",$IDS,"
  expect "30.$id.5 mutant: every other finding is unchanged" "$base_rest" "$(jx "$OUT" "JSON.stringify(j.findings.filter(f => f.id !== '$id'))")"
done

# --- behavioural mutants -------------------------------------------------------------------------
# bm <name> <module> <sed-expr> <workflow> <expected ids for the mutant> <expected ids for the real lib>
bm() {
  local name="$1" mod="$2" expr="$3" wf="$4" want_mut="$5" want_real="$6"
  mk_mutlib BM_L "bm-$name"
  sedfile "$BM_L/$mod" "$expr"
  if ! cmp -s "$BM_L/$mod" "$LIB/$mod"; then ok "30.bm.$name.1 mutant differs from the real module"; else bad "30.bm.$name.1 the mutation changed nothing"; fi
  mut_run "$BM_L" "$wf"; expect "30.bm.$name.2 mutant ids" "$want_mut" "$IDS"
  ci_run "$wf";           expect "30.bm.$name.3 real lib ids (the case is green/red as designed)" "$want_real" "$IDS"
}
bm wildcard ci-audit-rules.cjs "s/b.some((x) => x === '\*' || x === '\*\*')/b.some((x) => x.includes('*'))/" "$CASES/11-ci001/release-glob.yml" "CI-001" ""
bm always ci-audit-rules.cjs "s/ || STATUS_RE.test(ifText(ctx.byId.get(d).job))//" "$CASES/16-ci006/always-breaks.yml" "" "CI-006"
bm uses-exempt ci-audit-rules.cjs "s/typeof j.job.uses !== 'string' \&\& //" "$CASES/15-ci005/uses-job.yml" "CI-005" ""
{ printf "# ci-audit-waive: CI-004 reason: 012345678\n"; cat "$CASES/19-ci013/green.yml"; } > "$MW/nine.yml"
bm reason-len ci-audit-waiver.cjs "s/MIN_REASON_CHARS = 10/MIN_REASON_CHARS = 9/" "$MW/nine.yml" "CI-004" "CI-004,CI-010"
bm tags-only ci-audit-rules.cjs "s/return asList(cfg.tags).length === 0 \&\& asList(cfg\['tags-ignore'\]).length === 0;/return true;/" "$CASES/11-ci001/tags-only.yml" "CI-001" ""
bm cancel-false ci-audit-rules.cjs "s/if (v === true) return true;/if (v !== undefined) return true;/" "$CASES/14-ci002/cancel-false.yml" "" "CI-002"
bm scope-trigger ci-audit-rules.cjs "s/RULE_BY_ID\[id\].scope === 'trigger' \&\& !triggered/false/" "$CASES/12-scope/schedule-draft-gate.yml" "CI-008" ""

# --- Fix round A behavioural mutants (finding 2, 4, 5, 6, 7) ---
bm tags-ignore ci-audit-rules.cjs "s/ \&\& asList(cfg\['tags-ignore'\]).length === 0;/;/" "$CASES/11-ci001/tags-ignore-only.yml" "CI-001" ""
bm status-failure ci-audit-rules.cjs "s/(always|cancelled|failure|success)/(always|cancelled)/" "$CASES/16-ci006/failure-breaks.yml" "" "CI-006"
bm status-case ci-audit-rules.cjs "s/\\s*\\\\(\/i;/\\s*\\\\(\/;/" "$CASES/16-ci006/upper-always.yml" "" "CI-006"
RES_SED="s/^const RESIDUE_RE = .*/const RESIDUE_RE = \/(?:)\/;/"
bm negation ci-audit-rules.cjs "$RES_SED" "$CASES/14-ci002/expr-not.yml" "" "CI-002"
bm conjunction ci-audit-rules.cjs "$RES_SED" "$CASES/14-ci002/expr-and.yml" "" "CI-002"
bm eq-false ci-audit-rules.cjs "$RES_SED" "$CASES/14-ci002/expr-eq-false.yml" "" "CI-002"
bm eq-chain ci-audit-rules.cjs "$RES_SED" "$CASES/14-ci002/expr-eq-chain.yml" "" "CI-002"
bm ne-true ci-audit-rules.cjs "$RES_SED" "$CASES/14-ci002/expr-ne-true.yml" "" "CI-002"
bm no-comparison ci-audit-rules.cjs "s/if (compared.size === 0 || /if (compared.size === 0) return true; if (/" "$CASES/14-ci002/expr-contains.yml" "" "CI-002"
bm pr-event-trigger ci-audit-rules.cjs "s/!prEvents.every((e) => compared.has(e))/false/" "$CASES/14-ci002/expr-prt.yml" "" "CI-002"
bm pr-event-all ci-audit-rules.cjs "s/prEvents.every((e) => compared.has(e))/prEvents.some((e) => compared.has(e))/" "$CASES/14-ci002/expr-both-one.yml" "" "CI-002"
bm docs-needs-case ci-audit-rules.cjs "s/needsOf(job).map((n) => String(n).toLowerCase())/needsOf(job).map((n) => String(n))/" "$CASES/13-ci003/outputs-case.yml" "CI-003" ""
bm docs-any-job ci-audit-rules.cjs "s/.filter((j) => !skipped.has(j.id) \&\& !pathsFilterGates(j.job))/.filter(() => skipped.size === 0)/" "$CASES/13-ci003/skip-on-cheap-only.yml" "" "CI-003"
bm docs-inherit-status ci-audit-rules.cjs "s/ || STATUS_RE.test(ifText(ctx.byId.get(d).job))//" "$CASES/13-ci003/inherit-failure.yml" "" "CI-003"
bm docs-filter-inherit ci-audit-rules.cjs "s/inheritedSet(ctx, ownIfSkip)/inheritedSet(ctx, (job) => ownIfSkip(job) || pathsFilterGates(job))/; s/ \&\& !pathsFilterGates(j.job))/)/" "$CASES/13-ci003/filter-step-inherited.yml" "" "CI-003"
bm docs-needs ci-audit-rules.cjs "s/ids.every((id) => needs.includes(id.toLowerCase()))/true/" "$CASES/13-ci003/outputs-not-in-needs.yml" "" "CI-003"
bm filter-unread ci-audit-rules.cjs "s/return ids.some((id) => job.steps.some(.*/return ids.length > 0;/" "$CASES/13-ci003/filter-unread.yml" "" "CI-003"

# CI-000 from the rules is not waivable: the mutant (CI-000 dropped from UNWAIVABLE) turns the exit code 1 into 0.
{ printf '# ci-audit-waive: CI-000 reason: pretend the broken job is fine\n'; cat "$CASES/28-misc/ci000-job-scalar.yml"; } > "$MW/ci000-waived.yml"
mk_mutlib BM_L "bm-ci000-waivable"
sedfile "$BM_L/ci-audit-waiver.cjs" "s/\['CI-000', 'CI-010', 'CI-011'\]/['CI-010', 'CI-011']/"
if ! cmp -s "$BM_L/ci-audit-waiver.cjs" "$LIB/ci-audit-waiver.cjs"; then ok "30.bm.ci000-waivable.1 mutant differs from the real module"; else bad "30.bm.ci000-waivable.1 the mutation changed nothing"; fi
mut_run "$BM_L" "$MW/ci000-waived.yml"; mut_rc="$RC"
ci_run "$MW/ci000-waived.yml"
expect "30.bm.ci000-waivable.2 mutant exits 0 (waived), the real module exits 1" "0|1" "$mut_rc|$RC"
