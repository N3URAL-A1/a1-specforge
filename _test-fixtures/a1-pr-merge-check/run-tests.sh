#!/usr/bin/env bash
# Fixture: `a1-tools pr merge-check` and `product validate --spec-status --require-vault`
# (spec 017-enforced-self-checks, Wave 10, FR-034, FR-036, FR-037; FR-016 and FR-025 merge side; SC-004).
#
# Inputs: temp git repos with a base commit on main and a head commit on feat; the tiny suite is a bash script
# whose exit code is flipped between base and head (the planted defect; flipping it back turns the case green, M1).
# `gh` is a bash stub injected through the A1_GH_BIN seam (no PATH trick); its `pr checks` answers are the
# documented `gh pr checks --json name,bucket,state` shape. The vault case uses the REAL spec file
# _test-fixtures/a1-vault-cockpit/spec-drift/005-vault-first-artifacts.md in a sentinel temp vault.
#
# Measured red (git-archive snapshot, one production line reverted, suite run; cases that fail):
#   Measured red 2026-10-21:
#   Round C (review fixes), measured against the code before the fix:
#   pr-merge-guards.cjs OWN_OUTPUT: `.a1-review/` entry removed                                         : I7
#   pr-merge-check.cjs mergeCheck(): runVerify without noCache (forged head cache trusted)             : N6 (needs verify run --no-cache)
#   pr-merge-check.cjs: --accept-config-change flag back in KNOWN_FLAGS                                : L2
#   pr-merge-check.cjs suiteReasons(): suite verdict ignored (`record.verdict !== 'pass'` -> false)   : B1, M1
#   pr-merge-check.cjs suiteReasons(): base_red_unreported branch off                                  : B2
#   pr-merge-check.cjs bugResolves(): every --bug id resolves                                          : B4, B6, B8
#   pr-merge-check.cjs bugResolves(): `.postmortem` exclusion removed                                  : B5
#   pr-merge-check.cjs isReport(): frontmatter check removed                                           : B6
#   pr-merge-check.cjs bugResolves(): vault dir ignores --slug                                         : B8
#   pr-merge-check.cjs requiredChecks(): pending list emptied                                          : C2
#   pr-merge-check.cjs requiredChecks(): only bucket `fail` counts red (cancel / no-shape pass)        : C3
#   pr-merge-check.cjs requiredChecks(): `--required` dropped from the gh args                         : A1
#   pr-merge-check.cjs requiredChecks(): "no required checks reported" branch removed                  : C6
#   pr-merge-check.cjs NO_REQUIRED_RE: reverted to the unanchored substring form                       : C6c, C6f
#   pr-merge-check.cjs NO_REQUIRED_RE: leading ^ dropped                                               : C6f
#   pr-merge-check.cjs NO_REQUIRED_RE: branch segment narrowed to a quote-free class                   : C6g
#   pr-merge-check.cjs NO_REQUIRED_RE: trailing $ dropped                                              : C6e
#   pr-merge-check.cjs NO_REQUIRED_RE: /m flag dropped                                                 : C6d
#   pr-merge-check.cjs NO_REQUIRED_RE: "required " made mandatory                                      : C6b, C6g
#   pr-merge-check.cjs resolveBaseRef(): always `main` (gh pr view not asked)                          : C9
#   pr-merge-check.cjs mergeCheck(): flakyBaseReasons not added                                        : D1, D3
#   pr-merge-check.cjs mergeCheck(): pendingOrOverturned not added                                     : E1, E3
#   product-validate.cjs: requireVaultOrExit() call removed                                            : H2, H3, H3b, H3c, H5
#   product-validate.cjs requireVaultOrExit(): vault directory check -> true                           : H2, H3, H3b, H3c
#   product-validate.cjs requireVaultOrExit(): --ci exclusion removed                                  : H5
#   product-validate.cjs: --require-vault no longer implies --spec-status                              : H6, H7
#   Not covered by an in-suite mutation: the nested-call gate-log rule (F2) holds because merge-check
#   calls runVerify in process; it would turn red if cmdPrMergeCheck spawned `a1-tools verify run`.
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID A1_GH_BIN
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
REAL_SPEC="$REPO_ROOT/_test-fixtures/a1-vault-cockpit/spec-drift/005-vault-first-artifacts.md"

. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
mk_workdir WORK fx-merge-check
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/vlock.sh"
vlock_private "$WORK"   # review fix (Reinhard 2): a direct run never waits on the real per-uid lock
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 HOME="$WORK/home"
mkdir -p "$HOME" "$WORK/bin"

pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }
expect() { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }

g() { local d="$1"; shift; git -C "$d" -c commit.gpgsign=false -c user.name=t -c user.email=t@t -c core.hooksPath=/dev/null "$@"; }

# gh stub: records argv, answers `pr view` with the base branch (or the head sha, A1_FX_HEAD else the cwd HEAD) and `pr checks` from A1_FX_CHECKS (+ rc, stderr).
cat > "$WORK/bin/gh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${A1_FX_GH_LOG:?}"
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefOid*)
        if [ -n "${A1_FX_HEAD2:-}" ]; then n=$(wc -l < "${A1_FX_HEADCNT:?}"); echo x >> "$A1_FX_HEADCNT"; [ "$n" -ge 1 ] && { printf '{"headRefOid":"%s"}\n' "$A1_FX_HEAD2"; exit 0; }; fi
        printf '{"headRefOid":"%s"}\n' "${A1_FX_HEAD:-$(git rev-parse HEAD)}"; exit 0 ;;
      *) printf '{"baseRefName":"main"}\n'; exit 0 ;;
    esac ;;
  "pr checks")
    case "$*" in
      *--required*) if [ -n "${A1_FX_REQUIRED_NONE:-}" ]; then echo "no required checks reported on the 'feat' branch" >&2; exit 1; fi ;;
      *) if [ -n "${A1_FX_ALL_FAIL:-}" ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi ;;
    esac
    [ -n "${A1_FX_CHECKS_ERR:-}" ] && printf '%s\n' "$A1_FX_CHECKS_ERR" >&2
    case "$*" in *--required*) ;; *) [ -n "${A1_FX_CHECKS_ALL:-}" ] && { cat "$A1_FX_CHECKS_ALL"; exit "${A1_FX_CHECKS_RC:-0}"; } ;; esac
    [ -n "${A1_FX_CHECKS:-}" ] && cat "$A1_FX_CHECKS"
    exit "${A1_FX_CHECKS_RC:-0}" ;;
  *) echo "unexpected gh args: $*" >&2; exit 9 ;;
esac
EOF
chmod +x "$WORK/bin/gh"
export A1_FX_GH_LOG="$WORK/gh.log"; : > "$A1_FX_GH_LOG"
printf '[{"name":"test","bucket":"pass","state":"SUCCESS"},{"name":"lint","bucket":"pass","state":"SUCCESS"}]\n' > "$WORK/checks-green.json"
printf '[{"name":"test","bucket":"pass","state":"SUCCESS"},{"name":"lint","bucket":"fail","state":"FAILURE"}]\n' > "$WORK/checks-red.json"
printf '[{"name":"test","bucket":"pending","state":"IN_PROGRESS"}]\n' > "$WORK/checks-pending.json"
printf '[{"name":"test","bucket":"cancel","state":"CANCELLED"}]\n' > "$WORK/checks-cancel.json"
printf '[{"name":"weird"}]\n' > "$WORK/checks-noshape.json"

