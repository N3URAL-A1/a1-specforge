#!/usr/bin/env bash
# Self-test of the matcher in _test-fixtures/lib/lint-tests.sh (spec 039-specforge-test-guard, FR-010).
# Plants good and bad lines (lint-selftest-cases.txt plus the special cases below), runs the real lint on them and
# checks: every bad line is flagged with the expected rule id, no good line is flagged.
# Prints `LINT-SELFTEST cases=<n> bad=<n> good=<n>`, exit 0 only when everything matched.
# Hosted by the suite a1-tmp-hygiene (run-tests.sh calls it); also runnable alone:
#   bash _test-fixtures/a1-tmp-hygiene/lint-selftest.sh
# Red-making change: make the lint skip `xargs` or here-doc lines, or flag a comment line: a case below goes red.
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
LINT="$HERE/../lib/lint-tests.sh"
CASES="$HERE/lint-selftest-cases.txt"
. "$HERE/../lib/tmp.sh" || exit 2

[[ -f "$LINT" ]] || { echo "FAIL  harness (lint-selftest): lint missing: $LINT" >&2; echo "LINT-SELFTEST cases=0 bad=0 good=0"; exit 2; }
[[ -f "$CASES" ]] || { echo "FAIL  harness (lint-selftest): case data missing: $CASES" >&2; exit 2; }

mk_workdir W lint-selftest
TREE="$W/_test-fixtures/zz"
mkdir -p "$TREE" "$W/_test-fixtures/lib" "$W/other"

CASE_N=0; BAD_N=0; GOOD_N=0; FAILS=0
fail() { FAILS=$((FAILS + 1)); echo "FAIL  lint-selftest: $1"; shift; local l; for l in "$@"; do echo "      $l"; done; }
TAB="$(printf '\t')"

# run_lint <args...> -> LINT_OUT, LINT_RC
run_lint() { LINT_OUT="$(bash "$LINT" --root "$W" --baseline-max 100000 "$@" 2>&1)"; LINT_RC=$?; }   # the real cap is 0: the baseline logic is tested with a generous one, the cap itself below

# findings_of <out> -> lines "line rule" for the one planted file
findings_of() { printf '%s\n' "$1" | awk '$1 == "FINDING" { n = split($2, a, ":"); print a[n], $3 }'; }

