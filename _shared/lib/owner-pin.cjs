'use strict';

// ---------------------------------------------------------------------------
// owner-pin — `a1-tools owner pin`, Oskar's pin writer and reader (spec 040 FR-012, FR-014; moved out of owner-answer.cjs by spec 042, wave 0).
//
//   owner pin <oskar-id>      records the pin (unchanged behaviour of spec 040; see owner-answer.cjs for the pin record and the audit event)
//   owner pin --check         spec 042 FR-010..FR-012: read-only liveness of the pin. Advisory only: `answer` and `verify` re-check the live pane
//                             themselves, nothing accepts on the strength of an earlier --check (T21).
//   owner pin --self          spec 042 FR-013..FR-015: pins `uds:` + the socket path of the harness session file of the nearest ancestor
//                             (owner-pin-self.cjs), the pid taken from the process tree
//
// Exit, `pin <id>` and `--self`: 0 pinned (stdout `pinned`) · 5 not_oskar · 1 refused (bad_id | store_unsafe | write_failed; --self also
//   self_unavailable, self_invalid, self_mismatch) · 2 usage.
// Exit, `--check`: 0 stdout `pinned id=<id> pane_pid=<pid> live` · 5 `not_oskar` · 1 `not_pinned` | `pin_stale` | `store_unsafe` · 2 usage (an id, --self,
//   a second flag or any extra argument). `--check` runs the tree check FIRST and reads nothing from the store outside the tree; it writes nothing
//   (no pin, no audit line, no state dir) and compares the pin with the live panes like owner-route does (pane is a pane of =orchestrator, its /proc start
//   time is the pinned one) and, unlike owner-route, also requires the pin to be the caller's own pane (a pin on another live pane is pin_stale). A pin without a usable id counts as not_pinned (the id is printed, so it must be one token).
// The helpers it shares with `owner answer` (argument parser, lineage, audit note, refusal output) are exported once by owner-answer.cjs
// under `shared`; nothing is copied. No stdin, no network, no child process of its own (the tmux probes live in owner-proctree.cjs).
// ---------------------------------------------------------------------------

const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const proctree = require('./owner-proctree.cjs');
const answer = require('./owner-answer.cjs');

const EXIT_REFUSED = 1;
const EXIT_NOT_OSKAR = 5;
const FORM_FLAGS = Object.freeze(['--check', '--self']);

const { parseArgs, lineage, note, refuse, notOskar, out, usage, OSKAR_ID_RE } = answer.shared;

const deny = (word, code) => { out(word); process.exitCode = code === undefined ? EXIT_REFUSED : code; };
const isPosInt = (v) => Number.isInteger(v) && v > 0;
const idOk = (id) => typeof id === 'string' && OSKAR_ID_RE.test(id) && text.refuseSecret([id]).ok;

/** Writes the pin of the process tree hit for `id` (already validated) and reports like `owner pin <id>`. */
function commit(id, hit) {
  const lin = lineage(hit);
  if (lin.pane_start === null) return refuse('write_failed', null, 'pin');
  const w = store.writePin({ version: 1, oskar_id: id, pinned: answer.nowIso(), pane_pid: lin.pane_pid, pane_start: lin.pane_start, lineage: lin });
  if (!w.ok) return refuse(w.reason === 'store_unsafe' ? 'store_unsafe' : 'write_failed', null, 'pin');
  note('pin', null, 'ok', 'pin');
  out('pinned');
  return undefined;
}

/**
 * 'live' | 'not_pinned' | 'pin_stale' | 'store_unsafe', with the record when live. Read-only. `hit` is the tree hit of the caller: live also means the
 * pin is the caller's OWN pane (FR-011). owner-route only asks for some pane of the session; a pin on another live pane is pin_stale here.
 */
function pinState(hit) {
  const r = store.readPin();
  if (!r.ok) return { state: r.reason === 'not_found' || r.reason === 'bad_record' ? 'not_pinned' : 'store_unsafe' };
  const rec = r.record;
  if (!idOk(rec.oskar_id)) return { state: 'not_pinned' };
  if (!isPosInt(rec.pane_pid) || !isPosInt(rec.pane_start)) return { state: 'pin_stale' };
  if (rec.pane_pid !== hit.pane_pid) return { state: 'pin_stale' };   // hit.pane_pid is a pane of =orchestrator (tree check), so this also means "is a pane of the session"
  if (proctree.readStartTime(rec.pane_pid) !== rec.pane_start) return { state: 'pin_stale' };
  return { state: 'live', rec };
}

function check() {
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return deny('not_oskar', EXIT_NOT_OSKAR);
  const s = pinState(hit);
  if (s.state !== 'live') return deny(s.state);
  out(`pinned id=${s.rec.oskar_id} pane_pid=${s.rec.pane_pid} live`);
  return undefined;
}

function self() {
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return notOskar(null, 'pin');
  const chain = proctree.chainUp(process.pid, [hit.pane_pid], proctree.readPpid);
  const ancestors = chain === null ? [] : chain.slice(1);
  const r = require('./owner-pin-self.cjs').resolveSelf({ pids: ancestors });
  if (!r.ok) return refuse(r.reason, null, 'pin');
  if (!idOk(r.id)) return refuse('self_invalid', null, 'pin');
  return commit(r.id, hit);
}

function pin(args) {
  const form = FORM_FLAGS.find((f) => args.includes(f));
  if (form !== undefined) {
    if (args.length !== 1) return usage(`owner pin ${form}: takes no id, no second flag and no extra argument`);
    return form === '--check' ? check() : self();
  }
  const parsed = parseArgs(args, []);
  if (parsed.error) return usage(`owner pin: ${parsed.error}`);
  if (parsed.positional.length !== 1) return usage('owner pin <oskar-id> | owner pin --check | owner pin --self');
  const id = parsed.positional[0];
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return notOskar(null, 'pin');
  if (!idOk(id)) return refuse('bad_id', null, 'pin');
  return commit(id, hit);
}

module.exports = { pin };
