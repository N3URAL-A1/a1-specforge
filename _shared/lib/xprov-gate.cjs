'use strict';

// ---------------------------------------------------------------------------
// xprov-gate — the one deterministic driver the workflows call
// (spec 009-cross-provider-review-gate, Wave 6; FR-002, FR-003, FR-004,
// FR-006, FR-007). Sole writer: this wave.
//
//   gate        permit-check → preflight → snapshot → run → normalize →
//               observe → cleanupSnapshot, in that order, stopping at the
//               first non-zero step; every outcome appends one entry to
//               .a1/phases/<name>/PLAN-REVIEW-LOG.md naming the step and
//               reason. Plan review snapshots the primary checkout at HEAD.
//   load-check  sha256(PLAN.md) must equal the newest plan-review-xprov PASS
//               entry's plan_sha256, or a waiver in the guarded store must be
//               bound to that sha (xprov-waivers.cjs), else plan_review_missing.
//               --expect-sha <sha>: the plan accepted at Load (a1-execute
//               re-runs this before every wave; FR-003 TOCTOU).
//   waive       HUMAN ONLY (FR-007): the guards of the allowlist owner
//               approval (TTY, no CLAUDE* env, no Claude Code ancestor), the
//               key computed here, the gate id typed back, then one record in
//               ~/.a1-xprov/waivers.json; index.json/XREVIEW.md get a mirror
//               without authority. Never a verdict.
//
// Enforcement (`warning|blocking`) is READ here from the gate's registry row —
// the only read site — and ECHOED in stdout; it is never applied. The workflow
// text decides between "warning block + continue" and "halt", so the Wave 7
// flip changes one registry cell and no code.
//
// Rounds: `--round` defaults to 1 + the index entries already held for this
// gate/wave (entries with a numeric `round`, i.e. normalize's rows, never
// waivers); round > 2 is `round_cap` before any runner call; a REVISE at round
// 2 is reported as fail/round_cap. No round ever resumes a Codex session
// (Samuel, Wave 7 MAJOR): `codex exec resume` replays the earlier conversation
// from the dedicated home's rollout/sqlite files, which are runtime — outside
// the tripwire and the preflight — so a Bash-capable agent could rewrite round
// 1 between the rounds. Plan round N ≥ 2 after a REVISE is a FRESH session
// whose `--feedback` a1 builds itself: the round N−1 findings as normalize
// wrote them into a1's own 0700 run dir, plus the host-authored dispositions;
// the snapshot scans and copies that file like the PLAN.md.
//
// `run` and `normalize` export CLIs only, so the driver invokes them as
// subprocesses of this same a1-tools (argv arrays, cwd = repo root) and reads
// their stdout JSON; permit/preflight/snapshot/observe are in-process calls.
// The runner is reached ONLY through `run`. stdout here is written with a
// blocking fs.writeSync loop + process.exitCode (never process.exit after a
// stdout write — a piped stdout on macOS truncates at 64 KiB).
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFlags, repoRoot, assertSafeSegment, writeTextAtomic, nowIso } = require('./io.cjs');
const { parseRegistryRow } = require('./gate-ids.cjs');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const G = require('./rm-guard.cjs');
// Shared helpers — one definition each, in xprov-common.cjs.
const { REGISTRY_PATH, LANE_RE, DETAIL_MAX_CHARS, inputError, clip, parsePositive, sha256, isPlainObject, readIndex, sameWave, sameLane, writeStdoutSync, gitOut } = C;
const { permitCheck, permitHint, STATES: PERMIT_STATES } = require('./xprov-permit.cjs');
const { preflight, resolveTool } = require('./xprov-preflight.cjs');
const { snapshot, cleanupSnapshot, storedInputHashes, INPUTS_SUFFIX, INPUT_FILES } = require('./xprov-snapshot.cjs');
const { observe, MODEL_RE, runsCounted, compactRecovery } = require('./xprov-observe.cjs');
const { keepReviewLogs } = require('./optin-logs.cjs');
const HC = require('./xprov-hit-cover.cjs');
const R = require('./xprov-recover.cjs');
const WV = require('./xprov-waivers.cjs');
const NP = require('./xprov-gate-nopermit.cjs');
const RR = require('./xprov-runrecord.cjs');
const DL = require('./xprov-delta.cjs');
const DS = require('./xprov-design.cjs');
const AC = require('./xprov-accept.cjs');
const { guardRefusal, readTypedLine, writeGuardedStore } = require('./xprov-approve.cjs');
const NZ = require('./xprov-normalize.cjs');
const RG = require('./xprov-request-gate.cjs');
const STK = require('./xprov-request-sticky.cjs');
const { appendXreviewNote } = NZ;
const { dispositionsPath, priorRound, writeFeedback } = require('./xprov-feedback.cjs');
// Owned by run (one header text, one flag name): the `--no-log` flag keeps `run`
// from writing its own log entry when the driver writes the one entry per call.
const { LOG_HEADER, NO_LOG_FLAG } = require('./xprov-run.cjs');

const A1_TOOLS = path.join(__dirname, '..', 'a1-tools.cjs');
const LOG_FILE = 'PLAN-REVIEW-LOG.md';
const FEEDBACK_DIR_PREFIX = 'a1-xprov-feedback-'; // the mkdtemp prefix of xprov-feedback.cjs writeFeedback
const ENFORCEMENTS = Object.freeze(['warning', 'blocking']);
const RETRO_ISSUE_WAIVED = 'xprov_waived';
const RETRO_ISSUE_NOT_APPLICABLE = 'xprov_not_applicable';
// Registry `applies_to` cell (spec 012 FR-002): `permitted-repos` rows are not applicable to a
// repository whose owner recorded a denial; `all` (also an empty cell) rows always apply.
const APPLIES_TO = Object.freeze({ ALL: 'all', PERMITTED_REPOS: 'permitted-repos' });
const NOT_APPLICABLE_ACCEPTED = 'not_applicable';
const NOT_APPLICABLE_NOTICE = 'not_applicable — the owner recorded that no external review applies to this repository; no code leaves, the pipeline continues';
const noticeOf = (state) => (NP.isNoPermitState(state) ? NP.noticeFor(state) : NOT_APPLICABLE_NOTICE); // spec 016 FR-012: no permit has its own one-line notice
const EXTERNAL_AGENT = 'xprov-codex';
const SUB_MAX_BUFFER = 64 * 1024 * 1024;
// A round is a review that produced a verdict to act on (pass or
// fail-with-findings); every other outcome (blocked, runner_failed, secret_*,
// quarantined, plan_changed, tripwire, …) is an attempt that does not consume
// the cap (team-lead decision, 2026-09-24). normalize owns the distinction: it
// writes `round: N` for rounds and `attempt: N` for the rest, so the driver
// counts rows with a numeric `round` and nothing else — the same key normalize
// uses for its own collision check, which keeps both sides on one number.
const REASON_MAX_CHARS = DETAIL_MAX_CHARS;
const BY_MAX_CHARS = 64;
// Spec 014 FR-011, SEC-2: every gate that sends to Codex needs gitleaks; the detail starts with the code `run` reports as well.
const GITLEAKS_MISSING_DETAIL = 'gitleaks_missing — gitleaks is required for every gate that sends to Codex — install it (brew install gitleaks) and re-run';
const RESUME_GONE = 'gate: --resume/--feedback are not accepted — every round is a fresh session; round N ≥ 2 builds its feedback from the round N−1 findings and the dispositions file';

// ---------- small helpers ----------

/** Index rows that count as rounds for gate/wave/lane: a numeric `round`
 * (normalize writes `attempt` instead of `round` for non-round outcomes;
 * waivers carry neither). */
function roundEntries(index, gate, wave, lane) {
  return index.filter((e) => e.gate === gate && sameWave(e, wave) && sameLane(e, lane) && /^\d+$/.test(String(e.round)));
}