js() { printf '%s' "$OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
reasons() { js "j.reasons.map(r=>r.reason).sort().join(',')"; }

# new_pr <label> <base-exit> <head-exit>: main has the tiny suite with <base-exit>; feat changes source and the suite to <head-exit>.
new_pr() {
  P="$WORK/$1"; a1_fx_rm_tree "${P:?}"; mkdir -p "$P/src" "$P/.a1"
  git -C "$P" init -q -b main
  printf 'module.exports = 1;\n' > "$P/src/app.js"
  printf '#!/usr/bin/env bash\nexit %s\n' "$2" > "$P/suite.sh"
  printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"
  ${BASE_HOOK:-:} "$P"
  g "$P" add -A; g "$P" commit -q -m base; g "$P" checkout -q -b feat
  printf 'module.exports = 2;\n' > "$P/src/app.js"
  printf '#!/usr/bin/env bash\nexit %s\n' "$3" > "$P/suite.sh"
  g "$P" add -A; g "$P" commit -q -m head
}
# mc [args...]: merge-check in $P with the gh stub; sets OUT, RC, ERR.
mc() {
  OUT="$(cd "$P" && A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="${CHK:-$WORK/checks-green.json}" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 "$@" 2>"$WORK/err")"; RC=$?
  ERR="$(cat "$WORK/err")"
}
CHK="$WORK/checks-green.json"

# ---------- A: green ----------
new_pr a1 0 0; mc
expect "A1 all green: exit 0" 0 "$RC"
expect "A1 ok true, no reasons (count)" "true|0" "$(js 'j.ok+"|"+j.reasons.length')"
expect "A1 suites verdict pass, 2 required checks seen (count)" "pass|2|0|0" "$(js 'j.suites.verdict+"|"+j.required_checks.total+"|"+j.required_checks.red+"|"+j.required_checks.pending')"
expect "A1 PR number and base echoed" "7|main" "$(js 'j.pr+"|"+j.base')"
expect "A1 gh seam called with --required (not a PATH trick)" "1" "$(grep -c '^pr checks 7 --required --json name,bucket,state$' "$A1_FX_GH_LOG" | tr -d ' ')"
expect "A1 stdout holds one JSON line (count)" "1" "$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')"

# ---------- B: SC-004 three cases ----------
new_pr b1 0 1; mc
expect "B1 red on head, green on base: exit 1" 1 "$RC"
expect "B1 exactly one reason: suite_red_on_head" "suite_red_on_head" "$(reasons)"
expect "B1 the failing command is named (unit) with a cause" "unit|1" "$(js 'j.reasons[0].failed[0].command+"|"+j.reasons[0].failed.length')"
# fix reports as a1-fix writes them (skills/a1-fix/templates/bug-report-template.md): type bug-report, bug_slug, status
fixrep() { printf -- '---\ntype: bug-report\nproject: demo\nbug_slug: %s\ntitle: t\nstatus: %s\nseverity: major\n---\n\n# t\n' "$2" "${3:-diagnosed}" > "$1"; }
seed_fixes() { # committed on main, i.e. present at the base
  mkdir -p "$1/.a1/fixes"
  fixrep "$1/.a1/fixes/2026-10-21-unit-red-on-main.md" unit-red-on-main
  printf -- '---\nid: x\n---\n' > "$1/.a1/fixes/2026-10-21-unit-red-on-main.postmortem.md"
  printf 'no frontmatter here\n' > "$1/.a1/fixes/plain.md"
  printf -- '---\nid: old-shape\nproject: demo\nstatus: diagnosed\n---\n' > "$1/.a1/fixes/old-shape.md"
  printf -- '---\ntype: bug-report\nbug_slug: no-status\n---\n' > "$1/.a1/fixes/no-status.md"
  printf -- '---\ntype: note\nbug_slug: wrong-type\nstatus: diagnosed\n---\n' > "$1/.a1/fixes/wrong-type.md"
}
BASE_HOOK=seed_fixes new_pr b2 1 1; mc
expect "B2 red on head AND base, no --bug: exit 1" 1 "$RC"
expect "B2 exactly one reason: base_red_unreported (suite is not 'new red')" "base_red_unreported" "$(reasons)"
expect "B2 the shared red test is named (count 1)" "unit|1" "$(js 'j.reasons[0].red_on_base_and_head[0].command+"|"+j.reasons[0].red_on_base_and_head.length')"
mc --bug 2026-10-21-unit-red-on-main
expect "B3 red on both + --bug resolving to a repo fix report present at the base: exit 0" 0 "$RC"
expect "B3 ok true, no reasons (count)" "true|0" "$(js 'j.ok+"|"+j.reasons.length')"
expect "B3 the shared red is still listed under suites (count 1)" "1" "$(js 'j.suites.pre_existing_red.length')"
mc --bug 2026-10-21-does-not-exist
expect "B4 --bug that resolves to nothing: exit 1" 1 "$RC"
expect "B4 reason bug_unresolved" "bug_unresolved" "$(reasons)"
mc --bug 2026-10-21-unit-red-on-main.postmortem
expect "B5 a postmortem file is not the fix report: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
mc --bug plain
expect "B6 a file without frontmatter is not an a1-fix report: exit 1" "1|bug_unresolved" "$RC|$(reasons)"
# SEC-6: frontmatter must be the a1-fix shape; the report must exist at the base
mc --bug old-shape
expect "N1 frontmatter without type bug-report / bug_slug does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
mc --bug no-status
expect "N2 type bug-report + bug_slug but no status does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
mc --bug wrong-type
expect "N5 bug_slug and status but type is not bug-report does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
fixrep "$P/.a1/fixes/branch-only.md" branch-only; g "$P" add -A; g "$P" commit -q -m "branch invents its report"; mc --bug branch-only
expect "N3 a well-formed report that only the branch adds (absent at base) does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
# vault resolution (sentinel temp vault, slug flag)
V="$WORK/vault"; mkdir -p "$V/project/demo/fixes"
fixrep "$V/project/demo/fixes/2026-10-21-vault-bug.md" vault-bug fixed
printf -- '---\nid: 2026-10-21-old\nproject: demo\nstatus: fixed\n---\n' > "$V/project/demo/fixes/2026-10-21-old.md"
vmc() { OUT="$(cd "$P" && A1_VAULT_ROOT="$V" A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 "$@" 2>"$WORK/err")"; RC=$?; }
vmc --bug 2026-10-21-vault-bug --slug demo
expect "B7 --bug in the vault (project/<slug>/fixes): exit 0" 0 "$RC"
vmc --bug 2026-10-21-vault-bug --slug other
expect "B8 same id under another project slug does not resolve: exit 1" "1|bug_unresolved" "$RC|$(reasons)"
# review round 1 of PR #130: an unsafe folder name gives a null slug; a report under project/null/fixes must not resolve.
# Measured red: dropping `slug !== null &&` in bugResolves() (pr-merge-check.cjs) crashes it (path.join with null, exit 2).
mkdir -p "$V/project/null/fixes"; fixrep "$V/project/null/fixes/2026-10-21-null-bug.md" null-bug fixed
PREV_P="$P"; new_pr "Weird Dir" 1 1; vmc --bug 2026-10-21-null-bug; P="$PREV_P"
expect "B9 unsafe folder name, no --slug: project/null/fixes does not resolve: exit 1" "1|bug_unresolved" "$RC|$(reasons)"
vmc --bug 2026-10-21-old --slug demo
expect "N4 a vault file with the old frontmatter shape does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
# R1: a fix report as basic-memory re-dumps it (PyYAML: folded title, unindented lists, permalink appended). The files are
# real vault notes (a1-lib-units/real/): specforge-locks-empty-lockfile-stolen.md is a whole-file byte copy of
# project/a1-specforge/fixes/2026-10-21-locks-empty-lockfile-stolen.md; office-briefing-agent-def-id-mismatch.md is a byte-exact
# frontmatter excerpt of project/a1-office/fixes/2026-07-22-briefing-agent-def-id-mismatch.md; the nested parser rejects them, the flat one must accept them.
REAL="$REPO_ROOT/_test-fixtures/a1-lib-units/real"
cp "$REAL/specforge-locks-empty-lockfile-stolen.md" "$V/project/demo/fixes/2026-10-21-locks-empty-lockfile-stolen.md"
cp "$REAL/office-briefing-agent-def-id-mismatch.md" "$V/project/demo/fixes/2026-07-22-briefing-agent-def-id-mismatch.md"
vmc --bug 2026-10-21-locks-empty-lockfile-stolen --slug demo
expect "R1 a PyYAML-rewritten vault fix report (folded title, unindented lists) resolves: exit 0, no bug_unresolved" "0|" "$RC|$(reasons)"
vmc --bug 2026-07-22-briefing-agent-def-id-mismatch --slug demo
expect "R2 a rewritten vault fix report with a folded plain title and folded quoted verify_result resolves: exit 0" "0|" "$RC|$(reasons)"
# SEC-6 negatives for the flat parser's laxer acceptance: shape keys must be top-level keys of a CLOSED frontmatter.
printf -- '---\nmeta:\n  type: bug-report\n  bug_slug: 2026-10-21-indented\n  status: diagnosed\n---\n' > "$V/project/demo/fixes/2026-10-21-indented.md"
printf -- '---\nid: x\n---\n\ntype: bug-report\nbug_slug: 2026-10-21-bodyonly\nstatus: diagnosed\n' > "$V/project/demo/fixes/2026-10-21-bodyonly.md"
printf -- '---\ntype: bug-report\nbug_slug: 2026-10-21-unclosed\nstatus: diagnosed\n\n# never closed\n' > "$V/project/demo/fixes/2026-10-21-unclosed.md"
vmc --bug 2026-10-21-indented --slug demo
expect "R3 type/bug_slug/status indented under a map key do not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
vmc --bug 2026-10-21-bodyonly --slug demo
expect "R4 the keys only in the body (frontmatter closed without them) do not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
vmc --bug 2026-10-21-unclosed --slug demo
expect "R5 a frontmatter that is never closed does not resolve: exit 1 bug_unresolved" "1|bug_unresolved" "$RC|$(reasons)"
# M1 mutation proof: flip the head suite back to green and the same call goes green
new_pr m1 0 1; mc; r1=$RC
printf '#!/usr/bin/env bash\nexit 0\n' > "$P/suite.sh"; g "$P" commit -q -am revert; mc; r2=$RC
expect "M1 planted red on head turns exit 1, reverting it turns exit 0" "1|0" "$r1|$r2"

# ---------- C: required checks via the gh seam ----------
new_pr c1 0 0; CHK="$WORK/checks-red.json"; mc
expect "C1 a required check is red on head: exit 1" 1 "$RC"
expect "C1 reason required_check_red names the check (count 1)" "required_check_red|lint|1" "$(js 'j.reasons[0].reason+"|"+j.reasons[0].check+"|"+j.reasons.length')"
expect "C1 suites themselves are green (the check alone blocks)" "pass" "$(js 'j.suites.verdict')"
CHK="$WORK/checks-pending.json"; mc
expect "C2 a pending required check blocks (fail closed): exit 1 required_check_pending" "1|required_check_pending" "$RC|$(reasons)"
CHK="$WORK/checks-cancel.json"; mc
expect "C3 a cancelled required check is red: exit 1" "1|required_check_red" "$RC|$(reasons)"
CHK="$WORK/checks-noshape.json"; mc
expect "C4 a check without bucket fails closed: exit 1 required_check_red" "1|required_check_red" "$RC|$(reasons)"
CHK="$WORK/checks-red.json"
OUT="$(cd "$P" && A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C5 gh exit 1 WITH the JSON list (real gh behaviour for a red check) is read, not an error: exit 1 required_check_red" "1|required_check_red" "$RC|$(reasons)"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="no required checks reported on the 'feat' branch" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C6 'no required checks reported': exit 0 (nothing required)" "0|0" "$RC|$(js 'j.required_checks.total')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="no checks reported on the 'feat' branch" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
# Real gh 2.86 text for a branch that never ran any check, even with --required (measured on PRs 1, 2, 3, 5 of this repo).
expect "C6b 'no checks reported' (branch without any CI run): exit 0 (nothing required)" "0|0" "$RC|$(js 'j.required_checks.total')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="HTTP 502: no checks reported (bad gateway)" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C6c stderr that only contains the phrase is a gh failure, not zero checks: exit 2 gh_failed" "2|gh_failed" "$RC|$(js 'j.error')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="no checks reported on the 'feat' branch (truncated)" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C6e text after 'branch' is not gh's line: exit 2 gh_failed" "2|gh_failed" "$RC|$(js 'j.error')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="$(printf "failed to start pager: exec: \"less\": executable file not found in \$PATH\nno checks reported on the 'feat' branch")" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C6d a pager warning on its own line before the message: still exit 0 (nothing required)" "0|0" "$RC|$(js 'j.required_checks.total')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="HTTP 502: no checks reported on the 'feat' branch" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
# Pins the leading ^: this carries gh's WHOLE genuine line, so only the anchor rejects it.
# Without ^ the merge gate would read an HTTP 5xx as "nothing required" (main's behaviour).
expect "C6f the full genuine line behind an HTTP 502 prefix: exit 2 gh_failed (pins the ^ anchor)" "2|gh_failed" "$RC|$(js 'j.error')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="no checks reported on the 'rob's-fix' branch" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
# git accepts an apostrophe in a branch name (verified: git check-ref-format --branch "rob's-fix")
# and gh interpolates it unescaped. A quote-free branch class rejected this genuine message and
# turned a legitimate zero-checks PR into gh_failed. Pins the `.*` branch segment.
expect "C6g apostrophe in the branch name is still the genuine gh line: exit 0 (nothing required)" "0|0" "$RC|$(js 'j.required_checks.total')"
# an ordinary PR (no flag, no hull): green suites, required checks green, a NOT required job red / pending -> refused, exactly that reason
printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"fail","state":"FAILURE"}]\n' > "$WORK/c7-red.json"
printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"pending","state":"IN_PROGRESS"}]\n' > "$WORK/c7-pending.json"
printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"pass","state":"SUCCESS"}]\n' > "$WORK/c7-green.json"
new_pr c7 0 0; CHK="$WORK/checks-green.json"; A1_FX_CHECKS_ALL="$WORK/c7-red.json" mc
expect "C7 ordinary PR, suites + required checks green, a NOT required job red: exit 1, exactly ci_red_hull_pr:fixtures-rest" "1|ci_red_hull_pr:fixtures-rest" "$RC|$(js 'j.reasons.map(r=>r.reason+":"+(r.check||"")).join(",")')"
A1_FX_CHECKS_ALL="$WORK/c7-pending.json" mc
expect "C7b ordinary PR, a NOT required job pending: exit 1, exactly ci_pending_hull_pr:fixtures-rest" "1|ci_pending_hull_pr:fixtures-rest" "$RC|$(js 'j.reasons.map(r=>r.reason+":"+(r.check||"")).join(",")')"
A1_FX_CHECKS_ALL="$WORK/c7-green.json" mc
expect "C7c ordinary PR, all checks green: exit 0, hull_ci is reported without the flag (total 2)" "0|2" "$RC|$(js 'j.hull_ci.total')"
# "no check reported at all" is keyed to the REPO, not to a flag: refused when the head's tree has a pull_request workflow
printf '[]\n' > "$WORK/c10-empty.json"
wf() { # wf <name> <yaml>: commit one workflow file into the PR repo (HEAD:.github/workflows/<name>)
  mkdir -p "$P/.github/workflows"; printf '%b' "$2" > "$P/.github/workflows/$1"; g "$P" add -A; g "$P" commit -q -m "wf $1"
}
new_pr c10 0 0; CHK="$WORK/checks-green.json"; wf ci.yml 'name: ci\non:\n  pull_request:\n    branches: [main]\njobs:\n  t:\n    runs-on: ubuntu-latest\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10 no flag, a pull_request workflow at HEAD, zero checks reported: exit 1, ci_missing_hull_pr" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10b 0 0; CHK="$WORK/checks-green.json"
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10b no flag, NO workflow at HEAD (a repo without CI), zero checks: the old contract, exit 0, no ci_missing" "0|false" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10c 0 0; CHK="$WORK/checks-green.json"; wf cron.yml 'name: cron\non:\n  schedule:\n    - cron: "0 3 * * *"\n  push:\n    branches: [main]\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10c no flag, only schedule/push workflows (no pull_request trigger), zero checks: exit 0" "0|false" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10d 0 0; CHK="$WORK/checks-green.json"; wf ci.yaml 'name: ci\non: [push, pull_request]\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10d inline trigger list with pull_request (.yaml): refused" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10e 0 0; CHK="$WORK/checks-green.json"; wf t.yml 'on:\n  pull_request_target:\n    types: [opened]\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10e pull_request_target counts as a pull_request workflow: refused" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10f 0 0; CHK="$WORK/checks-green.json"; wf ci.yml 'name: ci\non:\n  pull_request:\n'
A1_FX_CHECKS_ALL="$WORK/c7-green.json" mc --no-ci-evidence
expect "C10f the same workflow, checks reported (all green): exit 0, nothing missing" "0|false" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10g 0 0; CHK="$WORK/checks-green.json"; wf r.yml 'name: r\non:\n  pull_request_review:\n    types: [submitted]\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10g pull_request_review is not a pull_request trigger: exit 0" "0|false" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10h 0 0; CHK="$WORK/checks-green.json"; wf c.yml '# on: pull_request\nname: c\non:\n  push:\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10h a comment mentioning pull_request is not a trigger: exit 0" "0|false" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10i 0 0; CHK="$WORK/checks-green.json"; wf s.yml 'name: s\non:\n  - push\n  - pull_request\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10i block-sequence trigger list with pull_request: refused" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
new_pr c10j 0 0; CHK="$WORK/checks-green.json"; wf q.yml 'name: q\n"on": [push, "pull_request"]\n'
A1_FX_CHECKS_ALL="$WORK/c10-empty.json" mc --no-ci-evidence
expect "C10j quoted key and quoted list item: refused" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_missing_hull_pr")')"
OUT="$(cd "$P" && A1_FX_CHECKS_ERR="HTTP 502" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C7 gh failure without a list: exit 2, error gh_failed" "2|gh_failed" "$RC|$(js 'j.error')"
OUT="$(cd "$P" && A1_GH_BIN="$WORK/no-such-gh" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C8 gh binary missing: exit 2, error gh_failed" "2|gh_failed" "$RC|$(js 'j.error')"
CHK="$WORK/checks-green.json"
: > "$A1_FX_GH_LOG"; OUT="$(cd "$P" && A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "C9 no --base: the base branch comes from gh pr view (exit 0, base main)" "0|main" "$RC|$(js 'j.base')"
expect "C9 gh pr view was asked for the base (count 1)" "1" "$(grep -c '^pr view 7 --json baseRefName$' "$A1_FX_GH_LOG" | tr -d ' ')"

