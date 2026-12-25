'use strict';

// ---------------------------------------------------------------------------
// pr-merge-guards — the pinning checks of `pr merge-check` (spec 017 review
// round A: SEC-1/M1 head pinning, M2 uncommitted dispositions, SEC-3 self
// review, SEC-2 fidelity config). Pure over git + the working tree; every
// function returns reasons[] (or null when git itself fails, which the caller
// turns into exit 2). `pr-merge-check.cjs` composes them.
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const D = require('./disposition-store.cjs');
const vb = require('./verify-base.cjs');
const rmGuard = require('./rm-guard.cjs');

const SHA_RE = /^[0-9a-f]{40}$/;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
// Buffers of the tree listing and the attribute output (a test seam lowers them: A1_GUARD_LS_MAX_BUFFER / A1_GUARD_ATTR_MAX_BUFFER; a lower value
// only makes the guard stricter). An output over the buffer is reported as TOO LARGE, not as unreadable.
const bufferFromEnv = (name, dflt) => { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 ? Math.min(n, dflt) : dflt; };
const ATTR_MAX_BUFFER = bufferFromEnv('A1_GUARD_ATTR_MAX_BUFFER', 256 * 1024 * 1024);   // check-attr prints every attribute of every path
const LS_MAX_BUFFER = bufferFromEnv('A1_GUARD_LS_MAX_BUFFER', 256 * 1024 * 1024);
const TOO_LARGE = Object.freeze({ tooLarge: true });   // sentinel of a listing/attribute output over its buffer (not a git failure): MAX_VARIANT_PATHS long paths x the attribute list
const FIDELITY_REL = '.a1/fidelity.json';
const PROBES_REL = '.a1/live-probes.yaml';
const A1_DIR = '.a1';
// More name variants than this in the PR head make the state non-clearable (bounds the work and the attribute output). The paths go to
// `check-attr --stdin -z`, so the size of an argument list no longer matters (backlog 10).
const MAX_VARIANT_PATHS = 20000;
const CONFIG_KIND = 'config_change';
const CONFIG_RULE = 'fidelity-config';
/** Guarded config files: a change base..HEAD blocks the merge until a second reviewer upholds a config_change disposition (rule = fingerprint namespace). */
const CONFIG_GUARDS = [
  { rel: FIDELITY_REL, reason: 'fidelity_config_changed', rule: CONFIG_RULE },
  { rel: PROBES_REL, reason: 'probes_config_changed', rule: 'probes-config', exact: true },   // exact: YAML, the indentation carries meaning (backlog 9)
];
// Files a merge-check run (or the a1-pr-review run before it) writes: the verify cache, the gate log and the review output dir
// `.a1-review/`. They are git-excluded in a healthy checkout, but a repo that lost the exclude must not block.
const OWN_OUTPUT = Object.freeze([/^\.a1\/verify-cache(\/|$)/, /^\.a1\/phases\/[^/]+\/gate-log\.jsonl$/, /^\.a1\/phases\/[^/]+\/review-rows\.jsonl$/, /^\.a1-review(\/|$)/]);

function gitText(project, args) {
  try {
    return execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER, shell: false });
  } catch (_e) { return null; }
}

/**
 * Parses the raw output of `git status --porcelain=v1 -z` into entries { xy, paths } (paths = [target] or [target, origin] for a rename/copy,
 * the R/C may sit in X or Y); null when a record is malformed (a rename without its origin token, a token too short to be a record): an
 * unreadable status is not a clean one. Pure, so the malformed branches can be driven without git.
 */
function parseStatus(raw) {
  const parts = raw.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length === 0) continue;   // the trailing NUL leaves one empty token
    if (entry.length < 4) return null;   // not a status record: an unreadable status is not a clean one
    const xy = entry.slice(0, 2);
    const paths = [entry.slice(3)];
    if (/[RC]/.test(xy)) {   // a rename/copy carries its origin as the NEXT token (X or Y may hold the R/C)
      i++;
      if (!parts[i]) return null;   // a rename without its origin cannot be judged
      paths.push(parts[i]);
    }
    entries.push({ xy, paths });
  }
  return entries;
}

