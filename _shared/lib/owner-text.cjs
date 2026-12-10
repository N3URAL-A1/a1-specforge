'use strict';

// ---------------------------------------------------------------------------
// owner-text — text hygiene for owner questions and answers (spec 040 FR-017, wave 1).
//
//   cleanText(v)            control, line-break and format characters become `?`, then clip to 300 characters
//                           (the same class and clip as xprov-consent-question.cjs `clean`; an OWN copy, because that
//                           module loads xprov-common.cjs, which loads child_process).
//   sha256Question(rec)     sha256 over the cleaned question, options and recommended (the binding of FR-002/FR-007).
//   refuseSecret(texts)     { ok: true } | { ok: false, pattern_name } — the xprov secret filter (`filterOutput` of
//                           xprov-filter.cjs). The result carries the pattern NAME only, never the matched text.
//   sessionIdOf(flag, env)  { ok: true, value } | { ok: false, reason } — the asker session id of a question record (spec 042 FR-001..003):
//                           the first non-empty (not whitespace-only) of the flag, CLAUDE_CODE_SESSION_ID, CLAUDE_SESSION_ID, else `unknown`;
//                           the chosen value is refused when it looks like a secret (flag and env alike), else cleaned. The ONE place that
//                           knows the order: `owner ask` and `xprov consent oskar-ask` both call it.
//
// Pure: no I/O, no child process, no network, no module-global mutable state; inputs are never mutated.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const { filterOutput } = require('./xprov-filter.cjs');

const MAX_TEXT_CHARS = 300;
// Total characters scanned by refuseSecret; more fails closed (text_too_long).
const MAX_SCAN_CHARS = 100000;
const CLEAN_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/gu;
const REASON_TOO_LONG = 'text_too_long';
const REASON_FILTER_ERROR = 'filter_error';
const UNKNOWN_SESSION = 'unknown';
const REASON_SESSION_SECRET = 'session_secret';
// Order matters: the variable real sessions set comes first, the legacy name is the fallback.
const SESSION_ENV_NAMES = Object.freeze(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID']);

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** One display-safe string of at most 300 characters; never throws. */
function cleanText(v) {
  return clip(String(v == null ? '' : v).replace(CLEAN_RE, '?'), MAX_TEXT_CHARS);
}

/** sha256 hex over the cleaned question, the cleaned options (order kept) and the cleaned recommended (null when absent). */
function sha256Question(rec) {
  const r = rec !== null && typeof rec === 'object' ? rec : {};
  const options = Array.isArray(r.options) ? r.options.map(cleanText) : [];
  const recommended = r.recommended === null || r.recommended === undefined ? null : cleanText(r.recommended);
  return crypto.createHash('sha256').update(JSON.stringify([cleanText(r.question), options, recommended])).digest('hex');
}

/**
 * Scans the RAW texts (a secret beyond the 300-character clip still counts), and a second copy with control and format
 * characters removed (a zero-width character inside a key must not hide it). Fails closed on oversize input and on a
 * filter error.
 */
function refuseSecret(texts) {
  const list = (Array.isArray(texts) ? texts : [texts]).filter((x) => typeof x === 'string');
  const total = list.reduce((n, s) => n + s.length, 0);
  if (total > MAX_SCAN_CHARS) return { ok: false, pattern_name: REASON_TOO_LONG };
  let verdict;
  try {
    verdict = filterOutput([...list, ...list.map((s) => s.replace(CLEAN_RE, ''))]);
  } catch (_e) {
    return { ok: false, pattern_name: REASON_FILTER_ERROR };
  }
  if (verdict && verdict.hit === false) return { ok: true };
  return { ok: false, pattern_name: verdict && typeof verdict.pattern_name === 'string' ? verdict.pattern_name : REASON_FILTER_ERROR };
}

/** The session id for a question record; `flag` is the --session value (or undefined), `env` an environment object (read, never changed). */
function sessionIdOf(flag, env) {
  const e = env !== null && typeof env === 'object' ? env : {};
  const candidates = [flag, ...SESSION_ENV_NAMES.map((n) => e[n])];
  const raw = candidates.find((v) => typeof v === 'string' && v.trim() !== '');
  if (raw === undefined) return Object.freeze({ ok: true, value: UNKNOWN_SESSION });
  if (!refuseSecret([raw]).ok) return Object.freeze({ ok: false, reason: REASON_SESSION_SECRET });
  const clean = cleanText(raw);
  return Object.freeze({ ok: true, value: clean.trim() === '' ? UNKNOWN_SESSION : clean });
}

module.exports = { MAX_TEXT_CHARS, MAX_SCAN_CHARS, cleanText, sha256Question, refuseSecret, sessionIdOf };
