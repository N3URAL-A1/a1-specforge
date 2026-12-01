'use strict';
// ci-audit-rules — the rule table and detectors of `a1-tools ci audit` (spec 036-ci-cost-guard FR-006).
// Loaded by ci-audit.cjs as the rules hook: evaluate(workflow) -> finding[] (see the hook contract in
// the header of ci-audit.cjs). Pure: no file, process or network access, no input mutation.
//
// Every detector is registered on exactly one line of DETECTORS that ends in `// ci-rule:<ID>`. The
// mutation suite (parts/30-mutation.sh) comments that line out in a copy and expects exactly that
// id's red case to go quiet, so keep one detector per line and the marker at the end of it.
// CI-009 (no workflow files) is raised by the audit shell, not here; it is in RULES for the table.

const { lineOf, entryOf } = require('./ci-yaml.cjs');

const HEAVY_TIMEOUT_MINUTES = 15;
const PLACEHOLDER = 'A1_CI_PLACEHOLDER';
const DRAFT_READ = 'github.event.pull_request.draft';
const PR_TRIGGERS = Object.freeze(['pull_request', 'pull_request_target']);
const BLANKET_DOCS = Object.freeze(['*.md', '**/*.md', 'docs/**', '**/docs/**', 'LICENSE']);
const DOCS_KEY_RE = /docs|ignore/i;
const OUTPUTS_RE = /needs\.([A-Za-z0-9_-]+)\.outputs/gi;
// Any status function in a job's own `if` replaces the implicit success() and so ends inheritance of a
// skip from a `needs` ancestor (GitHub function names are case-insensitive).
const STATUS_RE = /\b(always|cancelled|failure|success)\s*\(/i;
// A positive equality between the event name and a PR event, in either order, either quote style.
const PR_EVENT_EQ_RE = /(?:github\.event_name\s*==\s*(['"])(pull_request(?:_target)?)\1|(['"])(pull_request(?:_target)?)\3\s*==\s*github\.event_name)/g;
// Any other positive comparison of the event name with a string literal: a harmless further `||` term.
const OTHER_EVENT_EQ_RE = /(?:github\.event_name\s*==\s*(['"])[A-Za-z0-9_]+\1|(['"])[A-Za-z0-9_]+\2\s*==\s*github\.event_name)/g;
// What may be left of a cancel-in-progress expression once the comparisons and `true` are removed.
const RESIDUE_RE = /^(?:\|\|)*$/;
const TRUE_EXPR_RE = /^\s*\$\{\{\s*true\s*\}\}\s*$/i;
const WHOLE_EXPR_RE = /^\s*\$\{\{([\s\S]*)\}\}\s*$/;

/** id, severity, scope: 'all' = every workflow, 'trigger' = only workflows with a PR or push trigger. */
const RULES = Object.freeze([
  { id: 'CI-000', severity: 'error', scope: 'all' },
  { id: 'CI-001', severity: 'error', scope: 'trigger' },
  { id: 'CI-002', severity: 'error', scope: 'trigger' },
  { id: 'CI-003', severity: 'error', scope: 'trigger' },
  { id: 'CI-004', severity: 'warn', scope: 'all' },
  { id: 'CI-005', severity: 'error', scope: 'all' },
  { id: 'CI-006', severity: 'error', scope: 'trigger' },
  { id: 'CI-007', severity: 'error', scope: 'trigger' },
  { id: 'CI-008', severity: 'warn', scope: 'trigger' },
  { id: 'CI-009', severity: 'info', scope: 'all' },
  { id: 'CI-010', severity: 'error', scope: 'all' },
  { id: 'CI-011', severity: 'warn', scope: 'all' },
  { id: 'CI-012', severity: 'warn', scope: 'all' },
  { id: 'CI-013', severity: 'warn', scope: 'all' },
].map(Object.freeze));
const RULE_BY_ID = Object.freeze(Object.fromEntries(RULES.map((r) => [r.id, r])));

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const asList = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const mk = (id, line, message, job) => ({ id, severity: RULE_BY_ID[id].severity, ...(job === undefined ? {} : { job }), line: Number.isInteger(line) && line > 0 ? line : null, message });

function child(node, seg) {
  if (!node) return null;
  if (node.t === 'm' && typeof seg === 'string') { const e = entryOf(node, seg); return e ? e.node : null; }
  if (node.t === 'q' && Number.isInteger(seg)) return node.items[seg] || null;
  return null;
}
const at = (node, path) => path.reduce((n, s) => child(n, s), node);

/** on: scalar, list or map -> null-prototype map name -> config map (or null). */
function normalizeTriggers(on) {
  const out = Object.create(null);
  if (typeof on === 'string') out[on] = null;
  else if (Array.isArray(on)) for (const t of on) { if (typeof t === 'string') out[t] = null; }
  else if (isMap(on)) for (const k of Object.keys(on)) out[k] = isMap(on[k]) ? on[k] : null;
  return out;
}

/** Line of a trigger: its map key, its list item, or the `on` key itself. */
function triggerLine(ctx, name) {
  const direct = lineOf(ctx.node, ['on', name]);
  if (direct !== null) return direct;
  const onNode = at(ctx.node, ['on']);
  if (onNode && onNode.t === 'q') {
    const i = onNode.items.findIndex((n) => n.t === 's' && n.value === name);
    if (i >= 0) return onNode.items[i].line;
  }
  return lineOf(ctx.node, ['on']);
}

/** Map needed job id -> ids of the jobs that list it in needs (built once per workflow). */
function dependentsOf(jobs) {
  const out = new Map();
  for (const j of jobs) {
    for (const n of asList(j.job.needs)) {
      if (!out.has(n)) out.set(n, []);
      out.get(n).push(j.id);
    }
  }
  return out;
}

function buildCtx(workflow) {
  const root = isMap(workflow.value) ? workflow.value : Object.create(null);
  const jobsRaw = isMap(root.jobs) ? root.jobs : Object.create(null);
  const all = Object.keys(jobsRaw).map((id) => ({
    id, job: isMap(jobsRaw[id]) ? jobsRaw[id] : Object.create(null), line: lineOf(workflow.node, ['jobs', id]), raw: jobsRaw[id],
  }));
  // A job that is neither a mapping nor empty is CI-000 and is not audited any further.
  const isAudited = (j) => j.raw === null || isMap(j.raw);
  const jobs = all.filter(isAudited);
  const triggers = normalizeTriggers(root.on);
  const pr = PR_TRIGGERS.filter((n) => has(triggers, n));
  const ctx = { wf: workflow, badJobs: all.filter((j) => !isAudited(j)), node: workflow.node, root, jobs, triggers, pr, hasPush: has(triggers, 'push'), text: workflow.text };
  ctx.byId = new Map(jobs.map((j) => [j.id, j]));
  ctx.dependents = dependentsOf(jobs);
  return ctx;
}

const timeoutOf = (job) => job['timeout-minutes'];
const isHeavy = (job) => !(typeof timeoutOf(job) === 'number' && timeoutOf(job) < HEAVY_TIMEOUT_MINUTES);
const isCheap = (job) => typeof timeoutOf(job) === 'number' && timeoutOf(job) < HEAVY_TIMEOUT_MINUTES;
const ifText = (job) => (typeof job.if === 'string' ? job.if : '');
const readsDraft = (job) => ifText(job).includes(DRAFT_READ);
const needsOf = (job) => asList(job.needs);

// --- detectors: (ctx) -> finding[] -------------------------------------------------------------

function detectShape(ctx) {
  const out = [];
  const { wf } = ctx;
  if (!isMap(wf.value)) return [mk('CI-000', wf.node ? wf.node.line : null, 'the workflow root is not a mapping; nothing could be audited')];
  if (has(ctx.root, 'jobs') && ctx.root.jobs !== null && !isMap(ctx.root.jobs)) out.push(mk('CI-000', lineOf(ctx.node, ['jobs']), 'jobs is not a mapping; nothing could be audited'));
  for (const j of ctx.badJobs) out.push(mk('CI-000', j.line, 'job is not a mapping; it was not audited', j.id));
  return out;
}

/** Does a push trigger run for every branch push? Only tags / tags-ignore (no branch filter) means no branch push runs. */
function pushIsUnfiltered(cfg) {
  if (cfg === null) return true;
  if (has(cfg, 'branches-ignore')) return true;
  if (has(cfg, 'branches')) {
    const b = asList(cfg.branches);
    return b.length === 0 || b.some((x) => x === '*' || x === '**');
  }
  return asList(cfg.tags).length === 0 && asList(cfg['tags-ignore']).length === 0;
}

function detectPushWithPr(ctx) {
  if (!ctx.hasPush || ctx.pr.length === 0 || !pushIsUnfiltered(ctx.triggers.push)) return [];
  return [mk('CI-001', triggerLine(ctx, 'push'), `push has no branch filter and ${ctx.pr[0]} is also a trigger: every push to a PR branch runs twice`)];
}

/**
 * true, or a whole `${{ }}` expression that is true for a PR event as far as a conservative text check can
 * tell: after removing every positive `github.event_name == 'pull_request[_target]'` comparison (either
 * order, either quote style; one for every PR event the workflow triggers on, so `pull_request_target`
 * does not count on a `pull_request`-only workflow and the other way round), every other positive comparison of the event
 * name with a string literal, and the literal `true`, only `||`, parentheses and whitespace may remain, and
 * at least one comparison must have been there. Anything wrapped around or after a comparison (`!`,
 * `== false`, `!= true`, `&&`, a function call ...) is unclear and does not count.
 */
function cancelsPrRuns(v, prEvents) {
  if (v === true) return true;
  if (typeof v !== 'string') return false;
  if (TRUE_EXPR_RE.test(v)) return true;
  const m = WHOLE_EXPR_RE.exec(v);
  if (!m) return false;
  const compared = new Set([...m[1].matchAll(PR_EVENT_EQ_RE)].map((x) => x[2] || x[4]));
  if (compared.size === 0 || !prEvents.every((e) => compared.has(e))) return false;
  const rest = m[1].replace(PR_EVENT_EQ_RE, ' ');
  return RESIDUE_RE.test(rest.replace(OTHER_EVENT_EQ_RE, ' ').replace(/\btrue\b/g, ' ').replace(/[\s()]/g, ''));
}
const cancels = (c, ctx) => isMap(c) && cancelsPrRuns(c['cancel-in-progress'], ctx.pr);

function detectNoConcurrency(ctx) {
  if (ctx.pr.length === 0) return [];
  if (cancels(ctx.root.concurrency, ctx)) return [];
  if (ctx.jobs.length > 0 && ctx.jobs.every((j) => cancels(j.job.concurrency, ctx))) return [];
  return [mk('CI-002', triggerLine(ctx, ctx.pr[0]), 'PR trigger without a concurrency group that cancels superseded runs (cancel-in-progress)')];
}

const isMapStep = (s) => isMap(s);
/** A dorny/paths-filter step with an id whose outputs gate a later step's `if` in the same job. */
function pathsFilterGates(job) {
  if (!Array.isArray(job.steps)) return false;
  const ids = job.steps
    .filter((s) => isMapStep(s) && typeof s.uses === 'string' && s.uses.startsWith('dorny/paths-filter') && typeof s.id === 'string' && s.id !== '')
    .map((s) => s.id);
  return ids.some((id) => job.steps.some((s) => isMapStep(s) && typeof s.if === 'string' && s.if.includes(`steps.${id}.outputs`)));
}
/**
 * A job-level docs skip: the job's own `if` reads `needs.<job>.outputs`, and every job it reads is among
 * the job's own `needs` (otherwise GitHub evaluates the output as empty and the job always runs).
 */
function ownIfSkip(job) {
  const ids = [...ifText(job).matchAll(OUTPUTS_RE)].map((m) => m[1]);
  const needs = needsOf(job).map((n) => String(n).toLowerCase());
  return ids.length > 0 && ids.every((id) => needs.includes(id.toLowerCase()));
}

/**
 * Every heavy job must carry the docs skip itself (an own `if` skip or an own paths-filter step gate) or
 * inherit a job-level skip from a needs ancestor. A paths-filter step gate only gates later steps of its
 * own job: the job still succeeds, so it is never passed down the needs chain.
 */
function detectNoDocsSkip(ctx) {
  if (ctx.pr.length === 0) return [];
  const heavy = ctx.jobs.filter((j) => isHeavy(j.job));
  if (heavy.length === 0) return [];
  const skipped = inheritedSet(ctx, ownIfSkip);
  return heavy
    .filter((j) => !skipped.has(j.id) && !pathsFilterGates(j.job))
    .map((j) => mk('CI-003', j.line, 'heavy job on a PR trigger has no docs-only skip: no own or needs-ancestor if reads needs.<job>.outputs (of a job in its needs) and no own dorny/paths-filter step with an id gates a step', j.id));
}

function detectPathsOnPr(ctx) {
  const out = [];
  for (const name of ctx.pr) {
    const cfg = ctx.triggers[name];
    if (cfg === null) continue;
    for (const key of ['paths', 'paths-ignore']) {
      if (has(cfg, key)) out.push(mk('CI-004', lineOf(ctx.node, ['on', name, key]), `${name} uses ${key}: required checks stay pending when the workflow is filtered out`));
    }
  }
  return out;
}

function detectNoTimeout(ctx) {
  return ctx.jobs
    .filter((j) => typeof j.job.uses !== 'string' && (timeoutOf(j.job) === undefined || timeoutOf(j.job) === null))
    .map((j) => mk('CI-005', j.line, 'job has no timeout-minutes: a hung run bills until the 6 hour platform limit', j.id));
}

/**
 * Ids of the jobs that carry a skip (`own(job)` is true) or inherit it: a job whose own `if` has no status
 * function is skipped when a job it needs is skipped. Least fixed point over the reverse needs edges, one
 * pass, linear in jobs + needs, safe on cycles.
 */
function inheritedSet(ctx, own) {
  const out = new Set();
  const queue = [];
  for (const j of ctx.jobs) if (own(j.job)) { out.add(j.id); queue.push(j.id); }
  for (let q = 0; q < queue.length; q++) {
    for (const d of ctx.dependents.get(queue[q]) || []) {
      if (out.has(d) || STATUS_RE.test(ifText(ctx.byId.get(d).job))) continue;
      out.add(d);
      queue.push(d);
    }
  }
  return out;
}

function detectNoDraftGate(ctx) {
  if (ctx.pr.length === 0) return [];
  const gated = inheritedSet(ctx, readsDraft);
  return ctx.jobs
    .filter((j) => isHeavy(j.job) && !gated.has(j.id))
    .map((j) => mk('CI-006', j.line, 'heavy job runs on draft PRs: no if (own or of a needs ancestor) reads github.event.pull_request.draft', j.id));
}

function detectDraftWithoutType(ctx) {
  if (!ctx.jobs.some((j) => readsDraft(j.job))) return [];
  const out = [];
  for (const name of ctx.pr) {
    const cfg = ctx.triggers[name];
    if (cfg !== null && asList(cfg.types).includes('ready_for_review')) continue;
    out.push(mk('CI-007', lineOf(ctx.node, ['on', name, 'types']) || triggerLine(ctx, name), `a draft gate exists but ${name} types lack ready_for_review: a PR marked ready would not start the skipped jobs`));
  }
  return out;
}

function detectHeavyWithoutNeeds(ctx) {
  if (!ctx.jobs.some((j) => isCheap(j.job))) return [];
  return ctx.jobs
    .filter((j) => isHeavy(j.job) && needsOf(j.job).length === 0)
    .map((j) => mk('CI-008', j.line, 'heavy job has no needs although the workflow has a cheap job: the cheap job cannot stop it early', j.id));
}

function detectPlaceholder(ctx) {
  const i = ctx.text.indexOf(PLACEHOLDER);
  if (i < 0) return [];
  return [mk('CI-012', ctx.text.slice(0, i).split('\n').length, `${PLACEHOLDER} is still present: replace the placeholder command lines`)];
}

const patternsOf = (node) => {
  if (!node) return [];
  if (node.t === 's') return typeof node.value === 'string' ? node.value.split(/[\s,]+/).filter(Boolean).map((v) => ({ v, line: node.line })) : [];
  if (node.t === 'q') return node.items.flatMap((n) => (n.t === 's' && typeof n.value === 'string' ? [{ v: n.value, line: n.line }] : []));
  return [];
};
const isBlanket = (v) => BLANKET_DOCS.includes(v.trim().replace(/^!/, ''));

function docsKeyNodes(node, parent, acc) {
  if (!node) return acc;
  if (node.t === 'q') { node.items.forEach((n) => docsKeyNodes(n, parent, acc)); return acc; }
  if (node.t !== 'm') return acc;
  for (const e of node.entries) {
    if ((parent === 'env' || parent === 'with') && DOCS_KEY_RE.test(e.key)) acc.push({ key: e.key, node: e.node, line: e.line });
    docsKeyNodes(e.node, e.key, acc);
  }
  return acc;
}

function detectBlanketDocs(ctx) {
  const out = [];
  const flag = (v, line, where) => { if (isBlanket(v)) out.push(mk('CI-013', line, `blanket docs pattern ${v} in ${where}: Markdown is often content or test input (check with ci docs-paths)`)); };
  const onNode = at(ctx.node, ['on']);
  if (onNode && onNode.t === 'm') {
    for (const t of onNode.entries) {
      for (const key of ['paths', 'paths-ignore']) patternsOf(child(t.node, key)).forEach((p) => flag(p.v, p.line, `${t.key}.${key}`));
    }
  }
  for (const d of docsKeyNodes(ctx.node, '', [])) patternsOf(d.node).forEach((p) => flag(p.v, p.line, d.key));
  return out;
}

const DETECTORS = [
  ['CI-000', detectShape], // ci-rule:CI-000
  ['CI-001', detectPushWithPr], // ci-rule:CI-001
  ['CI-002', detectNoConcurrency], // ci-rule:CI-002
  ['CI-003', detectNoDocsSkip], // ci-rule:CI-003
  ['CI-004', detectPathsOnPr], // ci-rule:CI-004
  ['CI-005', detectNoTimeout], // ci-rule:CI-005
  ['CI-006', detectNoDraftGate], // ci-rule:CI-006
  ['CI-007', detectDraftWithoutType], // ci-rule:CI-007
  ['CI-008', detectHeavyWithoutNeeds], // ci-rule:CI-008
  ['CI-012', detectPlaceholder], // ci-rule:CI-012
  ['CI-013', detectBlanketDocs], // ci-rule:CI-013
];

/** evaluate(workflow) -> finding[] (unsorted; the shell sorts and sets `file`). */
function evaluate(workflow) {
  const ctx = buildCtx(workflow);
  const triggered = ctx.pr.length > 0 || ctx.hasPush;
  const out = [];
  for (const [id, run] of DETECTORS) {
    if (RULE_BY_ID[id].scope === 'trigger' && !triggered) continue;
    for (const f of run(ctx)) out.push(f);
  }
  return out;
}

module.exports = { evaluate, RULES, RULE_BY_ID, HEAVY_TIMEOUT_MINUTES };
