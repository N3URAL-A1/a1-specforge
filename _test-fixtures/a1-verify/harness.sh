# Shared harness of the a1-verify runners (run-tests.sh and run-hull.sh): environment, tmp workdir, vrun/check helpers, newproj/seal/cfg/stub.
# Sourced, never run, after the runner sourced lib/tmp.sh (the lint wants that line in the entry itself). Split out of run-tests.sh in spec 043 (the hull cases got their own runner to keep every runner under the 120 s budget).
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
CORPUS="$REPO_ROOT/_test-fixtures/a1-verify/corpus"

mk_workdir WORK a1-verify
# node snippets delete through safe-tmp.cjs (rmTree) as children of this suite: opt in once, the guard checks the parent chain
FXLIB_CJS="$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/safe-tmp.cjs"; export FXLIB_CJS
a1_fx_child_env
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/vlock.sh"
vlock_private "$WORK"   # review fix (Reinhard 2): a direct run never waits on the real per-uid lock

export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export A1_FX_CORPUS="$CORPUS"

pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }

g() { local d="$1"; shift; git -C "$d" -c commit.gpgsign=false -c user.name=t -c user.email=t@t "$@"; }

# vrun <proj> [args...] -> OUT (stdout), ERR, RC. cwd = project; --phase keeps stderr clean (Q15).
vrun() {
  local p="$1"; shift
  OUT="$(cd "$p" && node "$TOOLS" verify run --project "$p" --phase fx "$@" 2>"$WORK/err")"; RC=$?
  ERR="$(cat "$WORK/err")"
}
vcheck() { OUT="$(node "$TOOLS" verify check "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }

js() { # expression over j; "stmt; expr" form returns the last expression
  node -e '
    const j=JSON.parse(process.argv[1]); const e=process.argv[2]; const i=e.lastIndexOf("; ");
    const body = i < 0 ? "return (" + e + ")" : e.slice(0, i + 1) + " return (" + e.slice(i + 2) + ")";
    process.stdout.write(String(new Function("j", body)(j)));' "$OUT" "$1" 2>&1; }
check() { # check <label> <want-rc> <js expr over j> <want>
  local got; got="$(js "$3")"
  if [[ "$RC" -eq "$2" && "$got" == "$4" ]]; then ok "$1"; else bad "$1 (rc=$RC want=$2; got=$got want=$4; err=$ERR)"; fi
}
check_rc() { if [[ "$RC" -eq "$2" ]]; then ok "$1"; else bad "$1 (rc=$RC want=$2; out=$OUT err=$ERR)"; fi; }

# newproj <label> -> $P: git repo on main with one source file and a README (not yet committed)
newproj() {
  P="$WORK/$1"; a1_fx_rm_tree "${P:?}"; mkdir -p "$P/src" "$P/bin" "$P/.a1"
  git -C "$P" init -q -b main
  printf 'module.exports = 1;\n' > "$P/src/app.js"; printf '# demo\n' > "$P/README.md"
}
# seal: commit the set-up on main, continue on branch feat
seal() { g "$P" add -A; g "$P" commit -q -m base; g "$P" checkout -q -b feat; }
cfg() { printf '%s\n' "$1" > "$P/.a1/verify.json"; }
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$P/bin/$1"; chmod +x "$P/bin/$1"; }
