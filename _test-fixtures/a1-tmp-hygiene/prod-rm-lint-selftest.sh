#!/usr/bin/env bash
# Self-test of the production deletion lint _test-fixtures/lib/lint-prod-rm.sh (spec 046-production-rmtree-guard, FR-012).
# Plants good and bad lines (prod-rm-lint-selftest-cases.txt plus the special cases below), runs the real lint on them with
# --root pointing at a scratch scene, and checks: every bad line is flagged with the expected rule id, no good line is
# flagged, scope and allowlist hold, and the ratchet (baseline) goes red both ways (a rise and a fall).
# Prints `PROD-RM-SELFTEST rules=<n> bad=<n> good=<n> missed=<n>` (missed = bad lines not flagged + good lines flagged
# + failed special cases); exit 0 only when missed=0.
# Hosted by the suite a1-tmp-hygiene (run-tests.sh calls it); also runnable alone:
#   bash _test-fixtures/a1-tmp-hygiene/prod-rm-lint-selftest.sh
# Red-making change: drop one rule from lint-prod-rm.sh (or skip block comments, or make the baseline accept a rise):
# the matching case below goes red.
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
LINT="$HERE/../lib/lint-prod-rm.sh"
CASES="$HERE/prod-rm-lint-selftest-cases.txt"
. "$HERE/../lib/tmp.sh" || exit 2

RULES="fs-remove-token fs-remove-call fs-remove-destructure child-rm child-find-delete git-clean git-worktree-remove sh-rm sh-find-delete"
NRULES=9

[[ -f "$LINT" ]] || { echo "FAIL  harness (prod-rm-lint-selftest): lint missing: $LINT" >&2; echo "PROD-RM-SELFTEST rules=0 bad=0 good=0 missed=1"; exit 2; }
[[ -f "$CASES" ]] || { echo "FAIL  harness (prod-rm-lint-selftest): case data missing: $CASES" >&2; exit 2; }

mk_workdir W prod-rm-selftest
TREE="$W/scene"
mkdir -p "$TREE"

CASE_N=0; BAD_N=0; GOOD_N=0; MISSED=0
SEEN_RULES=" "
fail() { MISSED=$((MISSED + 1)); echo "FAIL  prod-rm-lint-selftest: $1"; shift; local l; for l in "$@"; do echo "      $l"; done; }
TAB="$(printf '\t')"
# split so that this file holds no deletion literal itself
BS='rm -''rf'
FSRM='fs.rm''Sync'

# run_lint <args...> -> LINT_OUT, LINT_RC. The real cap is the production number: the self-test runs with a generous one.
run_lint() { LINT_OUT="$(bash "$LINT" --root "$W" --baseline-max 100000 "$@" 2>&1)"; LINT_RC=$?; }
# findings_of <out> -> lines "line rule" for the one planted file ("file:line rule text")
findings_of() { printf '%s\n' "$1" | awk '$1 ~ /:[0-9]+$/ && $2 ~ /^[a-z-]+$/ { n = split($1, a, ":"); print a[n], $2 }'; }
# summary_of <key> -> the value of key=<n> on the PROD-RM-LINT line
summary_of() { printf '%s\n' "$LINT_OUT" | awk -v k="$1" '/^PROD-RM-LINT / { for (i = 2; i <= NF; i++) { split($i, kv, "="); if (kv[1] == k) print kv[2] } }'; }
count_findings() { findings_of "$LINT_OUT" | grep -c .; }
# expect <label> <condition result 0|1> [detail...]
expect() { local label="$1" ok="$2"; shift 2; [[ "$ok" -eq 0 ]] || fail "$label" "$@" "lint rc=$LINT_RC out: $(printf '%s' "$LINT_OUT" | head -6 | tr '\n' '|')"; }

