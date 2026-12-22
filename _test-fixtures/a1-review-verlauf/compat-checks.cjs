'use strict';
// Wave 1 compatibility goldens CG-01..CG-12: the counts-only, decision and plan-kind calls of `review round` and
// `historyFrom` behave exactly as at the base commit b599d17. GOLD holds the stdout and exit code of every call,
// recorded once from the base (git archive) and pinned as literals; the checks never recompute them.
// Intended differences of the fix 2026-12-22-review-round-limit-self-passable: a decision needs --dialog-unverified (or
// --qid) and prints proof, its gate line carries round_proof, the two owner `next` texts name the new flow, every
// outcome prints scope_first_seen (checked and stripped before the comparison), and a counts-only pr chain must already
// hold a counts-only round (seeded here; its line is not part of GOLD_KEYS).
//
//   node compat-checks.cjs          (run by run-tests.sh)
//   A1_RV_RECORD=1 node compat-checks.cjs   prints the recorded JSON instead of checking (used once, against the base)

const { newRepo, cli, readLog, legacyRound, t, assert, summary } = require('./gate-lib.cjs');

const P = (...a) => ['review', 'round', ...a];
const PLAN = (...a) => P('--kind', 'plan', ...a, '--phase', 'p1');
const PR = (...a) => P('--kind', 'pr', ...a, '--phase', 'pr-1');

const SCENARIOS = [
  ['CG-01 plan fail round', [PLAN('--blockers', '2', '--majors', '1', '--size', '100')]],
  ['CG-02 plan second fail stops for the owner', [PLAN('--blockers', '2', '--majors', '1', '--size', '100'), PLAN('--blockers', '1', '--majors', '0', '--size', '110')]],
  ['CG-03 pending refusal', [PLAN('--blockers', '1', '--majors', '0'), PLAN('--blockers', '1', '--majors', '0'), PLAN('--blockers', '0', '--majors', '0')]],
  ['CG-04 decision split', [PLAN('--blockers', '1', '--majors', '0'), PLAN('--blockers', '1', '--majors', '0'), PLAN('--decision', 'split', '--dialog-unverified')]],
  ['CG-05 pr pass', [PR('--blockers', '0', '--majors', '0')]],
  ['CG-06 pr fail revise', [PR('--blockers', '0', '--majors', '2')]],
  ['CG-07 pr two rounds stop for the owner', [PR('--blockers', '0', '--majors', '2'), PR('--blockers', '1', '--majors', '0')]],
  ['CG-08 pr accept refused with a BLOCKER', [PR('--blockers', '0', '--majors', '2'), PR('--blockers', '1', '--majors', '0'), PR('--decision', 'accept', '--dialog-unverified')]],
  ['CG-09 plan pass-with-majors', [PLAN('--blockers', '0', '--majors', '3')]],
  ['CG-10 counts with --minors and a 30 percent growth', [PLAN('--blockers', '1', '--majors', '0', '--minors', '4', '--size', '100'), PLAN('--blockers', '1', '--majors', '0', '--minors', '2', '--size', '130')]],
  ['CG-11 pr counts-only after a simplify decision', [PR('--blockers', '0', '--majors', '1'), PR('--blockers', '0', '--majors', '1'), PR('--decision', 'simplify', '--dialog-unverified'), PR('--blockers', '0', '--majors', '1', '--minors', '2')]],
];

// A hand-built old chain (counts-only lines, a refused round, a decision, a plan round, a line of another gate).
const OLD_CHAIN = [
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'fail', round_blockers: 0, round_majors: 2 },
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'fail', round_blockers: 1, round_majors: 0, round_size: 90 },
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'fail', round_blockers: 0, round_majors: 1, round_state: 'refused' },
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'pass', round_decision: 'split' },
  { gate: 'review-round-limit', round_kind: 'plan', verdict: 'pass', round_blockers: 0, round_majors: 0 },
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'error', exit: 2 },
  { gate: 'pr-merge-check', round_kind: 'pr', verdict: 'pass', round_blockers: 5, round_majors: 5 },
  { gate: 'review-round-limit', round_kind: 'pr', verdict: 'pass', round_blockers: 0, round_majors: 0, round_minors: 3 },
];

