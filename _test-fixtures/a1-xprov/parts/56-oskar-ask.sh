#!/usr/bin/env bash
# Part 56 — spec 041 (feature 051) wave 3: `xprov consent oskar-ask`, the ask side of the Oskar route, shard d. Sourced by run-tests.sh.
# The fake orchestrator of the a1-owner suite runs on a private tmux socket below the suite root and its pane is pinned (the real owner-route probe says
# `oskar`); the tree copy is in TEST MODE (make_oskar_tree). The checks are in fake/oskar/ask-checks.cjs and run the CLI of the tree copy against a fixture
# repo (own-org origin, permit, PLAN.md, one ADR) and fixture vaults (fake/oskar/hubs). Expectations are literals written from the FR text.
#   A1  every check of ask-checks.cjs passes on the tree copy: the happy path (0600 question, binding, message, audit, no marker, protected stores byte-equal),
#       the 8-input `owner ask` loop (exit 4), the kind and flag scope (exit 2), route_dialog in every probe state (nothing written, < 1.5 s incl. process start),
#       plan_missing / request_not_possible / bad --doc / home mismatch, Vodafone (hub states), not_recommended, dialog_in_progress     [FR-001..004, 006, 007, 016, 018, 020]
#   A2  mutant arms (one production change on a tree copy each, an anchor miss is a FAIL): probe bypassed, question written before the checks, --kind accepted,
#       --via-oskar accepted on `record`, Vodafone / yardstick / dialog checks removed, buildFor result unchecked — each turns its named check red
#   A3  the pane is not `claude`: route_dialog, nothing written

