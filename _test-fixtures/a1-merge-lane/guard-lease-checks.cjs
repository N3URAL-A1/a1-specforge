'use strict';
// Wave 12 of spec 059 (merge-queue relief), FR-026 and FR-032: the one delete path for remote branches, `pr branch-delete` with the lease.
//   BL-LEASE-ARGV   the one delete call is `git push --force-with-lease=refs/heads/<b>:<headRefOid> origin --delete refs/heads/<b>` from --project
//   BL-RACE         real git against a LOCAL bare remote: the branch moves after the tip read, the lease refuses the delete, the new commit stays
//   BL-GONE         a branch that is gone is already_gone (exit 0), judged by a second tip read, never by git's text
//   BL-PUSHURL      a push URL of origin that is not the repository of the PR url is repo_invalid (exit 2) with 0 push calls
//   BL-FAIL         a failed push with the tip unchanged is delete_failed (exit 2), whatever git says; a failed tip read is delete_failed
//   BL-NOAPI        0 `gh api -X DELETE` calls on every path
//   BL-SKILL-*      the skill texts: 05-merge.md close-out (CLOSE), 03-exit.md Step 4.5 (EXIT), no raw delete in skills/ or _shared/*.md (NORAW),
//                   the Remote-branch gate of a1-new-feature (STAGE)
// The git cases drive the real CLI facade. The shim cases put a recording `git` in front of PATH (it answers `remote get-url --push --all` and `push`, in lane-lib.cjs,
// everything else is the real git); BL-RACE uses no git stub at all, only a gh stub that reads the tip from the real bare remote.
// The O1 default is built (a skill only reports an unmerged remote branch and leaves it): ASSUMPTION, awaiting the owner.

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { ROOT, newRepo, git, cli, stubGh, gitShim, REAL_GIT, t, summary, oneJsonLine, assert } = require('./lane-lib.cjs');

const BRANCH = 'feature/lease-x';
const OWNER_REPO = 'acme/widgets';
const GOOD_URL = `https://github.com/${OWNER_REPO}.git`;
const TIP = 'c'.repeat(40);
const OTHER_TIP = 'd'.repeat(40);
const MERGE_OID = 'a'.repeat(40);
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_UNVERIFIABLE = 2;
const ALLOW_MARK = 'lint-allow: forbidden-example';
const GONE_ERR = 'gh: Not Found (HTTP 404)\n';
const LEASE_ARGV = ['push', `--force-with-lease=refs/heads/${BRANCH}:${TIP}`, 'origin', '--delete', `refs/heads/${BRANCH}`];

const viewDoc = (over) => JSON.stringify({
  state: 'MERGED', mergedAt: '2026-12-20T10:00:00Z', mergeCommit: { oid: MERGE_OID }, isCrossRepository: false,
  headRefName: BRANCH, headRefOid: TIP, baseRefName: 'main', url: `https://github.com/${OWNER_REPO}/pull/5`, ...over,
});
const refDoc = (sha) => JSON.stringify({ ref: `refs/heads/${BRANCH}`, object: { sha, type: 'commit' } });
const repoDoc = () => JSON.stringify({ nameWithOwner: OWNER_REPO, defaultBranchRef: { name: 'main' } });

/** One `pr branch-delete --pr 5` against a stub gh and the git shim; o = { gh, url (string or lines), urlRc, pushRc, pushErr, pushBig, project }; a push that exits 0 gets a second tip read that answers 404. */
function run(label, o) {
  const opt = o || {};
  const pushOk = (opt.pushRc || 0) === 0 && !opt.pushBig;
  const repo = newRepo(`bl-${label}`);
  const gh = stubGh(repo, label, { view: { out: viewDoc(), rc: 0 }, repo: { out: repoDoc(), rc: 0 }, ref1: { out: refDoc(TIP), rc: 0 }, ...(pushOk ? { ref2: { err: GONE_ERR, rc: 1 } } : {}), ...(opt.gh || {}) });
  const sh = gitShim(repo, label, { url: GOOD_URL, ...opt });
  const project = opt.project ? newRepo(`bl-${label}-p`) : null;
  const args = ['pr', 'branch-delete', '--pr', '5', ...(project ? ['--project', project] : [])];
  const r = cli(repo, args, { A1_GH_BIN: gh.bin, PATH: sh.envPath, ...(opt.localOk ? { A1_BRANCH_DELETE_LOCAL_OK: '1' } : {}) });
  return { r, gh, sh, project };
}

