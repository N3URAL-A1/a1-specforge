# Sourced by run-tests.sh after cases-outer-sandbox.sh (spec 043 Wave 5, FR-015..FR-018): `verify run` with the trusted base config
# `outer_sandbox.required: true` starts every command through the hull. The hull here is a RECORDING STUB placed in a copy of _shared
# (TOOLS points there): it logs its argv and a few environment values, then runs the command after the second `--` in the directory it was given,
# or fails the way the real hull does (exit 97/99 with an `outer-sandbox:` line) when STUB_HULL_RC is set. The real hull is exercised by
# a1-outer-sandbox/cases-activation.sh. Not named run*.sh on purpose. Uses the suite helpers and or_proj/or_ran from cases-outer-sandbox.sh.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   hull not applied on the base side            -> HR1c          required ignored (no hull at all)        -> HR1, HR1b
#   hull exit 97 not mapped                      -> HR3           opt-ins of the manual mode not dropped   -> HR4
#   fail-closed check removed                    -> HR2           cache key without the hull marker        -> HR6
#   hull line not required with a wrapper        -> HW3           hull exit taken for the wrapper's        -> HW4
#   hull option order changed (wrapper before)   -> HW1           wrapper export not bound read-only       -> HW1

# hr_tools: a copy of _shared with the recording stub as the hull; sets TOOLS and HR_LOG
hr_tools() {
  local d; mk_workdir d "hr-shared"; cp -r "$(dirname "$TOOLS")" "$d/_shared" || exit 2   # the _shared TOOLS points at (a mutant copy under or_mutant)
  printf '%s\n' '#!/usr/bin/env bash' \
    'log=${HR_LOG:?}; { echo "ARGV $*"; echo "ENV net=${A1_OUTER_NETWORK-} gh=${A1_OUTER_GH-} secs=${A1_TEST_SECS-}"; } >> "$log"' \
    'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' \
    'if [ -n "${STUB_HULL_RC:-}" ]; then echo "outer-sandbox: stub failure for the test" >&2; exit "$STUB_HULL_RC"; fi' \
    'cd "$dir" && exec "$@"' > "$d/_shared/bin/outer-sandbox.sh" || exit 2
  chmod +x "$d/_shared/bin/outer-sandbox.sh"
  TOOLS="$d/_shared/a1-tools.cjs"; HR_LOG="$d/hull.log"; export HR_LOG; : > "$HR_LOG"
}
hr_proj() { or_proj "$1" "$2"; wcommit_head; hr_tools; }   # hr_proj <label> <outer_sandbox json>
hr_calls() { grep -c '^ARGV ' "$HR_LOG"; }

hr_run() {
  hr_proj hr1 '{"required":true}'
  vrun "$P" --base main
  check_rc "HR1 required true, a stub hull: the run passes" 0
  hr_calls >/dev/null; local want; want=$([[ "$(hr_calls)" -ge 2 ]] && grep -q -- "--rw-path .* -- ./bin/ok" "$HR_LOG" && echo y || echo n)
  [[ "$want" = y ]] && ok "HR1b the argv is [hull dir options -- ./bin/ok] with a --rw-path scratch dir" || bad "HR1b hull log: $(cat "$HR_LOG")"
  grep -q -- "^ARGV [^ ]* --config-repo " "$HR_LOG" && ok "HR1c the snapshot side (base) is run as a plain dir with --config-repo" || bad "HR1c no --config-repo line: $(cat "$HR_LOG")"
  or_ran && ok "HR1d the command itself ran (through the stub)" || bad "HR1d the command did not run"
  hr_proj hr1e '{"required":false}'
  vrun "$P" --base main
  check "HR1e required false: no hull is started, the run passes" 0 'j.verdict' "pass"
  [[ "$(hr_calls)" -eq 0 ]] && ok "HR1f required false: 0 hull calls" || bad "HR1f hull called: $(cat "$HR_LOG")"
}
hr_run

hr_closed() {
  hr_proj hr2 '{"required":true}'; rm -f "$(dirname "$TOOLS")/bin/outer-sandbox.sh"
  vrun "$P" --base main
  check "HR2 required true and no hull file: outer_sandbox_unavailable, nothing ran" 2 'j.error' "outer_sandbox_unavailable"
  or_ran && bad "HR2b a command ran outside the hull" || ok "HR2b nothing ran"
  hr_proj hr3 '{"required":true}'
  STUB_HULL_RC=97 vrun "$P" --base main
  check "HR3 the hull exits 97: outer_sandbox_unavailable naming the exit code, never a bare run" 2 'j.error+"/"+/97/.test(j.message)' "outer_sandbox_unavailable/true"
  or_ran && bad "HR3b the command ran after a hull failure" || ok "HR3b the command was not run"
  hr_proj hr3c '{"required":true}'
  STUB_HULL_RC=99 vrun "$P" --base main
  check "HR3c the hull exits 99 (no sandbox): outer_sandbox_unavailable" 2 'j.error' "outer_sandbox_unavailable"
}
hr_closed

