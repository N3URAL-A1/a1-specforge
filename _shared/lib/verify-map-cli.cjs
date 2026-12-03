'use strict';

// `a1-tools verify map init | check | sync` (spec 033, FR-003, FR-009). No LLM step, no environment read.
//   init [--write]        prints the proposed map (one `proposed: true` entry per dispatcher group, no `reach`);
//                         `--write` creates it and exits 1 with the file byte-unchanged when a map already exists.
//   check                 read-only; reports `stale`, `missing` and `proposed` (entries still without reach) as JSON, exit 1 on any of them,
//                         0 when clean. `uncovered` lists CLI files (`_shared/**/*.cjs`) no entry maps and `load_only` the files covered by
//                         `load_only` globs only (proves they load, not what they do): both are reports, never an exit 1.
//   sync [--prune]        adds `proposed: true` entries for `missing` features; removes stale entries only with --prune.
// Exit 0 ok, 1 findings / map exists, 2 usage, no map, bad map, unsupported kind, no dispatcher.

const fs = require('fs');
const path = require('path');
const { parseFlags, writeTextAtomic } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { VerifyError } = require('./verify-base.cjs');
const { loadFeatureMap, readFeatureConfig, readProjectConfig, pathMatches, uncoveredCliFiles, loadOnlyFiles, SCHEMA_VERSION } = require('./verify-feature-map.cjs');
const { deriveGroups, DISPATCHER } = require('./verify-map-derive.cjs');

const KNOWN_FLAGS = { project: 'string', write: 'bool', prune: 'bool' };
const MAX_ARG_LENGTH = 4096;
const MAX_WALK_FILES = 200000;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const USAGE = 'usage: a1-tools verify map (init [--write] | check | sync [--prune]) [--project <dir>]';

const out = (code, record) => emitExit(code, `${JSON.stringify(record)}\n`, '');
const fail = (reason, message) => emitExit(2, `${JSON.stringify({ ok: false, error: reason, message })}\n`, `verify: ${reason}: ${message}\n`);

function parseArgs(sub, args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  if (flags._.length > 0) throw new VerifyError('usage', `unexpected argument ${JSON.stringify(flags._[0])}`);
  if (flags.project !== undefined && (typeof flags.project !== 'string' || flags.project === '' || flags.project.length > MAX_ARG_LENGTH || flags.project.includes('\0'))) {
    throw new VerifyError('usage', '--project needs a plain value');
  }
  if (flags.write && sub !== 'init') throw new VerifyError('usage', '--write belongs to `verify map init`');
  if (flags.prune && sub !== 'sync') throw new VerifyError('usage', '--prune belongs to `verify map sync`');
  return { project: path.resolve(process.cwd(), flags.project || '.'), write: flags.write === true, prune: flags.prune === true };
}

/** Repo-relative file list (sorted, no .git / node_modules); the universe for `paths` matching. */
function listFiles(root) {
  const files = [];
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (_e) { return; }
    for (const e of entries) {
      if (files.length >= MAX_WALK_FILES) return;
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(r); } else files.push(r);
    }
  };
  walk('');
  return files.sort();
}

/** reach[0]: a repo-relative (or absolute) path that exists, or an executable found on PATH. */
function reachResolvable(project, exe) {
  if (exe.includes('/')) return fs.existsSync(path.resolve(project, exe));
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean).some((dir) => {
    try { fs.accessSync(path.join(dir, exe), fs.constants.X_OK); return fs.statSync(path.join(dir, exe)).isFile(); } catch (_e) { return false; }
  });
}

function staleFindings(project, features, files) {
  const found = [];
  for (const f of features) {
    const reasons = [];
    const hits = (g) => files.some((file) => pathMatches(g, file));
    if (![...f.paths, ...(f.load_only || [])].some(hits)) reasons.push('paths_match_nothing');
    for (const g of f.load_only || []) if (!hits(g)) reasons.push('load_only_matches_nothing');
    if (f.reach && !reachResolvable(project, f.reach[0])) reasons.push('reach_unresolvable');
    if (reasons.length > 0) found.push(Object.freeze({ id: f.id, reasons: Object.freeze(reasons) }));
  }
  return found;
}

