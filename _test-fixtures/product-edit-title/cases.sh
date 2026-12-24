# Case suite for spec 049 (product edit --title), roadmap feature 048-product-edit-title.
# NOT a runner (not named run*.sh): it is SOURCED by _test-fixtures/product-modules/run.sh just before
# that runner's summary line, so CI runs it through the already listed job fixtures-rest.
#
# Host-safety rules (the file shares the runner's shell): no `exit`, no `set` changes, `cd` only in
# subshells, every global and function carries the `et_` prefix, locals via `local`. It uses only the
# runner's helpers (assert_rc, assert_true, jget, tree_hash, write_roadmap, $TOOLS, $WORK) and never
# redefines or reassigns them or the pass/fail counters. Fixtures are hand-written; the command under
# test is the only writer of the product dir after the fixture is built.
#
# RED proof: see .a1/phases/049-product-edit-title/evidence/wave-1.md (run on the unchanged base).
# The single production change that turns every group green: product-cmd-edit.cjs `--title` mode.
# Refusal cases assert exit code, the first stderr lines (names the reason) AND the unchanged tree hash,
# because on the base an unknown --title flag also exits 1 with a usage line.

ET_N=0
et_fresh() { ET_N=$((ET_N + 1)); local d="$WORK/et-$1-$ET_N/docs/product"; write_roadmap "$d" et49 "" "" ""; echo "$d"; }
et_feat_md() { # et_feat_md <pd> <id>: hand-written feature.md with a distinctive body
  mkdir -p "$1/features/$2"
  printf '%s\n' '---' "id: $2" 'project: et49' 'milestone: m1-first' "title: F $2" 'status: planned' 'stage: null' \
    'depends_on: []' 'started: null' 'finished: null' 'spec_path: null' 'plan_path: null' 'schema_version: 1' '---' '' \
    "Body of $2 with title F $2 kept." '' '- bullet' > "$1/features/$2/feature.md"
}
et_run() { et_OUT="$(node "$TOOLS" "$@" 2>"$WORK/et.err")"; et_RC=$?; et_ERR="$(cat "$WORK/et.err")"; et_ERR1="$(grep -v '^\[a1-tools\]' "$WORK/et.err" | head -1)"; }
et_tf() { [[ "$1" == "true" ]] && echo true || echo false; }
et_eq() { [[ "$1" == "$2" ]] && echo true || echo false; }
et_title() { jget "$(node "$TOOLS" product status --dir "$1" 2>/dev/null)" "d.features.find(f=>f.id==='$2').title"; }
et_idx_title() { jget "$(cat "$1/index.json")" "d.features.find(f=>f.id==='$2').title"; }
# et_body_sha <feature.md>: sha256 of the exact bytes after the closing frontmatter delimiter line (no shell trimming).
et_body_sha() {
  node -e 'const fs=require("fs"),c=require("crypto");const b=fs.readFileSync(process.argv[1]);const i=b.indexOf("\n---\n",3);process.stdout.write(i<0?"NO-DELIMITER":c.createHash("sha256").update(b.subarray(i+5)).digest("hex"))' "$1"
}
et_md_title() { # parsed with the repo's own frontmatter parser: the serializer may quote the value
  node -e 'const io=require(process.argv[1]);const fs=require("fs");process.stdout.write(String(io.parseNestedFrontmatter(fs.readFileSync(process.argv[2],"utf8")).fm.title))' "$REPO_ROOT/_shared/lib/io.cjs" "$1/features/$2/feature.md"
}
et_cl_count() { sed -n '/## Changelog/,$p' "$1/ROADMAP.md" | grep -c "feature '$2' title set to"; }
# et_refused <name> <pd> <args...>: exit 1, error text names $ET_WANT, product dir unchanged.
et_refused() {
  local name="$1" pd="$2" want="$3" h; shift 3; h="$(tree_hash "$pd")"
  et_run product edit "$@" --dir "$pd"
  assert_true "$name-exit-1-names-reason" "$(et_tf "$([[ $et_RC -eq 1 && "$et_ERR1" == *$want* ]] && echo true)")"
  assert_true "$name-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
}

