# Part 04 (Wave 1) — file discovery and the read guards (FR-005, FR-006 CI-000; AC-032-2.4).
# Edge cases of this wave: symlink-out and symlinked-dir expect CI-000 and no file content in the output.
# Sourced by run-tests.sh.

MARKER="SECRET_MARKER_8f3a1c"

# --- non-recursive, only .yml / .yaml ---
mk_repo F1 files-scope
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/a.yml"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/b.yaml"
mkdir -p "$F1/.github/workflows/sub" "$F1/.github/workflows-other"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/sub/nested.yml"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows-other/other.yml"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/c.yml.bak"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/D.YML"
cp "$CASES/04-files/ok.yml" "$F1/.github/workflows/e.txt"
cp "$CASES/04-files/ok.yml" "$F1/other.yml"
audit "$F1" --json
expect "04.1 only <root>/.github/workflows/*.yml and *.yaml, non-recursive" '[".github/workflows/a.yml",".github/workflows/b.yaml"]' "$(jx "$OUT" 'j.files.map(f => f.path)')"
expect "04.1b both parsed, exit 0" "0|true,true" "$RC|$(jx "$OUT" 'j.files.map(f => f.parsed).join(",")')"

# --- symlink-out: a file symlink leaving the repo ---
mk_workdir OUTSIDE files-outside
printf 'name: leaked\n# %s\non: push\n' "$MARKER" > "$OUTSIDE/evil.yml"
mk_repo F2 files-symlink-out
ln -s "$OUTSIDE/evil.yml" "$F2/.github/workflows/link.yml"
audit "$F2" --json
expect "04.2 symlink-out: CI-000, exit 1" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"
expect "04.2b symlink-out: file listed as not parsed" '[{"path":".github/workflows/link.yml","parsed":false}]' "$(jx "$OUT" 'j.files')"
expect_lacks "04.2c symlink-out: no file content in the output" "$MARKER" "$OUT$ERR"
audit "$F2"
expect_lacks "04.2d symlink-out: no file content in the text output" "$MARKER" "$OUT$ERR"
expect_lacks "04.2e symlink-out: the target path is not echoed" "$OUTSIDE" "$OUT$ERR"

# a symlink to a file INSIDE the repo is read (realpath stays under the root)
mk_repo F3 files-symlink-in
cp "$CASES/04-files/ok.yml" "$F3/real.yml"
ln -s ../../real.yml "$F3/.github/workflows/inner.yml"
audit "$F3" --json
expect "04.3 symlink to a file inside the repo is parsed" "0|true" "$RC|$(jx "$OUT" 'j.files[0].parsed')"
# a dangling symlink
mk_repo F3b files-symlink-dangling
ln -s "$F3b/nope.yml" "$F3b/.github/workflows/dangling.yml"
audit "$F3b" --json
expect "04.3b dangling symlink: CI-000, exit 1" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"

# --- symlinked-dir: .github/workflows (or .github) itself a symlink ---
mk_workdir OUTDIR files-outdir; printf 'name: leaked\n# %s\non: push\n' "$MARKER" > "$OUTDIR/w.yml"
mk_workdir F4 files-symlink-dir; mkdir -p "$F4/.git" "$F4/.github"
ln -s "$OUTDIR" "$F4/.github/workflows"
audit "$F4" --json
expect "04.4 symlinked-dir: CI-000, exit 1" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"
expect "04.4b symlinked-dir: nothing inside it is listed or read" '[".github/workflows"]' "$(jx "$OUT" 'j.files.map(f => f.path)')"
expect_lacks "04.4c symlinked-dir: no file content in the output" "$MARKER" "$OUT$ERR"
expect_has "04.4a symlinked-dir: the message says why (symlink), not a generic error" "symlink" "$(jx "$OUT" 'j.findings[0].message')"
expect "04.4d symlinked-dir: status is findings, not no_workflows" "findings" "$(jx "$OUT" 'j.status')"
mk_workdir F5 files-symlink-gh; mkdir -p "$F5/.git"
mkdir -p "$OUTDIR/gh/workflows"; cp "$CASES/04-files/ok.yml" "$OUTDIR/gh/workflows/a.yml"
ln -s "$OUTDIR/gh" "$F5/.github"
audit "$F5" --json
expect "04.4e symlinked .github: CI-000, exit 1" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"
mk_workdir F5b files-symlink-dir-inside; mkdir -p "$F5b/.git/" "$F5b/.github" "$F5b/real-wf"
cp "$CASES/04-files/ok.yml" "$F5b/real-wf/a.yml"; ln -s ../real-wf "$F5b/.github/workflows"
audit "$F5b" --json
expect "04.4f symlinked workflows dir pointing inside the repo is refused too (one rule, fail-closed)" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"