dis() { (cd "$P" && node "$TOOLS" disposition "$@" >"$WORK/dis.out" 2>"$WORK/dis.err"); }
# ---------- D: flaky_base frozen (FR-016) ----------
new_pr d1 0 0
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["unit"]}\n' > "$P/.a1/verify.json"; g "$P" commit -q -am "grow flaky_base"; mc
expect "D1 head adds an id to flaky_base: exit 1" 1 "$RC"
# Since the review (SEC-2) verify run --base takes the command set from the base, so a changed .a1/verify.json is itself a reason
# (suite_red_on_head, cause verify_config_changed) next to the frozen-list reason.
expect "D1 reasons: flaky_base_grown plus the verify config change (suite_red_on_head)" "flaky_base_grown,suite_red_on_head" "$(reasons)"
expect "D1 reason flaky_base_grown names the id" "unit" "$(js "j.reasons.find(r=>r.reason==='flaky_base_grown').id")"
expect "D1 the suite reason names verify_config_changed" "true" "$(js "j.reasons.find(r=>r.reason==='suite_red_on_head').causes.includes('verify_config_changed')")"
FPD="$(js 'j.suites.config_changed.fingerprint')"
expect "D1 the report carries the verify-config fingerprint for the disposition" "verify-config:.a1/verify.json:" "$(printf '%s' "$FPD" | cut -c1-30)"
dis add --kind config_change --fingerprint "$FPD" --reason "fixture: config reviewed" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-disp
dis review "$FPD" --verdict upheld --reason "fixture: ok" --by reviewer; g "$P" commit -q -m cfg-review -- .a1/dispositions.json; mc
expect "D4 a reviewed config_change disposition clears the config part only: flaky_base_grown (the frozen list) stays" "1|flaky_base_grown" "$RC|$(reasons)"
new_pr d2 0 0
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["unit"]}\n' > "$P/.a1/verify.json"; g "$P" commit -q -am "list on main"
g "$P" checkout -q main; g "$P" merge -q --ff-only feat; g "$P" checkout -q -b feat2; printf '// x\n' >> "$P/src/app.js"; g "$P" commit -q -am work; mc
expect "D2 flaky_base unchanged since base: exit 0, no reason" "0|0" "$RC|$(js 'j.reasons.length')"
new_pr d3 0 0
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["unit"]}\n' > "$P/.a1/verify.json"
g "$P" commit -q -am "list"; g "$P" checkout -q main; g "$P" merge -q --ff-only feat; g "$P" checkout -q -b feat3
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["unit","other"]}\n' > "$P/.a1/verify.json"; g "$P" commit -q -am "one more"; mc
expect "D3 list grew by one on top of the base list: exit 1, only the new id named by flaky_base_grown" "1|other|flaky_base_grown,suite_red_on_head" "$RC|$(js "j.reasons.find(r=>r.reason==='flaky_base_grown').id")|$(reasons)"

# ---------- E: dispositions (FR-025 merge side) ----------
dis() { (cd "$P" && node "$TOOLS" disposition "$@" >"$WORK/dis.out" 2>"$WORK/dis.err"); }
FIDELITY_ARGS=(--kind fidelity --rule mock-of-subject --file tests/x.test.ts --text 'vi.mock("./x")' --reason "fixture: reviewed" --by fx)
new_pr e1 0 0; dis add "${FIDELITY_ARGS[@]}"; g "$P" add -A; g "$P" commit -q -m disp; mc
FP="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j[0].fingerprint)' "$P/.a1/dispositions.json")"
expect "E1 a pending disposition added on the branch: exit 1" 1 "$RC"
expect "E1 reason disposition_unreviewed names the fingerprint (count 1)" "disposition_unreviewed|$FP|1" "$(js 'j.reasons[0].reason+"|"+j.reasons[0].fingerprint+"|"+j.reasons.length')"
dis review "$FP" --verdict upheld --reason "fixture: upheld" --by reviewer; g "$P" commit -q -m review -- .a1/dispositions.json; mc
expect "E2 after review upheld (committed): exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
dis review "$FP" --verdict overturned --reason "fixture: overturned" --by reviewer; g "$P" commit -q -m overturn -- .a1/dispositions.json; mc
expect "E3 an overturned disposition blocks: exit 1 disposition_overturned (count 1)" "1|disposition_overturned|1" "$RC|$(reasons)|$(js 'j.reasons.length')"
new_pr e4 0 0; dis add "${FIDELITY_ARGS[@]}"; g "$P" add -A; g "$P" commit -q -m disp
printf 'not json' > "$P/.a1/dispositions.json"; g "$P" commit -q -am broken; mc
expect "E4 an unreadable dispositions store is exit 2 (not a silent pass)" 2 "$RC"

# ---------- F: no result cache in merge-check, no nested gate-log line ----------
new_pr f1 0 0; mc; first="$OUT"; mc
expect "F1 second run does not read the cache (merge-check runs with no-cache, SEC review round C)" "off|off" "$(js 'j.suites.cache.head+"|"+j.suites.cache.base')"
expect "F1 first run did not use the cache either" "off|off" "$(printf '%s' "$first" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.suites.cache.head+"|"+j.suites.cache.base)})')"
LOG="$P/.a1/phases/fx-w10/gate-log.jsonl"
expect "F2 two merge-check calls wrote exactly two gate-log lines (count: none for the nested verify run)" 2 "$(wc -l < "$LOG" | tr -d ' ')"
expect "F2 every line is the pr-merge-check gate" "2" "$(grep -c '"gate":"pr-merge-check"' "$LOG" | tr -d ' ')"
expect "F2 no verify-run gate line (count 0)" "0" "$(grep -c 'gate-1-build' "$LOG" | tr -d ' ')"
expect "F3 the merge-check call leaves git status clean (cache and log are git-excluded)" "" "$(g "$P" status --porcelain)"

