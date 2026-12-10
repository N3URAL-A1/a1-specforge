'use strict';

// release-full-gate.cjs — a release PR needs a green full run on exactly its head SHA (spec 027 FR-009 amendment,
// 2026-12-10). The api is a fake: { get(path) } answers from a table.
// Red-making changes (one each): G3 the `behind_by !== 0` check dropped · G4 the head_sha filter dropped ·
// G5 the per-job check dropped · G6 isRelease() always false.

const path = require('path');
const { eq, check, done } = require('../lib.cjs');

const G = require(path.join(process.argv[2], 'release-full-gate.cjs'));
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const EXTRA = ['job-a', 'job-b'];
const REPO = 'o/r';

const relFiles = [{ filename: '.claude-plugin/plugin.json', patch: '@@\n-  "version": "1.24.0",\n+  "version": "1.25.0",' }];
const codeFiles = [{ filename: 'bin/x.sh', patch: '@@\n-echo "version": 1\n+echo 2' }];
const textFiles = [{ filename: '.claude-plugin/plugin.json', patch: '@@\n-  "description": "a",\n+  "description": "b",' }];

function fakeApi(t) {
  return {
    async get(p) {
      for (const k of Object.keys(t)) if (p.startsWith(k)) return t[k];
      throw new Error(`unexpected GET ${p}`);
    },
  };
}
const table = (over) => Object.assign({
  [`/repos/${REPO}/pulls/7/files`]: relFiles,
  [`/repos/${REPO}/pulls/7`]: { base: { ref: 'main' } },
  [`/repos/${REPO}/compare/main...${SHA}`]: { behind_by: 0 },
  [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: SHA, conclusion: 'success' }] },
  [`/repos/${REPO}/actions/runs/11/jobs`]: { jobs: [{ name: 'job-a', conclusion: 'success' }, { name: 'job-b', conclusion: 'success' }, { name: 'checks', conclusion: 'success' }] },
}, over || {});
const run = (t, sha) => G.evaluate({ api: fakeApi(t), repo: REPO, pr: 7, headSha: sha || SHA, workflowFile: 'test.yml', extraJobs: EXTRA });

(async () => {
  // G1 detection of a release diff
  eq('G1 version line of plugin.json is a release', G.isReleasePr(relFiles), true);
  eq('G1 a code file with the word version is not', G.isReleasePr(codeFiles), false);
  eq('G1 a manifest change without a version line is not', G.isReleasePr(textFiles), false);
  eq('G1 no files', G.isReleasePr([]), false);

  // G2 a non-release PR passes without any run lookup
  let r = await run({ [`/repos/${REPO}/pulls/7/files`]: codeFiles });
  eq('G2 non-release passes', [r.ok, r.release], [true, false]);

  // G3 release, behind the base: refused
  r = await run(table({ [`/repos/${REPO}/compare/main...${SHA}`]: { behind_by: 2 } }));
  eq('G3 release behind base is refused', [r.ok, r.reason], [false, 'release_pr_behind_base']);

  // G4 release with a green full run on another SHA only: refused
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: OTHER, conclusion: 'success' }] } }));
  eq('G4 full run on another sha is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);

  // G5 release, full run green overall but one extra job skipped/failed: refused
  r = await run(table({ [`/repos/${REPO}/actions/runs/11/jobs`]: { jobs: [{ name: 'job-a', conclusion: 'success' }, { name: 'job-b', conclusion: 'skipped' }] } }));
  eq('G5 a skipped extra job is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 11, head_sha: SHA, conclusion: 'failure' }] } }));
  eq('G5 a red full run is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [] } }));
  eq('G5 no full run at all is refused', [r.ok, r.reason], [false, 'release_without_green_full_run']);

  // G6 release with a green full run on its head, every extra job green: passes
  r = await run(table());
  eq('G6 release with green full run passes', [r.ok, r.release, r.reason], [true, true, 'full_run_11']);

  // G7 a second, older failed run next to a green one: the green one counts
  r = await run(table({ [`/repos/${REPO}/actions/workflows/test.yml/runs`]: { workflow_runs: [{ id: 9, head_sha: SHA, conclusion: 'failure' }, { id: 11, head_sha: SHA, conclusion: 'success' }] } }));
  eq('G7 green run among red ones passes', r.ok, true);

  // G8 bad sha
  r = await run(table(), 'nothex');
  eq('G8 invalid sha is refused', [r.ok, r.reason], [false, 'head_sha_invalid']);

  check('G9 the module exports evaluate and isReleasePr', typeof G.evaluate === 'function' && typeof G.isReleasePr === 'function');
  done();
})().catch((e) => { console.log(`FAIL  case crashed: ${e.stack}`); done(); process.exitCode = 1; });
