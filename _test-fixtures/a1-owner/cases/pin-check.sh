#!/usr/bin/env bash
# a1-owner case: `owner pin --check` (spec 042 FR-010..FR-012, wave 2). Runs fixtures/pin-check-checks.cjs with the fake orchestrator, then the mutant
# arms (fixtures/pin-mutant-lib.sh): one production change on a tree copy each, the named check must go red, a missed anchor is a FAIL.
# Works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
_pc_harness=0
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then _pc_harness=1; fi
owner_case_orch_run pin-check pin-check-checks.cjs

if [[ $_pc_harness -eq 1 ]]; then
  . "$FIXTURES/pin-mutant-lib.sh"
  _pcm() { pin_mutant pin-check PINCHK_ONLY pin-check-checks.cjs "$@"; }
  PIN=_shared/lib/owner-pin.cjs
  _pcm "tree check removed from --check" $PIN "if (!hit.ok) return deny('not_oskar', EXIT_NOT_OSKAR);" 'void hit;' \
    'outside the tree: exit 5 and exactly not_oskar; nothing of the store is read or written'
  _pcm "--check appends an audit line" $PIN 'out(`pinned id=${s.rec.oskar_id} pane_pid=${s.rec.pane_pid} live`);' "note('pin', null, 'check', 'pin');
  out(\`pinned id=\${s.rec.oskar_id} pane_pid=\${s.rec.pane_pid} live\`);" \
    'writes nothing: no pin, no audit line, no state dir, no write call, in every outcome'
  _pcm "start time comparison removed" $PIN "if (proctree.readStartTime(rec.pane_pid) !== rec.pane_start) return { state: 'pin_stale' };" '' \
    'reused pid: the pinned pane pid is the live pane but its start time differs: exit 1 pin_stale'
  _pcm "start time comparison removed (differential)" $PIN "if (proctree.readStartTime(rec.pane_pid) !== rec.pane_start) return { state: 'pin_stale' };" '' \
    'differential: --check says live exactly when owner-route.probe routes to oskar, in 9 fixtures'
  NL=$'\n'
  _pcm "own-pane comparison removed (pin on another live pane)" $PIN "if (rec.pane_pid !== hit.pane_pid) return { state: 'pin_stale' };" '' \
    'the pin names ANOTHER live pane of =orchestrator (right start time): exit 1 pin_stale, FR-011 wants the pin bound to the caller own pane'
  _pcm "own-pane comparison removed (pin on a process that is no pane)" $PIN "if (rec.pane_pid !== hit.pane_pid) return { state: 'pin_stale' };" '' \
    'the pinned process is alive with its real start time but is not a pane of =orchestrator: exit 1 pin_stale'
fi
