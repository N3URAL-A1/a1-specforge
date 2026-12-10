'use strict';

// ---------------------------------------------------------------------------
// owner-pin — `a1-tools owner pin`, Oskar's pin writer (spec 040 FR-012, FR-014; moved out of owner-answer.cjs by spec 042, wave 0).
//
//   owner pin <oskar-id>      records the pin (unchanged behaviour of spec 040; see owner-answer.cjs for the pin record and the audit event)
//   owner pin --check         spec 042 FR-010..FR-012 (wave 2): read-only liveness of the pin; stub until then
//   owner pin --self          spec 042 FR-013..FR-015 (wave 2): pins the id derived from the process tree; stub until then
//
// Exit: 0 pinned · 5 not_oskar (stdout `not_oskar`) · 1 refused (bad_id, store_unsafe, write_failed) · 2 usage (the stub forms: `not_implemented`).
// The helpers it shares with `owner answer` (argument parser, lineage, audit note, refusal output) are exported once by owner-answer.cjs
// under `shared`; nothing is copied. No stdin, no network, no child process of its own.
// ---------------------------------------------------------------------------

const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const proctree = require('./owner-proctree.cjs');
const answer = require('./owner-answer.cjs');

const EXIT_USAGE = 2;
const NOT_IMPLEMENTED = 'not_implemented';
const FORM_FLAGS = Object.freeze(['--check', '--self']);

const { parseArgs, lineage, note, refuse, notOskar, out, usage, OSKAR_ID_RE } = answer.shared;

function stub(flag) {
  process.stderr.write(`owner pin ${flag}: ${NOT_IMPLEMENTED}\n`);
  process.exitCode = EXIT_USAGE;
}

function pin(args) {
  const form = FORM_FLAGS.find((f) => args.includes(f));
  if (form !== undefined) return stub(form);
  const parsed = parseArgs(args, []);
  if (parsed.error) return usage(`owner pin: ${parsed.error}`);
  if (parsed.positional.length !== 1) return usage('owner pin <oskar-id>');
  const id = parsed.positional[0];
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return notOskar(null, 'pin');
  if (!OSKAR_ID_RE.test(id) || !text.refuseSecret([id]).ok) return refuse('bad_id', null, 'pin');
  const lin = lineage(hit);
  if (lin.pane_start === null) return refuse('write_failed', null, 'pin');
  const w = store.writePin({ version: 1, oskar_id: id, pinned: answer.nowIso(), pane_pid: lin.pane_pid, pane_start: lin.pane_start, lineage: lin });
  if (!w.ok) return refuse(w.reason === 'store_unsafe' ? 'store_unsafe' : 'write_failed', null, 'pin');
  note('pin', null, 'ok', 'pin');
  out('pinned');
  return undefined;
}

module.exports = { pin };
