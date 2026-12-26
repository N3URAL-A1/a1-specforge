'use strict';

// `review round` — cumulative review/audit round limit (gate `review-round-limit`, a1-evolve 2026-12-03).
//
// Why: the per-invocation "max 2 revision cycles" of a1-plan reset with every new "revision N"; ai-harness
// M1-P1 ran 14 audit rounds, the last three FAIL with 0 BLOCKER. The count now lives in the phase gate log
// (<repo>/.a1/phases/<scope>/gate-log.jsonl, hash-chained, never committed), so it survives new invocations.
//
// Call shapes, all with --phase <scope> (stripped by the gate-log hook):
//   review round --kind plan|pr --blockers N --majors N [--minors N] [--size N]   records one round (counts-only: kind pr
//                                                        only in a chain that already has counts-only pr rounds)
//   review round --kind pr --findings <head_sha>                                  records one pr round from findings.json
//   review round --kind plan|pr --qid <qid> | --decision <label> --dialog-unverified   owner decision (review-round-proof.cjs)
// Kind plan is refused in a pr-<n> scope. Every round call prints scope_first_seen: a scope name is free text, so a
// restart of the count under a new name cannot be gated, only shown.
//
// A round passes for kind `plan` with 0 BLOCKER (MAJORs become tasks or Known Issues, no new round) and for
// kind `pr` with 0 BLOCKER and 0 MAJOR (git-workflow: every BLOCKER and MAJOR is fixed before the merge).
// The second round without a pass since the last pass or owner decision exits 1 (`owner_decision`); every
// later round exits 1 (`owner_decision_pending`, recorded as refused, not counted) until a decision is
// recorded. A decision is accepted only while one is pending, so nobody resets the counter in advance.
// Class sweep duty (kind pr, spec 057 FR-008): after a counted round with a BLOCKER or MAJOR finding row, no new round is
// recorded (either call shape: exit 1 `sweep_required`, no row, nothing counted) until `review sweep` recorded the sweep for
// that round (review-sweep.cjs) or an owner decision followed; `owner_decision_pending` is evaluated first.
// Exit 0 proceed|revise|decided / 1 owner decision or sweep required / 2 usage error, missing scope or untrusted log.
// Lock: the chain read, every check, the rows rename and the gate line (appended by the facade at exit) are one step under
// the gate-log lock, so parallel calls are serialised. A failure of the exit-time line after the rows were written leaves
// k stray rows (`stray_tail_lines: k`); cut them (the repair in the rows_untrusted message) and call again.

const { spawnSync } = require('child_process');
const gateLog = require('./gate-log.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { envWithoutGitRedirects } = require('./git-env.cjs');
const rowsLib = require('./review-rows.cjs');
const proofLib = require('./review-round-proof.cjs');
const intake = require('./review-intake.cjs');

const GATE = 'review-round-limit';
const SWEEP_GATE = 'review-sweep';
const HEX40_RE = /^[0-9a-f]{40}$/;
const GIT_TIMEOUT_MS = 10000;
const MAX_ROUNDS_WITHOUT_PASS = 2;
// A plan that grew by more than this share since the first failed round of the streak is a split candidate.
const GROWTH_SPLIT_THRESHOLD = 0.25;
const KINDS = Object.freeze(['plan', 'pr']);
const PR_SCOPE_RE = /^pr-[0-9]+$/;
const COUNT_MAX = 100000;
const RESERVED_REMEDY = 'rename the class: it may not contain Review-Verlauf or a1-verlauf';
const USAGE = 'a1-tools review round --kind plan|pr (--blockers N --majors N [--minors N] [--size N] | --findings <head_sha> | --qid <qid> [--transcript <file>] [--decision simplify|split|accept] | --decision simplify|split|accept --dialog-unverified) --phase <scope>';

class UsageError extends Error {
  constructor(reason, detail, extra) {
    super(detail || reason);
    this.reason = reason;
    this.usage = true;
    this.extra = extra || {};
  }
}

function parseFlags(rest) {
  const allowed = ['--kind', '--blockers', '--majors', '--minors', '--size', '--decision', '--findings', '--qid', '--transcript'];
  const switches = ['--dialog-unverified'];
  const out = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (switches.includes(a)) {
      if (a.slice(2) in out) throw new UsageError('duplicate_flag', `${a} given twice`);
      out[a.slice(2)] = true;
      continue;
    }
    if (!allowed.includes(a)) throw new UsageError('unknown_flag', `unknown argument ${JSON.stringify(String(a).slice(0, 60))}`);
    if (i + 1 >= rest.length) throw new UsageError('missing_value', `${a} needs a value`);
    const key = a.slice(2);
    if (key in out) throw new UsageError('duplicate_flag', `${a} given twice`);
    out[key] = rest[++i];
  }
  return out;
}

