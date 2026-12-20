'use strict';

// `product merge-regen --old-base <sha> --base <sha> --head <sha> [--write | --check] [--project <dir>]` (spec 059 FR-017..FR-019, roadmap 066).
// A deterministic structured 3-way merge of the generated docs/product files after a rebase over a generated-file conflict: the three
// refs are read from git objects, the sources (ROADMAP.md, features/<id>/feature.md, the changelog window) are merged field by field
// (product-merge-core.cjs), index.json and NEXT.md come from regenerateDerived, overflow rotates into CHANGELOG-archive.md by the CLI rule.
//   no flag  prints the file list with sha256 and writes nothing;  --write  writes the files that differ (one all-or-nothing transaction);
//   --check  writes nothing: exit 0 when the worktree's generated files equal the merge, exit 1 listing the differing paths.
//   exit 0 ok / 1 conflict (the same field of the same id changed differently), schema (a source fails the product schema), modules_in_use,
//   unsupported_removal, differs / 2 usage, ref_unreadable, ref_not_ancestor (the old base must be the single merge base of base and head),
//   project_not_toplevel, path_outside_set, write_failed, write_failed_partial (the rollback itself failed), internal_error. A refusal writes NOTHING.
// stdout is one JSON line of enums, ids and field names (ids and fields are shape-checked before they are printed), never file content.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { parseFlags, parseNestedFrontmatter, serializeNestedFrontmatter } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { acquireReservationsLock, releaseReservationsLock, writeAllOrNothing } = require('./locks.cjs');
const rmGuard = require('./rm-guard.cjs');
const { PRODUCT_ROADMAP_KEY_ORDER, PRODUCT_FEATURE_KEY_ORDER } = require('./product-schema.cjs');
const { regenerateDerived } = require('./product-derived.cjs');
const { derivedWrites } = require('./product-txn.cjs');
const mods = require('./product-modules.cjs');
const { validateRoadmapFm } = require('./product-validate.cjs');
const core = require('./product-merge-core.cjs');
const { Stop, SHA_RE, inGeneratedSet, readSnapshot, assertAncestor, assertMergeBase, assertToplevel } = require('./product-merge-snapshot.cjs');

const KNOWN_FLAGS = { 'old-base': 'string', base: 'string', head: 'string', project: 'string', write: 'bool', check: 'bool' };
const MAX_ARG_LENGTH = 4096;
const SCRATCH_PREFIX = 'a1-regen-';
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SAFE_NAME_RE = /^[A-Za-z0-9._()-]{1,100}$/;
const NEXT_UPDATED_RE = /^updated: \d{4}-\d{2}-\d{2}$/gm;
const FIELD_RE = /^([A-Za-z0-9_.[\]]{1,100}):/;
const PARTIAL_MARK = 'PARTIAL ROLLBACK'; // the words writeAllOrNothing puts into its message when a revert failed (locks.cjs)
const SAFE_CODE_RE = /^[A-Z0-9_]{1,40}$/;
const EXIT_OK = 0;
const EXIT_NO = 1;
const EXIT_UNVERIFIABLE = 2;

function parseArgs(args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  const names = Object.keys(KNOWN_FLAGS);
  const dup = names.some((n) => args.filter((a) => a === `--${n}` || a.startsWith(`--${n}=`)).length > 1);
  const bad = flags._.length > 0 || dup || (flags.write && flags.check)
    || ['old-base', 'base', 'head'].some((k) => typeof flags[k] !== 'string' || !SHA_RE.test(flags[k]))
    || ('project' in flags && (typeof flags.project !== 'string' || flags.project === '' || flags.project.length > MAX_ARG_LENGTH || flags.project.includes('\0')));
  if (bad) throw new Stop(2, 'usage');
  return { old: flags['old-base'], base: flags.base, head: flags.head, project: path.resolve(process.cwd(), flags.project || '.'), mode: flags.write ? 'write' : flags.check ? 'check' : 'plan' };
}

function parseDoc(text, what) {
  try { return parseNestedFrontmatter(text); } catch (e) { throw new Stop(1, 'schema', { reason: `${what}_unparsable` }); }
}

/** The field name a validator message starts with ("features[0].status: must be ..."); never the rest, which carries the PR's values. */
function fieldOf(message) {
  const m = FIELD_RE.exec(String(message));
  return m === null ? 'unknown' : m[1];
}

