#!/usr/bin/env bash
# Part 50 — spec 038 Wave 7: the workflows ask for Codex only on request (FR-013, FR-014, FR-015, FR-019, FR-020). Static checks on the REAL
# tree (04b-xprov-review.md, 02-execute.md 2b-d, 01-load.md Step 0c, the help modules); expectations are literals from the FR text.
# Sourced by run-tests.sh. check50 prints the ids of the violated checks (empty = all hold) and runs on the real files and on mutant copies.
#   RW1  FR-013  04b: no gate call before the first `consent request`; the gate call line names no unconditional position
#   RW2  FR-015  no-chat row and the byte-exact notice in 04b and 02-execute
#   RW3  FR-014  02-execute 2b-d: per-file notice byte-exact, ask only on `recommend: "yes"` and `possible: true`, no --spec-size, claim before gate
#   RW4  FR-020  no automatic permit question: no `--kind consent|classification|decline`, no `consent decline` step in 04b or 02-execute
#   RW5  FR-013  --spec-size derived from `size:` of <spec_path>, flag omitted without it
#   RW6  01-load Step 0c knows codex_not_requested and the owner-home stickiness
#   RW7  FR-019/FR-020  help: decline only as legacy, no-permit notices in `xprov --help routing`, request path in `xprov --help consent`
#   MUT  guard self-proof: each defect is put back on a copy of the real file and the named check must go red

