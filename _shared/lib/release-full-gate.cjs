'use strict';

// release-full-gate.cjs — a release PR needs a green `full` run on exactly its head SHA.
//
// Why: the snapshot-locale fixture jobs (spec 027 FR-009) no longer run on every PR; they run only when the
// workflow `test` is started by hand (workflow_dispatch = the "full" run). This gate keeps FR-009 enforced where
// it matters: a PR that changes the plugin version (a release) cannot pass `checks` before a full run on its head
// SHA, with every ci_extra_jobs job green, exists. Technical, no human step: the CI step calls this module.
//
// Pure decision function over an injected `api` ({ get(path) -> parsed JSON }), so the cases need no network.

const RELEASE_FILES = ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json'];
const VERSION_LINE = /^[+-]\s*"version"\s*:/m;

// isReleasePr(files): a PR is a release when its diff changes a "version" line of a plugin manifest.
function isReleasePr(files) {
  return (files || []).some((f) => RELEASE_FILES.includes(f.filename) && VERSION_LINE.test(f.patch || ''));
}

// evaluate({ api, repo, pr, headSha, workflowFile, extraJobs })
//   -> { ok, release, reason }. ok=false only for a release PR without proof.
async function evaluate({ api, repo, pr, headSha, workflowFile, extraJobs }) {
  if (!/^[0-9a-f]{40}$/.test(headSha || '')) return { ok: false, release: false, reason: 'head_sha_invalid' };
  const files = await api.get(`/repos/${repo}/pulls/${pr}/files?per_page=100`);
  if (!isReleasePr(files)) return { ok: true, release: false, reason: 'not_a_release_pr' };

  // The squash commit must have the tree the full run saw: the head has to contain the current base tip.
  const prInfo = await api.get(`/repos/${repo}/pulls/${pr}`);
  const base = prInfo.base && prInfo.base.ref;
  const cmp = await api.get(`/repos/${repo}/compare/${base}...${headSha}`);
  if (!cmp || cmp.behind_by !== 0) return { ok: false, release: true, reason: 'release_pr_behind_base' };

  const runs = await api.get(
    `/repos/${repo}/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&head_sha=${headSha}&status=completed&per_page=20`
  );
  const candidates = ((runs && runs.workflow_runs) || []).filter((r) => r.head_sha === headSha && r.conclusion === 'success');
  for (const run of candidates) {
    const jobs = await api.get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
    const byName = new Map(((jobs && jobs.jobs) || []).map((j) => [j.name, j.conclusion]));
    const missing = extraJobs.filter((n) => byName.get(n) !== 'success');
    if (missing.length === 0) return { ok: true, release: true, reason: `full_run_${run.id}` };
  }
  return { ok: false, release: true, reason: 'release_without_green_full_run' };
}

module.exports = { evaluate, isReleasePr, RELEASE_FILES };