/** A group is missing when one of its derived paths is matched by no entry; a group without feature code has nothing to cover. */
function missingFindings(features, groups) {
  const found = [];
  for (const { group, paths } of groups) {
    const uncovered = paths.filter((p) => !features.some((f) => [...f.paths, ...(f.load_only || [])].some((g) => pathMatches(g, p))));
    if (uncovered.length > 0) found.push(Object.freeze({ group, paths: Object.freeze(uncovered) }));
  }
  return found;
}

function proposedEntry(group, paths, taken) {
  let id = group;
  for (let n = 2; taken.has(id); n += 1) id = `${group}-${n}`;
  taken.add(id);
  return Object.freeze({ id, title: `a1-tools ${group}`, kind: 'cli', paths: Object.freeze([...paths]), proposed: true });
}

const serialize = (map) => `${JSON.stringify(map, null, 2)}\n`;
const mapPathOf = (project, cfg) => path.resolve(project, readFeatureConfig(cfg).feature_map);

function requireGroups(project) {
  const groups = deriveGroups(project);
  if (groups === null) throw new VerifyError('no_dispatcher', `${DISPATCHER} not found in ${project}`);
  return groups;
}

function cmdInit(opts) {
  const cfg = readProjectConfig(opts.project);
  const file = mapPathOf(opts.project, cfg);
  const taken = new Set();
  const map = { schema_version: SCHEMA_VERSION, features: requireGroups(opts.project).map((g) => proposedEntry(g.group, g.paths, taken)) };
  if (!opts.write) return out(0, { ok: true, written: false, path: file, map });
  let exists = true;
  try { fs.lstatSync(file); } catch (_e) { exists = false; }
  if (exists) return out(1, { ok: false, error: 'map_exists', message: 'a feature map already exists; change it only through `verify map sync`', path: file });
  writeTextAtomic(file, serialize(map));
  return out(0, { ok: true, written: true, path: file, map });
}

function loadOrThrow(opts) {
  const loaded = loadFeatureMap(opts.project, readProjectConfig(opts.project));
  if (loaded === null) throw new VerifyError('no_map', 'no feature map found; create one with `verify map init --write`');
  return loaded;
}

function cmdCheck(opts) {
  const { path: file, map } = loadOrThrow(opts);
  const stale = staleFindings(opts.project, map.features, listFiles(opts.project));
  const missing = missingFindings(map.features, requireGroups(opts.project));
  const proposed = map.features.filter((f) => f.proposed === true).map((f) => f.id);
  const uncovered = uncoveredCliFiles(map.features, listFiles(opts.project));
  const loadOnly = [...new Set(map.features.flatMap((f) => loadOnlyFiles(f, listFiles(opts.project))))].sort(); // a map gap, never an exit 1
  const clean = stale.length === 0 && missing.length === 0 && proposed.length === 0;
  return out(clean ? 0 : 1, { ok: clean, path: file, stale, missing, proposed, uncovered, load_only: loadOnly });
}

function cmdSync(opts) {
  const { path: file, map } = loadOrThrow(opts);
  const stale = staleFindings(opts.project, map.features, listFiles(opts.project));
  const missing = missingFindings(map.features, requireGroups(opts.project));
  const removeIds = new Set(opts.prune ? stale.filter((s) => s.reasons.some((r) => r !== 'load_only_matches_nothing')).map((s) => s.id) : []) // a dead load_only glob is the owner's fix, never a reason to drop the entry;
  const kept = map.features.filter((f) => !removeIds.has(f.id));
  const taken = new Set(kept.map((f) => f.id));
  const added = missing.map((m) => proposedEntry(m.group, m.paths, taken));
  const changed = added.length > 0 || removeIds.size > 0;
  if (changed) writeTextAtomic(file, serialize({ schema_version: SCHEMA_VERSION, features: [...kept, ...added] }));
  return out(0, { ok: true, path: file, changed, added: added.map((e) => e.id), removed: [...removeIds], stale_kept: opts.prune ? [] : stale.map((s) => s.id) });
}

const COMMANDS = Object.freeze({ init: cmdInit, check: cmdCheck, sync: cmdSync });

/** @param {string[]} args arguments after `verify map` */
function cmdVerifyMap(args) {
  const [sub, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, sub || '')) return emitExit(2, '', `${USAGE}\n`);
  try {
    return COMMANDS[sub](parseArgs(sub, rest));
  } catch (e) {
    if (e instanceof VerifyError) return fail(e.reason, e.message);
    return fail('internal', e.message);
  }
}

module.exports = { cmdVerifyMap, listFiles, reachResolvable, staleFindings, missingFindings };