function count(flags, key, required) {
  const v = flags[key];
  if (v === undefined) {
    if (required) throw new UsageError('missing_count', `--${key} is required`);
    return null;
  }
  if (!/^\d{1,6}$/.test(v) || Number(v) > COUNT_MAX) throw new UsageError('count_invalid', `--${key} must be an integer 0..${COUNT_MAX}`);
  return Number(v);
}

/** @param {{blockers:number, majors:number}} r @param {string} kind */
function roundPassed(r, kind) {
  return kind === 'plan' ? r.blockers === 0 : r.blockers === 0 && r.majors === 0;
}

/** Plan: fail | pass-with-majors | pass (Adam's rule). Pr: pass only with 0 BLOCKER and 0 MAJOR. */
function auditVerdict(r, kind) {
  if (kind === 'pr') return roundPassed(r, kind) ? 'pass' : 'fail';
  if (r.blockers > 0) return 'fail';
  return r.majors > 0 ? 'pass-with-majors' : 'pass';
}

/**
 * Gate-log records of this gate and kind, reduced to round/decision events. Usage errors (no extras) are
 * dropped; refused rounds are kept with `refused: true` and never counted in streakOf (they only feed `last`).
 * @param {object[]} records verified gate-log records, oldest first
 * @param {string} kind
 */
function historyFrom(records, kind) {
  const out = [];
  for (const r of records) {
    if (!isOwnRecord(r, kind)) continue;
    if (proofLib.isCountedDecision(r)) out.push({ decision: r.round_decision });
    else if (isCountedRound(r)) {
      const size = Number.isInteger(r.round_size) ? r.round_size : null;
      out.push({ blockers: r.round_blockers, majors: r.round_majors, size, refused: r.round_state === 'refused', ...(proofLib.isBeforeCutoff(r) ? {} : { late: true }) });
    }
  }
  return out;
}

/** A record of this gate and kind that is not a usage error. */
function isOwnRecord(r, kind) {
  return r.gate === GATE && r.round_kind === kind && r.verdict !== 'error';
}

/** A round record (integer counts) as opposed to a decision. */
function isCountedRound(r) {
  return Number.isInteger(r.round_blockers) && Number.isInteger(r.round_majors);
}

/**
 * The raw chain records of the rounds of one kind: gate review-round-limit, verdict not `error`, integer counts and
 * not refused (a decision, a usage error, a refused round and every other gate are absent). Spec 057 FR-006.
 * @param {object[]} records verified gate-log records, oldest first
 * @param {string} kind
 */
function roundRecords(records, kind) {
  return records.filter((r) => isOwnRecord(r, kind) && typeof r.round_decision !== 'string' && isCountedRound(r) && r.round_state !== 'refused');
}

/**
 * Streak state after the history: rounds without a pass since the last pass or decision, and the size of
 * the streak's first round (for the growth signal).
 */
function streakOf(history, kind) {
  let open = 0;
  let firstSize = null;
  let last = null;
  for (const h of history) {
    // A refused round (recorded while a decision was pending) never counts, but it is the newest review result,
    // so the accept guard reads its BLOCKERs.
    if (h.refused) { last = h; continue; }
    // Behind a stop only another a1-tools copy writes an unrefused round: it never counts, but its BLOCKER feeds the accept
    // guard. A late round without a BLOCKER must not replace `last` (it would clear an earlier one).
    if (h.late && open >= MAX_ROUNDS_WITHOUT_PASS) { if (h.blockers > 0) last = h; continue; }
    if (h.decision || roundPassed(h, kind)) { open = 0; firstSize = null; last = null; continue; }
    if (open === 0) firstSize = h.size;
    open += 1;
    last = h;
  }
  return { open, firstSize, last };
}

