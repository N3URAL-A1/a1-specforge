#!/usr/bin/env bash
# Part 57 — spec 041 (feature 051) wave 5: the claim `xprov consent request --via-oskar <qid> --transcript <path>`, shard d. Sourced by run-tests.sh.
# Like part 56: the fake orchestrator of the a1-owner suite on a private socket below the suite root, its pane pinned as Oskar, the tree copy in test mode with
# the FIXTURE delegation pin. fake/oskar/claim-checks.cjs runs the real chain per scenario (oskar-ask, `owner answer` inside the pane, transcript, claim) and
# checks every refusal, the artefact counts, the owner audit lines and that the gate verifies the marker. Expectations are literals written from the FR text.
#   C1  every claim check passes on the tree copy                                              [FR-005, FR-008..FR-017, FR-020, SC-001..SC-003, SC-005]
#   C2  mutant arms (one production change on a tree copy each, an anchor miss is a FAIL): each check of the claim removed, the qid consumed first, the
#       yardstick and dialog-wins dropped, the Oskar keys left off the marker — each turns its named check red

mk_workdir TMP57 "a1x57"
[[ -n "$TMP57" && -d "$TMP57" ]] || { echo "FAIL  part 57: mk_workdir failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_57="$HOME"
export HOME="$TMP57/home"; mkdir -p "$HOME"
ORG57=https://github.com/N3URAL-A1/fixture.git
CC57="$XP_OSKAR_DIR/claim-checks.cjs"

make_oskar_tree; T57="$TREE"
make_phase p57; REPO57="$(cd "$PHASE_REPO" && pwd -P)"
mkdir -p "$REPO57/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO57/docs/adr/d57.md"
git -C "$REPO57" add -A && git -C "$REPO57" commit -qm "fixture: adr"
git -C "$REPO57" remote add origin "$ORG57"
write_permit "$REPO57" fixture record/2026-09-24-fixture.md

if ! xp_oskar_orch_start; then bad "C1 harness: the fake orchestrator did not start"; export HOME="$SAVED_HOME_57"; return 0 2>/dev/null || exit 1; fi
rm -f "$A1_OWNER_STATE_DIR/pin.json" 2>/dev/null
xp_oskar_pin "$T57" oskar-56 || { bad "C1 harness: the fake orchestrator pane could not be pinned"; owner_fake_orch_stop; export HOME="$SAVED_HOME_57"; return 0 2>/dev/null || exit 1; }

run57() { # <tree> [XP_ONLY] — sets A57_OUT, A57_RC
  A57_OUT="$(XP_ONLY="${2:-}" A1_FX_ROOT="$A1_FX_ROOT" A1_XP_HUBS="$XP_OSKAR_DIR/hubs" A1_XP_CASES="$CASES" A1_XP_FAKE="$FAKE" A1_XP_RECORD="$XP_OSKAR_DIR/record" node "$CC57" "$1" "$REPO57" docs/adr/d57.md 2>&1)"; A57_RC=$?
}

# --- C1 ---
run57 "$T57"
A57_PASS="$(printf '%s\n' "$A57_OUT" | grep -c '^PASS  ')"; A57_FAIL="$(printf '%s\n' "$A57_OUT" | grep -c '^FAIL  ')"
assert_rc "C1 the claim checks exit 0 on the tree copy" 0 "$A57_RC" "$(printf '%s\n' "$A57_OUT" | grep '^FAIL' | head -n 3)"
[[ "$A57_PASS" -ge 25 && "$A57_FAIL" -eq 0 ]] && ok "C1 $A57_PASS claim checks passed, 0 failed (at least 25 ran)" || bad "C1 claim checks: $A57_PASS passed, $A57_FAIL failed (want >= 25 and 0)"
while IFS= read -r l57; do [[ "$l57" == FAIL* ]] && bad "C1 ${l57#FAIL  }"; done <<< "$A57_OUT"
assert_eq "C1 the fixture origin is restored" "$(git -C "$REPO57" config --get remote.origin.url)" "$ORG57"

# --- C2: mutant arms ---
owner_fake_orch_stop
xp_oskar_orch_start || bad "C2 harness: the fake orchestrator did not restart"
xp_oskar_pin "$T57" oskar-56 || bad "C2 harness: the pane could not be pinned again"
mut57() { # <arm-name> <tree-relative-file> <anchor> <replacement> <name of the check that must go red>
  make_oskar_tree
  xp_mutant_arm "$1" "$TREE/$2" "$3" "$4" || return 0
  run57 "$TREE" "$5"
  case "$A57_OUT" in *"FAIL  $5"*) ok "C2 mutant $1: the check '$5' goes red" ;; *) bad "C2 mutant $1: the check '$5' did not go red (rc $A57_RC)" ;; esac
  [[ "$A57_RC" -ne 0 ]] && ok "C2 mutant $1: the claim checks exit non-zero" || bad "C2 mutant $1: the claim checks still exit 0"
}
CL=_shared/lib/xprov-consent-oskar-claim.cjs
HAPPY57='claim: a Yes of the pinned Oskar writes exactly one chain line, one marker and one index row, all with the five Oskar keys, and the gate verifies the marker'
mut57 "owner verification result ignored" $CL 'if (!c.ok) { note(' 'if (false) { note(' 'claim: a transcript from another sender is peer_mismatch; a transcript that is a symlink or a missing file too'
mut57 "binding compare removed" $CL 'if (bd !== null && bd.refusal) return fin(bd.refusal);' '' 'claim: a PLAN.md edited after the ask is target_changed (the full hash differs) and the question stays open'
mut57 "stored question cross-check removed" $CL 'if (bd === null && !sameQuestion(c.question, b)) return fin(' 'if (false) return fin(' 'claim: a question forged together with its recorded hashes (record and answer agree) still differs from the rebuilt question: question_tampered'
mut57 "vodafone check removed" $CL 'if (vf !== null) return fin(' 'if (false) return fin(' 'claim: a hub of cluster vodafone in the vault the question was asked under is vodafone_repo (CL-V1), also when the hub changed after the ask'
mut57 "claim does not compare its vault root with the one of the question" $CL "if (root === null || root !== c.question.binding.vault_root) return fin(" "if (false) return fin(" 'claim: the claim under another vault root than the question was asked under is vodafone_repo (hub_root_mismatch); an answer record with another root is delegation_mismatch'
mut57 "an ok already_claimed is audited as a refusal" $CL "note('verify', o.qid, 'already_claimed', sha);" "note('refusal', o.qid, 'already_claimed', sha);" 'claim: a second question for a target that is already claimed answers ok already_claimed, writes nothing and leaves that question open (CL-D2)'
mut57 "answer of the class may be other or carry text" _shared/lib/owner-verify.cjs " || !q.record.options.includes(rec.choice) || rec.text !== undefined) return 'bad_source';" ") return 'bad_source';" 'claim: an answer record of this class with choice other and free text, or a canonical label with a text key, is bad_source (a label only, review round 1)'
mut57 "dialog wins removed" $CL 'if (dialogAnswered(b.key, b.question.hash, clock.ms)) return fin(' 'if (false) return fin(' 'claim: a dialog answer for the same question within 24 h is dialog_answer_present (CL-D1), the question stays open'
mut57 "yardstick removed" $CL "if (b.recommendation.recommend !== 'yes' ||" 'if (false && b.recommendation.recommend !== "yes" ||' 'claim: a binding that differs in question_hash alone (a recommendation flip of the same target) with a Yes is not_recommended (CL-Y1)'
mut57 "qid consumed before the already-claimed check" $CL 'const earlier = RQ.firstClaim(o.root, b, nowIso);' 'OV.consumeQid(o.qid, c.ctx); const earlier = RQ.firstClaim(o.root, b, nowIso);' 'claim: a second question for a target that is already claimed answers ok already_claimed, writes nothing and leaves that question open (CL-D2)'
mut57 "already_claimed branch removed" $CL 'if (earlier !== null) {' 'if (false) {' 'claim: a second question for a target that is already claimed answers ok already_claimed, writes nothing and leaves that question open (CL-D2)'
mut57 "a No is treated as a Yes" $CL 'if (c.answer.choice !== b.question.labels[1]) {' 'if (false) {' 'claim: a No of Oskar consumes the question, logs declined_by_oskar, exits 1 request_not_confirmed and writes no marker, line or row (CL-N1)'
mut57 "the declined reason is not logged" $CL 'note('"'"'verify'"'"', o.qid, NO_CHOICE_REASON, sha);' 'note('"'"'verify'"'"', o.qid, '"'"'ok'"'"', sha);' 'claim: a No of Oskar consumes the question, logs declined_by_oskar, exits 1 request_not_confirmed and writes no marker, line or row (CL-N1)'
mut57 "Oskar keys left off the marker" $CL ', ...keys });' ' });' "$HAPPY57"
mut57 "the target is not rebuilt" $CL 'if (!b0.ok) return fin(b0);' '' 'claim: a phase without PLAN.md at the claim is plan_missing'
owner_fake_orch_stop
export HOME="$SAVED_HOME_57"
