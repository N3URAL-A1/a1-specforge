'use strict';

// Which entries a guarded path uses in a commit (spec 037 FR-008): link targets, links met on the way, links below a folder. Read from
// commits only, nothing is executed. A path that cannot be judged ends in an error, never in "unchanged" or "absent".

const path = require('path');
const vb = require('./verify-base.cjs');
const { splitNul } = require('./verify-check.cjs');
const { fingerprintOf } = require('./disposition-store.cjs');

const { VerifyError } = vb;

const SYMLINK_MODE = '120000';
const SUBMODULE_MODE = '160000';
const SYMLINK_DEPTH = 5;
const LINK_TEXT_MAX_BYTES = 4096;
// Per judged commit. Largest values measured in the local repositories: 6 links, 28 bytes of link text, path depth 13, 1323 folders,
// 7892 tree entries (0.8 MB of listing) in one whole checkout.
const BUDGET = Object.freeze({ links: 2000, segments: 200000, git: 3000, entries: 100000 });
const BUDGET_LABEL = Object.freeze({ links: 'followed symlinks', segments: 'path steps', git: 'git reads', entries: 'listed tree entries' });
const GIT_OUTPUT_MAX_BYTES = 16 * 1024 * 1024; // of one listing or link read: bounded before anything is parsed
const WHY_MAX = 300;
const ID_MAX = 200;
const quote = (v) => JSON.stringify(String(v).slice(0, ID_MAX));
const refused = (rel, why) => new VerifyError('wrapper_unavailable', `the guarded file ${quote(rel)} ${why}`);
const plainPath = (p) => path.posix.normalize(p).replace(/\/$/, '');

/** The text of git bytes read as latin1, or null when they are not valid UTF-8 (nothing is ever replaced). */
function exactText(raw) {
  const bytes = Buffer.from(raw, 'latin1');
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null;
}

/** The state of one budget: what was already read from git (by tree id and blob id) and how much of the budget is used. */
function openRead(project) {
  return { project, trees: new Map(), texts: new Map(), used: { links: 0, segments: 0, git: 0, entries: 0 } };
}

function spend(read, kind, amount = 1) {
  read.used[kind] += amount;
  if (read.used[kind] > BUDGET[kind]) throw new VerifyError('wrapper_unavailable', `the guarded paths need more than ${BUDGET[kind]} ${BUDGET_LABEL[kind]} and cannot be judged`);
}

/** A refusal for a way that reaches no content of the commit (absolute or outside target, cycle). */
const nowhere = (error, is) => Object.assign(error, { nowhere: is });

function gitBytes(read, args) {
  spend(read, 'git');
  const out = vb.gitPinned(read.project, args, { encoding: 'latin1', maxBuffer: GIT_OUTPUT_MAX_BYTES, overflow: false });
  if (out === null) throw new VerifyError('git_failed', 'cannot read an object of the commit');
  if (out === false) throw new VerifyError('wrapper_unavailable', `a listing or link text of the guarded paths is above ${GIT_OUTPUT_MAX_BYTES} bytes and cannot be judged`);
  return out;
}

/** The project's `--show-prefix` ('' or 'proj/' below the git root), with only the final line break removed. */
function showPrefix(project) {
  const out = vb.gitPinned(project, ['rev-parse', '--show-prefix'], { encoding: 'latin1' });
  if (out === null) throw new VerifyError('git_failed', 'cannot read the position of the project in the git work tree');
  const prefix = exactText(out.replace(/\n$/, ''));
  if (prefix === null) throw refused('.', 'lies in a project folder whose name is not valid UTF-8');
  return prefix;
}

/** The NUL-terminated records of a listing, counted against the budget before they are split. */
function listRecords(read, out) {
  if (out !== '' && !out.endsWith('\0')) throw new VerifyError('git_failed', 'a tree listing ends in the middle of an entry');
  let count = 0;
  for (let i = out.indexOf('\0'); i !== -1; i = out.indexOf('\0', i + 1)) count += 1;
  spend(read, 'entries', count);
  return splitNul(out);
}

/**
 * The entries of a tree as `{list, byName}` of `{mode, type, id, name}` (name null when not valid UTF-8); with `deep`, only the
 * links anywhere below it. Cached for the budget. A git failure is an error.
 */