/**
 * Pure decision for one round call.
 * @param {object[]} history from historyFrom
 * @param {{kind:string, blockers:number, majors:number, minors:number|null, size:number|null}} cur
 */
function evaluateRound(history, cur) {
  const { open, firstSize } = streakOf(history, cur.kind);
  const base = {
    gate: GATE, kind: cur.kind, verdict: auditVerdict(cur, cur.kind), blockers: cur.blockers, majors: cur.majors,
    max_rounds_without_pass: MAX_ROUNDS_WITHOUT_PASS,
  };
  if (open >= MAX_ROUNDS_WITHOUT_PASS) {
    return { ...base, ok: false, state: 'owner_decision_pending', rounds_without_pass: open, rounds_left: 0, split_candidate: false, growth_pct: null };
  }
  const passed = roundPassed(cur, cur.kind);
  const streak = passed ? 0 : open + 1;
  const ref = open === 0 ? cur.size : firstSize;
  const growth = cur.size !== null && ref !== null && ref > 0 ? (cur.size - ref) / ref : null;
  const split = !passed && growth !== null && growth > GROWTH_SPLIT_THRESHOLD;
  let state = 'revise';
  if (passed) state = 'proceed';
  else if (streak >= MAX_ROUNDS_WITHOUT_PASS) state = 'owner_decision';
  return {
    ...base,
    ok: state !== 'owner_decision',
    state,
    rounds_without_pass: streak,
    rounds_left: passed ? MAX_ROUNDS_WITHOUT_PASS : Math.max(0, MAX_ROUNDS_WITHOUT_PASS - streak),
    split_candidate: split,
    growth_pct: growth === null ? null : Math.round(growth * 100),
  };
}

/** Pure decision for a --decision call: accepted only while a decision is pending. */
function evaluateDecision(history, kind, decision) {
  const { open, last } = streakOf(history, kind);
  if (open < MAX_ROUNDS_WITHOUT_PASS) return { ok: false, reason: 'no_decision_pending' };
  // A PR never merges with an open BLOCKER: accept is for MAJORs only; a BLOCKER is fixed or split off.
  if (kind === 'pr' && decision === 'accept' && last && last.blockers > 0) return { ok: false, reason: 'blocker_not_acceptable' };
  return { ok: true, gate: GATE, kind, state: 'decided', decision, rounds_without_pass: 0 };
}

/**
 * The class sweep owed by the last counted pr round (spec 057 FR-008): that round has a BLOCKER or MAJOR finding row and no
 * sweep line of this gate pair for it and no owner decision came after it. A scope whose rounds carry no rows (counts-only
 * calls) never owes one. Pure; `records` are verified chain records, `rows` the parsed pinned rows file.
 * @param {object[]} records @param {object[]} rows
 * @returns {{owed: boolean, complete: boolean, round: number, keys: string[]}}
 */
function owedSweep(records, rows) {
  const rounds = roundRecords(records, 'pr');
  const none = { owed: false, complete: false, round: rounds.length, keys: [] };
  if (rounds.length === 0) return none;
  const n = rounds.length;
  const keys = rows.filter((r) => r.t === 'finding' && r.round === n && (r.sev === 'B' || r.sev === 'M')).map((r) => r.key);
  if (keys.length === 0) return none;
  const after = records.slice(records.indexOf(rounds[n - 1]) + 1);
  const swept = after.some((r) => rowsLib.isPinRecord(r) && r.gate === SWEEP_GATE && r.sweep_round === n);
  const decided = after.some((r) => isOwnRecord(r, 'pr') && proofLib.isCountedDecision(r));
  return { owed: !swept && !decided, complete: swept, round: n, keys };
}

/** owedSweep over the chain: the rows file is read (and pin-checked) only when the chain holds a rows pin. `text` = rows text already read. */
function owedFromChain(root, scope, records, text) {
  if (!records.some((r) => rowsLib.isPinRecord(r))) return { owed: false, complete: false, round: roundRecords(records, 'pr').length, keys: [] };
  const rows = rowsLib.parseRows(text === undefined ? rowsLib.assertPinned(root, scope, records).text : text);
  return owedSweep(records, rows);
}

