#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 055-fidelity-classify-subshell-node-test, roadmap 060, waves 1-2: FR-001..FR-004). Uses the suite helpers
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

# CI16m-p  FR-003: a test command behind a wrapper fails closed with the exact `<w>` text (old lib: test-not-in-ci).
SF_FILES='tests/a.test.ts'
sf_wrap() { sf_run "$3"; expect "$1: unresolved_ci_match, reason names $2" "unresolved_ci_match:tests/a.test.ts|test command behind $2 is not modelled" "$(rules_of)|$(sf_detail)"; }
sf_wrap 'CI16m bash -c' 'bash -c' 'bash -c "npx vitest run"'
sf_wrap 'CI16m sh -c' 'sh -c' "sh -c 'npx vitest run'"
sf_wrap 'CI16n dash -c' 'dash -c' 'dash -c "npx vitest run"'
sf_wrap 'CI16n zsh -c' 'zsh -c' 'zsh -c "npx vitest run"'
sf_wrap 'CI16n bash -lc' 'bash -c' 'bash -lc "npx vitest run"'
sf_wrap 'CI16n bash -l -c' 'bash -c' 'bash -l -c "npx vitest run"'
sf_wrap 'CI16o timeout' 'timeout' 'timeout 60 npx vitest run'
sf_wrap 'CI16o xargs' 'xargs' 'echo tests | xargs npx vitest run'
sf_wrap 'CI16o xargs -n1' 'xargs' 'echo tests | xargs -n1 npx vitest run'
sf_wrap 'CI16p env "${X[@]}"' 'env' 'env "${EXTRA[@]}" npx vitest run'
sf_wrap 'CI16p time -p' 'time' 'time -p npx vitest run'
sf_run 'timeout 60 npx vitest run' "$SF_WDIR"
expect "CI16o dynamic working-directory + timeout: spec 053 text byte-identical" "unresolved_ci_match:tests/a.test.ts|$SF_WD" "$(rules_of)|$(sf_detail)"
sf_run 'bash -c "npx vitest run"' "$SF_WDIR"
expect "CI16m dynamic working-directory + bash -c: spec 053 text byte-identical" "unresolved_ci_match:tests/a.test.ts|$SF_WD" "$(rules_of)|$(sf_detail)"

# CI16q  env -C / --chdir / -i are wrappers: the directory change is never resolved, so both files stay unresolved.
SF_FILES='tests/a.test.ts other/b.test.ts'
SF_BOTH='unresolved_ci_match:other/b.test.ts|unresolved_ci_match:tests/a.test.ts'
sf_run 'env -C other npx vitest run'
expect "CI16q env -C other: both files unresolved" "$SF_BOTH" "$(rules_of)"
sf_run 'env --chdir=other npx vitest run'
expect "CI16q env --chdir=other: both files unresolved" "$SF_BOTH" "$(rules_of)"
sf_run 'env -i npx vitest run'
expect "CI16q env -i: both files unresolved (env wrapper reason)" "$SF_BOTH|test command behind env is not modelled" "$(rules_of)|$(sf_detail)"
SF_FILES='e2e/a.spec.ts'
sf_run 'env "${extra_env[@]}" pnpm exec playwright test "$spec" "${spec_args[@]}"'
expect "CI16q the a1-office ci.yml line: unresolved with the env reason" "unresolved_ci_match:e2e/a.spec.ts|test command behind env is not modelled" "$(rules_of)|$(sf_detail)"

# CI16r  a wrapper or subshell around no test command adds no reason and no invocation: the file stays test-not-in-ci.
SF_FILES='tests/a.test.ts'
for sf_cmd in '(echo hi)' 'timeout 5 sleep 1' 'bash -c "echo x"' 'bash run.sh' 'node script.js' 'node --test-reporter=spec x.js'; do
  sf_run "$sf_cmd"
  expect "CI16r no test command in [$sf_cmd]: test-not-in-ci" "test-not-in-ci:tests/a.test.ts" "$(rules_of)"
done

# CI16s  nested forms: one reason per segment, the outermost wrapper or the subshell/group is named, no invocation, no cd leak.
sf_run '( { cd a; npx vitest run; } )'
expect "CI16s ( { cd a; ...; } ): subshell/group reason" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(timeout 60 npx vitest run)'
expect "CI16s wrapper inside a subshell: the subshell/group reason wins" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(bash -c "npx vitest run")'
expect "CI16s bash -c inside a subshell: the subshell/group reason wins" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_wrap 'CI16s timeout 60 bash -c' 'timeout' 'timeout 60 bash -c "npx vitest run"'
sf_wrap 'CI16s env -i bash -c' 'env' 'env -i bash -c "npx vitest run"'
sf_wrap 'CI16s bash -c with nested quotes' 'bash -c' "bash -c 'bash -c \"npx vitest run\"'"
sf_wrap 'CI16s bash -c "(cd a && ...)" (operand rejoined from the raw run text)' 'bash -c' 'bash -c "(cd a && npx vitest run)"'
sf_wrap 'CI16s bash -c "cd tests && ..." (separator inside the quotes: operand rejoined)' 'bash -c' 'bash -c "cd other && npx vitest run"'

