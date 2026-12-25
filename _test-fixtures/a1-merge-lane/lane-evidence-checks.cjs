'use strict';
// Wave 13 of spec 059 (merge-queue relief), FR-008: the `ci_evidence` key of `pr lane`. It is `configured` only when the live base tip and the
// live head carry the same valid `ci_evidence` value in `.a1/verify.json`; every doubt is `not_configured`. It is a hint, never a verdict.
//   EV-CONFIGURED-DOCS / -FULL   equal value on both sides: configured for lane docs and lane full
//   EV-LIVEHEAD                  the head GitHub reports counts, never the local HEAD of the clone
//   EV-FLAG / EV-OVERRIDE        --no-ci-evidence and the A1_GH_BIN override
//   EV-NOBASE / EV-DIFFERS / EV-UNPARSABLE   no opt-in on the base tip, two values, a file or value that cannot be used
//   EV-DISABLED / EV-SUSPECT / EV-UNFETCHED / EV-STALE / EV-EARLY   no computation after a refusal of the classifier
//   EV-NINEKEYS                  still exactly nine keys, carry stays none
//   EV-DECIDE                    the exported decide() itself: kill switch and an explicit ci_evidence on every return
//   EV-NODIFF                    no hint when the diff step ends in ref_unresolved or diff_unreadable
//   EV-SPENT                     the hint is read after the lane verdict: a read that eats the deadline leaves the lane unchanged
// The configured cases cannot use the A1_GH_BIN seam (an override means not_configured), so the recording stub named `gh` is put FIRST on PATH;
// the token variables are removed, so that even a wrong lookup could not use credentials. Every negative case first shows, on the same setup
// without the disturbance, that the answer is `configured`: without that control a reader that never says configured would pass.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { t, summary, assert, oneJsonLine, ROOT, TOOLS } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { BASE_FILES, add, edit, remove } = require('./lane-table.cjs');

const CONFIG = '.a1/verify.json';
const UNKNOWN = 'f'.repeat(40);
const CLI_TIMEOUT_MS = 90000;
const KEYS = ['base', 'base_oid', 'base_sha', 'carry', 'ci_evidence', 'files', 'head_sha', 'lane', 'reason'];
const EVIDENCE = Object.freeze({ workflow: 'ci', checks: ['test'] });
const OTHER = Object.freeze({ workflow: 'ci', checks: ['other'] });
const SAME_DOCS = 'docs:allowlisted:configured';
let counter = 0;

const textOf = (evidence) => JSON.stringify({ ci_evidence: evidence });
const config = (content) => ({ path: CONFIG, content });
const docsEdit = () => edit('docs/product/NEXT.md');

/** A clone whose base commit holds `.a1/verify.json` with `text` (no file when undefined). */
function setup(label, text) {
  return R.baseRepo(label, text === undefined ? BASE_FILES : [...BASE_FILES, config(text)]);
}

/** A configured clone with a docs head. */
function configuredPr(label) {
  const s = setup(label, textOf(EVIDENCE));
  return { ...s, head: R.commitState(s.repo, s.base, [docsEdit()]).commit };
}

/**
 * The gh stub, the environment and the cwd of one run. opts: live, baseOid, baseName, view ({out, rc}), override (use A1_GH_BIN),
 * pathDirs (dirs searched before the system PATH, after the stub).
 */
function prepare(repo, head, o) {
  counter += 1;
  const live = o.live || R.liveTip(repo);
  const stub = R.ghStub(repo, `ev-${counter}`, {
    pr: o.view || { out: R.viewAnswer(head, undefined, o.baseOid || live, o.baseName) },
    branch: { out: R.branchAnswer(live) },
    compare: { out: R.compareAnswer(repo, live, head) },
  });
  const env = { ...process.env, HOME: R.homeOf(repo), PATH: [path.dirname(stub.bin), ...(o.pathDirs || []), process.env.PATH].join(':') };
  delete env.A1_GH_BIN;
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  if (o.override) env.A1_GH_BIN = stub.bin;
  const cwd = path.join(path.dirname(repo), 'elsewhere');
  fs.mkdirSync(cwd, { recursive: true });
  return { stub, env, cwd };
}

