# Sourced by run-tests.sh after cases-bootstrap.sh (spec 043 Wave 6: FR-015, FR-017, FR-019 at merge-check level).
# Merge-check calls runVerify with `runner: true` (the base-runner path); a plan with a REQUIRED hull must leave that path and start every command
# through the hull (verify-runner-path.cjs eligibility), and a hull that cannot start must show up in the merge-check output, never as a bare run.
# The hulls here are RECORDING STUBS (a copy of _shared whose hull logs and then runs the command): the real hull is exercised by a1-outer-sandbox.
# Uses the suite helpers: new_pr, mc, js, expect, g, dis, WORK, TOOLS, REPO_ROOT. Not named run*.sh on purpose.
#
# Recording: "ARGV ..." lines in $A1_FX_HULL_LOG come from the runner's own stub hull (the copy next to the code); "HULL <tag>" lines from a stub
# committed in the project (the BASE one or the PR one); $A1_FX_CLOG gets a line whenever the marker command really runs.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   runner path taken for a hull plan   -> MH1, MH4       hull exit 97 not mapped              -> MH2
#   hull-file change not detected       -> MH4            path inside the project accepted     -> MH5
#   bootstrap without a hull runs bare  -> MH6

# mh_stub <file> <tag>: a recording project hull
mh_stub() {
  mkdir -p "$(dirname "$1")" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' "echo \"HULL $2\" >> \"\${A1_FX_HULL_LOG:?}\"" 'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' 'cd "$dir" && exec "$@"' > "$1"
  chmod 755 "$1"
}
# mh_tools <src _shared>: TOOLS points at a copy of that tree whose own hull is the recording stub (ARGV lines); STUB_HULL_RC makes it fail like the real one
mh_tools() {
  local d; mk_workdir d "mh-shared"; cp -R "$1" "$d/_shared" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' 'echo "ARGV $*" >> "${A1_FX_HULL_LOG:?}"' \
    'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' \
    'if [ -n "${STUB_HULL_RC:-}" ]; then echo "outer-sandbox: stub failure for the test" >&2; exit "$STUB_HULL_RC"; fi' \
    'cd "$dir" && exec "$@"' > "$d/_shared/bin/outer-sandbox.sh" || exit 2
  chmod 755 "$d/_shared/bin/outer-sandbox.sh"; TOOLS="$d/_shared/a1-tools.cjs"
}
MH_SRC_DIR="$REPO_ROOT/_shared"   # a mutant arm points this at its copy
MH_CFG='{"outer_sandbox":{"required":true},"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}'
MH_BASE_HULL=none
mh_hook() { # BASE_HOOK of new_pr: the marker command, the config MH_CFG and, unless MH_BASE_HULL=none, a project hull stub on main
  mkdir -p "$1/bin"; printf '#!/usr/bin/env bash\necho ran >> "${A1_FX_CLOG:?}"\n' > "$1/bin/mark.sh"; printf '%s\n' "$MH_CFG" > "$1/.a1/verify.json"
  [[ "$MH_BASE_HULL" = none ]] || mh_stub "$1/_shared/bin/outer-sandbox.sh" "$MH_BASE_HULL"
}
# mh_pr <label> [head hook]: a PR on main+hook; logs reset; the hook runs after new_pr, committed as one more head commit
mh_pr() {
  export A1_FX_HULL_LOG="$WORK/mh-hull-$1" A1_FX_CLOG="$WORK/mh-clog-$1"; : > "$A1_FX_HULL_LOG"; : > "$A1_FX_CLOG"
  BASE_HOOK=mh_hook new_pr "$1" 0 0
  if [[ -n "${2:-}" ]]; then "$2"; g "$P" add -A; g "$P" commit -q -m "head: $2"; fi
}
mh_n() { grep -c "^$1" "$A1_FX_HULL_LOG"; }
mh_pr_hull() { mh_stub "$P/_shared/bin/outer-sandbox.sh" PR; }

