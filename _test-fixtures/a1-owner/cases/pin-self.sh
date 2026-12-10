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
    'path is not a socket (the name is right: <pid>.sock): a regular file, a missing path, a symlink to a socket: self_invalid'
  _psm "socket uid check removed" $SELF 'return st.isSocket() && st.uid === uid;' 'return st.isSocket();' \
    'socket of another user (uid shifted by the preload): self_invalid'
  _psm "session file uid check removed" $SELF '|| hit.st.uid !== uid ' '' \
    'session file of another user (uid shifted by the preload): self_invalid'
  _psm "regular file check removed" $SELF '|| !hit.st.isFile() ' '' \
    'session file that is a directory or a symlink (not a regular file): self_invalid'
  _psm "socket directory check removed" $SELF 'path.dirname(p) !== socksDir || ' '' \
    'path not of the form <socket dir>/<digits>.sock: outside the dir, a non-numeric name, a ".." segment, a relative path, a trailing or doubled slash: self_invalid'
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
  _psm "socket name not tied to the pid (CLI)" $SELF 'if (path.basename(p) !== `${pid}.sock`) return false;' '' \
    'the socket name is not <pid>.sock of the session file own pid (a real socket of the same user, valid in every other way): self_invalid, also with the address in the environment'
  _psm "socket name not tied to the pid (nearer file)" $SELF 'if (path.basename(p) !== `${pid}.sock`) return false;' '' \
    'the nearer session file names the socket of another pid: refused, the farther file with a right address is not used'
  _psm "socket name not tied to the pid (library)" $SELF 'if (path.basename(p) !== `${pid}.sock`) return false;' '' \
    'resolveSelf: a nearer file (pid 3000) pointing to 4000.sock is refused with the address variable unset and set to it; its own 3000.sock is accepted'
  _psm "procStart comparison removed (CLI)" $SELF "if (!startMatches(read.obj.procStart, hit.pid, d.proc || DEFAULT_PROC_DIR)) return fail('self_invalid');" '' \
    'procStart of the session file is not the start time of that pid (/proc field 22): self_invalid; missing, a number and a non-digit string too'
  _psm "procStart comparison removed (library)" $SELF "if (!startMatches(read.obj.procStart, hit.pid, d.proc || DEFAULT_PROC_DIR)) return fail('self_invalid');" '' \
    'resolveSelf: procStart must equal field 22 of /proc/<pid>/stat: another value, a number, a missing field and an unreadable stat are self_invalid'
  _psm "address variable no longer required outside test mode" $SELF "if (fromEnv === undefined && OH.TEST_MODE !== true) return fail('self_unavailable');" '' \
    'resolveSelf outside test mode (the production owner-home module): the address variable must be set: unset is self_unavailable, empty is self_mismatch, equal is accepted'
  _psm "address variable required in test mode too" $SELF "if (fromEnv === undefined && OH.TEST_MODE !== true) return fail('self_unavailable');" "if (fromEnv === undefined) return fail('self_unavailable');" \
    'the environment address differs from the file: exit 1 self_mismatch, pin unchanged; equal or unset: pinned'
  _psm "empty address variable treated as unset" $SELF "if (fromEnv !== undefined && fromEnv !== sock) return fail('self_mismatch');" "if (fromEnv !== undefined && fromEnv !== '' && fromEnv !== sock) return fail('self_mismatch');" \
    'an EMPTY address variable counts as set: self_mismatch (never "unset")'
fi
