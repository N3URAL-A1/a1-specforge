'use strict';

// product edit: replace a feature's depends_on, title, spec_path or plan_path, or a milestone's target (spec 028
// FR-026/FR-027, spec 049). `product feature-init` on an existing feature.md reuses the path planner and commit below.

const path = require('path');
const { parseFlags, nowIso, fail, serializeNestedFrontmatter, parseNestedFrontmatter } = require('./io.cjs');
const { emitExitWithLock, acquireReservationsLock, failWithLock, writeAllOrNothing } = require('./locks.cjs');
const { usage } = require('./help.cjs');
const { productMirrorHook } = require('./vault-product-hook.cjs');
const { productDirFromFlags, buildRoadmapWritesWithChangelog, featureMdWrite, parseRoadmapFile, assertSlug } = require('./product-txn.cjs');
const { readProductFeature } = require('./product-derived.cjs');

const TARGET_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const EDIT_WHY = 'via product edit';
const PATH_FIELDS = { 'spec-path': 'spec_path', 'plan-path': 'plan_path' };

function parseIdList(value) {
  const ids = String(value).split(',').map((v) => v.trim()).filter((v) => v !== '');
  return [...new Set(ids)];
}

/** True when `from` reaches `target` over depends_on edges (iterative DFS). */
function reaches(graph, from, target) {
  const seen = new Set();
  const stack = [from];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const dep of graph.get(cur) || []) stack.push(dep);
  }
  return false;
}

function sameList(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Validate a new depends_on list for `id`; returns an error text or null. */
function dependsOnError(features, id, deps) {
  const known = new Set(features.map((f) => f.id));
  const unknown = deps.filter((d) => !known.has(d));
  if (unknown.length > 0) return `unknown feature id(s) in --depends-on: ${unknown.join(', ')}`;
  const cancelled = deps.filter((d) => features.some((f) => f.id === d && f.status === 'cancelled'));
  if (cancelled.length > 0) return `--depends-on names cancelled feature(s): ${cancelled.join(', ')} (a cancelled feature never completes; remove it from the list)`;
  if (deps.includes(id)) return `feature '${id}' cannot depend on itself`;
  const graph = new Map(features.map((f) => [f.id, f.id === id ? deps : (f.depends_on || [])]));
  const cyc = deps.find((d) => reaches(graph, d, id));
  return cyc ? `dependency cycle: '${cyc}' already depends on '${id}' (directly or through others)` : null;
}

/** Error text when `title` would not survive the write path byte for byte, else null (spec 049 D3). */
function titleError(title) {
  if (typeof title !== 'string' || title === '' || title.trim() === '') return '--title must not be empty';
  if (title !== title.trim()) return '--title must not have leading or trailing whitespace';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(title)) return '--title must not contain a line break or other control character';
  if (title.startsWith('--')) return `--title value ${JSON.stringify(title)} looks like a flag (a value was probably forgotten)`;
  const serialized = serializeNestedFrontmatter({ title }, ['title']);
  const back = parseNestedFrontmatter(`---\n${serialized}\n---\n`).fm.title;
  if (back !== title) return `--title ${JSON.stringify(title)} does not read back as the same text from frontmatter (it would become ${JSON.stringify(back)})`;
  return null;
}

/** Plan for `--by <id> --title <text>`; the title was validated by titleError already. */
function planTitleEdit(roadmapFm, features, flags) {
  const f = features.find((x) => x.id === flags.by);
  if (!f) return { error: `feature '${flags.by}' not found` };
  if (f.title === flags.title) return { unchanged: true, feature: flags.by };
  const updatedFeatures = features.map((x) => (x.id === flags.by ? { ...x, title: flags.title } : x));
  return {
    updatedFm: { ...roadmapFm, features: updatedFeatures },
    what: `feature '${flags.by}' title set to ${JSON.stringify(flags.title)}`,
    featureId: flags.by,
    featureMdPatch: { title: flags.title },
  };
}