/**
 * Entries { xy, paths } of `git status` (tracked changes and untracked files), -z parsed by parseStatus; null when git fails, when the
 * host-side pins are unknown or when a record is malformed.
 * Spec 043 FR-007: the same pins as verify-base.cjs hostGit (the status of verify run), because a payload of a hull-less or earlier run may
 * have touched the worktree: attributes are read from the EMPTY tree (a payload-written .gitattributes cannot attach a clean filter), the git
 * dir, common dir and work tree come from the state taken at the first call of this process (a rewritten `.git` file cannot redirect it),
 * no lazy fetch, no optional locks, and submodules are never entered (--ignore-submodules=all). `pr merge-check` takes the pins (hostGitPins) at its start,
 * before any suite runs.
 */
function statusEntries(project) {
  const out = vb.hostGit(project, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  return out === null ? null : parseStatus(out);
}

/** Every path `git status` names (target and origin of a rename/copy); null when git fails. */
function statusPaths(project) {
  const entries = statusEntries(project);
  return entries === null ? null : entries.flatMap((e) => e.paths);
}

/**
 * The paths of status entries that are NOT the run's own output. An allow-list applies to the WHOLE entry: a rename/copy is own output only
 * when its target AND its origin are (a rename of a tracked file onto an own-output path deletes that file from the tree), else every
 * path of the entry is dirty. `.a1/dispositions.json` has its own reason and is ignored here the same way.
 */
function dirtyPathsOf(entries) {
  const ignorable = (p) => p === D.FILE_GIT || OWN_OUTPUT.some((re) => re.test(p));
  return entries.filter((e) => !e.paths.every(ignorable)).flatMap((e) => e.paths);
}

/**
 * SEC-1: the commit that gets merged is the one that was checked.
 * Reason head_mismatch when local HEAD differs from the PR head gh reports, or when the tree holds changes
 * (cache/log of this run and .a1/dispositions.json, which has its own reason, are ignored).
 */
function headReasons(project, remoteHead) {
  const local = (gitText(project, ['rev-parse', '--verify', 'HEAD^{commit}']) || '').trim();
  if (!SHA_RE.test(local)) return null;
  const entries = statusEntries(project);
  if (entries === null) return null;
  const dirty = dirtyPathsOf(entries);
  const reasons = [];
  if (local !== remoteHead) reasons.push({ reason: 'head_mismatch', cause: 'local_head_differs', local_head: local, pr_head: remoteHead });
  if (dirty.length > 0) reasons.push({ reason: 'head_mismatch', cause: 'dirty_tree', paths: dirty.slice(0, 20), count: dirty.length });
  return { local, reasons };
}

/** M2: the review verdicts that the committed-state checks read must be in HEAD, not only in the working tree. */
function dispositionsUncommitted(project) {
  const committed = gitText(project, ['show', `HEAD:${D.FILE_GIT}`]);
  let working = null;
  try { working = fs.readFileSync(path.join(project, D.FILE_GIT), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return committed === working ? [] : [{ reason: 'dispositions_uncommitted', file: D.FILE_GIT, hint: 'commit and push .a1/dispositions.json after `disposition review`, then run the merge check again' }];
}

/** Name folding a case/Unicode-insensitive filesystem may apply: NFKC, lower case, and the letters whose fold NFKC does not give. */
const fold = (name) => name.normalize('NFKC').toLowerCase().replace(/\u017f/g, 's').replace(/\u0131/g, 'i').replace(/\u212a/g, 'k');
const NON_ASCII_RE = /[^\u0000-\u007f]/;
const GITLINK = '160000';
const SYMLINK = '120000';

/**
 * Every tree entry under a top-level directory whose folded name is `.a1` (a case-insensitive checkout folds `.A1` onto `.a1`, APFS also
 * folds U+017F to s; NFKC covers compatibility forms), recursively, as { path, mode, sha, variant }.
 * A top-level `.a1` that is a symlink (120000) or a gitlink/submodule (160000) is returned as itself.
 * `variant` marks a name a folding filesystem could alias onto a guarded one: a non-ASCII top-level name that folds to `.a1`, and ANY
 * non-ASCII name directly under such a directory (the simple rule: no per-letter list, so no letter can be missed).
 * null when git fails (the caller blocks: an unreadable tree is not an unchanged one).
 */
function gitBytes(project, args) {
  try {
    return execFileSync('git', ['-C', project, ...args], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: LS_MAX_BUFFER, shell: false });
  } catch (e) { return e && e.code === 'ENOBUFS' ? TOO_LARGE : null; }
}

/** `ls-tree -z` records as bytes: { mode, type, sha, name: Buffer }. Names are never decoded here (a name need not be valid UTF-8). */
function treeRecords(buf) {
  const out = [];
  let start = 0;
  while (start < buf.length) {
    let end = buf.indexOf(0, start);
    if (end < 0) end = buf.length;
    const rec = buf.subarray(start, end);
    start = end + 1;
    const tab = rec.indexOf(9);
    const m = tab < 0 ? null : /^(\d+) (\w+) ([0-9a-f]+)$/.exec(rec.subarray(0, tab).toString('latin1'));
    if (m) out.push({ mode: m[1], type: m[2], sha: m[3], name: rec.subarray(tab + 1) });
  }
  return out;
}

/** The text of a path when it is valid UTF-8 (so fingerprints of ordinary names do not change), else `\0bytes:<hex>`. A git path never holds a NUL, so the prefix cannot be the text of a real name (backlog 15). */
function pathKeyOf(bytes) {
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : `\0bytes:${bytes.toString('hex')}`;
}

/**
 * An entry's path as text (for matching and display) and as the bytes git stores. A name that is not valid UTF-8 would turn into U+FFFD
 * and two such names, or an attribute line for them, could not be told apart: `key` is then the hex of the bytes, and `pathBytes` is what
 * reaches `check-attr`.
 */
function entryOf(parentBytes, rec) {
  const nameBytes = rec.name;
  const bytes = parentBytes === null ? nameBytes : Buffer.concat([parentBytes, Buffer.from('/'), nameBytes]);
  return { path: bytes.toString('utf8'), key: pathKeyOf(bytes), pathBytes: bytes, mode: rec.mode, sha: rec.sha };
}

function a1TreeEntries(project, rev) {
  const top = gitBytes(project, ['ls-tree', '-z', rev]);
  if (top === null || top === TOO_LARGE) return top;
  const out = [];
  for (const rec of treeRecords(top)) {
    const name = rec.name.toString('utf8');
    if (fold(name) !== A1_DIR) continue;
    const topVariant = NON_ASCII_RE.test(name);
    if (rec.mode === SYMLINK || rec.mode === GITLINK) { out.push({ ...entryOf(null, rec), variant: topVariant }); continue; }
    if (rec.type !== 'tree') continue;
    if (topVariant) out.push({ ...entryOf(null, rec), variant: true });
    const sub = gitBytes(project, ['ls-tree', '-r', '-z', rec.sha]);
    if (sub === null || sub === TOO_LARGE) return sub;
    for (const r of treeRecords(sub)) {
      const first = r.name.toString('utf8').split('/')[0];
      out.push({ ...entryOf(rec.name, r), variant: topVariant || NON_ASCII_RE.test(first) });
    }
  }
  return out;
}

const SPECIAL_MODES = { [SYMLINK]: 'symlink', [GITLINK]: 'submodule' };
const LINKED_FILE = 'linked_file';

/** What one side (base or head) holds for a guarded file: matched paths (case-insensitive) with their blobs, and any special condition of `.a1` itself. */
function sideOf(project, rev, guard, entries) {
  const want = guard.rel.toLowerCase();
  const matched = entries.filter((e) => e.path.toLowerCase() === want).sort((x, y) => (x.path < y.path ? -1 : 1));
  const top = entries.find((e) => SPECIAL_MODES[e.mode] && fold(e.path) === A1_DIR);
  const variantEntries = entries.filter((e) => e.variant);
  const variants = variantEntries.map((e) => e.key).sort();
  const variantBytes = variantEntries.map((e) => e.pathBytes);
  // BL-1: a variant is named in the fingerprint with its mode and blob id (content-addressed), not by name alone. A variant that is itself a
  // symlink or gitlink makes the state non-clearable (a link names no target in the fingerprint), see guardState.
  const variantIds = variantEntries.map((e) => `${e.key}\0${e.mode}\0${e.sha}`).sort();
  const variantLinked = variantEntries.some((e) => SPECIAL_MODES[e.mode] && !(fold(e.path) === A1_DIR));
  // A guarded FILE that is itself a symlink or gitlink compares equal while its target changes (the key holds only the link text) and the
  // fidelity loader used to follow the link. `linked` is kept per side and apart from `special`: it must not be hidden by another special
  // state (name_variant) and it decides whether a disposition may clear the guard (head side only, see configChangeCheck).
  const linked = matched.some((e) => SPECIAL_MODES[e.mode]);
  const special = top ? SPECIAL_MODES[top.mode] : (variants.length > 0 ? 'name_variant' : null);
  const texts = matched.map((e) => ({ path: e.path, mode: e.mode, sha: e.sha, text: gitText(project, ['cat-file', 'blob', e.sha]) }));
  // SEC-5 (spec 020 review): a matched blob git could not read has text null on BOTH sides when base and head name the same missing blob,
  // so the keys would compare equal and the file would pass as unchanged. A symlink or gitlink entry holds no blob git can print as file
  // text here (`linked`), so only a regular entry counts. The caller blocks on `blobUnreadable` (unreadable is not unchanged).
  const blobUnreadable = texts.some((t) => t.text === null && t.mode !== SYMLINK && t.mode !== GITLINK);
  return { rev, matched: texts, special, linked, variants, variantBytes, variantIds, variantLinked, blobUnreadable, key: JSON.stringify(texts.map((t) => [t.path, t.mode, t.text])) };
}

// Attributes that change what a checkout puts in the working tree (SEC-10): a `.gitattributes`-only change can make the loader read
// different bytes (or none) from an unchanged blob. `diff`/`merge`/`export-*` do not alter the checked-out bytes and are not read.
const CONTENT_ATTRS = ['text', 'eol', 'crlf', 'working-tree-encoding', 'filter', 'ident'];

/**
 * Effective content attributes of `paths` at `rev` as a stable string ('' when none set), identical on every git version: the tree is read
 * into a temporary index and `check-attr --cached` resolves the attributes from it (`--source` only exists since git 2.40). The worktree and
 * the real index are never consulted. null when git fails (the caller blocks: unreadable is not unchanged).
 */
const ATTR_TMP_PREFIX = 'a1-attr-';
function attrKeyOf(project, rev, paths, env = process.env) {
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), ATTR_TMP_PREFIX)); // absolute: git resolves GIT_INDEX_FILE after -C
    const idx = path.join(dir, 'index');
    // GIT_INDEX_FILE (not --index-output): git then locks `<idx>.lock` beside the temporary index; --index-output renames the repo-side lock
    // onto it and fails with EXDEV when TMPDIR is on another filesystem than the repository.
    execFileSync('git', ['-C', project, 'read-tree', rev], { stdio: ['ignore', 'ignore', 'ignore'], maxBuffer: GIT_MAX_BUFFER, shell: false, env: { ...env, GIT_INDEX_FILE: idx } });
    // Paths on stdin (NUL-separated): any number of paths, none can be read as an option or a pathspec.
    const out = execFileSync('git', ['-C', project, 'check-attr', '-z', '--stdin', '--cached', ...CONTENT_ATTRS],
      { encoding: 'latin1', input: Buffer.concat(paths.flatMap((b) => [Buffer.isBuffer(b) ? b : Buffer.from(String(b), 'utf8'), Buffer.from([0])])), stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: ATTR_MAX_BUFFER, shell: false, env: { ...env, GIT_INDEX_FILE: idx } });
    const f = out.split('\0');
    const set = [];
    for (let i = 0; i + 2 < f.length; i += 3) if (f[i + 2] !== 'unspecified') set.push(`${pathKeyOf(Buffer.from(f[i], 'latin1'))}\0${f[i + 1]}=${pathKeyOf(Buffer.from(f[i + 2], 'latin1'))}`);
    return set.sort().join('\n');
  } catch (e) { return e && e.code === 'ENOBUFS' ? TOO_LARGE : null; } finally {
    if (dir) { try { rmGuard.rmTree(dir, { roots: [vb.tmpRoot()], prefix: ATTR_TMP_PREFIX, force: true }); } catch (_r) { /* tmp cleanup only */ } }
  }
}

