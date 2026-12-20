'use strict';

// Pure core of `product merge-regen` (spec 059 FR-017/FR-018): the field-level three-way merge of the generated docs/product sources
// (ROADMAP.md frontmatter and body, features/<id>/feature.md) and the changelog window with its rotation. No I/O, no clock, no mutation of
// the arguments; every function returns new values. A real conflict (the same field of the same id changed differently on both sides) is
// reported in `conflicts` and never resolved by taking a side.

const { CHANGELOG_ROTATION_LIMIT } = require('./product-txn.cjs');

const ENTRY_RE = /^- \*\*\d{4}-\d{2}-\d{2}\*\* —/;
const HEADING_RE = /^## Changelog[ \t]*$/m;
const NEXT_HEADING_RE = /^## /m;
const ENTRY_DATE_START = 4;
const ENTRY_DATE_END = 14;
const ID_LIST_KEYS = ['milestones', 'features'];
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ARCHIVE_HEADER = '# Changelog Archive\n\nRotated entries beyond the 100-entry ROADMAP.md Changelog window (append-only, oldest first).\n\n';

function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/** Three-way pick: { v } with the side that changed, or null when both changed differently. */
function threeWay(o, b, h) {
  if (same(b, h)) return { v: b };
  if (same(o, b)) return { v: h };
  if (same(o, h)) return { v: b };
  return null;
}

function mergeFields(id, o, b, h, conflicts) {
  const out = {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(h)])].filter((k) => !BLOCKED_KEYS.has(k));
  for (const k of keys) {
    const r = threeWay(o[k], b[k], h[k]);
    if (r === null) conflicts.push({ id, field: k });
    else if (r.v !== undefined) out[k] = r.v;
  }
  return out;
}

function mergeEntry(id, o, b, h, conflicts) {
  if (o !== undefined && (b === undefined || h === undefined)) {
    const survivor = b === undefined ? h : b;
    if (!same(survivor, o)) conflicts.push({ id, field: '(entry)' });
    return same(survivor, o) ? undefined : survivor;
  }
  return mergeFields(id, o || {}, b || {}, h || {}, conflicts);
}

function byId(list) { return new Map(list.map((e) => [e.id, e])); }

/** Merge two lists of objects keyed by `id`: base order first, then the ids only the head has (head order). */
function mergeEntryList(o, b, h, conflicts) {
  const om = byId(o);
  const bm = byId(b);
  const hm = byId(h);
  const order = [...b.map((e) => e.id), ...h.map((e) => e.id).filter((id) => !bm.has(id))];
  const out = [];
  for (const id of order) {
    const r = mergeEntry(id, om.get(id), bm.get(id), hm.get(id), conflicts);
    if (r !== undefined) out.push(r);
  }
  return out;
}

/** Ids that occur more than once in a list of objects (a schema failure of the source). */
function duplicateIds(list) {
  const seen = new Set();
  const dup = new Set();
  for (const e of list) { if (seen.has(e.id)) dup.add(e.id); seen.add(e.id); }
  return [...dup];
}

function mergeTopKey(k, o, b, h, conflicts) {
  if (ID_LIST_KEYS.includes(k) && Array.isArray(b[k]) && Array.isArray(h[k])) {
    return { v: mergeEntryList(Array.isArray(o[k]) ? o[k] : [], b[k], h[k], conflicts) };
  }
  if (k === 'updated' && typeof b[k] === 'string' && typeof h[k] === 'string') return { v: b[k] >= h[k] ? b[k] : h[k] };
  const r = threeWay(o[k], b[k], h[k]);
  if (r === null) conflicts.push({ id: 'ROADMAP.md', field: k });
  return r;
}

/** Three-way merge of the ROADMAP.md frontmatter: arrays of milestones and features by id, `updated` = the later date, rest per key. */
function mergeRoadmapFm(o, b, h, conflicts) {
  const out = {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(h)])].filter((k) => !BLOCKED_KEYS.has(k));
  for (const k of keys) {
    const r = mergeTopKey(k, o, b, h, conflicts);
    if (r !== null && r.v !== undefined) out[k] = r.v;
  }
  return out;
}

/** Three-way merge of one feature.md frontmatter (id is the file's own id). */
function mergeFeatureFm(id, o, b, h, conflicts) { return mergeFields(id, o, b, h, conflicts); }