/** Error text when `value` is not a storable relative path for `--<flag>`, else null. The literal "null" clears the field. */
function pathValueError(flag, value) {
  if (typeof value !== 'string' || value.trim() === '') return `--${flag} must not be empty`;
  if (value === 'null') return null;
  if (value !== value.trim()) return `--${flag} must not have leading or trailing whitespace`;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F]/.test(value)) return `--${flag} must not contain a line break or other control character`;
  if (value.startsWith('--')) return `--${flag} value ${JSON.stringify(value)} looks like a flag (a value was probably forgotten)`;
  if (value.includes('\\')) return `--${flag} must not contain a backslash, got ${JSON.stringify(value)}`;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return `--${flag} must be a relative path, got ${JSON.stringify(value)}`;
  if (value.split('/').includes('..')) return `--${flag} must not contain a ".." segment, got ${JSON.stringify(value)}`;
  const serialized = serializeNestedFrontmatter({ path: value }, ['path']);
  const back = parseNestedFrontmatter(`---\n${serialized}\n---\n`).fm.path;
  return back === value ? null : `--${flag} ${JSON.stringify(value)} does not read back as the same text from frontmatter`;
}

/** { spec_path?, plan_path? } for the path flags present in `flags` (validated before by pathValueError). */
function pathPatch(flags) {
  return Object.fromEntries(Object.entries(PATH_FIELDS)
    .filter(([flag]) => flag in flags)
    .map(([flag, field]) => [field, flags[flag] === 'null' ? null : flags[flag]]));
}

/** Plan that sets the path fields of one feature; unchanged only when ROADMAP.md and feature.md both hold the values. */
function planPathEdit(dir, roadmapFm, id, patch) {
  const features = Array.isArray(roadmapFm.features) ? roadmapFm.features : [];
  const f = features.find((x) => x.id === id);
  if (!f) return { error: `feature '${id}' not found` };
  const featureMd = readProductFeature(dir, id);
  const holds = (fm) => Object.entries(patch).every(([k, v]) => (fm[k] === undefined ? null : fm[k]) === v);
  if (holds(f) && (!featureMd || holds(featureMd.fm))) return { unchanged: true, feature: id };
  const set = Object.entries(patch).map(([k, v]) => `${k} set to ${JSON.stringify(v)}`).join(', ');
  return {
    updatedFm: { ...roadmapFm, features: features.map((x) => (x.id === id ? { ...x, ...patch } : x)) },
    what: `feature '${id}' ${set}`,
    featureId: id,
    featureMdPatch: patch,
  };
}

/** index.json is derived before feature.md is rewritten and falls back to it for a null path, so a cleared
 * field is set to null in the pending index.json content. Returns a new list. */
function applyCleared(writes, dir, plan) {
  const cleared = Object.entries(plan.featureMdPatch || {}).filter(([k, v]) => v === null && Object.values(PATH_FIELDS).includes(k));
  if (cleared.length === 0) return writes;
  const indexFile = path.join(dir, 'index.json');
  return writes.map((w) => {
    if (w.target !== indexFile) return w;
    const index = JSON.parse(w.content);
    const features = index.features.map((f) => (f.id === plan.featureId ? { ...f, ...Object.fromEntries(cleared) } : f));
    return { ...w, content: JSON.stringify({ ...index, features }, null, 2) + '\n' };
  });
}

