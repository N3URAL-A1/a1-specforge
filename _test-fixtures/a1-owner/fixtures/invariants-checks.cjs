'use strict';
// Invariants of the consent path (spec 040 FR-015, wave 6): this feature did not touch the xprov consent hooks, the consent
// store code or the consent marker store, and no owner command creates, reads or writes a consent marker.
//
//   1. Byte compare: hooks/* and the consent modules equal the base commit (consent-base.json holds their sha256, taken from
//      `git show <base>:<path>`). When the base commit is present (a full clone) every file is also compared with
//      `git show | cmp` and the manifest is checked against git, so the manifest cannot be edited to match a change.
//      A shallow CI clone has no base commit: the manifest alone decides, and the case says so on an INFO line.
//   2. Planted-change control: the same compare function run on a copy with one byte changed, an extra hook file and a
//      missing file must report each one. A compare that cannot go red proves nothing.
//   3. Marker store snapshot: a seeded consent marker store is byte-identical (names, sizes, modes, sha256, mtime) after every
//      owner subcommand ran, and no owner source names the marker store or a marker module.
const { assert, t, done, fs, path, mkWork } = require('./test-lib.cjs');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const O = require('./orch-lib.cjs');
const V = require('./verify-lib.cjs');

const REPO = process.env.A1_REPO_ROOT;
const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, 'consent-base.json'), 'utf8'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Names currently present under `root` in the protected scope (same scope the manifest was built from). */
function scopeNames(root) {
  const names = [];
  const hooksDir = path.join(root, 'hooks');
  if (fs.existsSync(hooksDir)) for (const f of fs.readdirSync(hooksDir)) names.push(`hooks/${f}`);
  const lib = path.join(root, '_shared/lib');
  for (const f of fs.readdirSync(lib)) {
    if (/^xprov-consent[^/]*\.cjs$/.test(f) || f === 'xprov-owner-home.cjs') names.push(`_shared/lib/${f}`);
  }
  return names.sort();
}

/** Differences between `root` and the base manifest: [] when byte-identical. */
function compareToBase(root, manifest) {
  const want = Object.keys(manifest.files).sort();
  const have = scopeNames(root);
  const diffs = [];
  for (const n of want) {
    const p = path.join(root, n);
    if (!fs.existsSync(p)) { diffs.push(`missing: ${n}`); continue; }
    if (sha(fs.readFileSync(p)) !== manifest.files[n]) diffs.push(`changed: ${n}`);
  }
  for (const n of have) if (!want.includes(n)) diffs.push(`added: ${n}`);
  return diffs;
}

const baseAvailable = () => spawnSync('git', ['-C', REPO, 'cat-file', '-e', `${MANIFEST.base}^{commit}`], { stdio: 'ignore' }).status === 0;
const gitShow = (n) => execFileSync('git', ['-C', REPO, 'show', `${MANIFEST.base}:${n}`], { maxBuffer: 1 << 26 });