function enumsOnly(r) {
  for (const word of [BRANCH, 'lease-x', 'acme', 'widgets']) {
    assert.ok(!r.out.includes(word) && !r.err.includes(word), `output leaks ${word}`);
  }
}

// ---- BL-LEASE-ARGV, BL-NOAPI: the clean delete ---------------------------------------------------------------------------------
{
  const { r, gh, sh, project } = run('argv', { project: true });
  t('BL-LEASE-ARGV exit 0 deleted, one stdout line of enums', () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out} ${r.err}`);
    const j = oneJsonLine(r.out);
    assert.strictEqual(j.result, 'deleted');
    assert.strictEqual(j.state, 'MERGED');
    enumsOnly(r);
  });
  t('BL-LEASE-ARGV exactly one push, with the exact argv array (lease on the merged head, delete of the full ref)', () => {
    assert.deepStrictEqual(sh.pushes(), [LEASE_ARGV]);
  });
  t('BL-LEASE-ARGV the push URL read comes first and the push runs from --project', () => {
    const verbs = sh.calls().map((c) => c.slice(0, 2).join(' '));
    assert.deepStrictEqual(verbs, ['remote get-url', 'push --force-with-lease=refs/heads/' + BRANCH + ':' + TIP]);
    assert.deepStrictEqual(sh.calls()[0], ['remote', 'get-url', '--push', '--all', 'origin']);
    assert.strictEqual(sh.pwds().length, 1, 'no push was recorded (a vacuous check)');
    for (const cwd of sh.pwds()) assert.strictEqual(cwd, fs.realpathSync(project), `git ran in ${cwd}`);
  });
  t('BL-LEASE-ARGV pr view asks for fields only, never PR text', () => {
    const fields = gh.calls().find((l) => l.startsWith('pr view')).split('--json ')[1].split(' ')[0].split(',');
    for (const bad of ['title', 'body', 'labels', 'comments', 'reviews']) assert.ok(!fields.includes(bad), `asks for ${bad}`);
    assert.ok(fields.includes('headRefOid'));
  });
  t('BL-NOAPI the reads are pr view, repo view, the tip read and the post-push tip read; 0 gh api -X DELETE calls', () => {
    assert.deepStrictEqual(gh.calls().map((l) => l.split(' ').slice(0, 2).join(' ').replace(/ repos\/.*/, ' repos')), ['pr view', 'repo view', 'api repos', 'api repos']);
    assert.deepStrictEqual(gh.deleteCalls(), []);
  });
}

// ---- BL-GONE: judged by the second tip read ------------------------------------------------------------------------------------
for (const [name, err] of [['text', 'error: unable to delete: remote ref does not exist\n'], ['silent', ''], ['other-text', 'fatal: something else entirely\n']]) {
  const { r, gh, sh } = run(`gone-${name}`, { pushRc: 1, pushErr: err, gh: { ref2: { err: GONE_ERR, rc: 1 } } });
  t(`BL-GONE ${name}: the push failed and the second tip read answers 404: exit 0 already_gone, one push`, () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(oneJsonLine(r.out).result, 'already_gone');
    assert.strictEqual(sh.pushes().length, 1);
    assert.deepStrictEqual(gh.deleteCalls(), []);
    enumsOnly(r);
  });
}

// ---- BL-FAIL: a failure is never read as gone ----------------------------------------------------------------------------------
const MULTI = `error: failed to push some refs\nline two ${BRANCH}\nstale info\n`;
for (const [name, err] of [['multiline', MULTI], ['silent', undefined], ['gone-text', 'error: unable to delete: remote ref does not exist\n']]) {
  const { r, gh, sh } = run(`fail-${name}`, { pushRc: 1, pushErr: err });
  t(`BL-FAIL ${name}: a failed push with the tip unchanged is delete_failed, exit 2, one push, no gh delete`, () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}: ${r.out}`);
    const j = oneJsonLine(r.out);
    assert.strictEqual(j.reason, 'delete_failed');
    assert.strictEqual(sh.pushes().length, 1);
    assert.deepStrictEqual(gh.deleteCalls(), []);
    enumsOnly(r);
  });
}
{
  const { r } = run('fail-reread', { pushRc: 1, pushErr: MULTI, gh: { ref2: { err: `gh: HTTP 500\n${BRANCH}\n`, rc: 1 } } });
  t('BL-FAIL the second tip read fails: delete_failed (outcome unknown), exit 2', () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE);
    assert.strictEqual(oneJsonLine(r.out).reason, 'delete_failed');
  });
  const moved = run('fail-moved-shim', { pushRc: 1, pushErr: MULTI, gh: { ref2: { out: refDoc(OTHER_TIP), rc: 0 } } });
  t('BL-FAIL a failed push whose second tip read shows another oid is branch_moved, exit 1', () => {
    assert.strictEqual(moved.r.code, EXIT_REFUSED);
    assert.strictEqual(oneJsonLine(moved.r.out).reason, 'branch_moved');
  });
}

