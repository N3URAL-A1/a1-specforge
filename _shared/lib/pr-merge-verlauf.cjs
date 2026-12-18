'use strict';

// The Review-Verlauf reasons of `pr merge-check` (spec 057 FR-018, FR-019, T11 fail-closed).
//
// A PR created at or after VERLAUF_REQUIRED_FROM must carry exactly one Review-Verlauf block in its body, and the block must
// equal the block rendered from the trusted gate-log chain and the pinned rows (the same model as `review verlauf check`).
//   verlauf_missing   no block in the body
//   verlauf_invalid   malformed or doubled block (detail = the parser reason, cause = the parser detail) or more than 500 rows
//   verlauf_mismatch  the block is not the rendered one (field rounds|legacy|decisions|rows), or it cannot be verified in this
//                     checkout (detail unverifiable_mismatch): no gate log, or a log that holds no review round. Nothing is
//                     verifiable there, so a required PR is red for every block, the all-zero block included: run the
//                     merge-check where the review ran (MC-NOLOG-*).
// A PR created before the constant is not checked (`verlauf: {required: false}`) only while NOW < VERLAUF_EXEMPT_UNTIL (the epoch plus
// 30 days, SEC-3): every PR open when the switch merges is older, and the exemption ends so no old PR stays unchecked for good. From
// exempt_until on EVERY PR is required. The clock is Date.now(); `p.now` (finite ms; NaN and anything else fall back to the clock) is a seam of the library call that only tests pass, there
// is no environment switch (T11). The host clock is trusted: a wrong clock only moves the END of the exemption, never the duty for a PR created at or after the epoch.
// The scope of the chain is `pr-<n>` of --pr (SEC-1): a given scope (--phase) that is anything else is `phase_pr_mismatch`, exit 2,
// for a required PR (a PR that is not required is never compared with a chain).
// createdAt and body come from `gh pr view --json body,createdAt` only; an unreadable createdAt, a body that is neither text nor
// null and a gh failure are exit 2 (VerlaufError, turned into a MergeCheckError by the caller). A reason carries enums and the
// constant hint, never a line of the body. There is no switch by environment, on purpose (T11).

const gateLog = require('./gate-log.cjs');
const verlauf = require('./review-verlauf.cjs');
const { loadModel, Refusal } = require('./review-verlauf-cli.cjs');

// One UTC midnight, ISO-8601. Rule at merge time (plan "Order and the enforcement switch"): the first UTC midnight that is at least
// 6 hours after the moment of the merge, and not before the day the plugin release carries the skills. Rollback: 2099-01-01T00:00:00Z.
const VERLAUF_REQUIRED_FROM = '2026-12-22T00:00:00Z';
// Rule: VERLAUF_REQUIRED_FROM + 30 days exactly, also a UTC midnight (pinned by MC-EPOCH-PIN and MC-EPOCH-WINDOW).
const VERLAUF_EXEMPT_UNTIL = '2027-01-21T00:00:00Z';
const VERLAUF_HINT = 'repair: review verlauf splice --kind pr --body-file <body> --out <file> --phase pr-<n>, then gh pr edit <n> --body-file <file>; run pr merge-check where the review ran (its gate log must be in this checkout)';
const KIND = 'pr';

class VerlaufError extends Error {
  constructor(reason, message) { super(message || reason); this.reason = reason; }
}

const isoOf = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

/** ms of an ISO-8601 UTC second-precision timestamp (`2026-12-22T00:00:00Z`), or null for anything else. */
function parseCreatedAt(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && isoOf(ms) === value ? ms : null;
}

function parseJsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch (_e) { return null; }
}

/**
 * `gh pr view <pr> --json body,createdAt`: { body, createdMs }. A null body (an empty PR) reads as empty text.
 * @param {string} pr @param {string} cwd @param {(args: string[], cwd: string) => {status: number, stdout: string, stderr: string}} runGh
 */
