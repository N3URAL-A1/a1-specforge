'use strict';

// Guard-module checks of the Oskar route (spec 041 wave 2: FR-008 target binding, FR-006 Vodafone check). Usage:
//   node guard-checks.cjs <tree-copy-root> <fixture-repo> <phase> <doc>
// run by parts/55-oskar-guards.sh with HOME below the guarded suite root, A1_FX_ROOT and A1_XP_HUBS (the fake/oskar/hubs dir) exported.
// <fixture-repo> is a git checkout with an own-org origin, a permit in the suite HOME, PLAN.md in <phase> and the architecture document <doc>.
// Prints `PASS  name` / `FAIL  name: why`; exit 1 on any FAIL. Expected values are literals written from the spec (FR-006, FR-008) or measured
// independently with git and node:crypto, never taken from the module under test. The same file runs on mutated tree copies (mutant arms).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { execFileSync } = require('child_process');

const [tree, repo, phase, doc] = process.argv.slice(2);
const root = process.env.A1_FX_ROOT;
const hubs = process.env.A1_XP_HUBS;
if (!tree || !repo || !phase || !doc || !root || !hubs) { console.log('FAIL  harness: arguments or A1_FX_ROOT / A1_XP_HUBS missing'); process.exit(2); }
const lib = (n) => require(path.join(tree, '_shared', 'lib', n));
const BND = lib('xprov-oskar-binding.cjs');
const VF = lib('xprov-vodafone.cjs');
const RQ = lib('xprov-consent-request.cjs');
const RI = lib('xprov-repo-identity.cjs');

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n')[0]}`); }
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const scratch = (label) => fs.mkdtempSync(path.join(fs.realpathSync(root), `g55-${label}-`));
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const KEYS = ['repo', 'phase', 'gate', 'doc', 'target_sha256', 'spec_size', 'question_hash', 'origin_sha256', 'vault_root'];
const VAULT = '/fixture/vault';
const bo = (b, o, v) => BND.bindingOf(b, o, v === undefined ? VAULT : v);
const GATE_PLAN = 'plan-review-xprov';
const GATE_DESIGN = 'design-review-xprov';
const ORIGIN = 'https://github.com/N3URAL-A1/fixture.git';
const P = 'a'.repeat(12);