# ---- 1. data-driven cases: one planted file per section
SECTION=""; FILE=""; LN=0
EXPECT_FILE="$W/expect.txt"; : > "$EXPECT_FILE"
flush_section() {
  [[ -n "$SECTION" ]] || return 0
  run_lint --no-baseline --paths "$FILE"
  local got; got="$(findings_of "$LINT_OUT")"
  local n kind rule line
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    n="${line%% *}"; kind="${line#* }"; rule="${kind#* }"; kind="${kind%% *}"
    if [[ "$kind" == "B" ]]; then
      if printf '%s\n' "$got" | grep -qx "$n $rule"; then :; else fail "$SECTION line $n: bad line not flagged as $rule" "$(sed -n "${n}p" "$FILE")"; fi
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

# ---- 2. special cases (file shapes the line data cannot express)
BS='rm -''rf'   # split so that this file holds no deletion literal itself

# 2a CRLF: both bad lines flagged, the CR does not hide the second one
printf '%s "$a"\r\n%s "$b"\r\n' "$BS" "$BS" > "$TREE/crlf.sh"
run_lint --no-baseline --paths "$TREE/crlf.sh"; CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2))
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "1 rm-rf-var 2 rm-rf-var " ]] || fail "CRLF file: both lines must be flagged" "$LINT_OUT"
# 2b no trailing newline: the last line is still read
printf 'echo first\n%s "$a"' "$BS" > "$TREE/nonl.sh"
run_lint --no-baseline --paths "$TREE/nonl.sh"; CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "2 rm-rf-var " ]] || fail "file without trailing newline: last line must be flagged" "$LINT_OUT"
# 2c entry script: run*.sh under _test-fixtures must source the guard
printf '#!/usr/bin/env bash\necho no guard here\n' > "$TREE/run-bad.sh"
printf '#!/usr/bin/env bash\n. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2\necho ok\n' > "$TREE/run-good.sh"
printf '#!/usr/bin/env bash\n# . lib/tmp.sh (only a comment)\necho x\n' > "$TREE/run-comment.sh"
printf '#!/usr/bin/env bash\necho not a suite\n' > "$W/other/run-x.sh"
CASE_N=$((CASE_N + 4)); BAD_N=$((BAD_N + 2)); GOOD_N=$((GOOD_N + 2))
run_lint --no-baseline --paths "$TREE/run-bad.sh"
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "1 entry-no-guard " ]] || fail "run*.sh without the guard must be flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/run-comment.sh"
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "1 entry-no-guard " ]] || fail "a comment that names tmp.sh is not a source line" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/run-good.sh"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "run*.sh that sources the guard must not be flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$W/other/run-x.sh"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "run*.sh outside _test-fixtures is no suite entry" "$LINT_OUT"
# 2d guard implementations and frozen old guard are never scanned for the deletion rules
printf '%s -- "$c"\nd=$(%s -%s)\n' "$BS" "mk""temp" "d" > "$W/_test-fixtures/lib/tmp.sh"
printf 'fs.rm''Sync(p);\n' > "$W/_test-fixtures/lib/safe-tmp.cjs"
printf '%s "$x"\n' "$BS" > "$W/_test-fixtures/lib/old-tmp.sh.frozen"
CASE_N=$((CASE_N + 3)); GOOD_N=$((GOOD_N + 3))
run_lint --no-baseline --paths "$W/_test-fixtures/lib/tmp.sh" "$W/_test-fixtures/lib/safe-tmp.cjs" "$W/_test-fixtures/lib/old-tmp.sh.frozen"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "guard implementations and the frozen file must not be flagged" "$LINT_OUT"
# 2e markers are counted and listed
printf '%s payload-dir # a1-fx-lint: allow fixture payload text\n' "$BS" > "$TREE/marker.sh"
run_lint --no-baseline --paths "$TREE/marker.sh"; CASE_N=$((CASE_N + 1)); GOOD_N=$((GOOD_N + 1))
case "$LINT_OUT" in
  *"LINT-ALLOW "*"fixture payload text"*"allow_markers=1"*) ;;
  *) fail "marker must be counted and listed (allow_markers=1, LINT-ALLOW line)" "$LINT_OUT" ;;
esac
[[ "$LINT_RC" -eq 0 ]] || fail "a file with only an allowed literal must exit 0" "rc=$LINT_RC"

# 2f multi-line shapes (Samuel's probes SEC-1): a continuation joins, an open quote carries, nothing hides a rm
printf '%s \\\n  -rf "$WORK"\n' "${BS%% *}" > "$TREE/cont.sh"
printf 'msg="first line\n # "; %s "$WORK"\n' "$BS" > "$TREE/openq.sh"
printf "msg='first line\n # '; %s \"\$WORK\"\n" "$BS" > "$TREE/openq1.sh"
run_lint --no-baseline --paths "$TREE/cont.sh"; CASE_N=$((CASE_N + 3)); BAD_N=$((BAD_N + 3))
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "2 rm-rf-var " || "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "1 rm-rf-var " ]] || fail "backslash-continued rm with the flag on the next line must be flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/openq.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "rm after a comment-looking text inside an open double quote must be flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/openq1.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "rm after a comment-looking text inside an open single quote must be flagged" "$LINT_OUT"
# 2g the guard exemption is anchored at the repo root (SEC-6): same names elsewhere are scanned
mkdir -p "$W/_test-fixtures/sub/lib" "$W/vendor/_test-fixtures/lib"
printf '%s "$x"\n' "$BS" > "$W/_test-fixtures/sub/lib/tmp.sh"
printf '%s "$x"\n' "$BS" > "$W/vendor/_test-fixtures/lib/tmp.sh"
CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2))
run_lint --no-baseline --paths "$W/_test-fixtures/sub/lib/tmp.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "a tmp.sh in a sub dir of _test-fixtures is not the exempt guard" "$LINT_OUT"
run_lint --no-baseline --paths "$W/vendor/_test-fixtures/lib/tmp.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "a tmp.sh below another prefix is not the exempt guard" "$LINT_OUT"
# 2h the source line must start the command (SEC-7): text that merely mentions it does not count
printf '#!/usr/bin/env bash\necho ". lib/tmp.sh"\n' > "$TREE/run-echo.sh"
printf '#!/usr/bin/env bash\nx=1 # source lib/tmp.sh\nfoo . lib/tmp.sh\n' > "$TREE/run-foo.sh"
printf '#!/usr/bin/env bash\nsource "$HERE/../lib/tmp.sh"\n' > "$TREE/run-src.sh"
CASE_N=$((CASE_N + 3)); BAD_N=$((BAD_N + 2)); GOOD_N=$((GOOD_N + 1))
run_lint --no-baseline --paths "$TREE/run-echo.sh"
findings_of "$LINT_OUT" | grep -q 'entry-no-guard' || fail "echo of the source text is not a source line" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/run-foo.sh"
findings_of "$LINT_OUT" | grep -q 'entry-no-guard' || fail "a source text after another word is not a source line" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/run-src.sh"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "source with a quoted path to lib/tmp.sh counts" "$LINT_OUT"
# 2i a marker inside a string is no marker; a marker in a js file never allows a literal
printf 'echo "a1-fx-lint: allow x"; %s payload\n' "$BS" > "$TREE/mstr.sh"
printf "execSync('%s x'); // a1-fx-lint: allow x\n" "$BS" > "$TREE/mjs.cjs"
CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2))
run_lint --no-baseline --paths "$TREE/mstr.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-literal' || fail "marker text in a string must not allow the rm" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/mjs.cjs"
findings_of "$LINT_OUT" | grep -q 'rm-rf-literal' || fail "marker in a js file must not allow a literal rm" "$LINT_OUT"