/** Write one plan in one all-or-nothing transaction (or report unchanged), release the lock and exit. */
function commitPlan({ dir, lockPath, roadmap, plan, why, command }) {
  if (plan.error) failWithLock(lockPath, `${command}: ${plan.error}`);
  if (plan.unchanged) {
    return emitExitWithLock(lockPath, 0, JSON.stringify({ status: 'unchanged', ...plan }, null, 2) + '\n', '');
  }
  const updatedFm = { ...plan.updatedFm, updated: nowIso().slice(0, 10) };
  const built = buildRoadmapWritesWithChangelog(dir, updatedFm, roadmap.body, plan.what, why, lockPath).writes;
  const md = plan.featureId ? featureMdWrite(dir, plan.featureId, plan.featureMdPatch) : null;
  const writes = applyCleared(md === null ? built : [...built, md], dir, plan);
  const vaultMirror = writeAllOrNothing(lockPath, writes, command, productMirrorHook(dir));
  const out = { status: 'OK', edited: plan.what, files_written: writes.map((w) => w.target), vault_mirror: vaultMirror };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

/** Returns { updatedFm, what, featureMdPatch, featureId } or { unchanged } or { error }. */
function planEdit(dir, roadmapFm, flags) {
  if (Object.keys(PATH_FIELDS).some((flag) => flag in flags)) return planPathEdit(dir, roadmapFm, flags.by, pathPatch(flags));
  const features = Array.isArray(roadmapFm.features) ? roadmapFm.features : [];
  if ('title' in flags) return planTitleEdit(roadmapFm, features, flags);
  if (flags.milestone !== undefined) {
    const milestones = Array.isArray(roadmapFm.milestones) ? roadmapFm.milestones : [];
    const m = milestones.find((x) => x.id === flags.milestone);
    if (!m) return { error: `milestone '${flags.milestone}' not found` };
    const target = flags.target === 'null' ? null : flags.target;
    if (target !== null && !TARGET_RE.test(String(target))) return { error: `--target must be YYYY-MM (month 01-12) or null, got ${JSON.stringify(flags.target)}` };
    if ((m.target === undefined ? null : m.target) === target) return { unchanged: true, milestone: flags.milestone };
    const updatedMilestones = milestones.map((x) => (x.id === flags.milestone ? { ...x, target } : x));
    return { updatedFm: { ...roadmapFm, milestones: updatedMilestones }, what: `milestone '${flags.milestone}' target set to ${target === null ? 'null' : target}` };
  }
  const f = features.find((x) => x.id === flags.by);
  if (!f) return { error: `feature '${flags.by}' not found` };
  const deps = parseIdList(flags['depends-on']);
  const err = dependsOnError(features, flags.by, deps);
  if (err) return { error: err };
  if (sameList(Array.isArray(f.depends_on) ? f.depends_on : [], deps)) return { unchanged: true, feature: flags.by };
  const updatedFeatures = features.map((x) => (x.id === flags.by ? { ...x, depends_on: deps } : x));
  return {
    updatedFm: { ...roadmapFm, features: updatedFeatures },
    what: `feature '${flags.by}' depends_on set to [${deps.join(', ')}]`,
    featureId: flags.by,
    featureMdPatch: { depends_on: deps },
  };
}

/** --title / --spec-path / --plan-path mode: exclusive with every other mode flag, needs --by, value validated
 * before the lock is taken. */
function checkSingleFieldMode(flags, flag) {
  const others = ['title', 'spec-path', 'plan-path', 'depends-on', 'milestone', 'target'].filter((k) => k !== flag && k in flags);
  if (others.length > 0) fail(`product edit: --${flag} cannot be combined with ${others.map((k) => `--${k}`).join(', ')} (one field per call)`);
  if (flags.by === undefined) fail(`product edit: --${flag} requires --by <feature-id>`);
  const err = flag === 'title' ? titleError(flags.title) : pathValueError(flag, flags[flag]);
  if (err) fail(`product edit: ${err}`);
}

function cmdProductEdit(args) {
  const flags = parseFlags(args, {
    by: 'value', 'depends-on': 'value', title: 'value', 'spec-path': 'value', 'plan-path': 'value',
    milestone: 'value', target: 'value', dir: 'value',
  });
  const usageText = 'product edit requires either --by <feature-id> --depends-on <ids>, --by <feature-id> --title <text>, '
    + '--by <feature-id> --spec-path|--plan-path <p|null> or --milestone <m-slug> --target <YYYY-MM|null>';
  const single = ['title', 'spec-path', 'plan-path'].find((k) => k in flags);
  if (single) checkSingleFieldMode(flags, single);
  if (flags._.length > 0) {
    fail(`product edit: unexpected extra argument(s) ${JSON.stringify(flags._)}${'title' in flags ? ' (quote a multi-word --title)' : ''}`);
  }
  const featureMode = flags.by !== undefined || flags['depends-on'] !== undefined;
  const milestoneMode = flags.milestone !== undefined || flags.target !== undefined;
  if (featureMode === milestoneMode) usage(usageText);
  if (featureMode && !single && (flags.by === undefined || flags['depends-on'] === undefined)) usage(usageText);
  if (milestoneMode && (flags.milestone === undefined || flags.target === undefined)) usage(usageText);
  if (featureMode) assertSlug(flags.by, 'feature-id');
  if (milestoneMode) assertSlug(flags.milestone, 'milestone');
  const dir = productDirFromFlags(flags);
  const lockPath = acquireReservationsLock(path.join(dir, '.product-stage.lock.json'));
  const roadmap = parseRoadmapFile(dir);
  if (!roadmap) failWithLock(lockPath, `product edit: ${path.join(dir, 'ROADMAP.md')} not found`);
  const plan = planEdit(dir, roadmap.fm, flags);
  return commitPlan({ dir, lockPath, roadmap, plan, why: EDIT_WHY, command: 'product edit' });
}

module.exports = { cmdProductEdit, pathValueError, pathPatch, planPathEdit, commitPlan };
