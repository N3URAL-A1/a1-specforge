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
#   A4  session id of the record (spec 042 FR-002, FR-003): the shared helper's order and secret refusal through `xprov consent oskar-ask`, 3 mutant arms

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

# --- A4: the session id of the question record (spec 042 FR-002, FR-003): the same helper as `owner ask`, one order ---
# sid56_case <scenario> <tree> — runs `xprov consent oskar-ask` of <tree> with an explicit CLAUDE_* environment (the variables of THIS session are unset)
# against the fixture repo and a fixture vault; returns 0 when the scenario holds, 1 when not. Expectations are literals written from the FR text.
SECRET56="ghp_""a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"
# an own fixture repository: the checks of A1 leave dialog markers for REPO56, which would turn every ask here into dialog_in_progress
make_phase p56s; REPOS56="$(cd "$PHASE_REPO" && pwd -P)"
mkdir -p "$REPOS56/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPOS56/docs/adr/d56.md"
git -C "$REPOS56" add -A && git -C "$REPOS56" commit -qm "fixture: adr"
git -C "$REPOS56" remote add origin "$ORG56"
write_permit "$REPOS56" fixture record/2026-09-24-fixture.md
xp_oskar_vault "$TMP56/v-sid" "$(basename "$REPOS56")" other || bad "A4 harness: the fixture vault could not be made"
sid56_run() { # <tree> <env assignments...> -- <extra flags...>; sets S56_RC, S56_SID ('' when no question was written), S56_NEW (count of new question files)
  local tree="$1"; shift
  local envs=() flags=() seen=0 a before after qid
  for a in "$@"; do if [[ "$a" == "--" ]]; then seen=1; elif [[ $seen -eq 0 ]]; then envs+=("$a"); else flags+=("$a"); fi; done
  before="$(find "$A1_OWNER_STATE_DIR" -maxdepth 1 -name 'q-*.json' 2>/dev/null | wc -l | tr -d ' ')"
  S56_OUT="$(cd "$REPOS56" && env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID A1_FX_ROOT="$A1_FX_ROOT" A1_HOST_ID=aiserver A1_VAULT_ROOT="$TMP56/v-sid" \
    A1_OWNER_STATE_DIR="$A1_OWNER_STATE_DIR" A1_OWNER_TMUX_SOCKET="$A1_OWNER_TMUX_SOCKET" ${envs[@]+"${envs[@]}"} \
    node "$tree/_shared/a1-tools.cjs" xprov consent oskar-ask --phase p56s --doc docs/adr/d56.md --spec-size L ${flags[@]+"${flags[@]}"} 2>/dev/null)"; S56_RC=$?
  after="$(find "$A1_OWNER_STATE_DIR" -maxdepth 1 -name 'q-*.json' 2>/dev/null | wc -l | tr -d ' ')"
  S56_NEW=$((after - before)); S56_SID=""
  qid="$(node -e 'try { const q = JSON.parse(process.argv[1]).qid; console.log(/^[0-9a-f]{32}$/.test(q) ? q : ""); } catch (_e) { console.log(""); }' "$S56_OUT")"
  [[ -n "$qid" && -f "$A1_OWNER_STATE_DIR/q-$qid.json" ]] && S56_SID="$(node -p 'require(process.argv[1]).session_id' "$A1_OWNER_STATE_DIR/q-$qid.json")"
  return 0
}
sid56_case() {
  local sc="$1" tree="$2"
  case "$sc" in
    code_env)   sid56_run "$tree" CLAUDE_CODE_SESSION_ID=code-id --; [[ $S56_RC -eq 0 && "$S56_SID" == "code-id" ]] ;;
    both_env)   sid56_run "$tree" CLAUDE_CODE_SESSION_ID=code-id CLAUDE_SESSION_ID=legacy-id --; [[ $S56_RC -eq 0 && "$S56_SID" == "code-id" ]] ;;
    legacy_env) sid56_run "$tree" CLAUDE_SESSION_ID=legacy-id --; [[ $S56_RC -eq 0 && "$S56_SID" == "legacy-id" ]] ;;
    flag_wins)  sid56_run "$tree" CLAUDE_CODE_SESSION_ID=code-id CLAUDE_SESSION_ID=legacy-id -- --session from-flag; [[ $S56_RC -eq 0 && "$S56_SID" == "from-flag" ]] ;;
    empty_skip) sid56_run "$tree" CLAUDE_CODE_SESSION_ID="   " CLAUDE_SESSION_ID=legacy-id --; [[ $S56_RC -eq 0 && "$S56_SID" == "legacy-id" ]] ;;
    unknown)    sid56_run "$tree" --; [[ $S56_RC -eq 0 && "$S56_SID" == "unknown" ]] ;;
    secret_env) sid56_run "$tree" CLAUDE_CODE_SESSION_ID="$SECRET56" --; [[ $S56_RC -eq 2 && $S56_NEW -eq 0 && "$S56_OUT$S56_SID" != *"$SECRET56"* ]] ;;
    secret_flag) sid56_run "$tree" -- --session "$SECRET56"; [[ $S56_RC -eq 2 && $S56_NEW -eq 0 && "$S56_OUT$S56_SID" != *"$SECRET56"* ]] ;;
    *) return 2 ;;
  esac
}
sid56_must() { if sid56_case "$2" "$T56"; then ok "A4 $1"; else bad "A4 $1 (rc $S56_RC, session '$S56_SID', new questions $S56_NEW, out ${S56_OUT:0:160})"; fi; }
sid56_must "only CLAUDE_CODE_SESSION_ID set: the question record carries it" code_env
sid56_must "both env names set and different: CLAUDE_CODE_SESSION_ID wins" both_env
sid56_must "only the legacy CLAUDE_SESSION_ID set: the record carries it" legacy_env
sid56_must "--session wins over both env names" flag_wins
sid56_must "a whitespace-only CLAUDE_CODE_SESSION_ID is skipped" empty_skip
sid56_must "nothing set: the record carries unknown" unknown
sid56_must "a secret-looking CLAUDE_CODE_SESSION_ID exits 2 and writes no question" secret_env
sid56_must "a secret-looking --session exits 2 and writes no question" secret_flag
for f56 in xprov-consent-oskar.cjs; do
  grep -Eq 'CLAUDE_(CODE_)?SESSION_ID' "$T56/_shared/lib/$f56" && bad "A4 $f56 holds a second copy of the session id order" || ok "A4 $f56 holds no copy of the session id order"
done
sid56_mut() { # <arm-name> <tree-relative-file> <anchor> <replacement> <scenario that must fail>
  make_oskar_tree
  xp_mutant_arm "$1" "$TREE/$2" "$3" "$4" || return 0
  if sid56_case "$5" "$TREE"; then bad "A4 mutant $1: the scenario '$5' did not go red"; else ok "A4 mutant $1: the scenario '$5' goes red"; fi
}
sid56_mut "oskar-ask takes the env before the flag" _shared/lib/owner-text.cjs 'const candidates = [flag, ...SESSION_ENV_NAMES.map((n) => e[n])];' 'const candidates = [...SESSION_ENV_NAMES.map((n) => e[n]), flag];' flag_wins
sid56_mut "oskar-ask ignores a refusal of the helper" _shared/lib/xprov-consent-oskar.cjs 'if (!sid.ok) throw C.inputError(' 'if (false) throw C.inputError(' secret_env
sid56_mut "oskar-ask reads only the legacy name" _shared/lib/xprov-consent-oskar.cjs 'const sid = text.sessionIdOf(flag, process.env);' 'const sid = text.sessionIdOf(flag, { CLAUDE_SESSION_ID: process.env.CLAUDE_SESSION_ID });' code_env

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