// Recorded once from the base commit (git archive b599d17), stdout verbatim. The `next` texts repeat on purpose.
const NEXT_REVISE = 'one revision round; the next review checks only the open findings and the changed sections (delta)';
const NEXT_OWNER = 'stop; ask the owner (simplify, split or accept) with owner ask --class round-limit, on route=dialog with AskUserQuestion; record it with --qid <qid> or --decision <label> --dialog-unverified';
const NEXT_DECIDED = 'apply the owner decision (simplify/split: counter reset; accept: continue with the open findings as Known Issues)';
const NEXT_PENDING = 'stop; no further round before the owner decision is recorded with --qid or --decision <label> --dialog-unverified';
const DIALOG_NOTE = {
  plan: '; the decision is dialog-unverified: name it in the plan audit summary and in the retro',
  pr: '; the decision is dialog-unverified: name it in the PR body Verlauf block and in the retro',
};
const NEXT_PROCEED = 'continue; for kind plan, turn every MAJOR into a plan task or a Known Issue (no new audit round)';
const R_PLAN_FAIL_2_1 = [0, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":2,"majors":1,"max_rounds_without_pass":2,"ok":true,"state":"revise","rounds_without_pass":1,"rounds_left":1,"split_candidate":false,"growth_pct":0,"scope":"p1","next":"' + NEXT_REVISE + '"}\n'];
const R_PLAN_FAIL_1_0 = [0, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":true,"state":"revise","rounds_without_pass":1,"rounds_left":1,"split_candidate":false,"growth_pct":null,"scope":"p1","next":"' + NEXT_REVISE + '"}\n'];
const R_PLAN_STOP = [1, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision","rounds_without_pass":2,"rounds_left":0,"split_candidate":false,"growth_pct":null,"scope":"p1","next":"' + NEXT_OWNER + '"}\n'];
const R_PR_REVISE_0_2 = [0, '{"gate":"review-round-limit","kind":"pr","verdict":"fail","blockers":0,"majors":2,"max_rounds_without_pass":2,"ok":true,"state":"revise","rounds_without_pass":1,"rounds_left":1,"split_candidate":false,"growth_pct":null,"scope":"pr-1","next":"' + NEXT_REVISE + '"}\n'];
const R_PR_REVISE_0_1 = [0, '{"gate":"review-round-limit","kind":"pr","verdict":"fail","blockers":0,"majors":1,"max_rounds_without_pass":2,"ok":true,"state":"revise","rounds_without_pass":1,"rounds_left":1,"split_candidate":false,"growth_pct":null,"scope":"pr-1","next":"' + NEXT_REVISE + '"}\n'];
const R_PR_STOP_1_0 = [1, '{"gate":"review-round-limit","kind":"pr","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision","rounds_without_pass":2,"rounds_left":0,"split_candidate":false,"growth_pct":null,"scope":"pr-1","next":"' + NEXT_OWNER + '"}\n'];
const R_DECIDED = (kind, decision, scope) => [0, '{"ok":true,"gate":"review-round-limit","kind":"' + kind + '","state":"decided","decision":"' + decision + '","rounds_without_pass":0,"proof":"dialog-unverified","scope":"' + scope + '","next":"' + NEXT_DECIDED + DIALOG_NOTE[kind] + '"}\n'];

const GOLD = {
  'CG-01': [R_PLAN_FAIL_2_1],
  'CG-02': [R_PLAN_FAIL_2_1, [1, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision","rounds_without_pass":2,"rounds_left":0,"split_candidate":false,"growth_pct":10,"scope":"p1","next":"' + NEXT_OWNER + '"}\n']],
  'CG-03': [R_PLAN_FAIL_1_0, R_PLAN_STOP, [1, '{"gate":"review-round-limit","kind":"plan","verdict":"pass","blockers":0,"majors":0,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision_pending","rounds_without_pass":2,"rounds_left":0,"split_candidate":false,"growth_pct":null,"scope":"p1","next":"' + NEXT_PENDING + '"}\n']],
  'CG-04': [R_PLAN_FAIL_1_0, R_PLAN_STOP, R_DECIDED('plan', 'split', 'p1')],
  'CG-05': [[0, '{"gate":"review-round-limit","kind":"pr","verdict":"pass","blockers":0,"majors":0,"max_rounds_without_pass":2,"ok":true,"state":"proceed","rounds_without_pass":0,"rounds_left":2,"split_candidate":false,"growth_pct":null,"scope":"pr-1","next":"' + NEXT_PROCEED + '"}\n']],
  'CG-06': [R_PR_REVISE_0_2],
  'CG-07': [R_PR_REVISE_0_2, R_PR_STOP_1_0],
  'CG-08': [R_PR_REVISE_0_2, R_PR_STOP_1_0, [2, '{"ok":false,"reason":"blocker_not_acceptable"}\n']],
  'CG-09': [[0, '{"gate":"review-round-limit","kind":"plan","verdict":"pass-with-majors","blockers":0,"majors":3,"max_rounds_without_pass":2,"ok":true,"state":"proceed","rounds_without_pass":0,"rounds_left":2,"split_candidate":false,"growth_pct":null,"scope":"p1","next":"' + NEXT_PROCEED + '"}\n']],
  'CG-10': [[0, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":true,"state":"revise","rounds_without_pass":1,"rounds_left":1,"split_candidate":false,"growth_pct":0,"scope":"p1","next":"' + NEXT_REVISE + '"}\n'],
    [1, '{"gate":"review-round-limit","kind":"plan","verdict":"fail","blockers":1,"majors":0,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision","rounds_without_pass":2,"rounds_left":0,"split_candidate":true,"growth_pct":30,"scope":"p1","next":"' + NEXT_OWNER + '"}\n']],
  'CG-11': [R_PR_REVISE_0_1, [1, '{"gate":"review-round-limit","kind":"pr","verdict":"fail","blockers":0,"majors":1,"max_rounds_without_pass":2,"ok":false,"state":"owner_decision","rounds_without_pass":2,"rounds_left":0,"split_candidate":false,"growth_pct":null,"scope":"pr-1","next":"' + NEXT_OWNER + '"}\n'], R_DECIDED('pr', 'simplify', 'pr-1'), R_PR_REVISE_0_1],
  'CG-12': [
    { blockers: 0, majors: 2, size: null, refused: false },
    { blockers: 1, majors: 0, size: 90, refused: false },
    { blockers: 0, majors: 1, size: null, refused: true },
    { decision: 'split' },
    { blockers: 0, majors: 0, size: null, refused: false },
  ],
};

// The key list of every gate-log line the calls wrote (no timestamps, head or hash): the counts-only and decision
// calls must not grow new extras (round_minors, rows_sha, ...). Recorded from the base like GOLD.
const K_ROUND = 'gate,verdict,exit,scope,round_kind,round_blockers,round_majors';
const K_ROUND_SIZE = 'gate,verdict,exit,scope,round_kind,round_blockers,round_majors,round_size';
const K_REFUSED = 'gate,verdict,exit,scope,round_kind,round_blockers,round_majors,round_state';
const K_DECISION = 'gate,verdict,exit,scope,round_kind,round_decision,round_proof,round_route';
const GOLD_KEYS = {
  'CG-01': [K_ROUND_SIZE],
  'CG-02': [K_ROUND_SIZE, K_ROUND_SIZE],
  'CG-03': [K_ROUND, K_ROUND, K_REFUSED],
  'CG-04': [K_ROUND, K_ROUND, K_DECISION],
  'CG-05': [K_ROUND],
  'CG-06': [K_ROUND],
  'CG-07': [K_ROUND, K_ROUND],
  'CG-08': [K_ROUND, K_ROUND, 'gate,verdict,exit,scope'],
  'CG-09': [K_ROUND],
  'CG-10': [K_ROUND_SIZE, K_ROUND_SIZE],
  'CG-11': [K_ROUND, K_ROUND, K_DECISION, K_ROUND],
};
const TIMING_KEYS = ['ts', 'started_at', 'duration_ms', 'head_sha', 'prev'];

function runScenario(calls) {
  const repo = newRepo('cg');
  const scope = calls[0][calls[0].indexOf('--phase') + 1];
  const seeded = scope.startsWith('pr-') ? 1 : 0;
  if (seeded) legacyRound(repo, scope, 'pr', 0, 0);
  const res = calls.map((args) => {
    const r = cli(repo, args);
    if (r.code !== 2) assert(/"scope_first_seen":(null|"[0-9T:.-]+Z"),/.test(r.out), `no scope_first_seen: ${r.out}`);
    return [r.code, r.out.replace(/"scope_first_seen":(null|"[^"]*"),/, '')];
  });
  const keys = readLog(repo, scope).slice(seeded).map((rec) => Object.keys(rec).filter((k) => !TIMING_KEYS.includes(k)).join(','));
  return { res, keys };
}

if (process.env.A1_RV_RECORD === '1') {
  const rec = {};
  for (const [label, calls] of SCENARIOS) rec[label.slice(0, 5)] = runScenario(calls).keys;
  process.stdout.write(`${JSON.stringify(rec, null, 1)}\n`);
} else {
  for (const [label, calls] of SCENARIOS) {
    t(label, () => {
      const got = runScenario(calls);
      const id = label.slice(0, 5);
      assert(JSON.stringify(got.res) === JSON.stringify(GOLD[id]), `golden differs:\nwant ${JSON.stringify(GOLD[id])}\ngot  ${JSON.stringify(got.res)}`);
      assert(JSON.stringify(got.keys) === JSON.stringify(GOLD_KEYS[id]), `log keys differ: want ${JSON.stringify(GOLD_KEYS[id])} got ${JSON.stringify(got.keys)}`);
    });
  }
  t('CG-12 historyFrom over a hand-built old chain equals the base result', () => {
    const got = require('../../_shared/lib/review-round.cjs').historyFrom(OLD_CHAIN, 'pr');
    assert(JSON.stringify(got) === JSON.stringify(GOLD['CG-12']), `want ${JSON.stringify(GOLD['CG-12'])} got ${JSON.stringify(got)}`);
  });
  summary();
}