# 2j data block marker: a standalone `# a1-fx-lint: allow-data <reason>` comment line allows mktemp-d text inside the
# quoted string that the NEXT statement opens (planted idioms of a static check); nothing else, nothing after it
MKT="mk""temp"
printf '# a1-fx-lint: allow-data planted idioms\nbad=%sx="$(%s -d)"\ny=$(%s -d)%s\nr=$(%s -d)\n' "'" "$MKT" "$MKT" "'" "$MKT" > "$TREE/dblock.sh"
printf 'bad=%sx="$(%s -d)"\ny=$(%s -d)%s\n' "'" "$MKT" "$MKT" "'" > "$TREE/dblock-nomark.sh"
printf '# a1-fx-lint: allow-data planted idioms\nr=$(%s -d)\n# a1-fx-lint: allow-data not data\nbad=%sa\n%s "$x"\nb%s\n' "$MKT" "'" "$BS" "'" > "$TREE/dblock-rm.sh"
printf '# a1-fx-lint: allow-data\nbad=%sx="$(%s -d)"\ny%s\n' "'" "$MKT" "'" > "$TREE/dblock-noreason.sh"
CASE_N=$((CASE_N + 5)); BAD_N=$((BAD_N + 4)); GOOD_N=$((GOOD_N + 1))
run_lint --no-baseline --paths "$TREE/dblock.sh"
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "4 mktemp-d " ]] || fail "allow-data: lines 2-3 (inside the opened string) are allowed, the real call on line 4 is flagged" "$LINT_OUT"
case "$LINT_OUT" in *"allow_markers="[1-9]*) ;; *) fail "allow-data: the allowed lines must be counted and listed" "$LINT_OUT" ;; esac
run_lint --no-baseline --paths "$TREE/dblock-nomark.sh"
findings_of "$LINT_OUT" | grep -q 'mktemp-d' || fail "the same string without the marker comment is flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/dblock-rm.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "allow-data never allows a deletion inside the string" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/dblock-noreason.sh"
findings_of "$LINT_OUT" | grep -q 'mktemp-d' || fail "allow-data without a reason is no marker" "$LINT_OUT"

