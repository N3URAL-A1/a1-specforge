#!/usr/bin/env bash
# Self-checks of the helpers in lib.sh (L1-L6). Sourced by run-tests.sh. These do not need the modules under test.

echo "== L1-L4: fx_repo builds the tree shapes the evidence cases rely on"
fx_repo "$WORK/lib-repo"
fx_put "lib/a.cjs" $'line1\nline2\n'
fx_put "bin/tool.sh" "x"
fx_commit "base"
LIB_BASE="$FX_SHA"
fx_symlink "lib/link.cjs" "a.cjs"
fx_submodule_entry "vendor/sub" "$LIB_BASE"
fx_mv "lib/a.cjs" "lib/b.cjs"
fx_rm "bin/tool.sh"
fx_commit "head"
LIB_HEAD="$FX_SHA"

modes="$(fx_git ls-tree -r "$LIB_HEAD" | awk '{print $1" "$4}' | tr '\n' ';')"
case "$modes" in
  *"120000 lib/link.cjs"*) pass_case "L1 symlink entry has mode 120000" ;;
  *) fail_case "L1 symlink mode: $modes" ;;
esac
case "$modes" in
  *"160000 vendor/sub"*) pass_case "L2 gitlink entry has mode 160000" ;;
  *) fail_case "L2 gitlink mode: $modes" ;;
esac
status="$(fx_git diff -M --name-status "$LIB_BASE" "$LIB_HEAD" | awk '{print $1}' | cut -c1 | sort | tr '\n' ',')"
case "$status" in
  *D*R*|*A*D*R*) pass_case "L3 rename and delete are visible to git diff -M ($status)" ;;
  *) fail_case "L3 expected R and D in the diff, got $status" ;;
esac
if [[ "$LIB_BASE" =~ ^[0-9a-f]{40}$ && "$LIB_HEAD" =~ ^[0-9a-f]{40}$ && "$LIB_BASE" != "$LIB_HEAD" ]]; then
  pass_case "L4 fx_commit sets two distinct 40-hex shas"
else
  fail_case "L4 shas: $LIB_BASE $LIB_HEAD"
fi

echo "== L5-L6: assert_no_loss accepts a lossless result and flags a lost BLOCKER"
fx_block "$WORK/nl-in.json" '{"blocker":[{"title":"A","file":"x.cjs","line":3},{"title":"B"}],"major":[],"minor":[]}'
fx_block "$WORK/nl-ok.json" '{"blocker":[{"title":"A","file":"x.cjs","line":3,"source":"reinhard"},{"title":"B","source":"reinhard"}],"major":[],"minor":[]}'
fx_block "$WORK/nl-merged.json" '{"blocker":[{"title":"A","source":"reinhard+samuel","merged_from":[{"source":"reinhard","severity":"blocker","title":"A","file":"x.cjs","line":3},{"source":"samuel","severity":"major","title":"Z"}]},{"title":"B"}],"major":[],"minor":[]}'
fx_block "$WORK/nl-lost.json" '{"blocker":[{"title":"A","file":"x.cjs","line":3}],"major":[{"title":"B"}],"minor":[]}'
if assert_no_loss "$WORK/nl-ok.json" "$WORK/nl-in.json" 2>/dev/null && assert_no_loss "$WORK/nl-merged.json" "$WORK/nl-in.json" 2>/dev/null; then
  pass_case "L5 lossless plain and merged results pass"
else
  fail_case "L5 assert_no_loss rejected a lossless result"
fi
if assert_no_loss "$WORK/nl-lost.json" "$WORK/nl-in.json" 2>/dev/null; then
  fail_case "L6 assert_no_loss accepted a downgraded BLOCKER"
else
  pass_case "L6 a BLOCKER that moved to major is flagged"
fi
