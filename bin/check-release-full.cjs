#!/usr/bin/env node
'use strict';

// bin/check-release-full.cjs — CI step of the job `checks` (workflow test).
// A release PR (plugin version changed) needs a green `full` run (workflow test, started by hand) on its head SHA.
// Logic and reasons: _shared/lib/release-full-gate.cjs. Trust: script, suite-groups.json and workflow come from the PR head (same-repo PRs, reviewed); the gate is also enforced in pr merge-check. Env: GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GH_TOKEN,
// PR_NUMBER, PR_HEAD_SHA. Exit 0 = pass (also for every non-release PR), 1 = release without proof, 2 = setup error.
//
// How to satisfy it for a release PR: push the version bump, then start the workflow `test` by hand on the PR
// branch (Actions > test > Run workflow, or `gh workflow run test.yml --ref <branch>`), wait for green, then
// re-run the job `checks`. A later push changes the head SHA and needs a new full run.

const fs = require('fs');
const path = require('path');
const { evaluate } = require('../_shared/lib/release-full-gate.cjs');

async function main() {
  const env = process.env;
  if (env.GITHUB_EVENT_NAME !== 'pull_request') {
    console.log('release-gate: not a pull_request event, nothing to check');
    return 0;
  }
  const need = ['GITHUB_REPOSITORY', 'GH_TOKEN', 'PR_NUMBER', 'PR_HEAD_SHA'];
  const lacking = need.filter((k) => !env[k]);
  if (lacking.length) { console.error(`release-gate: missing env ${lacking.join(', ')}`); return 2; }

  const groups = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '_test-fixtures', 'suite-groups.json'), 'utf8'));
  const extraJobs = Object.keys(groups.ci_extra_jobs || {});
  if (extraJobs.length === 0) { console.error('release-gate: suite-groups.json lists no ci_extra_jobs'); return 2; }

  const api = {
    async get(p) {
      const res = await fetch(`https://api.github.com${p}`, {
        headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
      if (!res.ok) throw new Error(`GitHub API ${res.status} for ${p}`);
      return res.json();
    },
  };

  let result;
  try {
    result = await evaluate({ api, repo: env.GITHUB_REPOSITORY, pr: env.PR_NUMBER, headSha: env.PR_HEAD_SHA, workflowFile: 'test.yml', extraJobs });
  } catch (e) {
    console.error(`release-gate: ${e.message}`);
    return 2;
  }
  console.log(`release-gate: release=${result.release} ok=${result.ok} reason=${result.reason}`);
  if (!result.ok) console.error(`release-gate: a release PR needs a green full run (workflow test, workflow_dispatch) on ${env.PR_HEAD_SHA}: ${result.reason}`);
  return result.ok ? 0 : 1;
}

main().then((rc) => process.exit(rc), (e) => { console.error(e); process.exit(2); });
