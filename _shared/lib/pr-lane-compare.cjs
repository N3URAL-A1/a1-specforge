'use strict';

// `pr lane` (spec 059, review round 2): the independent check against GitHub. After the local squash diff says `docs`, the compare of GitHub
// (`gh api repos/<o>/<n>/compare/<live tip>...<head>`) must list exactly the same path set, and every path must pass the same path and allowlist
// rules. This closes forged objects in the host store (the local diff is then a second opinion) and PR code that is already on main.
//   compare_unreadable  the call failed, is not strict JSON, `files` is missing or holds 300 or more entries (the API caps there), an entry has
//                       no string `filename`, a `previous_filename` that is not a string, or a `status` other than added/modified/removed/renamed;
//   compare_mismatch    a path outside the allowlist (or an invalid one) in GitHub's list, or GitHub's path set differs from the local one.
// Renames: GitHub reports one `renamed` entry (filename + previous_filename), the local diff (--no-renames) a D and an A; both paths are in the set.

const { isInvalidPath, inAllowlist } = require('./pr-lane-classify.cjs');

const COMPARE_FILE_CAP = 300; // the compare API lists at most 300 files: 300 or more means the list may be cut short
const OK_STATUS = Object.freeze(new Set(['added', 'modified', 'removed', 'renamed']));

/** The paths of one compare entry (filename and previous_filename), or null when the entry has the wrong shape. */
function entryPaths(f) {
  if (f === null || typeof f !== 'object' || typeof f.filename !== 'string' || !OK_STATUS.has(f.status)) return null;
  if (f.previous_filename === undefined) return [f.filename];
  return typeof f.previous_filename === 'string' ? [f.filename, f.previous_filename] : null;
}

/** The set of paths GitHub lists, or null for any malformed answer (see compare_unreadable). */
function githubPaths(doc) {
  if (doc === null || !Array.isArray(doc.files) || doc.files.length >= COMPARE_FILE_CAP) return null;
  const lists = doc.files.map(entryPaths);
  return lists.some((l) => l === null) ? null : new Set(lists.flat());
}

const sameSet = (a, b) => a.size === b.size && [...a].every((p) => b.has(p));

/**
 * '' when GitHub agrees with the local diff, else the reason.
 * @param {object|null} doc the parsed answer of the compare call (null when the call failed or was not a JSON object)
 * @param {ReadonlyArray<{paths: Buffer[]}>} entries the local diff entries (already classified as docs)
 */
function compareProblem(doc, entries) {
  const remote = githubPaths(doc);
  if (remote === null) return 'compare_unreadable';
  if ([...remote].some((p) => isInvalidPath(p) || !inAllowlist(p))) return 'compare_mismatch';
  const local = new Set(entries.flatMap((e) => e.paths.map((p) => Buffer.from(p).toString('utf8'))));
  return sameSet(remote, local) ? '' : 'compare_mismatch';
}

module.exports = { compareProblem, COMPARE_FILE_CAP };