mh_required() {
  mh_tools "$MH_SRC_DIR"; MH_BASE_HULL=none; mh_pr mh1; mc
  expect "MH1 required hull, stub hull: merge-check passes (exit 0, ok)" "0|true" "$RC|$(js 'j.ok')"
  expect "MH1b it took the hull path, not the base runner (runner_source none), and the record carries the trusted config" "none|true" "$(js 'j.suites.runner_source')|$(js 'j.suites.outer_sandbox.required')"
  expect "MH1c every command went through the hull: 2 head commands are 2+ ARGV lines with --config-ref, and the marker ran through it" "yes|yes" "$([[ "$(mh_n ARGV)" -ge 2 ]] && grep -q -- ' --config-ref ' "$A1_FX_HULL_LOG" && echo yes || echo no)|$([[ "$(wc -l < "$A1_FX_CLOG")" -ge 1 ]] && echo yes || echo no)"
}
mh_required

mh_unavailable() {
  mh_tools "$MH_SRC_DIR"; MH_BASE_HULL=none; mh_pr mh2
  STUB_HULL_RC=97 mc
  expect "MH2 the hull exits 97: merge-check exit 2, error outer_sandbox_unavailable naming 97 in its output" "2|outer_sandbox_unavailable|true" "$RC|$(js 'j.error')|$(js '/97/.test(j.message)')"
  expect "MH2b the command was never run bare (marker log empty)" "0" "$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"
  STUB_HULL_RC=99 mc
  expect "MH2c the hull exits 99: outer_sandbox_unavailable, exit 2" "2|outer_sandbox_unavailable" "$RC|$(js 'j.error')"
  rm -f "$(dirname "$TOOLS")/bin/outer-sandbox.sh"; : > "$A1_FX_CLOG"; mc
  expect "MH3 no hull file at all: outer_sandbox_unavailable, nothing ran" "2|outer_sandbox_unavailable|0" "$RC|$(js 'j.error')|$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"
}
mh_unavailable

mh_changed_hull() {
  mh_tools "$MH_SRC_DIR"; MH_BASE_HULL=BASE; mh_pr mh4 mh_pr_hull; mc
  expect "MH4 the base requires the hull and the PR changes the hull file: merge-check passes through the hull of the BASE commit" "0|true" "$RC|$(js 'j.ok')"
  expect "MH4b the base export ran (HULL BASE lines), the PR tree hull and the runner's own hull never did" "yes|0|0" "$([[ "$(mh_n 'HULL BASE')" -ge 1 ]] && echo yes || echo no)|$(mh_n 'HULL PR')|$(mh_n ARGV)"
  expect "MH4c the record names the trusted config the hull was chosen by" "true" "$(js 'j.suites.outer_sandbox.required')"
}
mh_changed_hull

mh_refuse_tree() {
  mh_tools "$MH_SRC_DIR"; MH_BASE_HULL=BASE; mh_pr mh5 mh_pr_hull
  chmod 755 "$P/_shared/bin"   # a private directory, so that only the "inside the project" rule can refuse the file
  mc --known-good-hull "$P/_shared/bin/outer-sandbox.sh"
  expect "MH5 --known-good-hull names the hull file of the PR tree: refused, exit 2 outer_sandbox_unavailable (inside the project), nothing ran" "2|outer_sandbox_unavailable|true|0" "$RC|$(js 'j.error')|$(js '/inside the project/.test(j.message)')|$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"
  expect "MH5b no hull was started" "0|0|0" "$(mh_n 'HULL PR')|$(mh_n 'HULL BASE')|$(mh_n ARGV)"
}
mh_refuse_tree