function checkRoadmap(fm, reason) {
  const v = validateRoadmapFm(fm);
  if (!v.valid) throw new Stop(1, 'schema', { reason, detail: fieldOf(v.errors[0]) });
  for (const k of ['milestones', 'features']) {
    if (core.duplicateIds(fm[k]).length > 0) throw new Stop(1, 'schema', { reason: 'duplicate_id' });
  }
}

/** The archive text of one side and its entries; a stray line below the first entry is a schema failure like in the CLI. */
function archiveOf(text) {
  const a = core.splitArchive(text);
  if (a.stray !== null) throw new Stop(1, 'schema', { reason: 'archive_stray' });
  return a;
}

function mergeBody(docs, archives, conflicts) {
  const [o, b, h] = docs.map((d) => core.splitChangelog(d.body));
  if ([o, b, h].some((s) => s.has && s.stray !== null)) throw new Stop(1, 'schema', { reason: 'changelog_stray' });
  if (!o.has && !b.has && !h.has) {
    const r = core.threeWay(o.body, b.body, h.body);
    if (r === null) conflicts.push({ id: 'ROADMAP.md', field: 'body' });
    return { body: r === null ? b.body : r.v, overflow: [] };
  }
  if (!(o.has && b.has && h.has)) { conflicts.push({ id: 'ROADMAP.md', field: 'body.changelog' }); return { body: b.body, overflow: [] }; }
  const pick = (field, ov, bv, hv) => { const r = core.threeWay(ov, bv, hv); if (r === null) conflicts.push({ id: 'ROADMAP.md', field: `body.${field}` }); return r === null ? bv : r.v; };
  const parts = { before: pick('before', o.before, b.before, h.before), after: pick('after', o.after, b.after, h.after) };
  const intro = pick('intro', o.intro, b.intro, h.intro);
  const all = (s, a) => [...a.entries, ...s.entries]; // archive (older) first, then the window
  const oldAll = all(o, archives.o);
  // a line the old base had that one side no longer has (removed or rewritten, not rotated into its archive) is a change of the same
  // field on one side that the merge cannot judge: conflict, never silently kept or dropped
  if ([all(b, archives.b), all(h, archives.h)].some((side) => core.multisetDiff(oldAll, side).length > 0)) conflicts.push({ id: 'ROADMAP.md', field: 'body.changelog' });
  const merged = core.unionWindow(oldAll, b.entries, all(h, archives.h));
  const { kept, overflow } = core.rotate(merged);
  const unchanged = JSON.stringify(kept) === JSON.stringify(b.entries) && intro === b.intro;
  return { body: unchanged ? `${parts.before}${b.section}${parts.after}` : core.rebuildSection(parts, intro, kept), overflow };
}

const firstEligibleOf = (features) => {
  const id = mods.firstEligible(features, mods.statusMap(features));
  return id === undefined ? null : id;
};

/** True when the head's move of `next` is exactly what `product cancel` does (product-cmd-progress.cjs): it cancelled the feature the old cursor pointed at. */
function headMovedNextByCancel(oFm, hFm) {
  if (typeof oFm.next !== 'string' || !Array.isArray(oFm.features) || !Array.isArray(hFm.features)) return false;
  const was = oFm.features.find((f) => f.id === oFm.next);
  const now = hFm.features.find((f) => f.id === oFm.next);
  const cancelled = was !== undefined && was.status !== 'cancelled' && now !== undefined && now.status === 'cancelled';
  return cancelled && hFm.next === firstEligibleOf(hFm.features);
}

/**
 * Only `product cancel` moves the `next` cursor (first eligible feature, else null). When the head moved it that way and the base did not,
 * the cursor is recomputed over the merged features (the base's own changes may have made the head's value stale). Any other move is an
 * ordinary field change (the changed side wins; both sides moved it differently is a conflict of the three-way). A cursor that points at
 * a feature cancelled by the other side is repaired by the same rule, as the serial cancel would have left it.
 */
function repairNext(fm, docs) {
  if (!Array.isArray(fm.features)) return fm;
  const [o, b, h] = docs.map((d) => d.fm);
  if (b.next === o.next && h.next !== o.next && headMovedNextByCancel(o, h)) return { ...fm, next: firstEligibleOf(fm.features) };
  const target = typeof fm.next === 'string' ? fm.features.find((f) => f.id === fm.next) : undefined;
  return target !== undefined && target.status === 'cancelled' ? { ...fm, next: firstEligibleOf(fm.features) } : fm;
}

const sameJson = (x, y) => JSON.stringify(x) === JSON.stringify(y);