// ---- A. binding: synthetic inputs in the shape of RQ.buildFor ----
const built = (o) => ({ ok: true, key: '/fixture/repo/.git', phase: 'p', gate: GATE_PLAN, doc: undefined, planSha: `${P}${'1'.repeat(52)}`, specSize: undefined, question: { hash: 'b'.repeat(64) }, ...o });
const base = () => bo(built({}), ORIGIN);
t('binding: the key list is the nine keys (FR-008 plus the vault root of review round 1), in order', () => assert.deepStrictEqual([...BND.BINDING_KEYS], KEYS));
t('binding: a plan target has doc null, spec_size null and the full plan sha', () => {
  const b = base();
  assert.deepStrictEqual(Object.keys(b), KEYS);
  assert.strictEqual(b.doc, null); assert.strictEqual(b.spec_size, null); assert.strictEqual(b.gate, GATE_PLAN);
  assert.strictEqual(b.target_sha256, `${P}${'1'.repeat(52)}`); assert.strictEqual(b.question_hash, 'b'.repeat(64));
  assert.strictEqual(b.repo, '/fixture/repo/.git'); assert.strictEqual(b.phase, 'p');
});
t('binding: a design target carries the doc path and doc_body_sha256 as target_sha256', () => {
  const b = bo(built({ gate: GATE_DESIGN, doc: 'docs/adr/d.md', planSha: undefined, docSha: 'd'.repeat(64), specSize: 'M' }), ORIGIN);
  assert.strictEqual(b.doc, 'docs/adr/d.md'); assert.strictEqual(b.target_sha256, 'd'.repeat(64)); assert.strictEqual(b.spec_size, 'M'); assert.strictEqual(b.gate, GATE_DESIGN);
});
t('binding: origin_sha256 is the sha256 of the JSON of the origin (a string, a list, null)', () => {
  assert.strictEqual(base().origin_sha256, sha(JSON.stringify(ORIGIN)));
  assert.strictEqual(bo(built({}), null).origin_sha256, sha('null'));
  assert.strictEqual(bo(built({}), ['u1', 'u2']).origin_sha256, sha('["u1","u2"]'));
});
t('binding: vault_root is the root given (stored as asked)', () => assert.strictEqual(bo(built({}), ORIGIN, '/real/vault').vault_root, '/real/vault'));
t('binding: a missing, empty or relative vault root is refused with an error', () => {
  for (const v of [null, '', 'relative/vault', 7]) assert.throws(() => BND.bindingOf(built({}), ORIGIN, v), /vault root/);
});
t('binding: a change of vault_root alone is named by the diff', () => assert.deepStrictEqual([...BND.bindingDiff(base(), bo(built({}), ORIGIN, '/foreign/root'))], ['vault_root']));
t('binding: the output is frozen and the input is not changed', () => {
  const input = built({}); const before = JSON.stringify(input); const b = bo(input, ORIGIN);
  assert.ok(Object.isFrozen(b)); assert.strictEqual(JSON.stringify(input), before);
  assert.throws(() => { 'use strict'; b.phase = 'x'; }, TypeError);
});
t('binding: a result that is not a built request is refused with an error', () => assert.throws(() => bo({ ok: false, reason: 'plan_missing' }, ORIGIN), /binding/));
t('binding: two equal inputs have an empty diff', () => assert.deepStrictEqual([...BND.bindingDiff(base(), base())], []));
const CHANGES = [
  ['repo', built({ key: '/other/repo/.git' }), ORIGIN], ['phase', built({ phase: 'q' }), ORIGIN],
  ['target_sha256', built({ planSha: `${P}${'2'.repeat(52)}` }), ORIGIN], ['spec_size', built({ specSize: 'L' }), ORIGIN],
  ['question_hash', built({ question: { hash: 'c'.repeat(64) } }), ORIGIN], ['origin_sha256', built({}), 'https://github.com/other/fixture.git'],
];
for (const [key, input, origin] of CHANGES) t(`binding: a change of ${key} alone is named by the diff`, () => assert.deepStrictEqual([...BND.bindingDiff(base(), bo(input, origin))], [key]));
const designBuilt = (doc) => built({ gate: GATE_DESIGN, doc, planSha: undefined, docSha: 'd'.repeat(64) });
t('binding: a change of doc alone is named by the diff', () => assert.deepStrictEqual([...BND.bindingDiff(bo(designBuilt('docs/adr/d.md'), ORIGIN), bo(designBuilt('docs/adr/x.md'), ORIGIN))], ['doc']));
t('binding: a change of gate alone is named by the diff (the two gates)', () => assert.deepStrictEqual([...BND.bindingDiff(base(), { ...base(), gate: GATE_DESIGN })], ['gate']));
t('binding: two targets that share the 12-character hash prefix but differ in the full sha are reported different', () => {
  const a = bo(built({ planSha: `${P}${'1'.repeat(52)}` }), ORIGIN); const b = bo(built({ planSha: `${P}${'1'.repeat(51)}2` }), ORIGIN);
  assert.strictEqual(a.target_sha256.slice(0, 12), b.target_sha256.slice(0, 12));
  assert.deepStrictEqual([...BND.bindingDiff(a, b)], ['target_sha256']);
});
t('binding: a missing key or a non-object on either side is a difference, never an equality', () => {
  const a = base(); const { phase: _p, ...rest } = a;
  assert.deepStrictEqual([...BND.bindingDiff(a, rest)], ['phase']);
  assert.deepStrictEqual([...BND.bindingDiff(a, null)], KEYS);
  assert.deepStrictEqual([...BND.bindingDiff(undefined, a)], KEYS);
});