/** Enforcement cell of the registry's id-table row for `id`, or null — read
 * through gate-ids.cjs' header-anchored row parser (the one registry parser). */
function registryEnforcement(text, id) {
  const row = parseRegistryRow(text, id);
  return row && row.enforcement ? row.enforcement : null;
}

function readRegistryText() {
  try { return fs.readFileSync(REGISTRY_PATH, 'utf8'); } catch (_e) { throw inputError(`registry unreadable: ${REGISTRY_PATH}`); }
}

/** `applies_to` cell of the registry row for `id`: `all` (empty cell or no column) or `permitted-repos`. */
function appliesToFor(gateId) {
  const row = parseRegistryRow(readRegistryText(), gateId);
  const cell = row && typeof row.applies_to === 'string' ? row.applies_to.trim() : '';
  if (cell === '') return APPLIES_TO.ALL;
  if (!Object.values(APPLIES_TO).includes(cell)) throw inputError(`--gate ${gateId}: registry applies_to cell is not all|permitted-repos (${JSON.stringify(clip(cell, 40))})`);
  return cell;
}

/** The ONE predicate for gate and load-check: the permit result and whether this gate is
 * not applicable — the state is `denied` (file and the owner's store agree) or "no permit" (spec 016 FR-012, xprov-gate-nopermit.cjs)
 * AND the row applies to permitted repos only. */
function permitFor(root, gateId) {
  const permit = permitCheck({ repoRoot: root });
  const decided = permit.state === PERMIT_STATES.DENIED || NP.isNoPermit(permit);
  return Object.freeze({ permit, notApplicable: decided && appliesToFor(gateId) === APPLIES_TO.PERMITTED_REPOS });
}

function enforcementFor(gateId) {
  const text = readRegistryText();
  const e = registryEnforcement(text, gateId);
  if (!e || !ENFORCEMENTS.includes(e)) throw inputError(`--gate ${gateId}: registry row missing or its enforcement cell is not warning|blocking (${JSON.stringify(e)})`);
  return e;
}

function phaseContext(phaseFlag) {
  const phase = C.rejectReservedPhase(assertSafeSegment(phaseFlag, '--phase'));
  const root = repoRoot();
  const phaseDir = path.join(root, '.a1', 'phases', phase);
  if (!fs.existsSync(phaseDir) || !fs.statSync(phaseDir).isDirectory()) throw inputError(`phase dir not found: ${phaseDir}`);
  return { phase, root, phaseDir, planPath: path.join(phaseDir, 'PLAN.md'), indexPath: path.join(phaseDir, 'xreview', 'index.json') };
}

function requireGateId(gateFlag) {
  const gate = String(gateFlag == null ? '' : gateFlag);
  if (!X.GATE_ID_LIST.includes(gate)) throw inputError(`--gate must be one of ${X.GATE_ID_LIST.join('|')}, got ${JSON.stringify(clip(gate, 80))}`);
  return gate;
}

const scopeOf = () => 'plan';
const obsSkill = () => 'a1-plan';

// ---------- gate driver ----------

function resolveGateArgs(o) {
  const ctx = phaseContext(o.phase);
  const gate = requireGateId(o.gate);
  if (o.wave !== undefined || o.base !== undefined || o.lane !== undefined || o.workPath !== undefined) throw inputError(`${gate} takes no --wave, --base, --lane or --work-path`);
  if (gate === X.GATE_IDS.DESIGN_REVIEW) return resolveDesignArgs(ctx, gate, o);
  if (o.doc !== undefined) throw inputError(`--doc belongs to ${X.GATE_IDS.DESIGN_REVIEW}; ${gate} reviews PLAN.md`);
  const wave = null;
  const lane = null;
  const pluginAllowlist = o.allowPlugins === undefined ? [] : String(o.allowPlugins).split(',').map((s) => s.trim()).filter(Boolean);
  const workPath = ctx.root;
  if (!fs.existsSync(ctx.planPath)) throw inputError(`PLAN.md not found in ${ctx.phaseDir}`);
  const index = readIndex(ctx.indexPath);
  if (index === null) throw inputError(`index.json unparseable or not an array of objects: ${ctx.indexPath}`);
  const prior = roundEntries(index, gate, wave, lane);
  const round = o.round === undefined ? 1 + prior.length : parsePositive(o.round, 'round');
  // An explicit round the index already holds is a usage error BEFORE any side
  // effect (normalize would refuse it only after the runner had been called).
  const taken = index.find((e) => e.gate === gate && sameWave(e, wave) && sameLane(e, lane) && Number(e.round) === round);
  if (o.round !== undefined && taken) throw inputError(`index.json already holds ${gate} ${scopeOf(wave)}${lane ? ` lane ${lane}` : ''} round ${round} (verdict ${taken.verdict}) — omit --round to take the next one`);
  return Object.freeze({
    ...ctx, gate, isPlan: true, mode: 'review', wave, lane,
    base: null, workPath, round, explicitRound: o.round !== undefined, prior, pluginAllowlist,
    timeout: gateTimeout(o.timeout),
    enforcement: enforcementFor(gate),
  });
}

/**
 * spec 025 W5 — `design-review-xprov`: one design file per call (`--doc`, validated by xprov-design), no PLAN.md needed, no `--round` (every body
 * state is one run; the round number only keys the findings file per doc and never reaches the cap).
 */
function resolveDesignArgs(ctx, gate, o) {
  if (o.round !== undefined) throw inputError(`${gate} takes no --round (one run per document state)`);
  const doc = DS.resolveDoc(ctx.root, o.doc);
  const index = readIndex(ctx.indexPath);
  if (index === null) throw inputError(`index.json unparseable or not an array of objects: ${ctx.indexPath}`);
  const prior = index.filter((e) => e.gate === gate && e.doc === doc.rel && /^\d+$/.test(String(e.round)));
  const pluginAllowlist = o.allowPlugins === undefined ? [] : String(o.allowPlugins).split(',').map((s) => s.trim()).filter(Boolean);
  return Object.freeze({
    ...ctx, gate, isPlan: true, isDesign: true, mode: 'review', wave: null, lane: null, base: null, workPath: ctx.root, round: 1 + prior.length, explicitRound: false, prior, pluginAllowlist,
    planPath: doc.abs, doc: doc.rel, docBytes: doc.bytes, docBodySha: DS.bodyHash(doc.bytes.toString('utf8')),
    timeout: gateTimeout(o.timeout),
    enforcement: enforcementFor(gate),
  });
}

/** What the snapshot copies and scans besides the tree (Wave 7, Samuel): the
 * PLAN.md the runner will read and, for round N ≥ 2 after a REVISE, the
 * feedback file. The runner only ever gets these COPIES (`snapshot().inputs`). */
function snapshotInputs(ctx, feedback) {
  const inputs = [{ key: 'plan', source: ctx.deltaFile || ctx.planPath, ...(ctx.isDesign ? { bytes: ctx.docBytes } : {}), label: ctx.isDesign ? ctx.doc : `.a1/phases/${ctx.phase}/PLAN.md` }];
  if (feedback) inputs.push({ key: 'feedback', source: feedback, label: `round-${ctx.round - 1} findings + dispositions` });
  return inputs;
}

/** One a1-tools xprov subcommand as a child (argv array, cwd = repo root). */
function runSub(ctx, argv) {
  const r = spawnSync(process.execPath, [A1_TOOLS, 'xprov', ...argv], { cwd: ctx.root, encoding: 'utf8', env: process.env, maxBuffer: SUB_MAX_BUFFER });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_e) { json = null; }
  return { status: r.status, json: isPlainObject(json) ? json : null, stderr: clip((r.stderr || '').trim(), DETAIL_MAX_CHARS) };
}

function headOf(repo) {
  const out = gitOut(['-C', repo, 'rev-parse', 'HEAD']);
  return out === null ? null : out.trim();
}