// ---- 1. byte compare ----
t('the protected scope is the hooks directory, the consent modules and the owner-home module (18 files at the base)', () => {
  assert.ok(Object.keys(MANIFEST.files).includes('hooks/hooks.json'));
  assert.ok(Object.keys(MANIFEST.files).includes('hooks/xprov-consent-hook.cjs'));
  assert.ok(Object.keys(MANIFEST.files).includes('hooks/xprov-consent-hook.sh'));
  assert.strictEqual(Object.keys(MANIFEST.files).length, 18);
});
t('hooks.json, the consent hook files and the consent modules are byte-identical to the base commit manifest', () => {
  assert.deepStrictEqual(compareToBase(REPO, MANIFEST), []);
});
t('hooks.json still holds the AskUserQuestion matchers (Pre and Post) of the xprov consent hook', () => {
  const j = JSON.parse(fs.readFileSync(path.join(REPO, 'hooks/hooks.json'), 'utf8'));
  for (const phase of ['PreToolUse', 'PostToolUse']) {
    const m = j.hooks[phase].filter((e) => e.matcher === 'AskUserQuestion');
    assert.strictEqual(m.length, 1, phase);
    assert.ok(m[0].hooks[0].command.includes('xprov-consent-hook.sh'));
  }
});
if (baseAvailable()) {
  t('every protected file equals `git show <base>:<path>` byte for byte (cmp), and the manifest equals git', () => {
    for (const n of Object.keys(MANIFEST.files)) {
      const want = gitShow(n);
      assert.ok(want.equals(fs.readFileSync(path.join(REPO, n))), `${n} differs from ${MANIFEST.base}`);
      assert.strictEqual(sha(want), MANIFEST.files[n], `manifest entry of ${n} differs from git`);
    }
  });
  t('git names no file of the protected scope in the tree differences against the base commit', () => {
    const out = execFileSync('git', ['-C', REPO, 'diff', '--name-only', MANIFEST.base, '--', 'hooks', '_shared/lib/xprov-owner-home.cjs', ':(glob)_shared/lib/xprov-consent*.cjs', ':(glob)_test-fixtures/a1-xprov*/**'], { encoding: 'utf8' });
    assert.strictEqual(out.trim(), '');
  });
} else {
  console.log(`INFO  base commit ${MANIFEST.base} not in this clone (shallow): byte compare ran against the manifest only, git cmp not run`);
}

// ---- 2. planted-change control ----
function copyScope() {
  const dst = mkWork('inv-copy');
  for (const n of Object.keys(MANIFEST.files)) {
    fs.mkdirSync(path.dirname(path.join(dst, n)), { recursive: true });
    fs.copyFileSync(path.join(REPO, n), path.join(dst, n));
  }
  return dst;
}
t('control: the copy of the scope compares clean', () => assert.deepStrictEqual(compareToBase(copyScope(), MANIFEST), []));
t('control: one byte appended to hooks.json is reported as changed', () => {
  const c = copyScope(); fs.appendFileSync(path.join(c, 'hooks/hooks.json'), ' ');
  assert.deepStrictEqual(compareToBase(c, MANIFEST), ['changed: hooks/hooks.json']);
});
t('control: a changed AskUserQuestion matcher in hooks.json is reported', () => {
  const c = copyScope(); const p = path.join(c, 'hooks/hooks.json');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('"AskUserQuestion"', '"AskUserQuestionX"'));
  assert.deepStrictEqual(compareToBase(c, MANIFEST), ['changed: hooks/hooks.json']);
});
t('control: a touched consent hook script and a touched consent module are reported', () => {
  const c = copyScope();
  fs.appendFileSync(path.join(c, 'hooks/xprov-consent-hook.cjs'), '\n// touched\n');
  fs.appendFileSync(path.join(c, '_shared/lib/xprov-consent-marker.cjs'), '\n// touched\n');
  assert.deepStrictEqual(compareToBase(c, MANIFEST), ['changed: _shared/lib/xprov-consent-marker.cjs', 'changed: hooks/xprov-consent-hook.cjs']);
});
t('control: an added hook file and a missing consent module are reported', () => {
  const c = copyScope();
  fs.writeFileSync(path.join(c, 'hooks/owner-hook.sh'), '#!/bin/sh\n');
  fs.unlinkSync(path.join(c, '_shared/lib/xprov-consent-store.cjs'));
  assert.deepStrictEqual(compareToBase(c, MANIFEST), ['missing: _shared/lib/xprov-consent-store.cjs', 'added: hooks/owner-hook.sh']);
});
t('control: a manifest entry that does not match the file is reported (the manifest is the reference, not the file)', () => {
  const c = copyScope();
  const forged = { ...MANIFEST, files: { ...MANIFEST.files, 'hooks/hooks.json': '0'.repeat(64) } };
  assert.deepStrictEqual(compareToBase(c, forged), ['changed: hooks/hooks.json']);
});