/** Exit 1 `sweep_required`: nothing is written, nothing counted. */
function printSweepRequired(owed, scope, records) {
  const res = { ok: false, gate: GATE, kind: 'pr', state: 'sweep_required', round: owed.round, keys: owed.keys, scope, scope_first_seen: firstSeen(records), next: NEXT.sweep_required };
  return emitExit(1, `${JSON.stringify(res)}\n`, `review round: sweep_required (round ${owed.round} owes the class sweep for ${owed.keys.join(', ')}; record it with review sweep)\n`);
}

/** Timestamp of the first round or decision line of this gate in the scope, or null (nothing recorded before this call). */
function firstSeen(records) {
  const first = records.find((r) => r.gate === GATE && r.verdict !== 'error');
  return first ? first.ts : null;
}

const NEXT = Object.freeze({
  sweep_required: 'stop; write the class sweep file sweep-<round>.json for the keys named, record it with review sweep, then call review round again',
  proceed: 'continue; for kind plan, turn every MAJOR into a plan task or a Known Issue (no new audit round)',
  revise: 'one revision round; the next review checks only the open findings and the changed sections (delta)',
  owner_decision: 'stop; ask the owner (simplify, split or accept) with owner ask --class round-limit, on route=dialog with AskUserQuestion; record it with --qid <qid> or --decision <label> --dialog-unverified',
  owner_decision_pending: 'stop; no further round before the owner decision is recorded with --qid or --decision <label> --dialog-unverified',
  decided: 'apply the owner decision (simplify/split: counter reset; accept: continue with the open findings as Known Issues)',
});

/**
 * The verified chain of the scope ([] without a log). Every call shape reads the chain, decides and writes its line at exit,
 * so the gate-log lock is taken before the read and kept until the line is appended (a second call waits, then sees it).
 * @param {string} scope
 * @param {boolean} [mustLog] true for `--findings`: the rows file is written before the line, so without a line to pin it
 *   (no facade hook, skip-root checkout) the call is refused before any write; the other shapes then run without a lock.
 * @returns {{root: string, records: object[]}}
 * The hold lasts until the exit-time line is appended and may outlive the 30 s steal limit: a write that trusts it must go
 * through `appendRows` or the line append, which verify the lock is still ours (`log_lock_lost`); a busy lock is `log_locked` (exit 2).
 */
function readChain(scope, mustLog) {
  const ctx = gateLog.gitContext(process.cwd());
  if (!ctx) throw new UsageError('not_a_repo', 'not inside a git work tree');
  const held = gateLog.holdLockForLog(ctx);
  if (!held.ok && mustLog) throw new UsageError('log_inactive', 'no gate-log line will be written in this run, so the rows could not be pinned');
  return { root: ctx.root, records: trustedRecords(ctx.root, scope) };
}

/** The verified chain records of `scope` in the work tree `root` ([] without a log); reads only, takes no lock. */
function trustedRecords(root, scope) {
  const trusted = gateLog.readTrustedChain(root, scope);
  if (!trusted.ok && trusted.reason === 'no_log') return [];
  if (!trusted.ok) throw new UsageError('untrusted_log', `gate log of ${scope} does not verify (${trusted.why}); fix or restore it, the round count cannot be trusted`);
  return trusted.chain.records;
}

/** A plan round or decision has no place in a pr-<n> scope. */
function assertKindFitsScope(kind, scope) {
  if (kind === 'plan' && PR_SCOPE_RE.test(scope)) throw new UsageError('kind_scope_mismatch', `--kind plan does not belong in the pr scope ${scope}; use --kind pr`);
}

/**
 * Would a `decision` of this root, scope and kind be accepted now? null, or { reason, message } of the refusal: the rule of
 * the decision call on the same chain, read only (`owner ask --class round-limit` asks before it stores a card).
 */
