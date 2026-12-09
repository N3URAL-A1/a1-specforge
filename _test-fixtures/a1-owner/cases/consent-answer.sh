#!/usr/bin/env bash
# a1-owner case: the consent-request question class, Oskar's answer with the pinned delegation, the verify refusal (spec 041, feature 051).
# The sandbox guard runs FIRST (exit 2 with a named reason when HOME, TMPDIR, A1_OWNER_STATE_DIR or the tmux socket lie outside the guarded
# suite root). Node checks: fixtures/consent-answer-checks.cjs (wave 2: class schema, reason, source; wave 4 adds the answer and verify checks).
# Mutant arms (wave 2): one production change on a tree copy each; the named check must go red; a missed anchor is a FAIL.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/guard.sh" || exit 2
owner_guard_or_exit --require-state
# the guard refuses an unsafe environment (child shell, explicit env; nothing here deletes a path)
_ca_probe() { env "$@" bash -c '. "$0"; owner_guard_check --require-state' "$SUITE_DIR/lib/guard.sh" 2>&1; }
_ca_out="$(_ca_probe A1_FX_ROOT="$A1_FX_ROOT" HOME="$HOME" TMPDIR="$A1_FX_ROOT" A1_OWNER_STATE_DIR="$(dirname "$A1_FX_ROOT")/state")"; _ca_rc=$?
if declare -F bad >/dev/null 2>&1; then
  assert_rc "consent-answer: a state dir outside the suite root aborts the case file" 2 "$_ca_rc" "$_ca_out"
  assert_contains "consent-answer: the abort names state_dir_outside_sandbox" "$_ca_out" "guard: state_dir_outside_sandbox"
fi
# Oskar's answer is written inside the process tree of the fake orchestrator (private tmux socket below the suite root, lib/fake-orchestrator.sh).
# Harness mode keeps it running for the mutant arms below; standalone mode runs the checks and exits.
_ca_harness=0
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then _ca_harness=1; fi
if [[ $_ca_harness -eq 1 ]]; then
  . "$SUITE_DIR/lib/fake-orchestrator.sh"
  owner_fake_orch_start || { echo "FAIL  a1-owner consent-answer: fake orchestrator did not start" >&2; exit 2; }
  owner_case_run consent-answer consent-answer-checks.cjs
else
  owner_case_orch_run consent-answer consent-answer-checks.cjs
fi