mk_workdir TMP50 "a1x50"
[[ -n "$TMP50" && -d "$TMP50" ]] || { echo "FAIL  part 50: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
B50="$REPO_ROOT/skills/a1-plan/workflows/04b-xprov-review.md"
X50="$REPO_ROOT/skills/a1-execute/workflows/02-execute.md"
L50="$REPO_ROOT/skills/a1-execute/workflows/01-load.md"
NOCHAT50='ℹ Codex not requested (no chat): Claude-only review.'
FILE50='ℹ Codex not requested for <file>: Claude-only review.'

# fenced50 <file> — the fenced lines only (prose that names a call counts for nothing)
fenced50() { awk '/^[[:space:]]*```/ { on = !on; next } on { print }' "$1"; }
# sec50 <file> <start-regex> <end-regex> — a section, start line included, end line excluded
sec50() { S50="$2" E50="$3" awk '$0 ~ ENVIRON["S50"] { on = 1; print; next } on && $0 ~ ENVIRON["E50"] { exit } on { print }' "$1"; }
# first line number of a fixed string in the fenced lines of <file>, "none" when absent
fl50() { fenced50 "$1" | grep -nF -- "$2" | head -1 | cut -d: -f1 | { read -r n; echo "${n:-none}"; }; }

check50() { # <04b> <02-execute> <01-load>
  local b="$1" x="$2" l="$3" bad="" g c sec fence
  g="$(fl50 "$b" 'xprov gate --phase <phase_name> --gate plan-review-xprov')"; c="$(fl50 "$b" 'xprov consent request --phase <phase_name>')"
  if [[ "$g" == none || "$c" == none || "$c" -gt "$g" ]]; then bad+=" RW1a"; fi
  [[ "$(fl50 "$b" 'xprov gate --gate design-review-xprov')" != none ]] && grep -qF -- 'Only after `consent request` exited 0 run the gate' "$b" || bad+=" RW1b"
  [[ "$(grep -cF -- "$NOCHAT50" "$b")" -ge 1 ]] || bad+=" RW2a"
  [[ "$(grep -cF -- "$NOCHAT50" "$x")" -ge 1 ]] || bad+=" RW2b"
  grep -qF -- 'Headless, CI' "$b" || grep -qF -- 'headless, CI, subagent, `claude -p`, intent run' "$b" || bad+=" RW2c"
  sec="$(sec50 "$x" '^### 2b-d\.' '^### 2c\.')"
  [[ "$sec" == *"$FILE50"* ]] || bad+=" RW3a"
  [[ "$sec" == *'`recommend: "yes"` and `possible: true`'* ]] || bad+=" RW3b"
  fence="$(printf '%s\n' "$sec" | awk '/^[[:space:]]*```/ { on = !on; next } on { print }')"
  [[ "$(grep -c -- '--spec-size' <<<"$fence")" == 0 ]] || bad+=" RW3c"
  grep -q -- 'xprov recommend --phase <phase_name> --doc' <<<"$fence" || bad+=" RW3d"
  c="$(grep -nF -- 'xprov consent request' <<<"$fence" | head -1 | cut -d: -f1)"
  g="$(grep -nF -- 'xprov gate --gate design-review-xprov' <<<"$fence" | head -1 | cut -d: -f1)"
  if [[ -z "$c" || -z "$g" || "$c" -gt "$g" ]]; then bad+=" RW3e"; fi
  if grep -qE -- '--kind (consent|classification|decline)|consent decline' "$b" "$x"; then bad+=" RW4"; fi
  grep -qF -- 'SIZE_ARGS="--spec-size <spec_size>"' "$b" && grep -qF -- 'frontmatter of the a1-plan input `<spec_path>`' "$b" && grep -qF -- 'without `<spec_path>` or a valid `size:`' "$b" || bad+=" RW5"
  grep -qF -- 'accepted: "codex_not_requested"' "$l" && grep -qF -- 'owner-home' "$l" || bad+=" RW6"
  printf '%s' "$bad"
}

R50="$(check50 "$B50" "$X50" "$L50")"
assert_eq "RW1-RW6 the real workflows hold every static check (violations: none)" "${R50:-none}" "none"
[[ "$(wc -l < "$B50" | tr -d ' ')" -le 80 ]] && ok "RW1 04b stays within its 80-line reading budget" || bad "RW1 04b grew past 80 lines"

# ---- RW7: help text ----
helpt50() { node -e '
  const L = process.argv[1] + "/_shared/lib/";
  const C = require(L + "help-xprov-consent.cjs"), M = require(L + "help-xprov-topics.cjs");
  const n = (x) => x.replace(/\s+/g, " "); const t = { help: n(C.CONSENT_HELP), consent: n(C.XPROV_TOPICS_CONSENT.consent), routing: n(M.XPROV_TOPICS_MAIN.routing), edge: n(M.XPROV_TOPICS_MAIN["edge-cases"]) };
  process.stdout.write(JSON.stringify(t));' "$REPO_ROOT"; }
HT50="$(helpt50)"
assert_json "RW7 CONSENT_HELP: the word legacy comes before the first decline mention" "$HT50" "j.help.indexOf('legacy') >= 0 && j.help.indexOf('legacy') < j.help.indexOf('decline')" "true"
assert_json "RW7 no topic offers --kind decline or consent decline as a step" "$HT50" "[j.consent, j.routing, j.edge].every((t) => !/--kind decline|consent decline/.test(t))" "true"
assert_json "RW7 CONSENT_HELP names decline only as legacy (every decline line sits in the legacy block)" "$HT50" "(() => { const h = j.help, a = h.indexOf('legacy'); const lines = h.split('\n'); let seen = false, ok = true; for (const l of lines) { if (/legacy/.test(l)) seen = true; if (/--kind decline|consent decline/.test(l) && !seen) ok = false; } return ok && a >= 0; })()" "true"
assert_json "RW7 CONSENT_HELP keeps consent decline readable and owner_declined accepted" "$HT50" "j.help.includes('consent decline') && j.help.includes('owner_declined')" "true"
assert_json "RW7 routing: the no-permit notice with the recommendation" "$HT50" "j.routing.includes('Codex not requested: no Codex permit for this repository (recommendation: <yes|no>); Claude-only review.')" "true"
assert_json "RW7 routing: recommended but no permit" "$HT50" "j.routing.includes('Codex is recommended (<signals>) but this repository has no permit')" "true"
assert_json "RW7 routing: codex_not_requested notice and the no-chat line" "$HT50" "j.routing.includes('codex_not_requested') && j.routing.includes('Codex not requested (no chat): Claude-only review.')" "true"
assert_json "RW7 consent topic: the permit question only after the owner asks for Codex, request question per target" "$HT50" "j.consent.includes('only when the owner asks for Codex in chat') && j.consent.includes('--kind request') && !j.consent.includes('Ask once')" "true"
assert_json "RW7 consent topic keeps the five permit command lines" "$HT50" "j.consent.includes('consent question --kind consent --phase <phase_name>') && j.consent.includes('consent record --kind consent')" "true"
assert_json "RW7 edge-cases: a request-only default" "$HT50" "j.edge.includes('codex_not_requested')" "true"

# ---- MUT: guard self-proof, one defect per copy ----
mut50() { # <id> <expected check> <file kind b|x|l> <python-style sed expression applied with awk/sed>
  local id="$1" want="$2" kind="$3" expr="$4" b="$B50" x="$X50" l="$L50" out
  case "$kind" in
    b) b="$TMP50/b.md"; sed "$expr" "$B50" > "$b" ;;
    x) x="$TMP50/x.md"; sed "$expr" "$X50" > "$x" ;;
    l) l="$TMP50/l.md"; sed "$expr" "$L50" > "$l" ;;
  esac
  out="$(check50 "$b" "$x" "$l")"
  [[ "$out" == *"$want"* ]] && ok "MUT $id: the defect turns $want red" || bad "MUT $id: $want stayed green (got: ${out:-none})"
}
# the claim call is gone: the plan gate has no request in front of it
mut50 gate-without-claim RW1a b 's/xprov consent request --phase <phase_name> \$SIZE_ARGS/xprov consent status --phase <phase_name> $SIZE_ARGS/'
mut50 no-nochat-04b RW2a b 's/Codex not requested (no chat)/Codex skipped/'
mut50 no-nochat-02 RW2b x 's/Codex not requested (no chat)/Codex skipped/'
mut50 file-notice RW3a x 's/Codex not requested for <file>/Codex skipped for <file>/'
mut50 ask-always RW3b x 's/`recommend: "yes"` and `possible: true`/anything/'
mut50 spec-size-in-execute RW3c x 's#xprov recommend --phase <phase_name> --doc "\$f"#xprov recommend --phase <phase_name> --doc "$f" --spec-size L#'
mut50 automatic-permit RW4 b 's#xprov consent request --phase <phase_name> \$SIZE_ARGS > "\$XREVIEW_DIR/request-claim.last-run.json"#xprov consent question --kind consent --phase <phase_name> > "$XREVIEW_DIR/c.json"#'
mut50 decline-step RW4 x 's#xprov consent request --phase <phase_name> --doc "<file>" > #xprov consent decline --phase <phase_name> > #'
mut50 no-size-source RW5 b 's/frontmatter of the a1-plan input `<spec_path>`/frontmatter of nothing/'
mut50 no-sticky RW6 l 's/owner-home/somewhere/g'
a1_fx_rm_tree "$TMP50"
