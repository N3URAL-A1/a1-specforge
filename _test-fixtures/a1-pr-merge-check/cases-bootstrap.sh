# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, Wave 3.1: FR-012, FR-013, FR-014 at merge-check level).
# Uses the suite helpers: new_pr, mc, js, reasons, expect, g, dis, WORK. Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Bootstrap: the base declares no wrapper, the head adds one. The base side is not run (the stub log shows no base invocation),
# the report says base_skipped_bootstrap with a base-pass count of 0, and the verdict is pass only with an upheld config_change disposition.
dis() { (cd "$P" && node "$TOOLS" disposition "$@" >"$WORK/dis.out" 2>"$WORK/dis.err"); }
mb_logs() { export A1_FX_WLOG="$WORK/mb-wlog-$1" A1_FX_CLOG="$WORK/mb-clog-$1"; : > "$A1_FX_WLOG"; : > "$A1_FX_CLOG"; }
mb_base() { mkdir -p "$1/bin"; printf '#!/usr/bin/env bash\necho ran >> "${A1_FX_CLOG:?}"\n' > "$1/bin/mark.sh"; printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}\n' > "$1/.a1/verify.json"; }
mb_add_wrapper() { # head commit: the wrapper script plus the verify.json that declares it
  printf '#!/usr/bin/env bash\necho "${0##*/} $*" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"
  printf '{"wrapper":{"dir":"bin","argv":["{wrapper_dir}/wrap"],"guard_paths":["bin/wrap"]},"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"marker","argv":["bash","bin/mark.sh"]}]}\n' > "$P/.a1/verify.json"
  g "$P" add -A; g "$P" commit -q -m "head: declare the wrapper"
}

mb_logs mb1; BASE_HOOK=mb_base new_pr mb1 0 0; mb_add_wrapper; mc
expect "MB1 bootstrap merge-check: exit 1 (config change without a disposition), suite cause verify_config_changed" "1|suite_red_on_head|true" "$RC|$(reasons)|$(js "j.reasons[0].causes.includes('verify_config_changed')")"
expect "MB1b JSON report: suites.base_side base_skipped_bootstrap, base_pass_count 0" "base_skipped_bootstrap|0" "$(js 'j.suites.base_side+"|"+j.suites.base_pass_count')"
expect "MB1c no base invocation: the marker command ran once (head), behind the head wrapper (2 wrapper lines)" "1|2" "$(wc -l < "$A1_FX_CLOG" | tr -d ' ')|$(wc -l < "$A1_FX_WLOG" | tr -d ' ')"
expect "MB1d the skipped base is not a comparison (no pre_existing_red)" "0" "$(js 'j.suites.pre_existing_red.length')"
MB1FP="$(js 'j.suites.config_changed.fingerprint')"

dis add --kind config_change --fingerprint "$MB1FP" --reason "fixture: config reviewed" --by fx; g "$P" add -A; g "$P" commit -q -m cfg-disp
dis review "$MB1FP" --verdict upheld --reason "fixture: ok" --by reviewer; g "$P" commit -q -m cfg-review -- .a1/dispositions.json; mc
expect "MB2 with an upheld config_change disposition from another reviewer: exit 0, ok" "0|true" "$RC|$(js 'j.ok')"
expect "MB2b the report still says base_skipped_bootstrap (never counted as a pass of the base)" "base_skipped_bootstrap|0" "$(js 'j.suites.base_side+"|"+j.suites.base_pass_count')"

# no marker on an ordinary merge-check: the report shape of a run with a base side is unchanged
mb_logs mb3; BASE_HOOK=mb_base new_pr mb3 0 0; mc
expect "MB3 ordinary merge-check (no wrapper anywhere): no base_side key in suites" "undefined|undefined" "$(js 'j.suites.base_side+"|"+j.suites.base_pass_count')"