# ---------- I: head pinning (review SEC-1 / M1) ----------
new_pr i1 0 0; : > "$A1_FX_GH_LOG"; mc
LOCAL_HEAD="$(g "$P" rev-parse HEAD)"
expect "I1 head_sha in the report is the local HEAD the merge must pin (--match-head-commit)" "$LOCAL_HEAD" "$(js 'j.head_sha')"
expect "I1 gh was asked for headRefOid (count 2: the guard read and the re-read after the CI read, also without a flag)" "2" "$(grep -c '^pr view 7 --json headRefOid$' "$A1_FX_GH_LOG" | tr -d ' ')"
OTHER_SHA="$(printf 'a%.0s' $(seq 1 40))"
export A1_FX_HEAD="$OTHER_SHA"; mc; unset A1_FX_HEAD
expect "I2 the PR head differs from local HEAD: exit 1, exactly head_mismatch (local_head_differs)" "1|head_mismatch|local_head_differs|1" "$RC|$(reasons)|$(js 'j.reasons[0].cause')|$(js 'j.reasons.length')"
expect "I2 both shas named so the cause is readable" "$LOCAL_HEAD|$OTHER_SHA" "$(js 'j.reasons[0].local_head+"|"+j.reasons[0].pr_head')"
printf 'module.exports = 3;\n' > "$P/src/app.js"; mc
expect "I3 uncommitted change to a tracked file: exit 1 head_mismatch (dirty_tree)" "1|head_mismatch|dirty_tree" "$RC|$(reasons)|$(js 'j.reasons[0].cause')"
g "$P" checkout -q -- src/app.js; printf 'stray\n' > "$P/stray.txt"; mc
expect "I4 an untracked file counts as dirty: exit 1 head_mismatch, path named" "1|head_mismatch|stray.txt" "$RC|$(reasons)|$(js 'j.reasons[0].paths.join(",")')"
rm -f "$P/stray.txt"; mkdir -p "$P/.a1/verify-cache" "$P/.a1/phases/zz"; printf 'x\n' > "$P/.a1/verify-cache/x.json"; printf '{}\n' > "$P/.a1/phases/zz/gate-log.jsonl"
: > "$P/.git/info/exclude" # a checkout that lost its excludes: the two paths show up as untracked and must still be ignored
expect "I5 premise: without the excludes git status lists both paths (count 2)" "2" "$(g "$P" status --porcelain --untracked-files=all | grep -c -e '\.a1/verify-cache/x\.json' -e 'phases/zz/gate-log\.jsonl')"
mc
expect "I5 the run's own cache and gate-log files do not make the tree dirty: exit 0" "0|0" "$RC|$(js 'j.reasons.length')"
# I7 (review MAJOR): a1-pr-review writes .a1-review/ into the checkout before merge-check; a repo with no exclude line must not call that dirty
new_pr i7 0 0; : > "$P/.git/info/exclude"; mkdir -p "$P/.a1-review"; printf 'findings\n' > "$P/.a1-review/reinhard.md"
expect "I7 premise: without an exclude line git status lists .a1-review/reinhard.md" "1" "$(g "$P" status --porcelain --untracked-files=all | grep -c -e '\.a1-review/reinhard\.md')"
mc
expect "I7 the review output .a1-review/ does not make the tree dirty: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
mkdir -p "$P/.a1-reviewer"; printf 'x\n' > "$P/.a1-reviewer/x.md"
mc
expect "I7b a look-alike dir (.a1-reviewer/) is still dirty: exit 1 head_mismatch" "1|head_mismatch" "$RC|$(reasons)"
# I8 (spec 057 review round 1): the pinned rows file of `review round --findings` is the run's own output; a read-only common .git cannot hold its exclude line
new_pr i8 0 0; : > "$P/.git/info/exclude"; mkdir -p "$P/.a1/phases/pr-1"; printf '{}\n' > "$P/.a1/phases/pr-1/review-rows.jsonl"
expect "I8 premise: without an exclude line git status lists review-rows.jsonl" "1" "$(g "$P" status --porcelain --untracked-files=all | grep -c -e 'phases/pr-1/review-rows\.jsonl')"
mc
expect "I8 the rows file does not make the tree dirty: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
printf '{}\n' > "$P/.a1/phases/pr-1/review-rows.jsonl.bak"
mc
expect "I8b a look-alike file (review-rows.jsonl.bak) is still dirty: exit 1 head_mismatch" "1|head_mismatch" "$RC|$(reasons)"
# I9 (fix merge-guards-rename-origin-hidden, review SEC-R2-1): the own-output allow-list applies to the WHOLE status entry. A rename/copy is
# own output only when target AND origin are; a rename of a tracked file onto an own-output path deletes it from the tree and stays dirty.
I9_ODD_NAME=$'src/a b \xc3\xa9.js'; I9_NL_NAME=$'src/n\nl.js'
i9_repo() { # new_pr plus tracked files: src/b.js, odd names, a tracked own-output gate-log (the legit-rename origin); no exclude lines
  new_pr "$1" 0 0; mkdir -p "$P/.a1/phases/p" "$P/.a1/phases/q" "$P/.a1/phases/r" "$P/.a1/verify-cache" "$P/.a1-review"
  printf 'b\n' > "$P/src/b.js"; printf 'odd\n' > "$P/$I9_ODD_NAME"; printf 'nl\n' > "$P/$I9_NL_NAME"; printf '{}\n' > "$P/.a1/phases/p/gate-log.jsonl"
  g "$P" add -A; g "$P" add -f .a1/phases/p/gate-log.jsonl; g "$P" commit -q -m i9; : > "$P/.git/info/exclude"
}
i9_codes() { g "$P" status --porcelain --untracked-files=all | cut -c1-2 | tr '\n' ','; }
i9_dirty() { js 'j.reasons.filter(r=>r.cause==="dirty_tree").map(r=>r.paths.slice().sort().join("|")).join(";")'; }
i9_has() { js "j.reasons.some(r=>r.cause==='dirty_tree'&&r.paths.some(p=>$1))"; }
i9_repo i9a; mkdir -p "$P/.a1/phases/p"
g "$P" mv src/app.js .a1/phases/p/review-rows.jsonl; g "$P" mv src/b.js .a1/phases/q/gate-log.jsonl; mc
expect "I9a premise: two staged renames (R ,R ,)" "R ,R ," "$(i9_codes)"
expect "I9a minimal input: two renames out of src/ onto own-output paths: exit 1 head_mismatch, origins AND targets named" "1|head_mismatch|.a1/phases/p/review-rows.jsonl|.a1/phases/q/gate-log.jsonl|src/app.js|src/b.js" "$RC|$(reasons)|$(i9_dirty)"
for T in .a1/verify-cache/x.json .a1/phases/r/gate-log.jsonl .a1/phases/r/review-rows.jsonl .a1-review/x.md; do
  i9_repo i9b; g "$P" mv src/b.js "$T"; mc
  expect "I9b rename src/b.js onto own-output target $T: exit 1, origin src/b.js dirty" "1|true" "$RC|$(i9_has 'p==="src/b.js"')"
done
i9_repo i9c; g "$P" mv src/app.js .a1/phases/p/review-rows.jsonl; printf 'more\n' >> "$P/.a1/phases/p/review-rows.jsonl"; mc
expect "I9c premise: rename plus worktree modification (RM)" "RM," "$(i9_codes)"
expect "I9c RM onto an own-output path: exit 1, origin src/app.js dirty" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9d; g "$P" config status.renames copies; cp "$P/src/app.js" "$P/.a1/phases/q/review-rows.jsonl"; printf 'module.exports = 9;\n' > "$P/src/app.js"; g "$P" add -A -f .a1/phases/q/review-rows.jsonl src/app.js; PRE="$(i9_codes)"; mc
expect "I9d premise: the status lists a copy and the modified origin (C ,M ,)" "C ,M ," "$PRE"
expect "I9d copy of a modified file onto an own-output path: exit 1, origin src/app.js dirty" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
expect "I9d the real statusEntries keeps target AND origin of the copy entry" "C |.a1/phases/q/review-rows.jsonl,src/app.js" "$(cd "$P" && node -e 'const G=require(process.argv[1]);const e=G.statusEntries(process.argv[2]).find(x=>x.xy[0]==="C");console.log(e.xy+"|"+e.paths.join(","))' "$REPO_ROOT/_shared/lib/pr-merge-guards.cjs" "$P")"
i9_repo i9e; rm "$P/src/app.js"; printf '{}\n' > "$P/.a1/phases/p/review-rows.jsonl"; PRE="$(i9_codes)"; mc
expect "I9e premise: unstaged delete plus an untracked own-output file ( D,??,)" " D,??," "$PRE"
expect "I9e a tracked file deleted next to an untracked own-output file stays dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9f; g "$P" rm -q src/app.js; printf '{}\n' > "$P/.a1/phases/r/review-rows.jsonl"; PRE="$(i9_codes)"; mc
expect "I9f premise: staged delete plus an untracked own-output file (D ,??,)" "D ,??," "$PRE"
expect "I9f staged delete next to an untracked own-output file stays dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9g; rm "$P/src/app.js"; ln -s src/b.js "$P/src/app.js"; mc
expect "I9g premise: type change ( T,)" " T," "$(i9_codes)"
expect "I9g type change of a tracked file is dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9h; S1="$(g "$P" rev-parse HEAD:src/app.js)"; S3="$(printf 'theirs\n' | g "$P" hash-object -w --stdin)"
printf '0 0000000000000000000000000000000000000000\tsrc/app.js\n100644 %s 1\tsrc/app.js\n100644 %s 2\tsrc/app.js\n100644 %s 3\tsrc/app.js\n' "$S1" "$S1" "$S3" | g "$P" update-index --index-info; mc
expect "I9h premise: unmerged entry (UU,)" "UU," "$(i9_codes)"
expect "I9h an unmerged path is dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9i; g "$P" mv .a1/phases/p/gate-log.jsonl .a1/phases/q/review-rows.jsonl; mc
expect "I9i legit: a rename from one own-output path to another stays clean: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
i9_repo i9j; g "$P" mv .a1/phases/p/gate-log.jsonl src/moved.js; mc
expect "I9j a rename from own output to a non-own path is dirty at the target: exit 1, src/moved.js named" "1|true" "$RC|$(i9_has 'p==="src/moved.js"')"
i9_repo i9k; g "$P" mv "$I9_ODD_NAME" .a1/verify-cache/odd.json; g "$P" mv "$I9_NL_NAME" .a1-review/nl.md; mc
expect "I9k renames out of a name with a space plus non-ASCII and out of a name with a newline: exit 1, both origins named" "1|true|true" "$RC|$(i9_has 'p.startsWith("src/a b ")')|$(i9_has 'p.startsWith("src/n")')"
export A1_FX_HEAD="not-a-sha"; mc; unset A1_FX_HEAD
expect "I6 gh gives no usable headRefOid: exit 2 gh_failed (never a silent pass)" "2|gh_failed" "$RC|$(js 'j.error')"

