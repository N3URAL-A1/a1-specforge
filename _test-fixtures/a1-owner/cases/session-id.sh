#!/usr/bin/env bash
# a1-owner case: session id of the asker (spec 042 FR-001..FR-003, wave 0). Runs fixtures/session-id-checks.cjs against the tree copy with the
# fake orchestrator (private tmux socket below the suite root), then the mutant arms: one production change on a tree copy each, the named
# check must go red, a missed anchor is a FAIL. Works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
_sid_harness=0
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then _sid_harness=1; fi
if [[ $_sid_harness -eq 1 ]]; then
  . "$SUITE_DIR/lib/fake-orchestrator.sh"
  owner_fake_orch_start || { echo "FAIL  a1-owner session-id: fake orchestrator did not start" >&2; exit 2; }
  owner_case_run session-id session-id-checks.cjs
else
  owner_case_orch_run session-id session-id-checks.cjs
fi

if [[ $_sid_harness -eq 1 ]]; then
  # _sid_mutant <name> <tree-relative-file> <anchor> <replacement> <check that must go red>
  _sid_mutant() {
    local name="$1" rel="$2" anchor="$3" repl="$4" want="$5" mt out rc
    mk_workdir mt sid-mut
    cp -R "$REPO_ROOT/_shared" "$mt/_shared" && cp "$SUITE_DIR/lib/owner-home-fake.cjs" "$mt/_shared/lib/xprov-owner-home.cjs" || { bad "session-id mutant $name: tree copy failed"; return 0; }
    out="$(A1_FX_ROOT="$A1_FX_ROOT" node -e '
      const fs = require("fs"); const [file, anchor, repl] = process.argv.slice(1);
      const s = fs.readFileSync(file, "utf8"); const n = anchor === "" ? 0 : s.split(anchor).length - 1;
      if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1)"); process.exit(3); }
      fs.writeFileSync(file, s.replace(anchor, () => repl));
    ' "$mt/$rel" "$anchor" "$repl" 2>&1)" || { bad "session-id mutant $name: the anchor was not applied ($out)"; return 0; }
    out="$(SID_ONLY="$want" A1_TREE="$mt" A1_REPO_ROOT="$REPO_ROOT" A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/session-id-checks.cjs" 2>&1)"; rc=$?
    case "$out" in *"FAIL  $want"*) ok "session-id mutant $name: the check '$want' goes red" ;; *) bad "session-id mutant $name: the check '$want' did not go red (rc $rc)" ;; esac
    [[ $rc -ne 0 ]] && ok "session-id mutant $name: the checks exit non-zero" || bad "session-id mutant $name: the checks still exit 0"
  }
  H=_shared/lib/owner-text.cjs
  _sid_mutant "env taken before the flag" $H 'const candidates = [flag, ...SESSION_ENV_NAMES.map((n) => e[n])];' 'const candidates = [...SESSION_ENV_NAMES.map((n) => e[n]), flag];' 'helper: --session wins over both env names'
  _sid_mutant "the legacy name wins" $H "const SESSION_ENV_NAMES = Object.freeze(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID']);" "const SESSION_ENV_NAMES = Object.freeze(['CLAUDE_SESSION_ID', 'CLAUDE_CODE_SESSION_ID']);" 'helper: CLAUDE_CODE_SESSION_ID wins over CLAUDE_SESSION_ID when both are set and differ'
  _sid_mutant "empty value not skipped" $H "typeof v === 'string' && v.trim() !== ''" "typeof v === 'string'" 'helper: empty and whitespace-only values are skipped, each in its slot'
  _sid_mutant "secret filter removed" $H 'if (!refuseSecret([raw]).ok) return' 'if (false) return' 'helper: a secret-looking value is refused for the flag and for each env name, without echoing it'
  _sid_mutant "ask ignores a refusal of the helper" _shared/lib/owner-ask.cjs 'if (!sid.ok) return usage(' 'if (false) return usage(' 'ask: a secret-looking CLAUDE_CODE_SESSION_ID exits 2 and writes nothing'
  _sid_mutant "ask keeps its own copy of the order" _shared/lib/owner-ask.cjs "const sid = text.sessionIdOf(first(flags, 'session'), process.env);" "const sid = { ok: true, value: first(flags, 'session') || process.env.CLAUDE_CODE_SESSION_ID || 'unknown' };" 'grep control: the env names appear in owner-text.cjs only, in neither writer'
  _sid_mutant "oskar-ask keeps its own copy of the order" _shared/lib/xprov-consent-oskar.cjs 'const sid = text.sessionIdOf(flag, process.env);' "const sid = { ok: true, value: flag || process.env.CLAUDE_SESSION_ID || 'unknown' };" 'grep control: the env names appear in owner-text.cjs only, in neither writer'
  owner_fake_orch_stop
fi
