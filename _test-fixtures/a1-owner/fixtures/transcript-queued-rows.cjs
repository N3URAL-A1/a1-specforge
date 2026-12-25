'use strict';
// Entries of the queued form and of wrong origin placement, shared by the reader and the verify level of
// transcript-checks.cjs. Invented ids only; the key names follow the structure Claude Code stores.
const OSKAR = 'bridge:session_FIXTURE-OSKAR';
const OLD = 'bridge:session_FIXTURE-OLD';

const markerOf = (qid) => `[owner-answer:${qid}]`;
const originOf = (qid, over) => ({ kind: 'peer', from: OSKAR, name: 'n', body: markerOf(qid), fromMode: 'prompting', msg_id: 'msg_FIXTURE', ...(over || {}) });
const attachmentOf = (qid, over) => ({ type: 'queued_command', prompt: 'x', commandMode: 'prompt', origin: originOf(qid, over), isMeta: true });
const entryOf = (attachment, more) => ({ parentUuid: null, isSidechain: false, type: 'attachment', attachment, ...(more || {}) });
const queued = (qid, over) => entryOf(attachmentOf(qid, over));
const user = (qid, over, more) => ({ type: 'user', message: { role: 'user', content: 'x' }, origin: originOf(qid, over), ...(more || {}) });
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));

function originRows(qid) {
  const origin = (over) => queued(qid, over);
  const missing = (key) => entryOf({ ...attachmentOf(qid), origin: without(originOf(qid), key) });
  return [
    ['queued: other from', origin({ from: OLD })],
    ['queued: only the display name matches', origin({ from: OLD, name: OSKAR })],
    ['queued: other qid', origin({ body: markerOf('f'.repeat(32)) })],
    ['queued: no marker', origin({ body: 'decision recorded' })],
    ['queued: marker only in prompt', entryOf({ ...attachmentOf(qid, { body: 'decision recorded' }), prompt: markerOf(qid) })],
    ['queued: kind human', origin({ kind: 'human' })],
    ['queued: kind task-notification', origin({ kind: 'task-notification' })],
    ['queued: kind missing', missing('kind')],
    ['queued: origin an array', entryOf({ ...attachmentOf(qid), origin: [originOf(qid)] })],
  ];
}

/** [name, queued entry, user entry] with a from or a body that envelopeOf itself must reject. */
function badFieldRows(qid) {
  const cases = [
    ['from missing', 'from'], ['from empty', 'from', ''], ['from a number', 'from', 7], ['from a one-element array', 'from', [OSKAR]],
    ['body missing', 'body'], ['body a number', 'body', 7], ['body a one-element array', 'body', [markerOf(qid)]],
  ];
  return cases.map(([name, key, ...value]) => {
    const origin = value.length === 0 ? without(originOf(qid), key) : originOf(qid, { [key]: value[0] });
    return [name, entryOf({ ...attachmentOf(qid), origin }), { ...user(qid), origin }];
  });
}

/** A valid user entry whose `attachment` is null: still an answer. */
const userWithNullAttachment = (qid) => user(qid, {}, { attachment: null });

function placementRows(qid) {
  const att = attachmentOf(qid);
  const inContent = (content) => ({ type: 'user', message: { role: 'user', content } });
  return [
    ['queued: other attachment.type', entryOf({ ...att, type: 'file' })],
    ['queued: attachment.type missing', entryOf(without(att, 'type'))],
    ['queued: attachment an array', entryOf([att])],
    ['queued: attachment a string', entryOf(JSON.stringify(att))],
    ['queued: attachment null', entryOf(null)],
    ['queued: entry type system', entryOf(att, { type: 'system' })],
    ['queued: the origin in a queue-operation entry', entryOf(att, { type: 'queue-operation', operation: 'enqueue' })],
    ['attachment nested in a user entry', { type: 'user', message: { role: 'user', content: 'x', attachment: att } }],
    ['attachment on a user entry', { type: 'user', message: { role: 'user', content: 'x' }, attachment: att }],
    ['attachment nested in message.content', inContent([queued(qid)])],
    ['attachment nested in a tool result', inContent([{ type: 'tool_result', content: [queued(qid)] }])],
    ['queued: top-level origin without attachment.origin', entryOf(without(att, 'origin'), { origin: originOf(qid) })],
  ];
}

function bothOriginRows(qid) {
  const other = { from: OLD };
  const userBoth = (top, nested) => user(qid, top, { attachment: attachmentOf(qid, nested) });
  const queuedBoth = (top, nested) => entryOf(attachmentOf(qid, nested), { origin: originOf(qid, top) });
  const inText = JSON.stringify(queued(qid));
  return [
    ['queued: both origins, top matching, nested other', queuedBoth({}, other)],
    ['queued: both origins, nested matching, top other', queuedBoth(other, {})],
    ['queued: both origins, both matching', queuedBoth({}, {})],
    ['user: both origins, top matching, nested other', userBoth({}, other)],
    ['user: both origins, nested matching, top other', userBoth(other, {})],
    ['user: both origins, both matching', userBoth({}, {})],
    ['queued entry as JSON text inside a body', queued(qid, { from: OLD, body: `${inText} ${markerOf(qid)}` })],
    ['queued entry as JSON text inside a prompt', entryOf({ ...attachmentOf(qid, other), prompt: inText })],
  ];
}

const fieldRows = (qid) => badFieldRows(qid).flatMap(([name, q, u]) => [[`queued: ${name}`, q], [`user: ${name}`, u]]);

/** [name, entry] rows that are no answer for (OSKAR, qid). */
const refused = (qid) => [...originRows(qid), ...fieldRows(qid), ...placementRows(qid), ...bothOriginRows(qid)];

module.exports = { queued, refused, badFieldRows, userWithNullAttachment };
