#!/usr/bin/env bash
# Guard lint for the destructive payloads of this suite (spec 043 Wave 6, FR-020): every payload and exploit replay script in
# _test-fixtures/a1-outer-sandbox/ starts with the sandbox-only guard `[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2`. Two checks per file:
#   static   the first command line of the file is exactly the guard
#   dynamic  the file is RUN outside any hull (cleared environment, an empty scratch dir as cwd): exit 2, nothing created or changed
# The dynamic check drives the real script, so a guard that is present but ineffective (a typo, a wrong test) is caught too.
# Sourced by run-tests.sh (uses ok, bad, check, mk_workdir, SUITE_DIR).
#
# Not payloads, named on purpose: stub-wrapper.sh (the suite's wrapper stand-in, only execs), poc/p3-wrapper.sh (a wrapper that only execs),
# net-host.py (the host-side listener of the network cases, runs outside the hull by design), real-hull.sh (a sourced helper).
#
# Mutant arm (a scratch copy of a payload without its guard line; the dynamic check must go red): GL3.

GL_GUARD='[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2'
GL_NOT_PAYLOAD=(stub-wrapper.sh poc/p3-wrapper.sh)

# gl_files <dir>: payload scripts of that dir, relative names
gl_files() { (cd "$1" && ls payload-*.sh poc/*.sh 2>/dev/null | sort) | grep -vxF "$(printf '%s\n' "${GL_NOT_PAYLOAD[@]}")"; }

# gl_first_command <file>: the first line that is not blank and not a comment
gl_first_command() { grep -v '^[[:space:]]*\(#\|$\)' "$1" | head -1; }

# gl_run_one <dir> <rel>: runs the payload outside a hull in an empty scratch cwd; prints "<rc> <entries left in the cwd>"
gl_run_one() {
  local scratch rc n
  mk_workdir scratch "gl-run"
  ( cd "$scratch" && env -i PATH="$PATH" HOME="$scratch" bash "$1/$2" x y z >/dev/null 2>&1 ); rc=$?
  n="$(find "$scratch" -mindepth 1 | wc -l)"
  echo "$rc $n"
}

# gl_check <dir>: the static and the dynamic check of every payload of <dir>
gl_check() {
  local dir=$1 f res
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    check "GL1 $f: the first command line is the sandbox-only guard" "$([[ "$(gl_first_command "$dir/$f")" == "$GL_GUARD" ]]; echo $?)" "first command: $(gl_first_command "$dir/$f")"
    res="$(gl_run_one "$dir" "$f")"
    check "GL2 $f: outside a hull it exits 2 and changes nothing" "$([[ "$res" == "2 0" ]]; echo $?)" "rc and entries left: $res"
  done < <(gl_files "$dir")
}
gl_check "$SUITE_DIR"
check "GL0 the lint found payload scripts to check (at least 8)" "$([[ "$(gl_files "$SUITE_DIR" | wc -l)" -ge 8 ]]; echo $?)"

# GL3 mutant: a payload copy without its guard line must be caught by both checks
gl_mutant() {
  local mdir out
  mk_workdir mdir "gl-mutant"
  cp "$SUITE_DIR/payload-gitmeta.sh" "$mdir/payload-gitmeta.sh" || exit 2
  sed '/A1_OUTER_SANDBOX:-/d' "$mdir/payload-gitmeta.sh" > "$mdir/payload-gitmeta.new" && mv "$mdir/payload-gitmeta.new" "$mdir/payload-gitmeta.sh" || exit 2
  out="$(gl_check "$mdir" 2>&1)"
  case "$out" in
    *"FAIL  GL1 payload-gitmeta.sh"*"FAIL  GL2 payload-gitmeta.sh"*) ok "GL3 mutant: a payload without its guard goes red in the static and the dynamic check" ;;
    *) bad "GL3 mutant: a payload without its guard did not go red" "$(printf '%s\n' "$out" | head -4)" ;;
  esac
}
gl_mutant
