'use strict';
// Mutant arms of wave 12 (spec 059 FR-026, FR-032; plan step 4: the six mutants of the delete path). NOT part of the normal run: the file is not a
// *-checks.cjs, run-tests.sh never starts it, and it refuses to run without A1_BL_MUTANTS=1. Run it by hand:
//   A1_BL_MUTANTS=1 node _test-fixtures/a1-merge-lane/guard-lease-mutants.cjs            # control arm + every mutant
//   A1_BL_MUTANTS=1 node _test-fixtures/a1-merge-lane/guard-lease-mutants.cjs M1 M6      # some
// Each arm copies _shared, skills and _test-fixtures of this checkout into a private scratch dir (safe-tmp), applies ONE edit to the copy (the needle must
// occur exactly once, else the arm FAILs and nothing is skipped silently), runs the named check program inside the copy and expects the named case to print a
// FAIL line (the mutant is killed). The control arm M0 runs the unedited copy and expects the same cases to print PASS (a setup that cannot go green proves
// nothing). The live tree is never edited. M6 runs the whole a1-pr-review suite (CB3a is one of its cases), the others run guard-lease-checks.cjs only.
//   M1 lease removed                              -> BL-RACE (and BL-LEASE-ARGV)
//   M2 push URL check removed                     -> BL-PUSHURL
//   M3 a failed push with the same tip read as gone -> BL-FAIL
//   M4 raw delete back in 03-exit.md              -> BL-SKILL-NORAW      (M4b: the same in a1-new-feature/SKILL.md)
//   M5 exit `cancelled` removed from the gate text -> BL-SKILL-STAGE
//   M6 branch_moved mapped to STOP in the close block -> CB3a
//   M7 a push before checkMerged                  -> BG-NODELETE-OPEN / -CLOSED (guard-checks.cjs, the recording git shim sees the push)
//   M8 no tip read after a push that exited 0     -> BL-POSTPUSH
//   M9 `--all` dropped from the push URL read     -> BL-LEASE-ARGV, BL-PUSHURL MULTI_GOOD_FIRST
//   M10 ssh userinfo not checked                  -> BL-PUSHURL PERCENT_SSH, DASH_USER_SSH

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

if (process.env.A1_BL_MUTANTS !== '1') {
  console.error('guard-lease-mutants: opt-in only, set A1_BL_MUTANTS=1');
  process.exit(2);
}

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..');
const COPY_DIRS = ['_shared', 'skills', '_test-fixtures'];
const RUN_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_BYTES = 64 * 1024 * 1024;
const HELPER = '_shared/lib/pr-branch-delete.cjs';
const EXIT_MD = 'skills/a1-worktree/workflows/03-exit.md';
const NEWFEAT_MD = 'skills/a1-new-feature/SKILL.md';
const MERGE_MD = 'skills/a1-pr-review/workflows/05-merge.md';
const LEASE_PART = { cmd: 'node', args: ['_test-fixtures/a1-merge-lane/guard-lease-checks.cjs'], fail: (l) => `FAIL  ${l}`, pass: (l) => `PASS  ${l}` };
const GUARD_PART = { cmd: 'node', args: ['_test-fixtures/a1-merge-lane/guard-checks.cjs'], fail: (l) => `FAIL  ${l}`, pass: (l) => `PASS  ${l}` };
const REVIEW_PART = { cmd: 'bash', args: ['_test-fixtures/a1-pr-review/run-tests.sh'], fail: (l) => `FAIL — ${l}`, pass: (l) => `PASS — ${l}` };

