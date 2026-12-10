'use strict';

// ---------------------------------------------------------------------------
// owner-show — `a1-tools owner show <qid> [--json]` (spec 042 FR-005..FR-009, threats T19, T20). Oskar reads ONE question record
// read-only. The record is read with the store's own readers, the state comes from lifecycle.describe (the rule of `owner status`).
//
// Read-only (FR-008): nothing is written. It does NOT call lifecycle.inspect and not store.ensureStateDir (both create the state dir);
// a missing state dir is `no_question`. No audit line, no reminder marker, no pin read, no process-tree check, no tmux (FR-009): any
// process of the owner user may call it, like `owner list`.
//
// Exit contract: 0 fields printed (format: owner-show-format.cjs) · 1 one reason on stdout: bad_qid (not 32 lowercase hex; checked before
// the clock, the state dir or any file), no_question, bad_record (hand-edited field, torn read), store_unsafe (also every other store
// refusal, e.g. a state dir outside the test sandbox), bad_clock (test mode only, as `owner status`) · 2 usage (missing or extra
// argument, unknown or repeated flag; reason on stderr, no stdout).
// ---------------------------------------------------------------------------

const store = require('./owner-store.cjs');
const lifecycle = require('./owner-lifecycle.cjs');
const { format } = require('./owner-show-format.cjs');

const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const JSON_FLAG = '--json';
const KNOWN_REASONS = Object.freeze(['bad_qid', 'no_question', 'bad_record', 'store_unsafe', 'bad_clock']);

const usageFail = (why) => Object.freeze({ ok: false, why });

/** { ok: true, qid, json } | { ok: false, why }; `why` is a fixed text, never an echo of an argument. */
function parseArgs(args) {
  const positional = [];
  let json = false;
  for (const a of args) {
    if (typeof a !== 'string') return usageFail('bad argument');
    if (a === JSON_FLAG) {
      if (json) return usageFail('repeated flag');
      json = true;
    } else if (a.startsWith('-')) {
      return usageFail('unknown flag');
    } else {
      positional.push(a);
    }
  }
  if (positional.length !== 1) return usageFail(positional.length === 0 ? 'missing <qid>' : 'extra argument');
  return Object.freeze({ ok: true, qid: positional[0], json });
}

const refuse = (reason) => Object.freeze({ rc: EXIT_REFUSED, out: `${KNOWN_REASONS.includes(reason) ? reason : 'store_unsafe'}\n` });

/** The question and its derived state, read-only; `{ view }` or a refusal `{ rc, out }`. */
function readView(qid, now) {
  const q = store.readQuestion(qid);
  if (!q.ok) return refuse(q.reason === 'not_found' ? 'no_question' : q.reason);
  const answer = store.readAnswer(qid);
  if (!answer.ok && answer.reason !== 'not_found') return refuse(answer.reason);
  const derived = lifecycle.describe(q.record, answer.ok, false, now);
  if (!derived.ok) return refuse(derived.reason);
  return { view: { record: q.record, state: derived.state } };
}

function show(parsed) {
  if (!store.QID_RE.test(parsed.qid)) return refuse('bad_qid');
  const clock = lifecycle.nowMs();
  if (!clock.ok) return refuse(clock.reason);
  const read = readView(parsed.qid, clock.ms);
  if (read.rc !== undefined) return read;
  const out = format(read.view, { json: parsed.json });
  return out.ok ? { rc: EXIT_OK, out: out.text } : refuse('bad_record');
}

function run(args) {
  const parsed = parseArgs(Array.isArray(args) ? args : []);
  if (!parsed.ok) {
    process.stderr.write(`owner show: usage error: ${parsed.why} (usage: owner show <qid> [--json])\n`);
    process.exitCode = EXIT_USAGE;
    return;
  }
  const result = show(parsed);
  process.stdout.write(result.out);
  process.exitCode = result.rc;
}

module.exports = { run, parseArgs };
