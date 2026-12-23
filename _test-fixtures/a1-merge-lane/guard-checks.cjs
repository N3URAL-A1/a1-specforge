'use strict';
// Wave 1 of spec 059 (merge-queue relief), FR-024 and FR-025: `pr branch-delete` and the lint rule `branch_delete_chained`.
//   BG-STATE-* / BG-NODELETE-*  the counter cases: a branch is deleted only for a PR that GitHub reports MERGED, and then exactly once
//   BG-OK, BG-GONE, BG-GHFAIL   the one delete call; an already gone branch; every gh failure ends without a delete
//   BG-OUTPUT-ENUMS             stdout and stderr carry enums only (no branch name, repo name or PR text)
//   BG-LINT-*                   fixtures for the rule over throwaway skill trees; BG-LINT-GREEN-CURRENT over the real skills/
//   BG-INTENT-77                an intent child is refused and the allowlist holds no entry for the command
// Every case drives the real CLI facade with a stub gh (A1_GH_BIN) that records each call; nothing is a copy of the logic.
// The SKILL cases (step 5.5 in 05-merge.md, the exit sentence in 03-exit.md) belong to stage B (those files are held by another feature).

const fs = require('fs');
const path = require('path');
const { ROOT, newRepo, cli, stubGh, t, summary, oneJsonLine, assert } = require('./lane-lib.cjs');

const CANARY_TITLE = 'CANARY-TITLE-7f3a91';
const CANARY_BODY = 'CANARY-BODY-7f3a91';
const BRANCH = 'feature/guard-x';
const OWNER_REPO = 'acme/widgets';
const OID = 'a'.repeat(40);
const TIP = 'c'.repeat(40);
const MOVED_TIP = 'd'.repeat(40);
const STATE_ENUM = ['OPEN', 'CLOSED', 'MERGED'];
const RESULT_ENUM = ['deleted', 'already_gone', 'refused', 'unverifiable'];
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_UNVERIFIABLE = 2;
const EXIT_INTENT_CHILD = 77;
const FORBIDDEN_IN_OUTPUT = [BRANCH, 'guard-x', 'acme', 'widgets', 'CANARY'];

/** The `gh pr view` answer of a merged PR from this repository; `over` replaces or (value undefined) drops fields. */
function viewDoc(over) {
  const doc = {
    state: 'MERGED', mergedAt: '2026-12-20T10:00:00Z', mergeCommit: { oid: OID }, isCrossRepository: false,
    headRefName: BRANCH, headRefOid: TIP, baseRefName: 'main', url: `https://github.com/${OWNER_REPO}/pull/5`,
    title: CANARY_TITLE, body: CANARY_BODY, ...over,
  };
  for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
  return JSON.stringify(doc);
}

/** The `gh api repos/<r>/git/ref/heads/<b>` answer: the branch tip is `sha`. */
function refDoc(sha) {
  return JSON.stringify({ ref: `refs/heads/${BRANCH}`, object: { sha, type: 'commit' } });
}
const GONE_ERR = `gh: Not Found (HTTP 404) ${BRANCH} CANARY\n`;

function repoDoc(over) {
  return JSON.stringify({ nameWithOwner: OWNER_REPO, defaultBranchRef: { name: 'main' }, ...over });
}

/** One run of `pr branch-delete --pr 5` against a stub; answers default to a clean MERGED PR. */
function run(label, answers, env, args) {
  const repo = newRepo(`bg-${label}`);
  const gh = stubGh(repo, label, {
    view: { out: viewDoc(), rc: 0 }, repo: { out: repoDoc(), rc: 0 }, ref1: { out: refDoc(TIP), rc: 0 }, del: { out: '', rc: 0 }, ...answers,
  });
  const r = cli(repo, args || ['pr', 'branch-delete', '--pr', '5'], { A1_GH_BIN: gh.bin, ...(env || {}) });
  return { r, gh };
}

function assertEnumsOnly(r) {
  for (const word of FORBIDDEN_IN_OUTPUT) {
    assert.ok(!r.out.includes(word), `stdout leaks ${word}`);
    assert.ok(!r.err.includes(word), `stderr leaks ${word}`);
  }
}

