#!/usr/bin/env bash
# Part 58 — spec 041 (feature 051) wave 7: the adversarial corpus, byte snapshots, race, no-network proof and the mutant battery, shard d. Sourced by run-tests.sh.
# fake/oskar/corpus-checks.cjs (with chain-lib.cjs) runs the real chain per case on the tree copy of make_oskar_tree: the fake orchestrator of the a1-owner suite on a
# private socket below the suite root, its pane pinned as Oskar, the FIXTURE delegation pin, HOME below the suite root. Expectations are literals written from the spec.
#   X1  corpus T1..T16 plus replay and misdirection (R1, R2, T5, T6): each case forges ONE element and is refused with its reason, 0 accepted claims, 0 request markers;
#       a control with nothing forged is accepted; the protected stores are byte-identical before and after (and a planted change in each turns the snapshot red)  [FR-005, FR-019, SC-001]
#   X2  race: 2, 2 and 4 parallel claims of one qid leave exactly one marker; a second claim is already_used, a second qid of the target already_claimed       [FR-014]
#   X3  byte pins: hooks/hooks.json, 03-clarify.md, the Rene agent, xprov-hook-rules, xprov-consent-marker, owner-ask (spec 042: after the session id helper) and owner-audit equal their pinned sha256      [FR-017]
#   X4  no network: the static require graph of every module of the Oskar route reaches no net, http(s), dns, tls or child_process beyond the owner-route probes;
#       the ask and the claim also run in a network namespace (`unshare -U --map-user=<own uid> -n`, like -rn but the uid stays) where the sandbox allows it (a named SKIP otherwise)                                                              [FR-021]
#   X5  mutant arms (one production change on a tree copy each, an anchor miss is a FAIL): each guard of the ask, answer and claim turns its named case red