function readPrView(pr, cwd, runGh) {
  const r = runGh(['pr', 'view', pr, '--json', 'body,createdAt'], cwd);
  const info = r.status === 0 ? parseJsonObject(r.stdout) : null;
  if (info === null) throw new VerlaufError('gh_failed', 'gh pr view gave no body and createdAt');
  const createdMs = parseCreatedAt(info.createdAt);
  if (createdMs === null) throw new VerlaufError('created_at_unreadable', 'gh pr view gave no createdAt in the form YYYY-MM-DDTHH:MM:SSZ');
  if (info.body !== null && typeof info.body !== 'string') throw new VerlaufError('body_unreadable', 'gh pr view gave a body that is neither text nor null');
  return { body: info.body === null ? '' : info.body, createdMs };
}

const reason = (name, extra) => ({ reason: name, ...extra, hint: VERLAUF_HINT });

/** The reasons of a parser refusal: no block is `verlauf_missing`, any other refusal `verlauf_invalid` with the grammar enums. */
function parseReasons(parsed) {
  if (parsed.reason === 'missing') return [reason('verlauf_missing')];
  return [reason('verlauf_invalid', { detail: parsed.reason, ...(parsed.detail ? { cause: parsed.detail } : {}) })];
}

/** The model of the scope from the trusted chain; every refusal of the loader maps to a reason or a VerlaufError (exit 2). */
function loadScopeModel(project, scope) {
  const ctx = gateLog.gitContext(project);
  if (!ctx) throw new VerlaufError('not_a_repo', 'the project is not inside a git work tree');
  try {
    return loadModel(ctx.root, scope, KIND);
  } catch (e) {
    if (e instanceof Refusal) return { refusal: e.reason };
    if (e && (e.usage === true || e.code === 'A1_INPUT')) throw new VerlaufError(e.reason || 'verlauf_chain_untrusted', e.message);
    throw e;
  }
}

/** The comparison against the rendered block: [] when the block is the verified one. */
function compareReasons(parsed, loaded) {
  if (loaded.refusal !== undefined) return [reason('verlauf_invalid', { detail: loaded.refusal })];
  const { model, noLog } = loaded;
  if (noLog) return [reason('verlauf_mismatch', { detail: 'unverifiable_mismatch' })];
  let cmp;
  try {
    cmp = verlauf.compareBlocks(parsed, model);
  } catch (e) {
    const m = /^model_invalid:([a-z_]+)$/.exec(e && e.message ? e.message : '');
    if (m === null) throw e;
    throw new VerlaufError('model_invalid', `the chain holds a value the Review-Verlauf grammar cannot carry (${m[1]})`);
  }
  if (!cmp.ok) return [reason('verlauf_mismatch', { field: cmp.field })];
  // A log without a review round verifies nothing: the all-zero block is not evidence (a merge-check line of an earlier run is such a log).
  return model.rounds === 0 ? [reason('verlauf_mismatch', { detail: 'unverifiable_mismatch' })] : [];
}

/**
 * @param {{pr: string, project: string, runGh: Function, scope?: string|null, now?: number}} p scope: the --phase of the call (null: none); now: test seam
 * @returns {{required: boolean, required_from: string, exempt_until: string, reasons: object[]}}
 */
function verlaufReasons(p) {
  const view = readPrView(p.pr, p.project, p.runGh);
  const now = Number.isFinite(p.now) ? p.now : Date.now();
  const head = { required_from: VERLAUF_REQUIRED_FROM, exempt_until: VERLAUF_EXEMPT_UNTIL };
  const required = view.createdMs >= Date.parse(VERLAUF_REQUIRED_FROM) || now >= Date.parse(VERLAUF_EXEMPT_UNTIL);
  if (!required) return { required: false, ...head, reasons: [] };
  const want = `pr-${p.pr}`;
  if (p.scope !== undefined && p.scope !== null && p.scope !== want) throw new VerlaufError('phase_pr_mismatch', '--phase must be pr-<n> of the --pr value (the gate record of that PR)');
  const parsed = verlauf.parseBody(view.body);
  if (!parsed.ok) return { required: true, ...head, reasons: parseReasons(parsed) };
  return { required: true, ...head, reasons: compareReasons(parsed, loadScopeModel(p.project, want)) };
}

module.exports = { VERLAUF_REQUIRED_FROM, VERLAUF_EXEMPT_UNTIL, VERLAUF_HINT, VerlaufError, readPrView, verlaufReasons, parseCreatedAt };
