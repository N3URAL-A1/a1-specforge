# Part 01 (Wave 1) — CLI contract: flags, exit codes 0/1/2, --phase tolerance, default root,
# hook failures (FR-005, FR-007; AC-032-2.4 .. 2.6). Sourced by run-tests.sh.

mk_repo R1 cli-clean
cp "$CASES/03-output/ok.yml" "$R1/.github/workflows/ok.yml"

# --- 0 / usage errors (exit 2, message on stderr, nothing on stdout) ---
audit "$R1" --json
expect "01.1 clean repo exits 0" "0" "$RC"

audit "$R1" --no-such-flag
expect "01.2 unknown flag exits 2" "2" "$RC"
[[ -n "$ERR" && -z "$OUT" ]] && ok "01.2b unknown flag: message on stderr, stdout empty" || bad "01.2b unknown flag stream split (out='$OUT' err='$ERR')"

audit "$R1" --repo-root "$WORK/does-not-exist"
expect "01.3 --repo-root that does not exist exits 2" "2" "$RC"

printf 'x' > "$WORK/a-file"
audit "$R1" --repo-root "$WORK/a-file"
expect "01.4 --repo-root that is a file exits 2" "2" "$RC"

audit "$R1" --repo-root relative/dir
expect "01.5 relative --repo-root exits 2" "2" "$RC"

audit "$R1" --repo-root
expect "01.6 --repo-root without a value exits 2" "2" "$RC"

audit "$R1" --repo-root "$(printf '%s\n/etc' "$R1")"
expect "01.7 --repo-root with a newline (hostile value) exits 2" "2" "$RC"

audit "$R1" --repo-root --json
expect "01.7b --repo-root taking a flag as its value exits 2" "2" "$RC"

audit "$R1" --fail-on bogus
expect "01.8 --fail-on with an unknown level exits 2" "2" "$RC"

audit "$R1" --fail-on
expect "01.8b --fail-on without a value exits 2" "2" "$RC"

audit "$R1" --fail-on info
expect "01.8c --fail-on info is not a level (error|warn only), exit 2" "2" "$RC"

audit "$R1" --json --json
expect "01.8d duplicate flag exits 2" "2" "$RC"

audit "$R1" stray-positional
expect "01.8e positional argument exits 2" "2" "$RC"

OUT="$(cd "$R1" && node "$TOOLS" ci 2>&1 >/dev/null)"; RC=$?
expect "01.9 'ci' without a subcommand exits 2" "2" "$RC"
expect_has "01.9b usage names the subcommands" "audit" "$OUT"
OUT="$(cd "$R1" && node "$TOOLS" ci __proto__ 2>&1 >/dev/null)"; RC=$?
expect "01.9c hostile subcommand name exits 2" "2" "$RC"
OUT="$(cd "$R1" && node "$TOOLS" ci bogus 2>&1 >/dev/null)"; RC=$?
expect "01.9d unknown subcommand exits 2" "2" "$RC"

# --- valid explicit root from another cwd ---
audit "$WORK" --repo-root "$R1" --json
expect "01.10 explicit --repo-root from a foreign cwd exits 0" "0" "$RC"
expect "01.10b repo_root echoes the resolved root" "$R1" "$(jx "$OUT" 'j.repo_root')"

# --- --phase: accepted and ignored before the gate registry row exists (Wave 5 skills pass it) ---
audit_file "$R1" "$WORK/with-phase.txt" --json --phase pr-12
RC_P="$RC"
audit_file "$R1" "$WORK/without-phase.txt" --json
expect "01.11 --phase <x> is accepted (exit 0)" "0" "$RC_P"
cmp -s "$WORK/with-phase.txt" "$WORK/without-phase.txt" && ok "01.11b --phase leaves the output unchanged" || bad "01.11b --phase changed the output"
audit "$R1" --phase
expect "01.11c --phase without a value exits 2" "2" "$RC"

# --- default root = git top-level found by walking up (no process spawned) ---
mk_repo R2 cli-walkup
printf 'a: &x 1\nb: *x\n' > "$R2/.github/workflows/bad.yml"
mkdir -p "$R2/deep/er/dir"
audit "$R2/deep/er/dir" --json
expect "01.12 default root found from a nested cwd; unparsed file => exit 1" "1" "$RC"
expect "01.12b repo_root is the top-level holding .git" "$R2" "$(jx "$OUT" 'j.repo_root')"
mk_workdir NOGIT cli-nogit
audit "$NOGIT" --json
expect "01.13 no .git above the cwd and no --repo-root exits 2" "2" "$RC"

# worktrees keep .git as a FILE: that must count as a root marker too
mk_workdir R3 cli-gitfile
mkdir -p "$R3/.github/workflows"; printf 'gitdir: /nowhere\n' > "$R3/.git"
audit "$R3" --json
expect "01.14 .git as a file (linked worktree) is a root marker, exit 0 (no workflows)" "0" "$RC"

# Both hook modules are required (a missing one is an internal error, exit 2). A case that plants one
# module gets a no-op stub for the other through lib_audit_stubbed; cases about a MISSING module call
# plain lib_audit.
lib_stub_missing() {
  [[ -f "$1/ci-audit-rules.cjs" ]] || printf 'exports.evaluate = () => [];\n' > "$1/ci-audit-rules.cjs"
  [[ -f "$1/ci-audit-waiver.cjs" ]] || printf 'exports.applyWaivers = (wf, findings) => findings;\n' > "$1/ci-audit-waiver.cjs"
}
lib_audit_stubbed() { lib_stub_missing "$1"; lib_audit "$@"; }

