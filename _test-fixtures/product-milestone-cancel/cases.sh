# Case suite for spec 034 (product cancel --milestone), feature 041-milestone-cancel.
# NOT a runner (not named run*.sh): it is SOURCED by _test-fixtures/product-modules/run.sh just before
# that runner's summary line, so CI runs it through the already listed job fixtures-rest.
#
# Host-safety rules (the file shares the runner's shell): no `exit`, no `set` changes, `cd` only in
# subshells, every global and function carries the `mc_` prefix, locals via `local`. It uses only the
# runner's helpers (assert_rc, assert_true, jget, tree_hash, write_roadmap, $TOOLS, $WORK, $REPO_ROOT)
# and never redefines or reassigns them or the pass/fail counters.
#
# RED proof (CONVENTIONS): measured on UNCHANGED production code, 2026-12-02, base 1501956
#   (see the red count line below). The single production change that turns each group green:
#   mc-flags-*, mc-reason-*, mc-unknown-*, mc-open-features-*, mc-done-refused-*  -> Wave 3: cmdProductCancel
#       milestone mode refusals (product-cmd-progress.cjs)
#   mc-happy-*, mc-zero-features-*, mc-terminal-only-*, mc-idempotent-*, mc-changelog-*, mc-txn-*
#                                                                                 -> Wave 4: cmdProductCancel
#       milestone write path (one transaction)
#   mc-vocab-*   -> Wave 2 A: MILESTONE_STATUSES += 'cancelled' (status-constants.cjs) + index.schema.json enum
#   mc-views-*   -> Wave 2 B: projectModuleSections filters status !== 'cancelled' (product-modules.cjs)
#   mc-add-*     -> Wave 2 B: add-milestone --status validation + add-feature cancelled-milestone refusal
#   mc-markers-* -> Wave 2 C: markers milestone branch refuses a cancelled milestone with the cancel pointer
#   mc-docs-*    -> Wave 2 D: help.cjs, SCHEMA.md, skills/a1-roadmap/SKILL.md
#   mc-feature-cancel-unchanged-* (FR-016) and controls named `-control` are GREEN now and stay green.
# Refusal cases also assert the FIRST stderr line (names the right flag/id), because today the
# unknown flag makes the CLI exit 1 with a usage line: exit code + unchanged tree alone would be false-green.
#
# Red run 2026-12-02, HEAD 1501956 (unchanged production code): 69 new cases, 48 FAIL, 21 PASS.
# The 21 PASS are: companions "...writes-nothing" of refusal cases (trivially true while the refusal is
# missing, always paired with a red message case), controls (-control, mc-vocab-schema-version-stays-1,
# mc-views-regeneration-exit-0, mc-views-module-roadmap-*, mc-views-unassigned-lists-*, mc-views-you-are-here-*,
# mc-unknown-*-exit-1) and the 5 mc-feature-cancel-unchanged-* cases (FR-016).
# Pre-existing runner cases: 108 passed before this source line, 108 after (129 total passed = 108 + 21).

MC_CWD="$WORK/mc-cwd"; mkdir -p "$MC_CWD"
MC_N=0
mc_fresh() { MC_N=$((MC_N + 1)); local d="$WORK/mc-$1-$MC_N/docs/product"; write_roadmap "$d" mc34 "" "" ""; echo "$d"; }
mc_fresh_mod() { MC_N=$((MC_N + 1)); local d="$WORK/mc-$1-$MC_N/docs/product"; write_roadmap "$d" mc34 "modules: [billing]" billing ""; echo "$d"; }
# mc_set_ms_status <pd> <milestone> <status>: sed-style edit of the fixture ROADMAP only, never through the CLI under test.
mc_set_ms_status() {
  awk -v id="$2" -v st="$3" '/^features:/{inf=1} !inf && $0 ~ "^  - id: "id"$"{hit=1} hit && !inf && /^    status:/{print "    status: " st; hit=0; next} {print}' "$1/ROADMAP.md" > "$1/ROADMAP.md.mc" && mv "$1/ROADMAP.md.mc" "$1/ROADMAP.md"
}
# mc_add_ms <pd> <id> <status> [module]: hand-insert a milestone entry before `features:`.
mc_add_ms() {
  local mod=""; [[ -n "${4:-}" ]] && mod="    module: $4"
  awk -v id="$2" -v st="$3" -v mod="$mod" '/^features:/{print "  - id: " id; print "    title: T " id; print "    status: " st; print "    target: 2026-10"; if (mod != "") print mod} {print}' "$1/ROADMAP.md" > "$1/ROADMAP.md.mc" && mv "$1/ROADMAP.md.mc" "$1/ROADMAP.md"
}
# mc_run <args...>: run a1-tools from a scratch cwd; sets mc_RC, mc_OUT (stdout), mc_ERR1 (first real stderr line), mc_ERR (all stderr).
mc_run() {
  mc_OUT="$( cd "$MC_CWD" && node "$TOOLS" "$@" 2>"$WORK/mc.err" )"; mc_RC=$?
  mc_ERR="$(cat "$WORK/mc.err")"; mc_ERR1="$(grep -v '^\[a1-tools\]' "$WORK/mc.err" | head -1)"
}
mc_tf() { [[ "$1" == "true" ]] && echo true || echo false; }
mc_eq() { [[ "$1" == "$2" ]] && echo true || echo false; }
mc_cl_count() { grep -c "milestone '$2' cancelled — " "$1/ROADMAP.md"; }
mc_nonzero() { [[ "$1" -ne 0 ]] && echo true || echo false; }

