'use strict';

// release-full-gate.cjs — a release PR needs a green full run on exactly its head SHA (spec 027 FR-009 amendment,
// 2026-12-10). The api is a fake: { get(path) } answers from a table (longest matching prefix wins).
// Red-making changes (one each): G3 the `behind_by` check dropped · G4 the head_sha filter dropped · G5 the per-job
// check dropped · G1 isRelease always false · G10 a manifest present on one side only treated as unchanged ·
// G11 `typeof behind_by` check dropped.

const path = require('path');
const { eq, check, done } = require('../lib.cjs');

const G = require(path.join(process.argv[2], 'release-full-gate.cjs'));
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const MB = 'c'.repeat(40);
const EXTRA = ['job-a', 'job-b'];
const REPO = 'o/r';
const b64 = (s) => ({ encoding: 'base64', content: Buffer.from(s).toString('base64') });
const plugin = (v) => b64(`{\n  "name": "x",\n  "version": "${v}"\n}\n`);
const market = (v) => b64(`{"plugins":[\n {"name":"x","version":"${v}"}\n]}`);

function fakeApi(t) {
  return {
    async get(p) {
      const keys = Object.keys(t).filter((k) => p.startsWith(k)).sort((a, b) => b.length - a.length);
      if (!keys.length) throw new Error(`unexpected GET ${p}`);
      const v = t[keys[0]];
      if (v instanceof Error) throw v;
      return v;
    },
  };
}
const nf = new Error('GitHub API 404 for x');
const mf = (file, ref) => `/repos/${REPO}/contents/${file}?ref=${ref}`;
const table = (over) => Object.assign({
  [`/repos/${REPO}/pulls/7`]: { base: { ref: 'main' } },
  [`/repos/${REPO}/compare/main...${SHA}`]: { behind_by: 0, merge_base_commit: { sha: MB } },
  [mf('.claude-plugin/plugin.json', MB)]: plugin('1.24.0'),
  [mf('.claude-plugin/plugin.json', SHA)]: plugin('1.25.0'),
  [mf('.claude-plugin/marketplace.json', MB)]: market('1.24.0'),
  [mf('.claude-plugin/marketplace.json', SHA)]: market('1.25.0'),
  [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: SHA, conclusion: 'success' }] },
  [`/repos/${REPO}/actions/runs/11/jobs`]: { jobs: [{ name: 'job-a', conclusion: 'success' }, { name: 'job-b', conclusion: 'success' }, { name: 'checks', conclusion: 'success' }] },
}, over || {});
const run = (t, sha) => G.evaluate({ api: fakeApi(t), repo: REPO, pr: 7, headSha: sha || SHA, workflowFile: 'test.yml', extraJobs: EXTRA });
const same = { [mf('.claude-plugin/plugin.json', SHA)]: plugin('1.24.0'), [mf('.claude-plugin/marketplace.json', SHA)]: market('1.24.0') };

(async () => {
  // G1 version extraction and release detection
  eq('G1 versionsOf reads every version value', G.versionsOf('{"version":"1","x":{"version" : "2"}}'), ['1', '2']);
  eq('G1 versionsOf of an absent file', G.versionsOf(null), null);
  let r = await run(table(same));
  eq('G1 equal versions: not a release, passes at once', [r.ok, r.release, r.reason], [true, false, 'not_a_release_pr']);
  r = await run(table({ [mf('.claude-plugin/marketplace.json', SHA)]: market('1.24.0') }));
  eq('G1 plugin.json bumped while marketplace.json is not: still a release', r.release, true);

  // G2 a one-line / reformatted manifest still counts (value compare, no patch regex)
  r = await run(table({ [mf('.claude-plugin/plugin.json', SHA)]: b64('{"name":"x","version":"9.9.9"}'), [mf('.claude-plugin/marketplace.json', SHA)]: market('1.24.0') }));
  eq('G2 single-line manifest with a new version is a release', r.release, true);

  // G3 release, behind the base: refused
  r = await run(table({ [`/repos/${REPO}/compare/main...${SHA}`]: { behind_by: 2, merge_base_commit: { sha: MB } } }));
  eq('G3 release behind base is refused', [r.ok, r.reason], [false, 'release_pr_behind_base']);

  // G4 release with a green full run on another SHA only: refused
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: OTHER, conclusion: 'success' }] } }));
  eq('G4 full run on another sha is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);

  // G5 a skipped extra job, a red run, no run: refused
  r = await run(table({ [`/repos/${REPO}/actions/runs/11/jobs`]: { jobs: [{ name: 'job-a', conclusion: 'success' }, { name: 'job-b', conclusion: 'skipped' }] } }));
  eq('G5 a skipped extra job is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: SHA, conclusion: 'failure' }] } }));
  eq('G5 a red full run is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [] } }));
  eq('G5 no full run at all is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);

  // G6 release with a green full run on its head, every extra job green: passes
  r = await run(table());
  eq('G6 release with green full run passes', [r.ok, r.release, r.reason], [true, true, 'full_run_11']);

  // G7 a red run next to a green one: the green one counts
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 9, head_sha: SHA, conclusion: 'failure' }, { id: 11, head_sha: SHA, conclusion: 'success' }] } }));
  eq('G7 green run among red ones passes', r.ok, true);

  // G8 bad sha
  r = await run(table(), 'nothex');
  eq('G8 invalid sha is refused', [r.ok, r.reason], [false, 'head_sha_invalid']);

  // G10 a manifest present on one side only is a release (fail closed); absent on both is skipped
  r = await run(table({ [mf('.claude-plugin/marketplace.json', MB)]: nf, [mf('.claude-plugin/marketplace.json', SHA)]: market('1.24.0'), [mf('.claude-plugin/plugin.json', SHA)]: plugin('1.24.0') }));
  eq('G10 manifest added by the PR is a release', r.release, true);
  r = await run(table({ ...same, [mf('.claude-plugin/marketplace.json', MB)]: nf, [mf('.claude-plugin/marketplace.json', SHA)]: nf }));
  eq('G10 marketplace.json absent on both sides is skipped', [r.ok, r.release], [true, false]);
  let miss = false;
  try { await run(table({ [mf('.claude-plugin/plugin.json', SHA)]: nf })); } catch (e) { miss = /manifest_missing/.test(e.message); }
  eq('G10b plugin.json absent at the head fails closed (throws)', miss, true);

  // G11 compare answers that cannot be trusted are refused, not passed
  r = await run(table({ [`/repos/${REPO}/compare/main...${SHA}`]: { merge_base_commit: { sha: MB } } }));
  eq('G11 behind_by missing is refused', [r.ok, r.reason], [false, 'compare_unreadable']);
  r = await run(table({ [`/repos/${REPO}/compare/main...${SHA}`]: { behind_by: 0 } }));
  eq('G11 merge base missing is refused', [r.ok, r.reason], [false, 'compare_unreadable']);

  // G12 an unreadable manifest throws (the CLI turns that into exit 2, red)
  let threw = false;
  try { await run(table({ [mf('.claude-plugin/plugin.json', SHA)]: { encoding: 'none' } })); } catch (e) { threw = /unreadable manifest/.test(e.message); }
  eq('G12 unreadable manifest throws', threw, true);

  check('G9 the module exports evaluate and isRelease', typeof G.evaluate === 'function' && typeof G.isRelease === 'function');
  done();
})().catch((e) => { console.log(`FAIL  case crashed: ${e.stack}`); done(); process.exitCode = 1; });