function stepSnapshot(ctx, feedback) {
  const source = ctx.root;
  const commit = headOf(source);
  if (!commit) return { ok: false, reason: X.REASONS.snapshot_failed, detail: `git rev-parse HEAD failed in ${source}` };
  // `base` (null for plan review) sizes the depth-limited fetch in snapshot():
  // without it an inspect snapshot holds ONE commit and the runner's
  // `git diff <base>` fails. The fake runner never diffs, so no fixture arm can
  // measure this line — contract from xprov-snapshot.cjs (Samuel W5 MAJOR 6).
  // FR-030 (b): every allowlist read runs against the PRIMARY checkout; the
  // gate kind decides the first-parent step (plan review only).
  // spec 025 W5: a design review snapshots the named file only (gate kind `design`: a1's own one-file commit, no allowlist anchor)
  const only = ctx.isDesign ? { rel: ctx.doc, source: ctx.planPath, bytes: ctx.docBytes } : undefined;
  const s = snapshot({ sourceRepo: source, commit, base: ctx.base, primaryRoot: ctx.root, gateKind: ctx.isDesign ? 'design' : 'plan', inputs: snapshotInputs(ctx, feedback), ...(only ? { only } : {}) });
  const allowlist = allowlistFields(s);
  return s.ok ? { ok: true, snapshot: s.snapshot, commit: s.commit, inputs: s.inputs, gitleaks: s.gitleaks === true, allowlist } : { ok: false, reason: s.reason, detail: s.reason_detail || s.detail || s.secret_pattern || null, allowlist };
}

// ---------- allowlist reporting (FR-030 f, g) ----------

/** The allowlist fields of a snapshot result, with the no-allowlist defaults. */
function allowlistFields(s) {
  return Object.freeze({
    allowlisted_hits: Number.isInteger(s.allowlisted_hits) ? s.allowlisted_hits : 0,
    allowlist_anchor: s.allowlist_anchor || null,
    allowlist_approved_blob: s.allowlist_approved_blob || null,
    allowlist_stale: Array.isArray(s.allowlist_stale) ? s.allowlist_stale : [],
    allowlisted: Array.isArray(s.allowlisted) ? s.allowlisted : [],
    uncovered: Array.isArray(s.uncovered) ? s.uncovered : [],
    allowlist_note: s.allowlist_note || null,
    scoped_hits: Array.isArray(s.scoped_hits) ? s.scoped_hits : [],
    scoped_uncovered: Array.isArray(s.scoped_uncovered) ? s.scoped_uncovered : [],
    approved_hits: Array.isArray(s.approved_hits) ? s.approved_hits : [], // FR-014/FR-029: changed-line hits the owner approved in the chat (path, rule, audit link)
    excluded: Array.isArray(s.excluded) ? s.excluded : [], scan_record: typeof s.scan_record === 'string' ? s.scan_record : null, // FR-029: unchanged files left out (path + rule), the hits record of a stop
  });
}

/** XREVIEW.md "Allowlisted snapshot hits", on pass AND fail, whenever an
 * allowlist was applied: path, pattern NAME, count and class per pair — never
 * the matched text or a fingerprint — plus stale and uncovered pairs. */
function noteAllowlist(ctx, al) {
  if (!al || !(al.allowlist_anchor || al.excluded.length || al.approved_hits.length)) return;
  const lines = [
    ...al.excluded.map((x) => `excluded (unchanged file, secret hit; the reviewer did not see it): ${x.path} · ${x.rule}`),
    ...al.approved_hits.map((x) => `approved by the owner in the chat (secret hit, changed line): ${x.path} · ${x.rule} · audit ${x.audit}`),
    `anchor: ${al.allowlist_anchor}`, `approved blob: ${al.allowlist_approved_blob}`, `allowlisted_hits: ${al.allowlisted_hits}`,
    ...al.allowlisted.map((a) => `${a.path} · ${a.pattern} · count ${a.count} · ${a.class}`),
    // spec 012 FR-023: scope hits and scope refusals per (prefix, pattern), counts only
    ...al.scoped_hits.map((h) => `scoped: ${h.prefix} · ${h.pattern} · count ${h.count} of max_count ${h.max_count} · ${h.class}${h.side ? ` · side ${h.side}` : ''}`),
    ...al.scoped_uncovered.map((u) => `scoped_uncovered: ${u.prefix} · ${u.pattern} · count ${u.count} · ${u.reason}${u.side ? ` · side ${u.side}` : ''}`),
    ...al.allowlist_stale.map((x) => `allowlist_stale: ${x.path} · ${x.pattern}`),
    ...al.uncovered.map((u) => `uncovered: ${u.path} · ${u.pattern}`),
  ];
  appendXreviewNote(ctx.phaseDir, `Allowlisted snapshot hits · ${ctx.gate} · ${scopeOf(ctx.wave)}`, lines);
}

/** `--timeout` of a review gate: null (the runner default) or at least GATE_MIN_TIMEOUT_SECONDS (SEC-1: a tiny timeout would fake an outage). */
function gateTimeout(value) {
  if (value === undefined) return null;
  const n = parsePositive(value, 'timeout');
  if (n < X.GATE_MIN_TIMEOUT_SECONDS) throw inputError(`--timeout must be at least ${X.GATE_MIN_TIMEOUT_SECONDS} seconds for a review gate (got ${n}); a shorter limit would only make the Codex run time out`);
  return n;
}

function stepRun(ctx, snap, inputs) {
  const argv = ['run', '--mode', ctx.mode, '--snapshot', snap, '--plan', inputs.plan, '--phase', ctx.phase, '--gate', ctx.gate, '--round', String(ctx.round)];
  if (ctx.timeout !== null) argv.push('--timeout', String(ctx.timeout));
  if (NO_LOG_FLAG) argv.push(`--${NO_LOG_FLAG}`); // one log entry per gate call: the driver's
  if (inputs.feedback) argv.push('--feedback', inputs.feedback);
  if (ctx.sentSha) argv.push('--sent-sha', ctx.sentSha);
  if (ctx.request) argv.push('--request', ctx.request); // spec 038 FR-025: the egress line names the consent-request line that released the spawn
  const r = runSub(ctx, argv);
  if (r.status !== 0 || !r.json || typeof r.json.result_path !== 'string') {
    return { ok: false, reason: (r.json && r.json.reason) || X.REASONS.runner_failed, detail: (r.json && r.json.reason_detail) || r.stderr || `run exited ${r.status}`, porcelain: (r.json && r.json.porcelain) || null, outage: (r.json && typeof r.json.outage_cause === 'string') ? r.json.outage_cause : null };
  }
  return { ok: true, resultPath: r.json.result_path, porcelain: r.json.porcelain || null };
}

/** normalize writes the ONE index entry; the snapshot's allowlist result
 * travels as flags so no second write of index.json is needed (Reinhard R-M5). */
function stepNormalize(ctx, resultPath, al) {
  const argv = ['normalize', resultPath, '--phase', ctx.phase, '--gate', ctx.gate, '--round', String(ctx.round), '--allowlisted-hits', String(al.allowlisted_hits)];
  if (ctx.isDesign) argv.push('--doc', ctx.doc);
  if (al.allowlist_anchor) argv.push('--allowlist-anchor', al.allowlist_anchor);
  if (al.allowlist_approved_blob) argv.push('--allowlist-approved-blob', al.allowlist_approved_blob);
  const r = runSub(ctx, argv);
  if (!r.json || !Object.values(X.VERDICTS).includes(r.json.verdict)) {
    return { ok: false, reason: X.REASONS.malformed, detail: r.stderr || `normalize exited ${r.status} without a verdict` };
  }
  // A pass is a pass only when normalize also EXITED 0 — a `pass` in stdout next
  // to a non-zero exit is a contract break, never a verdict to trust.
  if (r.json.verdict === X.VERDICTS.PASS && r.status !== 0) {
    return { ok: false, reason: X.REASONS.malformed, detail: `normalize printed pass but exited ${r.status}` };
  }
  const j = r.json;
  return { ok: true, verdict: j.verdict, reason: j.reason || null, detail: j.reason_detail || null, findingsPath: j.findings_path || null, xreviewPath: j.xreview_path || null, quarantinedBlocking: Number.isInteger(j.quarantined_blocking) ? j.quarantined_blocking : 0, entry: isPlainObject(j.index_entry) ? j.index_entry : {} };
}