// ---- BL-POSTPUSH: a push that exited 0 is checked against GitHub once more -------------------------------------------------------
{
  const still = run('post-still', { gh: { ref2: { out: refDoc(TIP), rc: 0 } } });
  t('BL-POSTPUSH the push exits 0 but GitHub still shows the merged head: delete_failed, exit 2, one push', () => {
    assert.strictEqual(still.r.code, EXIT_UNVERIFIABLE, `exit ${still.r.code}: ${still.r.out}`);
    assert.strictEqual(oneJsonLine(still.r.out).reason, 'delete_failed');
    assert.strictEqual(still.sh.pushes().length, 1);
    assert.strictEqual(still.gh.calls().filter((l) => l.startsWith('api repos')).length, 2, 'the tip was not read after the push');
  });
  const moved = run('post-moved', { gh: { ref2: { out: refDoc(OTHER_TIP), rc: 0 } } });
  t('BL-POSTPUSH the push exits 0 and the branch shows another oid afterwards: deleted, exit 0', () => {
    assert.strictEqual(moved.r.code, EXIT_OK);
    assert.strictEqual(oneJsonLine(moved.r.out).result, 'deleted');
  });
  const unread = run('post-unread', { gh: { ref2: { err: `gh: HTTP 500\n${BRANCH}\n`, rc: 1 } } });
  t('BL-POSTPUSH the push exits 0 but the last tip read fails: delete_failed (outcome unknown), exit 2', () => {
    assert.strictEqual(unread.r.code, EXIT_UNVERIFIABLE);
    assert.strictEqual(oneJsonLine(unread.r.out).reason, 'delete_failed');
  });
  const ok = run('post-ok');
  t('BL-POSTPUSH the push exits 0 and the last tip read answers 404: deleted, exit 0', () => {
    assert.strictEqual(ok.r.code, EXIT_OK);
    assert.strictEqual(oneJsonLine(ok.r.out).result, 'deleted');
  });
  // a push that writes more than the output limit (the spawn layer reports an error although git may have run): outcome judged by the tip read
  const big = run('post-big', { pushBig: true, gh: { ref2: { out: refDoc(TIP), rc: 0 } } });
  t('BL-FAIL-SPAWN a push that overruns the output limit with the tip unchanged: delete_failed, exit 2, no gh delete', () => {
    assert.strictEqual(big.r.code, EXIT_UNVERIFIABLE, `exit ${big.r.code}: ${big.r.out}`);
    assert.strictEqual(oneJsonLine(big.r.out).reason, 'delete_failed');
    assert.strictEqual(big.sh.pushes().length, 1);
    assert.deepStrictEqual(big.gh.deleteCalls(), []);
  });
}

