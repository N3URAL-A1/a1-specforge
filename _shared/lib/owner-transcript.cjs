'use strict';

// ---------------------------------------------------------------------------
// owner-transcript — the reader behind `owner verify --transcript <path>` (spec 040 FR-012, FR-013, wave 5).
//
//   findAnswer(file, { from, qid }, opts?) -> { ok: true } | { ok: false, reason }
//     reason: bad_lookup | unreadable | too_large | malformed | no_envelope
//   envelopeOf(entry) -> { from, body } | null
//
// What a transcript carries (measured on real Claude Code transcripts, anonymised copies in
// _test-fixtures/a1-owner/fixtures/transcripts/): a message from another session is a TOP-LEVEL JSONL entry in one of
// two forms, each with a structured origin object `{ kind: "peer", from, name, body, ... }`:
//   - user form: `type: "user"`, the object is `origin`;
//   - queued form (the message arrived during a turn): `type: "attachment"`, `attachment.type: "queued_command"`, the
//     object is `attachment.origin`.
// The same message also appears as TEXT (`<cross-session-message from=... from-name=...>`) inside `message.content`,
// `attachment.prompt` and queue entries.
//
// Rules (gate G-1, record 2026-12-09-spec-040-g1-forge-test-from):
//   - Only the structured origin object of one of the two forms is an envelope; an entry that carries both `origin` and
//     `attachment.origin` is none. Text that merely looks like an envelope (in a body, in message.content, in
//     attachment.prompt, in a tool result, in a nested block) is never one. The harness masks
//     embedded envelope tags; this reader does not depend on that: it never looks into text for a tag.
//   - The only identity criterion is the origin's `from` (the sender socket path or bridge id) equal to the pinned id.
//     The display name (`origin.name`, `from-name` in the text form) is NEVER read (FR-013).
//   - The body must carry the marker `[owner-answer:<qid>]` (exact, closing bracket included).
//   - Never a regular expression over the raw file: the file is read in bounded chunks, split into lines on 0x0A, and
//     each newline-terminated line is parsed with JSON.parse. The file is a live, append-only session log. Guaranteed:
//       - every non-empty newline-terminated line is a JSON object, else the whole transcript is refused (`malformed`).
//         So a raw newline inside peer text cannot smuggle in an envelope: the fragment before it is a malformed line.
//       - exactly one unterminated final line (an entry mid-write) is skipped WITHOUT being parsed. It is never an
//         envelope; it can only hide one (the reader then says `no_envelope`; the caller reports peer_mismatch, which
//         _shared/owner-question-routing.md treats as terminal), and its content is not checked.
//       - a line over MAX_LINE_BYTES (the unterminated one included) or a file over MAX_BYTES is refused (`too_large`).
//       - a scan past SCAN_DEADLINE_MS of elapsed time (monotonic clock, checked between reads) is refused (`too_large`).
//         Accepted residual: a read blocked on a stalled file system is not interrupted, and the lines of the last chunk
//         are parsed after the last check (at most one of them up to MAX_LINE_BYTES, the rest within one chunk).
//       - the reader holds one chunk and at most one line up to MAX_LINE_BYTES (its pieces, their joined copy and the
//         parsed value), whatever the file size; an empty line allocates nothing.
//   - The caller (owner-verify) reports `too_large` as transcript_too_large and `malformed` as transcript_malformed; every
//     other refusal is `peer_mismatch`.
//   - The path must be a regular file opened without following a symlink (O_NOFOLLOW, O_NONBLOCK so a FIFO cannot hang
//     the check). No child process, no network.
// ---------------------------------------------------------------------------

const fs = require('fs');

const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
// The consent claim scans while it holds the owner-store lock (no heartbeat), which another process takes over after
// LOCK_STALE_MS = 15000 (xprov-audit.cjs). The scan must end well below that, whatever the file size or line shape.
const SCAN_DEADLINE_MS = 8000;
const NEWLINE = 0x0a;
const NS_PER_MS = 1000000n;
const QID_HEX_RE = /^[0-9a-f]{32}$/;
const F = fs.constants;

