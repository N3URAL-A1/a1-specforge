# Sourced by cases-needs-hull.sh (its last line), which run-tests.sh sources (spec 058-destructive-test-sandbox-gate, feature 065, Wave 1).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# Uses the helpers of run-tests.sh (ok, bad, mk_workdir, REPO_ROOT, TOOLS). Waves 2 and 3 extend this file and cases-destructive-doc.sh.
#
# The scanner (_shared/lib/destructive-scan.cjs) and the gate function (_shared/lib/verify-destructive.cjs) are proven by
# check-destructive-scan.cjs (node; the labels DS-C, DS-U, DS-F, DS-X, DG-U, DG-M). This file runs that check inside the suite, maps every
# PASS/FAIL line of it to ok/bad (label prefix "DG "), and holds the mutant arms W1-m1 to W1-m5 (nh_mutant style: one change in a copy of
# _shared, a needle that does not occur exactly once is a FAIL of the arm, never a silent skip).
# The check loads the modules through the A1_FX_TOOLS root, so the suite and the mutant arms use the same seam.
#
# RED-PROOF (Wave 1): see .a1/phases/065-destructive-test-sandbox-gate/evidence/wave-1.md (the check and this file run against `git archive origin/main`).

DG_CHECK="$REPO_ROOT/_test-fixtures/a1-pr-merge-check/check-destructive-scan.cjs"

# dg_run_check [cases]: runs the check against the tree TOOLS points at; DG_OUT holds its output, DG_RC its exit code.
dg_run_check() {
  DG_OUT="$(A1_FX_TOOLS="$TOOLS" A1_DG_CASES="${1:-}" node "$DG_CHECK" 2>&1)"; DG_RC=$?
}

dg_map_check() {
  local line n=0
  dg_run_check
  while IFS= read -r line; do
    case "$line" in
      "PASS  "*) ok "DG ${line#PASS  }"; n=$((n + 1)) ;;
      "FAIL  "*) bad "DG ${line#FAIL  }"; n=$((n + 1)) ;;
    esac
  done <<< "$DG_OUT"
  if (( n == 0 )); then bad "DG check-destructive-scan.cjs printed no case line (rc $DG_RC): $(printf '%s' "$DG_OUT" | head -c 300)"; fi
  if (( DG_RC != 0 )) && [[ "$DG_OUT" != *"FAIL  "* ]]; then bad "DG check-destructive-scan.cjs exited $DG_RC without a FAIL line"; fi
}
dg_map_check

# dg_mutant <name> <file under _shared/lib> <needle> <replacement> <case-label-prefixes, comma list> <label>...: every named label must report FAIL.
DG_MUT_N=0
dg_mutant() {
  local name="$1" file="$2" needle="$3" repl="$4" cases="$5" mdir out label; shift 5
  DG_MUT_N=$((DG_MUT_N + 1)); mk_workdir mdir "dg-mutant-$DG_MUT_N"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("needle found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$needle" "$repl" 2>&1)" || { bad "DG mutant $name: the needle was not applied: $out"; return 0; }
  out="$(A1_FX_TOOLS="$mdir/_shared/a1-tools.cjs" A1_DG_CASES="$cases" node "$DG_CHECK" 2>&1)"
  for label in "$@"; do
    case "$out" in *"FAIL  $label "*) ok "DG mutant $name: $label goes red (killed)" ;; *) bad "DG mutant $name: $label stayed green (survived)" ;; esac
  done
}
dg_mutant "W1-m1 rm-rf-var rule returns no hit" destructive-scan.cjs "if (dyn) emit('rm-rf-var', ln);" "if (false) emit('rm-rf-var', ln);" "DS-C" "DS-C rm-rf-var"
dg_mutant "W1-m2 symlink check removed" destructive-scan.cjs "if (ent.mode === SYMLINK_MODE) {" "if (false) {" "DS-F1" "DS-F1"
dg_mutant "W1-m3 bootstrap skip removed" verify-destructive.cjs "if (sel.bootstrap === true) {" "if (false) {" "DG-U7" "DG-U7"
dg_mutant "W1-m4 active forced false" verify-destructive.cjs "const active = cmds.some((c) => bare(c, env));" "const active = false;" "DG-U4" "DG-U4"
dg_mutant "W1-m5 size check removed" destructive-scan.cjs "if (ent.size > MAX_FILE_BYTES) {" "if (false) {" "DS-F2" "DS-F2"

. "$(dirname "${BASH_SOURCE[0]}")/cases-destructive-doc.sh"