function listTree(read, treeish, deep = false) {
  const key = `${deep ? 'r' : 'd'}:${treeish}`;
  const hit = read.trees.get(key);
  if (hit) return hit;
  const out = gitBytes(read, ['ls-tree', '--full-tree', '-z', ...(deep ? ['-r'] : []), treeish]);
  const records = listRecords(read, out);
  const kept = deep ? records.filter((rec) => rec.startsWith(`${SYMLINK_MODE} `)) : records;
  const list = kept.map((rec) => /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec)).filter(Boolean).map((m) => ({ mode: m[1], type: m[2], id: m[3], name: exactText(m[4]) }));
  const tree = { list, byName: new Map(list.map((e) => [e.name, e])) };
  read.trees.set(key, tree);
  return tree;
}

/**
 * Looks up the project-relative `rel` at `sha`, one folder at a time: `{entry}` (`{mode, type, id}` or null when absent), or
 * `{entry: null, blocked}` when a folder part is a link or a submodule. Resolved relative to the project, NOT to the git root (the
 * prefix is added here). Exact names (no pathspec or glob magic).
 */
function lookupEntry(read, sha, rel, prefix) {
  if (!sha) return { entry: null };
  const parent = path.posix.dirname(rel);
  const dir = path.posix.normalize(`${prefix}${parent === '.' ? '' : parent}`).replace(/^\.\/?$/, '').replace(/\/$/, '');
  let treeish = `${sha}:`;
  for (const name of dir === '' ? [] : dir.split('/')) {
    spend(read, 'segments');
    const e = listTree(read, treeish).byName.get(name);
    if (e && (e.mode === SYMLINK_MODE || e.mode === SUBMODULE_MODE)) return { entry: null, blocked: e.mode === SYMLINK_MODE ? 'a link' : 'a submodule' };
    if (!e || e.type !== 'tree') return { entry: null };
    treeish = e.id;
  }
  return { entry: listTree(read, treeish).byName.get(path.posix.basename(rel)) || null };
}

/** The entry of a guarded path, or null when absent; a path with a link or a submodule in its folder part cannot be judged. */
function treeEntry(read, sha, rel, prefix) {
  const found = lookupEntry(read, sha, rel, prefix);
  if (found.blocked) throw refused(rel, `has ${found.blocked} in its folder part and cannot be judged`);
  return found.entry;
}

/** The bytes (as latin1) of the link blob `id`, cached for the call. */
function linkBytes(read, id) {
  const hit = read.texts.get(id);
  if (hit !== undefined) return hit;
  const raw = gitBytes(read, ['cat-file', 'blob', id]);
  read.texts.set(id, raw);
  return raw;
}

/**
 * Classifies the entry `rel` at `sha`: `{kind: 'none'}` (not a symlink or absent), `{kind: 'target', target, plain, text}` or
 * `{kind: 'bad', why}` (a text above LINK_TEXT_MAX_BYTES or not valid UTF-8; an absolute, empty or unreadable target; a target
 * outside the project). `text` is exactly as stored and `target` is what it names. `plain` is what the text names without a final
 * line break: it is refused when it leaves the project and otherwise listed beside the target, on purpose the stricter side.
 */
function classifyLink(read, sha, rel, prefix) {
  const e = treeEntry(read, sha, rel, prefix);
  if (e === null || e.mode !== SYMLINK_MODE) return { kind: 'none' };
  const raw = linkBytes(read, e.id);
  if (raw.length > LINK_TEXT_MAX_BYTES) return { kind: 'bad', why: `a link text above ${LINK_TEXT_MAX_BYTES} bytes` };
  const text = exactText(raw);
  if (text === null) return { kind: 'bad', why: 'a link text that is not valid UTF-8' };
  if (text === '' || text.includes('\0') || path.isAbsolute(text)) return { kind: 'bad', why: 'an absolute, empty or unreadable target', nowhere: true };
  const resolve = (t) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), t));
  const escapes = (r) => r === '.' || r === '..' || r.startsWith('../');
  const resolved = resolve(text);
  const plain = resolve(text.replace(/\n$/, ''));
  if (escapes(resolved) || escapes(plain)) return { kind: 'bad', why: 'a target outside the project', nowhere: prefix === '' };
  return { kind: 'target', target: resolved.replace(/\/$/, ''), plain: plain.replace(/\/$/, ''), text };
}

