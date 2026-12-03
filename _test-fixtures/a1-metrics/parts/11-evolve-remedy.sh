# Part 11 — spec 035 Wave 5: a1-evolve asks for the mechanical check and shows the remedy share
# (FR-014, FR-015, FR-018). The workflow dir can be overridden (A1_EV_WORKFLOWS) so a RED proof runs
# on a broken temp copy.
#
# Each case names the change that turns it red:
#   EV1  03-propose.md format/rule : the `Mechanical check:` or `Reason (prose-only):` line deleted,
#                                    or the "prose-only without reason is not allowed" rule deleted
#   EV2  04-apply.md row rule      : the `prose-only — <reason>` same-cell wording deleted
#   EV3  CLI remedy.share          : classifyRemedy()/summarizeRemedy() in fix.cjs changed;
#                                    03-propose.md without the fenced count-postmortems-since command

EV_DIR="${A1_EV_WORKFLOWS:-$REPO_ROOT/skills/a1-evolve/workflows}"
EV_PROPOSE="$(cat "$EV_DIR/03-propose.md")"
EV_APPLY="$(cat "$EV_DIR/04-apply.md")"

# ---- EV1 FR-014 ----
assert_has "EV1a proposal format has Mechanical check line" "$EV_PROPOSE" "Mechanical check: <"
assert_has "EV1b proposal format has Reason (prose-only) line" "$EV_PROPOSE" "Reason (prose-only): <"
assert_has "EV1c rule: prose-only without reason not allowed" "$EV_PROPOSE" "without a filled \`Reason (prose-only):\` line is not allowed"
# the format lines sit inside the fenced example block (before "## Proposal rules")
EV_FMT="$(awk '/^## Proposal rules/{exit} {print}' "$EV_DIR/03-propose.md")"
assert_has "EV1d Mechanical check line inside the format block" "$EV_FMT" "Mechanical check:"
assert_has "EV1e Reason line inside the format block" "$EV_FMT" "Reason (prose-only):"

# ---- EV2 FR-015 ----
assert_has "EV2a prose-only row carries the reason in the same cell" "$EV_APPLY" 'prose-only — <reason>'
assert_has "EV2b the tag prose-only stays" "$EV_APPLY" "Record \`prose-only\` honestly"
assert_has "EV2c reason comes from the proposal" "$EV_APPLY" "Reason (prose-only):"
# negative control: the cluster reader (02-cluster.md) is unchanged and still keyed on the bare tag
assert_has "EV2d cluster parser still matches the prose-only tag" "$(cat "$EV_DIR/02-cluster.md")" "every row tagged \`prose-only\`"

# ---- EV3 FR-018: 5 postmortems, 2 remedy-backed -> "2 of 5 (40%)" ----
assert_has "EV3a propose.md runs count-postmortems-since --since" "$EV_PROPOSE" "fix count-postmortems-since --since"
assert_has "EV3b summary line shows remedy.share" "$EV_PROPOSE" "Remedy-backed postmortems since last run: <remedy.share>"
assert_has "EV3g summary line shows remedy.headless" "$EV_PROPOSE" "Headless postmortems awaiting manual remedy classification: <remedy.headless>"
assert_has "EV3c known mtime limit is written down" "$EV_PROPOSE" "can overcount"
mk_workdir EV_V ev
EV_PD="$EV_V/project/a1-specforge/postmortems"; mkdir -p "$EV_PD"
for i in 1 2 3 4 5; do
  case $i in
    1) extra=$'remedy_kind: lint\nremedy_target: some-lint' ;;
    2) extra=$'remedy_kind: test\nremedy_target: some-suite' ;;
    3) extra=$'remedy_kind: none\nremedy_reason: judgment call' ;;
    *) extra='' ;;
  esac
  printf -- '---\ntype: postmortem\nbug_slug: ev%s\n%s\n---\n\n# x\n' "$i" "$extra" | sed '/^$/N;/^\n$/D' > "$EV_PD/2026-12-0$i-ev$i.md"
  touch -t 202612010000 "$EV_PD/2026-12-0$i-ev$i.md"
done
run_tools "$EV_V" fix count-postmortems-since --since 2026-11-30T00:00:00Z
assert_rc "EV3d count-postmortems-since exit 0" 0 "$RC" "$OUT"
assert_has "EV3e remedy.share is '2 of 5 (40%)'" "$OUT" '"share": "2 of 5 (40%)"'
# negative control: a cutoff after every mtime counts zero (share is not a constant)
run_tools "$EV_V" fix count-postmortems-since --since 2026-12-02T00:00:00Z
assert_has "EV3f later cutoff gives '0 of 0'" "$OUT" '"share": "0 of 0"'