# CI16t  a -c string nested deeper than MAX_DEPTH: `script nesting deeper than 6`. A chain of N `npm run` scripts walks the last body at depth N.
sf_chain() { # <n>: scripts s1..s<n>, s<n> runs bash -c
  local n="$1" i body='{"scripts":{'
  for ((i = 1; i < n; i++)); do body+="\"s$i\":\"npm run s$((i + 1))\","; done
  body+="\"s$n\":\"bash -c \\\"npx vitest run\\\"\"}}"
  sf_run 'npm run s1'; printf '%s\n' "$body" > "$R/package.json"; head_commit; run_tf
}
sf_chain 5
expect "CI16t bash -c at script depth 5 (operand depth 6): still the wrapper reason" "unresolved_ci_match:tests/a.test.ts|test command behind bash -c is not modelled" "$(rules_of)|$(sf_detail)"
sf_chain 6
expect "CI16t bash -c at script depth 6 (operand depth 7): nesting bound" "unresolved_ci_match:tests/a.test.ts|script nesting deeper than 6" "$(rules_of)|$(sf_detail)"
sf_sv() { node -e '
  const { strVerdict } = require(process.argv[1] + "/fidelity-ci-shell.cjs");
  const { shellLang } = require(process.argv[1] + "/fidelity-ci.cjs");
  process.stdout.write(strVerdict(process.argv[2], Number(process.argv[3]), shellLang));' "$REPO_ROOT/_shared/lib" "$1" "$2"; }
expect "CI16t direct call, seeded depth 6: a plain test command is found" "yes" "$(sf_sv 'npx vitest run' 6)"
expect "CI16t direct call, seeded depth 7: too deep" "too-deep" "$(sf_sv 'npx vitest run' 7)"
expect "CI16t direct call, seeded depth 6: a nested bash -c is one level too deep" "too-deep" "$(sf_sv 'bash -c "npx vitest run"' 6)"
expect "CI16t direct call, seeded depth 5: the same nested bash -c is found" "yes" "$(sf_sv 'bash -c "npx vitest run"' 5)"

# CI16u-w  FR-004: node --test is an opaque test command (old lib: test-not-in-ci).
SF_NODE='unmodelled test command: node --test'
SF_FILES='tests/a.test.js'
for sf_cmd in 'node --test tests/' 'node --test' 'node --test tests/a.test.js' 'node --test other/'; do
  sf_run "$sf_cmd"
  expect "CI16u [$sf_cmd]: unresolved_ci_match with the fixed text" "unresolved_ci_match:tests/a.test.js|$SF_NODE" "$(rules_of)|$(sf_detail)"
done
sf_run '(node --test)'
expect "CI16v (node --test): the subshell/group reason" "unresolved_ci_match:tests/a.test.js|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run 'timeout 60 node --test'
expect "CI16v timeout 60 node --test: one reason, the wrapper" "unresolved_ci_match:tests/a.test.js|test command behind timeout is not modelled" "$(rules_of)|$(sf_detail)"
sf_run 'node script.js --test'
expect "CI16w node script.js --test fails closed as node --test" "unresolved_ci_match:tests/a.test.js|$SF_NODE" "$(rules_of)|$(sf_detail)"
sf_run 'node --test-reporter=spec --test tests/'
expect "CI16w --test after another --test-* flag is found" "unresolved_ci_match:tests/a.test.js|$SF_NODE" "$(rules_of)|$(sf_detail)"
SF_FILES='tests/a.test.ts'

# CI16m0  the matrix of shell-forms.cjs, one PASS/FAIL line per cell, run against the real lib (known root and dynamic directory).
sf_cells=0
while IFS= read -r sf_line; do
  sf_cells=$((sf_cells + 1))
  case "$sf_line" in PASS\ *) ok "${sf_line#PASS }" ;; *) bad "${sf_line#FAIL }" ;; esac
done < <(node "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms.cjs" "$REPO_ROOT/_shared/lib" "$WORK/m1" 2>"$WORK/m1.err" || true)
expect "CI16m0 the matrix produced a result for every cell (no crash)" "$(node -e 'process.stdout.write(String(require(process.argv[1]).CELLS))' "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms.cjs")" "$sf_cells" # rows x files x (known, dyn)