# ---- 1. data-driven cases: one planted file per section
SECTION=""; FILE=""; LN=0
EXPECT_FILE="$W/expect.txt"; : > "$EXPECT_FILE"
flush_section() {
  [[ -n "$SECTION" ]] || return 0
  run_lint --no-baseline --paths "$FILE"
  local got n kind rule line
  got="$(findings_of "$LINT_OUT")"
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    n="${line%% *}"; kind="${line#* }"; rule="${kind#* }"; kind="${kind%% *}"
    if [[ "$kind" == "B" ]]; then
      if printf '%s\n' "$got" | grep -qx "$n $rule"; then SEEN_RULES="$SEEN_RULES$rule "
      else fail "$SECTION line $n: bad line not flagged as $rule" "$(sed -n "${n}p" "$FILE")" "got: $(printf '%s\n' "$got" | grep "^$n " | tr '\n' ';')"; fi
    else
      if printf '%s\n' "$got" | grep -q "^$n "; then fail "$SECTION line $n: good line flagged" "$(sed -n "${n}p" "$FILE")" "got: $(printf '%s\n' "$got" | grep "^$n ")"; fi
    fi
  done < "$EXPECT_FILE"
  : > "$EXPECT_FILE"
}
while IFS= read -r line || [[ -n "$line" ]]; do
  case "$line" in
    '##'*|'') continue ;;
    '@'*) flush_section; SECTION="${line#@}"; LN=0
          case "$SECTION" in sh) FILE="$TREE/cases-sh.sh" ;; cjs) FILE="$TREE/cases-cjs.cjs" ;; *) echo "FAIL  harness: unknown section $SECTION" >&2; exit 2 ;; esac
          : > "$FILE"; continue ;;
  esac
  kind="${line%%"$TAB"*}"; rest="${line#*"$TAB"}"; rule="${rest%%"$TAB"*}"; text="${rest#*"$TAB"}"
  LN=$((LN + 1)); CASE_N=$((CASE_N + 1))
  printf '%s\n' "$text" >> "$FILE"
  printf '%s %s %s\n' "$LN" "$kind" "$rule" >> "$EXPECT_FILE"
  if [[ "$kind" == "B" ]]; then BAD_N=$((BAD_N + 1)); else GOOD_N=$((GOOD_N + 1)); fi
done < "$CASES"
flush_section

# every rule has at least one flagged fixture
for r in $RULES; do
  case "$SEEN_RULES" in *" $r "*) ;; *) fail "rule $r has no flagged fixture (the self-test must show every rule)" ;; esac
done