/** Attribute keys of base and head for the guard's paths. `unreadable` is true when either side could not be read (the caller blocks, fail-closed). */
function attrKeys(project, baseSha, guard, baseSide, headSide) {
  // The paths of the head's name variants too (Samuel, BL-1 review): a .gitattributes line for a variant changes the bytes a folding checkout
  // reads from it. Variants that exist only on the base side are not asked for: nothing of them is checked out at the head, and a base that
  // holds very many or very long such paths must not lock out the PR that removes them. Paths are bytes (a name need not be valid UTF-8).
  const byHex = new Map();
  for (const b of [guard.rel, ...baseSide.matched.map((t) => t.path), ...headSide.matched.map((t) => t.path)].map((t) => Buffer.from(t, 'utf8'))) byHex.set(b.toString('hex'), b);
  for (const b of headSide.variantBytes.slice(0, MAX_VARIANT_PATHS)) byHex.set(b.toString('hex'), b);
  const paths = [...byHex.values()];
  const b = attrKeyOf(project, baseSha, paths);
  const h = attrKeyOf(project, 'HEAD', paths);
  if (b === TOO_LARGE || h === TOO_LARGE) return { base: 'too-large', head: 'too-large', unreadable: true, tooLarge: true };
  if (b === null || h === null) return { base: b === null ? 'unreadable' : b, head: h === null ? 'unreadable-head' : h, unreadable: true };
  return { base: b, head: h, unreadable: false };
}