mh_bootstrap() {
  mh_tools "$MH_SRC_DIR"; MH_CFG='{"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}'; MH_BASE_HULL=none
  mh_add_outer() { printf '{"outer_sandbox":{"required":false},"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}\n' > "$P/.a1/verify.json"; }
  mh_pr mh6 mh_add_outer; mc
  expect "MH6 the first hull PR (the head adds outer_sandbox) without a named hull: exit 1, cause outer_sandbox_bootstrap_hull, nothing ran" "1|true|0" "$RC|$(js "j.reasons[0].causes.includes('outer_sandbox_bootstrap_hull')")|$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"
  local fp kg; fp="$(js 'j.suites.config_changed.fingerprint')"
  kg="$WORK/mh-kg"; mkdir -p "$kg" && chmod 700 "$kg"; mh_stub "$kg/outer-sandbox.sh" KG
  mc --known-good-hull "$kg/outer-sandbox.sh"
  expect "MH6b with a known-good hull the checks run inside it (marker ran, HULL KG lines) and the PR still fails on the missing disposition" "1|true|yes" "$RC|$(js "j.reasons[0].causes.includes('outer_sandbox_bootstrap')")|$([[ "$(mh_n 'HULL KG')" -ge 1 && -s "$A1_FX_CLOG" ]] && echo yes || echo no)"
  dis add --kind config_change --fingerprint "$fp" --reason "fixture: reviewed" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-disp
  dis review "$fp" --verdict upheld --reason "fixture: ok" --by reviewer; g "$P" commit -q -m cfg-review -- .a1/dispositions.json
  mc --known-good-hull "$kg/outer-sandbox.sh"
  expect "MH6c with the known-good hull and an upheld config_change disposition: exit 0" "0|true" "$RC|$(js 'j.ok')"
  mc
  expect "MH6d the disposition alone does not clear it: without a named hull the check stops again" "1|true" "$RC|$(js "j.reasons[0].causes.includes('outer_sandbox_bootstrap_hull')")"
  # MH6e-i: the CI of a hull PR (--known-good-hull, no CI evidence). `gh pr checks --required` lists only `checks` in this repo (no branch protection), so a red
  # fixtures job was invisible (PR 243 got ok:true with a red CI). The required list stays green here (A1_FX_CHECKS), the list of ALL checks is the variable one.
  printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"fail","state":"FAILURE"},{"name":"locale","bucket":"skipping","state":"SKIPPED"}]\n' > "$WORK/all-red.json"
  printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"pending","state":"IN_PROGRESS"}]\n' > "$WORK/all-pending.json"
  printf '[{"name":"checks","bucket":"pass","state":"SUCCESS"},{"name":"fixtures-rest","bucket":"pass","state":"SUCCESS"},{"name":"locale","bucket":"skipping","state":"SKIPPED"}]\n' > "$WORK/all-green.json"
  printf '[]\n' > "$WORK/all-empty.json"
  A1_FX_CHECKS_ALL="$WORK/all-red.json" mc --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence
  expect "MH6e hull PR, required checks green, a NOT required check red: exit 1, reason ci_red_hull_pr names it (and only that)" "1|ci_red_hull_pr:fixtures-rest" "$RC|$(js 'j.reasons.map(r=>r.reason+":"+(r.check||"")).join(",")')"
  A1_FX_CHECKS_ALL="$WORK/all-pending.json" mc --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence
  expect "MH6f hull PR with a pending check: exit 1, reason ci_pending_hull_pr" "1|ci_pending_hull_pr:fixtures-rest" "$RC|$(js 'j.reasons.map(r=>r.reason+":"+(r.check||"")).join(",")')"
  A1_FX_CHECKS_ALL="$WORK/all-empty.json" mc --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence
  expect "MH6g hull PR where gh lists no check at all: exit 1, reason ci_missing_hull_pr (fail closed)" "1|ci_missing_hull_pr" "$RC|$(js 'j.reasons.map(r=>r.reason).join(",")')"
  A1_FX_CHECKS_ALL="$WORK/all-green.json" mc --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence
  expect "MH6h hull PR with all checks green or skipped: exit 0, hull_ci counts reported" "0|true|3|0|0" "$RC|$(js 'j.ok')|$(js 'j.hull_ci.total')|$(js 'j.hull_ci.red')|$(js 'j.hull_ci.pending')"
  : > "$WORK/headcnt"; A1_FX_HEADCNT="$WORK/headcnt" A1_FX_HEAD2="$(printf '%040d' 1)" A1_FX_CHECKS_ALL="$WORK/all-green.json" mc --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence
  expect "MH6j hull PR whose head moved between the guard read and the CI read: exit 1, reason head_moved" "1|head_moved" "$RC|$(js 'j.reasons.map(r=>r.reason).join(",")')"
  OUT="$(cd "$P" && A1_FX_CHECKS_ERR="no checks reported on the 'feat' branch" A1_FX_CHECKS_RC=1 A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 --known-good-hull "$kg/outer-sandbox.sh" --no-ci-evidence 2>"$WORK/err")"; RC=$?
  expect "MH6k hull PR where gh answers 'no checks reported' (null, not []): exit 1, reason ci_missing_hull_pr" "1|ci_missing_hull_pr" "$RC|$(js 'j.reasons.map(r=>r.reason).join(",")')"
  A1_FX_CHECKS_ALL="$WORK/all-red.json" mc --no-ci-evidence
  expect "MH6i the same red list WITHOUT --known-good-hull (no CI evidence): the all-checks read does not hang on the flag: ci_red_hull_pr names the red job" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_red_hull_pr"&&r.check==="fixtures-rest")')"
  A1_FX_CHECKS_ALL="$WORK/all-red.json" mc
  expect "MH6l neither --known-good-hull nor --no-ci-evidence, CI evidence not usable: a red non-required job is still refused (ci_red_hull_pr)" "1|true" "$RC|$(js 'j.reasons.some(r=>r.reason==="ci_red_hull_pr")')"
  : > "$WORK/headcnt"; A1_FX_HEADCNT="$WORK/headcnt" A1_FX_HEAD2="$(printf '%040d' 1)" A1_FX_CHECKS_ALL="$WORK/all-green.json" mc --no-ci-evidence
  expect "MH6m head moved during the local run WITHOUT --known-good-hull: reason head_moved" "true" "$(js 'j.reasons.some(r=>r.reason==="head_moved")')"
}
mh_bootstrap

