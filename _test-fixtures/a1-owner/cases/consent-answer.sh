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
owner_case_run consent-answer consent-answer-checks.cjs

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
    out="$(A1_TREE="$mt" A1_REPO_ROOT="$REPO_ROOT" A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/consent-answer-checks.cjs" 2>&1)"; rc=$?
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
fi