function nextFor(ctx, verdict) {
  if (ctx.isDesign || verdict !== X.VERDICTS.FAIL_WITH_FINDINGS || ctx.round >= X.ROUND_CAP) return null; // a design review has no revision round (spec 025 W5)
  const disp = dispositionsPath(ctx, ctx.round);
  return {
    round_cmd: `node ${A1_TOOLS} xprov gate --phase ${ctx.phase} --gate ${ctx.gate} --round ${ctx.round + 1}`,
    dispositions_path: disp,
  };
}

function stepObserve(ctx, out, entry, state) {
  const pass = out.verdict === X.VERDICTS.PASS;
  const msg = clip(`${ctx.gate} ${scopeOf(ctx.wave)}${ctx.lane ? ` lane ${ctx.lane}` : ''} round ${ctx.round}: ${out.verdict}${out.reason ? ` (${out.reason})` : ''}${out.findings_path ? ` — findings ${path.basename(out.findings_path)}` : ''}`, X.TITLE_MAX_CHARS * 4);
  observe({
    repoRoot: ctx.root, agent: EXTERNAL_AGENT, skill: obsSkill(ctx), phase: ctx.phase, wave: ctx.wave, lane: ctx.lane || undefined,
    type: pass ? 'gap' : 'blocker', severity: pass ? 'minor' : 'major', msg, provider: 'codex',
    // Model strings come from the runner record; only a shape observe accepts
    // is forwarded, anything else falls back to observe's literals — a hostile
    // observed_models[0] must never cost the observation.
    modelRequested: typeof entry.model_requested === 'string' && MODEL_RE.test(entry.model_requested) ? entry.model_requested : undefined,
    modelObserved: typeof entry.model_observed === 'string' && MODEL_RE.test(entry.model_observed) ? entry.model_observed : undefined,
    ...runFields(ctx, state, out),
  });
  state.observed = true;
}

function appendLog(ctx, out, snapState, state) {
  if (!keepReviewLogs()) return; // spec 027 FR-032: the review log is opt-in (A1_KEEP_REVIEW_LOGS=1)
  const file = path.join(ctx.phaseDir, LOG_FILE);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : LOG_HEADER;
  const none = C.oneLine;
  const entry = [
    `## gate ${ctx.gate} · ${scopeOf(ctx.wave)}${ctx.lane ? ` · lane ${ctx.lane}` : ''} · round ${ctx.round} · ${nowIso()}`, '',
    ...(ctx.isDesign ? [`- doc: ${none(ctx.doc)}`, `- doc_body_sha256: ${none(ctx.docBodySha)}`] : []),
    `- step: ${none(out.step)}`, `- verdict: ${none(out.verdict)}`, `- reason: ${none(out.reason)}`, `- detail: ${none(clip(out.reason_detail, DETAIL_MAX_CHARS))}`,
    `- enforcement: ${ctx.enforcement}`, `- xreview: ${none(out.xreview_path)}`, `- result: ${none(out.result_path)}`, `- findings: ${none(out.findings_path)}`,
    `- snapshot: ${none(snapState)}`, ...(state && state.recovery.length ? [`- recovery: ${none(JSON.stringify(state.recovery))}`] : []), '',
  ].join('\n');
  writeTextAtomic(file, `${existing}${existing.endsWith('\n') ? '' : '\n'}\n${entry}`);
}

/** The report after normalize; a REVISE at the cap round is reported as fail/round_cap. */
function reviewedOutcome(ctx, base, al, ran, norm) {
  const reviewed = Object.freeze({
    ...base, ...al, run_porcelain: ran.porcelain, result_path: ran.resultPath, findings_path: norm.findingsPath, xreview_path: norm.xreviewPath, step: 'normalize',
    verdict: norm.verdict, reason: norm.reason, reason_detail: norm.detail, quarantined_blocking: norm.quarantinedBlocking, next: nextFor(ctx, norm.verdict),
  });
  return !ctx.isDesign && norm.verdict === X.VERDICTS.FAIL_WITH_FINDINGS && ctx.round >= X.ROUND_CAP
    ? Object.freeze({ ...reviewed, verdict: X.VERDICTS.FAIL, reason: X.REASONS.round_cap, reason_detail: `REVISE at round ${ctx.round} = cap`, next: null })
    : reviewed;
}

/** `denied` on a `permitted-repos` row: no run, one log entry, one observation (spec 012 FR-002). */
function recordNotApplicable(ctx, base, permit) {
  const result = Object.freeze({
    ...base, verdict: X.VERDICT_NOT_APPLICABLE, step: 'permit-check', reason: X.REASONS.external_review_denied, permit_state: permit.state,
    reason_detail: `denied by ${permit.decided_by} on ${permit.decided_on}; the owner's denial store agrees`,
  });
  appendLog(ctx, result, 'none');
  observe({
    repoRoot: ctx.root, agent: EXTERNAL_AGENT, skill: obsSkill(ctx), phase: ctx.phase, wave: ctx.wave, lane: ctx.lane || undefined,
    type: 'gap', severity: 'minor', pattern: RETRO_ISSUE_NOT_APPLICABLE, provider: 'codex',
    msg: clip(`${ctx.gate} ${scopeOf(ctx.wave)}${ctx.lane ? ` lane ${ctx.lane}` : ''}: not_applicable (external_review denied by the owner)`, X.TITLE_MAX_CHARS * 4),
  });
  return result;
}

/** spec 038 FR-029: no claimed request, no spawn. The outcome leaves one observation line with the sticky booleans; a trace that cannot be written fails the call. */
function notRequestedResult(ctx, base) {
  const out = RG.notRequested(base, ctx.root);
  const o = { root: ctx.root, repoKey: C.commonDirOf(ctx.root), phase: ctx.phase, gate: ctx.gate, planSha: RG.targetShaOf(ctx), skill: obsSkill(ctx) };
  const t = STK.trace({ ...o, state: STK.notRequestedState(o) });
  return t.ok ? out : Object.freeze({ ...out, verdict: X.VERDICTS.FAIL, reason: X.REASONS.malformed, step: 'observe', reason_detail: `the observation line of ${X.REASONS.codex_not_requested} could not be written (${t.why})` });
}

/** Runs the chain; returns a frozen stdout report (never throws for a failing
 * step — only usage errors throw A1_INPUT before anything is created). */
function gate(o) {
  const ctx = resolveGateArgs(o);
  const state = { recovery: [], runnerCalls: 0, logged: false, observed: false };
  const out = driveGate(ctx, state);
  return state.logged ? finishRun(ctx, state, out) : out;
}

/** The newest index pass whose run dir proves an APPROVED review of exactly the current PLAN.md, or null. */
function passFor(ctx) {
  const index = readIndex(ctx.indexPath);
  const buf = C.readNoFollow(ctx.planPath, X.MAX_RESULT_BYTES * 4);
  if (index === null || !buf) return null;
  const planSha = C.sha256(buf);
  const hits = index.filter((e) => e.gate === ctx.gate && e.verdict === X.VERDICTS.PASS && e.waived !== true && e.plan_sha256 === planSha && RR.planPassValid(e.result_path, planSha, undefined, ctx.gate));
  return hits.length ? hits[hits.length - 1] : null;
}

