'use strict';

// ---------------------------------------------------------------------------
// xprov-request-sticky — was Codex asked for this phase? (spec 038 FR-003, FR-005, FR-029; wave 6; SEC-1, H1, H6)
//
//   notRequestedState({ root, repoKey, phase, gate, planSha, indexPath? }) -> frozen
//       { ok, prior_request, prior_egress, prior_run, open_findings_here, open_findings_elsewhere_in_phase }
//       `ok` = no earlier request, egress line or run record for this repository, phase and gate, and no open fail-with-findings for `planSha`
//       (the accepting target: the PLAN.md sha256, or the doc body hash of the design gate). Computed at check time, nothing is written.
//   trace(o) -> { ok: true, file } | { ok: false, why }   FR-029: ONE observation line (pattern xprov_not_applicable, reason codex_not_requested,
//       the three booleans of `o.state`) in the phase observations.jsonl. o: { root, phase, gate, skill, state }.
//
// Sources, all in the owner home and read directly (never `xreview/index.json` alone: an Edit can delete a row, a 1-byte plan edit moves the sha):
//   request   every `requested-*` dir of the repository's artifacts dir whose marker names this repo key, phase and gate; a dir whose marker cannot be
//             read counts too (it cannot be attributed: fail closed)
//   egress    the hash-linked egress chain: a line of this repo, phase and gate, with or without a `request` field (the automatic era wrote none);
//             an unreadable chain counts as a line
//   run       a run dir whose `a1-request.json` names this phase and gate; a legacy run dir (no link) whose record or a1 marker carries the sha of
//             this PLAN.md or of a review the phase index points at (a legacy record names no phase); an unreadable artifacts dir counts
//   waiver    a waiver of the owner store for this repo, phase and gate (any sha); an unusable store counts
//   index     rows of the phase index are POINTERS and only ever make the state stricter: a row of a review run of this gate counts as a run,
//             an open fail-with-findings row for `planSha` blocks. Deleting a row therefore never turns a held state into `ok`.
// Request-scoped: no cache, no module state.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const A = require('./xprov-artifacts.cjs');
const RS = require('./xprov-request-store.cjs');
const RR = require('./xprov-runrecord.cjs');
const EG = require('./xprov-egress-audit.cjs');
const WV = require('./xprov-waivers.cjs');
const { observe, EXTERNAL_AGENT } = require('./xprov-observe.cjs');

const SKIP_PREFIXES = Object.freeze([RS.DIR_PREFIX, 'snap-', 'run-home-']);
const MARKER_FILES = Object.freeze([RR.PASS_MARKER_FILE, RR.BLOCKED_MARKER_FILE, RR.UNAVAILABLE_MARKER_FILE, RR.DISPOSED_MARKER_FILE]);
const SHA_RE = /^[0-9a-f]{64}$/;
const REVISE = 'REVISE';
const APPROVED = 'APPROVED';
const DISPOSITIONS = 'dispositions';

/** The real directories of `base` (no symlink), sorted; null when the dir cannot be read (a missing dir is empty). */
function realDirs(base) {
  let names;
  try { names = fs.readdirSync(base).sort(); } catch (e) { return e.code === 'ENOENT' ? [] : null; }
  return names.map((n) => path.join(base, n)).filter((d) => { try { const st = fs.lstatSync(d); return st.isDirectory() && !st.isSymbolicLink(); } catch (_e) { return false; } });
}

const validLink = (l) => (l !== null && SHA_RE.test(String(l.request)) && typeof l.gate === 'string' && typeof l.phase === 'string' ? l : null);

/** One non-request run dir: its request link, its run record (delta mapped) and every { gate, sha } its a1 markers name. */
function describe(dir, root) {
  const record = RR.runRecord(path.join(dir, 'result.json'), root);
  const marks = MARKER_FILES.map((f) => RR.readJsonNoFollow(path.join(dir, f))).filter((m) => m !== null && SHA_RE.test(String(m.plan_sha256)))
    .map((m) => ({ gate: m.gate === undefined ? X.GATE_IDS.PLAN_REVIEW : m.gate, sha: m.plan_sha256 }));
  if (record !== null && SHA_RE.test(String(record.plan_sha256))) marks.push({ gate: null, sha: record.plan_sha256 });
  return Object.freeze({ dir, link: validLink(RR.readJsonNoFollow(path.join(dir, RR.REQUEST_LINK_FILE))), record, marks });
}

