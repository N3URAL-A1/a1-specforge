#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 055-fidelity-classify-subshell-node-test, roadmap 060, waves 1-3: FR-001..FR-006). Uses the suite helpers
# new_repo, ci_base, wf, put, head_commit, run_tf, rules_of, js, expect, ok, bad, G, R, WORK, REPO_ROOT.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# The matrix cases (CI16m0) come from shell-forms.cjs; the red labels are per cell: `CI16m0 <id> <known|dyn> <file>`.

SF_SUB='test command inside a subshell or group is not modelled'
SF_WD='working-directory "${{ runner.temp }}/snap" is dynamic or outside the repo'
SF_WDIR='${{ runner.temp }}/snap'
SF_FILES='tests/a.test.ts'
SF_TO='time''out' # the word, split so the GNU-only idiom check of a1-vault-fallback (L1b) does not read a test string as an invocation

# sf_run <run text> [working-directory]: fresh repo, one-step workflow (run text as block scalar), SF_FILES as tests, test-fidelity run
sf_run() {
  local f ind="          "
  local body="$ind${1//$'\n'/$'\n'$ind}" # every line of a multi-line run text gets the block scalar indent
  new_repo; ci_base
  if [[ -n "${2:-}" ]]; then wf "      - working-directory: $2" '        run: |' "$body"; else wf '      - run: |' "$body"; fi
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
expect "CI16e for ... do (cd \$d && ...); done: the runner is inside the subshell, the fixed reason (the cd of a frame is not stepped, review round 3)" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"

# CI16f-k  FR-002: directory scope of cd; quoted and substitution brackets are never structural.
SF_FILES='tests/a.test.ts other/b.test.ts'
sf_run '{ cd other; } && npx vitest run'
expect "CI16f group cd: the directory is unknown after the group (cap; old lib: both files pass): both files unresolved" "unresolved_ci_match:other/b.test.ts|unresolved_ci_match:tests/a.test.ts" "$(rules_of)"
SF_FILES='tests/a.test.ts'
sf_run '(cd tests) && npx vitest run'
expect "CI16g a closer restores nothing (cap): the runner after (cd tests) is unresolved, never a hit" "unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory" "$(rules_of)|$(sf_detail)"
sf_run '(cd other) && npx vitest run'
expect "CI16g a closer restores nothing (cap): the runner after (cd other) is unresolved too" "unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory" "$(rules_of)|$(sf_detail)"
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
sf_wrap 'CI16o timeout' 'timeout' "$SF_TO 60 npx vitest run"
sf_wrap 'CI16o xargs' 'xargs' 'echo tests | xargs npx vitest run'
sf_wrap 'CI16o xargs -n1' 'xargs' 'echo tests | xargs -n1 npx vitest run'
sf_wrap 'CI16p env "${X[@]}"' 'env' 'env "${EXTRA[@]}" npx vitest run'
sf_wrap 'CI16p time -p' 'time' 'time -p npx vitest run'
sf_run "$SF_TO 60 npx vitest run" "$SF_WDIR"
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
for sf_cmd in '(echo hi)' "$SF_TO 5 sleep 1" 'bash -c "echo x"' 'bash run.sh' 'node script.js' 'node --test-reporter=spec x.js'; do
  sf_run "$sf_cmd"
  expect "CI16r no test command in [$sf_cmd]: test-not-in-ci" "test-not-in-ci:tests/a.test.ts" "$(rules_of)"
done

# CI16s  nested forms: one reason per segment, the outermost wrapper or the subshell/group is named, no invocation, no cd leak.
sf_run '( { cd a; npx vitest run; } )'
expect "CI16s ( { cd a; ...; } ): subshell/group reason" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run "($SF_TO 60 npx vitest run)"
expect "CI16s wrapper inside a subshell: the subshell/group reason wins" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_run '(bash -c "npx vitest run")'
expect "CI16s bash -c inside a subshell: the subshell/group reason wins" "unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_wrap 'CI16s timeout around bash -c' 'timeout' "$SF_TO 60 bash -c \"npx vitest run\""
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
sf_run "$SF_TO 60 node --test"
expect "CI16v timeout around node --test: one reason, the wrapper" "unresolved_ci_match:tests/a.test.js|test command behind timeout is not modelled" "$(rules_of)|$(sf_detail)"
sf_run 'node script.js --test'
expect "CI16w node script.js --test fails closed as node --test" "unresolved_ci_match:tests/a.test.js|$SF_NODE" "$(rules_of)|$(sf_detail)"
sf_run 'node --test-reporter=spec --test tests/'
expect "CI16w --test after another --test-* flag is found" "unresolved_ci_match:tests/a.test.js|$SF_NODE" "$(rules_of)|$(sf_detail)"
SF_FILES='tests/a.test.ts'

# CI16x  FR-005: forms recognized today keep their outcome (matrix rows control, time, env X=1, X=1, if, !, (cd tests) &&, make check && (...)).
SF_FILES='tests/a.test.ts'
sf_run '! npx vitest run' "$SF_WDIR"
expect "CI16x dynamic working-directory + '! vitest': spec 053 text byte-identical" "unresolved_ci_match:tests/a.test.ts|$SF_WD" "$(rules_of)|$(sf_detail)"
# CI16x2  the new reason is appended in run order: a `make check` step first, then `(npx vitest run)`.
new_repo; ci_base; wf '      - run: make check' '      - run: (npx vitest run)'; put tests/a.test.ts; head_commit; run_tf
expect "CI16x2 reason order: the first reason is the earlier step's (make), the subshell reason is appended" "unresolved_ci_match:tests/a.test.ts|unmodelled test command: make" "$(rules_of)|$(sf_detail)"

# CI16y  FR-006: ci_jobs lists no job for a form the walker does not model; exit 0 or 1, never 2 (end to end), positive control.
for sf_cmd in '(npx vitest run)' '{ npx vitest run; }' "$SF_TO 60 npx vitest run" 'bash -c "npx vitest run"' 'echo tests | xargs npx vitest run' 'env -i npx vitest run' 'node --test'; do
  sf_run "$sf_cmd"
  expect "CI16y [$sf_cmd]: exit 1 (a finding), no ci_jobs entry" "1|0" "$RC|$(js "Object.keys(j.ci_jobs || {}).length")"
done
sf_run 'npx vitest run'
expect "CI16y control: a plain npx vitest run lists job t" '{"tests/a.test.ts":["t"]}' "$(js 'JSON.stringify(j.ci_jobs)')"

# CI16z  hostile input: a defined outcome in a bounded time (the bracket cap, the operand cap, the quadratic opener loop of Wave 1).
sf_hostile() { # <name> <node expression for the run text> <expected rule|detail>
  local t0=$SECONDS
  sf_run 'echo placeholder'
  node -e 'const h = "name: t\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          "; process.stdout.write(h + eval(process.argv[1]) + "\n")' "$2" > "$R/.github/workflows/ci.yml"
  head_commit; run_tf
  expect "CI16z $1: exit 1 and the defined finding" "1|$3" "$RC|$(rules_of)|$(sf_detail)"
  [[ $((SECONDS - t0)) -lt 20 ]] && ok "CI16z $1 finished in $((SECONDS - t0))s (< 20s)" || bad "CI16z $1 took $((SECONDS - t0))s"
}
SF_UNK='unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory'
SF_INSIDE="unresolved_ci_match:tests/a.test.ts|$SF_SUB"
sf_hostile '20000 spaced (' '"( ".repeat(20000) + "npx vitest run"' "$SF_INSIDE"
sf_hostile '20000 glued (' '"(".repeat(20000) + " npx vitest run"' "$SF_INSIDE"
sf_hostile '20000 spaced {' '"{ ".repeat(20000) + "npx vitest run"' "$SF_INSIDE"
sf_hostile '80000 spaced { (linear opener loop; 37 s with the quadratic one)' '"{ ".repeat(80000) + "npx vitest run"' "$SF_INSIDE"
sf_hostile '30000-token xargs line' '"xargs " + "a ".repeat(30000)' 'unresolved_ci_match:tests/a.test.ts|test command behind xargs is not modelled'
sf_hostile 'bash -c with 30000 $(' '"bash -c \"" + "$(".repeat(30000) + "\""' 'test-not-in-ci:tests/a.test.ts|no workflow-reachable runner glob or ci_globs entry matches this test file'
sf_hostile '20000 unbalanced )' '") && ".repeat(20000) + "npx vitest run"' "$SF_UNK"

# CI16aa-ad  review round 1 (BLOCKER A, BLOCKER B, minor): a `)` that closes no frame never lets a later command run in a known directory.
# Known root and dynamic working-directory; the matrix below holds the multi-line and package.json forms.
SF_FILES='tests/a.test.ts other/b.test.ts'
SF_UNK2='unresolved_ci_match:other/b.test.ts|unresolved_ci_match:tests/a.test.ts|command runs after a cd into an unknown directory'
SF_WDS2="unresolved_ci_match:other/b.test.ts|unresolved_ci_match:tests/a.test.ts|$SF_WD"
sf_both() { # <label> <run text>: known root and dynamic directory, both files unresolved
  sf_run "$2"
  expect "$1 (known root)" "$SF_UNK2" "$(rules_of)|$(sf_detail)"
  sf_run "$2" "$SF_WDIR"
  expect "$1 (dynamic working-directory)" "$SF_WDS2" "$(rules_of)|$(sf_detail)"
}
sf_both 'CI16aa case pattern ) inside ( ): no early close' '(cd other; case "$X" in a) ;; esac; npx vitest run)'
sf_both 'CI16aa quote cut at ;: no early close' '(cd other; echo "x; ) y"; npx vitest run)'
sf_both 'CI16aa -c string cut at ;: no early close' '(cd other; bash -c "echo 1; ) x"; npx vitest run)'
sf_both 'CI16aa quote cut at |: no early close' '(cd other; echo "a | ) b" && npx vitest run)'
sf_both 'CI16ab command with an unmatched ) (trailing space)' 'npx vitest run )'
sf_both 'CI16ab command with an unmatched ) (glued to an argument)' 'npx vitest run tests/a.test.ts)'
sf_both 'CI16ab bare case arm vitest)' 'vitest)'
SF_FILES='tests/a.test.ts'
sf_run 'npm run test )'
printf '{"scripts":{"test":"vitest run"}}\n' > "$R/package.json"; head_commit; run_tf
expect "CI16ac npm run test ): the old extra-argument reason stays first (FR-005)" 'unresolved_ci_match:tests/a.test.ts|script "test" gets extra arguments (")"...) that are not modelled' "$(rules_of)|$(sf_detail)"
sf_run 'npm run test )' "$SF_WDIR"
printf '{"scripts":{"test":"vitest run"}}\n' > "$R/package.json"; head_commit; run_tf
expect "CI16ac npm run test ) under a dynamic directory: spec 053 text" "unresolved_ci_match:tests/a.test.ts|$SF_WD" "$(rules_of)|$(sf_detail)"
sf_wrap 'CI16ad bash -c -- (the -- is skipped)' 'bash -c' 'bash -c -- "npx vitest run"'
sf_wrap 'CI16ad bash -c -e (later flags are skipped)' 'bash -c' 'bash -c -e "npx vitest run"'

# CI16ae-ah  review round 2 (the paren count rule): a `(` or `)` that is no structural bracket (array literal, process substitution, escaped paren,
# `[[ a == (b) ]]`, extglob, a glued final closer) never lets a later command run in a known directory. Run text and package.json script body,
# known root and dynamic working-directory; the matrix (rc-* rows) and the property check hold the other forms.
SF_FILES='tests/a.test.ts other/b.test.ts'
sf_both 'CI16ae array literal inside ( )' $'(\ncd other\narr=( x )\nnpx vitest run tests/a.test.ts\n)'
sf_both 'CI16ae process substitution, final closer glued to a redirection' $'(\ncd other\ncat <(true)\nnpx vitest run tests/a.test.ts\n)>log'
sf_both 'CI16ae escaped closer, final closer glued to a redirection' $'(\ncd other\necho \\)\nnpx vitest run tests/a.test.ts\n)>log'
sf_both 'CI16ae find \( -name x \), final closer glued to a redirection' $'(\ncd other\nfind . \\( -name x \\)\nnpx vitest run tests/a.test.ts\n)>log'
sf_both 'CI16ae [[ a == (b) ]], final closer glued to 2>&1' $'(\ncd other\n[[ a == (b) ]]\nnpx vitest run tests/a.test.ts\n)2>&1'
sf_both 'CI16ae extglob ls @(x), final closer glued to a redirection' $'(\ncd other\nls @(x)\nnpx vitest run tests/a.test.ts\n)>log'
sf_both 'CI16af bare runner after the frame whose closer is glued to a redirection' $'(\ncd other\narr=( x )\n)>log\nnpx vitest run'
sf_both 'CI16ag an unmatched ) at the end takes back the runner before it' '(cd other); npx vitest run; )'
sf_both 'CI16ag array literal at the top level (the ) is no closer)' 'arr=(x y); npx vitest run'
sf_run '(echo \$(x); npx vitest run tests/a.test.ts)'
expect "CI16ag a backslash before a substitution: the runner is inside the subshell, the fixed reason" "unresolved_ci_match:other/b.test.ts|unresolved_ci_match:tests/a.test.ts|$SF_SUB" "$(rules_of)|$(sf_detail)"
sf_script() { # <label> <script body>: `npm test` with that package.json script, known root and dynamic working-directory
  sf_run 'npm test'
  printf '{"scripts":{"test":%s}}\n' "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$2")" > "$R/package.json"; head_commit; run_tf
  expect "$1 (known root)" "$SF_UNK2" "$(rules_of)|$(sf_detail)"
  sf_run 'npm test' "$SF_WDIR"
  printf '{"scripts":{"test":%s}}\n' "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$2")" > "$R/package.json"; head_commit; run_tf
  expect "$1 (dynamic working-directory)" "$SF_WDS2" "$(rules_of)|$(sf_detail)"
}
sf_script 'CI16ah script body: array literal inside ( )' $'(\ncd other\narr=( x )\nnpx vitest run tests/a.test.ts\n)'
sf_script 'CI16ah script body: process substitution, glued closer' $'(cd other; cat <(true); vitest run tests/a.test.ts)>log'
sf_script 'CI16ah script body: [[ a == (b) ]], glued closer' $'(cd other; [[ a == (b) ]]; vitest run tests/a.test.ts)2>&1'
# guards: balanced brackets and substitutions keep the plain reasons
SF_FILES='tests/a.test.ts'
sf_run '(echo $(( (1+2) )); npx vitest run)'
expect "CI16ai guard: balanced \$(( )) in a subshell keeps the subshell/group reason" "$SF_SUB" "$(sf_detail)"
sf_run '(echo $(echo a); npx vitest run)'
expect "CI16ai guard: a balanced \$( ) in a subshell keeps the subshell/group reason" "$SF_SUB" "$(sf_detail)"
# CI16aj-am  review round 3 (the cap): from the first subshell or group opener on, the directory is unknown. A closer restores nothing, so a comment,
# a quote, a case arm or a heredoc that the segment splitter reads differently from bash can no longer turn a finding into a pass.
SF_FILES='tests/a.test.ts other/b.test.ts'
SF_CMD='npx vitest run tests/a.test.ts'
sf_both 'CI16aj B1 comment brackets (;)' $'true #;(\ncd other\ntrue #;)\n'"$SF_CMD"
sf_both 'CI16aj B1 comment brackets (|)' $'true #|(\ncd other\ntrue #|)\n'"$SF_CMD"
sf_both 'CI16aj B1 comment brackets (&&)' $'true # && (\ncd other\ntrue # && )\n'"$SF_CMD"
sf_both 'CI16aj B1 comment brackets, bare runner' $'true #;(\ncd other\ntrue #;)\nnpx vitest run'
sf_script 'CI16aj B1 as a package.json script body' $'true #;(\ncd other\ntrue #;)\n'"$SF_CMD"
sf_both 'CI16ak B2 mixed quotes' $'echo "\'" \'x\n(\n\' "\'"\ncd other\necho "\'" \'\n)\n\' "\'"\n'"$SF_CMD"
sf_both 'CI16ak B2 escaped quote' $'echo "a\\"b;(\ncd other\necho "a\\"b;)\n'"$SF_CMD"
sf_script 'CI16ak B2 as a package.json script body' $'echo "\'" \'x\n(\n\' "\'"\ncd other\necho "\'" \'\n)\n\' "\'"\n'"$SF_CMD"
sf_both 'CI16al M1 (cd other) on its own lines, runner after it' $'(\ncd other\n)\n'"$SF_CMD"
sf_both 'CI16al M1 (true; cd other), runner after it' $'(true; cd other)\n'"$SF_CMD"
sf_both 'CI16al M1 (true; cd other) && runner' $'(true; cd other) && '"$SF_CMD"
sf_script 'CI16al M1 as a package.json script body' $'(\ncd other\n)\n'"$SF_CMD"
sf_script 'CI16al M1 CRLF line ends in a script body' $'(\r\ncd other\r\n)\r\n'"$SF_CMD"
sf_script 'CI16al M1 `npm test` script with a one-line frame' "(true; cd other) && $SF_CMD"
sf_both 'CI16am m1 opener after a variable assignment' $'X=1 (cd other)\n'"$SF_CMD"
sf_both 'CI16am m1 opener after sudo' $'sudo (cd other)\n'"$SF_CMD"
sf_both 'CI16am m1 opener after exec' $'exec (cd other)\n'"$SF_CMD"
sf_both 'CI16am m1 double opener' $'((cd other))\n'"$SF_CMD"
sf_both 'CI16am opener after a background &' $'sleep 1 & (cd other)\n'"$SF_CMD"
sf_both 'CI16am a group: { cd other; } restores nothing either' $'{ cd other; }\n'"$SF_CMD"
# guard: a `(` in a comment is no opener, the run keeps today's reading (other/b.test.ts is run in `other`: no finding for it)
SF_FILES='other/b.test.ts'
sf_run $'true # (\ncd other\nnpx vitest run'
expect "CI16an guard: a ( in a comment is no opener, the cd is still resolved" 0 "$RC"
. "$(dirname "${BASH_SOURCE[0]}")/cases-shell-property.sh"

