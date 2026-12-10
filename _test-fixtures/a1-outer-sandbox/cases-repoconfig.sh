#!/usr/bin/env bash
# The repo's own .a1/verify.json (spec 043 Wave 6, FR-022): it declares outer_sandbox {required: false, network: "off", tmp_prefixes: []} (a1-specforge
# stays unenforced until its full run inside the hull is green; the declaration makes the opt-in a one-key change) and keeps the sandbox-counter-test
# command that skips unless A1_OUTER_SANDBOX=1. The check drives the REAL checkOuterSandbox of verify-base.cjs on the real file; the timeout rule of FR-010
# (timeout_ms = ceil(max shard seconds x 1500)) is checked by _test-fixtures/a1-verify/check-timeout.cjs (it is a gate of the verify suite).
# Sourced by run-tests.sh (uses ok, bad, check, mk_workdir, REPO_ROOT).
#
# Mutant arms (a scratch copy of the file; the check must go red): the key removed, required true, a prefix declared, the counter test dropped.

# rc_check <verify.json path> <label suffix>: one PASS or FAIL line per property
rc_check() {
  local f=$1 sfx=$2 got
  got="$(node -e '
    const vb = require(process.argv[1] + "/_shared/lib/verify-base.cjs");
    const cfg = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
    let o; try { o = vb.checkOuterSandbox(cfg, "repo"); } catch (e) { process.stdout.write("bad:" + e.message); process.exit(0); }
    const cmds = (cfg.commands || []).filter((c) => c.id === "_test-fixtures/lib/sandbox-counter-test.sh");
    const guard = cmds.length === 1 && cmds[0].argv.join(" ").includes("A1_OUTER_SANDBOX");
    process.stdout.write(JSON.stringify({ o, guard }));' "$REPO_ROOT" "$f" 2>&1)"
  check "RC1 .a1/verify.json declares outer_sandbox with required false, network off and no prefix$sfx" "$([[ "$got" == *'"o":{"required":false,"network":"off","tmp_prefixes":[]}'* ]]; echo $?)" "got: $got"
  check "RC2 the sandbox-counter-test command is kept and skips unless A1_OUTER_SANDBOX=1$sfx" "$([[ "$got" == *'"guard":true'* ]]; echo $?)" "got: $got"
}
rc_check "$REPO_ROOT/.a1/verify.json" ""

rc_mutant() { # rc_mutant <name> <node expression over cfg that edits it>
  local d out; mk_workdir d "rc-mutant"
  node -e 'const fs = require("fs"); const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); (new Function("cfg", process.argv[2]))(cfg); fs.writeFileSync(process.argv[3], JSON.stringify(cfg));' "$REPO_ROOT/.a1/verify.json" "$2" "$d/verify.json" || exit 2
  out="$(rc_check "$d/verify.json" " [mutant]" 2>&1)"
  case "$out" in *"FAIL  RC"*) ok "RC mutant $1: the check goes red" ;; *) bad "RC mutant $1: the check stayed green" ;; esac
}
rc_mutant "outer_sandbox key removed" 'delete cfg.outer_sandbox'
rc_mutant "required true" 'cfg.outer_sandbox.required = true'
rc_mutant "a prefix declared" 'cfg.outer_sandbox.tmp_prefixes = ["/var/tmp/x"]'
rc_mutant "network on" 'cfg.outer_sandbox.network = "on"'
rc_mutant "counter test dropped" 'cfg.commands = cfg.commands.filter((c) => !c.id.includes("sandbox-counter-test"))'