/** The project-relative target of the symlink `rel` at `sha`, or null (not a symlink, or one that cannot be judged). */
function symlinkTarget(project, sha, rel, prefix = showPrefix(project)) {
  const c = classifyLink(openRead(project), sha, rel, prefix);
  return c.kind === 'target' ? c.target : null;
}

/** What `..` leaves must be a folder at this commit, as the file system demands; returns the path parts above it. */
function stepUp(walk, start, done) {
  if (done.length === 0) throw refused(start, 'is a symlink with a target outside the project');
  const left = treeEntry(walk.read, walk.sha, done.join('/'), walk.prefix);
  if (left === null || left.type !== 'tree') throw refused(start, 'is a symlink that uses ".." after something that is not a folder');
  return done.slice(0, -1);
}

/**
 * Resolves the link `start` segment by segment, the way the file system does, and adds every entry used to `walk.out`. A way that
 * leads back to itself, or passes more than SYMLINK_DEPTH links, is refused.
 * @returns {string} the project-relative path reached (no link in it)
 */
function followLink(walk, start) {
  const { read, sha, prefix, out } = walk;
  const seen = new Set();
  let done = start.split('/').slice(0, -1);
  const todo = [path.posix.basename(start)]; // a stack of this function: the next segment is the last element
  let hops = 0; // counted on its own: the limit holds without the state set
  while (todo.length > 0) {
    const seg = todo.pop();
    spend(read, 'segments');
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { done = stepUp(walk, start, done); continue; }
    const at = [...done, seg].join('/');
    const link = classifyLink(read, sha, at, prefix);
    if (link.kind === 'bad') throw nowhere(refused(at, `is a symlink with ${link.why}; a wrapper must not depend on a file outside the project`), link.nowhere === true);
    if (link.kind === 'none') { done = [...done, seg]; continue; }
    const state = JSON.stringify([at, todo]);
    if (seen.has(state)) throw nowhere(refused(start, 'is a symlink that leads back to itself'), true);
    if (hops >= SYMLINK_DEPTH) throw refused(start, `leads through more than ${SYMLINK_DEPTH} symlinks`);
    if (hops > 0) out.add(at); // the first link is the path judged here, listed by its caller
    seen.add(state);
    hops += 1;
    spend(read, 'links');
    if (todo.every((s) => s === '' || s === '.')) { out.add(link.target); out.add(link.plain); } // only a last step is an entry itself
    todo.push(...link.text.split('/').reverse());
  }
  if (done.length === 0) throw refused(start, 'is a symlink with a target outside the project');
  out.add(done.join('/'));
  return done.join('/');
}

/** One guarded path at one commit: a link is followed; below a folder every link is followed too. `walked` ends folder cycles. */
function judgeEntry(walk, rel, walked) {
  const at = plainPath(rel);
  const entry = treeEntry(walk.read, walk.sha, at, walk.prefix);
  if (entry === null || walked.has(at)) return;
  walked.add(at);
  if (entry.mode === SYMLINK_MODE) { judgeEntry(walk, followLink(walk, at), walked); return; }
  if (entry.type !== 'tree') return;
  for (const e of listTree(walk.read, entry.id, true).list) {
    if (e.name === null) throw refused(at, 'holds a symlink whose name is not valid UTF-8');
    judgeInner(walk, `${at}/${e.name}`, walked);
  }
}

/** A link below a judged folder; a tolerant walk goes on past one that reaches no content. */
function judgeInner(walk, rel, walked) {
  try { judgeEntry(walk, rel, walked); } catch (e) {
    if (!walk.tolerant || e.nowhere !== true) throw e;
  }
}

/**
 * git does not match `x/` or `x/.` against a file or link `x`, so such a guard path is listed in its plain form too: always for
 * `x/.`, and for `x/` unless it is a folder (or absent) at every commit. The path `.` alone stays as written.
 */