/** Ids whose entry (milestone or feature) changed to the very same value on both sides: [id]. */
function sameChangedIds(docs) {
  const [o, b, h] = docs.map((d) => d.fm);
  const out = [];
  for (const key of ['milestones', 'features']) {
    const om = new Map((Array.isArray(o[key]) ? o[key] : []).map((e) => [e.id, e]));
    const hm = new Map((Array.isArray(h[key]) ? h[key] : []).map((e) => [e.id, e]));
    for (const be of Array.isArray(b[key]) ? b[key] : []) {
      const he = hm.get(be.id);
      const oe = om.get(be.id) || {};
      if (he !== undefined && Object.keys(be).some((k) => sameJson(be[k], he[k]) && !sameJson(oe[k], be[k]))) out.push(be.id);
    }
  }
  return out;
}

/**
 * The CLI event happened on both sides: an entry changed to the same value by both PRs and both PRs wrote a changelog line naming it. The
 * serial CLI applies the second one as a no-op (or refuses it) and writes no second line, so the merge would differ: fail closed.
 */
function sameChangeConflicts(docs, archives, conflicts) {
  const [o, b, h] = docs.map((d) => core.splitChangelog(d.body));
  if (![o, b, h].every((s) => s.has)) return;
  const all = (s, a) => [...a.entries, ...s.entries];
  const oldAll = all(o, archives.o);
  const added = [core.multisetDiff(all(b, archives.b), oldAll), core.multisetDiff(all(h, archives.h), oldAll)];
  for (const id of sameChangedIds(docs)) {
    if (added.every((lines) => lines.some((l) => l.includes(id)))) conflicts.push({ id, field: '(same-change)' });
  }
}

function mergeRoadmap(snaps, archives, conflicts) {
  const docs = snaps.map((s) => parseDoc(s.roadmap, 'roadmap'));
  for (const d of docs) checkRoadmap(d.fm, 'roadmap_invalid');
  const fm = repairNext(core.mergeRoadmapFm(docs[0].fm, docs[1].fm, docs[2].fm, conflicts), docs);
  sameChangeConflicts(docs, archives, conflicts);
  const { body, overflow } = mergeBody(docs, archives, conflicts);
  if (conflicts.length === 0) checkRoadmap(fm, 'merged_roadmap_invalid');
  return { fm, overflow, text: core.renderRoadmap(serializeNestedFrontmatter(fm, PRODUCT_ROADMAP_KEY_ORDER), body) };
}

function checkFeature(id, text) {
  const fm = parseDoc(text, 'feature').fm;
  if (fm.id !== id || fm.schema_version !== 1) throw new Stop(1, 'schema', { reason: 'feature_invalid' });
}

function mergeFeature(id, o, b, h, conflicts) {
  const picked = core.threeWay(o, b, h);
  if (picked !== null) return picked.v;
  const docs = [o, b, h].map((t) => (t === undefined ? { fm: {}, body: '' } : parseDoc(t, 'feature')));
  const fm = core.mergeFeatureFm(id, docs[0].fm, docs[1].fm, docs[2].fm, conflicts);
  const body = core.threeWay(docs[0].body, docs[1].body, docs[2].body);
  if (body === null) conflicts.push({ id, field: 'body' });
  const text = body === null ? docs[1].body : body.v;
  return `---\n${serializeNestedFrontmatter(fm, PRODUCT_FEATURE_KEY_ORDER)}\n---\n${text.startsWith('\n') ? '' : '\n'}${text}`;
}

function mergeFeatures(snaps, conflicts) {
  const [o, b, h] = snaps.map((s) => s.features);
  const out = new Map();
  for (const id of [...new Set([...b.keys(), ...h.keys()])].sort()) {
    for (const t of [b.get(id), h.get(id)]) if (t !== undefined) checkFeature(id, t);
    if (o.has(id) && (!b.has(id) || !h.has(id))) throw new Stop(1, 'unsupported_removal');
    out.set(id, mergeFeature(id, o.get(id), b.get(id), h.get(id), conflicts));
  }
  return out;
}

function archiveConflicts(archives, conflicts) {
  const headPrefix = archives.h.prefix;
  const expected = archives.b.prefix === null ? core.ARCHIVE_HEADER : archives.b.prefix;
  if (headPrefix !== null && headPrefix !== expected && headPrefix !== archives.o.prefix) conflicts.push({ id: 'CHANGELOG-archive.md', field: 'prefix' });
}

