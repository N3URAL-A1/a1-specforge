'use strict';

// ---------------------------------------------------------------------------
// owner-audit — append-only audit log of the owner question flow (spec 040 FR-018, wave 1).
//
//   append({ qid, event, reason, source, question_sha256? }) -> { ok: true } | { ok: false, reason }
//
// One JSON line per call in `<state dir>/owner-audit.jsonl`: { time, qid, event, reason, source, question_sha256 }.
// `event` is one of ask, answer, verify, withdraw, refusal, pin, remind (pin: a successful `owner pin`; remind: every `owner remind`,
// success and refusal). The line carries the question's sha256 and NEVER its text:
// a field named anything else (`question`, `options`, ...) is refused (`bad_field`). `reason` and `source` are cleaned
// (control and line-break characters, 300-character clip); text matched by the xprov secret filter is replaced by
// `redacted:<pattern name>`. The file is opened O_APPEND | O_NOFOLLOW, created 0600, and refused (`store_unsafe`) when it
// is a symlink, of another uid, has another mode or more than one link, or when the state dir fails the store checks.
// Reasons: bad_record, bad_field, bad_event, bad_qid, bad_sha, store_unsafe (plus the store's own, e.g. not writable).
// No child process, no network.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');

const FILE_NAME = 'owner-audit.jsonl';
const EVENTS = Object.freeze(['ask', 'answer', 'verify', 'withdraw', 'refusal', 'pin', 'remind', 'clear_gate']);
const FIELDS = Object.freeze(['qid', 'event', 'reason', 'source', 'question_sha256']);
const F = fs.constants;

const fail = (reason) => ({ ok: false, reason });

/** A display-safe, secret-free copy of a free-text field. */
function safeField(v) {
  const cleaned = text.cleanText(v);
  const verdict = text.refuseSecret([String(v == null ? '' : v)]);
  return verdict.ok ? cleaned : `redacted:${verdict.pattern_name}`;
}

function lineFor(entry) {
  const sha = entry.question_sha256 === undefined ? null : entry.question_sha256;
  return `${JSON.stringify({
    time: new Date().toISOString(), qid: entry.qid === undefined ? null : entry.qid, event: entry.event,
    reason: safeField(entry.reason), source: safeField(entry.source), question_sha256: sha,
  })}\n`;
}

function problem(entry) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return 'bad_record';
  if (Object.keys(entry).some((k) => !FIELDS.includes(k))) return 'bad_field';
  if (!EVENTS.includes(entry.event)) return 'bad_event';
  const q = entry.qid;
  if (q !== null && q !== undefined && !(typeof q === 'string' && store.QID_RE.test(q))) return 'bad_qid';
  const s = entry.question_sha256;
  if (s !== null && s !== undefined && !(typeof s === 'string' && store.SHA_RE.test(s))) return 'bad_sha';
  return null;
}

function openAppend(file) {
  try {
    const fd = fs.openSync(file, F.O_WRONLY | F.O_APPEND | F.O_CREAT | F.O_EXCL | F.O_NOFOLLOW, store.FILE_MODE);
    fs.fchmodSync(fd, store.FILE_MODE);
    return fd;
  } catch (e) {
    if (!e || e.code !== 'EEXIST') return null;
  }
  try { return fs.openSync(file, F.O_WRONLY | F.O_APPEND | F.O_NOFOLLOW | F.O_NONBLOCK); } catch (_e) { return null; }
}

function append(entry) {
  const bad = problem(entry);
  if (bad !== null) return fail(bad);
  const d = store.ensureStateDir();
  if (!d.ok) return d;
  const fd = openAppend(path.join(d.dir, FILE_NAME));
  if (fd === null) return fail('store_unsafe');
  try {
    if (store.fileUnsafe(fs.fstatSync(fd))) return fail('store_unsafe');
    fs.writeSync(fd, lineFor(entry));
    return { ok: true };
  } catch (_e) {
    return fail('store_unsafe');
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { FILE_NAME, EVENTS, append };