# 2l data block marker in js (`// a1-fx-lint: allow-data <reason>`): a finding is allowed only when it vanishes with every string
# literal blanked (pure string content: a name list, an injection payload under test); code, a string given to a process or an
# evaluator, a marker without a reason and a marker for another statement stay findings
RMS="rm""Sync"
printf '// a1-fx-lint: allow-data names under test\nconst names = [%s%s%s, %srm -rf x%s];\n' "'" "$RMS" "'" '"' '"' > "$TREE/jd-ok.cjs"
printf '// a1-fx-lint: allow-data names under test\nfs.%s(p, { recursive: true });\n' "$RMS" > "$TREE/jd-code.cjs"
printf '// a1-fx-lint: allow-data payload\nexec%s(%srm -rf x%s);\n' "Sync" "'" "'" > "$TREE/jd-exec.cjs"
printf '// a1-fx-lint: allow-data\nconst names = [%s%s%s];\n' "'" "$RMS" "'" > "$TREE/jd-noreason.cjs"
printf '// a1-fx-lint: allow-data names under test\nconst a = 1;\nconst names = [%s%s%s];\n' "'" "$RMS" "'" > "$TREE/jd-next.cjs"
printf 'const names = [%s%s%s];\n' "'" "$RMS" "'" > "$TREE/jd-nomark.cjs"
printf '// a1-fx-lint: allow-data mixed\nconst names = [%s%s%s]; fs.%s(p);\n' "'" "$RMS" "'" "$RMS" > "$TREE/jd-mixed.cjs"
CASE_N=$((CASE_N + 7)); BAD_N=$((BAD_N + 6)); GOOD_N=$((GOOD_N + 1))
run_lint --no-baseline --paths "$TREE/jd-ok.cjs"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "js allow-data: a name list and a payload text inside strings are allowed" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-code.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data never allows code" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-exec.cjs"
findings_of "$LINT_OUT" | grep -q 'rm-rf-literal' || fail "js allow-data never allows a string given to exec" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-noreason.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data without a reason is no marker" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-next.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data covers only the next statement" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-nomark.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "the same js line without the marker is flagged" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-mixed.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data on a line with string data AND code stays a finding" "$LINT_OUT"

# 2l2 (Samuel SEC-B, SEC-C): a template interpolation is code; a js call (also an alias helper or a computed member) is never data;
# a real command substitution in a double-quoted string is never data
printf '// a1-fx-lint: allow-data payload text\nconst s = `${fs.%s(process.env.TARGET)}`;\n' "$RMS" > "$TREE/jd-tpl.cjs"
printf '// a1-fx-lint: allow-data payload text\nrun(%srm -rf %s + dir);\n' "'" "'" > "$TREE/jd-call.cjs"
printf '// a1-fx-lint: allow-data payload text\nfs[%s%s%s](dir, { recursive: true });\n' "'" "$RMS" "'" > "$TREE/jd-member.cjs"
printf '// a1-fx-lint: allow-data payload\nconst o = { a: %s%s%s, b: [%srm -rf x%s] };\n' "'" "$RMS" "'" '"' '"' > "$TREE/jd-obj.cjs"
printf '# a1-fx-lint: allow-data payload text\nW="$(%s -d)"\ncd "$(%s -d)" || exit 2\n' "$MKT" "$MKT" > "$TREE/dd-real.sh"
printf '# a1-fx-lint: allow-data payload text\nbash -c %sx=$(%s -d)%s\n' "'" "$MKT" "'" > "$TREE/dd-bashc.sh"
CASE_N=$((CASE_N + 7)); BAD_N=$((BAD_N + 5)); GOOD_N=$((GOOD_N + 1))
run_lint --no-baseline --paths "$TREE/jd-tpl.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data: code inside a template interpolation is a finding" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-call.cjs"
findings_of "$LINT_OUT" | grep -q 'rm-rf-literal' || fail "js allow-data: a call with a string argument (alias helper) is a finding" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-member.cjs"
findings_of "$LINT_OUT" | grep -q 'rmsync' || fail "js allow-data: a computed member call is a finding" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/jd-obj.cjs"
[[ -z "$(findings_of "$LINT_OUT")" ]] || fail "js allow-data: an object literal with array and strings is data" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/dd-real.sh"
[[ "$(findings_of "$LINT_OUT" | grep -c mktemp-d)" -eq 2 ]] || fail "sh allow-data: a command substitution in a double-quoted string is a finding (2 lines)" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/dd-bashc.sh"
findings_of "$LINT_OUT" | grep -q 'mktemp-d' || fail "sh allow-data: a single-quoted string given to bash -c is code" "$LINT_OUT"
# the markers of 2l and 2j stay valid for the data they were made for
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))
run_lint --no-baseline --paths "$TREE/jd-ok.cjs" "$TREE/dblock.sh"
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "4 mktemp-d " ]] || fail "the data cases of 2j and 2l still pass beside the new refusals" "$LINT_OUT"