mc_g_flags() {
  local pd h; pd="$(mc_fresh flags)"; h="$(tree_hash "$pd")"
  mc_run product cancel --by 001-first-feature --milestone m1-first --reason r --dir "$pd"
  assert_true "mc-flags-both-refused-names-both-flags" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--by* && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-flags-both-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  mc_run product cancel --reason r --dir "$pd"
  assert_true "mc-flags-neither-refused-names-both-flags" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--by* && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-flags-neither-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  # an empty --milestone value is a usage error, never a silent feature cancel (presence, not truthiness)
  mc_run product cancel --by 001-first-feature --milestone "" --reason r --dir "$pd"
  assert_true "mc-flags-empty-milestone-separate-refused" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-flags-empty-milestone-separate-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  mc_run product cancel --by 001-first-feature --milestone= --reason r --dir "$pd"
  assert_true "mc-flags-empty-milestone-equals-refused" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-flags-empty-milestone-equals-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  # a trailing bare --milestone (parseFlags stores undefined) still counts as present: refused, no feature cancel
  mc_run product cancel --by 001-first-feature --reason r --dir "$pd" --milestone
  assert_true "mc-flags-trailing-bare-milestone-refused" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-flags-trailing-bare-milestone-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
mc_g_reason() {
  local pd h; pd="$(mc_fresh reason)"; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m2-second --dir "$pd"
  assert_true "mc-reason-missing-refused-names-reason-and-milestone" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--reason* && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  mc_run product cancel --milestone m2-second --reason "  " --dir "$pd"
  assert_true "mc-reason-blank-refused-names-reason-and-milestone" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--reason* && "$mc_ERR1" == *--milestone* ]] && echo true)")"
  assert_true "mc-reason-refusals-write-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  mc_set_ms_status "$pd" m2-second cancelled; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m2-second --dir "$pd"
  assert_true "mc-reason-flag-check-runs-before-state-check" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--reason* && "$mc_ERR1" == *--milestone* && "$mc_OUT" != *already_cancelled* ]] && echo true)")"
  assert_true "mc-reason-on-cancelled-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  # a flag-shaped reason means a value was forgotten and parseFlags swallowed the next flag
  pd="$(mc_fresh reasonflag)"; mc_cancelled_m1 "$pd"; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason --dir "$pd"
  assert_true "mc-reason-flag-shaped-refused-names-reason" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *--reason* ]] && echo true)")"
  assert_true "mc-reason-flag-shaped-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  # normalisation: newline + a fake changelog bullet collapse into exactly one single-line entry
  pd="$(mc_fresh reasonnorm)"; mc_cancelled_m1 "$pd"
  mc_run product cancel --milestone m1-first --reason $'dropped\n- **2026-01-01** — fake' --dir "$pd"
  assert_rc "mc-reason-normalised-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-reason-normalised-one-single-line-entry" "$(mc_tf "$([[ "$(mc_cl_count "$pd" m1-first)" == 1 && "$(grep -c '^- \*\*2026-01-01\*\*' "$pd/ROADMAP.md")" == 0 && "$(grep "milestone 'm1-first' cancelled — " "$pd/ROADMAP.md")" == *'dropped - **2026-01-01** — fake'* ]] && echo true)")"
  mc_run product validate --dir "$pd"
  assert_rc "mc-reason-normalised-validate-valid" 0 "$mc_RC" "$mc_ERR"
}
mc_g_unknown() {
  local pd h; pd="$(mc_fresh unknown)"; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m9-nope --reason r --dir "$pd"
  assert_rc "mc-unknown-exit-1" 1 "$mc_RC" "$mc_ERR"
  assert_true "mc-unknown-message-names-milestone" "$(mc_tf "$([[ "$mc_ERR1" == *m9-nope* ]] && echo true)")"
  mc_run product cancel --milestone '../../etc/passwd' --reason r --dir "$pd"
  assert_rc "mc-unknown-traversal-id-exit-1" 1 "$mc_RC" "$mc_ERR"
  assert_true "mc-unknown-traversal-id-rejected-as-milestone" "$(mc_tf "$([[ "$mc_ERR1" == *milestone* ]] && echo true)")"
  assert_true "mc-unknown-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
mc_g_open_features() {
  local pd h; pd="$(mc_fresh open)"
  mc_run product stage --by 001-first-feature --set started --dir "$pd"   # 001 in-flight, 002 planned
  h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason r --dir "$pd"
  assert_true "mc-open-features-refused-lists-both-ids" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR" == *001-first-feature* && "$mc_ERR" == *002-second-feature* && "$mc_ERR1" == *milestone* ]] && echo true)")"
  assert_true "mc-open-features-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
mc_g_done_refused() {
  local pd h; pd="$(mc_fresh doneref)"; mc_set_ms_status "$pd" m2-second done; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m2-second --reason r --dir "$pd"
  assert_true "mc-done-refused-exit-nonzero-names-done" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *milestone* && "$mc_ERR1" == *done* ]] && echo true)")"
  assert_true "mc-done-refused-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
