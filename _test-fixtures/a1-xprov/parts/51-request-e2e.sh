#!/usr/bin/env bash
# Part 51 — spec 038 Wave 8: the not-requested end to end, the retro path, the registry rows, the ADR amendment and the `request` help topic
# (FR-016, FR-021, FR-022; SC-001, SC-006). Sourced by run-tests.sh. Runner calls are counted by the fake runner; the real Codex is never reached.
# Expectations are literals written from the FR text. Doc mutants are put back on COPIES of the real files and the named check must go red.
#   E2E1  SC-001  permitted repo, headless path (no question): recommend, load-check exit 0 / codex_not_requested, 0 runner calls, 0 audit lines
#   E2E2  SC-006  a No answer / an expired marker (10-minute TTL): the claim is request_not_confirmed, the gate is codex_not_requested, 0 runner calls
#   DR1   FR-016  04-audit.md retro: the codex_not_requested entry and the issue tag
#   DR2   FR-021  registry rows plan-review-xprov / design-review-xprov: request-only text, enforcement cells unchanged
#   DR3   FR-022  ADR amendment 2026-12-08: request-only, record, bindings, tier 0, automaton assumption + ai-harness lock pointer  (DOC-automaton)
#   DR4   FR-022  `xprov --help request` exits 0 with the command, the question and the routing; listed in `a1-tools --help`; no prose line over 140
#   MUT   guard self-proof: each defect is put back on a copy and the named check must go red