et_g_happy() {
  local pd h md_body_before md_body_after; pd="$(et_fresh happy)"; et_feat_md "$pd" 002-second-feature
  # trailing blank lines and a missing final newline are part of the body bytes the command must keep
  printf '\n\n  indented tail  \n\n' >> "$pd/features/002-second-feature/feature.md"
  md_body_before="$(et_body_sha "$pd/features/002-second-feature/feature.md")"
  et_run product edit --by 002-second-feature --title "Second feature, renamed" --dir "$pd"
  assert_rc "et-happy-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-happy-status-ok" "$(et_eq "$(jget "$et_OUT" 'd.status')" OK)"
  assert_true "et-happy-roadmap-status-title" "$(et_eq "$(et_title "$pd" 002-second-feature)" "Second feature, renamed")"
  assert_true "et-happy-index-json-title" "$(et_eq "$(et_idx_title "$pd" 002-second-feature)" "Second feature, renamed")"
  assert_true "et-happy-feature-md-title" "$(et_eq "$(et_md_title "$pd" 002-second-feature)" "Second feature, renamed")"
  assert_true "et-happy-derived-files-regenerated" "$(et_tf "$([[ "$(jget "$et_OUT" 'd.files_written.map(f=>f.split("/").pop()).join(",")')" == "ROADMAP.md,index.json,NEXT.md,feature.md" ]] && echo true)")"
  assert_true "et-happy-old-title-gone-from-index" "$(et_tf "$(! grep -qF 'Second Feature' "$pd/index.json" && echo true)")"
  assert_true "et-happy-one-changelog-line" "$(et_eq "$(et_cl_count "$pd" 002-second-feature)" 1)"
  assert_true "et-happy-changelog-text" "$(et_tf "$(grep -qF "feature '002-second-feature' title set to \"Second feature, renamed\" — via product edit" "$pd/ROADMAP.md" && echo true)")"
  assert_true "et-happy-lock-released" "$([[ ! -e "$pd/.product-stage.lock.json" ]] && echo true || echo false)"
  assert_true "et-happy-other-features-untouched" "$(et_eq "$(et_title "$pd" 001-first-feature)|$(et_title "$pd" 003-third-feature)" "First Feature|Third Feature")"
  et_run product validate --dir "$pd"
  assert_true "et-happy-validate-valid" "$(et_eq "$(jget "$et_OUT" 'd.valid')" true)"
  md_body_after="$(et_body_sha "$pd/features/002-second-feature/feature.md")"
  assert_true "et-body-unchanged-byte-for-byte" "$(et_tf "$([[ "$md_body_before" =~ ^[0-9a-f]{64}$ && "$md_body_after" == "$md_body_before" ]] && echo true)")"
  # repeat: unchanged
  h="$(tree_hash "$pd")"
  et_run product edit --by 002-second-feature --title "Second feature, renamed" --dir "$pd"
  assert_rc "et-repeat-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-repeat-status-unchanged" "$(et_eq "$(jget "$et_OUT" 'd.status')" unchanged)"
  assert_true "et-repeat-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
}