# ---- 2. special cases (file shapes the line data cannot express)
one() { # one <name> <expected "line rule ..." string> <label>  (lint the file $TREE/<name>)
  run_lint --no-baseline --paths "$TREE/$1"
  local got; got="$(findings_of "$LINT_OUT" | tr '\n' ' ')"
  [[ "$got" == "$2" ]] || fail "$3" "want: [$2] got: [$got]" "$LINT_OUT"
}
# 2a CRLF: the CR is cut before matching: a CR-ended -delete word is still flagged, a CRLF line continuation still joins, both rm lines are flagged
printf '%s "$a"\r\n%s "$b"\r\nfind "$d" -type f -delete\r\n$RM \\\r\n  -rf "$c"\r\n' "$BS" "$BS" > "$TREE/crlf.sh"
CASE_N=$((CASE_N + 4)); BAD_N=$((BAD_N + 4)); one crlf.sh "1 sh-rm 2 sh-rm 3 sh-find-delete 4 sh-rm " "CRLF file: all four findings, the CR hides none"
# 2b no trailing newline: the last line is still read
printf 'echo first\n%s "$a"' "$BS" > "$TREE/nonl.sh"
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); one nonl.sh "2 sh-rm " "file without a trailing newline: last line flagged"
# 2c backslash continuation joins; the finding sits on the first physical line (a $VAR command word needs its flags from the next line)
printf '%s \\\n  -rf "$t"\necho after\n' "${BS%% *}" > "$TREE/cont.sh"
printf 'echo before \\\n  && %s "$t"\n' "${BS%% *}" > "$TREE/cont2.sh"
printf '$RM \\\n  -rf "$t"\necho after\n' > "$TREE/cont3.sh"
CASE_N=$((CASE_N + 3)); BAD_N=$((BAD_N + 3))
one cont.sh "1 sh-rm " "backslash-continued rm flagged once, at its first line"
one cont2.sh "1 sh-rm " "rm on the continued part of a command is reported at the first physical line (the lines were joined)"
one cont3.sh "1 sh-rm " "a \$VAR command word with the flags on the next line is flagged (the lines were joined)"
# 2d open quote across lines does not hide a rm after a comment-looking text
printf 'msg="first line\n # "; %s "$t"\n' "$BS" > "$TREE/openq.sh"
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))
run_lint --no-baseline --paths "$TREE/openq.sh"
findings_of "$LINT_OUT" | grep -q 'sh-rm' || fail "rm after a comment-looking text inside an open quote must be flagged" "$LINT_OUT"
# 2e block comments in js: a multi-line /* */ hides its text; code after the closing */ on the same line is flagged; a glob is no comment start
printf '/*\n * %s(p) in prose\n */\nconst a = 1; /* x */ %s(p);\nconst g = "src/**/*.js"; %s(q);\n/* open\n%s(r);\n*/\nok();\n' "$FSRM" "$FSRM" "$FSRM" "$FSRM" > "$TREE/block.cjs"
CASE_N=$((CASE_N + 5)); BAD_N=$((BAD_N + 2)); GOOD_N=$((GOOD_N + 3)); one block.cjs "4 fs-remove-token 5 fs-remove-token " "block comments: 4 and 5 flagged, the prose, the glob text and the commented call are not"
# 2f multi-line child process calls: the statement is joined; the finding sits on the line of the argv text that matters
printf 'execFileSync(\n  "rm",\n  ["-rf", d],\n);\nspawnSync(\n  "git",\n  ["worktree", "remove", p],\n);\n' > "$TREE/multi.cjs"
CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2))
run_lint --no-baseline --paths "$TREE/multi.cjs"
findings_of "$LINT_OUT" | grep -q 'child-rm' || fail "multi-line execFileSync of rm must be flagged as child-rm" "$LINT_OUT"
findings_of "$LINT_OUT" | grep -q 'git-worktree-remove' || fail "multi-line argv of worktree remove must be flagged" "$LINT_OUT"
# 2g help text in a multi-line template literal is no finding (no child process call around it)
printf 'const HELP = `\nusage:\n  git worktree remove <p>\n  %s <p>\n  git clean -fd\n`;\nconsole.log(HELP);\n' "$BS" > "$TREE/help.cjs"
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1)); one help.cjs "" "help text in a template literal is not a finding"
# 2h bare rm( call after an fs import (the destructure line is the finding, the bare call is one more)
printf 'const { rm } = require("fs/promises");\nasync function f(p) { await rm(p, { force: true }); }\nconst confirm = (x) => x;\n' > "$TREE/bare.cjs"
CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2)); one bare.cjs "1 fs-remove-destructure 2 fs-remove-call " "imported rm: destructure line and the bare call are flagged"