/** spec 025 W5/FR-014: the newest recorded real Codex verdict (pass or fail-with-findings) for exactly this doc body in any phase (xprov-design.findRecorded). Request-scoped, no cache. */
function designPassReuse(ctx) {
  return DS.findRecorded(ctx.root, ctx.doc, ctx.docBodySha);
}

function driveGate(ctx, state) {
  const base = Object.freeze({ verdict: X.VERDICTS.FAIL, reason: null, reason_detail: null, step: null, gate: ctx.gate, phase: ctx.phase, wave: ctx.wave, lane: ctx.lane, round: ctx.round, mode: ctx.mode, enforcement: ctx.enforcement, findings_path: null, xreview_path: null, result_path: null, next: null, gitleaks: null, ...(ctx.isDesign ? { doc: ctx.doc, doc_body_sha256: ctx.docBodySha } : {}), ...allowlistFields({}) });
  // A failing step is a FAIL whatever was reached so far — after normalize
  // produced a pass, a broken observe step must not leave `pass` in stdout.
  // `extra` carries the fields already known at that step (e.g. result_path).
  const fail = (step, reason, detail, extra) => Object.freeze({ ...base, ...(extra || {}), verdict: X.VERDICTS.FAIL, step, reason, reason_detail: detail || null, next: null });
  // permit-check FIRST and outside the logged section: a repository without a
  // permission record gets no a1 write at all — no PLAN-REVIEW-LOG.md entry, no
  // xreview/ (Reinhard, PR review MAJOR 1; the W5 rule for every xprov writer).
  // spec 025: no placement rule any more — every plan reaches this permit branch first (no permit and denied stay not_applicable)
  const { permit, notApplicable: na } = permitFor(ctx.root, ctx.gate);
  if (na) return NP.isNoPermit(permit) ? NP.result(base, permit) : recordNotApplicable(ctx, base, permit);
  if (!permit.ok) {
    const everyRepo = permit.state === PERMIT_STATES.DENIED; // `denied` on an `applies_to: all` row still fails
    return fail('permit-check', everyRepo ? X.REASONS.external_review_not_permitted : permit.reason, everyRepo ? `external_review: denied, but ${ctx.gate} applies to every repository` : permit.detail, { permit_state: permit.state });
  }
  // spec 025 W4 (one run per state): an unchanged PLAN.md that already holds a valid pass is answered from it, no runner call (same proof as load-check)
  const reusedDesign = ctx.isDesign ? designPassReuse(ctx) : null;
  const reused = ctx.isDesign ? (reusedDesign && reusedDesign.entry) : (ctx.explicitRound ? null : passFor(ctx)); // an explicit --round is a deliberate re-run and is never answered from a pass
  if (reused) {
    const failed = reusedDesign !== null && reusedDesign.kind === X.VERDICTS.FAIL_WITH_FINDINGS; // FR-014: an unchanged doc with a recorded REVISE is answered from it, findings included
    const detail = ctx.isDesign ? (failed ? 'unchanged_design_result_reused' : 'unchanged_design_pass_reused') : 'unchanged_plan_pass_reused';
    const r = Object.freeze({ ...base, verdict: failed ? X.VERDICTS.FAIL_WITH_FINDINGS : X.VERDICTS.PASS, step: 'reuse', reason: null, reason_detail: detail, findings_path: failed ? reusedDesign.findings_path : null, result_path: reused.result_path || null, xreview_path: reused.xreview_path || null, next: null });
    state.logged = true; state.observed = true; appendLog(ctx, r, 'none', state); return r; // observed = true: no run, so no run observation
  }
  const dl = ctx.isDesign ? null : DL.prepare(ctx); // FR-030: after a passed plan review only the changed sections go out; a cosmetic edit sends nothing
  if (dl && dl.kind === 'cosmetic') { const r = DL.passResult(base, dl); state.logged = true; appendLog(ctx, r, 'none', state); return r; }
  if (!ctx.isDesign && ctx.round > X.ROUND_CAP) { DL.cleanup(dl); const r = fail('round', X.REASONS.round_cap, `round ${ctx.round} > cap ${X.ROUND_CAP}`); state.logged = true; appendLog(ctx, r, 'none', state); return r; }
  // spec 038 FR-001/FR-002/FR-010: no claimed owner request for this repo, phase, gate and target hash means no spawn and no a1 write
  const asked = RG.requestRefusal(ctx.root) === null ? RG.findRequest(ctx) : null;
  if (asked === null) { DL.cleanup(dl); return notRequestedResult(ctx, base); }
  const early = RG.gateRefusal(ctx, asked); // spec 038 FR-023/FR-026: audit line, budget and round, before any snapshot
  if (early) { DL.cleanup(dl); return fail('request-check', early.reason, early.detail); }
  const prior = ctx.isDesign ? null : priorRound(ctx); // usage errors surface before any side effect (exit 2 writes nothing)
  const dctx = dl ? Object.freeze({ ...ctx, deltaFile: dl.file }) : ctx;
  let snap = null;
  let feedback = null;
  let result;
  try {
    const fixed = R.preflightWithRepair({ pluginAllowlist: ctx.pluginAllowlist });
    state.recovery = addRecovery(state.recovery, fixed.recovery);
    const pre = fixed.pre;
    if (!pre.ok) return (result = fail('preflight', pre.reason, pre.failed.join(', ')));
    // FR-011 / SEC-2: no gate that sends to Codex degrades to patterns-only (blocking or warning, plan or design); no snapshot is made without gitleaks.
    if (resolveTool('gitleaks') === null) return (result = fail('preflight', X.REASONS.preflight_failed, GITLEAKS_MISSING_DETAIL));
    if (prior) feedback = writeFeedback(prior);
    const sb = R.snapshotWithBase(ctx, (b) => stepSnapshot(b === ctx.base ? dctx : Object.freeze({ ...dctx, base: b }), feedback));
    state.recovery = addRecovery(state.recovery, sb.recovery);
    const snapped = sb.snapped;
    const runCtx = Object.freeze({ ...ctx, request: asked.audit, ...(sb.base === ctx.base ? {} : { base: sb.base }) });
    const al = snapped.ok ? Object.freeze({ ...snapped.allowlist, gitleaks: snapped.gitleaks }) : snapped.allowlist;
    noteAllowlist(ctx, al);
    if (!snapped.ok) return (result = fail('snapshot', snapped.reason, snapped.detail, al));
    snap = snapped.snapshot;
    const sent = ctx.isDesign ? RG.designSent(snapped.inputs.plan) : sentPlanSha(dl, snap); // FR-024: what is about to be sent, not what the claim saw
    const late = RG.gateRefusal(ctx, asked, sent === null ? '' : sent);
    if (late) return (result = fail('request-check', late.reason, late.detail, al));
    const rv = R.reviewSteps(() => { state.runnerCalls += 1; const r1 = stepRun(Object.freeze({ ...runCtx, sentSha: sent }), snap, snapped.inputs); return dl && r1.ok && !DL.stamp(r1.resultPath, dl, ctx.root) ? { ok: false, reason: X.REASONS.malformed, detail: 'the delta marker could not be written next to the run record' } : r1; }, // FR-030: the marker must exist before normalize reads the record
     (p) => stepNormalize(ctx, p, al));
    state.recovery = R.runnerRecovery(rv).reduce(addRecovery, state.recovery);
    const { ran, norm } = rv;
    if (!ran.ok) {
      // spec 025 W6 (FR-019): a failed Codex run (usage limit, transport error, timeout — after the bounded retries) ends Claude-only, recorded, no waiver
      if (ran.reason === X.REASONS.runner_failed && ran.outage) { const un = recordUnavailable(ctx, base, al, ran, sentPlanSha(dl, snap)); if (un) return (result = un); }
      return (result = fail('run', ran.reason, ran.detail, { ...al, run_porcelain: ran.porcelain || null }));
    }
    if (!RR.writeRequestLink(ran.resultPath, { request: asked.audit, gate: ctx.gate, phase: ctx.phase, round: ctx.round }, ctx.root)) return (result = fail('run', X.REASONS.malformed, 'the request link could not be written next to the run record', { ...al, result_path: ran.resultPath })); // wave 6 reads the result of a spawn through it
    if (al.excluded.length && !RR.writeExcluded(ran.resultPath, al.excluded, ctx.root)) return (result = fail('run', X.REASONS.malformed, 'the excluded-files record could not be written next to the run record', { ...al, result_path: ran.resultPath }));
    if (al.approved_hits.length && !HC.writeApproved(ran.resultPath, al.approved_hits, ctx.root)) return (result = fail('run', X.REASONS.malformed, 'the approved-hits record could not be written next to the run record', { ...al, result_path: ran.resultPath }));
    if (!norm.ok) return (result = fail('normalize', norm.reason, norm.detail, { ...al, result_path: ran.resultPath }));
    if (rv.fallback && markedFallback(ctx, ran, norm)) return (result = Object.freeze({ ...base, ...al, run_porcelain: ran.porcelain, result_path: ran.resultPath, xreview_path: norm.xreviewPath, step: 'normalize', verdict: X.VERDICT_NOT_APPLICABLE, reason: X.REASONS.codex_blocked_fallback, reason_detail: R.BLOCKED_NOTICE, next: null }));
    const capped = reviewedOutcome(ctx, base, al, ran, norm);
    try { stepObserve(ctx, capped, norm.entry, state); } catch (e) { return (result = fail('observe', X.REASONS.malformed, e.message, { ...al, result_path: ran.resultPath, findings_path: norm.findingsPath, xreview_path: norm.xreviewPath })); }
    return (result = capped);
  } finally {
    // MINOR (a): a failed cleanup is logged by path, never disguised as 'none'.
    let snapState = 'none';
    if (snap) { try { cleanupSnapshot(snap); snapState = 'removed'; } catch (_e) { snapState = `cleanup failed: ${snap}`; } }
    if (feedback) G.rmTree(path.dirname(feedback), { roots: [os.tmpdir()], prefix: FEEDBACK_DIR_PREFIX, force: true });
    DL.cleanup(dl);
    // Only a step OUTCOME is logged. A throw (usage error from preflight's
    // codexHome(), an unexpected exception) leaves `result` unset: exit 2 must
    // write nothing, and an internal error must not pose as a gate entry.
    if (result) { state.logged = true; appendLog(ctx, result, snapState, state); }
  }
}