mk_workdir TMP51 "a1x51"
[[ -n "$TMP51" && -d "$TMP51" ]] || { echo "FAIL  part 51: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_51="$HOME"
export HOME="$TMP51/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT51="$TMP51/count.txt"
ORG51=https://github.com/N3URAL-A1/fixture.git
make_tree # once, outside any subshell: the fake PATH and FAKE_BIN are set up here
SIM51="$FAKE/consent-sim.cjs"
TPL51="$CASES/consent/post-tool-use.answers.template.json"

prep51() {
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT51"
  make_phase p51
  ( cd "$PHASE_REPO" && git remote add origin "$ORG51" )
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
}
cli51() { C_OUT="$(cd "$PHASE_REPO" && env -u A1_VAULT_ROOT node "$TREE_TOOLS" xprov "$@" 2>"$TMP51/err.txt" </dev/null)"; C_RC=$?; C_ERR="$(cat "$TMP51/err.txt")"; }
gate51() {
  FAKE_RUNNER_CASE=approved FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT51" FAKE_RUNNER_SEQUENCE='[{}]' fake_runner_env
  cli51 gate --phase p51 --gate plan-review-xprov --timeout 7
}
calls51() { if [[ -f "$COUNT51" ]]; then wc -l < "$COUNT51" | tr -d ' '; else echo 0; fi; }
auditn51() { wc -l < "$HOME/.a1-xprov/consent-audit.jsonl" 2>/dev/null | tr -d ' ' || true; }
sim51() { node "$SIM51" "$1" >/dev/null 2>"$TMP51/sim.err" || bad "E2E harness: consent-sim failed: $(cat "$TMP51/sim.err")"; }
base51() { echo "\"tree\":\"$TREE\",\"root\":\"$PHASE_REPO\",\"kind\":\"request\",\"phase\":\"p51\""; }
ask51() { sim51 "{\"cmd\":\"ask\",$(base51),\"tool_use\":\"toolu_e51\",\"session\":\"sess_e51\"}"; }
ans51() { sim51 "{\"cmd\":\"answer\",$(base51),\"mode\":\"$1\",\"tool_use\":\"toolu_e51\",\"session\":\"sess_e51\",\"template\":\"$TPL51\"}"; }
age51() { sim51 "{\"cmd\":\"age\",$(base51),\"ms\":660000}"; }

# ---------- E2E1: the headless path of a1-plan 4b (FR-013, FR-015): no question, no claim, no gate call; load-check accepts ----------
caseE2E1() {
  prep51; local audit0; audit0="$(auditn51)"
  cli51 recommend --phase p51
  assert_rc "E2E1 recommend exits 0" 0 "$C_RC" "$C_ERR"
  cli51 load-check --phase p51
  assert_rc "E2E1 load-check exits 0 and Wave 1 is reachable" 0 "$C_RC" "$C_ERR"
  assert_json "E2E1 load-check: accepted codex_not_requested" "$C_OUT" "String(j.accepted)" "codex_not_requested"
  assert_eq "E2E1 0 runner calls" "$(calls51)" "0"
  assert_eq "E2E1 0 questions or claims (no new consent-audit line)" "$(( $(auditn51) - audit0 ))" "0"
  assert_eq "E2E1 no requested-* dir, no xreview index row" "$(find "$HOME/.a1-xprov" -name 'requested-*' 2>/dev/null | wc -l | tr -d ' ')/$([[ -e "$PHASE_DIR/xreview/index.json" ]] && echo row || echo none)" "0/none"
}
caseE2E1

# ---------- E2E2: No answer, expired marker (FR-016) ----------
sc_answer51() {   # sc_answer51 no|yes-expired -> "<claim exit>/<claim reason>/<gate exit>/<gate reason>/<runner calls>"
  prep51; ask51
  if [[ "$1" == no ]]; then ans51 no; else ans51 yes; age51; fi
  cli51 consent request --phase p51; local cr="$C_RC/$(json_get "$C_OUT" "String(j.reason)")"
  gate51
  echo "$cr/$C_RC/$(json_get "$C_OUT" "String(j.reason)")/$(calls51)"
}
assert_eq "E2E2 a No answer: claim refused, gate codex_not_requested, 0 runner calls" "$(sc_answer51 no)" "1/request_not_confirmed/1/codex_not_requested/0"
assert_eq "E2E2 an expired marker (yes after the 10-minute TTL): the same, 0 runner calls" "$(sc_answer51 yes-expired)" "1/request_not_confirmed/1/codex_not_requested/0"

# ---------- documentation checks (DR1-DR4), run on the real files and on mutant copies ----------
RETRO51="$REPO_ROOT/skills/a1-plan/workflows/04-audit.md"
REG51="$REPO_ROOT/_shared/gates-registry.md"
ADR51="$REPO_ROOT/docs/adr/2026-09-24-cross-provider-review-gate.md"
para51() { awk -v RS= -v pat="$2" '$0 ~ pat { print; exit }' "$1"; }   # first blank-line separated paragraph matching a regex
row51() { grep -F -- "| \`$2\` |" "$1" | head -1; }

# check51 <retro> <registry> <adr> <help text> — prints the ids of the violated checks (empty = all hold)
check51() {
  local r="$1" g="$2" a="$3" h="$4" bad="" p row
  p="$(para51 "$r" 'codex_not_requested')"
  [[ -n "$p" && "$p" == *'{id: <gate>, verdict: not_applicable, caught: false}'* && "$p" == *xprov_not_applicable* && "$p" == *'reason `codex_not_requested`'* ]] || bad+=" DR1"
  for row in plan-review-xprov design-review-xprov; do
    row="$(row51 "$g" "$row")"
    [[ "$row" == *'only on request'* && "$row" == *codex_not_requested* && "$row" == *'egress-verify --requests'* ]] || bad+=" DR2a"
    [[ "$row" != *'every plan in a permitted repository goes to Codex'* ]] || bad+=" DR2b"
  done
  [[ "$(row51 "$g" plan-review-xprov)" == *'| a1-plan (workflows/04b-xprov-review.md) | blocking |'* ]] || bad+=" DR2c"
  [[ "$(row51 "$g" design-review-xprov)" == *'(workflows/02-execute.md) | warning |'* ]] || bad+=" DR2d"
  p="$(awk '/^## Addendum 2026-12-08/ { on = 1; print; next } on && /^## / { exit } on { print }' "$a")"
  [[ "$p" == *'038'* && "$p" == *'only on request'* && "$p" == *'a1-requested.json'* && "$p" == *'egress'* && "$p" == *'tier 0'* ]] || bad+=" DR3a"
  [[ "$p" == *'whoever answers the TUI question counts as the owner'* && "$p" == *'orchestrator lock'* && "$p" == *ai-harness* ]] || bad+=" DR3b"
  [[ "$h" == *'xprov consent request --phase'* && "$h" == *'xprov recommend'* && "$h" == *'--kind request'* && "$h" == *codex_not_requested* && "$h" == *request_not_possible* && "$h" == *'egress-verify --requests'* ]] || bad+=" DR4"
  printf '%s' "$bad"
}

HELPREQ51="$(cd "$TMP51" && node "$TOOLS" xprov --help request 2>"$TMP51/err.txt" </dev/null)"; HELPREQ_RC51=$?
assert_rc "DR4 xprov --help request" 0 "$HELPREQ_RC51" "$(cat "$TMP51/err.txt")"
ALL51="$(cd "$TMP51" && node "$TOOLS" --help 2>/dev/null </dev/null)"
[[ "$ALL51" == *'a1-tools xprov --help request'* ]] && ok "DR4 a1-tools --help carries the request topic" || bad "DR4 a1-tools --help lacks the request topic header"
assert_eq "DR4 no prose line over 140 characters in the request topic" "$(awk 'length($0) > 140 && $0 !~ /^ *node <repo>/ { n++ } END { print n + 0 }' <<<"$HELPREQ51")" "0"
R51="$(check51 "$RETRO51" "$REG51" "$ADR51" "$HELPREQ51")"
assert_eq "DR1-DR4 the real files hold every check (violations: none)" "${R51:-none}" "none"

# cut51 <real file> <literal> <name> — a copy of the file without the literal (every occurrence); prints the copy's path; a missed literal is a FAIL
cut51() {
  node -e '
    const fs = require("fs"); const [src, lit, dst] = process.argv.slice(1); const s = fs.readFileSync(src, "utf8");
    if (!s.includes(lit)) { console.error("literal not found: " + lit); process.exit(3); }
    fs.writeFileSync(dst, s.split(lit).join(""));
  ' "$1" "$2" "$TMP51/mut.$3" || { bad "MUT harness: $3: literal missing in $1: $2"; return 1; }
  echo "$TMP51/mut.$3"
}
mut51() {   # mut51 <id> <which: r|g|a|h> <file> <literal> — the named check must go red on the copy
  local id="$1" w="$2" c r g="$REG51" a="$ADR51" rt="$RETRO51" h="$HELPREQ51"
  c="$(cut51 "$3" "$4" "$id")" || return 0
  case "$w" in r) rt="$c" ;; g) g="$c" ;; a) a="$c" ;; h) h="$(<"$c")" ;; esac
  r="$(check51 "$rt" "$g" "$a" "$h")"
  [[ "$r" == *"$id"* ]] && ok "$id RED [mutant]: dropping '${4:0:50}' trips the check" || bad "$id RED [mutant]: the guard is dead (violations: '${r:-none}')"
}
printf '%s\n' "$HELPREQ51" > "$TMP51/help.txt"
mut51 DR1 r "$RETRO51" 'xprov_not_applicable'
mut51 DR2a g "$REG51" 'egress-verify --requests'
mut51 DR2c g "$REG51" '(workflows/04b-xprov-review.md) | blocking |'
mut51 DR3a a "$ADR51" 'a1-requested.json'
mut51 DR3b a "$ADR51" 'whoever answers the TUI question counts as the owner'
mut51 DR3b a "$ADR51" 'orchestrator lock'
mut51 DR4 h "$TMP51/help.txt" 'xprov consent request --phase'

# DR2b: the old sentence put back into a copy of the registry
node -e '
  const fs = require("fs"); const s = fs.readFileSync(process.argv[1], "utf8");
  fs.writeFileSync(process.argv[2], s.replace("| `plan-review-xprov` |", () => "| `plan-review-xprov` | every plan in a permitted repository goes to Codex |"));
' "$REG51" "$TMP51/mut.DR2b"
[[ "$(check51 "$RETRO51" "$TMP51/mut.DR2b" "$ADR51" "$HELPREQ51")" == *DR2b* ]] && ok "DR2b RED [mutant]: the automatic sentence back in the row trips the check" || bad "DR2b RED [mutant]: the guard is dead"

export HOME="$SAVED_HOME_51"