mk_workdir TMP58 "a1x58"
[[ -n "$TMP58" && -d "$TMP58" ]] || { echo "FAIL  part 58: mk_workdir failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_58="$HOME"
export HOME="$TMP58/home"; mkdir -p "$HOME"
CC58="$XP_OSKAR_DIR/corpus-checks.cjs"
ORG58=https://github.com/N3URAL-A1/fixture.git

make_oskar_tree; T58="$TREE"
make_phase p58; REPO58="$(cd "$PHASE_REPO" && pwd -P)"
mkdir -p "$REPO58/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO58/docs/adr/d58.md"; printf '# ADR B\n\nBody of the other decision.\n' > "$REPO58/docs/adr/b58.md"
git -C "$REPO58" add -A && git -C "$REPO58" commit -qm "fixture: adrs"
git -C "$REPO58" remote add origin "$ORG58"
write_permit "$REPO58" fixture record/2026-09-24-fixture.md
make_phase p58y; REPOY58="$(cd "$PHASE_REPO" && pwd -P)"
git -C "$REPOY58" remote add origin https://github.com/N3URAL-A1/fixture-y.git
write_permit "$REPOY58" fixture record/2026-09-24-fixture.md

if ! xp_oskar_orch_start; then bad "X1 harness: the fake orchestrator did not start"; export HOME="$SAVED_HOME_58"; return 0 2>/dev/null || exit 1; fi
rm -f "$A1_OWNER_STATE_DIR/pin.json" 2>/dev/null
xp_oskar_pin "$T58" oskar-56 || { bad "X1 harness: the fake orchestrator pane could not be pinned"; owner_fake_orch_stop; export HOME="$SAVED_HOME_58"; return 0 2>/dev/null || exit 1; }

run58() { # <tree> [XP_ONLY] — sets A58_OUT, A58_RC
  A58_OUT="$(XP_ONLY="${2:-}" A1_FX_ROOT="$A1_FX_ROOT" A1_XP_HUBS="$XP_OSKAR_DIR/hubs" A1_XP_CASES="$CASES" A1_XP_FAKE="$FAKE" A1_XP_RECORD="$XP_OSKAR_DIR/record" node "$CC58" "$1" "$REPO58" docs/adr/d58.md docs/adr/b58.md "$REPOY58" 2>&1)"; A58_RC=$?
}

# --- X1 / X2: the corpus, the snapshots, the race ---
run58 "$T58"
A58_PASS="$(printf '%s\n' "$A58_OUT" | grep -c '^PASS  ')"; A58_FAIL="$(printf '%s\n' "$A58_OUT" | grep -c '^FAIL  ')"
assert_rc "X1 the corpus checks exit 0 on the tree copy" 0 "$A58_RC" "$(printf '%s\n' "$A58_OUT" | grep '^FAIL' | head -n 3)"
[[ "$A58_PASS" -ge 55 && "$A58_FAIL" -eq 0 ]] && ok "X1 $A58_PASS corpus and invariant checks passed, 0 failed (at least 55 ran)" || bad "X1 corpus checks: $A58_PASS passed, $A58_FAIL failed (want >= 55 and 0)"
while IFS= read -r l58; do [[ "$l58" == FAIL* ]] && bad "X1 ${l58#FAIL  }"; done <<< "$A58_OUT"
printf '%s\n' "$A58_OUT" | grep -E '^(SKIP|INFO)' | sed 's/^/      /'
assert_eq "X1 the fixture origin is restored" "$(git -C "$REPO58" config --get remote.origin.url)" "$ORG58"

# --- X3: byte pins (FR-017). sha256 of the base commit's files (git show of the merge base 7e33164); a change to one of them is a plan violation. ---
# Updated by spec 042 (wave 0, FR-002): _shared/lib/owner-ask.cjs calls the shared session id helper of owner-text.cjs; its pin is the bytes after that change. Every other line is the base.
# Updated by bug 2026-12-22-review-round-limit-self-passable: owner-ask.cjs accepts class round-limit (--scope, fields from owner-round-class.cjs); the dialog-only refusal is unchanged (mutant T7a below). Its pin is the bytes after that change.
# Updated by bug 2026-12-25-round-limit-card-without-decision: owner-ask.cjs refuses a round-limit card while review round would not record a decision; the dialog-only refusal is unchanged (mutant T7a below). Its pin is the bytes after that change.
# Updated by backlog 2 (2026-12-16): _shared/lib/owner-audit.cjs gains the event `clear_gate` (the audit line of `owner clear-gate`); the pin is the bytes after that one-word change in EVENTS.
# Updated by spec 061-agent-blocked-stop-rule (2026-12-22): agents/a1-rene-requirement-engineer.md ends with the rule "Blocked: stop and report"; its pin is the base file plus that section.
# Updated by spec 062-plugin-path-resolution (2026-12-22): 03-clarify.md names the agents with the plugin prefix and uses <project_root>; Rene carries the Paths line.
xp_pin58() { # <file> <sha256> — true when the file exists and has this sha256 (read only)
  local got; got="$(sha256sum "$1" 2>/dev/null | cut -c1-64)"
  [[ -n "$got" && "$got" == "$2" ]]
}
PINS58="3487a06f4b20eac83a5e4e779e1a9f40a0ac2ee011a4a7a73f9d8c84b562150f hooks/hooks.json
552d0e93a293aaf8d45f77e342f044c764236be4c219b2faa94ff21c0b8c0b58 skills/a1-new-feature/workflows/03-clarify.md
d5534746e9756eb67793137e12b6e804304cac9c9cc01d65aaee00c1aec0c861 agents/a1-rene-requirement-engineer.md
7518c7f71b3fb3996dbebeba2b7e0871273defab801eb84320fc7dcaae4a77d3 _shared/lib/xprov-hook-rules.cjs
a281424c0e28472e8d756b85c073cc169f25deb71c291e216225985a3ef3c4c3 _shared/lib/xprov-consent-marker.cjs
c0b5275be71bdf74af87e604481ca28b84a29d0eb1b1ab7feea2e36177ffe8b9 _shared/lib/owner-ask.cjs
c2d34d2316c43d792231fc8c771edc5f15f7a413c5367a47e096086cd47d3cac _shared/lib/owner-audit.cjs"
while read -r want58 file58; do
  xp_pin58 "$REPO_ROOT/$file58" "$want58" && ok "X3 $file58 equals its pinned sha256" || bad "X3 $file58 differs from its pinned sha256 ($want58)"
done <<< "$PINS58"
[[ "$(printf '%s\n' "$PINS58" | wc -l | tr -d ' ')" -eq 7 ]] && ok "X3 seven files are pinned" || bad "X3 the pin list does not hold seven files"
printf 'changed\n' > "$TMP58/pin-probe.txt"
if xp_pin58 "$TMP58/pin-probe.txt" "3487a06f4b20eac83a5e4e779e1a9f40a0ac2ee011a4a7a73f9d8c84b562150f" || xp_pin58 "$TMP58/no-such-file" "3487a06f4b20eac83a5e4e779e1a9f40a0ac2ee011a4a7a73f9d8c84b562150f"; then bad "X3 control: the pin compare accepted a different file or a missing file"; else ok "X3 control: the pin compare refuses a different file and a missing file"; fi

# --- X3b: the static shape of the REAL delegation pin (review round 1): one path, four frontmatter pairs, one sha, no fixture marker; read from the repo, never from the vault ---
PS58="$XP_OSKAR_DIR/pin-shape-checks.cjs"
run_pin58() { # <pin module> — sets PS58_OUT, PS58_RC
  PS58_OUT="$(node "$PS58" "$1" 2>&1)"; PS58_RC=$?
}
run_pin58 "$REPO_ROOT/_shared/lib/xprov-oskar-pin.cjs"
assert_rc "X3b the real pin has the expected shape" 0 "$PS58_RC" "$(printf '%s\n' "$PS58_OUT" | grep '^FAIL' | head -n 3)"
[[ "$(printf '%s\n' "$PS58_OUT" | grep -c '^PASS  ')" -eq 5 ]] && ok "X3b five pin shape checks passed" || bad "X3b the pin shape checks did not all pass"
mutpin58() { # <arm-name> <anchor> <replacement> <check that must go red>
  make_tree; xp_mutant_arm "$1" "$TREE/_shared/lib/xprov-oskar-pin.cjs" "$2" "$3" || return 0
  run_pin58 "$TREE/_shared/lib/xprov-oskar-pin.cjs"
  case "$PS58_OUT" in *"FAIL  $4"*) ok "X3b mutant $1: the check '$4' goes red" ;; *) bad "X3b mutant $1: the check '$4' did not go red (rc $PS58_RC)" ;; esac
}
mutpin58 "a second delegation path allowed" "const DELEGATION_RECORDS = Object.freeze(['record/2026-12-09-oskar-entscheidet-codex-pruefung.md']);" "const DELEGATION_RECORDS = Object.freeze(['record/2026-12-09-oskar-entscheidet-codex-pruefung.md', 'record/other.md']);" \
  "pin shape: exactly one allowed delegation path, equal to the FR-010 literal"
