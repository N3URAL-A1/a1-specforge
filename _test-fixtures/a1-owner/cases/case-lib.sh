#!/usr/bin/env bash
# a1-owner case: the case runner itself (review NIT). A node test that exits 0 and prints no PASS line must be red, a test that
# prints one PASS line must stay green. The runner is driven in a subshell with ok/bad replaced by recorders; scratch via lib/tmp.sh.
mk_workdir CL_DIR case-lib-selftest
: > "$CL_DIR/empty.cjs"
printf '%s\n' "console.log('PASS  one real result');" > "$CL_DIR/one.cjs"
printf '%s\n' "console.log('no marker at all');" > "$CL_DIR/noise.cjs"
printf '%s\n' "console.log('FAIL  boom'); process.exit(1);" > "$CL_DIR/red.cjs"
cl_drive() { # <file> -> prints the recorder lines of owner_case_run for that test file
  ( . "$SUITE/fixtures/case-lib.sh"; ok() { echo "OK:$1"; }; bad() { echo "BAD:$1"; }; FIXTURES="$CL_DIR"; owner_case_run selftest "$1" )
}
case "$(cl_drive empty.cjs)" in *"BAD:selftest: the test process exited 0 but printed no PASS line"*) ok "case-lib: a test that exits 0 with no PASS line is red (empty file)" ;; *) bad "case-lib: an empty test is not red: $(cl_drive empty.cjs)" ;; esac
case "$(cl_drive noise.cjs)" in *"BAD:selftest: the test process exited 0 but printed no PASS line"*) ok "case-lib: output without any PASS line is red" ;; *) bad "case-lib: noise-only test is not red" ;; esac
r="$(cl_drive one.cjs)"; case "$r" in *"OK:selftest: one real result"*) case "$r" in *BAD:*) bad "case-lib: a test with a PASS line produced a BAD: $r" ;; *) ok "case-lib: a test with a PASS line stays green" ;; esac ;; *) bad "case-lib: the PASS line was not reported: $r" ;; esac
case "$(cl_drive red.cjs)" in *"BAD:selftest: boom"*) ok "case-lib: a FAIL line stays red" ;; *) bad "case-lib: a FAIL line was not reported" ;; esac