et_g_refusals() {
  local pd; pd="$(et_fresh refuse)"; et_feat_md "$pd" 002-second-feature
  et_refused "et-unknown-feature" "$pd" "099-nope" --by 099-nope --title "X"
  # the wanted text is the specific reason, never a word the base usage line already contains
  et_refused "et-space-empty" "$pd" "must not be empty" --by 002-second-feature --title ""
  et_refused "et-space-only" "$pd" "must not be empty" --by 002-second-feature --title "   "
  et_refused "et-space-leading" "$pd" "leading or trailing whitespace" --by 002-second-feature --title " lead"
  et_refused "et-space-trailing" "$pd" "leading or trailing whitespace" --by 002-second-feature --title "trail "
  et_refused "et-control-newline" "$pd" "control character" --by 002-second-feature --title $'two\nlines'
  et_refused "et-control-tab" "$pd" "control character" --by 002-second-feature --title $'a\tb'
  et_refused "et-control-cr" "$pd" "control character" --by 002-second-feature --title $'a\rb'
  et_refused "et-control-del" "$pd" "control character" --by 002-second-feature --title $'a\x7fb'
  et_refused "et-roundtrip-null" "$pd" "does not read back" --by 002-second-feature --title null
  et_refused "et-roundtrip-true" "$pd" "does not read back" --by 002-second-feature --title true
  et_refused "et-roundtrip-false" "$pd" "does not read back" --by 002-second-feature --title false
  et_refused "et-roundtrip-123" "$pd" "does not read back" --by 002-second-feature --title 123
  et_refused "et-flags-with-depends-on" "$pd" "cannot be combined" --by 002-second-feature --title "New" --depends-on 003-third-feature
  et_refused "et-flags-with-milestone" "$pd" "cannot be combined" --by 002-second-feature --title "New" --milestone m1-first
  et_refused "et-flags-with-target" "$pd" "cannot be combined" --by 002-second-feature --title "New" --target 2026-12
  et_refused "et-flags-milestone-target" "$pd" "cannot be combined" --title "New" --milestone m1-first --target 2026-12
  et_refused "et-flaglike-title-dir" "$pd" "looks like a flag" --by 002-second-feature --title --dir "$pd"
  local h; h="$(tree_hash "$pd")"   # --title really is the last argument here (et_refused appends --dir)
  et_run product edit --by 002-second-feature --dir "$pd" --title
  assert_true "et-title-last-arg-no-value-exit-1-names-reason" "$(et_tf "$([[ $et_RC -eq 1 && "$et_ERR1" == *"must not be empty"* ]] && echo true)")"
  assert_true "et-title-last-arg-no-value-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
  et_refused "et-extra-args-unquoted-title" "$pd" "extra argument" --by 002-second-feature --title New title
  et_refused "et-flags-title-without-by" "$pd" "--title requires --by" --title "New"
}

et_g_modes() {
  local pd; pd="$(et_fresh modes)"
  # no feature.md: ROADMAP and index.json change, no feature.md is created
  et_run product edit --by 003-third-feature --title "Third renamed" --dir "$pd"
  assert_rc "et-no-feature-md-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-no-feature-md-roadmap-and-index" "$(et_eq "$(et_title "$pd" 003-third-feature)|$(et_idx_title "$pd" 003-third-feature)" "Third renamed|Third renamed")"
  assert_true "et-no-feature-md-none-created" "$([[ ! -e "$pd/features" ]] && echo true || echo false)"
  # cancelled feature may be retitled
  node "$TOOLS" product cancel --by 001-first-feature --dir "$pd" >/dev/null 2>&1
  et_run product edit --by 001-first-feature --title "First (cancelled)" --dir "$pd"
  assert_rc "et-cancelled-ok-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-cancelled-ok-title" "$(et_eq "$(et_title "$pd" 001-first-feature)" "First (cancelled)")"
  # 250-character title, no cap
  local long; long="$(printf 'L%.0s' $(seq 1 250))"
  et_run product edit --by 002-second-feature --title "$long" --dir "$pd"
  assert_rc "et-long-ok-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-long-ok-roundtrip" "$(et_eq "$(et_title "$pd" 002-second-feature)" "$long")"
  # titles that round trip must be accepted verbatim
  local t i=0
  et_feat_md "$pd" 002-second-feature   # the verbatim loop runs on a feature that HAS a feature.md
  for t in "a: b" "[a, b]" "#x" "- x" "it's" 'say "hi"' "yes" "1.5" "~"; do
    i=$((i + 1))
    et_run product edit --by 002-second-feature --title "$t" --dir "$pd"
    assert_true "et-verbatim-$i-exit-0-all-three-equal" "$(et_tf "$([[ $et_RC -eq 0 && "$(et_title "$pd" 002-second-feature)" == "$t" && "$(et_idx_title "$pd" 002-second-feature)" == "$t" && "$(et_md_title "$pd" 002-second-feature)" == "$t" ]] && echo true)")"
  done
  et_run product validate --dir "$pd"
  assert_true "et-verbatim-validate-valid" "$(et_eq "$(jget "$et_OUT" 'd.valid')" true)"
}

et_g_quotes_changelog() {
  local pd; pd="$(et_fresh quotes)"
  et_run product edit --by 001-first-feature --title 'He said "go"' --dir "$pd"
  assert_rc "et-quotes-changelog-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-quotes-changelog-json-quoted" "$(et_tf "$(grep -qF -- "feature '001-first-feature' title set to $(node -p 'JSON.stringify(process.argv[1])' 'He said "go"') — via product edit" "$pd/ROADMAP.md" && echo true)")"
  assert_true "et-quotes-changelog-one-line" "$(et_eq "$(et_cl_count "$pd" 001-first-feature)" 1)"
}