/** { ok, runs } — every run dir of the repository's artifacts dir (requested-*, snapshots and run homes left out). */
function scanRuns(root) {
  const dirs = realDirs(X.artifactsDir(A.repoSlug(root)));
  if (dirs === null) return Object.freeze({ ok: false, runs: Object.freeze([]) });
  const runs = dirs.filter((d) => !SKIP_PREFIXES.some((p) => path.basename(d).startsWith(p))).map((d) => describe(d, root));
  return Object.freeze({ ok: true, runs: Object.freeze(runs) });
}

const verdictOf = (run) => (run.record !== null && run.record.status === 'completed' && C.isPlainObject(run.record.response) ? run.record.response.verdict : null);

/** An index row that proves a review RUN of this gate (a waiver mirror, an owner decline or a hit decline proves none). */
function runRow(r, gate) {
  if (r.gate !== gate || r.waived === true) return false;
  return [X.VERDICTS.PASS, X.VERDICTS.FAIL, X.VERDICTS.FAIL_WITH_FINDINGS].includes(r.verdict) || r.reason === X.REASONS.codex_unavailable || r.accepted === DISPOSITIONS;
}

const indexRows = (o) => C.readIndex(o.indexPath || path.join(o.root, '.a1', 'phases', o.phase, 'xreview', 'index.json')) || [];

/** A request marker of this repository key, this phase and gate (`named`), or a dir whose marker cannot be read (`unattributable`: counted as a request, fail closed). */
function requestState(o) {
  const list = RS.list(o.root);
  return Object.freeze({
    named: list.some((e) => e.marker !== null && e.marker.repo === o.repoKey && e.marker.phase === o.phase && e.marker.gate === o.gate),
    unattributable: list.some((e) => e.marker === null),
  });
}

/** Egress lines for this phase and gate (`sent`), or a chain that cannot be judged (`unreadable`: counted as sent, fail closed). */
function egressState(o) {
  const chain = EG.verifyEgress();
  if (!chain.ok) return Object.freeze({ sent: false, unreadable: true });
  return Object.freeze({ sent: chain.lines.some((l) => l.phase === o.phase && l.gate === o.gate && (C.commonDirOf(l.repo) === o.repoKey || l.repo === o.root)), unreadable: false });
}

/** A waiver of the owner store for this repository, phase and gate (any sha): a blocking review failed here, so a later edit must not fall back. An unusable store cannot be judged. */
function priorWaiver(o) {
  const store = WV.readWaivers();
  if (!store.ok) return store.missing !== true;
  return store.waivers.some((w) => w.gate === o.gate && w.repo === o.repoKey && w.phase === o.phase);
}

/** Does `run` belong to this phase and gate? A link names them; a legacy dir is matched by the shas it records. */
function belongs(run, o, shas) {
  if (run.link !== null) return run.link.phase === o.phase && run.link.gate === o.gate;
  return run.marks.some((m) => (m.gate === null || m.gate === o.gate) && shas.has(m.sha));
}

function openHere(runs, rows, o) {
  const row = rows.some((r) => r.gate === o.gate && r.verdict === X.VERDICTS.FAIL_WITH_FINDINGS && r.plan_sha256 === o.planSha);
  const rec = runs.some((r) => verdictOf(r) === REVISE && r.record.plan_sha256 === o.planSha && (r.link === null || (r.link.phase === o.phase && r.link.gate === o.gate)));
  return row || rec;
}

// ---------- open findings of requests for another gate or target in the phase (FR-029) ----------

const stamp = (run) => String((run.link && run.link.ts) || '');
const newestFirst = (a, b) => stamp(b).localeCompare(stamp(a)) || b.dir.localeCompare(a.dir);

function sameTarget(a, b) {
  const x = RS.targetOf(a); const y = RS.targetOf(b);
  return x.gate === y.gate && x.sha === y.sha && x.doc === y.doc;
}

/** The disposition or the waiver that closes a REVISE of the plan gate: a1's marker in its run dir, or the owner's waiver for the reviewed sha. */
function closedByOwner(run, m, o) {
  if (m.gate !== X.GATE_IDS.PLAN_REVIEW) return false;
  const disposed = RR.readJsonNoFollow(path.join(run.dir, RR.DISPOSED_MARKER_FILE));
  if (disposed !== null && RR.planDisposed(path.join(run.dir, 'result.json'), disposed.plan_sha256, o.root)) return true;
  const store = WV.readWaivers();
  return store.ok && [run.record.plan_sha256, m.plan_sha256].some((s) => WV.planWaiver(store, { repo: o.repoKey, phase: o.phase, plan_sha256: s }) !== null);
}

