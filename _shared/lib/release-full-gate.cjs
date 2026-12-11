'use strict';

// release-full-gate.cjs — a release PR needs a green `full` run on exactly its head SHA.
//
// Why: the snapshot-locale fixture jobs (spec 027 FR-009) no longer run on every PR; they run only when the
// workflow `test` is started by hand (workflow_dispatch = the "full" run). This gate keeps FR-009 enforced where
// it matters: a PR that changes a manifest "version" (a release, compared as parsed values between merge base and head, not as a diff patch) cannot pass `checks` before a full run on its head
// SHA, with every ci_extra_jobs job green, exists. Technical, no human step: the CI step calls this module.
//
// Pure decision function over an injected `api` ({ get(path) -> parsed JSON }), so the cases need no network.

const RELEASE_FILES = ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json'];
const VERSION_RE = /"version"\s*:\s*"([^"]*)"/g;

// versionsOf(text): every "version" string value of a manifest, in file order; null when the file is absent.
function versionsOf(text) {
  if (text === null || text === undefined) return null;
  return [...String(text).matchAll(VERSION_RE)].map((m) => m[1]);
}

// readManifest(api, repo, file, sha): file text at a commit, or null when the file does not exist there (404).
async function readManifest(api, repo, file, sha) {
  let res;
  try { res = await api.get(`/repos/${repo}/contents/${file}?ref=${sha}`); } catch (e) {
    if (/ 404 /.test(` ${e.message} `)) return null;
    throw e;
  }
  if (!res || res.encoding !== 'base64' || typeof res.content !== 'string') throw new Error(`unreadable manifest ${file}@${sha}`);
  return Buffer.from(res.content, 'base64').toString('utf8');
}

// isRelease: the manifest versions differ between the merge base and the head. A manifest present on only one
// side counts as a release (fail closed); an unreadable manifest throws (the caller fails the check).
async function isRelease({ api, repo, baseSha, headSha }) {
  // plugin.json must exist at the head: a wrong path or a masked 404 must not read as "no release".
  if ((await readManifest(api, repo, RELEASE_FILES[0], headSha)) === null) throw new Error(`manifest_missing ${RELEASE_FILES[0]}@${headSha}`);
  for (const f of RELEASE_FILES) {
    const [a, b] = await Promise.all([readManifest(api, repo, f, baseSha), readManifest(api, repo, f, headSha)]);
    if (a === null && b === null) continue;
    if (JSON.stringify(versionsOf(a)) !== JSON.stringify(versionsOf(b))) return true;
  }
  return false;
}

// evaluate({ api, repo, headSha, workflowFile, extraJobs }) -> { ok, release, reason }. ok=false only for a
// release PR without proof (or a head that is not up to date with its base).
async function evaluate({ api, repo, pr, headSha, workflowFile, extraJobs }) {
  if (!/^[0-9a-f]{40}$/.test(headSha || '')) return { ok: false, release: false, reason: 'head_sha_invalid' };
  const prInfo = await api.get(`/repos/${repo}/pulls/${pr}`);
  const base = prInfo && prInfo.base && prInfo.base.ref;
  if (!base) return { ok: false, release: false, reason: 'base_unknown' };
  const cmp = await api.get(`/repos/${repo}/compare/${base}...${headSha}`);
  const mb = cmp && cmp.merge_base_commit && cmp.merge_base_commit.sha;
  if (!/^[0-9a-f]{40}$/.test(mb || '') || typeof cmp.behind_by !== 'number') return { ok: false, release: false, reason: 'compare_unreadable' };

  if (!(await isRelease({ api, repo, baseSha: mb, headSha }))) return { ok: true, release: false, reason: 'not_a_release_pr' };
  // The squash commit must have the tree the full run saw: the head has to contain the current base tip.
  if (cmp.behind_by !== 0) return { ok: false, release: true, reason: 'release_pr_behind_base' };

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

module.exports = { evaluate, isRelease, versionsOf, RELEASE_FILES };
