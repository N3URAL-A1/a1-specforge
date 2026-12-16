'use strict';

// ---------------------------------------------------------------------------
// owner-lifecycle — `owner status`, `owner list`, `owner remind` (spec 040 FR-019, FR-022, wave 3) and `owner withdraw` (FR-014, wave 5).
//
//   status <qid>  prints one state line first: open | answered | expired | withdrawn | used (a question of class consent-request adds `class=consent-request`). For an open question
//                 that is past the reminder time with no reminder recorded a line `reminder_due=yes` follows. A write gate whose creator died (older than a minute)
//                 adds `gate_stale=<q|a>` and `gate_clear=owner clear-gate <qid>` (backlog 2); callers read the first line only.
//   clear-gate <qid>  removes those stale gates of that question (moved to a private name, identity and age checked again, then removed); audited as `clear_gate`.
//                 Read only: nothing is written, nothing is consumed.
//   list          prints the open questions (not answered, not expired, not withdrawn, not used), oldest first, one
//                 line `<qid> class=<class> age=<N>m`. Read only; creates nothing, not even the state dir.
//   remind <qid>  records ONE reminder (file r-<qid>.json, created exclusively, 0600) and prints the SendMessage text
//                 for Oskar, a single line carrying the marker `[owner-reminder:<qid>]`. The question record is never
//                 touched. The reminder is refused (exit 1, reason on stdout) as not_due before 60 minutes (a reminder
//                 sent early is noise), already_reminded on the second call, and for a question that is not open.
//
//   withdraw <qid> the asker's side (wave 5, FR-014): the session that goes to the dialog closes its question. Moves the state
//                 open -> withdrawn through the store's compare-and-swap (the question is also withdrawable after an answer
//                 was written; verify then says `withdrawn` and never accepts it). Prints `withdrawn`. Refused (exit 1, reason
//                 on stdout): expired (24 h are over; the record stays as it is), already_used, withdrawn, bad_qid, no_question,
//                 plus the store's own. One audit line per call, event `withdraw` (ok or the refusal reason; sha, no text).
//                 Not tied to Oskar's tree: closing a question can only make the asker use the dialog.
//
// Rules: expiry is 24 h after `created` (the stored `expires` field is NOT trusted: an edited record must not extend
// a question); a reminder is due when an open question is MORE than 60 min old (exactly 60 is not yet). While Oskar
// runs, no output advises the dialog (decision 2026-12-09: no automatic switch).
//
// Clock: A1_OWNER_NOW (ISO time) is honoured ONLY when the loaded owner-home module exports TEST_MODE === true (D-1); an
// unparseable value is refused `bad_clock` and never falls back to the real clock. Exit codes: 0 ok, 1 refused (one
// reason on stdout), 2 usage. Reasons: no_question, bad_qid, bad_record, store_unsafe, bad_clock, not_due,
// already_reminded, expired, answered, used, withdrawn (plus the store's own).
// Audit: every remind (success and refusal) appends one line, event `remind` (qid, reason, sha; no question text).
// No child process, no network. Records are never mutated.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const OH = require('./xprov-owner-home.cjs');
const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const audit = require('./owner-audit.cjs');
const CC = require('./owner-consent-class.cjs');

const MINUTE_MS = 60000;
const REMINDER_AFTER_MS = 60 * MINUTE_MS;
const EXPIRY_MS = 24 * 60 * MINUTE_MS;
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const QUESTION_FILE_RE = /^q-([0-9a-f]{32})\.json$/;
const F = fs.constants;

const fail = (reason) => ({ ok: false, reason });

/** The current time in ms. `testMode` and `env` are injectable for tests; the CLI passes the real ones. */
function nowMs(opts) {
  const o = opts || {};
  const testMode = o.testMode === undefined ? OH.TEST_MODE === true : o.testMode === true;
  const env = o.env || process.env;
  if (testMode && typeof env.A1_OWNER_NOW === 'string' && env.A1_OWNER_NOW !== '') {
    const ms = Date.parse(env.A1_OWNER_NOW);
    return Number.isNaN(ms) ? fail('bad_clock') : { ok: true, ms };
  }
  return { ok: true, ms: Date.now() };
}

/** True once 24 h have passed since `created`. Exported for the verifier (wave 4), which must use the same rule. */
const isExpired = (createdMs, now) => now - createdMs >= EXPIRY_MS;
const isReminderDue = (createdMs, now) => now - createdMs > REMINDER_AFTER_MS;

const reminderName = (qid) => `r-${qid}.json`;

function reminderExists(dir, qid) {
  try { fs.lstatSync(path.join(dir, reminderName(qid))); return true; } catch (e) { return !(e && e.code === 'ENOENT'); }
}