const fail = (reason) => ({ ok: false, reason });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The origin that the shape of an entry names, else null: `origin` of a `user` entry, or `attachment.origin` of an
 * `attachment` entry of type `queued_command`. An entry with a top-level AND a nested origin names none.
 */
function originOf(entry) {
  if (!isObject(entry)) return null;
  const att = isObject(entry.attachment) ? entry.attachment : {};
  if (entry.origin !== undefined && att.origin !== undefined) return null;
  if (entry.type === 'user') return entry.origin;
  if (entry.type !== 'attachment' || att.type !== 'queued_command') return null;
  return att.origin;
}

/** { from, body } of a peer entry with a structural origin, else null. The display name is not touched. */
function envelopeOf(entry) {
  const origin = originOf(entry);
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

/**
 * Calls onLine(Buffer) per non-empty newline-terminated line; returns { ok: true } or a refusal. A final unterminated line is
 * skipped. The Buffer may be a view into the read chunk: onLine must not keep it.
 */
function eachLine(fd, limits, onLine) {
  const { maxBytes, maxLineBytes, deadlineMs, now } = limits;
  const startedAt = now();
  const chunk = Buffer.alloc(CHUNK_BYTES);
  let pending = [];
  let pendingBytes = 0;
  let total = 0;
  for (;;) {
    let n;
    try { n = fs.readSync(fd, chunk, 0, CHUNK_BYTES, null); } catch (_e) { return fail('unreadable'); }
    if (n === 0) break;
    total += n;
    if (total > maxBytes || now() - startedAt > deadlineMs) return fail('too_large');
    let start = 0;
    for (let i = 0; i < n; i++) {
      if (chunk[i] !== NEWLINE) continue;
      pendingBytes += i - start;
      if (pendingBytes > maxLineBytes) return fail('too_large');
      const from = start;
      start = i + 1;
      if (i === from && pending.length === 0) continue;   // empty line: nothing to build
      const piece = chunk.subarray(from, i);
      const line = pending.length === 0 ? piece : Buffer.concat([...pending, piece]);
      pending = []; pendingBytes = 0;
      const r = onLine(line);
      if (r) return r;
    }
    pendingBytes += n - start;
    if (pendingBytes > maxLineBytes) return fail('too_large');
    if (start < n) pending.push(Buffer.from(chunk.subarray(start, n)));
  }
  return { ok: true };   // an unterminated tail left in `pending` is dropped unparsed
}

/** Milliseconds on a monotonic clock: a step of the system clock cannot stretch or cancel the deadline. */
const monotonicMs = () => Number(process.hrtime.bigint() / NS_PER_MS);

/** The scan bounds; opts (tests only) may override each: maxBytes, maxLineBytes, deadlineMs, now (a clock in ms). */
function limitsOf(opts) {
  const o = isObject(opts) ? opts : {};
  return {
    maxBytes: Number.isInteger(o.maxBytes) ? o.maxBytes : MAX_BYTES,
    maxLineBytes: Number.isInteger(o.maxLineBytes) ? o.maxLineBytes : MAX_LINE_BYTES,
    deadlineMs: Number.isInteger(o.deadlineMs) ? o.deadlineMs : SCAN_DEADLINE_MS,
    now: typeof o.now === 'function' ? o.now : monotonicMs,
  };
}

/**
 * ok only when some top-level entry is a structural peer envelope with `from === want.from` whose body holds
 * `[owner-answer:<qid>]` AND every newline-terminated line of the file is a JSON object. opts: see limitsOf.
 */
function findAnswer(file, want, opts) {
  if (typeof file !== 'string' || file === '') return fail('unreadable');
  if (!isObject(want) || typeof want.from !== 'string' || want.from === '' || typeof want.qid !== 'string' || !QID_HEX_RE.test(want.qid)) return fail('bad_lookup');
  const limits = limitsOf(opts);
  const opened = openRegular(file);
  if (!opened.ok) return opened;
  if (opened.size > limits.maxBytes) { fs.closeSync(opened.fd); return fail('too_large'); }
  const marker = markerOf(want.qid);
  let found = false;
  try {
    const r = eachLine(opened.fd, limits, (line) => {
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

module.exports = { MAX_BYTES, MAX_LINE_BYTES, SCAN_DEADLINE_MS, envelopeOf, findAnswer };