/** The Changelog section of a ROADMAP.md body, cut by the rule of product-txn appendChangelogEntry; { has: false } without the heading. */
function splitChangelog(body) {
  const m = HEADING_RE.exec(body);
  if (!m) return { has: false, body };
  const start = m.index + m[0].length;
  const nh = NEXT_HEADING_RE.exec(body.slice(start));
  const end = nh ? start + nh.index : body.length;
  const section = body.slice(start, end);
  const lines = section.split('\n');
  const entries = lines.filter((l) => ENTRY_RE.test(l));
  const first = lines.findIndex((l) => ENTRY_RE.test(l));
  const stray = first === -1 ? null : lines.slice(first).find((l) => l.trim() !== '' && !ENTRY_RE.test(l)) || null;
  const cut = entries.length === 0 ? 0 : section.indexOf(entries[0]);
  const intro = section.slice(0, cut).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  return { has: true, before: body.slice(0, start), section, intro, entries, stray, after: body.slice(end) };
}

function entryDate(line) { return line.slice(ENTRY_DATE_START, ENTRY_DATE_END); }

/** Stable by date: lines of one date keep their order (the order the PR wrote them in, which is the order of the serial application). */
function compareEntries(x, y) {
  const dx = entryDate(x);
  const dy = entryDate(y);
  if (dx === dy) return 0;
  return dx < dy ? -1 : 1;
}

/** `a` minus `b` as multisets: each element of `b` cancels one equal element of `a` (the first); the rest of `a` in its order. */
function multisetDiff(a, b) {
  const left = new Map();
  for (const l of b) left.set(l, (left.get(l) || 0) + 1);
  return a.filter((l) => {
    const n = left.get(l) || 0;
    if (n > 0) left.set(l, n - 1);
    return n === 0;
  });
}

/**
 * The changelog window of the merge: the base window keeps its order; the lines the head side added (count-based: the head's lines minus the
 * old base's lines, so a line written by both PRs stays twice, as the serial CLI writes it) are ordered by date (equal dates keep the head's
 * own order) and inserted after the last base line whose date is not later than their own. Spec FR-017 names the key (date, id, text); a
 * re-sort by id and text would reorder the lines one PR wrote on one day ("002-beta -> started", then its note) and could not equal the
 * serial application of the CLI (SC-003).
 */
function unionWindow(oldAll, baseWindow, headAll) {
  const adds = multisetDiff(headAll, oldAll).sort(compareEntries);
  const out = [...baseWindow];
  for (const line of adds) {
    let at = 0;
    out.forEach((l, i) => { if (entryDate(l) <= entryDate(line)) at = i + 1; });
    out.splice(at, 0, line);
  }
  return out;
}

/** Rotation by the CLI rule: more than the limit leaves the oldest (front) entries as `overflow`, in order. */
function rotate(entries, limit) {
  const max = limit === undefined ? CHANGELOG_ROTATION_LIMIT : limit;
  const over = Math.max(0, entries.length - max);
  return { kept: entries.slice(over), overflow: entries.slice(0, over) };
}

/** The archive file text after appending `overflow` (CLI bytes: header when the file is new, a newline fix, the lines, a final newline). */
function appendArchive(existing, overflow) {
  if (overflow.length === 0) return existing;
  const text = existing === null ? ARCHIVE_HEADER : existing;
  return `${text}${text.endsWith('\n') ? '' : '\n'}${overflow.join('\n')}\n`;
}

/** The archive text split into the part before its first entry line and the entry lines; stray = a non-entry line below the first entry. */
function splitArchive(text) {
  if (text === null) return { prefix: null, entries: [], stray: null };
  const lines = text.split('\n');
  const first = lines.findIndex((l) => ENTRY_RE.test(l));
  const cut = first === -1 ? lines.length : first;
  const stray = first === -1 ? null : lines.slice(first).find((l) => l.trim() !== '' && !ENTRY_RE.test(l)) || null;
  return { prefix: lines.slice(0, cut).join('\n') + (cut > 0 ? '\n' : ''), entries: lines.filter((l) => ENTRY_RE.test(l)), stray };
}

/** The ROADMAP.md bytes the CLI writes for a frontmatter string and a body. */
function renderRoadmap(fmText, body) {
  return `---\n${fmText}\n---\n${body.startsWith('\n') ? '' : '\n'}${body}`;
}

/** The body with the changelog section rebuilt exactly as the CLI rebuilds it (blank line, intro, entries, blank line). */
function rebuildSection(parts, intro, entries) {
  return `${parts.before}\n\n${intro ? `${intro}\n\n` : ''}${entries.join('\n')}\n\n${parts.after}`;
}

module.exports = {
  ARCHIVE_HEADER, ENTRY_RE, threeWay, mergeRoadmapFm, mergeFeatureFm, mergeEntryList, duplicateIds,
  splitChangelog, splitArchive, unionWindow, multisetDiff, rotate, appendArchive, renderRoadmap, rebuildSection,
};