/**
 * spec 025 W6 (FR-019): the Codex run failed. Writes a1's marker run dir and ONE index row `{verdict: not_applicable, reason: codex_unavailable}` bound to the
 * PLAN.md sha (plan gate) or the doc + body hash (design gate), and returns the not_applicable outcome; null when the marker or the index cannot be written
 * (the caller then keeps the plain `runner_failed`). load-check accepts the row only through the marker (xprov-accept.cjs).
 */
function recordUnavailable(ctx, base, al, ran, sentSha) {
  if (!ctx.isDesign && !/^[0-9a-f]{64}$/.test(String(sentSha))) return null; // no recorded hash of what was sent: keep the plain failure
  const key = ctx.isDesign ? { doc: ctx.doc, doc_body_sha256: ctx.docBodySha } : { plan_sha256: sentSha };
  const index = readIndex(ctx.indexPath);
  if (index === null) return null;
  const resultPath = RR.writeUnavailableMarker(ctx.root, { gate: ctx.gate, ...key });
  if (resultPath === null) return null;
  const detail = clip(ran.detail, DETAIL_MAX_CHARS);
  const entry = Object.freeze({ gate: ctx.gate, wave: ctx.wave, lane: ctx.lane, round: ctx.round, ts: nowIso(), verdict: X.VERDICT_NOT_APPLICABLE, reason: X.REASONS.codex_unavailable, ...key, model_requested: X.MODEL_PINNED, result_path: resultPath, reason_detail: detail });
  fs.mkdirSync(path.dirname(ctx.indexPath), { recursive: true });
  writeTextAtomic(ctx.indexPath, `${JSON.stringify([...index, entry], null, 2)}\n`);
  return Object.freeze({ ...base, ...al, run_porcelain: ran.porcelain || null, result_path: resultPath, xreview_path: null, step: 'run', verdict: X.VERDICT_NOT_APPLICABLE, reason: X.REASONS.codex_unavailable, reason_detail: detail, next: null });
}

/** The sha of the PLAN.md the run was sent (SEC-5: never the live file after the run): the delta's full-plan sha, else the input hash the snapshot recorded. */
function sentPlanSha(dl, snap) {
  if (dl) return dl.planSha;
  const rec = storedInputHashes(snap);
  return rec && typeof rec.plan === 'string' ? rec.plan : null;
}

/** The stderr notice line of a not_applicable result. */
function notApplicableNotice(r) {
  if (r.reason === X.REASONS.codex_blocked_fallback) return R.BLOCKED_NOTICE;
  if (r.reason === X.REASONS.codex_not_requested) return RG.NOT_REQUESTED_NOTICE;
  return r.reason === X.REASONS.codex_unavailable ? AC.UNAVAILABLE_NOTICE : noticeOf(r.permit_state);
}

/** The blocked fallback is real only with a1's marker in the run dir of the second BLOCKED answer (bound to the plan sha normalize recorded). */
function markedFallback(ctx, ran, norm) {
  try { return R.markFallback(ran.resultPath, ctx.gate, norm.entry && norm.entry.plan_sha256, ctx.root); } catch (_e) { return false; }
}

const addRecovery = (list, note) => (note ? [...list, note] : list);

/** Owner hand-offs this result asks for: the terminal command of a missing permit, the allowlist question of an uncovered secret hit (spec 016 FR-035). */
function ownerHandoffs(out) {
  return (out.step === 'permit-check' && permitHint(out.permit_state) ? 1 : 0) + (Array.isArray(out.uncovered) && out.uncovered.length ? 1 : 0);
}

/** The four run fields of the observation line (FR-035). `codex_runs` is 1 only for the first line of a gate target that reached the runner: rounds, retries and delta runs collapse (FR-022). */
function runFields(ctx, state, out) {
  const first = state.runnerCalls > 0 && runsCounted({ repoRoot: ctx.root, phase: ctx.phase, gate: ctx.gate, wave: ctx.wave, lane: ctx.lane }) === 0;
  return { gate: ctx.gate, ownerHandoffs: ownerHandoffs(out), codexRuns: first ? 1 : 0, abortReason: out.verdict === X.VERDICTS.FAIL && out.reason ? out.reason : null, recovered: R.recovered(state.recovery), ...(state.recovery.length ? { recovery: compactRecovery(state.recovery) } : {}) };
}

/** One observation per gate run that got past placement and permit (the paths that write nothing by FR-012/FR-020 append nothing). */
function finishRun(ctx, state, out) {
  const final = Object.freeze({ ...out, ...(state.recovery.length ? { recovery: Object.freeze([...state.recovery]) } : {}) });
  if (!state.observed) {
    const quiet = final.verdict === X.VERDICTS.PASS || final.verdict === X.VERDICT_NOT_APPLICABLE;
    try {
      observe({
        repoRoot: ctx.root, agent: EXTERNAL_AGENT, skill: obsSkill(ctx), phase: ctx.phase, wave: ctx.wave, lane: ctx.lane || undefined,
        type: quiet ? 'gap' : 'blocker', severity: quiet ? 'minor' : 'major', ...(final.verdict === X.VERDICT_NOT_APPLICABLE ? { pattern: RETRO_ISSUE_NOT_APPLICABLE } : {}), provider: 'codex',
        msg: clip(`${ctx.gate} ${scopeOf(ctx.wave)}${ctx.lane ? ` lane ${ctx.lane}` : ''} round ${ctx.round}: ${final.verdict}${final.reason ? ` (${final.reason} at ${final.step})` : ''}`, X.TITLE_MAX_CHARS * 4),
        ...runFields(ctx, state, final),
      });
    } catch (e) { process.stderr.write(`xprov gate: observation not written: ${clip(String(e && e.message), 200)}\n`); }
  }
  return final;
}