# --- size cap: 1 MiB is the last allowed size, one byte more is CI-000 and not read ---
mk_repo F6 files-size
node -e '
const fs = require("fs"); const base = "name: big\non: push\n#";
const pad = (n) => base + "x".repeat(n - base.length - 1) + "\n";
fs.writeFileSync(process.argv[1] + "/exact.yml", pad(1048576));
fs.writeFileSync(process.argv[1] + "/over.yml", pad(1048577));
' "$F6/.github/workflows"
expect "04.5 fixture sizes are exactly 1048576 and 1048577" "1048576 1048577" "$(wc -c < "$F6/.github/workflows/exact.yml" | tr -d ' ') $(wc -c < "$F6/.github/workflows/over.yml" | tr -d ' ')"
audit "$F6" --json
expect "04.5b exactly 1 MiB is read, one byte more is not" '[{"path":".github/workflows/exact.yml","parsed":true},{"path":".github/workflows/over.yml","parsed":false}]' "$(jx "$OUT" 'j.files')"
expect "04.5c over the cap: CI-000 on that file only" '[["CI-000",".github/workflows/over.yml"]]' "$(jx "$OUT" 'j.findings.map(f => [f.id, f.file])')"

# --- unreadable, not a regular file, not UTF-8, NUL ---
mk_repo F7 files-unreadable
cp "$CASES/04-files/ok.yml" "$F7/.github/workflows/locked.yml"; chmod 000 "$F7/.github/workflows/locked.yml"
if cat "$F7/.github/workflows/locked.yml" >/dev/null 2>&1; then
  ok "04.6 unreadable file: skipped, this runner can read mode 000 files (uid 0); the directory case below covers 'not read'"
else
  audit "$F7" --json
  expect "04.6 unreadable file: CI-000, exit 1" "1|CI-000" "$RC|$(jx "$OUT" 'j.findings[0].id')"
fi
chmod 600 "$F7/.github/workflows/locked.yml"
mk_repo F8 files-dir-named-yml
mkdir "$F8/.github/workflows/dir.yml"
audit "$F8" --json
expect "04.7 a directory named *.yml: CI-000, never read" "1|CI-000|false" "$RC|$(jx "$OUT" 'j.findings[0].id')|$(jx "$OUT" 'j.files[0].parsed')"
mk_repo F9 files-encoding
printf 'name: \xff\xfe broken\non: push\n' > "$F9/.github/workflows/latin.yml"
printf 'name: x\0\non: push\n' > "$F9/.github/workflows/nul.yml"
audit "$F9" --json
expect "04.8 invalid UTF-8 and a NUL byte are CI-000, both files listed unparsed" '[false,false]' "$(jx "$OUT" 'j.files.map(f => f.parsed)')"
expect "04.8b two CI-000 findings" '["CI-000","CI-000"]' "$(jx "$OUT" 'j.findings.map(f => f.id)')"

# --- static guard: the audit modules use only Node built-ins, no process, no network (FR-005) ---
# scan_forbidden <file> prints one line per forbidden use. Self-tested below on planted lines.
scan_forbidden() {
  node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
const BUILTIN_OK = new Set(["fs", "path", "node:fs", "node:path", "util", "node:util", "os", "node:os"]);
const out = [];
src.split("\n").forEach((line, i) => {
  const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, "");
  if (/child_process|execFile|execSync|spawn\(|spawnSync/.test(code)) out.push((i + 1) + ": process spawn");
  if (/\b(fetch|XMLHttpRequest|WebSocket)\b\s*\(|new\s+WebSocket/.test(code)) out.push((i + 1) + ": network api");
  const re = /require\(\s*([\x27"])([^\x27"]+)\1\s*\)|import\s*\(\s*([\x27"])([^\x27"]+)\3/g;
  let m;
  while ((m = re.exec(code))) {
    const t = m[2] || m[4];
    if (t.startsWith("./") || t.startsWith("../")) continue;
    if (!BUILTIN_OK.has(t)) out.push((i + 1) + ": require of " + t);
  }
});
process.stdout.write(out.join("\n"));
' "$1"
}
cat > "$WORK/planted-bad.cjs" <<'JS'
const cp = require('child_process');
const net = require("net");
const https = require('node:https');
const x = await fetch('http://example.invalid');
const ok = require('./ci-yaml.cjs');
const fine = require('fs');
JS
planted="$(scan_forbidden "$WORK/planted-bad.cjs")"
expect "04.9 matcher self-test: finds spawn, network require x2, fetch, and passes fs and relative requires" "1: process spawn|1: require of child_process|2: require of net|3: require of node:https|4: network api" "$(printf '%s' "$planted" | tr '\n' '|')"
hits=""; scanned=0
for f in "$LIB/ci-yaml.cjs" "$LIB/ci-cli.cjs" "$LIB"/ci-audit*.cjs; do
  [[ -f "$f" ]] || continue
  scanned=$((scanned + 1))
  h="$(scan_forbidden "$f")"
  [[ -z "$h" ]] || hits="$hits $(basename "$f"):[$h]"
done
expect "04.9b ci-yaml, ci-cli and ci-audit*.cjs: no process spawn, no network, only built-ins" "" "$hits"
[[ "$scanned" -ge 3 ]] && ok "04.9c the scan covered $scanned module files (at least ci-yaml, ci-cli, ci-audit)" || bad "04.9c the scan covered only $scanned files"
