'use strict';
// destructiveGate(plan, sel, env, deps): the decision of the registered gate `destructive-test-sandbox-gate` (spec 058, feature 065).
//
// One pure pre-spawn function. runVerify calls it after the wrapper and hull asserts and before the lock, the tmp dir and every spawn; the
// preflight `verify destructive-check` calls the same function through the same runVerify prelude (Wave 2), so the two cannot diverge.
//
//   plan = { project, baseSha, head, live, baseCommands, headCommands }   (the commands are the bound arrays, after `bind`)
//   sel  = { compareBase, bootstrap }                                       (the base selection of runVerify)
//   env  = the checker env snapshot (A1_OUTER_SANDBOX is read from it, like isBareRun)
//   deps = optional seams of the tests: { scanGitTree, scanLiveTree, repoState, now, isBareRun } (the reader spies of the unit cases;
//          Wave 2 passes the isBareRun of verify-run.cjs, so the bare-ness decision stays that one function)
//
// Active only when at least one base or head command is bare (no wrapper, no per-command hull, A1_OUTER_SANDBOX not 1; spec 047). In the
// bootstrap case the wrapper comes from the HEAD under review and proves no sandbox, so it does not count. When active, the
// test files of every side that will run are scanned from git objects (base: the tree of baseSha when sel.compareBase; bootstrap skips the
// base; head: the tree of `head`, or the live work tree when plan.live). The scan reads text only: nothing is checked out, written,
// executed or fetched. Any finding or unscannable entry on a bare run is a refusal with reason destructive_tests_bare (exit 2 in the callers);
// no --bug or disposition clears it, and there is no PR-authored opt-out. The A1_OUTER_SANDBOX flag stays a declaration (spec 047), and a
// gitlink (submodule) is not scanned: both are documented limits.
//
// The -bash32 probe (probeHost) starts a project file outside every wrapper and per-command hull, so only A1_OUTER_SANDBOX=1 covers it.
// Without the flag its live text is judged, and on a dirty work tree the test files of the live tree too, since it may source them. Limit:
// not seen are a sourced file outside the test-file set (bin/ scripts too) or an ignored one, a file with the git index bit
// assume-unchanged or skip-worktree (not seen as changed), and, on a clean tree whose commands are all hulled or wrapped, a committed
// file that the probed one sources.
const scan = require('./destructive-scan.cjs');
const { VerifyError } = require('./verify-base.cjs');

const REASON = 'destructive_tests_bare';
const OUTER_SANDBOX_ENV = 'A1_OUTER_SANDBOX';
const MAX_ENTRIES = 20;
const MAX_ENTRY_CHARS = 200;
const HINT = 'start through the hull (ai-harness testlib/hull-merge-check.sh); setting A1_OUTER_SANDBOX by hand is no sandbox';

/** The same rule as isBareRun in verify-run.cjs (spec 047); runVerify passes its own through deps.isBareRun. */
function localIsBareRun(cmd, env) {
  const source = env && typeof env === 'object' ? env : process.env;
  return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';
}

// C0, DEL, C1, the bidi controls and the line separators: a PR file name must not change what the terminal shows
const UNPRINTABLE = /[\x00-\x1f\x7f-\x9f\u{61c}\u{200e}\u{200f}\u{2028}-\u{202e}\u{2066}-\u{2069}]/gu;
const clean = (s) => String(s).replace(UNPRINTABLE, '?').slice(0, MAX_ENTRY_CHARS);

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

/**
 * The host facts of a run (spec 028) with the gate in front of the -bash32 probe: a probe of a project file starts code of the tree under
 * review, so the same prelude answers first, with destructiveOnly, which starts nothing and therefore cannot come back here. The probe
 * starts the live file outside any hull, so that file is read too (see the module comment). statusPaths: the one of the runner, it throws
 * when git cannot tell.
 */
function probeHost(opts, project, runVerify, statusPaths) {
  const refused = (reason, message) => new VerifyError(reason, message.slice(reason.length + 2));
  let d = null;
  const judge = (live) => {
    if (live.findings.length + live.unscannable.length === 0) return;
    throw refused(REASON, refusalMessage(emptySide('probe'), live, live.findings.length, live.unscannable.length));
  };
  const beforeProbe = (argv0) => {
    if (d === null) d = runVerify({ ...opts, destructiveOnly: true }).destructive;
    if (d.refuse) throw refused(d.reason, d.message);
    if (process.env[OUTER_SANDBOX_ENV] === '1') return;
    const liveTreeRead = d.active && opts.base === undefined; // the head side of the gate
    // every status path counts, also below .a1/: the probed file may source any of them
    if (!liveTreeRead && statusPaths(project).length > 0) judge(scan.scanLiveTree(project, [], { env: process.env, execPaths: scan.execPathsOf([{ argv: [argv0] }], project) }));
    judge(scan.scanProbeFile(project, argv0, { env: process.env })); // last, directly before the start
  };
  return { ...(opts.host || {}), cwd: project, memo: new Map(), noProbe: opts.destructiveOnly === true, beforeProbe };
}

function destructiveGate(plan, sel, env, deps) {
  const d = { scanGitTree: scan.scanGitTree, scanLiveTree: scan.scanLiveTree, repoState: scan.repoState, now: Date.now, isBareRun: localIsBareRun, ...(deps || {}) };
  const bare = sel.bootstrap === true ? (c, e) => d.isBareRun({ ...c, wrapper: undefined }, e) : d.isBareRun;
  const cmds = [...(plan.baseCommands || []), ...(plan.headCommands || [])];
  const active = cmds.some((c) => bare(c, env));
  if (!active) return { active: false, refuse: false, reason: null, message: null, base: emptySide('inactive'), head: emptySide('inactive'), findings: 0, unscannable: 0 };
  const source = env && typeof env === 'object' ? env : process.env;
  const bins = Array.from(scan.binPathsOf(sel.compareBase ? plan.baseCommands : plan.headCommands));
  const opts = { env: source, now: d.now, deadline: d.now() + scan.SCAN_DEADLINE_MS, execPaths: scan.execPathsOf(cmds, plan.project) };
  // No commit (no repository, or an unborn branch): the live files are what would run. Any other reason for no HEAD refuses.
  const uncommitted = () => {
    const state = d.repoState(plan.project);
    if (state.cause) return { scanned: 0, filtered: 1, findings: [], unscannable: [{ path: '(git)', cause: state.cause }] };
    return d.scanLiveTree(plan.project, bins, { ...opts, noRepo: state.kind === 'none' });
  };
  let base;
  if (sel.compareBase !== true) base = emptySide('no_base');
  else if (sel.bootstrap === true) {
    base = emptySide('bootstrap');
  } else base = runReader(() => d.scanGitTree(plan.project, plan.baseSha, bins, opts));
  const noCommit = plan.head === null || plan.head === undefined;
  const head = runReader(() => {
    if (noCommit) return uncommitted();
    return plan.live ? d.scanLiveTree(plan.project, bins, opts) : d.scanGitTree(plan.project, plan.head, bins, opts);
  });
  const findings = base.findings.length + head.findings.length;
  const unscannable = base.unscannable.length + head.unscannable.length;
  const refuse = findings + unscannable > 0;
  return { active: true, refuse, reason: refuse ? REASON : null, message: refuse ? refusalMessage(base, head, findings, unscannable) : null, base, head, findings, unscannable };
}

module.exports = { destructiveGate, probeHost, localIsBareRun, refusalMessage, REASON, HINT, MAX_ENTRIES };