# 2m hard rule (owner 2026-12-08): no real path as a deletion target. Real home, $HOME, ~, repo, worktree and vault variables as the
# target of rm -r, a1_fx_rm_tree or rmTree are findings (real-path-target) unless the file works with the getent shim
# (FAKE_PW_HOME); $HOME alone is also fine in a file (or its run-tests.sh) that assigns HOME= itself; repo and worktree never are.
RT="a1_fx_rm""_tree"
rp_bad() { # <file> <line...>: one bad line per argument, each must give real-path-target on its own line number
  local file="$1" k=0 l; shift; : > "$file"; for l in "$@"; do printf '%s\n' "$l" >> "$file"; done
  run_lint --no-baseline --paths "$file"
  for l in "$@"; do k=$((k + 1)); CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))
    findings_of "$LINT_OUT" | grep -qx "$k real-path-target" || fail "real-path-target not flagged: $l" "$LINT_OUT"
  done
}
rp_bad "$TREE/rp-bad.sh" "$BS \"\$HOME\"" "$BS \"\$HOME/sub\"" "$BS \"\${HOME}/sub\"" "$BS ~/sub" "$RT \"\$REPO_ROOT/x\"" "$RT \"\${REAL_HOME}\"" \
  "$BS \"\$WORKTREE/.a1\"" "$BS \"\$A1_VAULT_ROOT/x\"" "$RT \"\$REAL_HOME_T/y\"" "my_rm_below \"\$REPO\" \"\$REPO/x\""
printf 'rmTree(os.homedir());\nrmTree(process.env.HOME);\n' > "$TREE/rp-bad.cjs"
run_lint --no-baseline --paths "$TREE/rp-bad.cjs"; CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 2))
[[ "$(findings_of "$LINT_OUT" | tr '\n' ' ')" == "1 real-path-target 2 real-path-target " ]] || fail "js rmTree of the homedir / env HOME is flagged" "$LINT_OUT"
# good: the scene's own paths, the shim, an own HOME= assignment
printf '%s "$S/home"\n%s "$W/x"\n%s "$SCENE_HOME"\n' "$BS" "$RT" "$BS" > "$TREE/rp-scene.sh"
printf 'export FAKE_PW_HOME="$S/rh"\n%s "$REAL_HOME_T/y"\n%s "$HOME/z"\n%s "$REPO_ROOT/w"\n' "$RT" "$BS" "$RT" > "$TREE/rp-shim.sh"
printf 'export HOME="$S/home"\n%s "$HOME/.x"\n%s "${HOME}/.y"\n' "$BS" "$BS" > "$TREE/rp-homeset.sh"
printf 'export HOME="$S/home"\n%s "$REPO_ROOT/x"\n%s ~/x\n' "$RT" "$BS" > "$TREE/rp-homeset-repo.sh"
CASE_N=$((CASE_N + 4)); BAD_N=$((BAD_N + 1)); GOOD_N=$((GOOD_N + 3))
run_lint --no-baseline --paths "$TREE/rp-scene.sh"
findings_of "$LINT_OUT" | grep -q 'real-path-target' && fail "scene paths are no real-path target" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-shim.sh"
findings_of "$LINT_OUT" | grep -q 'real-path-target' && fail "a file that works with the getent shim may name its fake real home, HOME and repo variables" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-homeset.sh"
findings_of "$LINT_OUT" | grep -q 'real-path-target' && fail "\$HOME is fine in a file that assigns HOME= itself" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-homeset-repo.sh"
[[ "$(findings_of "$LINT_OUT" | grep -c real-path-target)" -eq 2 ]] || fail "an own HOME= assignment never legitimizes a repo variable or ~" "$LINT_OUT"