// ---- BL-PUSHURL ----------------------------------------------------------------------------------------------------------------
const BAD_URLS = {
  OWNER: 'https://github.com/other/widgets.git', REPO: 'https://github.com/acme/other.git', SCP: 'git@github.com:evil/widgets.git',
  HOST: 'https://evil.example/acme/widgets.git', EMPTY: '', GARBAGE: 'not a url', ONESEG: '/widgets.git',
  THREESEG: 'https://github.com/acme/widgets/extra.git', FORKHOST: 'ssh://git@evil.example:22/acme/widgets',
  SCPSLASH: 'git@evil.example:/acme/widgets.git', FILEURL: 'file:///x/acme/widgets', RELATIVE: '../x/acme/widgets',
  LOCALPATH: '/srv/mirror/acme/widgets.git', // a plain local path passes only under A1_BRANCH_DELETE_LOCAL_OK=1 (BL-PUSHURL-LOCAL)
  MULTI_GOOD_FIRST: [GOOD_URL, 'https://github.com/evil/widgets.git'], MULTI_GOOD_LAST: ['https://github.com/evil/widgets.git', GOOD_URL],
  MULTI_TWICE: [GOOD_URL, GOOD_URL],
  FILEHOST: 'file://github.com/acme/widgets', SCPUSER: 'evil.example:x@github.com:acme/widgets', FOOSCHEME: 'foo://github.com/acme/widgets', HTTP: 'http://github.com/acme/widgets',
  HASH: 'https://evil.example#@github.com/acme/widgets', DOTDOT: 'https://github.com/acme/../widgets', QUERY: 'https://github.com/acme/widgets?x@',
};
for (const [name, url] of Object.entries(BAD_URLS)) {
  const { r, gh, sh } = run(`url-${name}`, { url });
  t(`BL-PUSHURL ${name}: repo_invalid, exit 2, 0 push calls, 0 gh delete calls`, () => {
    assert.strictEqual(r.code, EXIT_UNVERIFIABLE, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(oneJsonLine(r.out).reason, 'repo_invalid');
    assert.deepStrictEqual(sh.pushes(), []);
    assert.deepStrictEqual(gh.deleteCalls(), []);
    enumsOnly(r);
  });
}
{
  const { r, sh } = run('url-getfail', { urlRc: 1 });
  t('BL-PUSHURL a failing `remote get-url` is repo_invalid, 0 push calls', () => {
    assert.strictEqual(oneJsonLine(r.out).reason, 'repo_invalid');
    assert.deepStrictEqual(sh.pushes(), []);
  });
}
{
  const { r, sh } = run('url-local-ok', { url: '/srv/mirror/acme/widgets.git', localOk: true });
  t('BL-PUSHURL-LOCAL under A1_BRANCH_DELETE_LOCAL_OK=1 an absolute local path with the right two segments passes, one push', () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(sh.pushes().length, 1);
  });
  for (const [name, url] of [['relative', '../x/acme/widgets'], ['file', 'file:///x/acme/widgets'], ['wrong-slug', '/srv/mirror/other/widgets.git']]) {
    const bad = run(`url-local-bad-${name}`, { url, localOk: true });
    t(`BL-PUSHURL-LOCAL ${name}: refused even under the local switch, 0 push calls`, () => {
      assert.strictEqual(oneJsonLine(bad.r.out).reason, 'repo_invalid');
      assert.deepStrictEqual(bad.sh.pushes(), []);
    });
  }
}
for (const [name, url] of [['https', GOOD_URL], ['scp', 'git@github.com:acme/widgets.git'], ['scp-slash', 'git@github.com:/acme/widgets.git'], ['ssh-case', 'ssh://git@github.com/Acme/Widgets'], ['userinfo', 'https://u:tok@github.com/acme/widgets.git/']]) {
  const { r, sh } = run(`url-ok-${name}`, { url });
  t(`BL-PUSHURL-OK ${name}: the push URL of the PR repository passes, one push`, () => {
    assert.strictEqual(r.code, EXIT_OK, `exit ${r.code}: ${r.out}`);
    assert.strictEqual(sh.pushes().length, 1);
  });
}

// ---- BL-RACE: real git, a local bare remote, nothing else is stubbed but gh ----------------------------------------------------
const REAL_GH = [
  '#!/bin/bash',
  'd="$(cd "$(dirname "$0")" && pwd)"',
  'printf \'%s\\n\' "$*" >> "$d/calls.log"',
  'case "$1:$2" in',
  '  pr:view) cat "$d/view.json"; exit 0 ;;',
  '  repo:view) cat "$d/repo.json"; exit 0 ;;',
  '  api:-X) echo "gh api DELETE reached" >&2; exit 97 ;;',
  '  api:*)',
  '    oid="$(git --git-dir="$(cat "$d/bare")" rev-parse --verify -q "refs/heads/$(cat "$d/branch")")" || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }',
  '    printf \'{"object":{"sha":"%s","type":"commit"}}\\n\' "$oid"',
  '    n="$(grep -c "^api repos" "$d/calls.log")"',
  '    if [ "$n" -eq 1 ] && [ -x "$d/hook" ]; then "$d/hook" >/dev/null 2>&1; fi',
  '    exit 0 ;;',
  'esac',
  'echo "unexpected gh call: $*" >&2',
  'exit 97',
  '',
].join('\n');