hr_env() {
  hr_proj hr4 '{"required":true}'
  A1_OUTER_SANDBOX=1 A1_OUTER_NETWORK=1 A1_OUTER_GH=1 vrun "$P" --base main
  check_rc "HR4 the maintainer opt-ins and A1_OUTER_SANDBOX=1 in the environment: the run still goes through the hull" 0
  grep -q '^ENV net= gh= secs=[0-9]' "$HR_LOG" && [[ "$(hr_calls)" -ge 2 ]] && ok "HR4b the hull saw no A1_OUTER_NETWORK / A1_OUTER_GH, and a time cap" || bad "HR4b env log: $(grep '^ENV' "$HR_LOG")"
}
hr_env

hr_hash() {
  local k; k="$(node -e '
    const vb = require(process.argv[1] + "/lib/verify-base.cjs");
    const c = { id: "a", argv: ["./bin/ok"], kind: "none", timeoutMs: 60000 };
    const plain = vb.commandHash([c], "e"), hull = vb.commandHash([{ ...c, hull: { configRef: "abc" } }], "e"), other = vb.commandHash([{ ...c, hull: { configRef: "def" } }], "e");
    process.stdout.write([plain !== hull, hull !== other].join());' "$(dirname "$TOOLS")" 2>&1)"
  [[ "$k" == "true,true" ]] && ok "HR6 the cache key of a hull command differs from the same command without one and follows the config ref (the no-hull key is pinned by W10)" || bad "HR6 got $k"
}
hr_hash

hr_runner() {
  hr_tools
  local k; k="$(node -e '
    const r = require(process.argv[1] + "/lib/verify-runner-path.cjs");
    const c = { id: "a", argv: ["node", "--test"], kind: "tap", timeoutMs: 60000 };
    const plan = { source: "verify.json", commands: [c], skipped: [] };
    const free = r.eligibility(plan, [c]).why !== "outer_sandbox_required", hulled = r.eligibility({ ...plan, commands: [{ ...c, hull: {} }] }, [c]);
    process.stdout.write([free, hulled.ok, hulled.why].join());' "$(dirname "$TOOLS")" 2>&1)"
  [[ "$k" == "true,false,outer_sandbox_required" ]] && ok "HR7 the base-runner path (starts ids itself) is never taken for a hull plan; the same plan without a hull is not refused for that reason" || bad "HR7 got $k"
}
hr_runner

# FR-018 (Reinhard M1): a declared 037 wrapper plus `required: true`. The stub hull logs its argv; the argv must be [hull..., --, ...wrapper.argv, --, ...argv] on the base AND the head
# side with the same caps, the wrapper export root is bound read-only (--ro-path equals the directory the wrapper runs from), and the two exits 97 are told apart by the hull's own line:
# the wrapper's exit 97 without a hull line is wrapper_refused, a hull line with exit 97 is outer_sandbox_unavailable.
hw_proj() { # hw_proj <label> [wrapper script body]: wrapper project (recording bin/wrap, or the given body, committed on main) with a required hull and the stub hull
  HW_BODY="${2:-}"; WSETUP_HOOK='[[ -z "$HW_BODY" ]] || printf "#!/usr/bin/env bash\n%s\n" "$HW_BODY" > "$P/bin/wrap"'
  wsetup "$1" "{\"wrapper\":$WAP,\"outer_sandbox\":{\"required\":true},\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"; unset WSETUP_HOOK
  wcommit_head; hr_tools
}
hw_argv() {
  hw_proj hw1
  vrun "$P" --base main
  check_rc "HW1 wrapper and required hull: the run passes" 0
  local lines n_ok n_caps
  lines="$(grep '^ARGV ' "$HR_LOG")"
  n_ok="$(printf '%s\n' "$lines" | grep -c -- ' --rw-path [^ ]* -- [^ ]*/wrap -- \./bin/ok$')"
  [[ "$n_ok" -ge 2 && "$(printf '%s\n' "$lines" | wc -l)" -eq "$n_ok" ]] && ok "HW1b every hull call is [hull dir options -- <wrapper> -- ./bin/ok]: base and head side ($n_ok calls)" || bad "HW1b hull argv: $lines"
  n_caps="$(grep '^ENV ' "$HR_LOG" | sort -u | wc -l | tr -d ' ')"
  [[ "$n_caps" -eq 1 ]] && ok "HW1c both sides run with the same caps (one distinct ENV line)" || bad "HW1c ENV lines: $(grep '^ENV ' "$HR_LOG" | sort -u)"
  local want got
  while IFS= read -r want; do
    got="$(printf '%s' "$want" | sed -n 's/.* --ro-path \([^ ]*\) .* -- \([^ ]*\)\/wrap -- .*/\1 \2/p')"
    [[ -n "$got" && "${got% *}" = "${got#* }" ]] || { bad "HW1d --ro-path is not the directory of the wrapper: $want"; return 0; }
  done <<< "$lines"
  ok "HW1d on every call --ro-path equals the directory the wrapper runs from (the private wrapper export, read-only)"
  [[ "$(wlog | tr ';' '\n' | grep -c '^base|wrap')" -ge 1 && "$(wlog | tr ';' '\n' | grep -c '^head|wrap')" -ge 1 ]] && ok "HW1e the wrapper really ran on both sides (it logged base| and head|)" || bad "HW1e wrapper log: $(wlog)"
}
hw_argv