/**
 * Injective text for the structured fingerprint forms (backlog 8): a leading NUL (a plain text never holds one, see headFingerprintText) and
 * every field as `<length>:<text>`. A concatenation of length-prefixed fields has exactly one reading, whatever the fields contain.
 */
const encodeFields = (fields) => '\0' + fields.map((f) => `${String(f).length}:${f}`).join('');

/** Fingerprint text of the head side: the plain content when the exact path is the only match (unchanged from before), else path+mode+content of every match. */
function headFingerprintText(guard, head) {
  // A plain text that holds a NUL byte is never plain: the structured form always has NULs, so the two spaces cannot collide (Samuel, BL-1 review).
  const plain = head.matched.length === 1 && head.matched[0].path === guard.rel && head.matched[0].mode !== SYMLINK && !head.special && !(head.matched[0].text || '').includes('\0');
  // A guard marked `exact` (YAML) hashes its text byte for byte (structured form); the JSON guard keeps the whitespace-normalised plain form and its golden fingerprints.
  if (plain) { const text = head.matched[0].text === null ? '' : head.matched[0].text; return guard.exact ? encodeFields(['text', text]) : text; }
  if (head.matched.length === 0 && !head.special) return guard.exact ? encodeFields(['absent']) : '';   // a deleted YAML file and an empty one are different states (the loader treats them differently)
  return encodeFields(['head', head.special || '', String(head.variantIds.length), ...head.variantIds, String(head.matched.length), ...head.matched.flatMap((t) => [t.path, t.mode, t.text === null ? '' : t.text])]);
}