# mutant arms
MHM_N=0
mh_mutant() { # mh_mutant <name> <case fn> <label prefix> <file under _shared/lib> <anchor> <replacement>
  local name=$1 fn=$2 want=$3 file=$4 anchor=$5 repl=$6 mdir out
  MHM_N=$((MHM_N + 1)); mk_workdir mdir "mh-mutant-$MHM_N"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$anchor" "$repl" 2>&1)" || { bad "MH mutant $name: the anchor was not applied: $out"; return 0; }
  out="$( MH_SRC_DIR="$mdir/_shared"; "$fn" 2>&1 )"
  case "$out" in *"FAIL  $want"*) ok "MH mutant $name: $want goes red" ;; *) bad "MH mutant $name: $want did not go red" ;; esac
}
mh_mutant "runner path taken for a hull plan" mh_required MH1 verify-runner-path.cjs "some((c) => c.hull)) return" "some((c) => c.hull && false)) return"
mh_mutant "hull exit not mapped" mh_unavailable MH2 verify-wrapper.cjs "if (!hullFailed(cmd, r, stderrHead)) return;" "return;"
mh_mutant "hull-file change not detected" mh_changed_hull MH4 verify-wrapper.cjs "return out.length > 0;" "return false;"
mh_mutant "path inside the project accepted" mh_refuse_tree MH5 verify-wrapper.cjs "throw bad('lies inside the project tree" "void ('lies inside the project tree"
mh_mutant "bootstrap without a hull runs bare" mh_bootstrap MH6 verify-run.cjs "const HULL_MISSING_REASON = 'outer_sandbox_bootstrap_hull';" "const HULL_MISSING_REASON = 'outer_sandbox_bootstrap_unused';"
