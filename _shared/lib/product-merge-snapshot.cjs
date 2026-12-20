'use strict';

// Reads the generated docs/product files of one commit for `product merge-regen` (spec 059 FR-017/FR-018), from git objects only
// (fixed argv, no shell, no checkout) and refuses everything outside the generated set (exit 2, nothing is read past the refusal).
// The generated set (FR-020): ROADMAP.md, index.json, NEXT.md, CHANGELOG-archive.md, features/<###-slug>/feature.md.

const { spawnSync } = require('child_process');
const { FEATURE_ID_RE } = require('./product-schema.cjs');

const SHA_RE = /^[0-9a-f]{40}$/;
const PRODUCT_PREFIX = 'docs/product/';
const GIT_MAX_BYTES = 16 * 1024 * 1024;
const GIT_TIMEOUT_MS = 60 * 1000;
const REGULAR_MODE = '100644';
const TOP_FILES = new Set(['ROADMAP.md', 'index.json', 'NEXT.md', 'CHANGELOG-archive.md']);
const FEATURE_PATH_RE = /^features\/([^/]+)\/feature\.md$/;
const DIR_SLOT_RE = /^features(?:\/[^/]+)?$/; // a file or link where `features` or `features/<id>` must be a directory

/** An early end with a fixed exit code and result enum (the command turns it into one JSON line). */
class Stop extends Error {
  constructor(exit, result, extra) { super(result); this.exit = exit; this.result = result; this.extra = extra || {}; }
}

/** True for the six generated path shapes, relative to docs/product. */
function inGeneratedSet(rel) {
  if (TOP_FILES.has(rel)) return true;
  const m = FEATURE_PATH_RE.exec(rel);
  return m !== null && FEATURE_ID_RE.test(m[1]);
}

function git(project, args) {
  const r = spawnSync('git', ['-C', project, ...args], { shell: false, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BYTES, stdio: ['ignore', 'pipe', 'ignore'] });
  return { code: r.error ? null : r.status, out: r.stdout || Buffer.alloc(0) };
}

function assertCommit(project, sha) {
  if (!SHA_RE.test(sha) || git(project, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]).code !== 0) throw new Stop(2, 'ref_unreadable');
}

/** The tree entries below docs/product: [{ mode, oid, rel }] (blobs, links and gitlinks; -z so any file name is read byte for byte). */
function listTree(project, sha) {
  const r = git(project, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', 'docs/product']);
  if (r.code !== 0) throw new Stop(2, 'ref_unreadable');
  return r.out.toString('utf8').split('\0').filter((l) => l !== '').map((l) => {
    const tab = l.indexOf('\t');
    const [mode, , oid] = l.slice(0, tab).split(' ');
    return { mode, oid, path: l.slice(tab + 1) };
  });
}

/** The entries that belong to the generated set; any entry that would be one but is not a plain file of the set stops the run (exit 2). */
function selectGenerated(entries) {
  const out = [];
  for (const e of entries) {
    const rel = e.path === 'docs/product' ? '' : e.path.slice(PRODUCT_PREFIX.length);
    const candidate = rel === '' || TOP_FILES.has(rel) || FEATURE_PATH_RE.test(rel) || DIR_SLOT_RE.test(rel);
    if (!candidate) continue;
    if (!inGeneratedSet(rel) || e.mode !== REGULAR_MODE) throw new Stop(2, 'path_outside_set');
    out.push({ rel, oid: e.oid });
  }
  return out;
}

function blobText(project, oid) {
  const r = git(project, ['cat-file', 'blob', oid]);
  if (r.code !== 0) throw new Stop(2, 'ref_unreadable');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(r.out); } catch (_e) { throw new Stop(1, 'schema', { reason: 'not_utf8' }); }
}

/** One commit's generated sources: { roadmap, index (text or null), archive (text or null), features: Map(id -> text) }; NEXT.md is derived, never read. */
function readSnapshot(project, sha) {
  assertCommit(project, sha);
  const snap = { roadmap: null, index: null, archive: null, features: new Map() };
  for (const { rel, oid } of selectGenerated(listTree(project, sha))) {
    const text = blobText(project, oid);
    if (rel === 'ROADMAP.md') snap.roadmap = text;
    else if (rel === 'index.json') snap.index = text;
    else if (rel === 'CHANGELOG-archive.md') snap.archive = text;
    else if (rel !== 'NEXT.md') snap.features.set(FEATURE_PATH_RE.exec(rel)[1], text);
  }
  if (snap.roadmap === null) throw new Stop(1, 'schema', { reason: 'roadmap_missing' });
  return snap;
}

module.exports = { Stop, SHA_RE, inGeneratedSet, readSnapshot };