// ---- A2. binding from the real RQ.buildFor on the fixture repo ----
const buildNow = (o) => RQ.buildFor({ root: repo, phase, ...o });
const bindNow = (o) => bo(buildNow(o), RI.readOrigin(repo));
const planPath = path.join(repo, '.a1', 'phases', phase, 'PLAN.md');
t('binding: the real plan binding holds the repo key of git, the phase, the sha256 of the PLAN.md bytes and the origin hash', () => {
  const b = bindNow({});
  assert.strictEqual(b.repo, fs.realpathSync(path.resolve(repo, git(repo, ['rev-parse', '--git-common-dir']))));
  assert.strictEqual(b.phase, phase); assert.strictEqual(b.gate, GATE_PLAN); assert.strictEqual(b.doc, null);
  assert.strictEqual(b.target_sha256, sha(fs.readFileSync(planPath)));
  assert.strictEqual(b.origin_sha256, sha(JSON.stringify(ORIGIN)));
  assert.match(b.question_hash, /^[0-9a-f]{64}$/);
});
t('binding: the real design binding names the document', () => { const b = bindNow({ doc }); assert.strictEqual(b.gate, GATE_DESIGN); assert.strictEqual(b.doc, doc); assert.match(b.target_sha256, /^[0-9a-f]{64}$/); });
t('binding: the same state rebuilt gives an empty diff', () => assert.deepStrictEqual([...BND.bindingDiff(bindNow({}), bindNow({}))], []));
t('binding: an edited PLAN.md names target_sha256 in the diff', () => {
  const before = bindNow({}); const text = fs.readFileSync(planPath, 'utf8');
  fs.writeFileSync(planPath, `${text}\n<!-- edited after the answer -->\n`);
  try { assert.ok(BND.bindingDiff(before, bindNow({})).includes('target_sha256')); } finally { fs.writeFileSync(planPath, text); }
});
t('binding: an edited document names target_sha256 in the diff', () => {
  const docPath = path.join(repo, doc); const before = bindNow({ doc }); const text = fs.readFileSync(docPath, 'utf8');
  fs.writeFileSync(docPath, `${text}\nAn added sentence.\n`);
  try { assert.ok(BND.bindingDiff(before, bindNow({ doc })).includes('target_sha256')); } finally { fs.writeFileSync(docPath, text); }
});
t('binding: a changed spec size names spec_size in the diff', () => assert.ok(BND.bindingDiff(bindNow({}), bindNow({ specSize: 'L' })).includes('spec_size')));
t('binding: the plan binding and the document binding differ in gate and doc', () => assert.deepStrictEqual(BND.bindingDiff(bindNow({}), bindNow({ doc })).filter((k) => k === 'gate' || k === 'doc'), ['gate', 'doc']));
t('binding: a changed origin names origin_sha256 in the diff', () => {
  // a moved origin voids the permit (buildFor then refuses), so the origin is re-read for the SAME built request, as the claim reads it
  const asked = buildNow({}); const before = bo(asked, RI.readOrigin(repo));
  git(repo, ['remote', 'set-url', 'origin', 'https://github.com/N3URAL-A1/moved.git']);
  try { assert.deepStrictEqual([...BND.bindingDiff(before, bo(asked, RI.readOrigin(repo)))], ['origin_sha256']); } finally { git(repo, ['remote', 'set-url', 'origin', ORIGIN]); }
});