/** The merge of the three snapshots: { roadmap, features: Map(id -> text), archive (text or null) }; throws Stop on a conflict or schema failure. */
function mergeSnapshots(snaps) {
  const conflicts = [];
  const archives = { o: archiveOf(snaps[0].archive), b: archiveOf(snaps[1].archive), h: archiveOf(snaps[2].archive) };
  archiveConflicts(archives, conflicts);
  const roadmap = mergeRoadmap(snaps, archives, conflicts);
  const features = mergeFeatures(snaps, conflicts);
  if (conflicts.length > 0) throw new Stop(1, 'conflict', { conflicts: describeConflicts(conflicts) });
  return { roadmap, features, archive: core.appendArchive(snaps[1].archive, roadmap.overflow) };
}

function describeConflicts(list) {
  const seen = new Set();
  return list.filter((c) => { const k = `${c.id}\0${c.field}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((c) => ({ id: SAFE_NAME_RE.test(c.id) ? c.id : '?', field: SAFE_NAME_RE.test(c.field) ? c.field : '?' }));
}

/** The later `generated` timestamp of the base and head index.json (the clock the regenerated files carry); schema failure when neither has one. */
function pickGenerated(snaps) {
  const stamps = [snaps[1].index, snaps[2].index].map((t) => {
    try { return t === null ? null : JSON.parse(t).generated; } catch (_e) { return null; }
  }).filter((g) => typeof g === 'string' && ISO_RE.test(g));
  if (stamps.length === 0) throw new Stop(1, 'schema', { reason: 'index_generated_missing' });
  return stamps.sort().pop();
}

/** VISION.md and audits/*.md of the head ref (the two non-generated sources of index.json), so the same refs always give the same bytes. */
function writeSources(snap, scratch) {
  if (snap.vision !== null) fs.writeFileSync(path.join(scratch, 'VISION.md'), snap.vision);
  if (snap.audits.size === 0) return;
  fs.mkdirSync(path.join(scratch, 'audits'));
  for (const [name, text] of snap.audits) fs.writeFileSync(path.join(scratch, 'audits', name), text);
}

/** index.json and NEXT.md from regenerateDerived in a scratch dir that holds the merged feature files; the two clock reads are set from `generated`. */
function derive(headSnap, merged, generated) {
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const scratch = fs.mkdtempSync(path.join(tmpRoot, SCRATCH_PREFIX));
  try {
    for (const [id, text] of merged.features) {
      fs.mkdirSync(path.join(scratch, 'features', id), { recursive: true });
      fs.writeFileSync(path.join(scratch, 'features', id, 'feature.md'), text);
    }
    writeSources(headSnap, scratch);
    const d = regenerateDerived(scratch, merged.roadmap.fm);
    if (d.moduleError) throw new Stop(1, 'modules_in_use');
    if ((d.nextMd.match(NEXT_UPDATED_RE) || []).length !== 1) throw new Stop(1, 'schema', { reason: 'next_md_shape' });
    const stamped = { ...d, indexJson: { ...d.indexJson, generated }, nextMd: d.nextMd.replace(NEXT_UPDATED_RE, `updated: ${generated.slice(0, 10)}`) };
    // Same write plan as every product writer (index.json, NEXT.md, module files, stale-module deletes); anything but the two files of the generated set stops the run.
    const files = new Map(derivedWrites(scratch, stamped, null).map((w) => [path.relative(scratch, w.target), w.content]));
    if (files.size !== 2 || !files.has('index.json') || !files.has('NEXT.md')) throw new Stop(1, 'modules_in_use');
    return { index: files.get('index.json'), next: files.get('NEXT.md') };
  } finally {
    rmGuard.rmTree(scratch, { roots: [tmpRoot], prefix: SCRATCH_PREFIX, force: true });
  }
}

/** The output set: relative path -> text. Every path must be in the generated set (a defence in depth: the ids were shape-checked already). */
function collectOutputs(merged, derived) {
  const out = new Map([['ROADMAP.md', merged.roadmap.text], ['index.json', derived.index], ['NEXT.md', derived.next]]);
  if (merged.archive !== null) out.set('CHANGELOG-archive.md', merged.archive);
  for (const [id, text] of merged.features) out.set(`features/${id}/feature.md`, text);
  for (const rel of out.keys()) if (!inGeneratedSet(rel)) throw new Stop(2, 'path_outside_set');
  return out;
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

function listing(outputs) { return [...outputs.keys()].sort().map((rel) => ({ path: rel, sha256: sha(outputs.get(rel)) })); }

function onDisk(dir, rel) {
  const f = path.join(dir, rel);
  let st = null;
  try { st = fs.lstatSync(f); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
  return st !== null && st.isFile() ? fs.readFileSync(f, 'utf8') : null;
}

/** Paths whose bytes on disk differ from the merge (changed, missing, not a plain file) and the generated files the merge does not have. */
function differing(dir, outputs) {
  const changed = [...outputs.keys()].filter((rel) => onDisk(dir, rel) !== outputs.get(rel)).sort();
  const extra = ['CHANGELOG-archive.md', ...listFeatureFiles(dir)].filter((rel) => !outputs.has(rel) && onDisk(dir, rel) !== null).sort();
  return { changed, extra };
}

function listFeatureFiles(dir) {
  const fd = path.join(dir, 'features');
  if (!fs.existsSync(fd) || !fs.lstatSync(fd).isDirectory()) return [];
  return fs.readdirSync(fd).map((id) => `features/${id}/feature.md`);
}

/**
 * Runs the transaction helper, which ends a failed write with process.exit and a stderr line: that end becomes a Stop (exit 2, one JSON line).
 * Its guards (links, targets outside the directory) refuse before the first write, so no separate precheck is needed.
 */
function quietly(fn) {
  const realExit = process.exit;
  const realWrite = process.stderr.write;
  let said = '';
  process.exit = () => {
    // the helper has released the lock before it ends the process; a rollback that did not finish is a different result than "nothing written"
    const stop = new Stop(2, said.includes(PARTIAL_MARK) ? 'write_failed_partial' : 'write_failed');
    stop.released = true;
    throw stop;
  };
  process.stderr.write = (chunk) => { said += String(chunk); return true; };
  try {
    return fn();
  } catch (e) {
    throw e instanceof Stop ? e : new Stop(2, 'write_failed'); // an errno from the lock or the rename: the same refusal, no message
  } finally {
    process.exit = realExit;
    process.stderr.write = realWrite;
  }
}

function writeOutputs(project, outputs, changed) {
  const dir = path.join(project, 'docs', 'product');
  const lock = quietly(() => acquireReservationsLock(path.join(dir, '.product-stage.lock.json')));
  let released = false;
  try {
    const writes = changed.map((rel) => ({ target: path.join(dir, rel), content: outputs.get(rel), within: dir }));
    quietly(() => writeAllOrNothing(lock, writes, 'product merge-regen'));
  } catch (e) {
    released = e instanceof Stop && e.released === true;
    throw e;
  } finally {
    if (!released) releaseReservationsLock(lock);
  }
}

function run(args) {
  const a = parseArgs(args);
  assertToplevel(a.project);
  assertAncestor(a.project, a.old, a.base);
  assertAncestor(a.project, a.old, a.head);
  assertMergeBase(a.project, a.old, a.base, a.head);
  const snaps = [a.old, a.base, a.head].map((sha1) => readSnapshot(a.project, sha1));
  const merged = mergeSnapshots(snaps);
  const outputs = collectOutputs(merged, derive(snaps[2], merged, pickGenerated(snaps)));
  const dir = path.join(a.project, 'docs', 'product');
  const files = listing(outputs);
  if (a.mode === 'plan') return { exit: EXIT_OK, body: { ok: true, mode: 'plan', files } };
  const { changed, extra } = differing(dir, outputs);
  if (a.mode === 'check') {
    const diff = [...changed, ...extra].sort();
    return { exit: diff.length === 0 ? EXIT_OK : EXIT_NO, body: { ok: diff.length === 0, ...(diff.length === 0 ? {} : { result: 'differs' }), mode: 'check', differing: diff, files } };
  }
  if (extra.length > 0) throw new Stop(1, 'unsupported_removal'); // a generated file the merge drops would have to be deleted: never done here
  writeOutputs(a.project, outputs, changed);
  return { exit: EXIT_OK, body: { ok: true, mode: 'write', written: changed, files } };
}

function failure(e) {
  if (e instanceof Stop) return { exit: e.exit, body: { ok: false, result: e.result, ...e.extra } };
  const code = e && typeof e.code === 'string' && SAFE_CODE_RE.test(e.code) ? { detail: e.code } : {}; // an errno name, never a message (it may carry a path or a value)
  return { exit: EXIT_UNVERIFIABLE, body: { ok: false, result: 'internal_error', ...code } };
}

function cmdProductMergeRegen(args) {
  let res;
  try { res = run(args); } catch (e) { res = failure(e); }
  return emitExit(res.exit, `${JSON.stringify(res.body)}\n`, '');
}

module.exports = { cmdProductMergeRegen };