/** A work repo whose origin is a bare repo at <scratch>/remotes/acme/widgets.git, the feature branch pushed; `hook` runs right after the first tip read. */
function realRemote(label, hookKind) {
  const repo = newRepo(`bl-${label}`);
  const scratch = path.dirname(repo);
  const bare = path.join(scratch, 'remotes', 'acme', 'widgets.git');
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  assert.strictEqual(git(repo, ['init', '--bare', '-q', bare]).code, 0);
  git(repo, ['remote', 'add', 'origin', bare]);
  git(repo, ['checkout', '-q', '-b', BRANCH]);
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'feature']);
  assert.strictEqual(git(repo, ['push', '-q', 'origin', BRANCH]).code, 0);
  const oid = git(repo, ['rev-parse', 'HEAD']).out.trim();
  const dir = path.join(scratch, 'gh-real');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'gh'), REAL_GH, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'view.json'), viewDoc({ headRefOid: oid }));
  fs.writeFileSync(path.join(dir, 'repo.json'), repoDoc());
  fs.writeFileSync(path.join(dir, 'bare'), bare);
  fs.writeFileSync(path.join(dir, 'branch'), BRANCH);
  const id = '-c user.name=fx -c user.email=fx@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null';
  const hooks = {
    move: `${REAL_GIT} -C "${repo}" ${id} commit -q --allow-empty -m moved && ${REAL_GIT} -C "${repo}" push -q origin ${BRANCH}`,
    gone: `${REAL_GIT} --git-dir="${bare}" update-ref -d refs/heads/${BRANCH}`,
  };
  if (hookKind) fs.writeFileSync(path.join(dir, 'hook'), `#!/bin/bash\n${hooks[hookKind]}\n`, { mode: 0o755 });
  const r = cli(repo, ['pr', 'branch-delete', '--pr', '5'], { A1_GH_BIN: path.join(dir, 'gh'), A1_BRANCH_DELETE_LOCAL_OK: '1' });
  const tipOf = () => cp.spawnSync(REAL_GIT, ['--git-dir', bare, 'rev-parse', '--verify', '-q', `refs/heads/${BRANCH}`], { encoding: 'utf8' });
  return { r, oid, bare, tipOf, calls: () => fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter((l) => l !== '') };
}

{
  const x = realRemote('race-clean');
  t('BL-RACE baseline (no race): the real lease push deletes the branch from the bare remote, exit 0', () => {
    assert.strictEqual(x.r.code, EXIT_OK, `exit ${x.r.code}: ${x.r.out} ${x.r.err}`);
    assert.strictEqual(oneJsonLine(x.r.out).result, 'deleted');
    assert.notStrictEqual(x.tipOf().status, 0, 'the branch is still on the remote');
    assert.ok(!x.calls().some((l) => /DELETE/.test(l)), 'a gh api DELETE call was made');
    assert.strictEqual(x.calls().filter((l) => l.startsWith('api repos')).length, 2, 'the tip is read before and after the real push (the second read answers 404 from the real remote)');
  });
}
{
  const x = realRemote('race-moved', 'move');
  t('BL-RACE the branch moves after the tip read: exit 1 branch_moved, the branch stays at the new commit', () => {
    assert.strictEqual(x.r.code, EXIT_REFUSED, `exit ${x.r.code}: ${x.r.out} ${x.r.err}`);
    assert.strictEqual(oneJsonLine(x.r.out).reason, 'branch_moved');
    const tip = x.tipOf();
    assert.strictEqual(tip.status, 0, 'the branch was deleted although it moved');
    assert.notStrictEqual(tip.stdout.trim(), x.oid, 'the branch did not move');
    assert.strictEqual(cp.spawnSync(REAL_GIT, ['--git-dir', x.bare, 'cat-file', '-e', tip.stdout.trim()]).status, 0, 'the new commit is gone');
  });
}
{
  const x = realRemote('race-gone', 'gone');
  t('BL-RACE the branch disappears after the tip read: exit 0 already_gone (real git refused the push, the second read says 404)', () => {
    assert.strictEqual(x.r.code, EXIT_OK, `exit ${x.r.code}: ${x.r.out} ${x.r.err}`);
    assert.strictEqual(oneJsonLine(x.r.out).result, 'already_gone');
  });
}

