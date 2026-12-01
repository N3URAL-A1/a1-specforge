#!/usr/bin/env bash
# Fixture suite: a1-ci-audit — CI cost guard (spec 036-ci-cost-guard, spec file 032).
#
# HARNESS ONLY (Wave 1, written once): helpers and the summary line. Every case lives in
# parts/NN-<group>.sh, sourced below in name order, so parallel waves never write the same file:
#   01-09 Wave 1 (CLI, parser, output shape, file handling)   10-39 Wave 2 (rules, waivers)
#   40-49 Wave 3 (template)   50-59 Wave 4 (docs-paths)   60 Wave 5   90-99 Wave 6
# Planted workflow files live under cases/<part>/.
#
# Isolation: the vault is unset (suites must never touch the real one), temp dirs come from
# lib/tmp.sh, git is never run by the audit itself (a repo root is a directory holding `.git`).
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
unset A1_VAULT_ROOT
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 LC_ALL=C

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE="$REPO_ROOT/_test-fixtures/a1-ci-audit"
CASES="$SUITE/cases"
LIB="$REPO_ROOT/_shared/lib"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"

mk_workdir WORK ci-audit

pass=0
fail=0
parts_loaded=0

ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }
expect() { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }
expect_has() { if [[ "$3" == *"$2"* ]]; then ok "$1"; else bad "$1 (missing '$2' in '${3:0:300}')"; fi; }
expect_lacks() { if [[ "$3" != *"$2"* ]]; then ok "$1"; else bad "$1 (found '$2')"; fi; }

# jx <json> <js-expr over j> — prints the value (strings raw, everything else as JSON).
jx() {
  node -e '
let j; try { j = JSON.parse(process.argv[1]); } catch (e) { process.stdout.write("UNPARSEABLE"); process.exit(0); }
let v; try { v = (new Function("j", "return (" + process.argv[2] + ")"))(j); } catch (e) { v = "EVAL_ERROR"; }
process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
' "$1" "$2"
}

# mk_repo <VAR> <label> — a fake repo root (a `.git` directory is enough) with .github/workflows.
mk_repo() {
  mk_workdir "$1" "$2"
  local d; eval "d=\${$1}"
  mkdir -p "$d/.git" "$d/.github/workflows"
}

# audit <dir> <args...> — runs `a1-tools ci audit` with cwd <dir>; sets RC, OUT, ERR.
audit() {
  local d="$1"; shift
  OUT="$(cd "$d" && node "$TOOLS" ci audit "$@" 2>"$WORK/stderr.txt")"; RC=$?
  ERR="$(cat "$WORK/stderr.txt")"
}

# audit_file <dir> <outfile> <args...> — same, stdout byte-exact into <outfile>; sets RC.
audit_file() {
  local d="$1" f="$2"; shift 2
  (cd "$d" && node "$TOOLS" ci audit "$@" >"$f" 2>"$WORK/stderr.txt"); RC=$?
}

# mk_libcopy <VAR> <label> [hook-source-dir...] — a copy of only the ci modules the audit needs, so
# a planted hook can replace ci-audit-rules.cjs / ci-audit-waiver.cjs without touching the real tree.
mk_libcopy() {
  mk_workdir "$1" "$2"
  local d; eval "d=\${$1}"
  cp "$LIB/ci-cli.cjs" "$LIB/ci-yaml.cjs" "$LIB/ci-audit.cjs" "$LIB/emit-exit.cjs" "$d/" 2>/dev/null
}

# lib_audit <libcopy> <repo> <args...> — drives the copied cmdCi in-process (no facade); sets RC, OUT, ERR.
lib_audit() {
  local l="$1" d="$2"; shift 2
  OUT="$(cd "$d" && node -e 'require(process.argv[1]).cmdCi("audit", process.argv.slice(2))' "$l/ci-cli.cjs" "$@" 2>"$WORK/stderr.txt")"; RC=$?
  ERR="$(cat "$WORK/stderr.txt")"
}

for part in "$SUITE"/parts/[0-9][0-9]-*.sh; do
  [[ -f "$part" ]] || continue
  . "$part"
  parts_loaded=$((parts_loaded + 1))
done
# A glob that matched nothing must not turn the suite green.
if [[ "$parts_loaded" -ge 4 ]]; then ok "harness: $parts_loaded parts loaded (at least the four Wave 1 parts)"; else bad "harness: only $parts_loaded parts loaded"; fi

printf '\nTotal: %d passed, %d failed\n' "$pass" "$fail"
[[ "$fail" -eq 0 ]]