function decisionRefusal(root, scope, kind, decision) {
  try {
    assertKindFitsScope(kind, scope);
    const res = evaluateDecision(historyFrom(trustedRecords(root, scope), kind), kind, decision);
    return res.ok ? null : { reason: res.reason, message: proofLib.WHY[res.reason] };
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    return { reason: e.reason, message: e.message };
  }
}

function worktreeHead(root) {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, shell: false, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env: envWithoutGitRedirects(process.env) });
  return r.status === 0 ? String(r.stdout).trim() : null;
}

/** Usage errors of the `--findings` call shape that need no file: mixed flags, kind, head argument. */
function checkFindingsFlags(flags) {
  if (['blockers', 'majors', 'minors'].some((k) => k in flags) || proofLib.isDecisionCall(flags)) throw new UsageError('mixed_call', '--findings takes no counts and no decision');
  if (flags.kind !== 'pr') throw new UsageError('kind_invalid', '--findings is for --kind pr');
  if (!HEX40_RE.test(flags.findings)) throw new UsageError('head_mismatch', '--findings needs the 40-hex head sha of the reviewed commit');
}

/**
 * `review round --kind pr --findings <head>`: the counts come from findings.json, one pinned row per finding.
 * Order: flags, file, head, class check, chain and pin, duplicate head, evaluation, pending refusal, rows, log extras.
 */
function runFindings(flags, scope) {
  checkFindingsFlags(flags);
  const ctx = gateLog.gitContext(process.cwd());
  if (!ctx) throw new UsageError('not_a_repo', 'not inside a git work tree');
  const findings = intake.readFindings(ctx.root);
  const { root, records } = readChain(scope, true);
  if (findings.head !== flags.findings || worktreeHead(root) !== flags.findings) throw new UsageError('head_mismatch', 'the head argument, findings.json and the worktree HEAD must be the same commit');
  const round = roundRecords(records, 'pr').length + 1;
  const bad = intake.classProblems(round, findings);
  if (bad.length > 0) throw new UsageError(bad[0].reason, bad[0].reason === 'class_reserved' ? RESERVED_REMEDY : 'a BLOCKER or MAJOR needs a class of 2 to 40 ASCII characters', { keys: bad.filter((b) => b.reason === bad[0].reason).map((b) => b.key) });
  const pinned = rowsLib.assertPinned(root, scope, records);
  const last = roundRecords(records, 'pr').pop();
  if (last && last.head_sha === flags.findings) throw new UsageError('round_already_recorded', 'a round for this head is already recorded in this scope');
  const cur = { kind: 'pr', blockers: findings.blocker.length, majors: findings.major.length, minors: findings.minor.length, size: count(flags, 'size', false) };
  const res = evaluateRound(historyFrom(records, 'pr'), cur);
  const refused = res.state === 'owner_decision_pending';
  if (!refused) { // the pending refusal comes first (spec 057 FR-008), then the sweep duty
    const owed = owedFromChain(root, scope, records, pinned.text);
    if (owed.owed) return printSweepRequired(owed, scope, records);
  }
  const rows = refused ? [] : intake.buildRows(round, findings);
  const rowsSha = rows.length === 0 ? pinned.sha : rowsLib.appendRows(root, scope, records, rows);
  const extra = { round_kind: 'pr', round_blockers: cur.blockers, round_majors: cur.majors, round_minors: cur.minors, rows_sha: rowsSha };
  if (cur.size !== null) extra.round_size = cur.size;
  if (refused) extra.round_state = 'refused';
  gateLog.setRecordExtra(extra);
  const list = refused ? [] : rows.map((r) => ({ key: r.key, sev: r.sev, class: r.class }));
  return printRound(res, scope, records, list);
}

function printRound(res, scope, records, findings) {
  const out = `${JSON.stringify({ ...res, scope, scope_first_seen: firstSeen(records), next: NEXT[res.state], ...(findings ? { findings } : {}) })}\n`;
  const err = res.split_candidate ? `review round: plan grew ${res.growth_pct}% since the first failed round of this streak - split candidate\n` : '';
  return emitExit(res.ok ? 0 : 1, out, res.ok ? err : `${err}review round: ${res.state} (${res.rounds_without_pass} rounds without a pass in ${scope})\n`);
}