/** One real `pr lane` run. opts: see prepare, plus repoName, args (extra words), tools. Returns { doc, verdict, calls }. */
function lane(repo, head, opts) {
  const o = opts || {};
  const { stub, env, cwd } = prepare(repo, head, o);
  const args = ['pr', 'lane', '--pr', R.PR_NUMBER, '--repo', o.repoName || R.REPO_NAME, '--repo-dir', repo, ...(o.args || [])];
  const r = spawnSync(process.execPath, [o.tools || TOOLS, ...args], { cwd, encoding: 'utf8', timeout: CLI_TIMEOUT_MS, env });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${String(r.stderr).slice(0, 200)}`);
  const doc = oneJsonLine(r.stdout);
  return { doc, verdict: `${doc.lane}:${doc.reason}:${doc.ci_evidence}`, calls: stub.calls() };
}

const verdict = (repo, head, opts) => lane(repo, head, opts).verdict;

/** Requires pr-lane.cjs of the tree of `tools` in a child process and calls decide() with `options`. Returns { out, calls }. */
function direct(repo, head, options, tools) {
  const { stub, env, cwd } = prepare(repo, head, {});
  const lib = path.join(path.dirname(tools || TOOLS), 'lib', 'pr-lane.cjs');
  const script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).decide(JSON.parse(process.argv[2]))));';
  const opts = { pr: R.PR_NUMBER, repo: R.REPO_NAME, repoDir: repo, noCiEvidence: false, ...options };
  const r = spawnSync(process.execPath, ['-e', script, lib, JSON.stringify(opts)], { cwd, encoding: 'utf8', timeout: CLI_TIMEOUT_MS, env });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${String(r.stderr).slice(0, 200)}`);
  const out = oneJsonLine(r.stdout);
  return { out, verdict: `${out.lane}:${out.reason}:${out.ci_evidence}`, calls: stub.calls() };
}

t('EV-CONFIGURED-DOCS', () => {
  const p = configuredPr('ev-docs');
  const r = lane(p.repo, p.head);
  assert.strictEqual(r.verdict, SAME_DOCS);
  assert.strictEqual(r.calls.length, 3, 'the PATH stub named gh answered all three reads');
});

t('EV-CONFIGURED-FULL', () => {
  const { repo, base } = setup('ev-full', textOf(EVIDENCE));
  const code = R.commitState(repo, base, [edit('src/code.js')]).commit;
  assert.strictEqual(verdict(repo, code), 'full:path_outside_allowlist:configured');
  // a PR may change the file itself: an equal value (other key order, other keys, other layout) is still configured; merge-check decides
  const rewritten = JSON.stringify({ affected: {}, ci_evidence: { checks: ['test'], workflow: 'ci' } }, null, 2);
  const same = R.commitState(repo, base, [config(rewritten)]).commit;
  assert.strictEqual(verdict(repo, same), 'full:path_outside_allowlist:configured');
});