# ---- 3. scope and allowlist (real default scan of the scene)
SC="$W/scope"; mkdir -p "$SC"
rm_lines() { printf '%s(p);\n' "$FSRM"; }
for d in _test-fixtures .a1 docs node_modules/x skills/s bin _shared/lib _shared/bin sub/_shared/lib sub/_shared/bin; do mkdir -p "$SC/$d"; done
rm_lines > "$SC/_test-fixtures/out1.cjs"; rm_lines > "$SC/.a1/out2.cjs"; rm_lines > "$SC/docs/out3.cjs"; rm_lines > "$SC/node_modules/x/out4.cjs"
printf '%s "$t"\n' "$BS" > "$SC/docs/out5.sh"
printf '%s "$t"\n' "$BS" > "$SC/skills/s/in1.sh"; rm_lines > "$SC/bin/in2.mjs"; rm_lines > "$SC/_shared/lib/in3.js"; rm_lines > "$SC/_shared/lib/in4.cjs"
rm_lines > "$SC/_shared/lib/rm-guard.cjs"; printf '%s "$t"\n' "$BS" > "$SC/_shared/bin/rm-guard.sh"
rm_lines > "$SC/sub/_shared/lib/rm-guard.cjs"; printf '%s "$t"\n' "$BS" > "$SC/sub/_shared/bin/rm-guard.sh"
printf 'prose: %s(p)\n' "$FSRM" > "$SC/skills/s/notes.md"
LINT_OUT="$(bash "$LINT" --root "$SC" --baseline-max 100000 --no-baseline 2>&1)"; LINT_RC=$?
files_flagged="$(printf '%s\n' "$LINT_OUT" | awk '$1 ~ /:[0-9]+$/ && $2 ~ /^[a-z-]+$/ { n = split($1, a, ":"); sub(":" a[n] "$", "", $1); print $1 }' | sort -u | tr '\n' ' ')"
want_files="bin/in2.mjs skills/s/in1.sh sub/_shared/bin/rm-guard.sh sub/_shared/lib/rm-guard.cjs _shared/lib/in3.js _shared/lib/in4.cjs "
want_sorted="$(printf '%s\n' $want_files | sort -u | tr '\n' ' ')"
CASE_N=$((CASE_N + 16)); BAD_N=$((BAD_N + 6)); GOOD_N=$((GOOD_N + 10))
[[ "$files_flagged" == "$want_sorted" ]] || fail "scope: scanned files differ (tests, .a1, docs, node_modules, .md and the two exact guard paths are never findings)" "want: [$want_sorted]" "got:  [$files_flagged]"
[[ "$LINT_RC" -eq 1 ]] || fail "scope: a tree with findings exits 1 without a baseline" "rc=$LINT_RC"
case "$(printf '%s\n' "$LINT_OUT" | grep '^PROD-RM-LINT ')" in
  "PROD-RM-LINT files="*" findings=6 excepted=0 new=6 stale=0 baseline_sum=0 baseline_max="*) ;;
  *) fail "summary line shape (files, findings, excepted, new, stale, baseline_sum, baseline_max)" "$LINT_OUT" ;;
esac
# --paths pointing at a guard file by its exact relative path is allowlisted too
LINT_OUT="$(bash "$LINT" --root "$SC" --baseline-max 100000 --no-baseline --paths "$SC/_shared/lib/rm-guard.cjs" "$SC/_shared/bin/rm-guard.sh" 2>&1)"; LINT_RC=$?
[[ "$(count_findings)" -eq 0 && "$LINT_RC" -eq 0 ]] || fail "the two exact guard paths are allowlisted" "$LINT_OUT"