mk_workdir TMP56 "a1x56"
[[ -n "$TMP56" && -d "$TMP56" ]] || { echo "FAIL  part 56: mk_workdir failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_56="$HOME"
export HOME="$TMP56/home"; mkdir -p "$HOME"
ORG56=https://github.com/N3URAL-A1/fixture.git
AC56="$XP_OSKAR_DIR/ask-checks.cjs"

make_oskar_tree; T56="$TREE"
make_phase p56; REPO56="$(cd "$PHASE_REPO" && pwd -P)"
mkdir -p "$REPO56/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO56/docs/adr/d56.md"
git -C "$REPO56" add -A && git -C "$REPO56" commit -qm "fixture: adr"
git -C "$REPO56" remote add origin "$ORG56"
write_permit "$REPO56" fixture record/2026-09-24-fixture.md
STATUS56_BEFORE="$(git -C "$REPO56" status --porcelain)"

if ! xp_oskar_orch_start; then bad "A1 harness: the fake orchestrator did not start"; export HOME="$SAVED_HOME_56"; return 0 2>/dev/null || exit 1; fi
rm -f "$A1_OWNER_STATE_DIR/pin.json" 2>/dev/null
xp_oskar_pin "$T56" oskar-56 || { bad "A1 harness: the fake orchestrator pane could not be pinned"; owner_fake_orch_stop; export HOME="$SAVED_HOME_56"; return 0 2>/dev/null || exit 1; }

run56() { # <tree> [XP_ONLY] — sets A56_OUT, A56_RC
  A56_OUT="$(XP_ONLY="${2:-}" A1_FX_ROOT="$A1_FX_ROOT" A1_XP_HUBS="$XP_OSKAR_DIR/hubs" A1_XP_CASES="$CASES" A1_XP_FAKE="$FAKE" node "$AC56" "$1" "$REPO56" p56 docs/adr/d56.md 2>&1)"; A56_RC=$?
}

# --- A1 ---
run56 "$T56"
A56_PASS="$(printf '%s\n' "$A56_OUT" | grep -c '^PASS  ')"; A56_FAIL="$(printf '%s\n' "$A56_OUT" | grep -c '^FAIL  ')"
assert_rc "A1 the ask checks exit 0 on the tree copy" 0 "$A56_RC" "$(printf '%s\n' "$A56_OUT" | grep '^FAIL' | head -n 3)"
[[ "$A56_PASS" -ge 30 && "$A56_FAIL" -eq 0 ]] && ok "A1 $A56_PASS ask checks passed, 0 failed (at least 30 ran)" || bad "A1 ask checks: $A56_PASS passed, $A56_FAIL failed (want >= 30 and 0)"
while IFS= read -r l56; do [[ "$l56" == FAIL* ]] && bad "A1 ${l56#FAIL  }"; done <<< "$A56_OUT"
assert_eq "A1 the fixture repo is as before after the checks (no symlink, no stray file)" "$(git -C "$REPO56" status --porcelain)" "$STATUS56_BEFORE"
assert_eq "A1 the fixture origin is restored" "$(git -C "$REPO56" config --get remote.origin.url)" "$ORG56"

# --- A3: the pane is not `claude` ---
if xp_oskar_orch_start orchestrator notclaude; then
  A56_OUT="$(cd "$REPO56" && env A1_FX_ROOT="$A1_FX_ROOT" A1_HOST_ID=aiserver A1_VAULT_ROOT="$TMP56" A1_OWNER_STATE_DIR="$A1_OWNER_STATE_DIR" A1_OWNER_TMUX_SOCKET="$A1_OWNER_TMUX_SOCKET" node "$T56/_shared/a1-tools.cjs" xprov consent oskar-ask --phase p56 --spec-size L 2>/dev/null)"; A56_RC=$?
  assert_rc "A3 a pane that does not run claude gives route_dialog (exit 1)" 1 "$A56_RC"
  assert_json "A3 the reason is route_dialog" "$A56_OUT" "j.reason" "route_dialog"
else bad "A3 harness: the fake orchestrator with another pane command did not start"; fi
owner_fake_orch_stop
xp_oskar_orch_start || bad "A2 harness: the fake orchestrator did not restart"
xp_oskar_pin "$T56" oskar-56 || bad "A2 harness: the pane could not be pinned again"

# --- A2: mutant arms ---
mut56() { # <arm-name> <tree-relative-file> <anchor> <replacement> <name of the check that must go red>
  make_oskar_tree
  xp_mutant_arm "$1" "$TREE/$2" "$3" "$4" || return 0
  run56 "$TREE" "$5"
  case "$A56_OUT" in *"FAIL  $5"*) ok "A2 mutant $1: the check '$5' goes red" ;; *) bad "A2 mutant $1: the check '$5' did not go red (rc $A56_RC)" ;; esac
  [[ "$A56_RC" -ne 0 ]] && ok "A2 mutant $1: the ask checks exit non-zero" || bad "A2 mutant $1: the ask checks still exit 0"
}
HOSTCHK='route_dialog: A1_HOST_ID not aiserver writes no file and no audit line'
mut56 "route probe bypassed" _shared/lib/xprov-consent-oskar.cjs "if (via !== 'oskar') return refuse(" "if (false) return refuse(" "$HOSTCHK"
mut56 "question written before the checks" _shared/lib/xprov-consent-oskar.cjs 'const via = routeOf();' 'const via = routeOf(); writeNew(b, o, BND.bindingOf(b, RI.readOrigin(o.root), "/x"));' "$HOSTCHK"
mut56 "vodafone check removed" _shared/lib/xprov-consent-oskar.cjs 'if (vf !== null) return refuseAudited(' 'if (false) return refuseAudited(' 'vodafone: a hub with cluster: vodafone is vodafone_repo and writes nothing'
mut56 "yardstick removed" _shared/lib/xprov-consent-oskar.cjs "if (b.recommendation.recommend !== 'yes' || b.recommendation.possible !== true) return refuseAudited(" 'if (false) return refuseAudited(' 'not_recommended: a target without an architecture signal (no L, no waves, no document named) is refused and writes nothing'
mut56 "dialog check removed" _shared/lib/xprov-consent-oskar.cjs 'if (dialogInProgress(b.key)) return refuseAudited(' 'if (false) return refuseAudited(' 'dialog_in_progress: a pending dialog marker for the repository and kind request blocks the ask and writes nothing'
mut56 "buildFor refusal unchecked" _shared/lib/xprov-consent-oskar.cjs 'if (!b.ok) return refuseAudited(b.reason, b.detail);' '' 'oskar-ask: a phase without PLAN.md is plan_missing and writes nothing; a phase that does not exist is a usage error (exit 2)'
mut56 "home mismatch removed" _shared/lib/xprov-consent-oskar.cjs 'if (why !== null) { T.phaseOf(o.root, o.phase); return refuse(' 'if (false) { T.phaseOf(o.root, o.phase); return refuse(' 'oskar-ask: a home mismatch is owner_home_mismatch and writes nothing'
mut56 "--kind accepted by oskar-ask" _shared/lib/xprov-consent.cjs "'oskar-ask': { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', session: 'string' }," "'oskar-ask': { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', session: 'string', kind: 'string' }," 'oskar-ask: it has no --kind flag (exit 2), no answer input and nothing else it does not know (exit 2)'
mut56 "--via-oskar accepted by record" _shared/lib/xprov-consent.cjs "record: { kind: 'string', repo: 'string', 'ludwig-record': 'string' }," "record: { kind: 'string', repo: 'string', 'ludwig-record': 'string', 'via-oskar': 'string' }," 'xprov consent: --via-oskar on record, waive, allowlist, decline, revoke, question and ensure exits 2 and writes nothing'
mut56 "--via-oskar accepted by question" _shared/lib/xprov-consent.cjs "question: { kind: 'string', repo: 'string', 'ludwig-record': 'string', run: 'string', ...SCOPE_FLAGS }," "question: { kind: 'string', repo: 'string', 'ludwig-record': 'string', run: 'string', 'via-oskar': 'string', ...SCOPE_FLAGS }," 'xprov consent: --via-oskar on record, waive, allowlist, decline, revoke, question and ensure exits 2 and writes nothing'
mut56 "transcript without via-oskar accepted" _shared/lib/xprov-consent.cjs "if ('transcript' in flags && !('via-oskar' in flags)) return usage(" "if (false) return usage(" 'xprov consent request: --transcript without --via-oskar and a bad qid shape are usage errors (exit 2)'
mut56 "ask refusals leave no audit line" _shared/lib/xprov-consent-oskar.cjs "const logged = audit.append({ qid: null, event: 'ask', reason, source: 'delegation' });" "const logged = { ok: true };" 'audit: every refusal above except route_dialog and owner_home_mismatch wrote one ask line with qid null; the questions written are exactly the asks that succeeded'
mut56 "home mismatch audited too" _shared/lib/xprov-consent-oskar.cjs "return refuse('owner_home_mismatch'," "return refuseAudited('owner_home_mismatch'," 'oskar-ask: a home mismatch is owner_home_mismatch and writes nothing'
mut56 "route_dialog audited too" _shared/lib/xprov-consent-oskar.cjs "if (via !== 'oskar') return refuse('route_dialog'," "if (via !== 'oskar') return refuseAudited('route_dialog'," "$HOSTCHK"
mut56 "message names the asker tools path" _shared/lib/xprov-consent-oskar.cjs "const TOOLS_PLACEHOLDER = '<a1-tools>';" "const TOOLS_PLACEHOLDER = require('path').join(__dirname, '..', 'a1-tools.cjs');" 'oskar-ask: the message names no path or environment value of the asker (review round 1, trust boundary): a placeholder for the tools, no absolute path, no A1_VAULT_ROOT'
owner_fake_orch_stop
export HOME="$SAVED_HOME_56"