/** Derived view of one question at time `now`; pure over what the store returned. */
function describe(rec, answered, reminded, now) {
  const created = Date.parse(rec.created);
  if (Number.isNaN(created)) return fail('bad_record');
  let state = 'open';
  if (rec.state === 'withdrawn' || rec.state === 'used') state = rec.state;
  else if (isExpired(created, now)) state = 'expired';
  else if (answered) state = 'answered';
  const reminderDue = state === 'open' && !reminded && isReminderDue(created, now);
  return { ok: true, state, reminderDue, reminded, ageMs: now - created, record: rec };
}

/** Reads the question, its answer and reminder marker, and returns the derived view. */
function inspect(qid, now) {
  const q = store.readQuestion(qid);
  if (!q.ok) return q.reason === 'not_found' ? fail('no_question') : q;
  const a = store.readAnswer(qid);
  if (!a.ok && a.reason !== 'not_found') return a;
  const dir = store.ensureStateDir();
  if (!dir.ok) return dir;
  return describe(q.record, a.ok, reminderExists(dir.dir, qid), now);
}

function reminderText(view) {
  const minutes = Math.floor(view.ageMs / MINUTE_MS);
  const qid = view.record.qid;
  return `[owner-reminder:${qid}] Open owner question ${qid} (class ${text.cleanText(view.record.class)}) has waited ${minutes} min for an answer. Please answer it (owner answer ${qid}) or tell the asker it was withdrawn.`;
}

