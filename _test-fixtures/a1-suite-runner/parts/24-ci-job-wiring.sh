# Part 24 — the committed CI job names are wired everywhere: every ci_jobs name of the REAL suite-groups.json is in
# .a1/verify.json ci_evidence.checks (else `pr merge-check` accepts CI evidence without that job) and in `needs:` of the
# enforcement job (else enforcement runs although that job is red). Sourced by run-tests.sh after 23; uses assert_eq,
# REPO_ROOT and cg_tree's mk_workdir.
#
# Red-making changes (one change each, on a git archive snapshot): W1 a job name dropped from ci_evidence.checks ·
# W2 a job name dropped from the enforcement needs list. CW2/CW3 apply both to copies inside the suite.

# cw_missing <root> -> "ok" or "checks:<names>|needs:<names>"
cw_missing() {
  node -e '
    const fs = require("fs"); const root = process.argv[1]; const read = (f) => fs.readFileSync(root + "/" + f, "utf8");
    const jobs = Object.keys(JSON.parse(read("_test-fixtures/suite-groups.json")).ci_jobs);
    const checks = JSON.parse(read(".a1/verify.json")).ci_evidence.checks;
    const enf = /^  enforcement:\n((?:(?:    .*)?\n)+)/m.exec(read(".github/workflows/test.yml"));
    const needs = enf ? ((/^    needs: \[(.*)\]$/m.exec(enf[1]) || [])[1] || "").split(",").map((x) => x.trim()) : [];
    const noCheck = jobs.filter((j) => !checks.includes(j)); const noNeed = jobs.filter((j) => !needs.includes(j));
    process.stdout.write(jobs.length === 0 ? "no ci_jobs" : noCheck.length + noNeed.length === 0 ? "ok" : "checks:" + noCheck.join(",") + "|needs:" + noNeed.join(","));' "$1" 2>&1
}
assert_eq "CW1 every ci_jobs name is in ci_evidence.checks and in the enforcement needs" "$(cw_missing "$REPO_ROOT")" "ok"

# cw_copy <VAR> <label> <file> <sed expression>: the three committed files, one of them edited
cw_copy() {
  mk_workdir "$1" "$2"
  local d="${!1}" f
  for f in _test-fixtures/suite-groups.json .a1/verify.json .github/workflows/test.yml; do mkdir -p "$d/${f%/*}"; cp "$REPO_ROOT/$f" "$d/$f"; done
  sed "$4" "$REPO_ROOT/$3" > "$d/$3"
}
cw_copy T_CW2 cw2 .a1/verify.json '/^      "fixtures-rest-b",$/d'
assert_eq "CW2 a job dropped from ci_evidence.checks is named" "$(cw_missing "$T_CW2")" "checks:fixtures-rest-b|needs:"
cw_copy T_CW3 cw3 .github/workflows/test.yml 's/, fixtures-rest-b\]/]/'
assert_eq "CW3 a job dropped from the enforcement needs is named" "$(cw_missing "$T_CW3")" "checks:|needs:fixtures-rest-b"
