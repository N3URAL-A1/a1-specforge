# Part 23 (2026-12-10, CI cost cut) — an extra (snapshot-locale) job may carry exactly one job-level `if`:
# `github.event_name == 'workflow_dispatch'` (the "full" run). Any other job-level `if` still cannot gate.
# Sourced by run-tests.sh after 22-show-info; uses the helpers of part 16 (ex_tree, ex_block, ex_check).
#
# Red-making changes (one production-code change each): F1 the FULL_ONLY exemption removed from scanCalls
# in bin/run-suites.sh (F1 turns red) · F2 the exemption widened to any `if:` (F2 and F3 turn red).

# ex_block_jobif <tree> <job> <call> <if-expression> — one extra job block with a job-level if.
ex_block_jobif() {
  {
    printf '  %s:\n    if: %s\n    steps:\n      - name: Snapshot\n        run: |\n' "$2" "$4"
    printf '          git archive HEAD | tar -x -C "$RUNNER_TEMP/snap"\n'
    printf '          test ! -e "$RUNNER_TEMP/snap/.git"\n'
    printf '          locale -a | grep -qi en_US\n'
    printf '          %s\n' "$3"
  } >> "$1/.github/workflows/test.yml"
}

# F1 the dispatch-only if is accepted on an extra job
ex_tree F1 "$EX_KEYS"
ex_block_jobif "$T_EX" x-one "$EX_CALL x-one" "github.event_name == 'workflow_dispatch'"
ex_block_jobif "$T_EX" x-rest "$EX_CALL x-rest" "github.event_name == 'workflow_dispatch'"
ex_check F1 0 "$EX_OKLINE"
# F2 another job-level if is still refused
ex_tree F2 "$EX_KEYS"
ex_block_jobif "$T_EX" x-one "$EX_CALL x-one" "always()"
ex_block "$T_EX" x-rest "$EX_CALL x-rest"
ex_check F2 1 "workflow call of --extra-job x-one cannot gate (in a job with if:)"
# F3 a dispatch-only if with an extra condition is refused (exact line only)
ex_tree F3 "$EX_KEYS"
ex_block_jobif "$T_EX" x-one "$EX_CALL x-one" "github.event_name == 'workflow_dispatch' || always()"
ex_block "$T_EX" x-rest "$EX_CALL x-rest"
ex_check F3 1 "workflow call of --extra-job x-one cannot gate (in a job with if:)"
# F4 the exemption does not reach a ci_jobs (--job) call
cg_tree T_F4 ex-F4 "$(ex_json "")"
for id in a b c; do plant_suite "$T_F4" "$id/run-tests.sh" "echo '$id: 1 passed, 0 failed'"; done
cg_wf "$T_F4" j1
awk '{print} /^  j1:$/ {print "    if: github.event_name == '"'"'workflow_dispatch'"'"'"}' "$T_F4/.github/workflows/test.yml" > "$T_F4/wf.tmp" && mv "$T_F4/wf.tmp" "$T_F4/.github/workflows/test.yml"
rs_run "$T_F4" --check-groups
assert_eq "F4 --job call under a dispatch-only if: exit code" "$RS_RC" "1"
assert_contains "F4 finding" "$RS_OUT" "cannot gate (in a job with if:)"