# ---------- J: dispositions must be committed (review M2) ----------
new_pr j1 0 0; dis add "${FIDELITY_ARGS[@]}"; g "$P" add -A; g "$P" commit -q -m disp
FPJ="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[0].fingerprint)' "$P/.a1/dispositions.json")"
dis review "$FPJ" --verdict upheld --reason "fixture: upheld" --by reviewer; mc
expect "J1 verdict recorded but not committed: exit 1, dispositions_uncommitted (the committed entry is still pending)" "1|disposition_unreviewed,dispositions_uncommitted" "$RC|$(reasons)"
g "$P" commit -q -m review -- .a1/dispositions.json; mc
expect "J2 the same verdict committed: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
dis review "$FPJ" --verdict overturned --reason "fixture: overturned" --by reviewer; g "$P" commit -q -m overturn -- .a1/dispositions.json
dis review "$FPJ" --verdict upheld --reason "fixture: flipped back, not committed" --by reviewer; mc
expect "J3 a working-tree flip from overturned to upheld does not hide the committed overturn: exit 1" "1|disposition_overturned,dispositions_uncommitted" "$RC|$(reasons)"
new_pr j4 0 0; dis add "${FIDELITY_ARGS[@]}"; mc
expect "J4 a dispositions file that was never committed: exit 1 dispositions_uncommitted" "1|dispositions_uncommitted" "$RC|$(reasons)"

# ---------- K: no self-approval (review SEC-3 / m6) ----------
new_pr k1 0 0; dis add "${FIDELITY_ARGS[@]}"; g "$P" add -A; g "$P" commit -q -m disp
FPK="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[0].fingerprint)' "$P/.a1/dispositions.json")"
dis review "$FPK" --verdict upheld --reason "fixture: self" --by fx; g "$P" commit -q -m review -- .a1/dispositions.json; mc
expect "K1 reviewed_by equals the entry's by: exit 1, disposition_self_reviewed names the fingerprint" "1|disposition_self_reviewed|$FPK" "$RC|$(reasons)|$(js 'j.reasons[0].fingerprint')"
dis review "$FPK" --verdict upheld --reason "fixture: case differs" --by FX; g "$P" commit -q -m review2 -- .a1/dispositions.json; mc
expect "K2 the same name in another case is still the author: exit 1 disposition_self_reviewed" "1|disposition_self_reviewed" "$RC|$(reasons)"
dis review "$FPK" --verdict upheld --reason "fixture: nobody named"; g "$P" commit -q -m review3 -- .a1/dispositions.json; mc
expect "K3 a verdict without reviewed_by: exit 1 disposition_self_reviewed" "1|disposition_self_reviewed" "$RC|$(reasons)"
node -e 'const fs=require("fs");const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,"utf8"));j[0].reviewed_by="reviewer";delete j[0].reviewed_at;fs.writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$P/.a1/dispositions.json"; g "$P" commit -q -m review4 -- .a1/dispositions.json; mc
expect "K4 a verdict without reviewed_at (hand-edited): exit 1 disposition_self_reviewed" "1|disposition_self_reviewed" "$RC|$(reasons)"
dis review "$FPK" --verdict upheld --reason "fixture: independent" --by reviewer; g "$P" commit -q -m review5 -- .a1/dispositions.json; mc
expect "K5 an independent reviewer: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
expect "K5 the newly upheld entry is listed in the report (count 1, reviewer named)" "1|$FPK|reviewer" "$(js 'j.upheld_dispositions.length+"|"+j.upheld_dispositions[0].fingerprint+"|"+j.upheld_dispositions[0].reviewed_by')"
new_pr k6 0 0; mc
expect "K6 no disposition on the branch: upheld_dispositions is an empty list (count 0)" "0" "$(js 'j.upheld_dispositions.length')"

# ---------- L: fidelity config change (review SEC-2) ----------
CFG='{"rules":{"skipped-test":"off"}}'
fid_base() { printf '{"rules":{}}\n' > "$1/.a1/fidelity.json"; }
new_pr l1 0 0; printf '%s\n' "$CFG" > "$P/.a1/fidelity.json"; g "$P" add -A; g "$P" commit -q -m "add fidelity config"; mc
expect "L1 .a1/fidelity.json added on the branch: exit 1 fidelity_config_changed" "1|fidelity_config_changed|added" "$RC|$(reasons)|$(js 'j.reasons[0].change')"
FPL="$(js 'j.reasons[0].fingerprint')"
mc --accept-config-change "owner reviewed the rule switch in chat"
expect "L2 --accept-config-change no longer exists (no self-authorizing flag, spec 017 review MINOR-B): exit 2, the flag is refused" "2" "$RC"
mc
expect "L2b without the flag the config change still blocks: exit 1 fidelity_config_changed" "1|fidelity_config_changed" "$RC|$(reasons)"
dis add --kind config_change --fingerprint "$FPL" --reason "fixture: config reviewed" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-disp
dis review "$FPL" --verdict upheld --reason "fixture: ok" --by reviewer; g "$P" commit -q -m cfg-review -- .a1/dispositions.json; mc
expect "L3 an upheld config_change disposition from another reviewer on that exact content: exit 0" "0|0" "$RC|$(js 'j.reasons.length')"
printf '{"rules":{"skipped-test":"off","mock-of-subject":"off"}}\n' > "$P/.a1/fidelity.json"; g "$P" commit -q -am "config changed again"; mc
expect "L4 the config changes again after the review: the old disposition no longer matches, exit 1 fidelity_config_changed with a new fingerprint" "1|fidelity_config_changed|new" "$RC|$(reasons)|$([[ "$(js 'j.reasons[0].fingerprint')" != "$FPL" ]] && echo new || echo same)"
new_pr l5 0 0; printf '%s\n' "$CFG" > "$P/.a1/fidelity.json"; g "$P" add -A; g "$P" commit -q -m cfg; mc; FPL5="$(js 'j.reasons[0].fingerprint')"
dis add --kind config_change --fingerprint "$FPL5" --reason "fixture: self" --by fx; dis review "$FPL5" --verdict upheld --reason "fixture: self" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-self; mc
expect "L5 a config disposition the author reviewed himself clears nothing: exit 1 (fidelity_config_changed + disposition_self_reviewed)" "1|disposition_self_reviewed,fidelity_config_changed" "$RC|$(reasons)"
new_pr l6 0 0; fid_base "$P"; g "$P" add -A; g "$P" commit -q -m cfg; g "$P" checkout -q main; g "$P" merge -q --ff-only feat; g "$P" checkout -q -b feat6; printf '// y\n' >> "$P/src/app.js"; g "$P" commit -q -am work; mc
expect "L6 the config is the same on the base and on head: exit 0, no reason" "0|0" "$RC|$(js 'j.reasons.length')"
new_pr l8 0 0; printf '%s\n' "$CFG" > "$P/.a1/fidelity.json"; g "$P" add -A; g "$P" commit -q -m cfg; mc; FPL8="$(js 'j.reasons[0].fingerprint')"
dis add --kind config_change --fingerprint "$FPL8" --reason "fixture: pending only" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-pending; mc
expect "L8 a pending (unreviewed) config disposition clears nothing: exit 1 (fidelity_config_changed + disposition_unreviewed)" "1|disposition_unreviewed,fidelity_config_changed" "$RC|$(reasons)"
BASE_HOOK=fid_base new_pr l7 0 0; g "$P" rm -q .a1/fidelity.json; g "$P" commit -q -m "drop config"; mc
expect "L7 the config is deleted on the branch: exit 1 fidelity_config_changed (removed)" "1|fidelity_config_changed|removed" "$RC|$(reasons)|$(js 'j.reasons[0].change')"

# ---------- M: gh binary provenance (review SEC-4) ----------
new_pr m4 0 0; mc
expect "M1b A1_GH_BIN override: stderr names the binary" "1" "$(printf '%s\n' "$ERR" | grep -c "^pr merge-check: gh from A1_GH_BIN=$WORK/bin/gh$" | tr -d ' ')"
expect "M1b the report says gh_bin override" "override" "$(js 'j.gh_bin')"
OUT="$(cd "$P" && PATH="$WORK/bin:$PATH" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"
expect "M2 default gh from PATH: gh_bin default, no A1_GH_BIN line on stderr (count 0)" "0|default|0" "$RC|$(js 'j.gh_bin')|$(printf '%s\n' "$ERR" | grep -c 'A1_GH_BIN' | tr -d ' ')"

# ---------- N: forged verify cache (review MAJOR, Samuel): merge-check never trusts the head cache ----------
# Needs verify run --no-cache (C1); runVerify({noCache:true}) ignores the cache file and runs the suites.
new_pr n0 0 0; (cd "$P" && node "$TOOLS" verify run --project "$P" --phase fx-w10 >/dev/null 2>&1)
GREEN_CACHE="$(ls "$P"/.a1/verify-cache/*.json | head -1)"
new_pr n1 0 1; mc
expect "N6 premise: suite red on head: exit 1 suite_red_on_head" "1|suite_red_on_head" "$RC|$(reasons)"
RED_HEAD="$(g "$P" rev-parse HEAD)"; CHASH="$(basename "$GREEN_CACHE" .json)"; CHASH="${CHASH#*-}"; mkdir -p "$P/.a1/verify-cache"
node -e 'const fs=require("fs");const g=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));g.sha=process.argv[2];fs.writeFileSync(process.argv[3],JSON.stringify(g))' "$GREEN_CACHE" "$RED_HEAD" "$P/.a1/verify-cache/$RED_HEAD-$CHASH.json"
(cd "$P" && node "$TOOLS" verify run --project "$P" --phase fx-w10 >/dev/null 2>&1); VRC=$?
expect "N6 premise: a plain verify run (cache on) trusts the forged cache and passes the red head: exit 0" "0" "$VRC"
mc
expect "N6 forged head cache (green results planted for the red head sha): exit 1, the suite is run again" "1|suite_red_on_head" "$RC|$(reasons)"

# ---------- G: hostile and usage inputs ----------
new_pr h1 0 0
for bad_args in "--pr 0" "--pr 7;touch-pwned" "--pr -3" "--pr 99999999999" "" "--pr 7 extra" "--pr 7 --bug ../x" "--pr 7 --bug a/b" "--pr 7 --bug .hidden" "--pr 7 --slug ../x" "--pr 7 --base --upload-pack=x" "--pr 7 --base no-such-ref" "--pr 7 --bug"; do
  OUT="$(cd "$P" && A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check ${bad_args:+$bad_args} --phase fx-w10 2>"$WORK/err")"; RC=$?
  expect "G hostile/usage '${bad_args:-<none>}': exit 2 and a named error" "2|1" "$RC|$(js 'j.ok===false&&typeof j.error==="string"&&j.error.length>0?1:0' 2>/dev/null || echo 0)"
