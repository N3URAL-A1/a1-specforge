'use strict';

// Wiring pins for the release gate (2026-12-10): .github/workflows/test.yml must keep the step that runs the gate and the
// dispatch-only `if` on every extra job; bin/check-release-full.cjs must fail closed on a missing setup.
// Red-making changes (one each): W1 the step removed or its `if` changed · W2 one extra job without the `if` ·
// W3 the CLI exits 0 on a missing env · W4 the CLI exits 0 on empty ci_extra_jobs is not testable here (reads the real file).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { eq, check, done } = require('../lib.cjs');

const root = path.resolve(process.argv[2], '..', '..');
const wf = fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8');
const groups = JSON.parse(fs.readFileSync(path.join(root, '_test-fixtures/suite-groups.json'), 'utf8'));
const lines = wf.split('\n');

// jobBlock(name): the lines of a top-level job (two-space key) up to the next job.
function jobBlock(name) {
  const a = lines.findIndex((l) => l === `  ${name}:`);
  if (a < 0) return null;
  let z = a + 1;
  while (z < lines.length && !/^  [A-Za-z0-9_-]+:\s*$/.test(lines[z])) z++;
  return lines.slice(a, z);
}

const checksJob = jobBlock('checks') || [];
const stepAt = checksJob.findIndex((l) => l === '      - name: Release gate');
check('W1 job checks has the step "Release gate"', stepAt >= 0);
const step = stepAt >= 0 ? checksJob.slice(stepAt, stepAt + 12).join('\n') : '';
check('W1 the step runs bin/check-release-full.cjs', /run: node bin\/check-release-full\.cjs/.test(step));
check('W1 the step is limited to pull_request events only', /if: github\.event_name == 'pull_request'/.test(step));
check('W1 the token and the head sha come in through env', /GH_TOKEN: \$\{\{ github\.token \}\}/.test(step) && /PR_HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/.test(step));
const lastStep = checksJob.map((l, i) => (l.startsWith('      - ') ? i : -1)).filter((i) => i >= 0).pop();
eq('W1b the gate is the LAST step of checks (earlier findings stay visible)', lastStep, stepAt);
check('W1c job checks grants actions: read and pull-requests: read', /actions: read/.test(checksJob.join('\n')) && /pull-requests: read/.test(checksJob.join('\n')));

const extra = Object.keys(groups.ci_extra_jobs || {});
check('W2 there are extra jobs to pin', extra.length >= 6);
const ver = JSON.parse(fs.readFileSync(path.join(root, '.a1/verify.json'), 'utf8'));
eq('W2d ci_evidence.full_only equals the ci_extra_jobs names', [...ver.ci_evidence.full_only].sort(), [...extra].sort());
for (const j of extra) {
  const b = jobBlock(j);
  const ifs = (b || []).filter((l) => /^    if:/.test(l));
  eq(`W2 ${j} has exactly the dispatch-only job-level if`, ifs, ["    if: github.event_name == 'workflow_dispatch'"]);
}
check('W2b the workflow has no push trigger', !/^on:\n(?:[^\n]*\n)*?  push:/m.test(wf.split('\njobs:')[0]));
check('W2c the workflow has workflow_dispatch', /^  workflow_dispatch:/m.test(wf.split('\njobs:')[0]));

// W3 CLI: a pull_request event without setup fails closed (2); a non-PR event passes (0).
const cli = path.join(root, 'bin/check-release-full.cjs');
const env = (e) => Object.assign({ PATH: process.env.PATH }, e);
let r = spawnSync('node', [cli], { env: env({ GITHUB_EVENT_NAME: 'pull_request' }), encoding: 'utf8' });
eq('W3 pull_request without GH_TOKEN etc: exit 2', r.status, 2);
r = spawnSync('node', [cli], { env: env({ GITHUB_EVENT_NAME: 'workflow_dispatch' }), encoding: 'utf8' });
eq('W3 workflow_dispatch event: exit 0, nothing to check', r.status, 0);
r = spawnSync('node', [cli], { env: env({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', PR_NUMBER: '1', PR_HEAD_SHA: 'a'.repeat(40), HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9' }), encoding: 'utf8', timeout: 20000 });
check('W3 an unreachable API is not a pass (exit != 0)', r.status !== 0);

done();
