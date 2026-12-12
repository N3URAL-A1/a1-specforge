#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 045-stale-dispositions, Wave 2: FR-006, FR-009 on the verify side). Not named run*.sh on purpose:
# .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# Uses the suite helpers (newproj, stub, cfg, seal, vbase, skipcase, eachproj, rmdisp, wcs, guard_head, wdisp, check, g, vrun, js, WORK, TOOLS, P, OUT)
# and the real disposition CLI. A retired entry clears nothing; when its fingerprint returns, the record carries retired_disposition
# {retired_by, retired_at, retired_reason} and nothing else changes (verdict, reasons, exit code equal those of a store without the entry).

lastfp() { node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(e[e.length-1].fingerprint)' "$P/.a1/dispositions.json"; }
retire_last() { (cd "$P" && node "$TOOLS" disposition retire "$(lastfp)" --reason "PR merged" --by walter >/dev/null 2>"$WORK/err-ret"); g "$P" add -A; g "$P" commit -q -m retired; }
RETSHAPE='Object.keys(RET).sort().join(",")+"|"+RET.retired_by+"|"+RET.retired_reason'

# ---------- RV1: skip_increase ----------
skipcase rv1 "$WORK/more.json" --rule skip-increase --file unit --text "2->4"
check "RV1 control (not retired): the disposition clears the skip increase: exit 0, dispositioned true, no retired_disposition key" 0 'const c=j.commands[0]; [j.verdict,c.skip_increase.dispositioned,"retired_disposition" in c.skip_increase].join(",")' "pass,true,false"
retire_last
vrun "$P" --base main
check "RV1 retired: the same increase is not cleared again: exit 1, fail, reason skip_increase" 1 'const c=j.commands[0]; [j.verdict,j.reason,c.reason,c.skip_increase.dispositioned].join(",")' "fail,skip_increase,skip_increase,false"
check "RV1 retired_disposition shape" 1 'const RET=j.commands[0].skip_increase.retired_disposition; ('"$RETSHAPE"')' "retired_at,retired_by,retired_reason|walter|PR merged"
skipcase rv1b "$WORK/more.json"
check "RV1 control: an increase with no entry at all has no retired_disposition key (count 0)" 1 '"retired_disposition" in j.commands[0].skip_increase ? 1 : 0' "0"

# ---------- RV2: verify_config_changed ----------
vbase rv2 '{"commands":[{"id":"unit","argv":["./bin/red"]}]}' '{"commands":[{"id":"unit","argv":["./bin/ok"]}]}'
RV2CANON="$(node -e 'const b=require(process.argv[1]); process.stdout.write(b.canon(JSON.parse(require("fs").readFileSync(process.argv[2],"utf8"))))' "$REPO_ROOT/_shared/lib/verify-base.cjs" "$P/.a1/verify.json")"
(cd "$P" && node "$TOOLS" disposition add --kind config_change --rule verify-config --file .a1/verify.json --text "$RV2CANON" --reason "fixture: reviewed config change" --by fx >/dev/null 2>&1)
(cd "$P" && node "$TOOLS" disposition review "$(lastfp)" --verdict upheld --reason "fixture: reviewed" --by reviewer >/dev/null 2>&1)
g "$P" add -A; g "$P" commit -q -m disposition
vrun "$P" --base main
check "RV2 control (not retired): upheld disposition clears the config change: exit 0, dispositioned true, no retired_disposition key" 0 'j.verdict+"/"+j.config_changed.dispositioned+"/"+("retired_disposition" in j.config_changed)' "pass/true/false"
retire_last
vrun "$P" --base main
check "RV2 retired: exit 1, verify_config_changed, not dispositioned" 1 'j.reason+"/"+j.config_changed.dispositioned' "verify_config_changed/false"
check "RV2 config_changed.retired_disposition: exact key set and values" 1 'const RET=j.config_changed.retired_disposition; ('"$RETSHAPE"')' "retired_at,retired_by,retired_reason|walter|PR merged"

# ---------- RV3: suite_removed ----------
eachproj rv3; g "$P" rm -q t/b/run.sh; g "$P" commit -q -m "delete the red suite"
rmdisp upheld '["t/b/run.sh"]'
vrun "$P" --base main
check "RV3 control (not retired): exit 0, suite_removed dispositioned, no retired_disposition key" 0 'j.verdict+"/"+j.suite_removed.dispositioned+"/"+("retired_disposition" in j.suite_removed)' "pass/true/false"
retire_last
vrun "$P" --base main
check "RV3 retired: exit 1 suite_removed, not dispositioned" 1 'j.reason+"/"+j.suite_removed.dispositioned' "suite_removed/false"
check "RV3 suite_removed.retired_disposition: exact key set and values" 1 'const RET=j.suite_removed.retired_disposition; ('"$RETSHAPE"')' "retired_at,retired_by,retired_reason|walter|PR merged"

# ---------- RV4: wrapper_files ----------
wcs rv4 "{\"wrapper\":$WAP,\"commands\":[$CMD_A]}"
guard_head
vrun "$P" --base main; RV4FP="$(js 'j.wrapper_files.fingerprint')"
wdisp "$RV4FP"
vrun "$P" --base main
check "RV4 control (not retired): upheld disposition clears the wrapper change: exit 0, dispositioned true, no retired_disposition key" 0 'j.verdict+"/"+j.wrapper_files.dispositioned+"/"+("retired_disposition" in j.wrapper_files)' "pass/true/false"
retire_last
vrun "$P" --base main
check "RV4 retired: exit 1 wrapper_files_changed, not dispositioned" 1 'j.reason+"/"+j.wrapper_files.dispositioned' "wrapper_files_changed/false"
check "RV4 wrapper_files.retired_disposition: exact key set and values" 1 'const RET=j.wrapper_files.retired_disposition; ('"$RETSHAPE"')' "retired_at,retired_by,retired_reason|walter|PR merged"