et_g_changelog_paths() {
  local pd i h; pd="$(et_fresh rot)"
  for i in $(seq 1 99); do printf '%s\n' "- **2026-07-14** — fixture entry $i — fixture" >> "$pd/ROADMAP.md"; done
  et_run product edit --by 001-first-feature --title "Rotated" --dir "$pd"
  assert_rc "et-rotation-exit-0" 0 "$et_RC" "$et_ERR"
  assert_true "et-rotation-archive-written" "$(et_tf "$([[ -f "$pd/CHANGELOG-archive.md" ]] && grep -qF 'fixture' "$pd/CHANGELOG-archive.md" && echo true)")"
  assert_true "et-rotation-roadmap-keeps-100-and-new-line" "$(et_tf "$([[ "$(sed -n '/## Changelog/,$p' "$pd/ROADMAP.md" | grep -c '^- \*\*')" == 100 ]] && grep -qF "feature '001-first-feature' title set to" "$pd/ROADMAP.md" && echo true)")"
  et_run product validate --dir "$pd"
  assert_true "et-rotation-validate-valid" "$(et_eq "$(jget "$et_OUT" 'd.valid')" true)"
  # stray non-entry line below the first entry: refused, nothing written
  pd="$(et_fresh stray)"; printf '%s\n' 'stray prose line' >> "$pd/ROADMAP.md"; h="$(tree_hash "$pd")"
  et_run product edit --by 001-first-feature --title "Stray" --dir "$pd"
  assert_true "et-stray-refused-exit-1" "$(et_tf "$([[ $et_RC -eq 1 && "$et_ERR1" == *Changelog* ]] && echo true)")"
  assert_true "et-stray-refused-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
}

et_g_existing_modes() {
  local pd; pd="$(et_fresh existing)"
  et_run product edit --by 002-second-feature --depends-on "003-third-feature" --dir "$pd"
  assert_rc "et-existing-depends-on-still-works" 0 "$et_RC" "$et_ERR"
  et_run product edit --milestone m1-first --target 2026-12 --dir "$pd"
  assert_rc "et-existing-milestone-target-still-works" 0 "$et_RC" "$et_ERR"
  et_run product edit --by 002-second-feature --dir "$pd"
  assert_true "et-existing-by-alone-still-usage-error" "$(et_tf "$([[ $et_RC -eq 1 && "$et_ERR" == *'product edit requires'* ]] && echo true)")"
}

et_g_docs() {
  local help schema; help="$(node "$TOOLS" --help 2>&1)"; schema="$REPO_ROOT/docs/product/SCHEMA.md"
  assert_true "et-docs-help-documents-title-mode" "$(et_tf "$([[ "$help" == *'product edit --by <feature-id> --title'* ]] && echo true)")"
  assert_true "et-docs-schema-documents-title-mode" "$(et_tf "$(grep -qF 'product edit --by <feature-id> --title' "$schema" && echo true)")"
}

# --- review round 1 of the 2026-12-22 fix ---
et_next_has() { grep -qF -- "$2" "$1" && echo true || echo false; }
et_g_derived_follow() {
  local pd root mod; pd="$(et_fresh derived)"; root="$pd/NEXT.md"; mod="$pd/modules/alpha/NEXT.md"
  et_run product add-milestone --id m-alpha --title Alpha --module alpha --status in-progress --dir "$pd"
  et_run product add-feature --id 009-mod --milestone m-alpha --title Mod --status in-flight --dir "$pd"
  et_run product feature-init --id 009-mod --spec-path old/spec.md --plan-path old/plan.md --dir "$pd"
  assert_true "et-derived-setup-module-next-names-scope" "$(et_next_has "$mod" 'scope: old/spec.md, old/plan.md')"
  et_run product edit --by 009-mod --spec-path new/spec.md --dir "$pd"
  assert_true "et-derived-set-project-next" "$(et_next_has "$root" 'scope: new/spec.md, old/plan.md')"
  assert_true "et-derived-set-module-next" "$(et_next_has "$mod" 'scope: new/spec.md, old/plan.md')"
  et_run product edit --by 009-mod --spec-path null --dir "$pd"
  assert_true "et-derived-clear-one-project-next" "$(et_tf "$([[ "$(et_next_has "$root" 'scope: old/plan.md')" == true && "$(et_next_has "$root" new/spec.md)" == false ]] && echo true)")"
  assert_true "et-derived-clear-one-module-next" "$(et_tf "$([[ "$(et_next_has "$mod" 'scope: old/plan.md')" == true && "$(et_next_has "$mod" new/spec.md)" == false ]] && echo true)")"
  et_run product feature-init --id 009-mod --plan-path null --dir "$pd"
  assert_true "et-derived-clear-both-project-next" "$(et_tf "$([[ $et_RC -eq 0 && "$(et_next_has "$root" 'scope:')" == false ]] && echo true)")"
  assert_true "et-derived-clear-both-module-next" "$(et_next_has "$mod" '009-mod')"
  assert_true "et-derived-clear-both-module-next-no-scope" "$(et_tf "$([[ "$(et_next_has "$mod" 'scope:')" == false ]] && echo true)")"
  assert_true "et-derived-clear-all-files" "$(et_paths "$pd" 009-mod plan_path null)"
}