# the a1-office trigger shape: milestone whose features are all cancelled
mc_cancelled_m1() { mc_run product cancel --by 001-first-feature --reason x --dir "$1"; mc_run product cancel --by 002-second-feature --reason x --dir "$1"; }
mc_g_happy() {
  local pd; pd="$(mc_fresh happy)"; mc_cancelled_m1 "$pd"
  mc_run product cancel --milestone m1-first --reason "scope dropped" --dir "$pd"
  assert_rc "mc-happy-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-happy-roadmap-frontmatter-cancelled" "$(mc_tf "$([[ "$(mc_run product status --dir "$pd"; jget "$mc_OUT" 'd.milestones[0].status')" == "cancelled" ]] && echo true)")"
  assert_true "mc-happy-index-json-cancelled" "$(mc_eq "$(jget "$(cat "$pd/index.json")" 'd.milestones[0].status')" cancelled)"
  mc_run product validate --dir "$pd"
  assert_true "mc-happy-validate-exit-0-on-cancelled-milestone" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$(cat "$pd/index.json")" 'd.milestones[0].status')" == cancelled ]] && echo true)")"
}
mc_g_zero_terminal() {
  local pd; pd="$(mc_fresh zero)"; mc_add_ms "$pd" m3-empty planned
  mc_run product cancel --milestone m3-empty --reason "never started" --dir "$pd"
  assert_rc "mc-zero-features-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-zero-features-status-cancelled" "$(mc_eq "$(jget "$(cat "$pd/index.json")" 'd.milestones.find(m=>m.id==="m3-empty").status')" cancelled)"
  pd="$(mc_fresh terminal)"
  mc_run product stage --by 001-first-feature --set done --dir "$pd"; mc_run product cancel --by 002-second-feature --reason x --dir "$pd"
  mc_run product cancel --milestone m1-first --reason "rest dropped" --dir "$pd"
  assert_rc "mc-terminal-only-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-terminal-only-status-cancelled" "$(mc_eq "$(jget "$(cat "$pd/index.json")" 'd.milestones[0].status')" cancelled)"
}
mc_g_idempotent() {
  local pd h; pd="$(mc_fresh idem)"; mc_cancelled_m1 "$pd"
  mc_run product cancel --milestone m1-first --reason once --dir "$pd"; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason again --dir "$pd"
  assert_rc "mc-idempotent-second-call-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-idempotent-status-already_cancelled" "$(mc_eq "$(jget "$mc_OUT" 'd.status')" already_cancelled)"
  assert_true "mc-idempotent-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  assert_true "mc-idempotent-exactly-one-changelog-line" "$(mc_eq "$(mc_cl_count "$pd" m1-first)" 1)"
  mc_run product stage --by 001-first-feature --set started --dir "$pd"   # revives a feature of the cancelled milestone
  h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason again --dir "$pd"
  assert_true "mc-idempotent-after-stage-revived-feature-already_cancelled" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$mc_OUT" 'd.status')" == already_cancelled && "$(tree_hash "$pd")" == "$h" ]] && echo true)")"
}
mc_g_changelog() {
  local pd big t0 ms; pd="$(mc_fresh cl)"; mc_cancelled_m1 "$pd"
  mc_run product cancel --milestone m1-first --reason 'plain reason' --dir "$pd"
  assert_true "mc-changelog-exact-line" "$(mc_tf "$(grep -qF "milestone 'm1-first' cancelled — plain reason" "$pd/ROADMAP.md" && [[ "$(mc_cl_count "$pd" m1-first)" == 1 ]] && echo true)")"
  pd="$(mc_fresh clhost)"; mc_cancelled_m1 "$pd"; rm -f "$MC_CWD/x" "$pd/x"
  mc_run product cancel --milestone m1-first --reason '$(touch x) `touch x` <script>alert(1)</script>' --dir "$pd"
  assert_true "mc-changelog-hostile-reason-inert-text" "$(mc_tf "$([[ $mc_RC -eq 0 ]] && grep -qF '$(touch x)' "$pd/ROADMAP.md" && [[ ! -e "$MC_CWD/x" && ! -e "$pd/x" && ! -e x ]] && echo true)")"
  pd="$(mc_fresh clbig)"; mc_cancelled_m1 "$pd"; big="$(node -e 'process.stdout.write("a".repeat(10000))')"
  t0=$(node -e 'process.stdout.write(String(Date.now()))')
  mc_run product cancel --milestone m1-first --reason "$big" --dir "$pd"
  ms=$(( $(node -e 'process.stdout.write(String(Date.now()))') - t0 ))
  assert_true "mc-changelog-10000-char-reason-defined-outcome-fast" "$(mc_tf "$([[ $ms -lt 20000 ]] && { [[ $mc_RC -eq 0 && "$(jget "$(cat "$pd/index.json")" 'd.milestones[0].status')" == cancelled ]] || [[ $mc_RC -eq 1 && "$mc_ERR1" == *--reason* && "$mc_ERR1" == *milestone* ]]; } && echo true)")"
}
mc_g_txn() {
  local pd h lock; pd="$(mc_fresh_mod txn)"; mc_cancelled_m1 "$pd"; h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason r --dir "$pd"
  assert_rc "mc-txn-exit-0" 0 "$mc_RC" "$mc_ERR"
  assert_true "mc-txn-all-derived-files-regenerated" "$(mc_tf "$(grep -q 'Status: cancelled' "$pd/modules/billing/ROADMAP.md" 2>/dev/null && [[ -f "$pd/modules/billing/NEXT.md" && -f "$pd/NEXT.md" ]] && grep -q '"cancelled"' "$pd/index.json" && grep -q 'status: cancelled' "$pd/ROADMAP.md" && echo true)")"
  assert_true "mc-txn-lock-released" "$(mc_tf "$([[ $mc_RC -eq 0 && ! -e "$pd/.product-stage.lock.json.lock" ]] && echo true)")"
  assert_true "mc-txn-json-reports-files-and-mirror" "$(mc_tf "$([[ "$(jget "$mc_OUT" '(Array.isArray(d.files_written)&&d.files_written.length>0&&"vault_mirror" in d)')" == true ]] && echo true)")"
  pd="$(mc_fresh_mod txnlock)"; mc_cancelled_m1 "$pd"; h="$(tree_hash "$pd")"; lock="$pd/.product-stage.lock.json.lock"
  node -e 'require("fs").writeFileSync(process.argv[1],JSON.stringify({pid:Number(process.argv[2]),createdAt:new Date().toISOString()}))' "$lock" "$$"
  h="$(tree_hash "$pd")"
  mc_run product cancel --milestone m1-first --reason r --dir "$pd"
  assert_true "mc-txn-live-lock-refused-and-tree-equal" "$(mc_tf "$([[ $mc_RC -ne 0 && "$(tree_hash "$pd")" == "$h" ]] && echo true)")"
  rm -f "$lock"
  mc_run product cancel --milestone m1-first --reason r --dir "$pd"
  assert_rc "mc-txn-succeeds-once-lock-gone-control" 0 "$mc_RC" "$mc_ERR"
}
mc_g_vocab() {
  local pd; pd="$(mc_fresh vocab)"; mc_set_ms_status "$pd" m2-second cancelled
  mc_run product validate --dir "$pd"
  assert_true "mc-vocab-validate-accepts-cancelled-milestone" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$mc_OUT" 'd.valid')" == true ]] && echo true)")"
  pd="$(mc_fresh vocab-bad)"; mc_set_ms_status "$pd" m2-second archived
  mc_run product validate --dir "$pd"
  assert_true "mc-vocab-validate-still-rejects-archived-control" "$(mc_tf "$([[ "$(jget "$mc_OUT" 'd.valid')" == false ]] && echo true)")"
  mc_run schema export --json
  assert_true "mc-vocab-schema-export-lists-cancelled" "$(mc_tf "$([[ "$(jget "$mc_OUT" 'd.milestone_statuses.includes("cancelled")')" == true ]] && echo true)")"
  pd="$(mc_fresh vocab-sv)"; mc_set_ms_status "$pd" m2-second cancelled
  mc_run product changelog --entry regen --why w --dir "$pd"
  assert_true "mc-vocab-schema-version-stays-1" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$(cat "$pd/index.json")" 'd.schema_version')" == 1 ]] && grep -q '^schema_version: 1$' "$pd/ROADMAP.md" && echo true)")"
}
mc_g_views() {
  local pd nx rm_ here; pd="$(mc_fresh_mod views)"
  mc_add_ms "$pd" m3-third done; mc_add_ms "$pd" m4-fourth planned
  mc_set_ms_status "$pd" m1-first cancelled; mc_set_ms_status "$pd" m2-second cancelled
  mc_run product changelog --entry regen --why w --dir "$pd"
  assert_rc "mc-views-regeneration-exit-0" 0 "$mc_RC" "$mc_ERR"
  nx="$(sed -n '/## Unassigned milestones/,/## How to continue/p' "$pd/NEXT.md" 2>/dev/null)"
  here="$(sed -n '/## You are here/,/## In-flight features/p' "$pd/NEXT.md" 2>/dev/null)"
  rm_="$(cat "$pd/modules/billing/ROADMAP.md" 2>/dev/null)"
  assert_true "mc-views-module-roadmap-shows-cancelled-status-line" "$(mc_tf "$([[ "$rm_" == *'Status: cancelled · Target: 2026-08'* ]] && echo true)")"
  assert_true "mc-views-module-roadmap-keeps-feature-table" "$(mc_tf "$([[ "$rm_" == *001-first-feature* && "$rm_" == *'| Feature |'* ]] && echo true)")"
  assert_true "mc-views-unassigned-lists-done-and-open-untagged" "$(mc_tf "$([[ "$nx" == *m3-third* && "$nx" == *m4-fourth* ]] && echo true)")"
  assert_true "mc-views-unassigned-omits-cancelled-untagged" "$(mc_tf "$([[ -n "$nx" && "$nx" != *m2-second* ]] && echo true)")"
  assert_true "mc-views-you-are-here-omits-cancelled" "$(mc_tf "$([[ -n "$here" && "$here" != *m1-first* && "$here" != *m2-second* ]] && echo true)")"
}
mc_g_markers() {
  local pd h; pd="$(mc_fresh markers)"; mc_set_ms_status "$pd" m2-second cancelled; h="$(tree_hash "$pd")"
  mc_run product markers --level milestone --id m1-first --set cancelled --dir "$pd"
  assert_true "mc-markers-set-cancelled-refused-with-pointer" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *'product cancel --milestone'* ]] && echo true)")"
  mc_run product markers --level milestone --id m2-second --set planned --dir "$pd"
  assert_true "mc-markers-revive-cancelled-refused-with-pointer" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *'product cancel --milestone'* ]] && echo true)")"
  assert_true "mc-markers-refusals-write-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