t('EV-LIVEHEAD', () => {
  const p = configuredPr('ev-livehead');
  const local = R.commitState(p.repo, p.base, [config(textOf(OTHER))]).commit;
  R.setRef(p.repo, 'refs/heads/local', local);
  assert.strictEqual(R.rawGit(p.repo, ['symbolic-ref', 'HEAD', 'refs/heads/local']).code, 0);
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS, 'the local HEAD has another value, the live head counts');
  assert.strictEqual(R.rawGit(p.repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']).code, 0);
  assert.strictEqual(verdict(p.repo, local), 'full:path_outside_allowlist:not_configured', 'the local HEAD equals the base, the live head does not');
});

t('EV-FLAG', () => {
  const p = configuredPr('ev-flag');
  const args = ['--no-ci-evidence'];
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  assert.strictEqual(verdict(p.repo, p.head, { args }), 'docs:allowlisted:not_configured');
  const code = R.commitState(p.repo, p.base, [edit('src/code.js')]).commit;
  assert.strictEqual(verdict(p.repo, code, { args }), 'full:path_outside_allowlist:not_configured');
});

t('EV-OVERRIDE', () => {
  const p = configuredPr('ev-override');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  assert.strictEqual(verdict(p.repo, p.head, { override: true }), 'docs:allowlisted:not_configured');
});

t('EV-NOBASE', () => {
  const control = configuredPr('ev-nobase-control');
  assert.strictEqual(verdict(control.repo, control.head), SAME_DOCS);
  for (const [i, baseText] of [undefined, '{}', '{"affected":{}}'].entries()) {
    const { repo, base } = setup(`ev-nobase${i}`, baseText);
    const optIn = R.commitState(repo, base, [config(textOf(EVIDENCE))]).commit;
    assert.strictEqual(verdict(repo, optIn), 'full:path_outside_allowlist:not_configured', `a PR opted itself in, base ${i}`);
    const docs = R.commitState(repo, base, [docsEdit()]).commit;
    assert.strictEqual(verdict(repo, docs), 'docs:allowlisted:not_configured', `no opt-in on either side, base ${i}`);
  }
});

t('EV-DIFFERS', () => {
  const p = configuredPr('ev-differs');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  for (const [name, change] of [['other value', config(textOf(OTHER))], ['file removed', remove(CONFIG)], ['key removed', config('{}')],
    ['one more key in the value', config(textOf({ ...EVIDENCE, unchanged: [] }))]]) {
    const head = R.commitState(p.repo, p.base, [change]).commit;
    assert.strictEqual(verdict(p.repo, head), 'full:path_outside_allowlist:not_configured', name);
  }
  // the live base tip moved to another value, the head still carries the old one
  R.setRef(p.repo, 'refs/heads/main', R.commitState(p.repo, p.base, [config(textOf(OTHER))]).commit);
  assert.strictEqual(verdict(p.repo, p.head, { baseOid: p.base }), 'docs:allowlisted:not_configured');
});

t('EV-UNPARSABLE', () => {
  const control = configuredPr('ev-unparsable-control');
  assert.strictEqual(verdict(control.repo, control.head), SAME_DOCS);
  const broken = ['{not json', '', 'null', '[]', textOf('yes'), textOf(null), textOf({ workflow: 'ci' }),
    textOf({ ...EVIDENCE, extra: 1 }), textOf({ ...EVIDENCE, unchanged: ['../x'] })];
  for (const [i, text] of broken.entries()) { // the same unusable file on both sides: equal is not enough
    const { repo, base } = setup(`ev-unparsable${i}`, text);
    const head = R.commitState(repo, base, [docsEdit()]).commit;
    assert.strictEqual(verdict(repo, head), 'docs:allowlisted:not_configured', `text ${i}`);
  }
  const head = R.commitState(control.repo, control.base, [config('{not json')]).commit;
  assert.strictEqual(verdict(control.repo, head), 'full:path_outside_allowlist:not_configured', 'unusable on the head only');
});

/** A scratch copy of `_shared` whose kill switch is `value`; returns its facade. */
function copyWithSwitch(label, value) {
  const dir = R.scratch(label);
  fs.cpSync(path.join(ROOT, '_shared'), path.join(dir, '_shared'), { recursive: true });
  const file = path.join(dir, '_shared', 'lib', 'pr-lane.cjs');
  const parts = fs.readFileSync(file, 'utf8').split('const PR_LANE_ENABLED = true;');
  assert.strictEqual(parts.length, 2, 'the constant line must occur exactly once');
  fs.writeFileSync(file, parts.join(`const PR_LANE_ENABLED = ${value};`));
  return path.join(dir, '_shared', 'a1-tools.cjs');
}

t('EV-DISABLED', () => {
  const p = configuredPr('ev-disabled');
  assert.strictEqual(verdict(p.repo, p.head, { tools: copyWithSwitch('ev-disabled-on', true) }), SAME_DOCS);
  assert.strictEqual(verdict(p.repo, p.head, { tools: copyWithSwitch('ev-disabled-off', false) }), 'full:disabled:not_configured');
});

t('EV-SUSPECT', () => {
  const p = configuredPr('ev-suspect');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  fs.writeFileSync(path.join(p.repo, '.git', 'info', 'attributes'), '* diff=x\n');
  assert.strictEqual(verdict(p.repo, p.head), 'full:repo_state_suspect:not_configured');
});

// Red with the mode check removed, or with the attribute check of the commit reader removed.
t('EV-REGULAR-ONLY', () => { // the file is read as a regular file only, on both sides
  const linked = { path: CONFIG, mode: '120000', content: textOf(EVIDENCE) };
  const p = configuredPr('ev-linked-head');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  const head = R.commitState(p.repo, p.base, [linked, docsEdit()]).commit;
  assert.strictEqual(lane(p.repo, head).doc.ci_evidence, 'not_configured', 'entry on the head');
  const both = R.baseRepo('ev-linked-base', [...BASE_FILES, linked]);
  const next = R.commitState(both.repo, both.base, [docsEdit()]).commit;
  assert.strictEqual(lane(both.repo, next).doc.ci_evidence, 'not_configured', 'entry on both sides');
  const attr = (line) => R.commitState(p.repo, p.base, [{ path: '.gitattributes', content: `${line}\n` }, docsEdit()]).commit;
  assert.strictEqual(lane(p.repo, attr(`${CONFIG} filter=any`)).doc.ci_evidence, 'not_configured', 'content attribute on the head');
  assert.strictEqual(lane(p.repo, attr(`${CONFIG} eol=crlf`)).doc.ci_evidence, 'configured', 'line-end attribute');
});

t('EV-UNFETCHED', () => {
  const p = configuredPr('ev-unfetched');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  // head and live tip are both readable and equal; only the base commit of the PR is missing, so a value computed too early would show
  assert.strictEqual(verdict(p.repo, p.head, { baseOid: UNKNOWN }), 'full:not_fetched:not_configured');
  assert.strictEqual(verdict(p.repo, UNKNOWN), 'full:not_fetched:not_configured', 'head missing');
});

t('EV-STALE', () => {
  const p = configuredPr('ev-stale');
  const side = R.commitState(p.repo, p.base, [add('docs/side.md')]).commit;
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  assert.strictEqual(verdict(p.repo, p.head, { baseOid: side }), 'full:base_stale:not_configured');
});

t('EV-EARLY', () => { // the refusals before the store is asked
  const p = configuredPr('ev-early');
  assert.strictEqual(verdict(p.repo, p.head), SAME_DOCS);
  assert.strictEqual(verdict(p.repo, p.head, { repoName: 'evil/x' }), 'full:repo_not_allowed:not_configured');
  assert.strictEqual(verdict(p.repo, p.head, { view: { out: '', rc: 1 } }), 'full:ref_unresolved:not_configured');
  assert.strictEqual(verdict(p.repo, p.head, { baseName: 'release' }), 'full:base_not_allowed:not_configured');
});

t('EV-NINEKEYS', () => {
  const p = configuredPr('ev-keys');
  const on = lane(p.repo, p.head).doc;
  const off = lane(p.repo, p.head, { args: ['--no-ci-evidence'] }).doc;
  assert.strictEqual(on.ci_evidence, 'configured');
  assert.strictEqual(off.ci_evidence, 'not_configured');
  for (const doc of [on, off]) {
    assert.deepStrictEqual(Object.keys(doc).sort(), KEYS);
    assert.strictEqual(doc.carry, 'none');
  }
});

t('EV-DECIDE', () => {
  const p = configuredPr('ev-decide');
  assert.strictEqual(direct(p.repo, p.head).verdict, SAME_DOCS);
  assert.strictEqual(direct(p.repo, p.head, { noCiEvidence: true }).verdict, 'docs:allowlisted:not_configured');
  assert.strictEqual(direct(p.repo, p.head, { repo: 'evil/x' }).verdict, 'full:repo_not_allowed:not_configured');
  const off = direct(p.repo, p.head, {}, copyWithSwitch('ev-decide-off', false));
  assert.strictEqual(off.verdict, 'full:disabled:not_configured');
  assert.deepStrictEqual(off.calls, [], 'the disabled classifier asked gh');
});

t('EV-NODIFF', () => {
  const p = configuredPr('ev-nodiff');
  const through = R.gitShim('ev-nodiff-through', {});
  assert.strictEqual(verdict(p.repo, p.head, { pathDirs: [through.dir] }), SAME_DOCS);
  assert.ok(through.calls().length > 0, 'the git shim was not used');
  const noDiff = R.gitShim('ev-nodiff-difftree', { failVerbs: ['diff-tree'] });
  assert.strictEqual(verdict(p.repo, p.head, { pathDirs: [noDiff.dir] }), 'full:diff_unreadable:not_configured');
  // no merge-tree (the fallback) and a head without a common ancestor: ref_unresolved, although both sides carry the same value
  const orphan = R.commitState(p.repo, '', [...BASE_FILES, config(textOf(EVIDENCE)), docsEdit()]).commit;
  const noMergeTree = R.gitShim('ev-nodiff-mergetree', { failVerbs: ['merge-tree'] });
  assert.strictEqual(verdict(p.repo, orphan, { pathDirs: [noMergeTree.dir] }), 'full:ref_unresolved:not_configured');
});

/** A git shim whose `cat-file blob` never answers in time (`exec`: the deadline kill hits the sleeping process itself). */
function slowBlobShim(label) {
  const dir = R.scratch(label);
  const log = path.join(dir, 'slow.log');
  const real = process.env.PATH.split(':').map((d) => path.join(d, 'git')).find((f) => fs.existsSync(f));
  const script = ['#!/bin/bash', `case " $* " in *" cat-file blob "*) echo slow >> '${log}'; exec sleep 60;; esac`, `exec '${real}' "$@"`, ''].join('\n');
  fs.writeFileSync(path.join(dir, 'git'), script, { mode: 0o755 });
  return { dir, hits: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l !== '').length : 0) };
}

t('EV-SPENT', () => { // runs into the real deadline of pr lane (about 25 s)
  const p = configuredPr('ev-spent');
  const slow = slowBlobShim('ev-spent-shim');
  assert.strictEqual(verdict(p.repo, p.head, { pathDirs: [slow.dir] }), 'docs:allowlisted:not_configured');
  assert.ok(slow.hits() > 0, 'the slow read was never reached');
});

summary('lane-evidence-checks');