et_g_add_unknown_args() {
  local pd; pd="$(et_fresh add-unknown)"
  et_cli_refused "et-add-milestone-unknown" "$pd" "--targt" product add-milestone --id m9-x --title X --targt 2026-12
  et_cli_refused "et-add-feature-unknown" "$pd" "--depends_on" product add-feature --id 009-x --milestone m1-first --title X --depends_on 001-first-feature
  et_run product feature-init --id 002-second-feature --update --dir "$pd"
  assert_true "et-init-refusal-is-one-line" "$(et_tf "$([[ $et_RC -eq 1 && "$(wc -l <<<"$et_ERR")" -le 3 ]] && echo true)")"
}

et_g_path_strict() {
  local pd field flag name value want long; pd="$(et_fresh strict)"; et_feat_md "$pd" 002-second-feature
  long="$(printf 'a%.0s' $(seq 1 513))"
  for field in spec_path plan_path; do
    flag="$(et_flag "$field")"
    while IFS='|' read -r name value want; do
      value="$(printf '%b' "$value")"
      et_refused "et-$field-$name" "$pd" "$want" --by 002-second-feature "$flag" "$value"
      et_cli_refused "et-init-$field-$name" "$pd" "$want" product feature-init --id 002-second-feature "$flag" "$value"
    done <<'EOF_CASES'
c1|a\xc2\x85b.md|control character
linesep|a\xe2\x80\xa8b.md|control character
parasep|a\xe2\x80\xa9b.md|control character
scheme|https://x.example/a.md|scheme
home|~/a.md|~
drive-space|a: b.md|drive letter
EOF_CASES
    et_refused "et-$field-too-long" "$pd" "512" --by 002-second-feature "$flag" "$long"
    et_run product edit --by 002-second-feature "$flag" "${long:1}" --dir "$pd"
    assert_rc "et-$field-512-accepted" 0 "$et_RC" "$et_ERR"
  done
  et_refused "et-title-c1" "$pd" "control character" --by 002-second-feature --title $'a\xc2\x85b'
  et_refused "et-title-linesep" "$pd" "control character" --by 002-second-feature --title $'a\xe2\x80\xa8b'
}

# --- fix 2026-12-22: spec_path / plan_path of an existing feature (product edit, feature-init on-touch) ---
et_flag() { [[ "$1" == spec_path ]] && echo --spec-path || echo --plan-path; }
# et_paths <pd> <id> <field> <want>: ROADMAP.md, index.json and feature.md (when present) all hold <want> ("null" for none)
et_paths() {
  local pd="$1" id="$2" field="$3" want="$4" got md
  got="$(jget "$(node "$TOOLS" product status --dir "$pd" 2>/dev/null)" "String(d.features.find(f=>f.id==='$id').$field)")|$(jget "$(cat "$pd/index.json")" "String(d.features.find(f=>f.id==='$id').$field)")"
  md="$want"
  [[ -f "$pd/features/$id/feature.md" ]] && md="$(node -e 'const io=require(process.argv[1]);const fs=require("fs");process.stdout.write(String(io.parseNestedFrontmatter(fs.readFileSync(process.argv[2],"utf8")).fm[process.argv[3]]))' "$REPO_ROOT/_shared/lib/io.cjs" "$pd/features/$id/feature.md" "$field")"
  et_eq "$got|$md" "$want|$want|$want"
}
# et_cli_refused <name> <pd> <want> <full product args...>: exit 1, first error line names <want>, tree unchanged
et_cli_refused() {
  local name="$1" pd="$2" want="$3" h; shift 3; h="$(tree_hash "$pd")"
  et_run "$@" --dir "$pd"
  assert_true "$name-exit-1-names-reason" "$(et_tf "$([[ $et_RC -eq 1 && "$et_ERR1" == *"$want"* ]] && echo true)")"
  assert_true "$name-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
}

