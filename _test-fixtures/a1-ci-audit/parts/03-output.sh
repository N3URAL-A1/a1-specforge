# Part 03 (Wave 1) — output shape, status values, partial parse, determinism (FR-005, FR-009;
# AC-032-2.4, AC-032-2.6). Sourced by run-tests.sh.

# --- exact JSON shape ---
mk_repo O1 out-shape
cp "$CASES/03-output/ok.yml" "$O1/.github/workflows/ok.yml"
audit "$O1" --json
expect "03.1 clean workflow: exit 0" "0" "$RC"
expect "03.1b top-level keys are exactly status, repo_root, files, findings, counts (in this order)" '["status","repo_root","files","findings","counts"]' "$(jx "$OUT" 'Object.keys(j)')"
expect "03.1c counts keys are exactly error, warn, info, waived" '["error","warn","info","waived"]' "$(jx "$OUT" 'Object.keys(j.counts)')"
expect "03.1d files entries are {path, parsed}" '[{"path":".github/workflows/ok.yml","parsed":true}]' "$(jx "$OUT" 'j.files')"
expect "03.1e status clean, no findings" "clean|[]" "$(jx "$OUT" 'j.status + "|" + JSON.stringify(j.findings)')"
expect "03.1f stdout with --json is exactly one JSON document" "true" "$(jx "$OUT" 'true')"
# The facade's gate log (registry row `ci-audit`) reports on stderr that a fake repo root is not a
# git work tree. That one line is the gate log's, not the audit's: everything else must be empty.
expect "03.1g the audit itself writes nothing on stderr" "" "$(printf '%s\n' "$ERR" | grep -v '^gate-log: not inside a git work tree, ci-audit (exit 0) was not logged$')"

# --- no_workflows: no .github, empty dir, only non-yaml files ---
mk_workdir O2 out-none; mkdir -p "$O2/.git"
audit "$O2" --json
expect "03.2 repo without .github: exit 0" "0" "$RC"
expect "03.2b status no_workflows" "no_workflows" "$(jx "$OUT" 'j.status')"
expect "03.2c exactly one finding, CI-009 info" '[{"id":"CI-009","severity":"info"}]' "$(jx "$OUT" 'j.findings.map(f => ({id: f.id, severity: f.severity}))')"
expect "03.2d counts: info 1, nothing else" '{"error":0,"warn":0,"info":1,"waived":0}' "$(jx "$OUT" 'j.counts')"
expect "03.2e files empty" "[]" "$(jx "$OUT" 'j.files')"
mk_repo O3 out-none-dir
printf '# readme\n' > "$O3/.github/workflows/README.md"
audit "$O3" --json
expect "03.2f empty workflows dir (non-yaml file only): no_workflows, exit 0" "no_workflows|0" "$(jx "$OUT" 'j.status')|$RC"
audit "$O3" --json --fail-on warn
expect "03.2g CI-009 is info: --fail-on warn still exits 0" "0" "$RC"

# --- partial parse: one unparseable file, the other is still audited (planted rules hook proves it) ---
mk_repo O4 out-partial
cp "$CASES/03-output/anchor.yml" "$O4/.github/workflows/a-anchor.yml"
cp "$CASES/03-output/ok.yml" "$O4/.github/workflows/b-ok.yml"
audit "$O4" --json
expect "03.3 one unparseable file: exit 1" "1" "$RC"
expect "03.3b both files listed, sorted, with parsed flags" '[{"path":".github/workflows/a-anchor.yml","parsed":false},{"path":".github/workflows/b-ok.yml","parsed":true}]' "$(jx "$OUT" 'j.files')"
expect "03.3c CI-000 for the first file only, with its line" '[["CI-000",".github/workflows/a-anchor.yml",2]]' "$(jx "$OUT" 'j.findings.map(f => [f.id, f.file, f.line])')"
expect "03.3d status findings" "findings" "$(jx "$OUT" 'j.status')"
expect "03.3e counts: one error" '{"error":1,"warn":0,"info":0,"waived":0}' "$(jx "$OUT" 'j.counts')"
mk_libcopy L21 out-partial-hook
cat > "$L21/ci-audit-rules.cjs" <<'JS'
exports.evaluate = (wf) => [{ id: 'CI-903', severity: 'warn', line: 1, message: 'hook saw ' + wf.path }];
JS
lib_audit_stubbed "$L21" "$O4" --json
expect "03.3f the valid file is still audited, the unparsed one is not handed to the rules" '[["CI-000",".github/workflows/a-anchor.yml"],["CI-903",".github/workflows/b-ok.yml"]]' "$(jx "$OUT" 'j.findings.map(f => [f.id, f.file])')"