# 2m2 (Samuel SEC-E): the exemptions need code, not a comment; HOME= must be a statement of its own; a flag after the target counts
printf '# never use FAKE_PW_HOME here\n%s "$HOME/.cache"\n%s "$REPO_ROOT/x"\n' "$BS" "$RT" > "$TREE/rp-comment.sh"
printf 'HOME="$X" git status\n%s "$HOME/.cache"\n' "$BS" > "$TREE/rp-prefix.sh"
printf '%s "$HOME/x" -rf\n%s -r "$REAL_HOME/y" --force\n' "rm" "rm" > "$TREE/rp-flagafter.sh"
printf 'FAKE_PW_HOME="$S/rh" bash -c %s:%s\n%s "$REAL_HOME/z"\n' "'" "'" "$RT" > "$TREE/rp-shimcode.sh"
CASE_N=$((CASE_N + 4)); BAD_N=$((BAD_N + 3)); GOOD_N=$((GOOD_N + 1))
run_lint --no-baseline --paths "$TREE/rp-comment.sh"
[[ "$(findings_of "$LINT_OUT" | grep -c real-path-target)" -eq 2 ]] || fail "FAKE_PW_HOME in a comment is no evidence (2 findings)" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-prefix.sh"
findings_of "$LINT_OUT" | grep -q 'real-path-target' || fail "HOME=... as a command prefix does not legitimize \$HOME" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-flagafter.sh"
[[ "$(findings_of "$LINT_OUT" | grep -c real-path-target)" -eq 2 ]] || fail "a flag after the target still counts (2 findings)" "$LINT_OUT"
run_lint --no-baseline --paths "$TREE/rp-shimcode.sh"
findings_of "$LINT_OUT" | grep -q 'real-path-target' && fail "FAKE_PW_HOME on a code line is evidence" "$LINT_OUT"

# 2k allowlist (owner decision 2026-12-08): exactly ALLOWLIST_COUNT entries (read from lint-tests.sh, so a reviewed change of the
# counter needs no edit here), each with path, rule, text, own guard, reason (TAB separated); an allowed finding is not a
# violation; a stale entry, a missing field, one entry too many or too few is red
AL_N="$(sed -n 's/^ALLOWLIST_COUNT=\([0-9][0-9]*\).*/\1/p' "$HERE/../lib/lint-tests.sh" | head -n 1)"
mkdir -p "$W/bin"
ALREL="bin"
printf 'hh() {\n  echo one\n}\n' > "$W/bin/al-helper.sh"
AL_HELP="bin/al-helper.sh:hh"
AL_HASH="$(bash "$LINT" --root "$W" --helper-hash "$AL_HELP")"
AL_FILES=(); AL_ENT=()
for ((k = 1; k <= AL_N; k++)); do
  printf '%s "$ONE%d"\n' "$BS" "$k" > "$W/bin/al-$k.sh"
  AL_FILES+=("$W/bin/al-$k.sh")
  AL_ENT+=("$ALREL/al-$k.sh${TAB}rm-rf-var${TAB}$BS \"\$ONE$k\"${TAB}own guard $k${TAB}reason $k${TAB}$AL_HELP${TAB}$AL_HASH")