mc_g_add() {
  local pd h v; pd="$(mc_fresh add)"; h="$(tree_hash "$pd")"
  for v in cancelled bogus; do
    mc_run product add-milestone --id m5-new --title N --status "$v" --dir "$pd"
    assert_true "mc-add-milestone-status-$v-refused-names-allowed" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *'planned|in-progress|done'* ]] && echo true)")"
  done
  assert_true "mc-add-milestone-refusals-write-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
  mc_run product add-milestone --id m5-new --title N --dir "$pd"
  assert_true "mc-add-milestone-default-planned-control" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$(cat "$pd/index.json")" 'd.milestones.find(m=>m.id==="m5-new").status')" == planned ]] && echo true)")"
  pd="$(mc_fresh addf)"; mc_set_ms_status "$pd" m2-second cancelled; h="$(tree_hash "$pd")"
  mc_run product add-feature --id 004-new-feature --milestone m2-second --title N --dir "$pd"
  assert_true "mc-add-feature-into-cancelled-milestone-refused-names-it" "$(mc_tf "$([[ $mc_RC -ne 0 && "$mc_ERR1" == *m2-second* && "$mc_ERR1" == *cancelled* ]] && echo true)")"
  assert_true "mc-add-feature-refusal-writes-nothing" "$(mc_eq "$(tree_hash "$pd")" "$h")"
}
mc_g_docs() {
  local help schema skill; help="$(node "$TOOLS" --help 2>&1)"
  schema="$REPO_ROOT/docs/product/SCHEMA.md"; skill="$REPO_ROOT/skills/a1-roadmap/SKILL.md"
  assert_true "mc-docs-help-documents-milestone-cancel" "$(mc_tf "$([[ "$help" == *'product cancel --milestone'* ]] && echo true)")"
  assert_true "mc-docs-help-markers-points-to-cancel" "$(mc_tf "$([[ "$(printf '%s\n' "$help" | sed -n '/product markers --level <project/,/regenerates index/p')" == *'cancel --milestone'* ]] && echo true)")"
  assert_true "mc-docs-schema-lists-cancelled-milestone-status" "$(mc_tf "$(grep -E 'milestone' "$schema" | grep -qE 'planned.*in-progress.*done.*cancelled' && echo true)")"
  assert_true "mc-docs-schema-says-frontmatter-authoritative" "$(mc_tf "$(grep -qE 'milestones\[\]\.status.*authoritative|authoritative.*milestones\[\]\.status' "$schema" && echo true)")"
  assert_true "mc-docs-schema-body-milestones-free-form" "$(mc_tf "$(grep -qiE 'free-form' "$schema" && ! grep -qF 'MUST stay in sync' "$schema" && echo true)")"
  assert_true "mc-docs-schema-status-list-not-repeated-in-comment" "$(mc_tf "$([[ "$(grep -E 'cancelled only via' "$schema" | sed 's/^[^#]*#//')" != *'planned|'* && "$(grep -cE 'planned\|in-progress\|done\|cancelled' "$schema")" == 1 ]] && echo true)")"
  # FR-012: the module ROADMAP keeps the milestone (status cancelled); only NEXT.md stops listing it
  assert_true "mc-docs-module-view-wording-matches-fr012" "$(mc_tf "$([[ "$help" != *'module views drop it'* ]] && ! grep -qF 'module views omit it' "$schema" && grep -qF 'module ROADMAP shows it as cancelled' "$schema" && echo true)")"
  assert_true "mc-docs-roadmap-skill-names-milestone-cancel" "$(mc_tf "$(grep -qF 'product cancel --milestone' "$skill" && echo true)")"
}
mc_g_feature_cancel_unchanged() {
  local pd keys; pd="$(mc_fresh fcu)"
  mc_run product cancel --by 003-third-feature --reason "dropped" --dir "$pd"
  assert_rc "mc-feature-cancel-unchanged-exit-0" 0 "$mc_RC" "$mc_ERR"
  keys="$(jget "$mc_OUT" 'Object.keys(d).join(",")')"
  assert_true "mc-feature-cancel-unchanged-json-keys" "$(mc_eq "$keys" "status,feature,next,dependents,held_reservations,hints,files_written,vault_mirror")"
  assert_true "mc-feature-cancel-unchanged-changelog-text" "$(mc_tf "$(grep -qF "feature '003-third-feature' cancelled — dropped" "$pd/ROADMAP.md" && echo true)")"
  mc_run product cancel --by 003-third-feature --dir "$pd"
  assert_true "mc-feature-cancel-unchanged-second-call-already_cancelled" "$(mc_tf "$([[ $mc_RC -eq 0 && "$(jget "$mc_OUT" 'd.status')" == already_cancelled ]] && echo true)")"
  mc_run product cancel --by 099-nope --dir "$pd"
  assert_rc "mc-feature-cancel-unchanged-unknown-exit-1" 1 "$mc_RC" "$mc_ERR"
}

echo ""
echo "--- spec 034 milestone-cancel cases ---"
mc_g_flags; mc_g_reason; mc_g_unknown; mc_g_open_features; mc_g_done_refused
mc_g_happy; mc_g_zero_terminal; mc_g_idempotent; mc_g_changelog; mc_g_txn
mc_g_vocab; mc_g_views; mc_g_markers; mc_g_add; mc_g_docs; mc_g_feature_cancel_unchanged
