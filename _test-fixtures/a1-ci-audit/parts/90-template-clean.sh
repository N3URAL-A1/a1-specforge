# Part 90 (Wave 6) — the rendered template audits clean (SC-002, FR-017). RED proof: put
# `timeout-minutes` out of a job of _shared/templates/ci/ci.yml.template (CI-005 error -> 90.2 and 90.3 red).
# Sourced by run-tests.sh.

mk_repo TPLR tpl-clean
node "$TOOLS" ci template > "$TPLR/.github/workflows/ci.yml" 2>/dev/null
expect "90.1 ci template renders into the temp repo" "0" "$?"

audit "$TPLR" --json
expect "90.2 the rendered template audits with exit 0" "0" "$RC"
expect "90.3 zero errors" "0" "$(jx "$OUT" 'j.counts.error')"
expect "90.4 CI-012 is the only warning (no template-bound repo secret to waive)" "CI-012" "$(jx "$OUT" 'j.findings.filter(f => f.severity === "warn" && !f.waived).map(f => f.id).join(",")')"
expect "90.5 no CI-000 (the template stays inside the YAML subset)" "false" "$(jx "$OUT" 'j.findings.some(f => f.id === "CI-000")')"

# Branch variant: the audit of a non-main default branch render is clean too.
mk_repo TPLR2 tpl-clean-master
node "$TOOLS" ci template --default-branch master > "$TPLR2/.github/workflows/ci.yml" 2>/dev/null
audit "$TPLR2" --json
expect "90.6 the master render audits with exit 0 and zero errors" "0/0" "$RC/$(jx "$OUT" 'j.counts.error')"