// ---- B. Vodafone check ----
const repoName = path.basename(path.dirname(fs.realpathSync(path.resolve(repo, git(repo, ['rev-parse', '--git-common-dir'])))));
function vault(label, hubFile) {
  const v = scratch(label); fs.mkdirSync(path.join(v, 'project'), { recursive: true });
  if (hubFile !== null) fs.copyFileSync(path.join(hubs, hubFile), path.join(v, 'project', `${repoName}.md`));
  return v;
}
const refusal = (v, r) => { const x = VF.vodafoneRefusal(r || repo, v); return x === null ? null : `${x.reason}/${x.detail}`; };
const NOT = null;
t('vodafone: a hub with cluster: vodafone once is vodafone_repo / hub_cluster', () => assert.strictEqual(refusal(vault('vf', 'vf.md')), 'vodafone_repo/hub_cluster'));
t('vodafone: a hub with the key cluster: vodafone twice is vodafone_repo / hub_cluster', () => assert.strictEqual(refusal(vault('dup', 'dup.md')), 'vodafone_repo/hub_cluster'));
t('vodafone: a hub with conflicting cluster values is vodafone_repo / hub_conflict', () => assert.strictEqual(refusal(vault('cf', 'conflict.md')), 'vodafone_repo/hub_conflict'));
t('vodafone: a hub with another cluster is accepted (null)', () => assert.strictEqual(refusal(vault('ot', 'other.md')), NOT));
t('vodafone: a hub naming cluster: vodafone only in its body is accepted (frontmatter only)', () => assert.strictEqual(refusal(vault('bd', 'body.md')), NOT));
t('vodafone: a hub without frontmatter is vodafone_repo / hub_no_frontmatter', () => assert.strictEqual(refusal(vault('nf', 'nofm.md')), 'vodafone_repo/hub_no_frontmatter'));
t('vodafone: a hub whose frontmatter never closes is vodafone_repo / hub_no_frontmatter', () => {
  const v = vault('uc', null); fs.writeFileSync(path.join(v, 'project', `${repoName}.md`), '---\ncluster: tooling\n\nno closing line\n');
  assert.strictEqual(refusal(v), 'vodafone_repo/hub_no_frontmatter');
});
t('vodafone: a missing hub is vodafone_repo / hub_missing', () => assert.strictEqual(refusal(vault('ms', null)), 'vodafone_repo/hub_missing'));
t('vodafone: an unreadable vault root (null) is vodafone_repo / hub_unreadable', () => assert.strictEqual(refusal(null), 'vodafone_repo/hub_unreadable'));
t('vodafone: a hub that is a directory is vodafone_repo / hub_unreadable', () => { const v = vault('dr', null); fs.mkdirSync(path.join(v, 'project', `${repoName}.md`)); assert.strictEqual(refusal(v), 'vodafone_repo/hub_unreadable'); });
t('vodafone: a hub that is a symlink is vodafone_repo / hub_unreadable (O_NOFOLLOW)', () => {
  const v = vault('sl', 'other.md'); const hub = path.join(v, 'project', `${repoName}.md`); const real = path.join(v, 'real.md');
  fs.renameSync(hub, real); fs.symlinkSync(real, hub); assert.strictEqual(refusal(v), 'vodafone_repo/hub_unreadable');
});
t('vodafone: a hub over 256 KiB is vodafone_repo / hub_unreadable', () => {
  const v = vault('big', null); fs.writeFileSync(path.join(v, 'project', `${repoName}.md`), `---\ncluster: tooling\n---\n${'x'.repeat(256 * 1024 + 1)}`);
  assert.strictEqual(refusal(v), 'vodafone_repo/hub_unreadable');
});
if (typeof process.getuid === 'function' && process.getuid() !== 0) {
  t('vodafone: a hub with mode 000 is vodafone_repo / hub_unreadable', () => { const v = vault('m0', 'other.md'); fs.chmodSync(path.join(v, 'project', `${repoName}.md`), 0); assert.strictEqual(refusal(v), 'vodafone_repo/hub_unreadable'); });
}
t('vodafone: a cluster value in quotes or with a comment is read as the value (fail closed)', () => {
  const v = vault('qt', null); fs.writeFileSync(path.join(v, 'project', `${repoName}.md`), '---\ncluster: "Vodafone"   # customer\n---\n');
  assert.strictEqual(refusal(v), 'vodafone_repo/hub_cluster');
});
t('vodafone: a repeated other cluster value is not a conflict (null)', () => {
  const v = vault('rp', null); fs.writeFileSync(path.join(v, 'project', `${repoName}.md`), '---\ncluster: tooling\ncluster: tooling\n---\n'); assert.strictEqual(refusal(v), NOT);
});
const hubWith = (label, fm) => { const v = vault(label, null); fs.writeFileSync(path.join(v, 'project', `${repoName}.md`), `---\n${fm}\n---\n`); return v; };
t('vodafone: a hub without a cluster key (frontmatter only) is vodafone_repo / hub_no_cluster (fail closed, same class)', () => assert.strictEqual(refusal(hubWith('nk', 'type: project')), 'vodafone_repo/hub_no_cluster'));
t('vodafone: the refusal message of a hub without a cluster key tells the owner to add a cluster: line', () => {
  const r = VF.vodafoneRefusal(repo, hubWith('nm', 'type: project')); assert.ok(VF.refusalMessage(r).includes('add a `cluster:` line to the hub'), VF.refusalMessage(r));
  assert.ok(!VF.refusalMessage(VF.vodafoneRefusal(repo, vault('nm2', 'vf.md'))).includes('add a'));
});
t('vodafone: a nested cluster key (meta: / cluster: tooling) is no key: hub_no_cluster', () => assert.strictEqual(refusal(hubWith('ne', 'type: project\nmeta:\n  cluster: tooling')), 'vodafone_repo/hub_no_cluster'));
t('vodafone: a nested cluster: vodafone is refused too (no top-level key)', () => assert.strictEqual(refusal(hubWith('nv', 'meta:\n  cluster: vodafone')), 'vodafone_repo/hub_no_cluster'));
for (const [label, v] of [['e1', "''"], ['e2', '""'], ['tl', '~'], ['nu', 'null'], ['nU', 'NULL'], ['nq', '"Null"'], ['tq', "'~'"]]) {
  t(`vodafone: a cluster value equal to a missing key (${v}) is hub_unreadable`, () => assert.strictEqual(refusal(hubWith(`nl${label}`, `cluster: ${v}`)), 'vodafone_repo/hub_unreadable'));
}
t('vodafone: an indented continuation line right after a cluster line is hub_unreadable', () => assert.strictEqual(refusal(hubWith('cn', 'cluster: tooling\n  vodafone')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a double-quoted key "cluster": vodafone is vodafone_repo / hub_cluster', () => assert.strictEqual(refusal(hubWith('qk1', '"cluster": vodafone')), 'vodafone_repo/hub_cluster'));
t("vodafone: a single-quoted key 'cluster': vodafone is vodafone_repo / hub_cluster", () => assert.strictEqual(refusal(hubWith('qk2', "'cluster': vodafone")), 'vodafone_repo/hub_cluster'));
t('vodafone: a quoted key with another value is hub_unreadable (not accepted)', () => assert.strictEqual(refusal(hubWith('qk3', '"cluster": tooling')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a quoted key next to a plain cluster: tooling is still hub_unreadable', () => assert.strictEqual(refusal(hubWith('qk4', 'cluster: tooling\n"cluster": tooling')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with a block list is hub_unreadable, not accepted', () => assert.strictEqual(refusal(hubWith('bl', 'type: project\ncluster:\n  - vodafone')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with a folded scalar (>) is hub_unreadable', () => assert.strictEqual(refusal(hubWith('fo', 'cluster: >\n  vodafone')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with a folded-strip scalar (>-) is hub_unreadable', () => assert.strictEqual(refusal(hubWith('fs', 'cluster: >-\n  vodafone')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with a literal scalar (|) is hub_unreadable', () => assert.strictEqual(refusal(hubWith('li', 'cluster: |\n  vodafone')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with a flow list ([) is hub_unreadable', () => assert.strictEqual(refusal(hubWith('fl', 'cluster: [vodafone]')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a cluster key with an empty value and a comment is hub_unreadable', () => assert.strictEqual(refusal(hubWith('em', 'cluster:   # none')), 'vodafone_repo/hub_unreadable'));
t('vodafone: a plain scalar cluster (tooling) is still accepted (null)', () => assert.strictEqual(refusal(hubWith('ok', 'type: project\ncluster: tooling\nstatus: build')), NOT));
t('vodafone: tags with vodafone as a scalar is vodafone_repo / hub_tags', () => assert.strictEqual(refusal(hubWith('t1', 'cluster: tooling\ntags: vodafone')), 'vodafone_repo/hub_tags'));
t('vodafone: tags with vodafone in a flow list is vodafone_repo / hub_tags', () => assert.strictEqual(refusal(hubWith('t2', 'cluster: tooling\ntags: [a, Vodafone]')), 'vodafone_repo/hub_tags'));
t('vodafone: tags with vodafone in an indented block list is vodafone_repo / hub_tags', () => assert.strictEqual(refusal(hubWith('t3', 'cluster: tooling\ntags:\n  - a\n  - vodafone')), 'vodafone_repo/hub_tags'));
t('vodafone: tags with vodafone in a block list at column 0 is vodafone_repo / hub_tags', () => assert.strictEqual(refusal(hubWith('t4', 'cluster: tooling\ntags:\n- vodafone\nstatus: build')), 'vodafone_repo/hub_tags'));
t('vodafone: tags without vodafone, and vodafone in a later key after the tag list, are accepted (null)', () => assert.strictEqual(refusal(hubWith('t5', 'cluster: tooling\ntags:\n  - a\n  - b\ntitle: vodafone notes')), NOT));
t('vodafone: a linked worktree looks up the hub of the MAIN checkout directory (decision D-10), not its own folder name', () => {
  const wt = path.join(scratch('wt'), 'feat-wt-folder');
  git(repo, ['worktree', 'add', '-q', '--detach', wt]);
  try {
    assert.notStrictEqual(path.basename(wt), repoName);
    assert.strictEqual(refusal(vault('wv', 'vf.md'), wt), 'vodafone_repo/hub_cluster');
    assert.strictEqual(refusal(vault('wo', 'other.md'), wt), NOT);
    assert.strictEqual(refusal(vault('wm', null), wt), 'vodafone_repo/hub_missing');
  } finally { git(repo, ['worktree', 'remove', '--force', wt]); }
});
t('vodafone: the result is frozen', () => assert.ok(Object.isFrozen(VF.vodafoneRefusal(repo, vault('fz', 'vf.md')))));
t('vodafone: a directory that is no git checkout is vodafone_repo / hub_missing (fail closed)', () => assert.strictEqual(refusal(vault('ng', 'other.md'), scratch('plain')), 'vodafone_repo/hub_missing'));

process.exit(failed === 0 ? 0 : 1);
