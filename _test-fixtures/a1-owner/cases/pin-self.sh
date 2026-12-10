#!/usr/bin/env bash
# a1-owner case: `owner pin --self` (spec 042 FR-013..FR-015, wave 2). Runs fixtures/pin-self-checks.cjs with the fake orchestrator, then the mutant arms
# (fixtures/pin-mutant-lib.sh): one production change on a tree copy each, the named check must go red, a missed anchor is a FAIL.
# Works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
_ps_harness=0
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then _ps_harness=1; fi
owner_case_orch_run pin-self pin-self-checks.cjs

if [[ $_ps_harness -eq 1 ]]; then
  . "$FIXTURES/pin-mutant-lib.sh"
  _psm() { pin_mutant pin-self PINSELF_ONLY pin-self-checks.cjs "$@"; }
  PIN=_shared/lib/owner-pin.cjs
  SELF=_shared/lib/owner-pin-self.cjs
  TREE_C=_shared/lib/owner-proctree.cjs
  NL=$'\n'
  _psm "tree check removed from --self" $PIN "function self() {${NL}  const hit = proctree.inOrchestratorTree();${NL}  if (!hit.ok) return notOskar(null, 'pin');" \
    "function self() {${NL}  const hit = { ok: true, pane_pid: process.ppid, matched_pid: process.ppid };" \
    'outside the tree with a valid session file for the CLI own parent chain: still not_oskar and the pin is untouched'
  _psm "tree check removed from --self (plain outside run)" $PIN "function self() {${NL}  const hit = proctree.inOrchestratorTree();${NL}  if (!hit.ok) return notOskar(null, 'pin');" \
    "function self() {${NL}  const hit = { ok: true, pane_pid: process.ppid, matched_pid: process.ppid };" \
    'outside the tree: exit 5 not_oskar, no pin change, no read of the sessions dir or the sockets'
  _psm "environment cross-check removed" $SELF "if (fromEnv !== undefined && fromEnv !== sock) return fail('self_mismatch');" '' \
    'the environment address differs from the file: exit 1 self_mismatch, pin unchanged; equal or unset: pinned'
  _psm "pid taken from the environment" $PIN 'const ancestors = chain === null ? [] : chain.slice(1);' 'const ancestors = [Number(process.env.CLAUDE_PID)];' \
    'the pid comes from the process tree, never from the environment: a forged CLAUDE_PID naming a valid decoy file changes nothing'
  _psm "pid field comparison removed" $SELF "if (read.obj.pid !== hit.pid) return fail('self_invalid');" '' \
    'the pid field differs from the file name, or is missing: self_invalid'
  _psm "socket type check removed" $SELF 'return st.isSocket() && st.uid === uid;' 'return st.uid === uid;' \
    'path is not a socket: a regular file, a missing path, a symlink to a socket: self_invalid'
  _psm "socket uid check removed" $SELF 'return st.isSocket() && st.uid === uid;' 'return st.isSocket();' \
    'socket of another user (uid shifted by the preload): self_invalid'
  _psm "session file uid check removed" $SELF '|| hit.st.uid !== uid ' '' \
    'session file of another user (uid shifted by the preload): self_invalid'
  _psm "regular file check removed" $SELF '|| !hit.st.isFile() ' '' \
    'session file that is a directory or a symlink (not a regular file): self_invalid'
  _psm "socket directory check removed" $SELF 'path.dirname(p) !== socksDir || ' '' \
    'path not of the form <socket dir>/<digits>.sock: outside the dir, a non-numeric name, a ".." segment, a relative path: self_invalid'
  _psm "token read and echoed" $SELF 'const fromEnv = env[ADDRESS_VAR];' 'const fromEnv = env[ADDRESS_VAR]; process.stderr.write(String(process.env.CLAUDE_CODE_MESSAGING_TOKEN));' \
    'token: a canary in CLAUDE_CODE_MESSAGING_TOKEN is never read, printed, stored or logged'
  _psm "token read silently" $SELF 'const fromEnv = env[ADDRESS_VAR];' 'const fromEnv = env[ADDRESS_VAR]; void process.env.CLAUDE_CODE_MESSAGING_TOKEN;' \
    'token: a canary in CLAUDE_CODE_MESSAGING_TOKEN is never read, printed, stored or logged'
  _psm "pane lineage bound removed from chainUp" $TREE_C 'if (panePids.includes(cur)) return Object.freeze(chain);' \
    'if (panePids.includes(cur)) { const up = readParent(cur); if (Number.isInteger(up) && up > 1) chain.push(up); return Object.freeze(chain); }' \
    'the pane lineage bounds the search: a file only for the parent of the pane process (the tmux server) is self_unavailable'
  _psm "pane lineage bound removed (pure chainUp)" $TREE_C 'if (panePids.includes(cur)) return Object.freeze(chain);' \
    'if (panePids.includes(cur)) { const up = readParent(cur); if (Number.isInteger(up) && up > 1) chain.push(up); return Object.freeze(chain); }' \
    'chainUp: the pids from start up to and including the pane process; null when the lineage does not reach a pane'
  _psm "test mode gate removed" $SELF 'const testMode = OH.TEST_MODE === true;' 'const testMode = true;' \
    'test mode gate: A1_OWNER_SESSIONS_DIR and A1_OWNER_SOCKS_DIR count only in a tree in test mode; otherwise the real defaults'
  _psm "id rules not applied" $PIN "if (!idOk(r.id)) return refuse('self_invalid', null, 'pin');" '' \
    'an id that fails the pin id rules (a space in the socket directory name): self_invalid, no pin written'
fi