done
expect "G no stray file from the hostile --pr value" "" "$(ls "$P" | grep -c 'pwned' | sed 's/^0$//')"
OUT="$(cd "$WORK" && A1_GH_BIN="$WORK/bin/gh" node "$TOOLS" pr merge-check --pr 7 --base main --project "$WORK/bin" --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "G a --project that is not a git repository: exit 2" 2 "$RC"

# ---------- H: product validate --spec-status --require-vault (FR-034) ----------
roadmap() { # roadmap <file> <feature-status>
  local st="$2" stage="null" fin="null" start="null"
  if [[ "$st" == "done" ]]; then stage="done"; fin="2026-09-13"; start="2026-09-13"; fi
  mkdir -p "$(dirname "$1")"
  cat > "$1" <<EOF
---
schema_version: 1
type: roadmap
project: a1-specforge
title: "demo - Roadmap"
status: active
updated: 2026-10-21
source: "w10 fixture"
milestones:
  - id: continuous
    title: "Continuous"
    status: in-progress
    target: null
features:
  - id: 005-vault-first-artifacts
    milestone: continuous
    title: "Vault-first artifacts"
    status: $st
    stage: $stage
    depends_on: []
    started: $start
    finished: $fin
    spec_path: project/a1-specforge/spec/005-vault-first-artifacts.md
    plan_path: null
next: null
---

# demo - Roadmap

## Changelog

- **2026-10-21** - feature '005-vault-first-artifacts' added - w10 fixture
EOF
}
SV="$WORK/spec-vault"; mkdir -p "$SV/project/a1-specforge/spec"; cp "$REAL_SPEC" "$SV/project/a1-specforge/spec/005-vault-first-artifacts.md"
SPEC_ST="$(sed -n 's/^status: //p' "$REAL_SPEC" | head -1)"
expect "H0 the real spec copy is status done (fixture premise)" "done" "$SPEC_ST"
pv() { OUT="$(cd "$P" && "$@" node "$TOOLS" product validate --spec-status --require-vault --phase fx-w10 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
new_pr p1 0 0; roadmap "$P/docs/product/ROADMAP.md" planned
pv env A1_VAULT_ROOT="$SV"
expect "H1 vault set, spec done vs roadmap planned: exit 1 (drift)" 1 "$RC"
expect "H1 one violation (count) and the reconciling command is named" "1|product stage --by 005-vault-first-artifacts --set done" "$(js 'j.spec_status.violations.length+"|"+j.spec_status.violations[0].reconcile')"
pv env -u A1_VAULT_ROOT
expect "H2 A1_VAULT_ROOT unset: exit 2 (fail closed, no degrade to --ci)" 2 "$RC"
expect "H2 error vault_required on stdout, message on stderr" "vault_required|1" "$(js 'j.error')|$(printf '%s' "$ERR" | grep -c 'A1_VAULT_ROOT')"
expect "H2 no repo-local .a1/learnings created by the refused run" "0" "$(ls -d "$P/.a1/learnings" 2>/dev/null | wc -l | tr -d ' ')"
pv env A1_VAULT_ROOT="$WORK/no-such-vault"
expect "H3 A1_VAULT_ROOT points to a missing directory: exit 2" "2|vault_required" "$RC|$(js 'j.error')"
pv env A1_VAULT_ROOT="$WORK/bin/gh"
expect "H3b A1_VAULT_ROOT points to a file: exit 2" "2" "$RC"
pv env A1_VAULT_ROOT=""
expect "H3c A1_VAULT_ROOT empty string: exit 2" "2" "$RC"
roadmap "$P/docs/product/ROADMAP.md" done
pv env A1_VAULT_ROOT="$SV"
expect "H4 spec done and roadmap done agree: exit 0, no violation (count 0)" "0|0" "$RC|$(js 'j.spec_status.violations.length')"
OUT="$(cd "$P" && A1_VAULT_ROOT="$SV" node "$TOOLS" product validate --spec-status --require-vault --ci --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "H5 --require-vault with --ci excludes each other: exit 2" 2 "$RC"
OUT="$(cd "$P" && A1_VAULT_ROOT="$SV" node "$TOOLS" product validate --require-vault --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "H6 --require-vault alone implies --spec-status (section present, exit 0)" "0|object" "$RC|$(js 'typeof j.spec_status')"
roadmap "$P/docs/product/ROADMAP.md" planned
OUT="$(cd "$P" && A1_VAULT_ROOT="$SV" node "$TOOLS" product validate --require-vault --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "H7 --require-vault alone on drift: exit 1" 1 "$RC"
OUT="$(cd "$P" && env -u A1_VAULT_ROOT node "$TOOLS" product validate --spec-status --ci --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "H8 control: --ci without a vault is unchanged (exit 0 with spec_path set)" 0 "$RC"

# ---------- J: spec 017 review round D (suite_removed surfaces; flaky_base read from HEAD, not the working tree) ----------
# Measured red 2026-10-21 (HEAD code before the fix, this suite overlaid): J1, J1b (no each from trees / no suite_removed), J2 (flakyBaseReasons read the working tree)
BASE_HOOK=jhook
jhook() { mkdir -p "$1/t/a" "$1/t/b"; printf 'exit 0\n' > "$1/t/a/run.sh"; printf 'exit 1\n' > "$1/t/b/run.sh"; printf '{"each":"t/*/run.sh","argv_prefix":["bash"]}\n' > "$1/.a1/verify.json"; }
new_pr j1 0 0; g "$P" rm -q t/b/run.sh; g "$P" commit -q -m "drop the red suite"; mc
BASE_HOOK=
expect "J1 the branch deletes the red each-suite: exit 1, suite_red_on_head with cause suite_removed" "1|suite_red_on_head|true" "$RC|$(reasons)|$(js "j.reasons[0].causes.includes('suite_removed')")"
expect "J1b the report carries the removed ids and the fingerprint to disposition" "t/b/run.sh|verify-config:.a1/verify.json:" "$(js 'j.suites.suite_removed.ids.join()')|$(js 'j.suites.suite_removed.fingerprint' | cut -c1-30)"
new_pr j2 0 0
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["unit"]}\n' > "$P/.a1/verify.json"
mc
expect "J2 an uncommitted flaky_base edit in the working tree is not read as the head's list (no flaky_base_grown)" "false" "$(js "j.reasons.some(r=>r.reason==='flaky_base_grown')")"

# ---------- CE: CI-evidence shortcut (.a1/verify.json ci_evidence) ----------
# Cases through the CLI use the gh STUB FIRST ON PATH (A1_GH_BIN unset): an A1_GH_BIN override never takes the shortcut (CE20), so the
# override seam cannot prove it. The decision itself is also driven in node on the real exported decide() with real temp git repos (CE30+).
# The suite command appends to $MARK: a marker line proves the local run happened, no marker proves it was skipped.
# Measured red 2026-11-12: first round against the code before pr-ci-evidence.cjs (K cases); fix round against the first-round code (CE cases:
# workflow/event/link filter, unlisted jobs, pending-missing, gh_override, base tip, head_moved, skipping), see the wave report.
MARK="$WORK/ran-marker"
printf '%s\n' 'const[,, out, ...specs]=process.argv;' 'const l=specs.map(s=>{const[name,bucket,kind]=s.split(":");const ci=kind!=="status";' 'return{name,bucket,state:"X",workflow:kind==="other"?"lint":ci?"test":"",event:kind==="push"?"push":ci?"pull_request":"",link:ci?"https://github.com/o/r/actions/runs/1/job/2":"https://github.com/o/r/runs/3"}});' 'require("fs").writeFileSync(out,JSON.stringify(l));' > "$WORK/mkchk.js"
chk() { local f="$1"; shift; node "$WORK/mkchk.js" "$f" "$@"; }
chk "$WORK/ci-green.json" checks:pass fx:pass
chk "$WORK/ci-extra-ok.json" checks:pass fx:pass unlisted:pass
chk "$WORK/ci-red.json" checks:pass fx:fail
chk "$WORK/ci-cancel.json" checks:pass fx:cancel
chk "$WORK/ci-skip.json" checks:pass fx:skipping
chk "$WORK/ci-pending.json" checks:pass fx:pending
chk "$WORK/ci-unlisted-red.json" checks:pass fx:pass unlisted:fail
chk "$WORK/ci-unlisted-pend.json" checks:pass fx:pass unlisted:pending
chk "$WORK/ci-unlisted-skip.json" checks:pass fx:pass unlisted:skipping
chk "$WORK/ci-missing.json" checks:pass
chk "$WORK/ci-missing-pend.json" checks:pass other-job:pending
chk "$WORK/ci-dup.json" checks:pass fx:pass fx:pass
chk "$WORK/ci-status-only.json" checks:pass:status fx:pass:status
chk "$WORK/ci-wrongev.json" checks:pass:push fx:pass:push
chk "$WORK/ci-otherwf.json" checks:pass:other fx:pass:other
chk "$WORK/ci-mixed.json" checks:pass fx:pass fx:fail:status
: > "$WORK/gh-empty.json"
CIEV='{"workflow":"test","checks":["checks","fx"],"unchanged":[".github/","guard.txt"]}'
cihook() { # $1 = project; CIEV = the ci_evidence value ("" = key absent)
  mkdir -p "$1/.github/workflows"; echo wf > "$1/.github/workflows/ci.yml"; echo g > "$1/guard.txt"
  local extra=''; [[ -n "$CIEV" ]] && extra=",\"ci_evidence\":$CIEV"
  printf '{"commands":[{"id":"unit","argv":["bash","-c","echo ran >> %s; exit 0"]}]%s}\n' "$MARK" "$extra" > "$1/.a1/verify.json"
}
ci_pr() { BASE_HOOK=cihook new_pr "$1" 0 0; BASE_HOOK=; }
ran() { if [[ -s "$MARK" ]]; then echo yes; else echo no; fi; }
# mcp: the check with the stub first on PATH and no override
mcp() {
  OUT="$(cd "$P" && env -u A1_GH_BIN PATH="$WORK/bin:$PATH" A1_FX_CHECKS="${CHK:-$WORK/checks-green.json}" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 "$@" 2>"$WORK/err")"; RC=$?
  ERR="$(cat "$WORK/err")"
}
ce() { : > "$MARK"; CHK="$1" mcp "${@:2}"; }
why() { js 'j.ci_evidence.why'; }
reasonlist() { js "j.reasons.filter(r=>r.reason==='$1').map(r=>r.check).join()"; }