function run(rest) {
  const flags = parseFlags(rest);
  const scope = gateLog.currentScope();
  if (!scope) throw new UsageError('phase_required', '--phase <scope> is required: the round count lives in that scope\'s gate log');
  if (!KINDS.includes(flags.kind)) throw new UsageError('kind_invalid', '--kind must be plan or pr');
  const kind = flags.kind;
  if (flags.findings !== undefined) return runFindings(flags, scope);
  assertKindFitsScope(kind, scope);
  if (proofLib.isDecisionCall(flags)) {
    return proofLib.runDecision(flags, scope, kind, { UsageError, readChain, historyFrom, evaluateDecision, firstSeen, next: NEXT.decided });
  }
  return runCounts(flags, scope, kind);
}

const COUNTS_AFTER_ROWS_REMEDY = 'this scope records rounds with --findings; use review round --kind pr --findings <head_sha>';
const COUNTS_FRESH_REMEDY = 'self-reported counts are kept only for a scope that already holds counts-only pr rounds; use review round --kind pr --findings <head_sha>';

/** A pr round in counts-only form is legacy: refused once the chain has rows, and in a chain without an earlier one. */
function checkCountsOnlyPr(records) {
  if (records.some((r) => rowsLib.isPinRecord(r))) throw new UsageError('findings_required', COUNTS_AFTER_ROWS_REMEDY);
  if (!roundRecords(records, 'pr').some(proofLib.isBeforeCutoff)) throw new UsageError('findings_required', COUNTS_FRESH_REMEDY);
}

/**
 * `review round --kind plan|pr --blockers N --majors N [--minors N] [--size N]`: the counts-only call shape. A pr round
 * without rows would hide its findings from the class sweep duty, so it is refused `findings_required` except in a legacy
 * chain: one with counts-only pr rounds and no rows pin (spec 057 T12).
 */
function runCounts(flags, scope, kind) {
  const cur = {
    kind,
    blockers: count(flags, 'blockers', true),
    majors: count(flags, 'majors', true),
    minors: count(flags, 'minors', false),
    size: count(flags, 'size', false),
  };
  const { root, records } = readChain(scope);
  if (kind === 'pr') checkCountsOnlyPr(records);
  const res = evaluateRound(historyFrom(records, kind), cur);
  if (kind === 'pr' && res.state !== 'owner_decision_pending') {
    const owed = owedFromChain(root, scope, records);
    if (owed.owed) return printSweepRequired(owed, scope, records);
  }
  const extra = { round_kind: kind, round_blockers: cur.blockers, round_majors: cur.majors };
  if (cur.size !== null) extra.round_size = cur.size;
  if (res.state === 'owner_decision_pending') extra.round_state = 'refused';
  gateLog.setRecordExtra(extra);
  return printRound(res, scope, records);
}

/**
 * Exit 2 for a usage-class error (UsageError, IntakeError, RowsError, lock errors, `A1_INPUT`); any other error is rethrown.
 * `keys` (class and sweep problems) and `stray_tail_lines` (crash window) are the only details; never any finding text.
 */
function reportUsage(e, usage, label) {
  if (!(e && (e.usage === true || e.code === 'A1_INPUT'))) throw e;
  const reason = e.reason || 'usage';
  const detail = { ...(e.extra || {}), ...(e.stray_tail_lines === undefined ? {} : { stray_tail_lines: e.stray_tail_lines }) };
  return emitExit(2, `${JSON.stringify({ ok: false, reason, ...detail })}\n`, `${label}: ${reason}: ${e.message.startsWith(`${reason}: `) ? e.message.slice(reason.length + 2) : e.message}\nusage: ${usage}\n`);
}

/** @param {string[]} rest */
function cmdReviewRound(rest) {
  try {
    return run(rest);
  } catch (e) {
    return reportUsage(e, USAGE, 'review round');
  }
}

module.exports = {
  cmdReviewRound, decisionRefusal, evaluateRound, evaluateDecision, historyFrom, roundRecords, owedSweep, owedFromChain, readChain, reportUsage, UsageError, GATE, SWEEP_GATE, MAX_ROUNDS_WITHOUT_PASS,
};