mutpin58 "a second sha256 pinned" "Object.freeze(['5aeb1eefa5ec4e6b03bfd8a6a47fa57eb5dcef2bcda9d10462d29affc3ca3d0a'])" "Object.freeze(['5aeb1eefa5ec4e6b03bfd8a6a47fa57eb5dcef2bcda9d10462d29affc3ca3d0a', '0000000000000000000000000000000000000000000000000000000000000000'])" \
  "pin shape: exactly one sha256, 64 lower-case hex, equal to the sha256sum of the pinned record"
mutpin58 "a frontmatter value changed" "decided_by: 'robert'," "decided_by: 'oskar'," "pin shape: the four required frontmatter pairs and no other"
mutpin58 "the fixture marker exported" "module.exports = { DELEGATION_RECORDS, DELEGATION_RECORD_SHA256, REQUIRED_FRONTMATTER };" "module.exports = { DELEGATION_RECORDS, DELEGATION_RECORD_SHA256, REQUIRED_FRONTMATTER, FIXTURE_PIN: true };" \
  "pin shape: no fixture marker and exactly the three constants are exported"

# --- X4: no network (FR-021) ---
NC58="$XP_OSKAR_DIR/network-checks.cjs"
run_net58() { # <tree> [XP_ONLY] — sets N58_OUT, N58_RC
  N58_OUT="$(XP_ONLY="${2:-}" A1_XP_SPY="$REPO_ROOT/_test-fixtures/a1-owner/fixtures/net-spy.cjs" A1_FX_ROOT="$A1_FX_ROOT" A1_XP_HUBS="$XP_OSKAR_DIR/hubs" A1_XP_CASES="$CASES" A1_XP_FAKE="$FAKE" A1_XP_RECORD="$XP_OSKAR_DIR/record" node "$NC58" "$1" "$REPO58" docs/adr/d58.md 2>&1)"; N58_RC=$?
}
run_net58 "$T58"
N58_PASS="$(printf '%s\n' "$N58_OUT" | grep -c '^PASS  ')"; N58_FAIL="$(printf '%s\n' "$N58_OUT" | grep -c '^FAIL  ')"
assert_rc "X4 the network checks exit 0 on the tree copy" 0 "$N58_RC" "$(printf '%s\n' "$N58_OUT" | grep '^FAIL' | head -n 3)"
# 23 checks run with a network namespace; where the sandbox refuses one (CI runners), the single named SKIP line for network D stands in for its 2 checks, so 21 is the floor then.
N58_WANT=23; printf '%s\n' "$N58_OUT" | grep -q '^SKIP  network D ' && N58_WANT=21
[[ "$N58_PASS" -ge "$N58_WANT" && "$N58_FAIL" -eq 0 ]] && ok "X4 $N58_PASS network checks passed, 0 failed (at least $N58_WANT ran)" || bad "X4 network checks: $N58_PASS passed, $N58_FAIL failed (want >= $N58_WANT and 0)"
while IFS= read -r l58; do [[ "$l58" == FAIL* ]] && bad "X4 ${l58#FAIL  }"; done <<< "$N58_OUT"
printf '%s\n' "$N58_OUT" | grep -E '^SKIP' | sed 's/^/      /'