// ---------- load-check ----------

/** Why load-check refuses, for the detail line. */
function loadCheckDetail(newest, planSha, store) {
  const pass = newest ? `newest pass entry reviewed plan_sha256 ${newest.plan_sha256}, current PLAN.md is ${planSha}` : 'no plan-review-xprov entry with verdict pass';
  return store.ok || store.missing ? `${pass}; no store waiver bound to this PLAN.md` : `${pass}; waiver store not usable (${store.why})`;
}

function loadCheck(o) {
  const ctx = phaseContext(o.phase);
  const gate = X.GATE_IDS.PLAN_REVIEW;
  const enforcement = enforcementFor(gate);
  if (!fs.existsSync(ctx.planPath)) throw inputError(`PLAN.md not found in ${ctx.phaseDir}`);
  if (o.expectSha !== undefined && !/^[0-9a-f]{64}$/.test(String(o.expectSha))) throw inputError('--expect-sha must be a lowercase sha256');
  const planSha = sha256(fs.readFileSync(ctx.planPath));
  const moved = o.expectSha !== undefined && o.expectSha !== planSha;
  const movedDetail = `PLAN.md changed since Load: accepted ${o.expectSha}, now ${planSha}`;
  // A denied repository is read at check time from the permit state, never from an index row (spec 012 FR-005).
  const np = permitFor(ctx.root, gate);
  if (np.notApplicable) {
    return Object.freeze({
      ok: !moved, gate, enforcement, phase: ctx.phase, plan_sha256: planSha, accepted: moved ? null : NOT_APPLICABLE_ACCEPTED,
      matched_entry: null, matched_waiver: null, newest_pass: null, permit_state: np.permit.state,
      reason: moved ? X.REASONS.plan_changed : null, detail: moved ? movedDetail : null,
    });
  }
  const index = readIndex(ctx.indexPath);
  if (index === null) throw inputError(`index.json unparseable or not an array of objects: ${ctx.indexPath}`);
  // index.json rows are pointers (Reinhard M1): a pass row counts only when its run dir in
  // our artifacts holds a completed APPROVED review of this PLAN.md; `waived: true` never counts.
  const passes = index.filter((e) => e.gate === gate && e.verdict === X.VERDICTS.PASS && e.waived !== true && RR.planPassValid(e.result_path, planSha, undefined, gate));
  const newest = passes.length ? [...passes].sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))[passes.length - 1] : null;
  const store = WV.readWaivers();
  const waiver = newest !== null && newest.plan_sha256 === planSha ? null : WV.planWaiver(store, { repo: C.commonDirOf(ctx.root), phase: ctx.phase, plan_sha256: planSha });
  // spec 016 FR-026 / FR-025: twice BLOCKED, or round_cap closed by dispositions; a1's marker in the run dir is the proof, the index row only points at it
  const side = newest === null && waiver === null ? AC.planSideRecord(index, gate, planSha, ctx.root, fs.readFileSync(ctx.planPath, 'utf8')) : null;
  const existing = newest !== null && newest.plan_sha256 === planSha ? 'pass' : (waiver ? 'waiver' : (side ? side.accepted : null));
  // spec 038 FR-003/FR-005: after every existing accepted value was tried, and only in a permitted repository: nobody asked and nothing ran
  const nr = existing === null && !moved && np.permit.ok === true ? STK.accept({ root: ctx.root, repoKey: C.commonDirOf(ctx.root), phase: ctx.phase, gate, planSha, indexPath: ctx.indexPath, skill: 'a1-execute' }) : null;
  const accepted = existing !== null ? existing : (nr !== null && nr.accepted ? AC.NOT_REQUESTED : null);
  const ok = accepted !== null && !moved;
  return Object.freeze({
    ok, gate, enforcement, phase: ctx.phase, plan_sha256: planSha, accepted,
    matched_entry: accepted === 'pass' && newest ? newest : (side ? side.entry : null), carried_from: side && side.carried_from ? side.carried_from : null, matched_waiver: accepted === 'waiver' ? waiver : null,
    newest_pass: newest ? { ts: newest.ts, plan_sha256: newest.plan_sha256, round: newest.round } : null,
    reason: ok ? null : (moved ? X.REASONS.plan_changed : X.REASONS.plan_review_missing),
    detail: ok ? null : (moved ? movedDetail : `${loadCheckDetail(newest, planSha, store)}${nr !== null && nr.why ? `; ${nr.why}` : ''}`),
  });
}

// ---------- waive (human only) ----------

/** The single-line text flags of a waiver (`--reason`, `--by`). */
function oneLineFlag(value, name, max) {
  const s = String(value == null ? '' : value).trim();
  // one line of text: newlines would let a waiver forge a second XREVIEW bullet or index field
  if (s === '' || /[\x00-\x1f\x7f]/.test(s) || new RegExp(C.LINE_BREAKERS_RE.source).test(s)) throw inputError(`--${name} must be a non-empty single line without control, line-separator or bidi characters`);
  if (s.length > max) throw inputError(`--${name} exceeds ${max} characters`);
  return s;
}

/** Every key part, computed here (FR-007 binding) — never from a flag value. */
function waiverKey(ctx, gate) {
  const repo = C.commonDirOf(ctx.root);
  if (!repo) throw inputError(`no git-common-dir for ${ctx.root}`);
  if (!fs.existsSync(ctx.planPath)) throw inputError(`PLAN.md not found in ${ctx.phaseDir}`);
  const key = { repo, phase: ctx.phase, gate, plan_sha256: WV.planShaOf(ctx.planPath), wave: null, lane: null, head: null, base: null };
  return key;
}

/** Mirror without authority: index.json row, XREVIEW section, observation. */
function mirrorWaiver(ctx, rec) {
  const index = readIndex(ctx.indexPath);
  if (index === null) throw inputError(`index.json unparseable or not an array of objects: ${ctx.indexPath}`);
  const entry = Object.freeze({ gate: rec.gate, wave: rec.wave, lane: rec.lane, waived: true, reason: rec.reason, by: rec.by, ts: rec.ts, plan_sha256: rec.plan_sha256, head: rec.head, base: rec.base, authority: 'store' });
  fs.mkdirSync(path.dirname(ctx.indexPath), { recursive: true });
  writeTextAtomic(ctx.indexPath, `${JSON.stringify([...index, entry], null, 2)}\n`);
  const scope = `${scopeOf(rec.wave)}${rec.lane ? ` · lane ${rec.lane}` : ''}`;
  const xreviewPath = appendXreviewNote(ctx.phaseDir, `Waiver · ${rec.gate} · ${scope}`, [`gate: ${rec.gate}`, `scope: ${scope}`, 'waived: true', `reason: ${rec.reason}`, `by: ${rec.by}`, `plan_sha256: ${rec.plan_sha256}`, ...(rec.head ? [`head: ${rec.head}`, `base: ${rec.base}`] : []), `ts: ${rec.ts}`, 'authority: ~/.a1-xprov waiver store (this section is a mirror)']);
  // MINOR (b): a waiver is an observation too — the learning loop must see it
  // (pattern xprov_waived, the tag the retro carries in `issues`).
  const obs = observe({
    repoRoot: ctx.root, agent: EXTERNAL_AGENT, skill: rec.wave === null ? 'a1-plan' : 'a1-execute', phase: ctx.phase, wave: rec.wave, lane: rec.lane || undefined,
    type: 'gap', severity: 'major', pattern: RETRO_ISSUE_WAIVED, msg: clip(`waived ${rec.gate} ${scope}: ${rec.reason}`, X.TITLE_MAX_CHARS * 4), provider: 'codex',
  });
  return { entry, xreviewPath, observationFile: obs && obs.file ? obs.file : null };
}