# --- exit computation through a planted rules hook (FR-007) ---
mk_libcopy L1 cli-hook-warn
cat > "$L1/ci-audit-rules.cjs" <<'JS'
exports.evaluate = (wf) => [{ id: 'CI-900', severity: 'warn', line: 2, message: 'planted warn' }];
JS
lib_audit_stubbed "$L1" "$R1" --json
expect "01.15 a warn finding, default --fail-on error: exit 0" "0" "$RC"
lib_audit_stubbed "$L1" "$R1" --json --fail-on warn
expect "01.15b the same warn finding with --fail-on warn: exit 1" "1" "$RC"
lib_audit_stubbed "$L1" "$R1" --json --fail-on error
expect "01.15c explicit --fail-on error: exit 0" "0" "$RC"
mk_libcopy L2 cli-hook-error
cat > "$L2/ci-audit-rules.cjs" <<'JS'
exports.evaluate = (wf) => [{ id: 'CI-901', severity: 'error', line: 2, message: 'planted error' }];
JS
lib_audit_stubbed "$L2" "$R1" --json
expect "01.16 an error finding: exit 1" "1" "$RC"
mk_libcopy L3 cli-hook-info
cat > "$L3/ci-audit-rules.cjs" <<'JS'
exports.evaluate = (wf) => [{ id: 'CI-902', severity: 'info', line: 2, message: 'planted info' }];
JS
lib_audit_stubbed "$L3" "$R1" --json --fail-on warn
expect "01.17 an info finding never fails, even with --fail-on warn" "0" "$RC"
mk_libcopy L4 cli-hook-waived
cp "$L2/ci-audit-rules.cjs" "$L4/"
cat > "$L4/ci-audit-waiver.cjs" <<'JS'
exports.applyWaivers = (wf, findings) => findings.map((f) => ({ ...f, waived: true, waiver_reason: 'planted waiver reason' }));
JS
lib_audit_stubbed "$L4" "$R1" --json
expect "01.18 a waived error finding does not change the exit code (0)" "0" "$RC"
expect "01.18b waived finding counted under counts.waived" "1" "$(jx "$OUT" 'j.counts.waived')"
expect "01.18c waived finding is not counted as an error" "0" "$(jx "$OUT" 'j.counts.error')"
expect "01.18d waived finding stays in the output with its reason" "planted waiver reason" "$(jx "$OUT" 'j.findings[0].waiver_reason')"
lib_audit_stubbed "$L4" "$R1" --json --fail-on warn
expect "01.18e waived finding does not fail with --fail-on warn either" "0" "$RC"

# --- an internal error exits 2, never 0 or 1 ---
mk_libcopy L5 cli-hook-throws
printf "exports.evaluate = () => { throw new Error('boom'); };\n" > "$L5/ci-audit-rules.cjs"
lib_audit_stubbed "$L5" "$R1" --json
expect "01.19 a throwing rules hook exits 2" "2" "$RC"
expect_has "01.19b the error is named on stderr" "boom" "$ERR"
mk_libcopy L6 cli-hook-badshape
printf "exports.evaluate = () => [{ id: 5, severity: 'loud' }];\n" > "$L6/ci-audit-rules.cjs"
lib_audit_stubbed "$L6" "$R1" --json
expect "01.20 a hook returning a malformed finding exits 2" "2" "$RC"
mk_libcopy L7 cli-hook-nofn
printf "exports.somethingElse = 1;\n" > "$L7/ci-audit-rules.cjs"
lib_audit_stubbed "$L7" "$R1" --json
expect "01.21 a rules module without evaluate() exits 2 (never skipped silently)" "2" "$RC"
mk_libcopy L8 cli-hook-syntax
printf "exports.evaluate = (;\n" > "$L8/ci-audit-rules.cjs"
lib_audit_stubbed "$L8" "$R1" --json
expect "01.22 a rules module with a syntax error exits 2 (only a missing module is tolerated)" "2" "$RC"
mk_libcopy L9 cli-waiver-throws
printf "exports.applyWaivers = () => { throw new Error('waiver-boom'); };\n" > "$L9/ci-audit-waiver.cjs"
lib_audit_stubbed "$L9" "$R1" --json
expect "01.23 a throwing waiver module exits 2" "2" "$RC"
mk_libcopy L10 cli-hook-none
lib_audit "$L10" "$R1" --json
expect "01.24 without any hook module the audit is an internal error, never a clean exit 0 (exit 2)" "2" "$RC"
expect_has "01.24b stderr names the missing module" "ci-audit-rules.cjs" "$ERR"
mk_libcopy L11 cli-hook-no-waiver
printf 'exports.evaluate = () => [];\n' > "$L11/ci-audit-rules.cjs"
lib_audit "$L11" "$R1" --json
expect "01.25 a missing ci-audit-waiver.cjs is exit 2 too (waivers would silently not apply)" "2" "$RC"
expect_has "01.25b stderr names the missing waiver module" "ci-audit-waiver.cjs" "$ERR"
mk_libcopy L12 cli-hook-no-rules
printf 'exports.applyWaivers = (wf, findings) => findings;\n' > "$L12/ci-audit-waiver.cjs"
lib_audit "$L12" "$R1" --json
expect "01.26 a missing ci-audit-rules.cjs with a waiver module present is exit 2 (no findings would be reported)" "2" "$RC"
expect_has "01.26b stderr names the missing rules module" "ci-audit-rules.cjs" "$ERR"
lib_stub_missing "$L10"
lib_audit "$L10" "$R1" --json
expect "01.27 control: both modules planted as no-ops, the audit runs and exits 0" "0" "$RC"