ci_pr ce1
ce "$WORK/ci-green.json"
expect "CE1 CI green on the configured checks: exit 0, verdict ci_evidence, suites did not run" "0|ci_evidence|no|true|ok" "$RC|$(js 'j.suites.verdict')|$(ran)|$(js 'j.ci_evidence.used')|$(why)"
expect "CE1b head_sha is the PR head, both checks reported pass (count)" "$(git -C "$P" rev-parse HEAD)|2" "$(js 'j.head_sha')|$(js 'j.ci_evidence.checks.filter(c=>c.bucket==="pass").length')"
ce "$WORK/ci-extra-ok.json"
expect "CE1c an unlisted but passing job of the workflow does not hurt" "0|no" "$RC|$(ran)"
ce "$WORK/ci-red.json"
expect "CE2 configured check red: exit 1 ci_check_red for fx (the stub also lists it as required), no local run" "1|ci_check_red,required_check_red|fx|no" "$RC|$(reasons)|$(reasonlist ci_check_red)|$(ran)"
ce "$WORK/ci-cancel.json"
expect "CE2b configured check cancelled: ci_check_red, no local run" "1|fx|no" "$RC|$(reasonlist ci_check_red)|$(ran)"
ce "$WORK/ci-skip.json"
expect "CE2c configured check skipped: ci_check_red (a skipped job is no proof), no local run" "1|fx|no" "$RC|$(reasonlist ci_check_red)|$(ran)"
ce "$WORK/ci-pending.json"
expect "CE3 configured check pending: exit 1 ci_check_pending, no local run" "1|fx|no" "$RC|$(reasonlist ci_check_pending)|$(ran)"
ce "$WORK/ci-unlisted-red.json"
expect "CE4 SEC-2 an UNLISTED red job of the workflow: ci_check_red for it, no local run" "1|unlisted|no" "$RC|$(reasonlist ci_check_red)|$(ran)"
ce "$WORK/ci-unlisted-pend.json"
expect "CE4b an UNLISTED pending job of the workflow: ci_check_pending, no local run" "1|unlisted|no" "$RC|$(reasonlist ci_check_pending)|$(ran)"
ce "$WORK/ci-unlisted-skip.json"
expect "CE4c an unlisted skipped job: no shortcut, local run (workflow_entry_not_pass)" "yes|workflow_entry_not_pass" "$(ran)|$(why)"
ce "$WORK/ci-missing-pend.json"
expect "CE5 SEC-2 configured name absent while the workflow still has a pending job: ci_check_pending for it, no local run" "1|fx|no" "$RC|$(reasonlist ci_check_pending | tr ',' '\n' | grep -x fx)|$(ran)"
ce "$WORK/ci-missing.json"
expect "CE5b configured name absent, nothing pending: local run, check_missing" "0|yes|false|check_missing" "$RC|$(ran)|$(js 'j.ci_evidence.used')|$(why)"
ce "$WORK/ci-dup.json"
expect "CE5c configured check duplicated: local run" "yes|check_missing" "$(ran)|$(why)"
ce "$WORK/ci-status-only.json"
expect "CE6 SEC-1 only commit statuses (workflow empty) carry the four names: no shortcut, local run" "yes|check_missing" "$(ran)|$(why)"
ce "$WORK/ci-wrongev.json"
expect "CE6b entries of the workflow but event push (not pull_request): no shortcut" "yes|check_missing" "$(ran)|$(why)"
ce "$WORK/ci-otherwf.json"
expect "CE6c entries of another workflow: no shortcut" "yes|check_missing" "$(ran)|$(why)"
ce "$WORK/ci-mixed.json"
expect "CE6d a red commit status with a configured name next to a real passing run is ignored by the shortcut: shortcut taken (the stub lists it as required, so exit 1 stays with required_check_red)" "no|ok|required_check_red" "$(ran)|$(why)|$(reasons)"
: > "$MARK"; CHK="$WORK/gh-empty.json" A1_FX_CHECKS_ERR="no checks reported on the 'feat' branch" A1_FX_CHECKS_RC=1 mcp
expect "CE7 gh reports no checks at all: local run" "yes|check_missing" "$(ran)|$(why)"
ci_pr ce8; echo changed > "$P/guard.txt"; g "$P" commit -q -am "touch guard"; ce "$WORK/ci-green.json"
expect "CE8 protected path changed on the branch: local run" "yes|protected_path_changed|pass" "$(ran)|$(why)|$(js 'j.suites.verdict')"
ci_pr ce8b; echo changed >> "$P/.github/workflows/ci.yml"; g "$P" commit -q -am "touch workflow"; ce "$WORK/ci-green.json"
expect "CE8b protected directory prefix (.github/) changed: local run" "yes|protected_path_changed" "$(ran)|$(why)"
ci_pr ce9; sed -i.bak 's/"unit"/"unit2"/' "$P/.a1/verify.json"; rm -f "$P/.a1/verify.json.bak"; g "$P" commit -q -am "edit verify.json"; ce "$WORK/ci-green.json"
expect "CE9 verify.json changed on the branch (ci_evidence itself equal): no shortcut, the local run happened" "false|verify_config_changed|1|yes" "$(js 'j.ci_evidence.used')|$(why)|$RC|$(ran)"
ci_pr ce10; ce "$WORK/ci-green.json" --no-ci-evidence
expect "CE10 --no-ci-evidence forces the local run" "0|yes|disabled_by_flag" "$RC|$(ran)|$(why)"
CIEV='' ci_pr ce11; ce "$WORK/ci-green.json"
expect "CE11 no ci_evidence key: local run, not_configured" "0|yes|not_configured|pass" "$RC|$(ran)|$(why)|$(js 'j.suites.verdict')"
for bad in '[]' '"x"' 'null' '{"workflow":"test","checks":[]}' '{"workflow":"test","checks":[""]}' '{"workflow":"test","checks":[1]}' '{"checks":["a"]}' '{"workflow":"","checks":["a"]}' '{"workflow":1,"checks":["a"]}' '{"workflow":"t","checks":["a"],"unchanged":"x"}' '{"workflow":"t","checks":["a"],"unchanged":["../x"]}' '{"workflow":"t","checks":["a"],"unchanged":["/etc"]}' '{"workflow":"t","checks":["a"],"extra":1}' '{"workflow":"t","unchanged":[]}'; do
  CIEV="$bad" ci_pr ceb; ce "$WORK/ci-green.json"
  expect "CE12 invalid ci_evidence $bad: exit 2 bad_config, no local run" "2|bad_config|no" "$RC|$(js 'j.error')|$(ran)"
done
# SEC-3: a gh override binary never yields the shortcut, even when everything is green
ci_pr ce20; : > "$MARK"; CHK="$WORK/ci-green.json" mc
expect "CE20 A1_GH_BIN override + green stub: exit 0 through the LOCAL run, gh_override" "0|yes|gh_override|override" "$RC|$(ran)|$(why)|$(js 'j.gh_bin')"
# SEC-5: the base tip must carry the same ci_evidence
CIEV='' ci_pr ce21; sed -i.bak 's/}$/,"ci_evidence":{"workflow":"test","checks":["checks","fx"]}}/' "$P/.a1/verify.json"; rm -f "$P/.a1/verify.json.bak"; g "$P" commit -q -am "opt in on the branch"; ce "$WORK/ci-green.json"
expect "CE21 SEC-5 base tip has no ci_evidence (the PR opts itself in): no shortcut, local run" "yes|base_not_configured" "$(ran)|$(why)"
ci_pr ce22; sed -i.bak 's/"checks","fx"/"checks"/' "$P/.a1/verify.json"; rm -f "$P/.a1/verify.json.bak"; g "$P" commit -q -am "weaken checks"; ce "$WORK/ci-green.json"
expect "CE22 SEC-5 branch weakens the check list: no shortcut, local run" "yes|base_config_differs" "$(ran)|$(why)"
nocfg() { rm -f "$1/.a1/verify.json"; }
BASE_HOOK=nocfg new_pr ce23 0 0; BASE_HOOK=
printf '{"commands":[{"id":"unit","argv":["bash","-c","echo ran >> %s; exit 0"]}],"ci_evidence":%s}\n' "$MARK" "$CIEV" > "$P/.a1/verify.json"; g "$P" add -A; g "$P" commit -q -m "config appears on the branch"
ce "$WORK/ci-green.json"
expect "CE23 SEC-5 base tip without verify.json: no shortcut, local run, exit 1 (config added)" "1|false|base_not_configured|yes" "$RC|$(js 'j.ci_evidence.used' 2>&1 | tail -n 1)|$(why 2>&1 | tail -n 1)|$(ran)"
# SEC-6: the PR head moved between the guard read and the check read
ci_pr ce24; : > "$WORK/headcnt"; : > "$MARK"
OUT="$(cd "$P" && env -u A1_GH_BIN PATH="$WORK/bin:$PATH" A1_FX_HEADCNT="$WORK/headcnt" A1_FX_HEAD2="$(printf '%040d' 1)" A1_FX_CHECKS="$WORK/ci-green.json" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 2>"$WORK/err")"; RC=$?
expect "CE24 SEC-6 headRefOid differs on the second read: exit 1 head_moved, no local run" "1|head_moved|no" "$RC|$(reasons)|$(ran)"

# R-2: the forced local run never parses ci_evidence
CIEV='{"workflow":"test","checks":[],"bogus":1}' ci_pr ce13; ce "$WORK/ci-green.json" --no-ci-evidence
expect "CE13 R-2 malformed ci_evidence at HEAD and base + --no-ci-evidence: local run, no exit 2" "0|yes|disabled_by_flag" "$RC|$(ran)|$(why)"
# R-4: pathspec magic in unchanged
for bad in '":(exclude)x"' '":/"'; do
  CIEV="{\"workflow\":\"t\",\"checks\":[\"a\"],\"unchanged\":[$bad]}" ci_pr ce14; ce "$WORK/ci-green.json"
  expect "CE14 R-4 unchanged $bad (pathspec magic): exit 2 bad_config, no local run" "2|bad_config|no" "$RC|$(js 'j.error')|$(ran)"
done
# R-1: counting reporters exist only in verify run
cihook_rep() { # a real node --test command with the counting reporter node-test; the test file only leaves the marker
  cihook "$1"; printf 'require("fs").appendFileSync(%s, "ran\\n");\n' "\"$MARK\"" > "$1/mt.test.js"
  printf '{"commands":[{"id":"unit","reporter":"node-test","argv":["node","--test","mt.test.js"]}],"ci_evidence":%s}\n' "$CIEV" > "$1/.a1/verify.json"
}
BASE_HOOK=cihook_rep new_pr ce15 0 0; BASE_HOOK=
ce "$WORK/ci-green.json"
expect "CE15 plan with a counting reporter + CI all green: no shortcut, the local run happens" "yes|counting_reporter|false" "$(ran)|$(why)|$(js 'j.ci_evidence.used')"
ci_pr ce15b; sed -i.bak 's/"argv":\["bash","-c"/"reporter":"none","argv":["bash","-c"/' "$P/.a1/verify.json"; rm -f "$P/.a1/verify.json.bak"
git -C "$P" checkout -q main; sed -i.bak 's/"argv":\["bash","-c"/"reporter":"none","argv":["bash","-c"/' "$P/.a1/verify.json"; rm -f "$P/.a1/verify.json.bak"; g "$P" commit -q -am "reporter none on base"; g "$P" checkout -q feat; g "$P" reset -q --hard main
ce "$WORK/ci-green.json"
expect "CE15b plan with reporter none: shortcut taken" "no|ok" "$(ran)|$(why)"
# R-5a: the full list comes from the non-required call
: > "$MARK"; ci_pr ce16; CHK="$WORK/ci-green.json" A1_FX_REQUIRED_NONE=1 mcp
expect "CE16 R-5a no required checks at all, the full list is green: shortcut taken, exit 0" "0|no|ok" "$RC|$(ran)|$(why)"
# R-5d: gh fails on the non-required call
: > "$MARK"; CHK="$WORK/ci-green.json" A1_FX_ALL_FAIL=1 mcp
expect "CE17 R-5d gh fails (HTTP 502) on the full-list call: exit 2 gh_failed, never 0" "2|gh_failed|no" "$RC|$(js 'j.error')|$(ran)"