/** HUMAN ONLY. Returns { code, msg, out? }; nothing is written unless every guard holds and the gate id is typed back. */
function waive(o) {
  const ctx = phaseContext(o.phase);
  const gate = requireGateId(o.gate);
  if (gate !== X.GATE_IDS.PLAN_REVIEW) throw inputError(`waive serves ${X.GATE_IDS.PLAN_REVIEW} only (${gate} is a warning review of a design file; there is nothing to waive)`);
  enforcementFor(gate);
  if (o.wave !== undefined || o.lane !== undefined || o.base !== undefined || o.workPath !== undefined) throw inputError('plan-review-xprov takes no --wave, --lane, --base or --work-path');
  const reason = oneLineFlag(o.reason, 'reason', REASON_MAX_CHARS);
  const by = C.validatePlainBy(oneLineFlag(o.by, 'by', BY_MAX_CHARS)); // spec 016 FR-011, SEC-4
  const refusal = guardRefusal(); // the owner-approval guards, one implementation (xprov-approve.cjs)
  if (refusal) return { code: X.EXIT_USAGE, msg: `${refusal}. Run it yourself in a separate terminal (not through an agent and not via the ! prefix). Nothing written.` };
  let key;
  try { key = waiverKey(ctx, gate); } catch (e) { if (e.code === 'A1_WAIVE_KEY') return { code: X.EXIT_FAIL, msg: `${e.message}; nothing written` }; throw e; }
  const err = (line) => process.stderr.write(`${line}\n`);
  err(`Waiver for ${gate} · phase ${ctx.phase}`);
  for (const k of ['repo', 'plan_sha256', 'head', 'base']) if (key[k] !== null) err(`  ${k}: ${key[k]}`);
  err(`  reason: ${reason}`); err(`  by: ${by}`);
  err('A waiver is not a pass; it unblocks only this key, and only until PLAN.md (or the head) changes.');
  process.stderr.write(`Type the gate id (${gate}) to record it: `);
  const typed = readTypedLine();
  if (typed !== gate) return { code: X.EXIT_USAGE, msg: `typed ${JSON.stringify(clip(typed, 40))}, expected ${gate}; nothing written` };
  const rec = { ...key, reason, by, ts: nowIso() };
  const AU = require('./xprov-audit.cjs');
  // spec 016 FR-010 + R-4: the chain line first; the store is read and written back inside the owner-store lock (a parallel chat waiver survives)
  const file = AU.withStoreLock(() => { AU.appendAudit({ repo: key.repo, action: AU.ACTION.WAIVE }); return WV.appendWaiver(rec, writeGuardedStore); });
  const m = mirrorWaiver(ctx, rec);
  return { code: X.EXIT_PASS, msg: `recorded a human waiver for ${gate} ${scopeOf()} in ${file} — add ${RETRO_ISSUE_WAIVED} to the retro's issues and keep gates_fired verdict as it was — a waiver is not a pass`,
    out: { ok: true, waiver: rec, store: file, entry: m.entry, index_path: ctx.indexPath, xreview_path: m.xreviewPath, observation_file: m.observationFile, retro_issue: RETRO_ISSUE_WAIVED } };
}

// ---------- CLI plumbing ----------

const usageExit = (msg) => C.usageExit('', msg);
const finish = (report, code) => C.emitJson(report, code);

function withFlags(args, known, sub, body) {
  const flags = parseFlags(args || [], known);
  if (flags._.length) return usageExit(`${sub}: unexpected argument ${JSON.stringify(clip(flags._[0], 80))}`);
  try { return body(flags); } catch (e) {
    if (e && e.code === 'A1_INPUT') return usageExit(`${sub}: ${e.message}`);
    throw e;
  }
}

function cmdXprovGate(args) {
  if ((args || []).some((a) => /^--(resume|feedback)(=|$)/.test(String(a)))) return usageExit(RESUME_GONE);
  const known = { phase: 'str', gate: 'str', wave: 'str', lane: 'str', base: 'str', 'work-path': 'str', round: 'str', timeout: 'str', 'allow-plugins': 'str', doc: 'str' };
  return withFlags(args, known, 'gate', (f) => {
    if (!f.gate || !f.phase) return usageExit('gate requires --phase <name> --gate <id>');
    const r = gate({ phase: f.phase, gate: f.gate, doc: f.doc, wave: f.wave, lane: f.lane, base: f.base, workPath: f['work-path'], round: f.round, timeout: f.timeout, allowPlugins: f['allow-plugins'] });
    process.stderr.write(`xprov gate ${r.gate} ${scopeOf(r.wave)} round ${r.round}: ${r.verdict}${r.reason ? ` (${r.reason} at ${r.step})` : ''} — enforcement ${r.enforcement}\n`);
    if (r.verdict === X.VERDICT_NOT_APPLICABLE) process.stderr.write(`xprov gate: ${notApplicableNotice(r)}\n`);
    for (const x of r.recovery || []) process.stderr.write(`xprov gate: recovery ${x.action}: ${x.ok ? 'worked' : 'did not help'}\n`);
    if (r.step === 'permit-check' && permitHint(r.permit_state)) process.stderr.write(`xprov gate: ${permitHint(r.permit_state)}\n`);
    if (r.allowlist_note) process.stderr.write(`xprov gate: allowlist not applied: ${r.allowlist_note}\n`);
    for (const x of r.allowlist_stale) process.stderr.write(`xprov gate: warning allowlist_stale: ${x.path} · ${x.pattern}\n`);
    for (const u of r.uncovered) process.stderr.write(`xprov gate: uncovered secret-pattern hit: ${u.path} · ${u.pattern}\n`);
    return finish(r, r.verdict === X.VERDICTS.PASS ? X.EXIT_PASS : X.EXIT_FAIL);
  });
}

function cmdXprovLoadCheck(args) {
  return withFlags(args, { phase: 'str', 'expect-sha': 'str' }, 'load-check', (f) => {
    if (!f.phase) return usageExit('load-check requires --phase <name> [--expect-sha <sha256>]');
    const r = loadCheck({ phase: f.phase, expectSha: f['expect-sha'] });
    process.stderr.write(r.ok ? `xprov load-check: ${r.accepted === NOT_APPLICABLE_ACCEPTED ? noticeOf(r.permit_state) : (AC.sideNotice(r.carried_from ? 'carried' : r.accepted, R.BLOCKED_NOTICE) || `PLAN.md matches ${r.accepted === 'waiver' ? `a store waiver for ${r.gate} (not a pass)` : `the newest ${r.gate} pass`}`)}\n` : `xprov load-check: ${r.reason} — ${r.detail} (enforcement ${r.enforcement})\n`);
    return finish(r, r.ok ? X.EXIT_PASS : X.EXIT_FAIL);
  });
}

function cmdXprovWaive(args) {
  return withFlags(args, { phase: 'str', gate: 'str', wave: 'str', lane: 'str', base: 'str', 'work-path': 'str', reason: 'str', by: 'str' }, 'waive', (f) => {
    if (!f.phase || !f.gate || f.reason === undefined || f.by === undefined) return usageExit('waive requires --phase <name> --gate <id> --reason "<text>" --by <name>');
    const r = waive({ phase: f.phase, gate: f.gate, wave: f.wave, lane: f.lane, base: f.base, workPath: f['work-path'], reason: f.reason, by: f.by });
    process.stderr.write(`xprov waive: ${r.msg}\n`);
    if (r.out) return finish(r.out, r.code);
    process.exitCode = r.code;
    return null;
  });
}

module.exports = {
  registryEnforcement, appliesToFor, readIndex, sameWave, gate, loadCheck, waive, mirrorWaiver, ownerHandoffs,
  cmdXprovGate, cmdXprovLoadCheck, cmdXprovWaive,
};