/**
 * SEC-1b (config files, SEC-2 part): a guarded config file (.a1/fidelity.json: it can switch rules off; .a1/live-probes.yaml: it names
 * the hosts live probes may reach, spec 020 FR-019) differing base..HEAD blocks the merge. Added, changed and deleted all count; a deleted
 * file fingerprints as empty content. Cleared only like verify_config_changed: by an upheld disposition of kind config_change (the guard's
 * rule) on the exact head content, reviewed by someone other than its author. There is no flag that clears it (a flag would let the caller
 * authorize its own change).
 * Spec 020 review round (SEC-1/SEC-2): the base and head trees are listed and every guarded path is matched case-insensitively, because
 * a case-insensitive checkout resolves `.a1/LIVE-PROBES.yaml` (or `.A1/...`) to the file the loader reads; and a symlinked `.a1` on either
 * side blocks outright, because the exact-path lookup then returns nothing on both sides while the loader follows the link.
 * guardState is the shared core (spec 045): null when the guarded file is unchanged base..HEAD, else the fingerprint and what was seen.
 * configChangeCheck below turns it into a reason unless an entry clears it.
 */
function guardState(project, baseSha, guard, trees) {
  const [baseEntries, headEntries] = trees;
  const treeTooLarge = baseEntries === TOO_LARGE || headEntries === TOO_LARGE;
  const treeUnreadable = baseEntries === null || headEntries === null || treeTooLarge;
  const base = treeUnreadable ? { key: '', matched: [], special: null, variants: [] } : sideOf(project, baseSha, guard, baseEntries);
  const head = treeUnreadable ? { key: '', matched: [], special: null, variants: [] } : sideOf(project, 'HEAD', guard, headEntries);
  const unreadable = treeUnreadable || Boolean(base.blobUnreadable) || Boolean(head.blobUnreadable);
  const special = head.special || base.special;
  const linkedHead = Boolean(head.linked);
  // `.a1` itself a symlink or submodule in the PR head (BL-2): the fingerprint names no target, so an entry could never say what it approved.
  const linkedA1 = head.special === 'symlink' || head.special === 'submodule';
  // Head side only (a PR that repairs a linked base file must be mergeable); a linked name variant counts as well (BL-1, backlog 6).
  const attrs = treeUnreadable ? { base: '', head: '' } : attrKeys(project, baseSha, guard, base, head);
  // An attribute change only matters while the guarded file exists on a side (no file, nothing for the loader to read).
  const fileOnASide = base.matched.length > 0 || head.matched.length > 0 || base.variants.length > 0 || head.variants.length > 0;
  const attrsUnreadable = Boolean(attrs.unreadable) && fileOnASide;
  const tooLarge = treeTooLarge || (Boolean(attrs.tooLarge) && fileOnASide);
  // Environment errors prove nothing about the content: an entry can never say what it approved, so none clears them (backlog 7). The
  // fix is to make the objects readable (fetch) and run again.
  const notReadable = treeUnreadable || attrsUnreadable;
  const notClearable = linkedHead || linkedA1 || Boolean(head.variantLinked) || head.variants.length > MAX_VARIANT_PATHS || notReadable;
  const attrsChanged = !attrsUnreadable && attrs.base !== attrs.head && fileOnASide;
  if (!unreadable && !special && !linkedHead && !attrsChanged && !attrsUnreadable && base.key === head.key) return null;
  // The attribute set is part of the fingerprint only when attributes changed, so the plain case keeps its golden fingerprint.
  const attrFields = attrsChanged ? ['changed', attrs.head] : (attrsUnreadable ? ['unreadable', ''] : null);
  const content = unreadable ? unreadableBlobText(base, head, attrFields) : headFingerprintText(guard, head);
  const fingerprint = D.fingerprintOf(guard.rule, guard.rel, treeUnreadable ? encodeFields(['unreadable-tree']) : (attrFields && !unreadable ? encodeFields(['attrs', content, ...attrFields]) : content));
  const baseTooLargeOnly = baseEntries === TOO_LARGE && headEntries !== TOO_LARGE && headEntries !== null;
  return { fingerprint, unreadable, tooLarge, baseTooLargeOnly, base, head, special, linkedHead, linkedA1, notClearable, attrsChanged, attrsUnreadable };
}