// ---- the skill texts -----------------------------------------------------------------------------------------------------------
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const MERGE_MD = 'skills/a1-pr-review/workflows/05-merge.md';
const EXIT_MD = 'skills/a1-worktree/workflows/03-exit.md';
const NEWFEAT_MD = 'skills/a1-new-feature/SKILL.md';
const fences = (text) => [...text.matchAll(/^```bash\n([\s\S]*?)^```/gm)].map((m) => m[1]);
const section = (text, from, to) => { const a = text.indexOf(from); const b = text.indexOf(to, a + 1); return a < 0 || b < 0 ? '' : text.slice(a, b); };

t('BL-SKILL-CLOSE the feature close block calls the helper once, between --check-only and the close, with its own exit mapping', () => {
  const text = read(MERGE_MD);
  const blocks = fences(text).filter((b) => /feature close --by/.test(b));
  assert.strictEqual(blocks.length, 1);
  const b = blocks[0];
  assert.strictEqual(b.split('pr branch-delete --pr <n> --project "<repo_root>"').length - 1, 1, 'the helper call is not there exactly once');
  assert.ok(b.indexOf('feature close --check-only') < b.indexOf('pr branch-delete') && b.indexOf('pr branch-delete') < b.indexOf('feature close --by'), 'order');
  assert.ok(b.includes(`1:*'"reason":"fork"'*`) && b.includes(`1:*'"reason":"branch_moved"'*`), 'fork and branch_moved are not mapped to a WARN');
  assert.ok(/\*\) echo "STOP: pr branch-delete exit=\$RC[^\n]*exit "\$RC" ;;/.test(b), 'every other exit does not stop the run');
  assert.ok(!/gh pr view|ls-remote|push|check-ref-format/.test(b), 'the block still reads the PR or pushes by itself');
  assert.ok(/^BD="\$\(cd "<repo_root>" && node [^\n]*pr branch-delete [^\n]*\)"; RC=\$\?$/m.test(b) && !/gh pr merge[^\n]*branch-delete/.test(b), 'the helper call is not a step of its own');
  const after = text.slice(text.indexOf('The block first runs'));
  assert.ok(/pr branch-delete/.test(after.split('\n4. ')[0]), 'the paragraph below the block does not name the helper');
  assert.ok(/\n4\. [^\n]*\n?[^\n]*pr branch-delete/.test(after), 'item 4 does not name the helper');
});

t('BL-SKILL-EXIT Step 4.5 is one helper call with --project <project_root>; no ls-remote, no push, binding sentence and exit 77 kept', () => {
  const text = read(EXIT_MD);
  const step = section(text, '## Step 4.5', '## Step 5');
  const blocks = fences(step);
  assert.deepStrictEqual(blocks.map((b) => b.trim()), ['node <repo>/_shared/a1-tools.cjs pr branch-delete --pr <n> --project <project_root>']);
  assert.ok(!/ls-remote|push|--delete/.test(step), 'Step 4.5 still names a raw git call');
  assert.ok(step.includes('`<project_root>` here is the `repo_root` of this registry entry') && step.includes('never the current directory'), 'binding sentence');
  assert.ok(/Exit 77: an intent child/.test(step), 'exit 77');
  assert.ok(/- Exit 2, `delete_failed`: the outcome is unknown[^\n]*[Ll]ook at the remote before a retry/.test(step), 'delete_failed has no bullet of its own');
  assert.ok(/No question comes first at all/.test(step) && /no question comes first at all/.test(read('skills/a1-worktree/SKILL.md')), 'the one confirmation rule is not stated in both files');
  const step5 = section(text, '## Step 5', '## Hard rules');
  assert.ok(/left on the remote \(fork, branch_moved, no merged PR\)/.test(step5) && !/declined/.test(step5), 'step 5 wording');
  assert.ok(/Never delete a remote branch by a raw git[^\n]*\n?[^\n]*without a merged PR/.test(section(text, '## Hard rules', '## Retro')), 'the hard rule does not name the helper path');
  assert.ok(/pr branch-delete/.test(section(text, '## Hard rules', '## Retro')), 'the hard rule does not name pr branch-delete');
  assert.ok(/pr branch-delete/.test(section(read('skills/a1-worktree/SKILL.md'), '## Origin cleanup', '## Agent integration')), 'the a1-worktree section does not name the helper');
});