function addPlainForm(read, commits, prefix, guard, out) {
  const dotted = /\/\.\/*$/.test(guard);
  if (!dotted && !guard.endsWith('/')) return;
  const at = plainPath(guard);
  if (at === '.') return;
  const folder = (sha) => { const e = treeEntry(read, sha, at, prefix); return e === null || e.type === 'tree'; };
  if (dotted || !commits.every(folder)) out.add(at);
}

/**
 * The paths whose change between merge-base and HEAD is a wrapper change (FR-008): the declared `guard_paths` (each with every
 * entry it uses, checked at each of `shas`: link targets, links met on the way, links below a guarded folder) and every declared
 * wrapper `dir` (a directory covers every file below it). Sorted, unique. A guarded path that cannot be judged (a link or a
 * submodule in its folder part, a target that is absolute, empty or outside the project, too many links, a cycle, a name or text
 * that is not valid UTF-8, a used-up budget) throws wrapper_unavailable (never a silently shorter list). Each commit is judged on
 * its own, with its own budget. The files of `dir` are the
 * ones the runner exports; a symlink inside `dir` that leaves it is refused by assertSource.
 * @param {{guardPaths: string[], dirs: string[]}} policy from wrapperPolicy
 * @param {(string|null)[]} shas the commits whose trees are searched
 */
function effectiveGuardPaths(project, policy, shas) {
  const out = new Set([...(policy.dirs || []), ...policy.guardPaths]);
  const commits = policy.guardPaths.length === 0 ? [] : shas.filter(Boolean);
  if (commits.length === 0) return [...out].sort();
  const prefix = showPrefix(project);
  for (const sha of commits) {
    const read = openRead(project);
    const walked = new Set();
    for (const g of policy.guardPaths) judgeEntry({ read, sha, prefix, out }, g, walked);
    for (const g of policy.guardPaths) addPlainForm(read, [sha], prefix, g, out);
  }
  return [...out].sort();
}

/**
 * The base entry of a declared guarded path: `[rel, reached, id, mode]` for the path itself, or for the link, submodule or file that
 * stands on the way to it; `[rel, 'absent']` otherwise. One git call per part, no folder listed.
 */
function declaredEntry(project, sha, rel, prefix) {
  const parts = `${prefix}${rel}`.split('/').filter((s) => s !== '' && s !== '.');
  for (let n = 1; n <= parts.length; n += 1) {
    const at = parts.slice(0, n).join('/');
    const out = vb.gitPinned(project, ['ls-tree', '-z', '--full-tree', sha, '--', at]);
    if (out === null) throw new VerifyError('git_failed', 'cannot read a guarded entry at the merge-base');
    const m = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(out);
    if (m === null) break;
    if (m[1] !== '040000' || n === parts.length) return [rel, at, m[2], m[1]];
  }
  return [rel, 'absent'];
}

/** Every entry the declared guarded paths use at an unjudgeable base, or null when the walk cannot name all of them. */
function reachedAtBase(project, sha, guards, prefix) {
  const out = new Set();
  for (const g of guards) {
    try { judgeEntry({ read: openRead(project), sha, prefix, out, tolerant: true }, g, new Set()); } catch (e) {
      if (!(e instanceof VerifyError) || e.reason !== 'wrapper_unavailable') throw e;
      if (e.nowhere !== true) return null;
    }
  }
  return [...out];
}

function entryOf(read, sha, rel, prefix) {
  const found = lookupEntry(read, sha, plainPath(rel), prefix);
  if (found.blocked !== undefined) return declaredEntry(read.project, sha, plainPath(rel), prefix);
  return found.entry ? [rel, found.entry.id, found.entry.mode] : [rel, 'absent'];
}

/**
 * The content of the guarded paths at an unjudgeable base, by ids (never the commit id): the declared paths, wrapper dirs, every
 * path HEAD uses and everything the base walk can still name. When it cannot name all of it, the whole base tree (the stricter side).
 */
function baseBinding(project, sha, policy, headPaths, prefix) {
  const reached = reachedAtBase(project, sha, policy.guardPaths, prefix);
  if (reached !== null) {
    try {
      const read = openRead(project);
      return [...new Set([...policy.guardPaths, ...(policy.dirs || []), ...headPaths, ...reached])].sort().map((p) => entryOf(read, sha, p, prefix));
    } catch (e) {
      if (!(e instanceof VerifyError) || e.reason !== 'wrapper_unavailable') throw e;
    }
  }
  const tree = vb.gitPinned(project, ['rev-parse', '--verify', `${sha}^{tree}`]);
  if (tree === null) throw new VerifyError('git_failed', 'cannot read the tree of the merge-base');
  return { whole_tree: tree.trim() };
}

/**
 * The merge-base cannot be judged while HEAD can: that is always a change of the wrapper files. The value binds the guarded paths
 * HEAD declares, every guarded entry at HEAD (`headPaths`), the changed files (`changed`: their entries) and the guarded content at
 * the base; its own key keeps it apart from every other change. Nothing is left out. `wholeBase`: the whole base tree is bound.
 * @param {{base: object, head: object}} policies wrapperPolicy of the judging config and of the HEAD config
 * @returns {{text: string, wholeBase: boolean}}
 */
function unjudgedBaseText(project, baseSha, headSha, policies, headPaths, changed) {
  const prefix = showPrefix(project);
  const read = openRead(project);
  const head = headPaths.map((p) => entryOf(read, headSha, p, prefix));
  const declared = { guard_paths: policies.head.guardPaths, dirs: policies.head.dirs };
  const base = baseBinding(project, baseSha, policies.base, headPaths, prefix);
  return { text: vb.canon({ wrapper_files_base_unjudged: { declared, head, changed, base } }), wholeBase: base.whole_tree !== undefined };
}

/** Does a guarded entry (a path of the effective list of HEAD) hold `rel`: the file itself or a folder above it? */
function covers(paths, rel) {
  return paths.map(plainPath).some((p) => p === '.' || p === rel || rel.startsWith(`${p}/`));
}

/** Why a commit cannot be judged, bounded; a message of the judge names paths and limits, never file contents. */
const whyUnjudged = (e) => String(e.message).slice(0, WHY_MAX);

/** Is `at` a link, behind a link or submodule, or a folder with a link below it, at `sha`? */
function throughLink(read, sha, at, prefix) {
  const { entry, blocked } = lookupEntry(read, sha, at, prefix);
  if (blocked !== undefined) return true;
  if (entry === null) return false;
  if (entry.mode === SYMLINK_MODE) return true;
  return entry.type === 'tree' && listTree(read, entry.id, true).list.some((e) => e.mode === SYMLINK_MODE);
}

/** True when one of `rels` is reached through a link at one of the commits (see throughLink); any failure counts as true. */
function anyThroughLink(project, shas, rels) {
  try {
    const read = openRead(project);
    const prefix = showPrefix(project);
    return rels.some((rel) => shas.some((sha) => throughLink(read, sha, plainPath(rel), prefix)));
  } catch (_e) { return true; }
}

/**
 * Bootstrap (the PR supplies the wrapper): the fingerprint the mandatory disposition covers = the config-change
 * fingerprint plus the HEAD content id of every guarded wrapper file or directory, so a later commit that swaps the wrapper
 * script (or adds a neighbour) invalidates an earlier disposition. Unchanged when the head has no such path.
 * A listed path behind a link holds no entry of its own: the entries really used are listed beside it.
 * @returns {string} fingerprint
 */
function bootstrapFingerprint(project, headSha, policy, configFingerprint) {
  const paths = effectiveGuardPaths(project, policy, [headSha]);
  if (paths.length === 0) return configFingerprint;
  const read = openRead(project);
  const prefix = showPrefix(project);
  const entries = paths.map((p) => { const e = lookupEntry(read, headSha, p, prefix).entry; return [p, e ? e.id : 'absent']; });
  return fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, vb.canon({ bootstrap_config: configFingerprint, wrapper_files: entries }));
}

module.exports = { SYMLINK_MODE, quote, showPrefix, openRead, lookupEntry, symlinkTarget, effectiveGuardPaths, anyThroughLink, bootstrapFingerprint, unjudgedBaseText, whyUnjudged, covers };