et_g_path_happy() {
  local pd h field flag body; pd="$(et_fresh paths)"; et_feat_md "$pd" 002-second-feature
  body="$(et_body_sha "$pd/features/002-second-feature/feature.md")"
  for field in spec_path plan_path; do
    flag="$(et_flag "$field")"
    et_run product edit --by 002-second-feature "$flag" "project/et49/$field.md" --dir "$pd"
    assert_true "et-$field-set-ok" "$(et_tf "$([[ $et_RC -eq 0 && "$(jget "$et_OUT" 'd.status')" == OK ]] && echo true)")"
    assert_true "et-$field-set-all-files-agree" "$(et_paths "$pd" 002-second-feature "$field" "project/et49/$field.md")"
    assert_true "et-$field-set-one-changelog-line" "$(et_eq "$(grep -c "feature '002-second-feature' $field set to" "$pd/ROADMAP.md")" 1)"
    h="$(tree_hash "$pd")"
    et_run product edit --by 002-second-feature "$flag" "project/et49/$field.md" --dir "$pd"
    assert_true "et-$field-repeat-unchanged" "$(et_tf "$([[ $et_RC -eq 0 && "$(jget "$et_OUT" 'd.status')" == unchanged ]] && echo true)")"
    assert_true "et-$field-repeat-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
    et_run product edit --by 002-second-feature "$flag" null --dir "$pd"
    assert_rc "et-$field-null-exit-0" 0 "$et_RC" "$et_ERR"
    assert_true "et-$field-null-clears-all-files" "$(et_paths "$pd" 002-second-feature "$field" null)"
    et_run product edit --by 003-third-feature "$flag" "project/et49/no-md.md" --dir "$pd"
    assert_true "et-$field-no-feature-md-roadmap-and-index" "$(et_paths "$pd" 003-third-feature "$field" project/et49/no-md.md)"
  done
  assert_true "et-path-no-feature-md-none-created" "$([[ ! -e "$pd/features/003-third-feature" ]] && echo true || echo false)"
  assert_true "et-path-body-unchanged" "$(et_eq "$(et_body_sha "$pd/features/002-second-feature/feature.md")" "$body")"
  et_run product validate --dir "$pd"
  assert_true "et-path-validate-valid" "$(et_eq "$(jget "$et_OUT" 'd.valid')" true)"
  # feature.md created later takes over the paths the ROADMAP.md entry already has
  et_run product feature-init --id 003-third-feature --dir "$pd"
  assert_true "et-path-later-feature-md-mirrors-roadmap" "$(et_paths "$pd" 003-third-feature plan_path project/et49/no-md.md)"
}

et_g_path_refusals() {
  local pd field flag name value want; pd="$(et_fresh path-refuse)"; et_feat_md "$pd" 002-second-feature
  for field in spec_path plan_path; do
    flag="$(et_flag "$field")"
    while IFS='|' read -r name value want; do
      value="$(printf '%b' "$value")"
      et_refused "et-$field-$name" "$pd" "$want" --by 002-second-feature "$flag" "$value"
      et_cli_refused "et-init-$field-$name" "$pd" "$want" product feature-init --id 002-second-feature "$flag" "$value"
      et_cli_refused "et-create-$field-$name" "$pd" "$want" product feature-init --id 003-third-feature "$flag" "$value"
    done <<'EOF_CASES'
traversal|../../etc/passwd|segment
traversal-mid|a/../b.md|segment
absolute|/etc/passwd|relative
drive|C:/x.md|drive letter
backslash|a\\b.md|backslash
empty||must not be empty
flaglike|--phase|looks like a flag
control|a\nb.md|control character
roundtrip|true|does not read back
EOF_CASES
  done
  et_refused "et-path-both-fields" "$pd" "cannot be combined" --by 002-second-feature --spec-path a.md --plan-path b.md
  et_refused "et-path-with-title" "$pd" "cannot be combined" --by 002-second-feature --title T --plan-path b.md
  et_refused "et-path-with-depends-on" "$pd" "cannot be combined" --by 002-second-feature --plan-path b.md --depends-on 003-third-feature
  et_refused "et-path-without-by" "$pd" "requires --by" --plan-path b.md
  et_refused "et-path-unknown-feature" "$pd" "099-nope" --by 099-nope --plan-path b.md
}