/** True when the newest completed result of request `m` is a REVISE nothing later has closed. `linked`: the linked run dirs, with their markers. */
function openFinding(m, linked, o) {
  const mine = linked.filter((r) => r.run.link.request === m.audit && (verdictOf(r.run) === REVISE || verdictOf(r.run) === APPROVED)).sort((a, b) => newestFirst(a.run, b.run));
  if (mine.length === 0 || verdictOf(mine[0].run) !== REVISE) return false;
  const later = linked.some((r) => verdictOf(r.run) === APPROVED && stamp(r.run) > stamp(mine[0].run) && r.marker !== null && sameTarget(r.marker, m));
  return !later && !closedByOwner(mine[0].run, m, o);
}

function openElsewhere(runs, o) {
  const markers = RS.list(o.root).map((e) => e.marker).filter((m) => m !== null && m.repo === o.repoKey && m.phase === o.phase);
  const linked = runs.filter((r) => r.link !== null).map((run) => ({ run, marker: markers.find((m) => m.audit === run.link.request) || null }));
  const elsewhere = markers.filter((m) => m.gate !== o.gate || RS.targetOf(m).sha !== o.planSha);
  return elsewhere.some((m) => openFinding(m, linked, o));
}

/** See the header. */
function notRequestedState(o) {
  const closed = (extra) => Object.freeze({ ok: false, prior_request: true, prior_egress: false, prior_run: false, open_findings_here: false, open_findings_elsewhere_in_phase: false, request_unattributable: false, egress_unreadable: false, ...extra });
  if (typeof o.repoKey !== 'string' || o.repoKey === '' || !SHA_RE.test(String(o.planSha))) return closed({});
  const rows = indexRows(o);
  const scan = scanRuns(o.root);
  const shas = new Set([o.planSha, ...rows.filter((r) => runRow(r, o.gate) && SHA_RE.test(String(r.plan_sha256))).map((r) => r.plan_sha256)]);
  const req = requestState(o);
  const egress = egressState(o);
  const prior_request = req.named || req.unattributable;
  const prior_egress = egress.sent || egress.unreadable;
  const prior_run = !scan.ok || scan.runs.some((r) => belongs(r, o, shas)) || rows.some((r) => runRow(r, o.gate)) || priorWaiver(o);
  const open_findings_here = openHere(scan.runs, rows, o);
  return Object.freeze({
    ok: !prior_request && !prior_egress && !prior_run && !open_findings_here,
    prior_request, prior_egress, prior_run, open_findings_here, open_findings_elsewhere_in_phase: openElsewhere(scan.runs, o),
    request_unattributable: req.unattributable && !req.named, egress_unreadable: egress.unreadable,
  });
}

/** FR-029: the one observation line of a not-requested acceptance. Never throws; `ok: false` means the acceptance must not stand. */
function trace(o) {
  try {
    const r = observe({
      repoRoot: o.root, agent: EXTERNAL_AGENT, skill: o.skill, phase: o.phase, type: 'gap', severity: 'minor', pattern: 'xprov_not_applicable', provider: 'codex',
      msg: `${o.gate} ${o.gate === X.GATE_IDS.DESIGN_REVIEW ? 'document' : 'plan'}: not_applicable (${X.REASONS.codex_not_requested}): no owner request for Codex on this target`,
      gate: o.gate, reason: X.REASONS.codex_not_requested, priorRequest: o.state.prior_request, priorEgress: o.state.prior_egress,
      openFindingsElsewhere: o.state.open_findings_elsewhere_in_phase,
    });
    return Object.freeze({ ok: true, file: r.file });
  } catch (e) {
    return Object.freeze({ ok: false, why: C.clip(String(e && e.message), 200) });
  }
}

/** What holds the plan back, for the load-check detail line ('' when nothing). */
function heldBy(state) {
  const held = [
    ['a request for it was claimed', state.prior_request && !state.request_unattributable], ['a request directory in the owner artifacts cannot be read (treated as a request for it)', state.request_unattributable],
    ['Codex was sent it', state.prior_egress && !state.egress_unreadable], ['the egress audit chain cannot be read (treated as sent)', state.egress_unreadable],
    ['a run record exists', state.prior_run], ['an open fail-with-findings is on record', state.open_findings_here],
  ];
  return held.filter((h) => h[1]).map((h) => h[0]).join('; ');
}

/**
 * FR-003 / FR-029 in one step: the state, and when it holds the one observation line. { accepted: true, state, file } only when both hold; an acceptance that
 * cannot leave its trace does not stand (`why`). o: see notRequestedState, plus `skill`.
 */
function accept(o) {
  const state = notRequestedState(o);
  if (!state.ok) return Object.freeze({ accepted: false, state, why: heldBy(state) });
  const t = trace({ ...o, state });
  return Object.freeze(t.ok ? { accepted: true, state, file: t.file } : { accepted: false, state, why: `the observation line could not be written (${t.why})` });
}

module.exports = { notRequestedState, trace, heldBy, accept };