/** Fingerprint text when a guarded blob cannot be read: the blob ids of both sides, so an entry covers exactly these objects and never "any unreadable blob". */
function unreadableBlobText(base, head, attrFields) {
  const side = (x) => [String(x.matched.length), ...x.matched.flatMap((t) => [t.path, t.mode, t.sha])];
  return encodeFields(['unreadable-blob', ...side(base), ...side(head), String((head.variantIds || []).length), ...(head.variantIds || []), ...(attrFields || [])]);   // attributes too: they change what a checkout reads from the blob
}

/** Spec 045 FR-012/FR-014: the fingerprint of the guarded file's change baseSha..HEAD, or null when unchanged. Independent of any entry. */
function guardFingerprint(project, baseSha, guard, trees) {
  const state = guardState(project, baseSha, guard, trees);
  return state === null ? null : state.fingerprint;
}

/**
 * Spec 045 review round 1 (SEC-3): Map rule -> null (unchanged base..HEAD) or { fingerprint, unreadable } for every guarded config file.
 * `unreadable` is true when the tree or the attribute set of a side could not be read: the fingerprint then says nothing about the content.
 */
function configGuardStates(project, baseSha) {
  const trees = [a1TreeEntries(project, baseSha), a1TreeEntries(project, 'HEAD')];
  return new Map(CONFIG_GUARDS.map((guard) => {
    const state = guardState(project, baseSha, guard, trees);
    return [guard.rule, state === null ? null : { fingerprint: state.fingerprint, unreadable: state.unreadable || state.attrsUnreadable, notClearable: state.notClearable }];
  }));
}

/** Spec 045 FR-014: Map rule -> fingerprint (null = unchanged base..HEAD) for every guarded config file, whether or not an entry clears it. */
function configFingerprints(project, baseSha) {
  return new Map([...configGuardStates(project, baseSha)].map(([rule, state]) => [rule, state === null ? null : state.fingerprint]));
}