// ---- the counter cases of the spec: every one ends with zero delete calls -------------------------------------------------
// The canary words sit in every gh failure text: a mutant that echoes gh's stderr goes red on BG-OUTPUT-ENUMS / assertEnumsOnly.
const MULTILINE_ERR = `gh: HTTP 502 Bad Gateway\nline two of the error ${BRANCH}\nline three CANARY\n`;
const BR = (name) => ({ view: { out: viewDoc({ headRefName: name }), rc: 0 } });
const UNICODE_SLASH = `a${String.fromCharCode(0x2215)}b`; // U+2215 DIVISION SLASH, built at run time
const REFUSED_CASES = [
  ['OPEN', { view: { out: viewDoc({ state: 'OPEN', mergedAt: null, mergeCommit: null }), rc: 0 } }, EXIT_REFUSED],
  ['CLOSED', { view: { out: viewDoc({ state: 'CLOSED', mergedAt: null, mergeCommit: null }), rc: 0 } }, EXIT_REFUSED],
  ['NOMERGEDAT', { view: { out: viewDoc({ mergedAt: null }), rc: 0 } }, EXIT_REFUSED],
  ['EMPTYMERGEDAT', { view: { out: viewDoc({ mergedAt: '' }), rc: 0 } }, EXIT_REFUSED],
  ['NOMERGECOMMIT', { view: { out: viewDoc({ mergeCommit: null }), rc: 0 } }, EXIT_REFUSED],
  ['BADOID', { view: { out: viewDoc({ mergeCommit: { oid: 'abc123' } }), rc: 0 } }, EXIT_REFUSED],
  ['FORK', { view: { out: viewDoc({ isCrossRepository: true }), rc: 0 } }, EXIT_REFUSED],
  ['BASE', { view: { out: viewDoc({ headRefName: 'release', baseRefName: 'release' }), rc: 0 } }, EXIT_REFUSED],
  ['DEFAULT', { view: { out: viewDoc({ headRefName: 'develop' }), rc: 0 }, repo: { out: repoDoc({ defaultBranchRef: { name: 'develop' } }), rc: 0 } }, EXIT_REFUSED],
  ['GHFAIL-VIEW', { view: { err: MULTILINE_ERR, rc: 1 } }, EXIT_UNVERIFIABLE],
  ['GHEMPTY', { view: { out: '', rc: 0 } }, EXIT_UNVERIFIABLE],
  ['GHJSON', { view: { out: 'not json at all', rc: 0 } }, EXIT_UNVERIFIABLE],
  ['GHARRAY', { view: { out: '[]', rc: 0 } }, EXIT_UNVERIFIABLE],
  ['MISSINGFIELD', { view: { out: viewDoc({ isCrossRepository: undefined }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['MISSINGHEAD', { view: { out: viewDoc({ headRefName: undefined }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['WRONGTYPE', { view: { out: viewDoc({ isCrossRepository: 'false' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['STATEUNKNOWN', { view: { out: viewDoc({ state: 'WEIRD' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['REPOFAIL', { repo: { err: MULTILINE_ERR, rc: 1 } }, EXIT_UNVERIFIABLE],
  ['REPOJSON', { repo: { out: '{"nameWithOwner":"acme/widgets"}', rc: 0 } }, EXIT_UNVERIFIABLE],
  ['REPONAME', { repo: { out: repoDoc({ nameWithOwner: 'acme/wid gets' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['BRANCHDOTS', BR('a..b'), EXIT_UNVERIFIABLE],
  ['BRANCHDASH', BR('-x'), EXIT_UNVERIFIABLE],
  ['BRANCHSPACE', BR('a b'), EXIT_UNVERIFIABLE],
  ['BRANCHCOLON', BR(':x'), EXIT_UNVERIFIABLE],
  ['BRANCHPCT', BR('%2e'), EXIT_UNVERIFIABLE],
  ['BRANCHUNI', BR(UNICODE_SLASH), EXIT_UNVERIFIABLE],
  ['BRANCHLOCK', BR('a.lock'), EXIT_UNVERIFIABLE],
  ['BRANCHSLASHEND', BR('a/'), EXIT_UNVERIFIABLE],
  ['BRANCHDOTEND', BR('a.'), EXIT_UNVERIFIABLE],
  ['BRANCHDSLASH', BR('a//b'), EXIT_UNVERIFIABLE],
  ['BRANCHSLASHDOT', BR('a/.b'), EXIT_UNVERIFIABLE],
  ['WSMERGEDAT', { view: { out: viewDoc({ mergedAt: '   ' }), rc: 0 } }, EXIT_REFUSED],
  ['BADHEADOID', { view: { out: viewDoc({ headRefOid: 'abc' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['MISSINGHEADOID', { view: { out: viewDoc({ headRefOid: undefined }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['MISSINGURL', { view: { out: viewDoc({ url: undefined }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['URLMISMATCH', { view: { out: viewDoc({ url: 'https://github.com/other/widgets/pull/5' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  // the url names the same dotted repository, so only the dots-only check can refuse it (not the url comparison)
  ['REPODOTS', { view: { out: viewDoc({ url: 'https://github.com/../../pull/5' }), rc: 0 }, repo: { out: repoDoc({ nameWithOwner: '../..' }), rc: 0 } }, EXIT_UNVERIFIABLE],
  ['MOVED', { ref1: { out: refDoc(MOVED_TIP), rc: 0 } }, EXIT_REFUSED],
  ['REFFAIL', { ref1: { err: MULTILINE_ERR, rc: 1 } }, EXIT_UNVERIFIABLE],
  ['REFJSON', { ref1: { out: 'not json', rc: 0 } }, EXIT_UNVERIFIABLE],
  ['REFSHA', { ref1: { out: refDoc('xyz'), rc: 0 } }, EXIT_UNVERIFIABLE],
];

// The exact reason enum of every refusal: a layered check cannot hide behind the next one (a CLOSED PR must say not_merged, not merge_unproven).
const REASONS = {
  OPEN: 'not_merged', CLOSED: 'not_merged', NOMERGEDAT: 'merge_unproven', EMPTYMERGEDAT: 'merge_unproven', NOMERGECOMMIT: 'merge_unproven',
  BADOID: 'merge_unproven', FORK: 'fork', BASE: 'protected_branch', DEFAULT: 'protected_branch', 'GHFAIL-VIEW': 'gh_failed', GHEMPTY: 'gh_output_invalid',
  GHJSON: 'gh_output_invalid', GHARRAY: 'gh_output_invalid', MISSINGFIELD: 'gh_output_invalid', MISSINGHEAD: 'gh_output_invalid',
  WRONGTYPE: 'gh_output_invalid', STATEUNKNOWN: 'gh_output_invalid', REPOFAIL: 'gh_failed', REPOJSON: 'gh_output_invalid', REPONAME: 'repo_invalid',
  BRANCHDOTS: 'branch_name_invalid', BRANCHDASH: 'branch_name_invalid', BRANCHSPACE: 'branch_name_invalid',
  BRANCHCOLON: 'branch_name_invalid', BRANCHPCT: 'branch_name_invalid', BRANCHUNI: 'branch_name_invalid', BRANCHLOCK: 'branch_name_invalid',
  BRANCHSLASHEND: 'branch_name_invalid', BRANCHDOTEND: 'branch_name_invalid', BRANCHDSLASH: 'branch_name_invalid', BRANCHSLASHDOT: 'branch_name_invalid',
  WSMERGEDAT: 'merge_unproven', BADHEADOID: 'gh_output_invalid', MISSINGHEADOID: 'gh_output_invalid', MISSINGURL: 'gh_output_invalid',
  URLMISMATCH: 'repo_invalid', REPODOTS: 'repo_invalid', MOVED: 'branch_moved', REFFAIL: 'gh_failed', REFJSON: 'gh_output_invalid', REFSHA: 'gh_output_invalid',
};
const STATE_LABELS = { FORK: 'BG-FORK', BASE: 'BG-BASE', DEFAULT: 'BG-BASE-DEFAULT', 'GHFAIL-VIEW': 'BG-GHFAIL-VIEW', MOVED: 'BG-MOVED' };

for (const [name, answers, code] of REFUSED_CASES) {
  const { r, gh } = run(name, answers);
  t(`${STATE_LABELS[name] || `BG-STATE-${name}`} exit ${code}, reason ${REASONS[name]}, enums only`, () => {
    assert.strictEqual(r.code, code, `exit ${r.code}, stdout ${r.out.slice(0, 200)}`);
    const j = oneJsonLine(r.out);
    assert.strictEqual(j.ok, false);
    assert.strictEqual(j.reason, REASONS[name]);
    assert.ok(RESULT_ENUM.includes(j.result) && j.result !== 'deleted' && j.result !== 'already_gone', `result ${j.result}`);
    assertEnumsOnly(r);
  });
  t(`BG-NODELETE-${name} zero delete calls, after the command asked GitHub`, () => {
    assert.ok(gh.calls().length >= 1, 'the command never consulted gh (a vacuous zero)');
    assert.deepStrictEqual(gh.deleteCalls(), []);
  });
}

// ---- the one delete ------------------------------------------------------------------------------------------------------
{
  const { r, gh } = run('ok');
  t('BG-OK MERGED from this repo: exit 0, state enum and deleted', () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out} ${r.err}`);
    const j = oneJsonLine(r.out);
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.state, 'MERGED');
    assert.strictEqual(j.result, 'deleted');
  });
  t('BG-OK exactly one delete call, with the exact ref path', () => {
    assert.deepStrictEqual(gh.deleteCalls(), [`api -X DELETE repos/${OWNER_REPO}/git/refs/heads/${BRANCH}`]);
  });
  t('BG-OK the reads are pr view, repo view, the ref tip (GET), then the delete (in this order)', () => {
    const verbs = gh.calls().map((l) => l.split(' ').slice(0, 2).join(' ').replace(/ repos\/.*/, ' repos'));
    assert.deepStrictEqual(verbs, ['pr view', 'repo view', 'api repos', 'api -X']);
    assert.strictEqual(gh.calls()[2], `api repos/${OWNER_REPO}/git/ref/heads/${BRANCH}`);
  });
  t('BG-OK pr view asks for fields only, never PR text', () => {
    const view = gh.calls().find((l) => l.startsWith('pr view'));
    const fields = view.split('--json ')[1].split(' ')[0].split(',');
    for (const bad of ['title', 'body', 'labels', 'comments', 'reviews']) assert.ok(!fields.includes(bad), `asks for ${bad}`);
    assert.ok(fields.includes('state') && fields.includes('mergedAt') && fields.includes('isCrossRepository'));
  });
  t('BG-OUTPUT-ENUMS success: no branch, repo name or canary on stdout or stderr', () => {
    assert.strictEqual(r.code, EXIT_OK, 'the command did not run to its success path');
    assertEnumsOnly(r);
  });
}

// ---- already gone, and gh failures at the delete ---------------------------------------------------------------------------
{
  const { r, gh } = run('gone-pre', { ref1: { err: GONE_ERR, rc: 1 } });
  t('BG-GONE-PRE the tip read answers 404: already_gone, exit 0, zero delete calls', () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(oneJsonLine(r.out).result, 'already_gone');
    assert.deepStrictEqual(gh.deleteCalls(), []);
    assertEnumsOnly(r);
  });
}
{
  const { r, gh } = run('gone-still', { del: { err: GONE_ERR, rc: 1 } });
  t('BG-GONE-404-STILLTHERE a delete that answers 404 while the ref is still there is delete_failed, exit 2', () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(oneJsonLine(r.out).reason, 'delete_failed');
    assert.strictEqual(gh.deleteCalls().length, 1);
    assertEnumsOnly(r);
  });
  const reread = run('gone-reread-fail', { del: { err: GONE_ERR, rc: 1 }, ref2: { err: MULTILINE_ERR, rc: 1 } });
  t('BG-GONE-404-REREADFAIL a delete 404 whose confirming read fails otherwise is delete_failed, exit 2', () => {
    assert.strictEqual(reread.r.code, EXIT_UNVERIFIABLE);
    assert.strictEqual(oneJsonLine(reread.r.out).reason, 'delete_failed');
  });
}
for (const [name, err] of [['404', `gh: Not Found (HTTP 404) ${BRANCH} CANARY\n`], ['422', `gh: Reference does not exist (HTTP 422) ${BRANCH}\n`]]) {
  const { r, gh } = run(`gone-${name}`, { del: { err, rc: 1 }, ref2: { err: GONE_ERR, rc: 1 } });
  t(`BG-GONE-404-CONFIRM ${name}: a delete answer confirmed gone by the read is exit 0 already_gone, one delete call`, () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}`);
    const j = oneJsonLine(r.out);
    assert.strictEqual(j.result, 'already_gone');
    assert.strictEqual(j.state, 'MERGED');
    assert.strictEqual(gh.deleteCalls().length, 1);
    assertEnumsOnly(r);
  });
}
for (const [name, err] of [['500', `gh: Server Error (HTTP 500) ${BRANCH} CANARY\n`], ['multiline', MULTILINE_ERR], ['silent', '']]) {
  const { r, gh } = run(`delfail-${name}`, { del: { err, rc: 1 } });
  t(`BG-GHFAIL-DEL ${name}: a failed delete is exit 2, not already_gone`, () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}`);
    assert.strictEqual(oneJsonLine(r.out).ok, false);
    assert.strictEqual(gh.deleteCalls().length, 1);
    assertEnumsOnly(r);
  });
}

{
  // an answer above the 8 MiB cap makes spawnSync report an error (the same layer as a timeout or a binary that vanishes) after the call ran
  const { r, gh } = run('delfail-spawn', { del: { out: 'x'.repeat(9 * 1024 * 1024), rc: 0 } });
  t('BG-GHFAIL-DEL-SPAWN a delete call that errors in the spawn layer is delete_failed (outcome unknown), exit 2', () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(oneJsonLine(r.out).reason, 'delete_failed');
    assert.strictEqual(gh.deleteCalls().length, 1);
  });
}

// ---- usage ------------------------------------------------------------------------------------------------------------------
for (const [name, args] of [['MISSING', ['pr', 'branch-delete']], ['HOSTILE', ['pr', 'branch-delete', '--pr', '5;rm']], ['ZERO', ['pr', 'branch-delete', '--pr', '0']], ['EXTRA', ['pr', 'branch-delete', '--pr', '5', 'x']], ['DUP', ['pr', 'branch-delete', '--pr', '5', '--pr', '6']], ['DUPEQ', ['pr', 'branch-delete', '--pr=5', '--pr', '6']]]) {
  const { r, gh } = run(`usage-${name}`, {}, {}, args);
  t(`BG-USAGE-${name} exit 2 and no gh call at all`, () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}`);
    assert.deepStrictEqual(gh.calls(), []);
  });
}

// ---- the lint rule -----------------------------------------------------------------------------------------------------------
const BS = String.fromCharCode(92);
const MERGE = 'gh pr merge 5 --squash --match-head-commit abc';
const DEL = 'node a1-tools.cjs pr branch-delete --pr 5';
const RED_BLOCKS = {
  AND: `${MERGE} && ${DEL}`,
  OR: `${MERGE} || ${DEL}`,
  SEMI: `${MERGE}; ${DEL}`,
  PIPE: `${MERGE} | ${DEL}`,
  CONT: `${MERGE} ${BS}\n  && ${DEL}`,
  DELBRANCH: 'gh pr merge 5 --squash --delete-branch',
  DELBRANCH_CONT: `gh pr merge 5 --squash ${BS}\n  --delete-branch`,
  SHORTD: 'gh pr merge 5 -sd',
  PUSH: `${MERGE} && git -C repo push origin --delete feature/x`,
  BRANCHD: `${MERGE} && git branch -d feature/x`,
  BRANCHBIGD: `${MERGE}; git branch -D feature/x`,
  APIDELETE: `${MERGE} && gh api -X DELETE repos/o/r/git/refs/heads/x`,
  APIMETHOD: `${MERGE} && gh api --method DELETE repos/o/r/git/refs/heads/x`,
};
// Review round 1 (Reinhard MAJOR 2): the false negatives of the first version. Each fixture must be exactly one finding.
const RED_BLOCKS_2 = {
  SUBST: `RC="$(${MERGE})" && ${DEL}`,
  SUBST2: `OUT=$(${MERGE}); git branch -D feature/x`,
  BACKTICK: `X=\`${MERGE}\`; git push origin --delete feature/x`,
  SUBSHELL: `(${MERGE}; git push origin :feature/x)`,
  BRACES: `{ ${MERGE}; } && ${DEL}`,
  BASHC: `bash -c '${MERGE} && git branch -D feature/x'`,
  BASHC2: `sh -ec "${MERGE}; ${DEL}"`,
  EVAL: 'eval "gh pr merge 5 --squash --delete-branch"',
  QUOTEDFLAG: 'gh pr merge 5 --squash "--delete-branch"',
  REDIR: 'gh pr merge 5 -s 2>&1 -d',
  GHPATH: '/usr/bin/gh pr merge 5 --delete-branch',
  GHFLAGS: 'gh pr -R o/r merge 5 --delete-branch',
  GHFLAGS2: 'gh -R o/r pr merge 5 -d',
  ANYWHERE: 'gh pr merge 5 --squash $(echo --delete-branch)',
  PUSHPLUS: `${MERGE} && git push origin +:feature/x`,
  NEXTLINE: `${MERGE}\n${DEL}`,
  NEXTLINE_PUSH: `${MERGE}\ngit push origin --delete feature/x`,
  NEXTLINE_REFSPEC: `${MERGE}\ngit push origin :feature/x`,
  NEXTLINE_API: `${MERGE}\ngh api -X DELETE repos/o/r/git/refs/heads/x`,
  NEXTLINE_BRANCHD: `${MERGE}\ngit branch -D feature/x`,
};
for (const [name, block] of Object.entries(RED_BLOCKS_2)) {
  const { r, findings } = lintTree(name, [block]);
  t(`BG-LINT-${name} is branch_delete_chained, exactly one finding`, () => {
    assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.err.slice(0, 200)}`);
    assert.strictEqual(findings.length, 1, `findings ${JSON.stringify(findings)}`);
  });
}
for (const lang of ['sh', 'shell', 'zsh']) {
  const { r, findings } = lintTree(`fence-${lang}`, [RED_BLOCKS.AND], '', lang);
  t(`BG-LINT-SHFENCE ${lang} fences are scanned like bash`, () => {
    assert.strictEqual(r.code, 1);
    assert.strictEqual(findings.length, 1);
  });
}
{
  const { findings } = lintTree('fence-text', [RED_BLOCKS.AND], '', 'text');
  t('BG-LINT-SHFENCE-OTHER a ```text fence is not shell and is not scanned', () => assert.deepStrictEqual(findings, []));
}

const GREEN_BLOCKS = {
  SUBST_ALONE: [`RC="$(${MERGE})"`],
  BASHC_ALONE: [`bash -c '${MERGE}'`, 'bash -c "echo hi"'],
  NEXTLINE_OK: [`${MERGE}\ngh pr view 5 --json state,mergedAt\ngit log -d`],
  SUBSHELL_ALONE: [`(cd repo && ${MERGE})`],
  DELFLAG_OTHERCMD: ['curl -d x https://example.invalid && gh pr view 5'],
  REDIR_OK: ['gh pr merge 5 -s 2>&1 | tee log'],
  MERGEALONE: [MERGE],
  DELALONE: [DEL],
  TWOBLOCKS: [MERGE, DEL],
  PUSHALONE: ['git -C repo push origin --delete feature/x'],
  QUOTED: [`echo "note: ${MERGE}; ${DEL}"`],
  COMMENT: [`# ${MERGE} && ${DEL}`],
  MATCHHEAD: ['gh pr merge 5 --squash --match-head-commit dddd'],
};

function fence(block, lang) { return `\`\`\`${lang || 'bash'}\n${block}\n\`\`\`\n`; }

/** A throwaway skills tree with one workflow file holding the given blocks; returns the parsed `workflow lint` result. */
function lintTree(label, blocks, prose, lang) {
  const repo = newRepo(`lint-${label}`);
  const root = path.join(path.dirname(repo), 'tree');
  const dir = path.join(root, 'skills', 'a1-fake', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '01-x.md'), `# Step\n${prose || ''}\n${blocks.map((b) => fence(b, lang)).join('\n')}`);
  const r = cli(repo, ['workflow', 'lint', '--root', root]);
  let parsed = null;
  try { parsed = JSON.parse(r.out); } catch (_e) { parsed = null; }
  return { r, parsed, findings: parsed ? parsed.findings.filter((f) => f.rule === 'branch_delete_chained') : [] };
}

for (const [name, block] of Object.entries(RED_BLOCKS)) {
  const { r, findings } = lintTree(name, [block]);
  t(`BG-LINT-${name} is branch_delete_chained, exit 1`, () => {
    assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.err.slice(0, 200)}`);
    assert.strictEqual(findings.length, 1, `findings ${JSON.stringify(findings)}`);
    assert.ok(r.err.includes('branch_delete_chained'), 'stderr names the rule');
  });
}
for (const [name, blocks] of Object.entries(GREEN_BLOCKS)) {
  const { r, parsed, findings } = lintTree(`green-${name}`, blocks);
  t(`BG-LINT-GREEN-${name} stays green`, () => {
    assert.ok(parsed, `no JSON: ${r.out.slice(0, 100)} ${r.err.slice(0, 200)}`);
    assert.deepStrictEqual(findings, []);
    assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.err.slice(0, 200)}`);
  });
}
{
  const { r, findings } = lintTree('prose', [], `Never write ${MERGE} && ${DEL} in one line.`);
  t('BG-LINT-GREEN-PROSE a chained example in prose (outside a fence) is not scanned', () => {
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(findings, []);
  });
}
{
  const marked = `${RED_BLOCKS.AND} # lint-allow: forbidden-example`;
  const { r, findings } = lintTree('allow', [marked]);
  t('BG-LINT-ALLOW the forbidden-example marker on the line clears the finding', () => {
    assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.err.slice(0, 200)}`);
    assert.deepStrictEqual(findings, []);
  });
  const other = lintTree('allow-other', [`# lint-allow: forbidden-example\n${RED_BLOCKS.AND}`]);
  t('BG-LINT-ALLOW-OTHERLINE a marker on another line of the block does not clear it', () => {
    assert.strictEqual(other.findings.length, 1);
  });
}
{
  const real = cli(newRepo('lint-real'), ['workflow', 'lint', '--root', ROOT]);
  t('BG-LINT-GREEN-CURRENT the rule is green over the real skills tree', () => {
    const j = JSON.parse(real.out);
    assert.strictEqual(real.code, 0, `exit ${real.code}: ${real.err.slice(0, 300)}`);
    assert.deepStrictEqual(j.findings, []);
    assert.ok(j.scanned > 0, 'the scan read no file');
    assert.ok(j.branch_delete_checked > 0, `rule checked ${j.branch_delete_checked} files`);
  });
}

// ---- intent child ------------------------------------------------------------------------------------------------------------
{
  const { r, gh } = run('intent', {}, { A1_INTENT_CHILD: '1' });
  t('BG-INTENT-77 an intent child is refused with exit 77 and no gh call', () => {
    assert.strictEqual(r.code, EXIT_INTENT_CHILD, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.deepStrictEqual(gh.calls(), []);
  });
  t('BG-INTENT-77 the intent allowlist holds no entry for the command', () => {
    const src = fs.readFileSync(path.join(ROOT, '_shared', 'lib', 'intent-sandbox.cjs'), 'utf8');
    assert.ok(!/branch-delete/.test(src), 'intent-sandbox.cjs names branch-delete');
  });
}

summary('a1-merge-lane guard');