# --- documented hook interface: what the rules module receives ---
mk_libcopy L22 out-shape-hook
cat > "$L22/ci-audit-rules.cjs" <<JS
const fs = require('fs');
exports.evaluate = (wf) => {
  fs.writeFileSync('$WORK/hook-shape.json', JSON.stringify({
    keys: Object.keys(wf), path: wf.path, parsed: wf.parsed, onKey: Object.keys(wf.value)[1],
    commentCount: wf.comments.length, hasText: wf.text.includes('name: ok'),
    nodeKind: wf.node && wf.node.t, line: require('./ci-yaml.cjs').lineOf(wf.node, ['jobs', 'a', 'timeout-minutes']),
  }));
  return [];
};
JS
lib_audit_stubbed "$L22" "$O1" --json
expect "03.4 rules hook gets {path, parsed, value, node, comments, text}" '{"keys":["path","parsed","value","node","comments","text"],"path":".github/workflows/ok.yml","parsed":true,"onKey":"on","commentCount":0,"hasText":true,"nodeKind":"m","line":7}' "$(cat "$WORK/hook-shape.json")"

# --- determinism: byte-identical runs, and hook order cannot leak into the output ---
mk_repo O5 out-det
cp "$CASES/03-output/anchor.yml" "$O5/.github/workflows/z-anchor.yml"
cp "$CASES/03-output/ok.yml" "$O5/.github/workflows/ok.yaml"
cp "$CASES/03-output/ok.yml" "$O5/.github/workflows/m.yml"
audit_file "$O5" "$WORK/det-1.json" --json; r1=$RC
audit_file "$O5" "$WORK/det-2.json" --json; r2=$RC
cmp -s "$WORK/det-1.json" "$WORK/det-2.json" && [[ "$r1" == "$r2" ]] && ok "03.5 two runs on the same tree: byte-identical JSON" || bad "03.5 JSON differs between runs"
audit_file "$O5" "$WORK/det-1.txt"; audit_file "$O5" "$WORK/det-2.txt"
cmp -s "$WORK/det-1.txt" "$WORK/det-2.txt" && ok "03.5b two runs: byte-identical text" || bad "03.5b text differs between runs"
expect "03.5c files are sorted by name" '[".github/workflows/m.yml",".github/workflows/ok.yaml",".github/workflows/z-anchor.yml"]' "$(jx "$(cat "$WORK/det-1.json")" 'j.files.map(f => f.path)')"
mk_libcopy L23 out-order-a
mk_libcopy L24 out-order-b
cat > "$L23/ci-audit-rules.cjs" <<'JS'
exports.evaluate = () => [
  { id: 'CI-902', severity: 'warn', line: 9, message: 'm' }, { id: 'CI-901', severity: 'error', line: 2, message: 'm' },
  { id: 'CI-903', severity: 'info', line: 2, message: 'm' }, { id: 'CI-901', severity: 'error', line: 2, job: 'b', message: 'm' },
];
JS
cat > "$L24/ci-audit-rules.cjs" <<'JS'
exports.evaluate = () => [
  { id: 'CI-901', severity: 'error', line: 2, job: 'b', message: 'm' }, { id: 'CI-903', severity: 'info', line: 2, message: 'm' },
  { id: 'CI-901', severity: 'error', line: 2, message: 'm' }, { id: 'CI-902', severity: 'warn', line: 9, message: 'm' },
];
JS
lib_audit_stubbed "$L23" "$O5" --json; out_a="$OUT"
lib_audit_stubbed "$L24" "$O5" --json; out_b="$OUT"
[[ "$out_a" == "$out_b" ]] && ok "03.5d finding order does not depend on the order the hook returns them" || bad "03.5d output depends on hook order"
expect "03.5e findings sort by file, line, id, job" '["CI-901","CI-901","CI-903","CI-902"]' "$(jx "$out_a" 'j.findings.filter(f => f.file.endsWith("m.yml")).map(f => f.id)')"
expect "03.5f job-less finding sorts before the job-level one on the same line and id" '[null,"b"]' "$(jx "$out_a" 'j.findings.filter(f => f.file.endsWith("m.yml") && f.id === "CI-901").map(f => f.job === undefined ? null : f.job)')"

# --- text output: human text, no JSON, control characters neutralised ---
audit "$O5"
expect "03.6 text mode exits like json mode (1)" "1" "$RC"
[[ "$OUT" != "{"* ]] && ok "03.6b default output is human text, not JSON" || bad "03.6b default output starts with {"
expect_has "03.6c text names the rule id and file:line" "CI-000" "$OUT"
expect_has "03.6d text names counts" "error=1" "$OUT"
mk_repo O6 out-ctrl
cp "$CASES/03-output/anchor.yml" "$O6/.github/workflows/$(printf 'x\033[31my').yml"
audit "$O6"
if printf '%s' "$OUT" | grep -q "$(printf '\033')"; then bad "03.7 text output carries a raw ESC from a file name"; else ok "03.7 text output carries no raw ESC from a hostile file name"; fi
audit "$O6" --json
expect "03.7b json keeps the name as data (escaped by JSON)" "1" "$(jx "$OUT" 'j.files.filter(f => f.path.includes("\u001b")).length')"