// ---- 3. marker store snapshot ----
function snapshot(dir) {
  const rows = [];
  const walk = (d, rel) => {
    for (const f of fs.readdirSync(d).sort()) {
      const p = path.join(d, f); const st = fs.lstatSync(p); const r = path.join(rel, f);
      if (st.isDirectory()) { rows.push(`${r}/ mode=${st.mode & 0o7777}`); walk(p, r); }
      else rows.push(`${r} size=${st.size} mode=${st.mode & 0o7777} mtime=${st.mtimeMs} sha=${sha(fs.readFileSync(p))}`);
    }
  };
  if (fs.existsSync(dir)) walk(dir, '');
  return rows;
}

t('owner sources never name the consent marker store or load a marker, store, record or answer module of xprov consent', () => {
  const lib = path.join(REPO, '_shared/lib');
  for (const f of fs.readdirSync(lib).filter((n) => /^owner-.*\.cjs$/.test(n))) {
    const src = fs.readFileSync(path.join(lib, f), 'utf8');
    assert.ok(!/consent-markers|\.a1-xprov|xprov-consent-(marker|store|record|answer|asked|request|decline|waive|allowlist|hits|ludwig|targets)/.test(src), `${f} touches the consent store`);
    for (const m of src.matchAll(/xprov-consent-([a-z]+)\.cjs/g)) assert.strictEqual(m[1], 'question', `${f} loads xprov-consent-${m[1]}`);
  }
});

t('every owner subcommand leaves a seeded consent marker store byte-identical and creates no marker (xprov home under HOME)', () => {
  const sc = V.seed('inv-snap');
  const xprov = path.join(process.env.HOME, '.a1-xprov');
  const markers = path.join(xprov, 'consent-markers');
  fs.mkdirSync(markers, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(markers, `${'a'.repeat(64)}.json`), '{"kind":"consent","used":null}\n', { mode: 0o600 });
  fs.writeFileSync(path.join(xprov, 'audit.jsonl'), '{"event":"seed"}\n', { mode: 0o600 });
  const before = snapshot(xprov);
  assert.ok(before.length >= 3, `snapshot too small: ${before}`);
  const q2 = O.mkQuestion();
  const runs = [
    ['ask', '--question', 'Which database?', '--option', 'A', '--option', 'B', '--recommended', 'A'],
    ['ask', '--question', 'Allow it?', '--option', 'yes', '--option', 'no', '--recommended', 'no', '--kind', 'consent'],
    ['verify', sc.q.qid], ['status', q2.qid], ['list'], ['remind', q2.qid], ['withdraw', q2.qid], ['pin', 'oskar-x'],
    ['answer', q2.qid, '--choice', 'yes', '--source', V.ROBERT],
  ];
  const rcs = runs.map((a) => O.outside(a, { A1_OWNER_NOW: '2026-12-09T10:05:00.000Z' }).rc);
  assert.ok(rcs.every((rc) => Number.isInteger(rc)), String(rcs));
  assert.ok(rcs.includes(0), `no owner command ran to the end: ${rcs}`);
  assert.deepStrictEqual(snapshot(xprov), before);
  assert.deepStrictEqual(fs.readdirSync(markers), [`${'a'.repeat(64)}.json`]);
});

t('control: the snapshot changes when a marker is written, touched or removed (the compare can go red)', () => {
  const x = path.join(mkWork('inv-ctl'), 'x'); fs.mkdirSync(path.join(x, 'consent-markers'), { recursive: true });
  const f = path.join(x, 'consent-markers', 'm.json'); fs.writeFileSync(f, '{}\n');
  const s0 = snapshot(x);
  fs.writeFileSync(path.join(x, 'consent-markers', 'n.json'), '{}\n'); assert.notDeepStrictEqual(snapshot(x), s0);
  fs.unlinkSync(path.join(x, 'consent-markers', 'n.json')); assert.deepStrictEqual(snapshot(x), s0);
  fs.writeFileSync(f, '{ }\n'); assert.notDeepStrictEqual(snapshot(x), s0);
});

process.on('exit', O.cleanup);
done();
