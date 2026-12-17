'use strict';

// `review round` — cumulative review/audit round limit (gate `review-round-limit`, a1-evolve 2026-12-03).
//
// Why: the per-invocation "max 2 revision cycles" of a1-plan reset with every new "revision N"; ai-harness
// M1-P1 ran 14 audit rounds, the last three FAIL with 0 BLOCKER. The count now lives in the phase gate log
// (<repo>/.a1/phases/<scope>/gate-log.jsonl, hash-chained, never committed), so it survives new invocations.
//
// Two call shapes, both with --phase <scope> (stripped by the gate-log hook):
//   review round --kind plan|pr --blockers N --majors N [--minors N] [--size N]   records one round
//   review round --kind plan|pr --decision simplify|split|accept                  records the owner decision
//
// A round passes for kind `plan` with 0 BLOCKER (MAJORs become tasks or Known Issues, no new round) and for
// kind `pr` with 0 BLOCKER and 0 MAJOR (git-workflow: every BLOCKER and MAJOR is fixed before the merge).
// The second round without a pass since the last pass or owner decision exits 1 (`owner_decision`); every
// later round exits 1 (`owner_decision_pending`, recorded as refused, not counted) until a decision is
// recorded. A decision is accepted only while one is pending, so nobody resets the counter in advance.
// Exit 0 proceed|revise|decided / 1 owner decision required / 2 usage error, missing scope or untrusted log.

const gateLog = require('./gate-log.cjs');
const { emitExit } = require('./emit-exit.cjs');

const GATE = 'review-round-limit';
const MAX_ROUNDS_WITHOUT_PASS = 2;
// A plan that grew by more than this share since the first failed round of the streak is a split candidate.
const GROWTH_SPLIT_THRESHOLD = 0.25;
const KINDS = Object.freeze(['plan', 'pr']);
const DECISIONS = Object.freeze(['simplify', 'split', 'accept']);
const COUNT_MAX = 100000;
const USAGE = 'a1-tools review round --kind plan|pr (--blockers N --majors N [--minors N] [--size N] | --decision simplify|split|accept) --phase <scope>';

class UsageError extends Error {
  constructor(reason, detail) {
    super(detail || reason);
    this.reason = reason;
  }
}

function parseFlags(rest) {
  const allowed = ['--kind', '--blockers', '--majors', '--minors', '--size', '--decision'];
  const out = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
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
    if (typeof r.round_decision === 'string') out.push({ decision: r.round_decision });
    else if (isCountedRound(r)) {
      const size = Number.isInteger(r.round_size) ? r.round_size : null;
      out.push({ blockers: r.round_blockers, majors: r.round_majors, size, refused: r.round_state === 'refused' });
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

const NEXT = Object.freeze({
  proceed: 'continue; for kind plan, turn every MAJOR into a plan task or a Known Issue (no new audit round)',
  revise: 'one revision round; the next review checks only the open findings and the changed sections (delta)',
  owner_decision: 'stop; ask the owner via AskUserQuestion: simplify, split or accept; record it with --decision',
  owner_decision_pending: 'stop; no further round before the owner decision is recorded with --decision',
  decided: 'apply the owner decision (simplify/split: counter reset; accept: continue with the open findings as Known Issues)',
});

function readHistory(scope, kind) {
  const ctx = gateLog.gitContext(process.cwd());
  if (!ctx) throw new UsageError('not_a_repo', 'not inside a git work tree');
  const trusted = gateLog.readTrustedChain(ctx.root, scope);
  if (!trusted.ok && trusted.reason === 'no_log') return [];
  if (!trusted.ok) throw new UsageError('untrusted_log', `gate log of ${scope} does not verify (${trusted.why}); fix or restore it, the round count cannot be trusted`);
  return historyFrom(trusted.chain.records, kind);
}

function run(rest) {
  const flags = parseFlags(rest);
  const scope = gateLog.currentScope();
  if (!scope) throw new UsageError('phase_required', '--phase <scope> is required: the round count lives in that scope\'s gate log');
  if (!KINDS.includes(flags.kind)) throw new UsageError('kind_invalid', '--kind must be plan or pr');
  const kind = flags.kind;
  if (flags.decision !== undefined) {
    if (['blockers', 'majors', 'minors', 'size'].some((k) => k in flags)) throw new UsageError('mixed_call', '--decision takes no counts');
    if (!DECISIONS.includes(flags.decision)) throw new UsageError('decision_invalid', '--decision must be simplify, split or accept');
    const res = evaluateDecision(readHistory(scope, kind), kind, flags.decision);
    if (!res.ok) {
      const why = res.reason === 'blocker_not_acceptable'
        ? 'the last pr round has an open BLOCKER; accept covers MAJORs only (fix or split the BLOCKER)'
        : 'no owner decision is pending in this scope (fewer than 2 rounds without a pass)';
      throw new UsageError(res.reason, why);
    }
    gateLog.setRecordExtra({ round_kind: kind, round_decision: flags.decision });
    return emitExit(0, `${JSON.stringify({ ...res, scope, next: NEXT.decided })}\n`, '');
  }
  const cur = {
    kind,
    blockers: count(flags, 'blockers', true),
    majors: count(flags, 'majors', true),
    minors: count(flags, 'minors', false),
    size: count(flags, 'size', false),
  };
  const res = evaluateRound(readHistory(scope, kind), cur);
  const extra = { round_kind: kind, round_blockers: cur.blockers, round_majors: cur.majors };
  if (cur.size !== null) extra.round_size = cur.size;
  if (res.state === 'owner_decision_pending') extra.round_state = 'refused';
  gateLog.setRecordExtra(extra);
  const out = `${JSON.stringify({ ...res, scope, next: NEXT[res.state] })}\n`;
  const err = res.split_candidate ? `review round: plan grew ${res.growth_pct}% since the first failed round of this streak - split candidate\n` : '';
  return emitExit(res.ok ? 0 : 1, out, res.ok ? err : `${err}review round: ${res.state} (${res.rounds_without_pass} rounds without a pass in ${scope})\n`);
}

/** @param {string[]} rest */
function cmdReviewRound(rest) {
  try {
    return run(rest);
  } catch (e) {
    if (!(e instanceof UsageError) && !(e && e.code === 'A1_INPUT')) throw e;
    const reason = e.reason || 'usage';
    return emitExit(2, `${JSON.stringify({ ok: false, reason })}\n`, `review round: ${reason}: ${e.message}\nusage: ${USAGE}\n`);
  }
}

module.exports = { cmdReviewRound, evaluateRound, evaluateDecision, historyFrom, roundRecords, GATE, MAX_ROUNDS_WITHOUT_PASS };
