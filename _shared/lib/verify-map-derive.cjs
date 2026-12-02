'use strict';

// Deterministic feature derivation for `verify map init|check|sync` (spec 033, FR-003, FR-009).
//
// Reads the TEXT of `_shared/a1-tools.cjs` (never executes it, never reads the environment):
// every `group === '<g>'` branch of the dispatcher is one command group; the group's feature code is
//   (a) the modules named by `require(path.join(__dirname, 'lib', '<m>.cjs'))` inside that branch,
//   (b) `_shared/lib/<g>-*.cjs` and `_shared/lib/<g>.cjs`, and `_shared/lib/help-<g>.cjs`, when the file exists.
// Shared helpers (io.cjs, emit-exit.cjs, ...) are named in no branch of their own group and carry no group
// prefix, so they are not feature code. Output is sorted and deep-frozen: two runs give identical results.

const fs = require('fs');
const path = require('path');

const DISPATCHER = '_shared/a1-tools.cjs';
const LIB_DIR = '_shared/lib';
const MAX_DISPATCHER_BYTES = 4 * 1024 * 1024;
const GROUP_RE = /group === '([a-z0-9]+(?:-[a-z0-9]+)*)'/g;
const CHAIN_END_RE = /\n {4}\} else \{\n|\n {2}\} catch/;
const REQUIRE_RE = /require\(path\.join\(__dirname, 'lib', '([A-Za-z0-9._-]+\.cjs)'\)\)/g;

/** Splits the dispatcher text into `{group, body}` branches; the body runs to the next group branch. */
function splitBranches(text) {
  const heads = [];
  for (const m of text.matchAll(GROUP_RE)) heads.push({ group: m[1], start: m.index });
  return heads.map((h, i) => {
    const raw = text.slice(h.start, i + 1 < heads.length ? heads[i + 1].start : text.length);
    const end = raw.search(CHAIN_END_RE); // the closing `} else {` / `} catch` of the dispatcher chain ends the last branch
    return { group: h.group, body: end < 0 ? raw : raw.slice(0, end) };
  });
}

function libFiles(project) {
  try { return fs.readdirSync(path.join(project, LIB_DIR)).filter((f) => f.endsWith('.cjs')).sort(); } catch (_e) { return []; }
}

/**
 * @param {string} project absolute repo root
 * @returns {ReadonlyArray<Readonly<{group: string, paths: ReadonlyArray<string>}>>|null} null when the project has no dispatcher
 */
function deriveGroups(project) {
  const file = path.join(project, DISPATCHER);
  let st;
  try { st = fs.statSync(file); } catch (_e) { return null; }
  if (!st.isFile() || st.size > MAX_DISPATCHER_BYTES) return null;
  const files = libFiles(project);
  const byGroup = new Map();
  for (const { group, body } of splitBranches(fs.readFileSync(file, 'utf8'))) {
    const set = byGroup.get(group) || new Set();
    for (const m of body.matchAll(REQUIRE_RE)) if (files.includes(m[1])) set.add(`${LIB_DIR}/${m[1]}`);
    for (const f of files) {
      if (f === `${group}.cjs` || f === `help-${group}.cjs` || f.startsWith(`${group}-`)) set.add(`${LIB_DIR}/${f}`);
    }
    byGroup.set(group, set);
  }
  return Object.freeze([...byGroup.keys()].sort().map((group) => Object.freeze({ group, paths: Object.freeze([...byGroup.get(group)].sort()) })));
}

module.exports = { DISPATCHER, deriveGroups, splitBranches };