/** Logical lines of a text: a line that ends in a backslash is joined with the next one (the first line number is kept). */
function logicalLines(text) {
  const out = [];
  let buf = '';
  let start = 1;
  text.split('\n').forEach((line, i) => {
    if (buf === '') start = i + 1;
    if (line.endsWith('\\')) { buf += `${line.slice(0, -1)} `; return; }
    out.push([start, buf + line]);
    buf = '';
  });
  if (buf !== '') out.push([start, buf]);
  return out;
}

/** Lines that delete a remote branch by hand: a `git push` with --delete, -d, a `:ref` refspec or `+:ref` (a quote may precede it), or `gh api` with DELETE. Marked examples pass. */
function rawDeleteHits(text) {
  const hits = [];
  for (const [no, line] of logicalLines(text)) {
    if (line.includes(ALLOW_MARK)) continue;
    const push = /\bpush\b[^\n]*(\s["']?--delete\b|\s-d\b|\s["']?\+?:[A-Za-z0-9_<])/.test(line);
    const api = /\bgh\s+api\b[^\n]*(-X|--method)[ =]*DELETE/i.test(line) || /\bgh\s+api\b[^\n]*\bDELETE\b/i.test(line);
    if (push || api) hits.push(no);
  }
  return hits;
}
function listFiles(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') listFiles(p, out); } else if (e.isFile()) out.push(p);
  }
  return out;
}

t('BL-SKILL-NORAW no raw remote delete in skills/ or _shared/*.md (a marked forbidden example is allowed)', () => {
  const files = [...listFiles(path.join(ROOT, 'skills'), []), ...fs.readdirSync(path.join(ROOT, '_shared')).filter((f) => f.endsWith('.md')).map((f) => path.join(ROOT, '_shared', f))];
  assert.ok(files.length > 50, `the scan found ${files.length} files`);
  const bad = [];
  for (const f of files) {
    if (!/\.(md|json|sh|cjs|txt|ya?ml)$/.test(f)) continue;
    const hits = rawDeleteHits(fs.readFileSync(f, 'utf8'));
    if (hits.length > 0) bad.push(`${path.relative(ROOT, f)}:${hits.join(',')}`);
  }
  assert.deepStrictEqual(bad, []);
});
t('BL-SKILL-NORAW the scanner itself: five raw forms hit, a marked example and the helper call do not', () => {
  for (const line of ['git -C x push origin --delete feature/a', 'git push origin :feature/a', 'git push origin +:feature/a', 'gh api -X DELETE repos/o/r/git/refs/heads/a', 'git push -d origin a', 'git push origin ":feature/a"', "git push origin '+:feature/a'", 'git push origin "--delete" a']) {
    assert.deepStrictEqual(rawDeleteHits(line), [1], line);
  }
  assert.deepStrictEqual(rawDeleteHits('git push origin \\\n  --delete a'), [1], 'a backslash continuation');
  assert.deepStrictEqual(rawDeleteHits('ok\ngit push origin \\\n  :a'), [2]);
  assert.deepStrictEqual(rawDeleteHits(`git push origin --delete a # ${ALLOW_MARK}`), []);
  assert.deepStrictEqual(rawDeleteHits('node a1-tools.cjs pr branch-delete --pr 5\ngit push origin main'), []);
});

t('BL-SKILL-STAGE the Remote-branch gate reads only ls-remote, has no raw push, names the helper and the exit cancelled plus code-scope release', () => {
  const gate = section(read(NEWFEAT_MD), '**Remote-branch gate', 'After the merge, `feature close --by');
  assert.ok(gate.length > 200, 'gate section not found');
  assert.deepStrictEqual(fences(gate).map((b) => b.trim()), ['git -C <project_root> ls-remote --heads origin <feature-branch>']);
  assert.ok(!/push|--delete|confirmed/.test(gate), 'the gate still holds a raw push or the confirmed-push clause');
  assert.ok(/Empty output permits the transition/.test(gate) && gate.includes('pr branch-delete --pr <n> --project <project_root>'), 'permit rule or helper');
  assert.ok(gate.includes('spec update-status <spec-path> cancelled') && gate.includes('code-scope release --by <spec-id>'), 'the exit cancelled plus code-scope release is not named');
  assert.ok(/new PR/.test(gate) && /by hand/.test(gate), 'the way out for new commits is not named');
  assert.ok(/merged without a PR/.test(gate) && /commits after the merge/.test(gate) && /`ls-remote` is empty/.test(gate), 'the ways out for a merge without a PR and for commits after the merge are not named');
});

summary('a1-merge-lane guard-lease');