done
e_extra="$ALREL/other.sh${TAB}rm-rf-var${TAB}$BS \"\$X\"${TAB}own guard C${TAB}reason C${TAB}$AL_HELP${TAB}$AL_HASH"
{ printf '# c\n'; printf '%s\n' "${AL_ENT[@]}"; } > "$W/al-ok.txt"
{ printf '%s\n' "${AL_ENT[@]}"; printf '%s\n' "$e_extra"; } > "$W/al-three.txt"
printf '%s\n' "${AL_ENT[@]:1}" > "$W/al-one.txt"
{ printf '%s\n' "${AL_ENT[@]:1}"; printf '%s\n' "$ALREL/al-1.sh${TAB}rm-rf-var${TAB}$BS \"\$GONE\"${TAB}own guard 1${TAB}reason 1${TAB}$AL_HELP${TAB}$AL_HASH"; } > "$W/al-stale.txt"
{ printf '%s\n' "${AL_ENT[@]:1}"; printf '%s\n' "$ALREL/al-1.sh${TAB}rm-rf-var${TAB}$BS \"\$ONE1\"${TAB}own guard 1${TAB}${TAB}$AL_HELP${TAB}$AL_HASH"; } > "$W/al-noreason.txt"
{ printf '%s\n' "${AL_ENT[@]:1}"; printf '%s\n' "other/al-1.sh${TAB}rm-rf-var${TAB}$BS \"\$ONE1\"${TAB}own guard 1${TAB}reason 1${TAB}$AL_HELP${TAB}$AL_HASH"; } > "$W/al-notbin.txt"
{ printf '%s\n' "${AL_ENT[@]:1}"; printf '%s\n' "$ALREL/al-1.sh${TAB}rm-rf-var${TAB}$BS \"\$ONE1\"${TAB}own guard 1${TAB}reason 1${TAB}bin/al-helper.sh:nothere${TAB}$AL_HASH"; } > "$W/al-nohelper.txt"
CASE_N=$((CASE_N + 11)); BAD_N=$((BAD_N + 9)); GOOD_N=$((GOOD_N + 2))
run_lint --no-baseline --allowlist "$W/al-ok.txt" --paths "${AL_FILES[@]}" --verbose
if [[ "$LINT_RC" -eq 0 && "$LINT_OUT" == *"class_count=0"* && "$LINT_OUT" == *"allowlist_entries=$AL_N allowlist_used=$AL_N"* ]]; then :; else fail "allowlist with exactly $AL_N matching entries: exit 0, class_count 0, all used" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-three.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-ALLOWLIST-COUNT"* ]]; then :; else fail "one allowlist entry too many is red (fixed counter)" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-one.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-ALLOWLIST-COUNT"* ]]; then :; else fail "one allowlist entry too few is red (fixed counter)" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-stale.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"STALE-ALLOWLIST"* ]]; then :; else fail "an allowlist entry that matches nothing is red" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-noreason.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-ALLOWLIST-FORMAT"* ]]; then :; else fail "an allowlist entry without a reason is red" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-notbin.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"under bin/"* ]]; then :; else fail "an allowlist path outside bin/ is red" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --no-baseline --allowlist "$W/al-nohelper.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-ALLOWLIST-HASH"* ]]; then :; else fail "an allowlist entry whose helper function is missing is red" "rc=$LINT_RC" "$LINT_OUT"; fi
# SEC-A: a change of the helper text invalidates every entry that names it
printf 'hh() {\n  echo one\n  echo two\n}\n' > "$W/bin/al-helper.sh"
run_lint --no-baseline --allowlist "$W/al-ok.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-ALLOWLIST-HASH"* ]]; then :; else fail "a changed helper text makes the allowlist entry invalid (red)" "rc=$LINT_RC" "$LINT_OUT"; fi
printf 'hh() {\n  echo one\n}\n' > "$W/bin/al-helper.sh"
run_lint --no-baseline --allowlist "$W/al-ok.txt" --paths "${AL_FILES[@]}"
if [[ "$LINT_RC" -eq 0 ]]; then :; else fail "the restored helper text is accepted again" "rc=$LINT_RC" "$LINT_OUT"; fi
# SEC-G: --allowlist without --root (a gate-style call) is refused
LINT_OUT="$(bash "$LINT" --allowlist "$W/al-ok.txt" --paths "${AL_FILES[@]}" 2>&1)"; LINT_RC=$?
if [[ "$LINT_RC" -eq 2 && "$LINT_OUT" == *"only accepted together with --root"* ]]; then :; else fail "--allowlist without --root is refused (exit 2)" "rc=$LINT_RC" "$LINT_OUT"; fi
printf '%s "$OTHER"\n' "$BS" > "$W/bin/al-c.sh"
run_lint --no-baseline --allowlist "$W/al-ok.txt" --paths "${AL_FILES[@]}" "$W/bin/al-c.sh"
findings_of "$LINT_OUT" | grep -q 'rm-rf-var' || fail "a finding that is not on the allowlist stays a finding" "$LINT_OUT"
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))

