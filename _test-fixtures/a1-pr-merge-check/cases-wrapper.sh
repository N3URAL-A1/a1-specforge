# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, Wave 2.3: FR-004, FR-005, FR-006 at merge-check level).
# Uses the suite helpers: new_pr, mc, js, expect, g, WORK. Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Recording stub: bin/wrap appends `<its argv>` to $A1_FX_WLOG and execs the command after `--`; bin/mark.sh (a command without a
# wrapper) appends to $A1_FX_CLOG whenever it really runs. A merge-check that stops must leave both logs empty.
mw_files() { # mw_files <wrapper-body>: wrapper + marker command committed at the base
  printf '#!/usr/bin/env bash\n%s\n' "$1" > "$P/bin/wrap"
  printf '#!/usr/bin/env bash\necho ran >> "${A1_FX_CLOG:?}"\n' > "$P/bin/mark.sh"
  chmod +x "$P/bin/wrap" "$P/bin/mark.sh"
}
MW_OK='echo "$0 $*" >> "${A1_FX_WLOG:?}"; while [ "$1" != -- ]; do shift; done; shift; exec "$@"'
MW_WRAP='{"argv":["./bin/wrap"],"guard_paths":["bin/wrap"]}'
mw_base_mixed() { mkdir -p "$1/bin"; P="$1" mw_files "$MW_OK"; printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"],"wrapper":%s},{"id":"marker","argv":["bash","bin/mark.sh"]}]}\n' "$MW_WRAP" > "$1/.a1/verify.json"; }
mw_base_ok() { mkdir -p "$1/bin"; P="$1" mw_files "$MW_OK"; printf '{"wrapper":%s,"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}\n' "$MW_WRAP" > "$1/.a1/verify.json"; }
mw_base_99() { mkdir -p "$1/bin"; P="$1" mw_files 'echo "$0 $*" >> "${A1_FX_WLOG:?}"; exit 99'; printf '{"wrapper":%s,"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' "$MW_WRAP" > "$1/.a1/verify.json"; }
mw_logs() { export A1_FX_WLOG="$WORK/mw-wlog-$1" A1_FX_CLOG="$WORK/mw-clog-$1"; : > "$A1_FX_WLOG"; : > "$A1_FX_CLOG"; }

# MW1: base declares a wrapper only for `unit`, the `marker` command has none -> wrapper_missing, nothing executed
mw_logs mw1; BASE_HOOK=mw_base_mixed new_pr mw1 0 0; mc
expect "MW1 merge-check, base wrapper on one of two commands: exit 2 error wrapper_missing naming marker" "2|wrapper_missing|true" "$RC|$(js 'j.error')|$(js '/marker/.test(j.message)')"
expect "MW1b nothing was executed (wrapper log and marker log empty)" "0|0" "$(wc -l < "$A1_FX_WLOG" | tr -d ' ')|$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"

# MW2: top-level wrapper -> every command wrapped on the head side, merge-check green
mw_logs mw2; BASE_HOOK=mw_base_ok new_pr mw2 0 0; mc
expect "MW2 merge-check with a declared wrapper: exit 0, ok" "0|true" "$RC|$(js 'j.ok')"
expect "MW2b the marker ran once; both commands went through the wrapper (2 wrapper lines)" "1|2" "$(wc -l < "$A1_FX_CLOG" | tr -d ' ')|$(wc -l < "$A1_FX_WLOG" | tr -d ' ')"
expect "MW2c wrapper lines carry the separator and the bare command argv" "1|1" "$(grep -c -- '^./bin/wrap -- bash suite.sh$' "$A1_FX_WLOG" | tr -d ' ')|$(grep -c -- '^./bin/wrap -- bash bin/mark.sh$' "$A1_FX_WLOG" | tr -d ' ')"
expect "MW2d the runner path was not used (serial, wrapper declared)" "none" "$(js 'j.suites.runner_source')"

# MW3: wrapper exits 99 -> wrapper_unavailable at merge-check level, no bare run
mw_logs mw3; BASE_HOOK=mw_base_99 new_pr mw3 0 0; mc
expect "MW3 wrapper exit 99: exit 2 error wrapper_unavailable" "2|wrapper_unavailable" "$RC|$(js 'j.error')"
expect "MW3b the wrapper was called once and the command never ran bare" "1|0" "$(wc -l < "$A1_FX_WLOG" | tr -d ' ')|$(wc -l < "$A1_FX_CLOG" | tr -d ' ')"
