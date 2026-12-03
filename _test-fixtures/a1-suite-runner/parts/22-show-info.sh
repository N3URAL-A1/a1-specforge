# Part 22 (a1-fix timing-bound-followups, item C) — a green suite's INFO measurement lines reach the report only when
# A1_SUITE_SHOW_INFO=1 (set by .github/workflows/test.yml for the run-suites steps). Sourced by run-tests.sh.
# The "absent" case passes A1_SUITE_SHOW_INFO=0 explicitly: CI sets the variable for the outer run, and a nested runner would inherit it.
#
# Red-making changes (one production-code change each in a snapshot of bin/run-suites*.sh; each mapping below was measured):
#  no rs_print_info call in bin/run-suites.sh -> SI2, SI2b, SI3a, SI4a red
#  no `[ "${A1_SUITE_SHOW_INFO:-}" = 1 ] || return 0` guard -> SI1, SI1b red
#  RS_INFO_LINES=100000 (no cap) -> SI3b red · RS_INFO_WIDTH=100000 (no cut) -> SI4b red
#  unanchored regex (`INFO ` instead of `^[[:space:]]*INFO `) -> SI5 and SI3a red (the PASS line takes a slot of the cap)
#  no `! rs_result_failed` check -> SI6 red

mk_tree T_SI si
plant_suite "$T_SI" quiet/run-tests.sh 'echo "INFO  si-marker-short 12 ms"
echo "INFO  si-long $(printf "y%.0s" $(seq 1 400)) SIEND"
echo "PASS  si-not-info (a PASS line that mentions INFO  si-inline)"
i=1; while [ $i -le 45 ]; do echo "INFO  si-line $i"; i=$((i + 1)); done
echo "quiet: 1 passed, 0 failed"'
plant_suite "$T_SI" red/run-tests.sh 'echo "INFO  si-red-marker"; echo "FAIL  si-red-case"; echo "red: 0 passed, 1 failed"; exit 1'

RS_ENV_EXTRA="A1_SUITE_SHOW_INFO=0" rs_run "$T_SI"
assert_absent "SI1 without A1_SUITE_SHOW_INFO=1 no INFO line of a green suite is printed" "$RS_OUT" "si-marker-short"
assert_absent "SI1b no INFO heading either" "$RS_OUT" "INFO lines of"

RS_ENV_EXTRA="A1_SUITE_SHOW_INFO=1" rs_run "$T_SI"
assert_contains "SI2 with A1_SUITE_SHOW_INFO=1 the INFO line of the green suite is printed" "$RS_OUT" "si-marker-short 12 ms"
assert_contains "SI2b under a heading naming the suite" "$RS_OUT" "INFO lines of quiet/run-tests.sh:"
assert_contains "SI3a the 40th INFO line of a suite is shown (47 INFO lines planted: 2 + 45, cap 40)" "$RS_OUT" "si-line 38"
assert_absent "SI3b the 41st is not (cap of 40 lines per suite)" "$RS_OUT" "si-line 39"
assert_contains "SI4a a long INFO line is shown" "$RS_OUT" "INFO  si-long yyyy"
assert_absent "SI4b and cut to 300 characters" "$RS_OUT" "SIEND"
assert_absent "SI5 only lines that start with INFO count (a PASS line naming INFO is not one)" "$RS_OUT" "si-inline"
assert_absent "SI6 a red suite gets no INFO heading (its FAIL lines and tail are printed instead)" "$RS_OUT" "INFO lines of red/run-tests.sh"
