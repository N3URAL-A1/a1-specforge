'use strict';

// ---------------------------------------------------------------------------
// owner-show-format — pure formatter of `owner show` (spec 042 FR-005..FR-007, threats T19, T20). It never reads the filesystem and
// never mutates its input.
//
//   format(view, opts) -> { ok: true, text } | { ok: false, reason: 'bad_view' }
//     view = { record, state }   record: the stored question record, state: the derived state (open, answered, expired, withdrawn, used)
//     opts = { json: boolean }
//
// Default form: one line per field, `key=value`, fixed key order
//   qid class repo created expires state question option.1= option.2= ... recommended session_id
//   and for class consent-request: phase gate doc spec_size target_sha256 question_hash
// A value is one line: backslash, control, format and line-separator characters are escaped (`\\`, `\n`, `\r`, `\t`, `\xNN`, `\uNNNN`,
// `\u{N}`), never emitted raw, so question text cannot start a second line or a fake key. Every value is clipped to 300 characters.
// `repo` and `doc` are shown as their final path component (`doc` null is `none`), both hashes as their first 12 hex characters.
// `recommended` null prints as an empty value (`--json`: null). `vault_root`, `origin_sha256`, the binding repo, document text, and
// anything of an answer record are never printed: only the keys listed above exist in the output.
//
// `--json`: one JSON.stringify object (same keys, `options` an array, consent binding an object, `doc`/`spec_size` as `none` when absent)
// plus one newline; raw 0x7f-0x9f, U+2028/2029 and format characters inside it are written as \uNNNN escapes.
// ---------------------------------------------------------------------------

const path = require('path');
const { MAX_TEXT_CHARS } = require('./owner-text.cjs');
const { CONSENT_CLASS } = require('./owner-consent-class.cjs');

const HASH_CHARS = 12;
const NONE = 'none';
const ELLIPSIS = '…';
const BASE_KEYS = Object.freeze(['qid', 'class', 'repo', 'created', 'expires', 'state', 'question', 'options', 'recommended', 'session_id']);
const BINDING_KEYS = Object.freeze(['phase', 'gate', 'doc', 'spec_size', 'target_sha256', 'question_hash']);
const TEXT_ESCAPE_RE = /[\u0000-\u001f\\\u007f-\u009f\u2028\u2029\p{Cf}]/gu;
const JSON_RAW_RE = /[\u007f-\u009f\u2028\u2029\p{Cf}]/gu;
const NAMED_ESCAPES = Object.freeze({ '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' });
const HEX2_MAX = 0xff;
const BMP_MAX = 0xffff;

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hex = (n, width) => n.toString(16).padStart(width, '0');

function escapeChar(c) {
  if (NAMED_ESCAPES[c] !== undefined) return NAMED_ESCAPES[c];
  const cp = c.codePointAt(0);
  if (cp <= HEX2_MAX) return `\\x${hex(cp, 2)}`;
  return cp <= BMP_MAX ? `\\u${hex(cp, 4)}` : `\\u{${hex(cp, 1)}}`;
}

const escapeText = (s) => s.replace(TEXT_ESCAPE_RE, escapeChar);

function clip(v) {
  const points = [...String(v === null || v === undefined ? '' : v)];
  return points.length > MAX_TEXT_CHARS ? `${points.slice(0, MAX_TEXT_CHARS - 1).join('')}${ELLIPSIS}` : points.join('');
}

const baseName = (v) => path.posix.basename(String(v));
const shortHash = (v) => String(v).slice(0, HASH_CHARS);

const hashOf = (v) => (v === null || v === undefined ? NONE : clip(shortHash(v)));

/** The binding in short form: no vault_root, no origin_sha256, no binding repo, no document text. */
function bindingOf(binding) {
  const b = isPlain(binding) ? binding : {};
  return {
    phase: clip(b.phase),
    gate: clip(b.gate),
    doc: b.doc === null || b.doc === undefined ? NONE : clip(baseName(b.doc)),
    spec_size: b.spec_size === null || b.spec_size === undefined ? NONE : clip(b.spec_size),
    target_sha256: hashOf(b.target_sha256),
    question_hash: hashOf(b.question_hash),
  };
}

/** The display model (new object, clipped strings, short forms); a consent-request question adds `binding`. */
function modelOf(view) {
  const r = view.record;
  const base = {
    qid: clip(r.qid), class: clip(r.class), repo: clip(baseName(r.repo)), created: clip(r.created), expires: clip(r.expires),
    state: clip(view.state), question: clip(r.question), options: r.options.map(clip),
    recommended: r.recommended === null || r.recommended === undefined ? null : clip(r.recommended), session_id: clip(r.session_id),
  };
  return r.class === CONSENT_CLASS ? { ...base, binding: bindingOf(r.binding) } : base;
}

function textLines(model) {
  const lines = [];
  for (const key of BASE_KEYS) {
    if (key === 'options') model.options.forEach((o, i) => lines.push(`option.${i + 1}=${escapeText(o)}`));
    else lines.push(`${key}=${model[key] === null ? '' : escapeText(model[key])}`);
  }
  if (model.binding) for (const key of BINDING_KEYS) lines.push(`${key}=${escapeText(model.binding[key])}`);
  return lines;
}

const jsonText = (model) => JSON.stringify(model).replace(JSON_RAW_RE, (c) => c.split('').map((u) => `\\u${hex(u.charCodeAt(0), 4)}`).join(''));

function format(view, opts) {
  const ok = isPlain(view) && isPlain(view.record) && typeof view.state === 'string' && Array.isArray(view.record.options);
  if (!ok) return Object.freeze({ ok: false, reason: 'bad_view' });
  const model = modelOf(view);
  const body = isPlain(opts) && opts.json === true ? jsonText(model) : textLines(model).join('\n');
  return Object.freeze({ ok: true, text: `${body}\n` });
}

module.exports = { format, BASE_KEYS, BINDING_KEYS };
