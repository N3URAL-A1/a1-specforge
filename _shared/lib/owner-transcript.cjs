'use strict';

// ---------------------------------------------------------------------------
// owner-transcript — the reader behind `owner verify --transcript <path>` (spec 040 FR-012, FR-013, wave 5).
//
//   findAnswer(file, { from, qid }, opts?) -> { ok: true } | { ok: false, reason }
//     reason: bad_lookup | unreadable | too_large | malformed | no_envelope
//   envelopeOf(entry) -> { from, body } | null
//
// What a transcript carries (measured 2026-12-09 on real Claude Code transcripts, anonymised copies in
// _test-fixtures/a1-owner/fixtures/transcripts/): a message from another session is a TOP-LEVEL JSONL entry with
// `type: "user"` and a structured `origin` object `{ kind: "peer", from, name, body, ... }`. The same message also appears
// as TEXT (`<cross-session-message from=... from-name=...>`) inside `message.content` and inside queue entries.
//
// Rules (gate G-1, record 2026-12-09-spec-040-g1-forge-test-from):
//   - Only the structured top-level `origin` of a top-level `user` entry is an envelope. Text that merely looks like an
//     envelope (in a body, in message.content, in a tool result, in a nested block) is never one. The harness masks
//     embedded envelope tags; this reader does not depend on that: it never looks into text for a tag.
//   - The only identity criterion is `origin.from` (the sender socket path or bridge id) equal to the pinned id.
//     The display name (`origin.name`, `from-name` in the text form) is NEVER read (FR-013).
//   - The body must carry the marker `[owner-answer:<qid>]` (exact, closing bracket included).
//   - Never a regular expression over the raw file: the file is read in bounded chunks, split into lines on 0x0A, and
//     each newline-terminated line is parsed with JSON.parse. The file is a live, append-only session log. Guaranteed:
//       - every non-empty newline-terminated line is a JSON object, else the whole transcript is refused (`malformed`).
//         So a raw newline inside peer text cannot smuggle in an envelope: the fragment before it is a malformed line.
//       - exactly one unterminated final line (an entry mid-write) is skipped WITHOUT being parsed. It is never an
//         envelope; it can only hide one (`no_envelope`, retry), and its content is not checked.
//       - a line over MAX_LINE_BYTES (the unterminated one included) or a file over MAX_BYTES is refused (`too_large`).
//         MAX_BYTES is a sanity bound on scan time, not a memory bound (memory is bounded by the line cap and chunks).
//   - The caller (owner-verify) reports `too_large` as transcript_too_large and `malformed` as transcript_malformed; every
//     other refusal is `peer_mismatch`.
//   - The path must be a regular file opened without following a symlink (O_NOFOLLOW, O_NONBLOCK so a FIFO cannot hang
//     the check). No child process, no network.
// ---------------------------------------------------------------------------

const fs = require('fs');

const MAX_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;
const QID_HEX_RE = /^[0-9a-f]{32}$/;
const F = fs.constants;

const fail = (reason) => ({ ok: false, reason });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** { from, body } of a top-level peer entry with a structural origin, else null. The display name is not touched. */
function envelopeOf(entry) {
  if (!isObject(entry) || entry.type !== 'user') return null;
  const origin = entry.origin;
  if (!isObject(origin) || origin.kind !== 'peer') return null;
  if (typeof origin.from !== 'string' || origin.from === '' || typeof origin.body !== 'string') return null;
  return { from: origin.from, body: origin.body };
}

const markerOf = (qid) => `[owner-answer:${qid}]`;

function openRegular(file) {
  let fd;
  try {
    fd = fs.openSync(file, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK);
  } catch (_e) { return fail('unreadable'); }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) { fs.closeSync(fd); return fail('unreadable'); }
    return { ok: true, fd, size: st.size };
  } catch (_e) { try { fs.closeSync(fd); } catch (_c) { /* closed */ } return fail('unreadable'); }
}

/** Calls onLine(Buffer) per newline-terminated line; returns { ok: true } or a refusal. A final unterminated line is skipped. */
function eachLine(fd, maxBytes, maxLineBytes, onLine) {
  const chunk = Buffer.alloc(CHUNK_BYTES);
  let pending = [];
  let pendingBytes = 0;
  let total = 0;
  for (;;) {
    let n;
    try { n = fs.readSync(fd, chunk, 0, CHUNK_BYTES, null); } catch (_e) { return fail('unreadable'); }
    if (n === 0) break;
    total += n;
    if (total > maxBytes) return fail('too_large');
    let start = 0;
    for (let i = 0; i < n; i++) {
      if (chunk[i] !== NEWLINE) continue;
      pendingBytes += i - start;
      if (pendingBytes > maxLineBytes) return fail('too_large');
      const line = Buffer.concat([...pending, Buffer.from(chunk.subarray(start, i))]);
      pending = []; pendingBytes = 0; start = i + 1;
      const r = onLine(line);
      if (r) return r;
    }
    pendingBytes += n - start;
    if (pendingBytes > maxLineBytes) return fail('too_large');
    if (start < n) pending.push(Buffer.from(chunk.subarray(start, n)));
  }
  return { ok: true };
}

/**
 * ok only when some top-level entry is a structural peer envelope with `origin.from === from` whose body holds
 * `[owner-answer:<qid>]` AND every newline-terminated line of the file is a JSON object. opts: { maxBytes, maxLineBytes } (tests).
 */
function findAnswer(file, want, opts) {
  if (typeof file !== 'string' || file === '') return fail('unreadable');
  if (!isObject(want) || typeof want.from !== 'string' || want.from === '' || typeof want.qid !== 'string' || !QID_HEX_RE.test(want.qid)) return fail('bad_lookup');
  const o = isObject(opts) ? opts : {};
  const maxBytes = Number.isInteger(o.maxBytes) ? o.maxBytes : MAX_BYTES;
  const maxLineBytes = Number.isInteger(o.maxLineBytes) ? o.maxLineBytes : MAX_LINE_BYTES;
  const opened = openRegular(file);
  if (!opened.ok) return opened;
  if (opened.size > maxBytes) { fs.closeSync(opened.fd); return fail('too_large'); }
  const marker = markerOf(want.qid);
  let found = false;
  try {
    const r = eachLine(opened.fd, maxBytes, maxLineBytes, (line) => {
      if (line.length === 0) return null;
      let entry;
      try { entry = JSON.parse(line.toString('utf8')); } catch (_e) { return fail('malformed'); }
      if (!isObject(entry)) return fail('malformed');
      const env = envelopeOf(entry);
      if (env !== null && env.from === want.from && env.body.includes(marker)) found = true;
      return null;
    });
    if (!r.ok) return r;
  } finally {
    try { fs.closeSync(opened.fd); } catch (_e) { /* closed */ }
  }
  return found ? { ok: true } : fail('no_envelope');
}

module.exports = { MAX_BYTES, MAX_LINE_BYTES, envelopeOf, findAnswer };