# ---- 4. ratchet: red both ways, shrink never adds
RT="$W/ratchet"; mkdir -p "$RT/bin" "$RT/_shared/lib" "$RT/skills"
printf '%s "$a"\n%s "$b"\n' "$BS" "$BS" > "$RT/bin/two.sh"
printf '%s(p);\n' "$FSRM" > "$RT/_shared/lib/xprov-one.cjs"
BL="$W/baseline.txt"
write_bl() { printf '# group: state\n\n# group: xprov\n%s\t_shared/lib/xprov-one.cjs\n\n# group: shell\n%s\tbin/two.sh\n' "$1" "$2" > "$BL"; }
run_r() { LINT_OUT="$(bash "$LINT" --root "$RT" --baseline "$BL" --baseline-max "$MAX" "$@" 2>&1)"; LINT_RC=$?; }
MAX=3
write_bl 1 2; run_r
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1)); expect "ratchet: findings equal to the baseline pass (exit 0, new=0 stale=0)" "$([[ $LINT_RC -eq 0 && "$(summary_of new)" == 0 && "$(summary_of stale)" == 0 && "$(summary_of excepted)" == 3 ]]; echo $?)"
write_bl 1 1; run_r
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "ratchet RISE: one finding above the listed count fails" "$([[ $LINT_RC -eq 1 && "$(summary_of new)" == 1 ]]; echo $?)"
printf '%s\n' "$LINT_OUT" | grep -q 'bin/two.sh:' || fail "ratchet rise: the findings of the file over its count are listed with file:line"
write_bl 1 3; MAX=10; run_r; MAX=3
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "ratchet FALL: a count below the listed one fails as STALE-BASELINE" "$([[ $LINT_RC -eq 1 && "$(summary_of stale)" == 1 ]]; echo $?)"
printf '%s\n' "$LINT_OUT" | grep -q 'STALE-BASELINE' || fail "ratchet fall: the output names STALE-BASELINE"
printf '# group: xprov\n1\t_shared/lib/xprov-one.cjs\n' > "$BL"; run_r
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "ratchet: a file that is not listed allows 0" "$([[ $LINT_RC -eq 1 && "$(summary_of new)" == 2 ]]; echo $?)"
write_bl 1 2; MAX=2; run_r
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "ratchet cap: a baseline whose sum exceeds BASELINE_MAX fails" "$([[ $LINT_RC -eq 1 ]] && printf '%s' "$LINT_OUT" | grep -q 'LINT-BASELINE-COUNT'; echo $?)"
MAX=3; rm -f "$BL"; run_r
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "ratchet: a missing baseline file means an empty baseline" "$([[ $LINT_RC -eq 1 && "$(summary_of new)" == 3 ]]; echo $?)"
# shrink: lowers a count, drops a zero line, keeps headers, never adds, refuses on a new finding
printf '%s "$a"\n' "$BS" > "$RT/bin/two.sh"
write_bl 1 2; run_r --shrink-baseline
after="$(cat "$BL")"
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1))
[[ $LINT_RC -eq 0 && "$after" == *"1${TAB}bin/two.sh"* && "$after" != *"2${TAB}bin/two.sh"* && "$after" == *"# group: shell"* && "$after" == *"1${TAB}_shared/lib/xprov-one.cjs"* ]] || fail "shrink: lowers the count of a shrunk file, keeps the rest and the headers" "$after" "$LINT_OUT"
printf "echo clean\n" > "$RT/bin/two.sh"; write_bl 1 2; run_r --shrink-baseline --paths "$RT/bin/two.sh"
after="$(cat "$BL")"
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1))
[[ "$after" != *"bin/two.sh"* && "$after" == *"1${TAB}_shared/lib/xprov-one.cjs"* ]] || fail "shrink --paths: drops the zero-count line of the given files only" "$after"
printf '%s "$a"\n%s "$b"\n' "$BS" "$BS" > "$RT/bin/two.sh"; write_bl 3 1; before="$(cat "$BL")"; MAX=10; run_r --shrink-baseline; MAX=3
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))
[[ $LINT_RC -eq 1 && "$(cat "$BL")" == "$before" ]] || fail "shrink refuses (exit 1, baseline untouched, even its stale line stays) while a finding is above its count" "$LINT_OUT"
printf '%s "$a"\n' "$BS" > "$RT/skills/new.sh"; write_bl 1 2; before="$(cat "$BL")"
run_r --shrink-baseline --paths "$RT/bin/two.sh"
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1))
[[ "$(cat "$BL")" != *"skills/new.sh"* ]] || fail "shrink never adds a line for a file that is not listed" "$(cat "$BL")"
rm -f "$RT/skills/new.sh"
# write-baseline: grouped, only from an empty baseline
: > "$BL"; run_r --write-baseline
w="$(cat "$BL")"
CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1))
[[ $LINT_RC -eq 0 && "$w" == *"# group: xprov"* && "$w" == *"# group: shell"* && "$w" == *"1${TAB}_shared/lib/xprov-one.cjs"* && "$w" == *"2${TAB}bin/two.sh"* ]] || fail "write-baseline writes grouped sections with the lint's own counts" "$w" "$LINT_OUT"
run_r --write-baseline
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "write-baseline refuses a baseline that already has entries (exit 2)" "$([[ $LINT_RC -eq 2 ]]; echo $?)"
run_r; CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1)); expect "the freshly written baseline passes the plain check" "$([[ $LINT_RC -eq 0 ]]; echo $?)"
# usage
LINT_OUT="$(bash "$LINT" --bogus 2>&1)"; LINT_RC=$?
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "an unknown option exits 2" "$([[ $LINT_RC -eq 2 ]]; echo $?)"
LINT_OUT="$(bash "$LINT" --baseline-max 5 2>&1)"; LINT_RC=$?
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1)); expect "--baseline-max without --root exits 2 (the gate call is plain)" "$([[ $LINT_RC -eq 2 ]]; echo $?)"

echo "PROD-RM-SELFTEST rules=$NRULES bad=$BAD_N good=$GOOD_N missed=$MISSED"
[[ "$MISSED" -eq 0 ]]
