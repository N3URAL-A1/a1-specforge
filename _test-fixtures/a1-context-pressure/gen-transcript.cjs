'use strict';
// Synthetic transcript generator for the context-pressure measurement checks (spec 056, Wave 3).
//
//   const { writeTranscript, rec } = require('./gen-transcript.cjs');
//   writeTranscript(file, [ { padTo: 1000 }, { rec: rec.assistant({ id: 'm1', input: 5 }) }, { padTo: 4096 } ]);
//
// Synthetic data only, never a copy of a real transcript. Output goes to the file path given (the caller passes a path
// below its own scratch dir) in 1 MiB writeSync blocks, so a 100 MB file never sits in memory.
//
// Parts (processed in order, offsets are bytes from the file start):
//   { rec: <object> }            one JSON line
//   { raw: <string> }            the text as a line; with noNewline: true no LF is added (truncated last line)
//   { padTo: <offset> }          filler lines until the file is exactly <offset> bytes long (throws when impossible)
//   { hugeLine: <bytes>, prefix?, suffix? }  one JSON line of exactly <bytes> bytes holding a long string

const fs = require('fs');

const BLOCK_BYTES = 1024 * 1024;
const FILLER_MAX = 8192;
const FILLER_HEAD = '{"type":"user","message":{"role":"user","content":"';
const FILLER_TAIL = '"}}\n';
const FILLER_MIN = FILLER_HEAD.length + FILLER_TAIL.length;
const LF = 10;
const FILL_CHAR = 120; // "x"

function usageOf(spec) {
  const u = {};
  if (spec.input !== undefined) u.input_tokens = spec.input;
  if (spec.cacheCreate !== undefined) u.cache_creation_input_tokens = spec.cacheCreate;
  if (spec.cacheRead !== undefined) u.cache_read_input_tokens = spec.cacheRead;
  u.output_tokens = spec.output === undefined ? 7 : spec.output;
  return u;
}

// Record builders, one per kind of transcript line.
const rec = {
  user: (text) => ({ type: 'user', isSidechain: false, message: { role: 'user', content: String(text === undefined ? 'hello' : text) } }),
  assistant: (spec) => ({
    type: 'assistant',
    isSidechain: spec.sidechain === true,
    message: {
      id: spec.id === undefined ? 'msg_' + Math.random().toString(16).slice(2, 10) : spec.id,
      role: 'assistant',
      model: spec.model === undefined ? 'synthetic-model' : spec.model,
      content: [{ type: 'text', text: spec.text === undefined ? 'ok' : spec.text }],
      usage: spec.usage === undefined ? usageOf(spec) : spec.usage,
    },
  }),
  toolUse: (input) => ({ type: 'assistant', isSidechain: false, message: { id: 'tu', role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input }] } }),
  toolResult: (text) => ({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: String(text) }] } }),
  compactBoundary: () => ({ type: 'system', subtype: 'compact_boundary', isSidechain: false, content: 'Conversation compacted' }),
};

function makeSink(fd) {
  const state = { buf: Buffer.alloc(BLOCK_BYTES), used: 0, total: 0 };
  function flush() {
    let off = 0;
    while (off < state.used) off += fs.writeSync(fd, state.buf, off, state.used - off);
    state.used = 0;
  }
  function put(chunk) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    let off = 0;
    while (off < b.length) {
      const n = Math.min(b.length - off, BLOCK_BYTES - state.used);
      b.copy(state.buf, state.used, off, off + n);
      state.used += n;
      off += n;
      if (state.used === BLOCK_BYTES) flush();
    }
    state.total += b.length;
  }
  return { put, flush, offset: () => state.total };
}

function fillerLine(len) {
  const body = Buffer.alloc(len - FILLER_MIN, FILL_CHAR).toString('latin1');
  return FILLER_HEAD + body + FILLER_TAIL;
}

function padTo(sink, target) {
  let rest = target - sink.offset();
  if (rest < 0 || (rest > 0 && rest < FILLER_MIN)) throw new Error('padTo ' + target + ' impossible from offset ' + sink.offset());
  const full = fillerLine(FILLER_MAX);
  while (rest > 0) {
    let n = rest;
    if (rest > FILLER_MAX + FILLER_MIN) n = FILLER_MAX;
    else if (rest > FILLER_MAX) n = rest - FILLER_MIN;
    sink.put(n === FILLER_MAX ? full : fillerLine(n));
    rest -= n;
  }
}

function hugeLine(sink, part) {
  const head = '{"type":"user","message":{"content":"' + (part.prefix || '');
  const tail = (part.suffix || '') + '"}}\n';
  const fill = part.hugeLine - head.length - tail.length;
  if (fill < 0) throw new Error('hugeLine too small');
  sink.put(head);
  const block = Buffer.alloc(BLOCK_BYTES, FILL_CHAR);
  let left = fill;
  while (left > 0) {
    const n = Math.min(left, BLOCK_BYTES);
    sink.put(n === BLOCK_BYTES ? block : block.subarray(0, n));
    left -= n;
  }
  sink.put(tail);
}

function applyPart(sink, part) {
  if (part.rec !== undefined) sink.put(JSON.stringify(part.rec) + '\n');
  else if (part.raw !== undefined) sink.put(part.raw + (part.noNewline ? '' : '\n'));
  else if (part.padTo !== undefined) padTo(sink, part.padTo);
  else if (part.hugeLine !== undefined) hugeLine(sink, part);
  else throw new Error('unknown transcript part');
}

// writeTranscript(file, parts) -> { bytes, ms }; writes with mode 0600, never follows an existing link.
function writeTranscript(file, parts) {
  const t0 = Date.now();
  const O = fs.constants;
  const fd = fs.openSync(file, O.O_WRONLY | O.O_CREAT | O.O_EXCL | O.O_NOFOLLOW, 0o600);
  const sink = makeSink(fd);
  try {
    for (const part of parts) applyPart(sink, part);
    sink.flush();
  } finally {
    fs.closeSync(fd);
  }
  return { bytes: sink.offset(), ms: Date.now() - t0 };
}

module.exports = { writeTranscript, rec, FILLER_MIN, FILLER_MAX, BLOCK_BYTES, LF };
