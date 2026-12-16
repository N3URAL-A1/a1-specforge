#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 055-fidelity-classify-subshell-node-test, roadmap 060, wave 1: FR-001, FR-002). Uses the suite helpers
# new_repo, ci_base, wf, put, head_commit, run_tf, rules_of, js, expect, ok, bad, G, R, WORK, REPO_ROOT.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# The matrix cases (CI16m0) come from shell-forms.cjs; the red labels are per cell: `CI16m0 <id> <known|dyn> <file>`.

SF_SUB='test command inside a subshell or group is not modelled'
SF_WD='working-directory "${{ runner.temp }}/snap" is dynamic or outside the repo'
SF_WDIR='${{ runner.temp }}/snap'
SF_FILES='tests/a.test.ts'

# sf_run <run text> [working-directory]: fresh repo, one-step workflow (run text as block scalar), SF_FILES as tests, test-fidelity run
sf_run() {
  local f
  new_repo; ci_base
  if [[ -n "${2:-}" ]]; then wf "      - working-directory: $2" '        run: |' "          $1"; else wf '      - run: |' "          $1"; fi
  for f in $SF_FILES; do put "$f"; done
  head_commit; run_tf
}
sf_detail() { js 'j.findings[0].detail'; }

# CI16a-e  FR-001: a test command inside a subshell or group fails closed with one fixed reason (old lib: test-not-in-ci).
sf_run '(npx vitest run)'
expect "CI16a subshell: unresolved_ci_match" "unresolved_ci_match:tests/a.test.ts" "$(rules_of)"
expect "CI16a subshell: fixed detail" "$SF_SUB" "$(sf_detail)"
sf_run '( npx vitest run )'
expect "CI16a spaced subshell: unresolved_ci_match with the fixed detail" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '{ npx vitest run; }'
expect "CI16b group: unresolved_ci_match with the fixed detail" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(cd tests && npx vitest run)'
expect "CI16b (cd tests && ...): unresolved_ci_match with the fixed detail (never a hit)" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(npm test)'
printf '{"scripts":{"test":"vitest run --badflag x"}}\n' > "$R/package.json"; head_commit; run_tf
expect "CI16c (npm test): the fixed detail, not a script reason (no script lookup)" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(npx vitest run)' "$SF_WDIR"
expect "CI16d dynamic working-directory + subshell: spec 053 text byte-identical" "unresolved_ci_match:tests/a.test.ts|$SF_WD" "$(rules_of)|$(sf_detail)"
sf_run 'for d in tests; do (cd $d && npx vitest run); done'
expect "CI16e for ... do (cd \$d && ...); done: the first reason is the dynamic cd" "unresolved_ci_match:tests/a.test.ts|cd \"\$d\" is dynamic or outside the repo" "$(rules_of)|$(sf_detail)"

# CI16f-k  FR-002: directory scope of cd; quoted and substitution brackets are never structural.
SF_FILES='tests/a.test.ts other/b.test.ts'
sf_run '{ cd other; } && npx vitest run'
expect "CI16f group cd persists (old lib: both files pass): only tests/a.test.ts is test-not-in-ci" "test-not-in-ci:tests/a.test.ts" "$(rules_of)"
SF_FILES='tests/a.test.ts'
sf_run '(cd tests) && npx vitest run'
expect "CI16g guard: a subshell cd does not leak, vitest runs at the root: no finding" 0 "$RC"
sf_run '(cd other) && npx vitest run'
expect "CI16g guard: a subshell cd away from the test directory does not leak either: no finding" 0 "$RC"
sf_run '( cd other; echo ")"; npx vitest run )'
expect "CI16h quoted ) does not close the subshell: fixed detail, never a hit" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run 'true ) && npx vitest run'
expect "CI16i unmatched ): directory unknown afterwards" "unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory" "$(rules_of)|$(sf_detail)"
sf_run 'case "$x" in a) true ;; esac && npx vitest run'
expect "CI16j case arm ): directory unknown afterwards" "unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory" "$(rules_of)|$(sf_detail)"
sf_run 'v=$(cd other && pwd) && npx vitest run'
expect "CI16k guard: a \$( ) substitution is no subshell and its ) closes nothing: vitest stays a hit" 0 "$RC"
sf_run 'echo $(npx vitest run)'
expect "CI16k guard: a test command inside a substitution keeps today's outcome (not recognized)" "test-not-in-ci:tests/a.test.ts" "$(rules_of)"

# CI16m0  the matrix of shell-forms.cjs, one PASS/FAIL line per cell, run against the real lib (known root and dynamic directory).
sf_cells=0
while IFS= read -r sf_line; do
  sf_cells=$((sf_cells + 1))
  case "$sf_line" in PASS\ *) ok "${sf_line#PASS }" ;; *) bad "${sf_line#FAIL }" ;; esac
done < <(node "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms.cjs" "$REPO_ROOT/_shared/lib" "$WORK/m1" 2>"$WORK/m1.err" || true)
expect "CI16m0 the matrix produced a result for every cell (no crash)" 38 "$sf_cells" # 16 rows, 19 files, x 2 (known, dyn)