const MUTANTS = [
  { id: 'M1', name: 'lease removed from the push', part: LEASE_PART, file: HELPER, needle: '`--force-with-lease=${ref}:${pr.headOid}`, ', repl: '', kills: ['BL-RACE the branch moves after the tip read', 'BL-LEASE-ARGV exactly one push'] },
  { id: 'M2', name: 'push URL check removed', part: LEASE_PART, file: HELPER, needle: '  checkPushUrl(pr, opts.project);\n', repl: '', kills: ['BL-PUSHURL OWNER:', 'BL-PUSHURL HOST:'] },
  { id: 'M3', name: 'a failed push with the same tip read as gone', part: LEASE_PART, file: HELPER, needle: "  if (after === pr.headOid) throw unverifiable('delete_failed', pr.state); // still there at the merged head: outcome unknown", repl: "  if (after === pr.headOid) return 'already_gone';", kills: ['BL-FAIL multiline:', 'BL-FAIL silent:'] },
  { id: 'M4', name: 'raw delete back in 03-exit.md', part: LEASE_PART, file: EXIT_MD, needle: '## Step 5 — Confirm to user', repl: '   git -C <project_root> push origin --delete <branch>\n\n## Step 5 — Confirm to user', kills: ['BL-SKILL-NORAW no raw remote delete'] },
  { id: 'M4b', name: 'raw delete back in a1-new-feature/SKILL.md', part: LEASE_PART, file: NEWFEAT_MD, needle: 'Empty output permits the transition.', repl: 'Empty output (or a confirmed git push origin --delete) permits the transition.', kills: ['BL-SKILL-NORAW no raw remote delete', 'BL-SKILL-STAGE'] },
  { id: 'M5', name: 'exit cancelled removed from the gate text', part: LEASE_PART, file: NEWFEAT_MD, needle: '<spec-path> cancelled` plus', repl: '<spec-path> done` plus', kills: ['BL-SKILL-STAGE'] },
  { id: 'M6', name: 'branch_moved mapped to STOP in the close block', part: REVIEW_PART, file: MERGE_MD, needle: `  1:*'"reason":"fork"'*|1:*'"reason":"branch_moved"'*) echo`, repl: `  1:*'"reason":"fork"'*) echo`, kills: ['CB3a'] },
  { id: 'M7', name: 'a push before checkMerged', part: GUARD_PART, file: HELPER, needle: '  const pr = readPr(opts.pr, opts.project);\n  checkMerged(pr);', repl: "  const pr = readPr(opts.pr, opts.project);\n  gitCall(['push', 'origin', '--delete', `refs/heads/${pr.head}`], opts.project);\n  checkMerged(pr);", kills: ['BG-NODELETE-OPEN', 'BG-NODELETE-CLOSED'] },
  { id: 'M8', name: 'no tip read after a push that exited 0', part: LEASE_PART, file: HELPER, needle: "  if (after === pr.headOid) throw unverifiable('delete_failed', pr.state); // still there at the merged head: outcome unknown\n", repl: '', kills: ['BL-POSTPUSH the push exits 0 but GitHub still shows'] },
  { id: 'M9', name: 'only the first push URL asked for (no --all)', part: LEASE_PART, file: HELPER, needle: "'--push', '--all', 'origin'", repl: "'--push', 'origin'", kills: ['BL-LEASE-ARGV the push URL read comes first', 'BL-PUSHURL MULTI_GOOD_FIRST:'] },
  { id: 'M10', name: 'the ssh userinfo is not checked (only the host after the last @)', part: LEASE_PART, file: HELPER, needle: "(user !== null && scheme === 'ssh' && !USER_RE.test(user))", repl: 'false', kills: ['BL-PUSHURL PERCENT_SSH:', 'BL-PUSHURL DASH_USER_SSH:'] },
];
const CONTROL = { id: 'M0', name: 'control: the unedited copy', part: LEASE_PART, file: null, kills: ['BL-RACE the branch moves after the tip read', 'BL-PUSHURL OWNER:', 'BL-FAIL multiline:', 'BL-SKILL-NORAW no raw remote delete', 'BL-SKILL-STAGE'], green: true };
const CONTROL_GUARD = { ...CONTROL, id: 'M0g', name: 'control: the unedited copy, guard-checks', part: GUARD_PART, kills: ['BG-NODELETE-OPEN', 'BG-GONE-PRE'] };
const CONTROL_REVIEW = { ...CONTROL, id: 'M0r', name: 'control: the unedited copy, a1-pr-review suite', part: REVIEW_PART, kills: ['CB3a'] };

/** The copy of the three trees below a fresh scratch dir; returns its root. */
function copyTree(id) {
  const dest = mkWork(`mutant-${id}`);
  for (const d of COPY_DIRS) fs.cpSync(path.join(ROOT, d), path.join(dest, d), { recursive: true });
  return dest;
}

function apply(m, copy) {
  if (m.file === null) return;
  const file = path.join(copy, m.file);
  const text = fs.readFileSync(file, 'utf8');
  const n = text.split(m.needle).length - 1;
  if (n !== 1) throw new Error(`the needle occurs ${n} times (want exactly 1): ${m.needle}`);
  fs.writeFileSync(file, text.replace(m.needle, () => m.repl));
}

function arm(m) {
  let copy;
  try {
    copy = copyTree(m.id);
    apply(m, copy);
  } catch (e) { return [{ ok: false, text: `${m.id} ${m.name}: the edit was not applied: ${e.message}` }]; }
  const r = cp.spawnSync(m.part.cmd, m.part.args, { cwd: copy, encoding: 'utf8', env: { ...process.env }, timeout: RUN_TIMEOUT_MS, maxBuffer: MAX_BYTES });
  const out = `${r.stdout || ''}`;
  return m.kills.map((label) => {
    const want = m.green ? m.part.pass(label) : m.part.fail(label);
    const got = out.split('\n').some((l) => l.trimStart().startsWith(want));
    if (m.green) return got ? { ok: true, text: `${m.id} ${m.name}: ${label} is green` } : { ok: false, text: `${m.id} ${m.name}: ${label} is not green (the control is broken)` };
    return got ? { ok: true, text: `${m.id} ${m.name}: ${label} goes red (killed)` } : { ok: false, text: `${m.id} ${m.name}: ${label} stayed green (survived)` };
  });
}

const want = process.argv.slice(2);
const all = [CONTROL, CONTROL_GUARD, CONTROL_REVIEW, ...MUTANTS];
const chosen = want.length === 0 ? all : all.filter((m) => want.includes(m.id));
if (chosen.length === 0) { console.error(`no arm matches ${want.join(' ')}`); process.exit(2); }
let bad = 0;
for (const m of chosen) {
  for (const res of arm(m)) { console.log(`${res.ok ? 'PASS' : 'FAIL'}  ${res.text}`); if (!res.ok) bad += 1; }
}
console.log(`a1-merge-lane guard-lease mutants: ${chosen.length} arms, ${bad} survived or not applied`);
process.exit(bad === 0 ? 0 : 1);
