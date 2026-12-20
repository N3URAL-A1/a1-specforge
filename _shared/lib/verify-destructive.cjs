'use strict';
// destructiveGate(plan, sel, env, deps): the decision of the registered gate `destructive-test-sandbox-gate` (spec 058, feature 065).
//
// One pure pre-spawn function. runVerify calls it after the wrapper and hull asserts and before the lock, the tmp dir and every spawn; the
// preflight `verify destructive-check` calls the same function through the same runVerify prelude (Wave 2), so the two cannot diverge.
//
//   plan = { project, baseSha, head, live, baseCommands, headCommands }   (the commands are the bound arrays, after `bind`)
//   sel  = { compareBase, bootstrap }                                       (the base selection of runVerify)
//   env  = the checker env snapshot (A1_OUTER_SANDBOX is read from it, like isBareRun)
//   deps = optional seams of the tests: { scanGitTree, scanLiveTree, isBareRun } (the reader spies of the unit cases; Wave 2 passes the
//          isBareRun of verify-run.cjs, so the bare-ness decision stays that one function)
//
// Active only when at least one base or head command is bare (no wrapper, no per-command hull, A1_OUTER_SANDBOX not 1; spec 047). Then the
// test files of every side that will run are scanned from git objects (base: the tree of baseSha when sel.compareBase; bootstrap skips the
// base; head: the tree of `head`, or the live work tree when plan.live). The scan reads text only: nothing is checked out, written,
// executed or fetched. Any finding or unscannable entry on a bare run is a refusal with reason destructive_tests_bare (exit 2 in the callers);
// no --bug or disposition clears it, and there is no PR-authored opt-out. The A1_OUTER_SANDBOX flag stays a declaration (spec 047), and a
// gitlink (submodule) is not scanned: both are documented limits.
const scan = require('./destructive-scan.cjs');

const REASON = 'destructive_tests_bare';
const OUTER_SANDBOX_ENV = 'A1_OUTER_SANDBOX';
const MAX_ENTRIES = 20;
const MAX_ENTRY_CHARS = 200;
const HINT = 'start through the hull (A1_OUTER_SANDBOX=1, e.g. ai-harness testlib/hull-merge-check.sh)';

/** The same rule as isBareRun in verify-run.cjs (spec 047); runVerify passes its own through deps.isBareRun. */
function localIsBareRun(cmd, env) {
  const source = env && typeof env === 'object' ? env : process.env;
  return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';
}

const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, MAX_ENTRY_CHARS);

function sideEntries(side) {
  const found = side.findings.map((f) => clean(`${f.path}:${f.line}:${f.rule}`));
  const unscannable = side.unscannable.map((u) => clean(`${u.path}:unscannable(${u.cause})`));
  return found.concat(unscannable);
}

/** PD-7: base first, at most MAX_ENTRIES entries over both sides, then `(+N more)`; paths are sanitized (they come from the PR tree). */
function refusalMessage(base, head, findings, unscannable) {
  const all = [{ name: 'base', list: sideEntries(base) }, { name: 'head', list: sideEntries(head) }];
  let room = MAX_ENTRIES;
  const parts = [];
  for (const s of all) {
    const shown = s.list.slice(0, room);
    room -= shown.length;
    if (shown.length > 0) parts.push(`side ${s.name}: ${shown.join(', ')}`);
  }
  const more = all.reduce((n, s) => n + s.list.length, 0) - MAX_ENTRIES;
  const sides = parts.join('; ') + (more > 0 ? ` (+${more} more)` : '');
  return `${REASON}: unguarded destructive test code would run outside a sandbox; ${sides}; ${findings} finding(s), ${unscannable} unscannable; ${HINT}`;
}

const emptySide = (why) => ({ scanned: false, why, filtered: 0, files: 0, findings: [], unscannable: [] });

/** Runs a reader; a reader that throws is an unscannable entry (fail closed), never a pass. */
function runReader(fn) {
  try {
    const r = fn();
    return { scanned: true, why: null, filtered: r.filtered, files: r.scanned, findings: r.findings, unscannable: r.unscannable };
  } catch (e) {
    return { scanned: true, why: null, filtered: 1, files: 0, findings: [], unscannable: [{ path: '(scan)', cause: `scanner error: ${String(e && e.message ? e.message : e).slice(0, 160)}` }] };
  }
}

function destructiveGate(plan, sel, env, deps) {
  const d = { scanGitTree: scan.scanGitTree, scanLiveTree: scan.scanLiveTree, isBareRun: localIsBareRun, ...(deps || {}) };
  const bare = d.isBareRun;
  const cmds = [...(plan.baseCommands || []), ...(plan.headCommands || [])];
  const active = cmds.some((c) => bare(c, env));
  if (!active) return { active: false, refuse: false, reason: null, message: null, base: emptySide('inactive'), head: emptySide('inactive'), findings: 0, unscannable: 0 };
  // No git commit (not a repository, or no commit yet): there is no tree to read, and `verify run` runs such a project as before (spec 017); the sides say `no_git`.
  if (plan.head === null || plan.head === undefined) return { active: true, refuse: false, reason: null, message: null, base: emptySide('no_git'), head: emptySide('no_git'), findings: 0, unscannable: 0 };
  const source = env && typeof env === 'object' ? env : process.env;
  const bins = Array.from(scan.binPathsOf(sel.compareBase ? plan.baseCommands : plan.headCommands));
  let base;
  if (sel.compareBase !== true) base = emptySide('no_base');
  else if (sel.bootstrap === true) {
    base = emptySide('bootstrap');
  } else base = runReader(() => d.scanGitTree(plan.project, plan.baseSha, bins, { env: source }));
  const head = runReader(() => (plan.live ? d.scanLiveTree(plan.project, bins, { env: source }) : d.scanGitTree(plan.project, plan.head, bins, { env: source })));
  const findings = base.findings.length + head.findings.length;
  const unscannable = base.unscannable.length + head.unscannable.length;
  const refuse = findings + unscannable > 0;
  return { active: true, refuse, reason: refuse ? REASON : null, message: refuse ? refusalMessage(base, head, findings, unscannable) : null, base, head, findings, unscannable };
}

module.exports = { destructiveGate, localIsBareRun, refusalMessage, REASON, HINT, MAX_ENTRIES };