et_g_unknown_args() {
  local pd; pd="$(et_fresh unknown)"; et_feat_md "$pd" 002-second-feature
  et_refused "et-unknown-flag-depends-on" "$pd" "--bogus" --by 002-second-feature --depends-on "" --bogus zz
  et_refused "et-unknown-flag-target" "$pd" "--bogus" --milestone m1-first --target 2026-12 --bogus
  et_refused "et-unknown-positional-path" "$pd" "extra.md" --by 002-second-feature --plan-path b.md extra.md
  et_cli_refused "et-init-unknown-flag" "$pd" "--update" product feature-init --id 003-third-feature --update
  et_cli_refused "et-init-unknown-flag-existing" "$pd" "--update" product feature-init --id 002-second-feature --plan-path b.md --update
  et_run product feature-init --id 003-third-feature --phase w1-golden --dir "$pd"
  assert_rc "et-init-phase-still-accepted" 0 "$et_RC" "$et_ERR"
}

et_g_init_existing() {
  local pd h; pd="$(et_fresh on-touch)"
  et_run product feature-init --id 002-second-feature --spec-path project/et49/spec.md --dir "$pd"
  assert_rc "et-init-create-exit-0" 0 "$et_RC" "$et_ERR"
  et_run product feature-init --id 002-second-feature --plan-path project/et49/plan.md --dir "$pd"
  assert_true "et-init-existing-plan-path-ok" "$(et_tf "$([[ $et_RC -eq 0 && "$(jget "$et_OUT" 'd.status')" == OK ]] && echo true)")"
  assert_true "et-init-existing-plan-path-all-files" "$(et_paths "$pd" 002-second-feature plan_path project/et49/plan.md)"
  assert_true "et-init-existing-spec-path-kept" "$(et_paths "$pd" 002-second-feature spec_path project/et49/spec.md)"
  h="$(tree_hash "$pd")"
  et_run product feature-init --id 002-second-feature --plan-path project/et49/plan.md --dir "$pd"
  assert_true "et-init-existing-unchanged" "$(et_tf "$([[ $et_RC -eq 0 && "$(jget "$et_OUT" 'd.status')" == unchanged ]] && echo true)")"
  assert_true "et-init-existing-unchanged-writes-nothing" "$(et_eq "$(tree_hash "$pd")" "$h")"
  et_run product feature-init --id 002-second-feature --spec-path s2.md --plan-path p2.md --dir "$pd"
  assert_true "et-init-existing-both-fields" "$(et_tf "$([[ "$(et_paths "$pd" 002-second-feature spec_path s2.md)" == true && "$(et_paths "$pd" 002-second-feature plan_path p2.md)" == true ]] && echo true)")"
  et_cli_refused "et-init-existing-no-path-flag" "$pd" "already exists" product feature-init --id 002-second-feature
  assert_true "et-init-existing-no-path-flag-hint" "$(et_tf "$([[ "$et_ERR1" == *"product edit --by 002-second-feature --spec-path|--plan-path"* ]] && echo true)")"
  assert_true "et-init-existing-lock-released" "$([[ ! -e "$pd/.product-stage.lock.json" ]] && echo true || echo false)"
}

echo ""
echo "--- spec 049 product-edit-title cases ---"
et_g_happy; et_g_refusals; et_g_modes; et_g_quotes_changelog; et_g_changelog_paths; et_g_existing_modes; et_g_docs
et_g_path_happy; et_g_path_refusals; et_g_unknown_args; et_g_init_existing
et_g_derived_follow; et_g_add_unknown_args; et_g_path_strict
