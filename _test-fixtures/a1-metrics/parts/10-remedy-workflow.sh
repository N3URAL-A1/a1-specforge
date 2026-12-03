# Part 10 — spec 035 Wave 4: postmortem template and the a1-fix "check first" workflow
# (FR-008, FR-012, FR-013). The workflow file can be overridden (A1_RW_VERIFY) so a RED proof runs on a
# broken temp copy.
#
# Each case names the change that turns it red:
#   RW1  template      : `## Remedy` after `## Suggested Lesson`, or the replaced-lesson sentence dropped
#   RW1d none          : the replaced-lesson sentence written for kind none too
#   RW2  fenced call   : --remedy-kind / target / reason removed from the call; the "does not build"
#                        sentence or the fenced validate-postmortem call removed
#   RW3a check kind    : the `--kind check` rule deleted
#   RW3b mixed group   : "at least one" rewritten as "all"
#   RW3c one per group : "one suggestion per group" sentence removed
#   RW3d report        : the check/lesson counts line removed

RW_MD="${A1_RW_VERIFY:-$REPO_ROOT/skills/a1-fix/workflows/04-verify.md}"
RW_TXT="$(cat "$RW_MD")"

# ---- RW1 FR-008: generated file ----
mk_vault V10 rw
RWDIR="$V10/project/a1-specforge/postmortems"
run_tools "$V10" fix init-postmortem rw1 a1-specforge --date 2026-12-10 --remedy-kind lint --remedy-target "no-raw-fetch lint rule"
assert_rc "RW1a init with a remedy" 0 "$RC" "$OUT"
RW1F="$RWDIR/2026-12-10-rw1.md"
RW_REM="$(grep -n '^## Remedy$' "$RW1F" | cut -d: -f1)"; RW_LES="$(grep -n '^## Suggested Lesson' "$RW1F" | cut -d: -f1)"
assert_eq "RW1b exactly one ## Remedy heading (count)" "$(grep -c '^## Remedy$' "$RW1F")" "1"
assert_eq "RW1c ## Remedy comes before ## Suggested Lesson" "$([[ -n "$RW_REM" && -n "$RW_LES" && "$RW_REM" -lt "$RW_LES" ]] && echo before || echo wrong)" "before"
assert_has "RW1d kind and target are in the section" "$(sed -n "${RW_REM},${RW_LES}p" "$RW1F")" "Target: no-raw-fetch lint rule"
assert_has "RW1e lesson replaced by the check proposal (kind lint)" "$(sed -n "${RW_LES},\$p" "$RW1F")" "replaced by the check proposal in remedy_target: no-raw-fetch lint rule"
run_tools "$V10" fix validate-postmortem "$RW1F"
assert_rc "RW1f the file still validates" 0 "$RC" "$OUT"
run_tools "$V10" fix init-postmortem rw1n a1-specforge --date 2026-12-10 --remedy-kind none --remedy-reason "spec omission"
assert_rc "RW1g init with kind none" 0 "$RC" "$OUT"
RW1N="$RWDIR/2026-12-10-rw1n.md"
assert_eq "RW1h none: Reason line in ## Remedy (count)" "$(grep -c '^Reason: spec omission$' "$RW1N")" "1"
assert_eq "RW1i none: no replaced-lesson sentence (negative control, count)" "$(grep -c 'replaced by the check proposal' "$RW1N")" "0"

# ---- RW2 FR-012: step 1 of the postmortem ----
RW_CALL="$(awk '/fix init-postmortem/{c=1} c{print} c && !/\\$/{exit}' "$RW_MD")"
for f in remedy-kind remedy-target remedy-reason; do
  assert_eq "RW2a fenced init-postmortem call carries --$f (count)" "$(grep -c -- "--$f" <<<"$RW_CALL")" "1"
done
assert_eq "RW2c the fenced call is the first occurrence (line starts with node)" "$(grep -m1 'fix init-postmortem' "$RW_MD" | cut -c1-5)" "node "
assert_has "RW2d remedy decided before the lesson" "$RW_TXT" "Remedy first: before any lesson text"
assert_has "RW2e the run does not build the check" "$RW_TXT" "it does not build it"
assert_has "RW2f validate-postmortem fenced after filling the file" "$RW_TXT" 'node <repo>/_shared/a1-tools.cjs fix validate-postmortem "<file>"'
assert_has "RW2g new:<id> and registry ID are explained" "$RW_TXT" '`new:<id>`'

# ---- RW3 FR-013: promote-lessons ----
assert_has "RW3a check kind for remedy-backed groups" "$RW_TXT" '`--kind check` (title and body name the remedy'
assert_has "RW3a2 lesson kind with a no-check reason otherwise" "$RW_TXT" '`--kind lesson --no-check-reason "<why no check>"`'
assert_has "RW3b mixed group: at least one remedy-backed postmortem" "$RW_TXT" "when at least one postmortem in the group has a \`remedy_kind\` other than \`none\`"
assert_eq "RW3b2 the rule does not say 'all postmortems' (negative control, count)" "$(grep -c 'when all postmortems' <<<"$RW_TXT")" "0"
assert_has "RW3c one suggestion per group, not per postmortem" "$RW_TXT" "one suggestion per group, not per postmortem"
assert_has "RW3d legacy file is not remedy-backed" "$RW_TXT" "legacy file without \`remedy_kind\` is not remedy-backed"
assert_has "RW3e report counts check and lesson from pending_in_dir" "$RW_TXT" "C check, L lesson, from \`pending_in_dir\`"
assert_has "RW3f never write _active.md stays" "$RW_TXT" "**NEVER:** Write to \`_active.md\`"