hw_exits() {
  hw_proj hw3 'exit 97'
  vrun "$P" --base main
  check "HW3 the WRAPPER exits 97 and the hull says nothing: wrapper_refused (037), not outer_sandbox_unavailable" 2 'j.error' "wrapper_refused"
  hw_proj hw4 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"'
  STUB_HULL_RC=97 vrun "$P" --base main
  check "HW4 the HULL exits 97 (its own line on stderr) with a wrapper declared: outer_sandbox_unavailable" 2 'j.error' "outer_sandbox_unavailable"
  hw_proj hw5 'exit 98'
  vrun "$P" --base main
  check "HW5 the wrapper exits 98: wrapper_refused as well" 2 'j.error' "wrapper_refused"
}
hw_exits

hr_mutant() { # hr_mutant <name> <fn> <label> <lib file> <anchor> <replacement>
  or_mutant "$@"
}
hr_mutant "hull dropped on the plain (snapshot) side" hr_run HR1c verify-wrapper.cjs "...(plain ? ['--config-repo', cmd.hull.project] : [])" "''"
hr_mutant "required ignored" hr_run HR1 verify-wrapper.cjs "if (outer.required !== true && !named) return null;" "return null;"
hr_mutant "hull exit not mapped" hr_closed HR3 verify-wrapper.cjs "if (!hullFailed(cmd, r, stderrHead)) return;" "return;"
hr_mutant "fail-closed check removed" hr_closed HR2 verify-wrapper.cjs "throw new VerifyError('outer_sandbox_unavailable', 'the outer sandbox hull (_shared" "return process.execPath; throw new VerifyError('outer_sandbox_unavailable', 'the outer sandbox hull (_shared"
hr_mutant "opt-ins not dropped" hr_env HR4 verify-wrapper.cjs "const HULL_ENV_DROP = Object.freeze(['A1_OUTER_NETWORK', 'A1_OUTER_GH', 'A1_OUTER_GH_DIR', 'A1_OUTER_HOST_PATH']);" "const HULL_ENV_DROP = Object.freeze([]);"
hr_mutant "hull marker missing from the key" hr_hash HR6 verify-base.cjs "return c.hull ? [...key, { outer_sandbox: c.hull.configRef }] : key;" "return key;"
hr_mutant "runner path taken for a hull plan" hr_runner HR7 verify-runner-path.cjs "some((c) => c.hull)) return" "some((c) => c.hull && false)) return"
hr_mutant "hull line not required with a wrapper" hw_exits HW3 verify-wrapper.cjs "HULL_EXITS.includes(r.status) && HULL_MESSAGE_RE.test(stderrHead)" "HULL_EXITS.includes(r.status)"
hr_mutant "hull exit taken for the wrapper's" hw_exits HW4 verify-wrapper.cjs "if (!hullFailed(cmd, r, stderrHead)) return;" "return;"
hr_mutant "wrapper export not bound read-only" hw_argv HW1 verify-wrapper.cjs "...(exportRoot ? ['--ro-path', exportRoot] : [])" "''"
hr_mutant "wrapper placed before the hull options" hw_argv HW1 verify-wrapper.cjs "return [cmd.hull.bin, cwd, ...opts, ARGV_SEPARATOR, ...inner];" "return [cmd.hull.bin, cwd, ARGV_SEPARATOR, ...inner, ...opts];"