# ---- mutant arms (harness mode only: they need the sourced ok/bad and the suite tree) ----
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then
  # _ca_mutant <name> <tree-relative-file> <anchor> <replacement> <check that must go red>
  _ca_mutant() {
    local name="$1" rel="$2" anchor="$3" repl="$4" want="$5" mt out rc
    mk_workdir mt consent-mut
    cp -R "$REPO_ROOT/_shared" "$mt/_shared" && cp "$SUITE_DIR/lib/owner-home-fake.cjs" "$mt/_shared/lib/xprov-owner-home.cjs" || { bad "consent-answer mutant $name: tree copy failed"; return 0; }
    out="$(A1_FX_ROOT="$A1_FX_ROOT" node -e '
      const fs = require("fs"); const [file, anchor, repl] = process.argv.slice(1);
      const s = fs.readFileSync(file, "utf8"); const n = anchor === "" ? 0 : s.split(anchor).length - 1;
      if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1)"); process.exit(3); }
      fs.writeFileSync(file, s.replace(anchor, () => repl));
    ' "$mt/$rel" "$anchor" "$repl" 2>&1)" || { bad "consent-answer mutant $name: the anchor was not applied ($out)"; return 0; }
    out="$(CA_ONLY="$want" A1_TREE="$mt" A1_REPO_ROOT="$REPO_ROOT" A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/consent-answer-checks.cjs" 2>&1)"; rc=$?
    case "$out" in *"FAIL  $want"*) ok "consent-answer mutant $name: the check '$want' goes red" ;; *) bad "consent-answer mutant $name: the check '$want' did not go red (rc $rc)" ;; esac
    [[ $rc -ne 0 ]] && ok "consent-answer mutant $name: the checks exit non-zero" || bad "consent-answer mutant $name: the checks still exit 0"
  }
  NOBIND='class schema: a consent-request question without a binding is refused bad_record and nothing is written'
  _ca_mutant "class branch removed" _shared/lib/owner-consent-class.cjs 'if (!isPlain(rec) || rec.class !== CONSENT_CLASS) return null;' 'return null;' "$NOBIND"
  _ca_mutant "store hook removed" _shared/lib/owner-store.cjs "return ok ? CC.bindingProblem(rec) : 'bad_record';" "return ok ? null : 'bad_record';" "$NOBIND"
  _ca_mutant "plan/doc consistency removed" _shared/lib/owner-consent-class.cjs "return (binding.gate === GATE_DESIGN) === (binding.doc !== null) ? null : 'doc';" 'return null;' \
    'class schema: a plan binding with a plan gate with a doc is refused bad_record'
  _ca_mutant "target sha shape removed" _shared/lib/owner-consent-class.cjs 'target_sha256: isHex64,' 'target_sha256: () => true,' 'class schema: a plan binding with a target sha with 63 hex is refused bad_record'
  _ca_mutant "extra key allowed" _shared/lib/owner-consent-class.cjs 'if (extra !== undefined) return extra;' '' 'class schema: a plan binding with an extra key is refused bad_record'
  _ca_mutant "reason length bound removed" _shared/lib/owner-consent-class.cjs ' || value.length > REASON_MAX_CHARS' '' 'reason: 1 and 300 characters pass, 0 (empty, spaces only) and 301 are bad_reason'
  _ca_mutant "reason secret filter removed" _shared/lib/owner-consent-class.cjs "return text.refuseSecret([value]).ok ? null : 'secret_refused';" 'return null;' 'reason: a secret is secret_refused (Yes and No)'
  _ca_mutant "source path check removed" _shared/lib/owner-consent-class.cjs "if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return bad;" '' 'source: a path with .. is bad_source'
  _ca_mutant "robert source accepted" _shared/lib/owner-consent-class.cjs "if (typeof source !== 'string' || !source.startsWith(SOURCE_PREFIX)) return bad;" "if (typeof source !== 'string') return bad; if (source.startsWith('robert:')) return Object.freeze({ ok: true, path: source });" 'source: a robert: source is bad_source'
  # ---- wave 4 mutant arms: Oskar's answer, the delegation pin, the verify class guard ----
  _ca_mutant "answer class branch removed" _shared/lib/owner-answer.cjs 'if (consent) return answerConsent({ qid, q, sha, flags: parsed.flags, lin, source });' '' 'answer: a robert: or record: source for a consent question is bad_source'
  _ca_mutant "canonical label check removed" _shared/lib/owner-answer.cjs "|| !labels.includes(choice)" '' 'answer: free text is bad_choice (other, other with text, a label with text, a lower-case yes)'
  _ca_mutant "reason check removed" _shared/lib/owner-answer.cjs 'if (bad !== null) return refuse(bad, qid, word, sha);' '' 'answer: a Yes without a reason is bad_reason and nothing is written'
  _ca_mutant "delegation pin compare removed" _shared/lib/xprov-oskar-delegation.cjs "if (!PIN.DELEGATION_RECORD_SHA256.includes(sha256)) return fail('delegation_mismatch');" '' 'answer: an edited delegation record (sha256 not pinned) is delegation_mismatch'
  _ca_mutant "delegation path allowlist removed" _shared/lib/xprov-oskar-delegation.cjs "if (!PIN.DELEGATION_RECORDS.includes(src.path)) return fail('delegation_mismatch');" '' 'answer: a delegation path other than the pinned one is delegation_mismatch'
  _ca_mutant "delegation symlink check removed" _shared/lib/xprov-oskar-delegation.cjs "if (st.isSymbolicLink()) return 'delegation_mismatch';" '' 'answer: a symlinked directory component of the delegation path is delegation_mismatch'
  _ca_mutant "delegation size bound removed" _shared/lib/xprov-oskar-delegation.cjs ' || st.size > MAX_RECORD_BYTES' '' 'delegation: a record over 1 MiB is refused even when its sha256 is pinned'
  _ca_mutant "delegation frontmatter check removed" _shared/lib/xprov-oskar-delegation.cjs 'if (!frontmatterOk(frontmatterOf(rec.bytes.toString('"'"'utf8'"'"')))) return fail('"'"'delegation_mismatch'"'"');' '' 'delegation: the frontmatter must carry type, decided_by, date and permalink exactly (with a matching pin only the frontmatter can refuse)'
  _ca_mutant "verify class guard removed" _shared/lib/owner-verify.cjs "if (!claim && isConsent) return refusal('consent_class', ctx);" '' 'verify: the generic owner verify on a consent question is consent_class, nothing is consumed and no decision is printed'
  _ca_mutant "claim class check removed" _shared/lib/owner-verify.cjs "if (claim && !isConsent) return refusal('wrong_class', ctx);" '' 'verify: check refuses with exactly one reason: consent_class without the claim option, wrong_class, transcript_required, peer_mismatch'
  _ca_mutant "claim delegation re-check removed" _shared/lib/owner-verify.cjs "if (!del.ok) return del.reason;" '' 'verify: the delegation is re-checked at claim time: edited, deleted or a record whose pinned root or sha was changed'
  _ca_mutant "claim transcript requirement removed" _shared/lib/owner-verify.cjs "if (claim && transcriptFile === undefined) return refusal('transcript_required');" '' 'verify: check refuses with exactly one reason: consent_class without the claim option, wrong_class, transcript_required, peer_mismatch'
  _ca_mutant "answer root compare removed" _shared/lib/owner-answer.cjs "if (!CC.sameVaultRoot(q.record.binding, del.root)) return refuse('delegation_mismatch', qid, word, sha);" '' 'answer: a question asked under another vault root is delegation_mismatch and nothing is written (a byte-identical copy of the record elsewhere does not help)'
  _ca_mutant "claim root compare removed" _shared/lib/owner-verify.cjs ' && CC.sameVaultRoot(q.record.binding, del.root) ? null' ' ? null' 'verify: an answer record whose vault_root and delegation root were rewritten to a copy of the record is delegation_mismatch at the claim (the root of the question binding decides)'
  _ca_mutant "label and text check removed" _shared/lib/owner-verify.cjs " || !q.record.options.includes(rec.choice) || rec.text !== undefined) return 'bad_source';" ") return 'bad_source';" 'verify: an answer of this class must be a canonical label without a text key: other with text and a label with text are bad_source'
  _ca_mutant "claim delegation record compare removed" _shared/lib/owner-verify.cjs "return same && rec.vault_root === del.root && CC.sameVaultRoot(q.record.binding, del.root) ? null : 'delegation_mismatch';" 'return null;' 'verify: the delegation is re-checked at claim time: edited, deleted or a record whose pinned root or sha was changed'
  owner_fake_orch_stop
fi