# ---------- CE30+: the decision driven in node on the real exported decide() and parseCiEvidence() ----------
printf '%s\n' 'const CE=require(process.argv[2]+"/_shared/lib/pr-ci-evidence.cjs");const{execFileSync}=require("child_process");' \
 'const [,,,proj,expr]=process.argv;const base=execFileSync("git",["-C",proj,"rev-parse","main"],{encoding:"utf8"}).trim();' \
 'const t=eval("("+expr+")");const raw=t.raw;const ev=CE.parseCiEvidence({ci_evidence:raw});' \
 'const mk=(n,b,x)=>({name:n,bucket:b,state:"X",workflow:"test",event:"pull_request",link:"https://github.com/o/r/actions/runs/1",...(x||{})});' \
 'let listed=0;const r=CE.decide({project:proj,baseSha:base,evidence:ev,rawEvidence:raw,baseEvidence:"base" in t?t.base:raw,baseUnreadable:!!t.unreadable,disabled:!!t.disabled,override:!!t.override,hasCountingReporter:()=>!!t.counting,listChecks:()=>{listed++;return t.list(mk)}});' \
 'console.log(JSON.stringify({used:r.used,why:r.why,reasons:r.reasons.map(x=>x.reason+":"+x.check),listed}))' > "$WORK/dec.js"
LIBROOT="$(cd "$(dirname "$TOOLS")/.." && pwd)"
dec() { node "$WORK/dec.js" "$LIBROOT" "$P" "$1" 2>&1; }
decwhy() { dec "$1" | sed 's/.*"why":"\([a-z_]*\)".*/\1/'; }
ci_pr cd; RAW='{workflow:"test",checks:["a","b"],unchanged:["guard.txt"]}'
expect "CE30 decide: all pass -> used, no reasons" '{"used":true,"why":"ok","reasons":[],"listed":1}' "$(dec "{raw:$RAW,list:m=>[m('a','pass'),m('b','pass')]}")"
expect "CE31 decide: override -> no shortcut and gh never asked" '{"used":false,"why":"gh_override","reasons":[],"listed":0}' "$(dec "{raw:$RAW,override:true,list:m=>[m('a','pass'),m('b','pass')]}")"
expect "CE32 decide: disabled -> no shortcut and gh never asked" '{"used":false,"why":"disabled_by_flag","reasons":[],"listed":0}' "$(dec "{raw:$RAW,disabled:true,list:m=>[]}")"
expect "CE33 decide: base without the key -> base_not_configured, gh never asked" '{"used":false,"why":"base_not_configured","reasons":[],"listed":0}' "$(dec "{raw:$RAW,base:undefined,list:m=>[]}")"
expect "CE34 decide: unreadable base config -> base_not_configured" "base_not_configured" "$(decwhy "{raw:$RAW,unreadable:true,list:m=>[]}")"
expect "CE35 decide: base differs (deep-equal fails) -> base_config_differs" "base_config_differs" "$(decwhy "{raw:$RAW,base:{workflow:'test',checks:['a'],unchanged:['guard.txt']},list:m=>[]}")"
expect "CE36 decide: base key order differs but equal content -> still used" "ok" "$(decwhy "{raw:$RAW,base:{unchanged:['guard.txt'],checks:['a','b'],workflow:'test'},list:m=>[m('a','pass'),m('b','pass')]}")"
expect "CE37 decide: a non-github.com link is not counted (b would be the only missing one)" "check_missing" "$(decwhy "{raw:$RAW,list:m=>[m('a','pass'),m('b','pass',{link:'https://evil.example/actions/runs/1'})]}")"
expect "CE37c decide: event push is not counted" "check_missing" "$(decwhy "{raw:$RAW,list:m=>[m('a','pass'),m('b','pass',{event:'push'})]}")"
expect "CE37d decide: another workflow is not counted" "check_missing" "$(decwhy "{raw:$RAW,list:m=>[m('a','pass'),m('b','pass',{workflow:'lint'})]}")"
expect "CE37b link without /actions/runs/ is not counted" "check_missing" "$(decwhy "{raw:$RAW,list:m=>[m('a','pass'),m('b','pass',{link:'https://github.com/o/r/runs/3'})]}")"
expect "CE38 decide: listed skipping -> ci_check_red" '"reasons":["ci_check_red:b"]' "$(dec "{raw:$RAW,list:m=>[m('a','pass'),m('b','skipping')]}" | sed 's/.*\("reasons":[^]]*]\).*/\1/')"
RAWF='{workflow:"test",checks:["a","b"],unchanged:["guard.txt"],full_only:["f"]}'
expect "CE38b decide: a skipped full_only job is neutral -> used" '{"used":true,"why":"ok","reasons":[],"listed":1}' "$(dec "{raw:$RAWF,list:m=>[m('a','pass'),m('b','pass'),m('f','skipping')]}")"
expect "CE38c decide: a skipped job NOT in full_only still means local run" "workflow_entry_not_pass" "$(decwhy "{raw:$RAWF,list:m=>[m('a','pass'),m('b','pass'),m('g','skipping')]}")"
expect "CE38d decide: a red full_only job is still red" '"reasons":["ci_check_red:f"]' "$(dec "{raw:$RAWF,list:m=>[m('a','pass'),m('b','pass'),m('f','fail')]}" | sed 's/.*\("reasons":[^]]*]\).*/\1/')"
expect "CE38e decide: a skipped checks job stays red next to a skipped full_only job" '"reasons":["ci_check_red:b"]' "$(dec "{raw:$RAWF,list:m=>[m('a','pass'),m('b','skipping'),m('f','skipping')]}" | sed 's/.*\("reasons":[^]]*]\).*/\1/')"
echo changed > "$P/guard.txt"; g "$P" commit -q -am g
expect "CE39 decide: guarded path changed -> protected_path_changed, gh never asked" "protected_path_changed|0" "$(decwhy "{raw:$RAW,list:m=>[]}")|$(dec "{raw:$RAW,list:m=>[]}" | sed 's/.*"listed":\([0-9]*\).*/\1/')"
expect "CE41 decide: counting reporter in the plan -> counting_reporter, gh never asked" '{"used":false,"why":"counting_reporter","reasons":[],"listed":0}' "$(dec "{raw:{workflow:'test',checks:['a','b']},counting:true,list:m=>[m('a','pass'),m('b','pass')]}")"
expect "CE42 R-4 pathsChanged is literal: a glob and pathspec magic do not match the changed guard.txt, the exact name does" "false|false|true" "$(node -e 'const CE=require(process.argv[1]+"/_shared/lib/pr-ci-evidence.cjs");const b=require("child_process").execFileSync("git",["-C",process.argv[2],"rev-parse","main"],{encoding:"utf8"}).trim();console.log([["gua*.txt"],[":(top)guard.txt"],["guard.txt"]].map(p=>CE.pathsChanged(process.argv[2],b,p)).join("|"))' "$LIBROOT" "$P")"
expect "CE40b parseCiEvidence: full_only must be an array" "bad_config" "$(node -e 'const CE=require(process.argv[1]+"/_shared/lib/pr-ci-evidence.cjs");try{CE.parseCiEvidence({ci_evidence:{workflow:"t",checks:["a"],full_only:"f"}})}catch(e){console.log(e.reason||e.code)}' "$LIBROOT")"
expect "CE40c parseCiEvidence: full_only must not repeat a checks name" "bad_config" "$(node -e 'const CE=require(process.argv[1]+"/_shared/lib/pr-ci-evidence.cjs");try{CE.parseCiEvidence({ci_evidence:{workflow:"t",checks:["a"],full_only:["a"]}})}catch(e){console.log(e.reason||e.code)}' "$LIBROOT")"
expect "CE40 parseCiEvidence: workflow is required" "bad_config" "$(node -e 'const CE=require(process.argv[1]+"/_shared/lib/pr-ci-evidence.cjs");try{CE.parseCiEvidence({ci_evidence:{checks:["a"]}})}catch(e){console.log(e.reason||e.code)}' "$LIBROOT")"

# ---------- CEW: ci_evidence_why in the gate-log record (spec 027 FR-004, Task 3.1) ----------
# RED-proof: remove the setRecordExtra line in cmdPrMergeCheck -> CEW1 and CEW2 red.
cew_last() { tail -n 1 "$P/.a1/phases/fx-w10/gate-log.jsonl" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
new_pr cew1 0 0; mc --no-ci-evidence
CEW1_STDOUT="$(js 'j.ci_evidence.why')"
expect "CEW1 --no-ci-evidence: record ci_evidence_why equals the report why (disabled_by_flag)" "disabled_by_flag|disabled_by_flag" "$(cew_last 'r.ci_evidence_why')|$CEW1_STDOUT"
CEW1_DUR="$(cew_last 'Number.isInteger(r.duration_ms)&&r.duration_ms>=0')"
mc
CEW2_WHY="$(js 'j.ci_evidence.why')"
expect "CEW2 default run: record ci_evidence_why equals the report why" "$CEW2_WHY" "$(cew_last 'r.ci_evidence_why')"
CEW2_DUR="$(cew_last 'Number.isInteger(r.duration_ms)&&r.duration_ms>=0')"
mc --slug 'BAD SLUG'
expect "CEW3 usage error: exit 2, verdict error, no ci_evidence_why key" "2|error|false" "$RC|$(cew_last 'r.verdict')|$(cew_last '"ci_evidence_why" in r')"
CEW3_DUR="$(cew_last 'Number.isInteger(r.duration_ms)&&r.duration_ms>=0')"
expect "CEW4 every record of CEW1-3 has an integer duration_ms" "true|true|true" "$CEW1_DUR|$CEW2_DUR|$CEW3_DUR"

. "$(dirname "${BASH_SOURCE[0]}")/cases-host.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-envred.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-unchanged.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-lazy.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-lock.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-runner.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-wrapper.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-bootstrap.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-status-pins.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-hull.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-retired.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-needs-hull.sh"

echo "a1-pr-merge-check: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