# --- X5: mutant arms. ONE production change on a tree copy per guard (a missed anchor is a FAIL: xp_mutant_arm); the listed case ids must go red (corpus-checks.cjs, XP_ONLY) ---
mut58() { # <arm-name> <case ids, comma separated> <tree-relative-file> <anchor> <replacement> [<file> <anchor> <replacement> ...] (several triples: ALL are applied, for a guard that exists twice)
  local arm="$1" ids="$2" id; shift 2
  make_oskar_tree
  while [[ $# -ge 3 ]]; do xp_mutant_arm "$arm" "$TREE/$1" "$2" "$3" || return 0; shift 3; done
  run58 "$TREE" "$ids"
  local -a want58; IFS=, read -ra want58 <<< "$ids"
  for id in "${want58[@]}"; do
    [[ "$A58_OUT" == *"FAIL  $id "* || "$A58_OUT" == *"FAIL  $id:"* ]] && ok "X5 mutant $arm: case $id goes red${XP58_VERBOSE:+ ($(printf '%s\n' "$A58_OUT" | grep -F "FAIL  $id" | head -n 1 | cut -c1-260))}" || bad "X5 mutant $arm: case $id did not go red (rc $A58_RC): $(printf '%s\n' "$A58_OUT" | grep -F "  $id " | head -n 1 | cut -c1-240)"
  done
  [[ "$A58_RC" -ne 0 ]] && ok "X5 mutant $arm: the corpus checks exit non-zero" || bad "X5 mutant $arm: the corpus checks still exit 0"
}
OV=_shared/lib/owner-verify.cjs; OA=_shared/lib/owner-answer.cjs; DEL=_shared/lib/xprov-oskar-delegation.cjs; CCL=_shared/lib/xprov-consent-oskar-claim.cjs; ASK=_shared/lib/xprov-consent-oskar.cjs
mut58 "answer record not required" T1,T2a $OV $'const a = answerStage(qid, q);\n  if (!a.ok) return a;' 'const a = answerStage(qid, q);'
mut58 "answer outside Oskar's tree accepted (tree check and pane identity check both removed)" T2a $OA 'if (!hit.ok) return notOskar(logQid, source);' '' $OA 'if (lin.pane_start === null) return notOskar(logQid, source);' ''
mut58 "lineage of the answer not checked at the claim" T2b $OV "if (!lineageOk(a.record.lineage)) return refusal('not_oskar', ctx);" ''
mut58 "delegation path allowlist removed" T3a,T3e $DEL "if (!PIN.DELEGATION_RECORDS.includes(src.path)) return fail('delegation_mismatch');" ''
mut58 "relative path with .. accepted" T3b _shared/lib/owner-consent-class.cjs "if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return bad;" ''
mut58 "delegation sha256 pin list removed" T3c $DEL "if (!PIN.DELEGATION_RECORD_SHA256.includes(sha256)) return fail('delegation_mismatch');" ''
mut58 "symlinked delegation record accepted (component check and O_NOFOLLOW both removed)" T3d $DEL "if (st.isSymbolicLink()) return 'delegation_mismatch';" '' $DEL 'F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK' 'F.O_RDONLY | F.O_NONBLOCK'
mut58 "edited delegation record accepted at the claim (pin list and stored compare both removed)" T4a $DEL "if (!PIN.DELEGATION_RECORD_SHA256.includes(sha256)) return fail('delegation_mismatch');" '' $OV "return same && rec.vault_root === del.root && CC.sameVaultRoot(q.record.binding, del.root) ? null : 'delegation_mismatch';" 'return null;'
mut58 "delegation re-check at the claim removed (existence check and stored compare)" T4b $OV 'if (!del.ok) return del.reason;' '' $OV "return same && rec.vault_root === del.root && CC.sameVaultRoot(q.record.binding, del.root) ? null : 'delegation_mismatch';" 'return null;'
mut58 "binding compare removed" T5a,T6a,T6b,T6c,T6d $CCL 'if (bd !== null && bd.refusal) return fin(bd.refusal);' ''
mut58 "a No does not consume the qid" T5b $CCL $'    const bad = consumeOrRefuse(); if (bad !== null) return bad;\n    note(\'verify\', o.qid, NO_CHOICE_REASON, sha);' $'    note(\'verify\', o.qid, NO_CHOICE_REASON, sha);'
mut58 "a Yes does not consume the qid (consume-last step removed)" T5c,T11 $CCL $'  const bad = consumeOrRefuse(); if (bad !== null) return bad;\n  const w = writeClaim(b, c, nowIso);' '  const w = writeClaim(b, c, nowIso);'
mut58 "owner ask is no longer dialog-only" T7a _shared/lib/owner-ask.cjs 'if (only !== null) {' 'if (false) {'
mut58 "--kind accepted by oskar-ask" T7b _shared/lib/xprov-consent.cjs "'oskar-ask': { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', session: 'string' }," "'oskar-ask': { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', session: 'string', kind: 'string' },"
mut58 "dialog answer ignored at the claim" T8a $CCL 'if (dialogAnswered(b.key, b.question.hash, clock.ms)) return fin(' 'if (false) return fin('
mut58 "dialog in progress ignored at the ask" T8b $ASK 'if (dialogInProgress(b.key)) return refuseAudited(' 'if (false) return refuseAudited('
mut58 "generic owner verify accepts a consent question" T9 $OV "if (!claim && isConsent) return refusal('consent_class', ctx);" ''
mut58 "the target is not rebuilt at the claim" T10a,T10b,T10c $CCL 'if (!b0.ok) return fin(b0);' ''
mut58 "pane and pin liveness not checked at the claim" T10d $OV "if (!paneOk(pin.record, a.record.lineage) || !paneLive(pin.record)) return refusal('pin_mismatch', ctx);" ''
mut58 "sender of the envelope not compared" T12a,T12b _shared/lib/owner-transcript.cjs 'env !== null && env.from === want.from && env.body.includes(marker)' 'env !== null && env.body.includes(marker)'
mut58 "qid marker of the envelope not compared" T12d _shared/lib/owner-transcript.cjs 'env !== null && env.from === want.from && env.body.includes(marker)' 'env !== null && env.from === want.from'
mut58 "transcript requirement removed in the claim AND in owner-verify" T12c $CCL 'if (o.transcript === undefined) {' 'if (false) {' $OV "if (claim && transcriptFile === undefined) return refusal('transcript_required');" ''
mut58 "yardstick removed at the ask" T13a $ASK "if (b.recommendation.recommend !== 'yes' || b.recommendation.possible !== true) return refuseAudited(" 'if (false) return refuseAudited('
mut58 "answer does not compare its root with the question binding" T3f,T3h $OA "if (!CC.sameVaultRoot(q.record.binding, del.root)) return refuse('delegation_mismatch', qid, word, sha);" ''
mut58 "claim does not compare the answer root with the question binding" T3g,T3h $OV ' && CC.sameVaultRoot(q.record.binding, del.root) ? null' ' ? null'
mut58 "claim reads the hub from a root other than the one asked under" T14e $CCL "if (root === null || root !== c.question.binding.vault_root) return fin(" "if (false) return fin("
mut58 "yardstick removed at the claim (the question-hash-only branch)" T13b $CCL ' || (bd !== null && bd.onlyQuestion))' ')'
mut58 "vodafone check removed at the ask" T14a,T14d $ASK 'if (vf !== null) return refuseAudited(' 'if (false) return refuseAudited('
mut58 "vodafone check removed at the claim" T14b $CCL 'if (vf !== null) return fin(' 'if (false) return fin('
mut58 "buildFor refusal unchecked at the ask" T14c $ASK 'if (!b.ok) return refuseAudited(b.reason, b.detail);' ''
mut58 "foreign-owned transcript accepted" T15c $OV "if (strict && !ownRegularFile(file)) return refusal('peer_mismatch', ctx);" ''
mut58 "symlinked transcript followed (owner-verify lstat and O_NOFOLLOW both removed)" T15b $OV "if (strict && !ownRegularFile(file)) return refusal('peer_mismatch', ctx);" '' _shared/lib/owner-transcript.cjs 'F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK' 'F.O_RDONLY | F.O_NONBLOCK'
mut58 "unterminated tail handed to the line check" T15d _shared/lib/owner-transcript.cjs 'return { ok: true };   // an unterminated tail' 'if (pending.length > 0) { const r = onLine(Buffer.concat(pending)); if (r) return r; }
  return { ok: true };   // an unterminated tail'
mut58 "terminated non-object line accepted" T15e _shared/lib/owner-transcript.cjs "if (!isObject(entry)) return fail('malformed');" ''
mut58 "gate does not compare the Oskar fields" T16a _shared/lib/xprov-request-gate.cjs 'if (oskarDiffers.length > 0) return unverified(' 'if (false) return unverified('
mut58 "gate does not require the chain line" T16b,T16c _shared/lib/xprov-request-gate.cjs "if (v.state !== AU.STATE.OK || line === null) return unverified(v.why || 'the audit line of the request is not in the chain');" ''
mut58 "answer record bound to another qid accepted (store and verify compare removed)" R1 _shared/lib/owner-store.cjs "return r.ok && r.record.qid !== qid ? fail('bad_record') : r;" 'return r;' $OV "if (rec.qid !== qid) return refusal('qid_mismatch', q.ctx);" ''
mut58 "answer question hash not compared" R2 $OV 'text.sha256Question(q.record) !== q.record.question_sha256 || rec.question_sha256 !== q.record.question_sha256' 'text.sha256Question(q.record) !== q.record.question_sha256'

# network arms (FR-021): a planted socket, shell and require turn the static scan, the graph and the spy red
mutnet58() { # <arm-name> <ids> <tree-relative-file> <anchor> <replacement>
  local arm="$1" ids="$2" id; shift 2
  make_oskar_tree
  xp_mutant_arm "$arm" "$TREE/$1" "$2" "$3" || return 0
  run_net58 "$TREE" "$ids"
  local -a want58; IFS=, read -ra want58 <<< "$ids"
  for id in "${want58[@]}"; do
    [[ "$N58_OUT" == *"FAIL  $id "* || "$N58_OUT" == *"FAIL  $id:"* ]] && ok "X5 mutant $arm: check $id goes red" || bad "X5 mutant $arm: check $id did not go red (rc $N58_RC)"
  done
  [[ "$N58_RC" -ne 0 ]] && ok "X5 mutant $arm: the network checks exit non-zero" || bad "X5 mutant $arm: the network checks still exit 0"
}
mutnet58 "the claim requires net" "network A,network B" $CCL "const C = require('./xprov-common.cjs');" "const C = require('./xprov-common.cjs'); require('net');"
mutnet58 "the claim opens a socket while the spy is loaded" "network A,network C" $CCL "const C = require('./xprov-common.cjs');" "const C = require('./xprov-common.cjs'); if (process.env.A1_NET_SPY_LOG) { try { require('net').connect(9, '192.0.2.1').on('error', () => {}); } catch (_e) { /* spy */ } }"
mutnet58 "the ask starts a shell" "network A,network C" $ASK "const C = require('./xprov-common.cjs');" "const C = require('./xprov-common.cjs'); require('child_process').execSync('true');"
export HOME="$SAVED_HOME_58"