# CI16m0 / CI16m2 / CI16x vocab / CI16y matrix  the matrix of shell-forms.cjs, one PASS/FAIL line per cell, run against the real lib
# (known root and dynamic directory). Modes: default (outcome + exact detail), --vocab (closed reason vocabulary), --jobs (ciJobsFor).
sf_matrix() { # <mode flag or ''> <label for the cell-count check>
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    case "$line" in PASS\ *) ok "${line#PASS }" ;; *) bad "${line#FAIL }" ;; esac
  done < <(node "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms.cjs" "$REPO_ROOT/_shared/lib" "$WORK/m$2" ${1:+"$1"} 2>"$WORK/m$2.err" || true)
  SF_N=$n
}
SF_CELLS="$(node -e 'process.stdout.write(String(require(process.argv[1]).CELLS))' "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms.cjs")"
sf_matrix '' 1
expect "CI16m0 the matrix produced a result for every cell (no crash)" "$SF_CELLS" "$SF_N" # rows x files x (known, dyn)
sf_matrix --vocab 2
[[ $SF_N -gt 30 ]] && ok "CI16x vocab: $SF_N unresolved cells checked against the closed reason vocabulary" || bad "CI16x vocab: only $SF_N cells"
sf_matrix --jobs 3
expect "CI16y the ci_jobs check produced a result for every cell (no throw)" "$SF_CELLS" "$SF_N"