function writeReminder(dir, view, now) {
  const rec = { version: 1, qid: view.record.qid, question_sha256: view.record.question_sha256, reminded: new Date(now).toISOString() };
  const file = path.join(dir, reminderName(rec.qid));
  try {
    OH.assertWritable();
    const fd = fs.openSync(file, F.O_WRONLY | F.O_CREAT | F.O_EXCL | F.O_NOFOLLOW, store.FILE_MODE);
    try { fs.fchmodSync(fd, store.FILE_MODE); fs.writeSync(fd, `${JSON.stringify(rec)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return { ok: true };
  } catch (e) {
    if (e && e.code === 'EEXIST') return fail('already_reminded');
    return fail(e && e.reason ? e.reason : 'store_unsafe');
  }
}

// ---------- commands (pure of process state: they return { rc, out }) ----------

const refused = (reason) => ({ rc: EXIT_REFUSED, out: `${reason}\n` });
const usage = () => ({ rc: EXIT_USAGE, out: '' });

function statusCmd(args, now) {
  if (args.length !== 1) return usage();
  const v = inspect(args[0], now);
  if (!v.ok) return refused(v.reason);
  const cls = v.record.class === CC.CONSENT_CLASS ? `class=${CC.CONSENT_CLASS}\n` : '';   // spec 041 FR-012: the consent class is visible; other classes print as before
  // Backlog 2: a write gate whose creator died blocks that record (busy) until the question expires; say so, and name the way out.
  const stale = store.staleGates(args[0]);
  const gates = stale.ok ? stale.gates.map((g) => `gate_stale=${g.kind}\n`).join('') : '';
  const hint = gates !== '' ? `gate_clear=owner clear-gate ${args[0]}\n` : '';
  return { rc: EXIT_OK, out: `${v.state}\n${cls}${v.reminderDue ? 'reminder_due=yes\n' : ''}${gates}${hint}` };
}

function listFiles() {
  let dir;
  try { dir = store.stateDir(); } catch (e) { return fail(e.reason || 'store_unsafe'); }
  try { fs.lstatSync(dir); } catch (e) { return e && e.code === 'ENOENT' ? { ok: true, qids: [] } : fail('store_unsafe'); }
  const d = store.ensureStateDir();
  if (!d.ok) return d;
  let names;
  try { names = fs.readdirSync(d.dir); } catch (_e) { return fail('store_unsafe'); }
  return { ok: true, qids: names.map((n) => QUESTION_FILE_RE.exec(n)).filter(Boolean).map((m) => m[1]) };
}

function listCmd(args, now) {
  if (args.length !== 0) return usage();
  const files = listFiles();
  if (!files.ok) return refused(files.reason);
  const open = files.qids.map((qid) => inspect(qid, now)).filter((v) => v.ok && v.state === 'open');
  const sorted = [...open].sort((a, b) => (b.ageMs - a.ageMs) || (a.record.qid < b.record.qid ? -1 : 1));
  const lines = sorted.map((v) => `${v.record.qid} class=${text.cleanText(v.record.class)} age=${Math.max(0, Math.floor(v.ageMs / MINUTE_MS))}m\n`);
  return { rc: EXIT_OK, out: lines.join('') };
}

/** One audit line per remind (success and refusal); a failing audit never changes the command result. */
function noteRemind(qid, reason, sha) {
  const entry = { event: 'remind', qid: store.QID_RE.test(String(qid)) ? qid : null, reason, source: 'remind' };
  if (sha) entry.question_sha256 = sha;
  const r = audit.append(entry);
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

function remindOutcome(v) {
  if (v.state !== 'open') return refused(v.state);
  if (v.reminded) return refused('already_reminded');
  if (!v.reminderDue) return refused('not_due');
  const dir = store.ensureStateDir();
  if (!dir.ok) return refused(dir.reason);
  return { v, write: dir.dir };
}

function remindCmd(args, now) {
  if (args.length !== 1) return usage();
  const v = inspect(args[0], now);
  if (!v.ok) { noteRemind(args[0], v.reason); return refused(v.reason); }
  const gate = remindOutcome(v);
  const sha = v.record.question_sha256;
  if (gate.rc !== undefined) { noteRemind(args[0], gate.out.trim(), sha); return gate; }
  const w = writeReminder(gate.write, v, now);
  noteRemind(args[0], w.ok ? 'ok' : w.reason, sha);
  return w.ok ? { rc: EXIT_OK, out: `${reminderText(v)}\n` } : refused(w.reason);
}

function noteWithdraw(qid, reason, sha) {
  const entry = { event: 'withdraw', qid: store.QID_RE.test(String(qid)) ? qid : null, reason, source: 'withdraw' };
  if (sha) entry.question_sha256 = sha;
  const r = audit.append(entry);
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

const WITHDRAW_REFUSAL = Object.freeze({ used: 'already_used', withdrawn: 'withdrawn', expired: 'expired' });

/** Reason for a refused close: the derived state of the question, else the store's reason. */
function withdrawRefusal(qid, now, reason) {
  const v = inspect(qid, now);
  return v.ok ? (WITHDRAW_REFUSAL[v.state] || reason) : v.reason;
}

function withdrawCmd(args, now) {
  if (args.length !== 1) return usage();
  const qid = args[0];
  const v = inspect(qid, now);
  if (!v.ok) { noteWithdraw(qid, v.reason); return refused(v.reason); }
  const sha = v.record.question_sha256;
  if (WITHDRAW_REFUSAL[v.state]) { noteWithdraw(qid, WITHDRAW_REFUSAL[v.state], sha); return refused(WITHDRAW_REFUSAL[v.state]); }
  const t = store.transition(qid, 'open', 'withdrawn');
  if (!t.ok) {
    const reason = t.reason === 'state_mismatch' ? withdrawRefusal(qid, now, 'state_mismatch') : t.reason;
    noteWithdraw(qid, reason, sha);
    return refused(reason);
  }
  noteWithdraw(qid, 'ok', sha);
  return { rc: EXIT_OK, out: 'withdrawn\n' };
}

function noteClearGate(qid, reason) {
  const r = audit.append({ event: 'clear_gate', qid: store.QID_RE.test(String(qid)) ? qid : null, reason, source: 'clear-gate' });
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

/** Backlog 2: removes the write gates of one question whose creator is dead (never a live or foreign one); the only way out besides expiry. */
function clearGateCmd(args) {
  if (args.length !== 1) return usage();
  const r = store.clearStaleGates(args[0]);
  if (!r.ok) { noteClearGate(args[0], r.reason); return refused(r.reason); }
  if (r.cleared.length === 0) { noteClearGate(args[0], 'no_stale_gate'); return refused('no_stale_gate'); }
  noteClearGate(args[0], 'ok');
  return { rc: EXIT_OK, out: `cleared=${r.cleared.length}\n` };
}

const COMMANDS = Object.freeze({ status: statusCmd, list: listCmd, remind: remindCmd, withdraw: withdrawCmd, 'clear-gate': clearGateCmd });

function runCommand(name, args) {
  const clock = nowMs();
  const result = clock.ok ? COMMANDS[name](args, clock.ms) : refused(clock.reason);
  if (result.out !== '') process.stdout.write(result.out);
  process.exitCode = result.rc;
}

const handlers = Object.freeze({
  status: (args) => runCommand('status', args),
  list: (args) => runCommand('list', args),
  remind: (args) => runCommand('remind', args),
  withdraw: (args) => runCommand('withdraw', args),
  'clear-gate': (args) => runCommand('clear-gate', args),
});

module.exports = {
  REMINDER_AFTER_MS, EXPIRY_MS, nowMs, isExpired, isReminderDue, describe, inspect, reminderText, handlers, COMMANDS,
};
