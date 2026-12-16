#!/usr/bin/env bash
# Sourced by cases-shell-forms.sh (spec 055 review round 1). Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# CI16p: the property check of shell-forms-property.cjs, run against the real lib: more than 100 tricky inputs (case patterns, cut quotes, heredoc
# lines, backticks, `}` forms, nested frames, -c strings, and round 2: array literals, process substitutions, escaped and extglob parens, glued
# final closers, package.json script bodies), known root and dynamic working-directory, every cell a finding except the listed hits.
# With SF_OLD_LIB set (a `git archive origin/main _shared/lib` copy) it also compares old and new: no finding -> no finding transition allowed.

sf_prop() { # [old lib dir]: one PASS/FAIL line per cell
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    case "$line" in PASS\ *) ok "${line#PASS }" ;; *) bad "${line#FAIL }" ;; esac
  done < <(node "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms-property.cjs" "$REPO_ROOT/_shared/lib" "$WORK/p${1:+old}" ${1:+"$1"} 2>"$WORK/p.err" || true)
  SF_N=$n
}
SF_PROP_CELLS="$(node -e 'process.stdout.write(String(require(process.argv[1]).INPUTS.length * 4))' "$REPO_ROOT/_test-fixtures/a1-test-fidelity/shell-forms-property.cjs")"
sf_prop
expect "CI16p the property check produced a result for every cell (no crash)" "$SF_PROP_CELLS" "$SF_N"
[[ $SF_PROP_CELLS -ge 240 ]] && ok "CI16p $((SF_PROP_CELLS / 4)) inputs (at least 60)" || bad "CI16p only $((SF_PROP_CELLS / 4)) inputs"
if [[ -n "${SF_OLD_LIB:-}" ]]; then sf_prop "$SF_OLD_LIB"; fi