/** @returns {{reasons:object[]}} */
function configChangeCheck(project, baseSha, entriesAtHead, guard, trees) {
  const state = guardState(project, baseSha, guard, trees);
  if (state === null) return { reasons: [] };
  const { fingerprint, unreadable, tooLarge, base, head, special, linkedHead, linkedA1, notClearable, attrsChanged, attrsUnreadable } = state;
  const cleared = !notClearable && entriesAtHead.some((e) => e.kind === CONFIG_KIND && e.fingerprint === fingerprint && e.review === 'upheld' && !D.isSelfReviewed(e) && !D.isRetired(e));
  if (cleared) return { reasons: [] };
  let change = 'changed';
  if (linkedHead) change = LINKED_FILE;   // first: the hint below names the link, and an unreadable sibling must not relabel it
  else if (unreadable) change = 'unreadable';
  else if (special) change = special;
  else if (base.matched.length === 0) change = 'added';
  else if (head.matched.length === 0) change = 'removed';
  if (change === 'changed' && attrsUnreadable && base.key === head.key) change = 'attributes_unreadable';
  if (change === 'changed' && attrsChanged && base.key === head.key) change = 'attributes';
  const linkedPaths = linkedHead ? head.matched.filter((t) => SPECIAL_MODES[t.mode]).map((t) => t.path).join(', ') : '';
  const file = linkedPaths !== '' && !unreadable ? linkedPaths : !unreadable && !special && head.matched.length > 0 ? head.matched.map((t) => t.path).join(', ') : (!unreadable && !special && base.matched.length > 0 ? base.matched.map((t) => t.path).join(', ') : guard.rel);
  const linkedVariantHint = 'a non-ASCII name under .a1 is a symlink or gitlink, or there are more than 20000 of them, in the PR head: remove them or make them regular files; no disposition clears this';
  const tooLargeHint = 'the .a1 tree listing or its attribute output is too large for the guard (very many or very long paths under .a1): remove the surplus paths; no disposition clears this';
  // Only the base listing is too large (the head is readable): a PR cannot remove paths from main, so removing is not the way out (backlog 14).
  const baseTooLargeHint = 'the .a1 tree listing of the BASE branch is too large for the guard, so this PR cannot be compared with it: removing paths in the PR does not help; the owner repairs the base (fewer or shorter paths under .a1 on main); no disposition clears this';
  const unreadableHint = 'a git tree or the attribute set of a side cannot be read (missing objects, partial clone): fetch the objects and run the check again; no disposition clears this';
  const linkedA1Hint = 'the PR head makes .a1 a symlink or a submodule: make it a real directory (its target lives outside the reviewed tree); no disposition clears this';
  const linkedHint = 'the guarded file in the PR head is a symlink or gitlink: make it a regular file (a link cannot be reviewed, its target lives outside the guarded path); no disposition clears this';
  const retired = D.retiredByFingerprint(entriesAtHead, CONFIG_KIND).get(fingerprint); // spec 045 FR-009: explain a returning retired fingerprint
  return { reasons: [{ reason: guard.reason, file, change, fingerprint, ...(retired ? { retired_disposition: retired } : {}), hint: notClearable ? (linkedHead ? linkedHint : (linkedA1 ? linkedA1Hint : (tooLarge ? (state.baseTooLargeOnly ? baseTooLargeHint : tooLargeHint) : ((head.variantLinked || head.variants.length > MAX_VARIANT_PATHS) ? linkedVariantHint : unreadableHint)))) : `disposition add --kind ${CONFIG_KIND} --fingerprint ${fingerprint} --reason <why> --by <you>; a second reviewer runs disposition review ${fingerprint} --verdict upheld --by <reviewer>; commit and push .a1/dispositions.json; run the merge check again` }] };
}

/** All guarded config files in table order (fidelity first, so the existing reason order is unchanged). */
function configChangeChecks(project, baseSha, entriesAtHead) {
  const trees = [a1TreeEntries(project, baseSha), a1TreeEntries(project, 'HEAD')];
  return { reasons: CONFIG_GUARDS.flatMap((guard) => configChangeCheck(project, baseSha, entriesAtHead, guard, trees).reasons) };
}

module.exports = { attrKeyOf, SHA_RE, headReasons, dispositionsUncommitted, configChangeChecks, configFingerprints, configGuardStates, CONFIG_GUARDS, statusPaths, statusEntries, parseStatus, dirtyPathsOf, CONFIG_KIND, CONFIG_RULE, pathKeyOf };
