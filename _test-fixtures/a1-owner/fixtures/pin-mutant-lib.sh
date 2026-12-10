#!/usr/bin/env bash
# Mutant arms of the spec 042 wave 2 cases (pin --check, pin --self). Source it from a case file in harness mode (ok, bad, mk_workdir, REPO_ROOT,
# SUITE_DIR, FIXTURES and the fake orchestrator functions exist); do not execute it.
#
#   pin_mutant <label> <only-variable> <checks-file> <arm name> <tree-relative file> <anchor> <replacement> <check that must go red>
#
# One production line changes in a COPY of the tree (the fixture owner-home module installed, test mode); the anchor must occur exactly once
# (otherwise the arm FAILS); a fresh private fake orchestrator runs; the checks file runs only the named check (<only-variable>=<name>), which must go
# red and make the process exit non-zero. A guard that no test can turn red is not a guard.
pin_mutant() {
  local label="$1" only="$2" checks="$3" name="$4" rel="$5" anchor="$6" repl="$7" want="$8" mt out rc
  mk_workdir mt pin-mut
  cp -R "$REPO_ROOT/_shared" "$mt/_shared" && cp "$SUITE_DIR/lib/owner-home-fake.cjs" "$mt/_shared/lib/xprov-owner-home.cjs" || { bad "$label mutant $name: tree copy failed"; return 0; }
  out="$(node -e '
    const fs = require("fs"); const [file, anchor, repl] = process.argv.slice(1);
    const s = fs.readFileSync(file, "utf8"); const n = anchor === "" ? 0 : s.split(anchor).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1)"); process.exit(3); }
    fs.writeFileSync(file, s.replace(anchor, () => repl));
  ' "$mt/$rel" "$anchor" "$repl" 2>&1)" || { bad "$label mutant $name: the anchor was not applied ($out)"; return 0; }
  owner_fake_orch_start orchestrator claude || { bad "$label mutant $name: the fake orchestrator did not start"; return 0; }
  out="$(env "$only=$want" A1_TREE="$mt" A1_REPO_ROOT="$REPO_ROOT" A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/$checks" 2>&1)"; rc=$?
  owner_fake_orch_stop
  case "$out" in *"FAIL  $want"*) ok "$label mutant $name: the check '$want' goes red" ;; *) bad "$label mutant $name: the check '$want' did not go red (rc $rc)" ;; esac
  [[ $rc -ne 0 ]] && ok "$label mutant $name: the checks exit non-zero" || bad "$label mutant $name: the checks still exit 0"
}