# ---- 2z. the baseline size is capped by a fixed counter (BASELINE_MAX in lint-tests.sh): one entry more than the cap is red
BL_MAX="$(sed -n 's/^BASELINE_MAX=\([0-9][0-9]*\).*/\1/p' "$HERE/../lib/lint-tests.sh" | head -n 1)"
: > "$W/bl-max.txt"; : > "$W/bl-over.txt"
for ((k = 1; k <= BL_MAX; k++)); do printf 'x/f%d.sh:rm-rf-var:1 entry %d\n' "$k" "$k" >> "$W/bl-max.txt"; done
cp "$W/bl-max.txt" "$W/bl-over.txt"; printf 'x/over.sh:rm-rf-var:1 entry over\n' >> "$W/bl-over.txt"
CASE_N=$((CASE_N + 2)); BAD_N=$((BAD_N + 1)); GOOD_N=$((GOOD_N + 1))
LINT_OUT="$(bash "$LINT" --root "$W" --baseline "$W/bl-over.txt" --paths "$TREE/run-good.sh" 2>&1)"; LINT_RC=$?
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"LINT-BASELINE-COUNT"* ]]; then :; else fail "a baseline with one entry more than BASELINE_MAX is red" "rc=$LINT_RC" "$LINT_OUT"; fi
LINT_OUT="$(bash "$LINT" --root "$W" --baseline "$W/bl-max.txt" --paths "$TREE/run-good.sh" 2>&1)"; LINT_RC=$?
if [[ "$LINT_OUT" != *"LINT-BASELINE-COUNT"* ]]; then :; else fail "a baseline with exactly BASELINE_MAX entries passes the count check" "rc=$LINT_RC" "$LINT_OUT"; fi
LINT_OUT="$(bash "$LINT" --baseline-max 5 --paths "$TREE/run-good.sh" 2>&1)"; LINT_RC=$?
if [[ "$LINT_RC" -eq 2 && "$LINT_OUT" == *"only accepted together with --root"* ]]; then :; else fail "--baseline-max without --root is refused (exit 2)" "rc=$LINT_RC" "$LINT_OUT"; fi
CASE_N=$((CASE_N + 1)); BAD_N=$((BAD_N + 1))

# ---- 3. baseline behaviour (FR-012)
TREL="${TREE#"$W"/}"
printf 'echo hi\n%s "$x"\n' "$BS" > "$TREE/base.sh"
ENTRY="$TREL/base.sh:rm-rf-var:$BS \"\$x\""
printf '# test baseline\n%s\n' "$ENTRY" > "$W/baseline-ok.txt"
printf '# test baseline\n%s\n%s\n' "$ENTRY" "$TREL/base.sh:rm-rf-var:$BS \"\$gone\"" > "$W/baseline-stale.txt"
: > "$W/baseline-empty.txt"
CASE_N=$((CASE_N + 5)); BAD_N=$((BAD_N + 3)); GOOD_N=$((GOOD_N + 2))
run_lint --baseline "$W/baseline-ok.txt" --paths "$TREE/base.sh"
if [[ "$LINT_RC" -eq 0 && "$LINT_OUT" == *"excepted=1 new=0 stale=0"* ]]; then :; else fail "finding on the baseline list: excepted, exit 0" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --baseline "$W/baseline-empty.txt" --paths "$TREE/base.sh"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"new=1"* ]]; then :; else fail "finding off the list: exit 1" "rc=$LINT_RC" "$LINT_OUT"; fi
run_lint --baseline "$W/baseline-stale.txt" --paths "$TREE/base.sh"
if [[ "$LINT_RC" -eq 1 && "$LINT_OUT" == *"stale=1"* ]]; then :; else fail "entry that no longer matches: exit 1" "rc=$LINT_RC" "$LINT_OUT"; fi
cp "$W/baseline-stale.txt" "$W/baseline-shrink.txt"
run_lint --baseline "$W/baseline-shrink.txt" --shrink-baseline --paths "$TREE/base.sh"
if [[ "$LINT_RC" -eq 0 && "$(grep -c "rm-rf-var" "$W/baseline-shrink.txt")" -eq 1 && "$(grep -c 'gone' "$W/baseline-shrink.txt")" -eq 0 ]]; then :; else fail "--shrink-baseline drops the stale entry and keeps the live one" "rc=$LINT_RC" "$LINT_OUT"; fi
cp "$W/baseline-empty.txt" "$W/baseline-noadd.txt"
run_lint --baseline "$W/baseline-noadd.txt" --shrink-baseline --paths "$TREE/base.sh"
if [[ "$LINT_RC" -eq 1 && ! -s "$W/baseline-noadd.txt" ]]; then :; else fail "--shrink-baseline never adds an entry (exit 1, file unchanged)" "rc=$LINT_RC" "$LINT_OUT"; fi

echo "LINT-SELFTEST cases=$CASE_N bad=$BAD_N good=$GOOD_N"
if [[ "$FAILS" -eq 0 ]]; then echo "lint-selftest: all $CASE_N cases matched"; exit 0; fi
echo "lint-selftest: $FAILS failure(s)"
exit 1
