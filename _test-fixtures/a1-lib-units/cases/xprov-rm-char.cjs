'use strict';

// xprov-rm-char.cjs — characterization of the deletion behaviour of the XPROV group (spec 046 Wave 4, FR-016): artifacts sweep,
// audit lock, consent markers, decline/request stores, scan records and hits, delta, recover, run, snapshot, snapshot-exclude.
// The runner copies the lib tree with the fixture owner home (HOME based), so every owner store lives below the scene HOME.
// Each section drives the REAL module with in-root scene targets (present, missing, refused, failure paths) and records thrown
// messages and the files left on disk; the transcript is compared with rm-char-golden/xprov.txt, recorded on the unmigrated code.
// A1_RM_CHAR_WRITE=1 (set by hand once, before the migration) writes the golden file instead. No real path is a target.
// Not driven here (named in the wave evidence): xprov-gate.cjs:512, xprov-run.cjs:877 (inside a full runner call),
// xprov-consent-decline.cjs:134 (needs a recorded owner yes), xprov-snapshot.cjs:538 (a gitleaks binary).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, done } = require('../lib.cjs');

const LIB = process.argv[2];
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('xprov-rm-char'));
const GROUP = 'xprov';
const GOLDEN = path.join(__dirname, '..', 'rm-char-golden', `${GROUP}.txt`);
const mod = (n) => require(path.join(LIB, n));

// ---- characterization kit (same text in every rm-char case; no shared file, the write set is closed) ----
const sections = [];
let sceneSeq = 0;
function norm(s) {
  return String(s)
    .split(WORK).join('<W>')
    .replace(/(a1-[A-Za-z0-9-]*-)[A-Za-z0-9]{6}(?![A-Za-z0-9])/g, '$1<r>')
    .replace(/\b[0-9a-f]{12,64}\b/g, '<hex>')
    .replace(new RegExp(`\\b${process.pid}\\b`, 'g'), '<pid>');
}
function tree(dir) {
  const out = [];
  const walk = (d, rel) => {
    let names;
    try { names = fs.readdirSync(d).sort(); } catch (e) { out.push(`${rel || '.'}  UNREADABLE ${e.code}`); return; }
    for (const n of names) {
      const full = path.join(d, n);
      const st = fs.lstatSync(full);
      const r = rel ? `${rel}/${n}` : n;
      if (st.isSymbolicLink()) out.push(`l ${r} -> ${fs.readlinkSync(full)}`);
      else if (st.isDirectory()) { out.push(`d ${r}/`); walk(full, r); } else out.push(`f ${r}`);
    }
  };
  walk(dir, '');
  return out;
}
function scene(name) {
  sceneSeq += 1;
  const dir = path.join(WORK, `s${sceneSeq}-${name}`);
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  return { dir, tmp: path.join(dir, 'tmp'), join: (...p) => path.join(dir, ...p) };
}
// runs fn with process.exit / stderr captured; returns { exit, stderr, value }
function capture(fn) {
  const realExit = process.exit;
  const realWrite = process.stderr.write;
  const res = { exit: null, stderr: '', value: undefined };
  process.exit = (c) => { res.exit = c === undefined ? 0 : c; throw new Error('__exit__'); };
  process.stderr.write = (s) => { res.stderr += String(s); return true; };
  try { res.value = fn(); } catch (e) { if (e.message !== '__exit__') { res.threw = `${e.code || ''} ${e.message}`.trim(); } } finally {
    process.exit = realExit;
    process.stderr.write = realWrite;
  }
  return res;
}
function sec(name, fn) {
  const L = [];
  const keys = ['TMPDIR', 'HOME', 'CODEX_HOME', 'A1_XPROV_CODEX_HOME', 'PATH'];
  const saved = keys.map((k) => process.env[k]);
  try { fn(L); } catch (e) { L.push(`HARNESS-THREW ${e && e.message ? e.message : e}`); }
  keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
  sections.push({ name, L });
}
function finish() {
  const text = sections.map((s) => `== ${s.name}\n${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`).join('\n');
  const broken = sections.filter((s) => s.L.some((l) => l.startsWith('HARNESS-THREW')));
  if (process.env.A1_RM_CHAR_WRITE === '1') {
    if (broken.length > 0) { broken.forEach((s) => check(`${GROUP} ${s.name}: the section ran to its end`, false, s.L.find((l) => l.startsWith('HARNESS-THREW')))); return done(); }
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, text);
    check(`${GROUP}: golden written (${sections.length} sections)`, true);
    return done();
  }
  let golden = null;
  try { golden = fs.readFileSync(GOLDEN, 'utf8'); } catch (_e) { /* reported below */ }
  if (golden === null) { check(`${GROUP}: golden file exists`, false, GOLDEN); return done(); }
  const gold = new Map();
  for (const blk of golden.split(/^== /m).slice(1)) { const nl = blk.indexOf('\n'); gold.set(blk.slice(0, nl), blk.slice(nl + 1)); }
  for (const s of sections) {
    const hit = s.L.find((l) => l.startsWith('HARNESS-THREW'));
    if (hit) { check(`${GROUP} ${s.name}`, false, `the section stopped early: ${hit}`); continue; }
    const body = `${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`.replace(/\n$/, '');
    const want = (gold.get(s.name) || '').replace(/\n+$/, '');
    let detail;
    if (!gold.has(s.name)) detail = 'section missing in golden';
    else if (body !== want) {
      const a = body.split('\n'); const b = want.split('\n');
      const i = a.findIndex((l, k) => l !== b[k]);
      detail = `first difference at line ${(i < 0 ? Math.min(a.length, b.length) : i) + 1}: got ${JSON.stringify(a[i < 0 ? b.length : i])}, golden ${JSON.stringify(b[i < 0 ? a.length : i])}`;
    }
    check(`${GROUP} ${s.name}`, detail === undefined, detail);
  }
  check(`${GROUP}: golden has no section the case did not run`, [...gold.keys()].every((k) => sections.some((s) => s.name === k)));
  return done();
}
// ---- end of kit ----

const run = (cwd, cmd, args, env) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', ...env } });
function gitRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  run(dir, 'git', ['init', '-q', '-b', 'main']);
  for (const [rel, text, mode] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, { mode: mode || 0o644 });
  }
  run(dir, 'git', ['add', '-A']);
  run(dir, 'git', ['commit', '-q', '-m', 'base']);
  return run(dir, 'git', ['rev-parse', 'HEAD']).stdout.trim();
}
function loadPriv(file, names) {
  const Module = require('module');
  const full = path.join(LIB, file);
  const m = new Module(full, module);
  m.filename = full;
  m.paths = Module._nodeModulePaths(path.dirname(full));
  m._compile(`${fs.readFileSync(full, 'utf8')}\nmodule.exports.__priv = { ${names.join(', ')} };\n`, full);
  return m.exports.__priv;
}
const aged = (p, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(p, t, t); };

// a scene with its own HOME (the fixture owner home resolves the xprov home from it) and its own TMPDIR
function xscene(name) {
  const s = scene(name);
  fs.mkdirSync(s.join('home'));
  process.env.HOME = s.join('home');
  process.env.TMPDIR = s.tmp;
  return { ...s, home: s.join('home'), xh: path.join(s.join('home'), '.a1-xprov') };
}
const HEX64 = 'a'.repeat(64);
const SHA40 = 'b'.repeat(40);
function withPatched(obj, key, fake, fn) {
  const real = obj[key];
  obj[key] = fake;
  try { return fn(); } finally { obj[key] = real; }
}

sec('xprov-artifacts.cjs sweepRunHomes (174): old run homes removed, fresh/foreign/symlink/file kept', (L) => {
  const A = mod('xprov-artifacts.cjs');
  const s = xscene('art-sweep');
  fs.mkdirSync(s.xh, { mode: 0o700 });
  for (const n of ['run-home-old', 'run-home-new', 'other-old']) { fs.mkdirSync(path.join(s.xh, n)); fs.writeFileSync(path.join(s.xh, n, 'f'), 'x'); }
  fs.writeFileSync(path.join(s.xh, 'run-home-file'), 'x');
  fs.symlinkSync(s.dir, path.join(s.xh, 'run-home-link'));
  for (const n of ['run-home-old', 'other-old', 'run-home-file']) aged(path.join(s.xh, n), 10 * 24 * 3600 * 1000);
  const r = A.sweepRunHomes(Date.now());
  L.push(`removed ${JSON.stringify(r.removed.map((x) => path.basename(x)))} kept ${JSON.stringify(r.kept.map((x) => path.basename(x)))}`);
  L.push(...tree(s.xh).map((x) => `  ${x}`));
  const none = xscene('art-sweep-none');
  L.push(`absent root: ${JSON.stringify(A.sweepRunHomes(Date.now()).removed)} ${fs.existsSync(none.xh)}`);
});

sec('xprov-audit.cjs lock: acquire/release (293), stale takeover (248 250 252), stale guard (227), foreign lock kept (286)', (L) => {
  const AU = mod('xprov-audit.cjs');
  const s = xscene('audit-lock');
  const home = AU.ensureHome();
  const lockPath = path.join(home, AU.LOCK_FILE);
  const inside = AU.withLock(home, () => tree(home));
  L.push(`inside the lock: ${JSON.stringify(inside)}; after: ${JSON.stringify(tree(home))}`);
  // a stale lock file is taken over: moved aside to a unique name, deleted, the guard directory removed again
  fs.writeFileSync(lockPath, 'dead');
  aged(lockPath, 3600 * 1000);
  const obs = fs.lstatSync(lockPath);
  L.push(`takeover of a stale lock: ${AU.takeoverStale(lockPath, obs)} tree ${JSON.stringify(tree(home))}`);
  // the lock was replaced after it was observed (the old inode stays alive under another name): the new one stays, the guard goes
  fs.writeFileSync(lockPath, 'dead');
  aged(lockPath, 3600 * 1000);
  const old = fs.lstatSync(lockPath);
  fs.linkSync(lockPath, path.join(s.dir, 'old-inode'));
  rmTree(lockPath);
  fs.writeFileSync(lockPath, 'live');
  L.push(`takeover with a replaced lock: ${AU.takeoverStale(lockPath, old)} tree ${JSON.stringify(tree(home))}`);
  rmTree(lockPath);
  // a stale empty guard directory is removed; a stale non-empty one is renamed aside; a fresh one is left; a file is refused
  const guard = `${lockPath}.takeover`;
  fs.mkdirSync(guard);
  aged(guard, 3600 * 1000);
  fs.writeFileSync(lockPath, 'x');
  const o2 = fs.lstatSync(lockPath);
  L.push(`stale empty guard: ${AU.takeoverStale(lockPath, o2)} tree ${JSON.stringify(tree(home))}`);
  fs.mkdirSync(guard);
  fs.writeFileSync(path.join(guard, 'f'), 'x');
  aged(guard, 3600 * 1000);
  L.push(`stale non-empty guard: ${AU.takeoverStale(lockPath, o2)} tree ${JSON.stringify(tree(home).map((x) => x.replace(/\.stale\.[0-9a-f]+/, '.stale.<x>')))}`);
  rmTree(path.join(home, fs.readdirSync(home).find((n) => n.includes('.takeover.stale.'))));
  fs.mkdirSync(guard);
  L.push(`fresh guard: ${AU.takeoverStale(lockPath, o2)} tree ${JSON.stringify(tree(home))}`);
  rmTree(guard);
  fs.writeFileSync(guard, 'a file');
  const refused = capture(() => AU.takeoverStale(lockPath, o2));
  L.push(`guard is a file: ${JSON.stringify(refused.value)} ${refused.threw || ''} tree ${JSON.stringify(tree(home))}`);
  rmTree(guard);
  rmTree(lockPath);
  // release leaves a lock that is not ours: another process replaced it while the body ran
  AU.withLock(home, () => { rmTree(lockPath); fs.writeFileSync(lockPath, 'someone else'); });
  L.push(`lock replaced during the body is kept: ${fs.readFileSync(lockPath, 'utf8')} tree ${JSON.stringify(tree(home))}`);
});

sec('xprov-consent-marker.cjs dropMarkers (213) and xprov-consent-asked.cjs dropFreshMarker (160)', (L) => {
  const M = mod('xprov-consent-marker.cjs');
  const s = xscene('markers');
  const key = path.join(s.dir, 'repo', '.git');
  fs.mkdirSync(s.xh, { mode: 0o700 });
  fs.mkdirSync(M.markerDir(), { mode: 0o700 });
  fs.writeFileSync(M.markerFile(key, 'consent'), '{}');
  fs.writeFileSync(M.markerFile(key, 'classification'), '{}');
  fs.writeFileSync(M.markerFile(`${key}2`, 'consent'), '{}');
  L.push(`before: ${JSON.stringify(tree(M.markerDir()).length)} files`);
  L.push(`dropMarkers returns ${M.dropMarkers(key)}; left ${tree(M.markerDir()).length} file(s), foreign repo marker kept ${fs.existsSync(M.markerFile(`${key}2`, 'consent'))}`);
  L.push(`dropMarkers again returns ${M.dropMarkers(key)}`);
  const { dropFreshMarker } = loadPriv('xprov-consent-asked.cjs', ['dropFreshMarker']);
  dropFreshMarker({ key: `${key}2`, kind: 'consent' });
  dropFreshMarker({ key: `${key}2`, kind: 'consent' });
  L.push(`dropFreshMarker twice: left ${tree(M.markerDir()).length} file(s)`);
});

sec('xprov-decline.cjs decline: success keeps the marker dir, an unreadable index removes it (89)', (L) => {
  const D = mod('xprov-decline.cjs');
  const CH = mod('xprov-consent-hits.cjs');
  const C = mod('xprov-common.cjs');
  const X = mod('xprov.cjs');
  const s = xscene('decline');
  const repo = s.join('repo');
  const head = gitRepo(repo, [['PLAN.md', '# plan\n']]);
  const key = C.commonDirOf(repo);
  const ctx = { root: repo, workPath: repo, gate: 'plan-review-xprov', wave: null, lane: null, phase: 'p1', planPath: path.join(repo, 'PLAN.md'), indexPath: s.join('index.json') };
  fs.writeFileSync(ctx.indexPath, '[]\n');
  fs.mkdirSync(s.xh, { mode: 0o700 });
  CH.writeHits('snap-char', { version: 1, snapshot: 'snap-char', repo_key: key, commit: head, hits: [{ path: 'a.txt', rule: 'r', line: 1, column: 1 }], ts: 't' });
  const ok = capture(() => D.decline(ctx, { scan: 'snap-char' }));
  L.push(`success: ok ${ok.value && ok.value.ok} ${ok.threw || ''} artifacts ${JSON.stringify(tree(X.artifactsDir(path.basename(path.dirname(key)))).map((x) => x.replace(/\d{10,}/, '<ms>')))}`);
  fs.writeFileSync(ctx.indexPath, 'not json');
  const bad = capture(() => D.decline(ctx, { scan: 'snap-char' }));
  L.push(`unreadable index: ${JSON.stringify(bad.value && { ok: bad.value.ok, refused: bad.value.refused, detail: bad.value.detail })} ${bad.threw || ''}`);
  L.push(`artifacts after: ${JSON.stringify(tree(X.artifactsDir(path.basename(path.dirname(key)))).map((x) => x.replace(/\d{10,}/, '<ms>')))}`);
  const stale = capture(() => D.decline(ctx, { scan: 'snap-nothere' }));
  L.push(`unknown scan: ${JSON.stringify(stale.value && { refused: stale.value.refused })}`);
});

sec('xprov-request-store.cjs write (72): success, a failed marker write removes the run dir, an off-format marker writes nothing', (L) => {
  const RS = mod('xprov-request-store.cjs');
  const X = mod('xprov.cjs');
  const A = mod('xprov-artifacts.cjs');
  const s = xscene('reqstore');
  const root = s.join('repo');
  fs.mkdirSync(root);
  const marker = { version: 1, kind: 'owner_requested', gate: 'plan-review-xprov', question_hash: HEX64, audit: HEX64, tool_use_id: 't', session_id: 's', answered_at: 'a', claimed_at: 'c', phase: 'p', head: SHA40, repo: 'r', plan_sha256: HEX64 };
  const base = X.artifactsDir(A.repoSlug(root));
  const w = RS.write(root, marker);
  L.push(`success: ${path.basename(w.file)} dir kept ${JSON.stringify(tree(base).map((x) => x.replace(/\d{10,}-[0-9a-f]+/, '<run>')))}`);
  const err = withPatched(fs, 'writeFileSync', () => { throw Object.assign(new Error('disk full injected'), { code: 'ENOSPC' }); }, () => capture(() => RS.write(root, marker)));
  L.push(`marker write fails: threw ${err.threw}; base ${JSON.stringify(tree(base).map((x) => x.replace(/\d{10,}-[0-9a-f]+/, '<run>')))}`);
  const off = capture(() => RS.write(root, { ...marker, kind: 'x' }));
  L.push(`off-format marker: threw ${off.threw}; base entries ${tree(base).length}`);
});

sec('xprov-consent-request.cjs writeRecords (207): success, a malformed index removes the run dir', (L) => {
  const R = mod('xprov-consent-request.cjs');
  const X = mod('xprov.cjs');
  const A = mod('xprov-artifacts.cjs');
  const s = xscene('writerecords');
  const root = s.join('repo');
  fs.mkdirSync(root);
  const indexPath = s.join('x', 'index.json');
  fs.mkdirSync(path.dirname(indexPath));
  fs.writeFileSync(indexPath, '[]\n');
  const marker = { version: 1, kind: 'owner_requested', gate: 'plan-review-xprov', question_hash: HEX64, audit: HEX64, tool_use_id: 't', session_id: 's', answered_at: 'a', claimed_at: 'c', phase: 'p', head: SHA40, repo: 'r', plan_sha256: HEX64 };
  const b = { root, key: 'r', gate: 'plan-review-xprov', phase: 'p', phaseCtx: { indexPath } };
  const base = X.artifactsDir(A.repoSlug(root));
  const ok = capture(() => R.writeRecords(b, marker, 'ts'));
  L.push(`success: ok ${ok.value && ok.value.ok} ${ok.threw || ''} run dirs ${tree(base).filter((x) => x.startsWith('d ')).length} index rows ${JSON.parse(fs.readFileSync(indexPath, 'utf8')).length}`);
  fs.writeFileSync(indexPath, 'not json');
  const bad = capture(() => R.writeRecords(b, marker, 'ts'));
  L.push(`malformed index: ok ${bad.value && bad.value.ok} reason ${bad.value && bad.value.reason} ${bad.threw || ''} run dirs ${tree(base).filter((x) => x.startsWith('d ')).length}`);
});

sec('xprov-consent-hits.cjs writeHits (94) and xprov-scan-records.cjs write/remove/sweep (90, 135, 158)', (L) => {
  const CH = mod('xprov-consent-hits.cjs');
  const SR = mod('xprov-scan-records.cjs');
  const s = xscene('records');
  const dir = path.join(s.xh, 'scan-records');
  const hits = { version: 1, snapshot: 'snap-a', repo_key: 'k', commit: SHA40, hits: [], ts: 't' };
  const p = CH.writeHits('snap-a', hits);
  L.push(`writeHits: ${path.basename(p)} tree ${JSON.stringify(tree(dir))}`);
  const e = withPatched(fs, 'renameSync', () => { throw new Error('rename injected'); }, () => capture(() => CH.writeHits('snap-b', { ...hits, snapshot: 'snap-b' })));
  L.push(`writeHits with a failing rename: threw ${e.threw}; tree ${JSON.stringify(tree(dir))}`);
  const rec = { version: 1, snapshot: 'snap-r', repo_key: 'k', commit: SHA40, base: null, tree: 't', index_sha256: 'i', status_sha256: 's', content_sha256: 'c', git_meta_sha256: 'g', diff_sha256: null, inputs: {}, gitleaks: false, nonce: 'c'.repeat(32), ts: 't' };
  SR.writeScanRecord('snap-r', rec);
  const e2 = withPatched(fs, 'renameSync', () => { throw new Error('rename injected'); }, () => capture(() => SR.writeScanRecord('snap-q', { ...rec, snapshot: 'snap-q' })));
  L.push(`writeScanRecord with a failing rename: threw ${e2.threw}; tree ${JSON.stringify(tree(dir))}`);
  L.push(`removeScanRecord present ${SR.removeScanRecord('snap-r')}, again ${SR.removeScanRecord('snap-r')}`);
  fs.mkdirSync(path.join(dir, 'snap-dirrec.json'));
  L.push(`removeScanRecord of a directory ${SR.removeScanRecord('snap-dirrec')} tree ${JSON.stringify(tree(dir))}`);
  rmTree(path.join(dir, 'snap-dirrec.json'));
  for (const n of ['snap-old', 'snap-gone', 'snap-keep']) fs.writeFileSync(path.join(dir, `${n}.json`), '{}');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  aged(path.join(dir, 'snap-old.json'), 40 * 24 * 3600 * 1000);
  const sw = SR.sweepScanRecords(30, (b) => b !== 'snap-gone', Date.now());
  L.push(`sweep: removed ${JSON.stringify(sw.removed.map((x) => path.basename(x)))} kept ${JSON.stringify(sw.kept.map((x) => path.basename(x)))} tree ${JSON.stringify(tree(dir))}`);
});

sec('xprov-delta.cjs cleanup (156) and xprov-recover.cjs removePlugins (254)', (L) => {
  const DL = mod('xprov-delta.cjs');
  const RC = mod('xprov-recover.cjs');
  const s = xscene('delta-recover');
  fs.mkdirSync(s.join('dl', 'sub'), { recursive: true });
  fs.writeFileSync(s.join('dl', 'PLAN.md'), 'x');
  DL.cleanup({ dir: s.join('dl') });
  DL.cleanup({ dir: s.join('dl') });
  DL.cleanup(null);
  DL.cleanup({});
  L.push(`cleanup: ${JSON.stringify(tree(s.dir))}`);
  fs.mkdirSync(s.join('h1', 'plugins', 'p'), { recursive: true });
  fs.writeFileSync(s.join('h1', 'plugins', 'p', 'f'), 'x');
  fs.writeFileSync(s.join('h1', 'keep'), 'x');
  L.push(`removePlugins present ${RC.removePlugins(s.join('h1'))}, again ${RC.removePlugins(s.join('h1'))} tree ${JSON.stringify(tree(s.join('h1')))}`);
  fs.mkdirSync(s.join('h2'));
  fs.mkdirSync(s.join('target'));
  fs.writeFileSync(s.join('target', 'precious'), 'x');
  fs.symlinkSync(s.join('target'), s.join('h2', 'plugins'));
  L.push(`removePlugins on a link ${RC.removePlugins(s.join('h2'))} link kept ${fs.lstatSync(s.join('h2', 'plugins')).isSymbolicLink()} target kept ${fs.existsSync(s.join('target', 'precious'))}`);
  fs.mkdirSync(s.join('h3'));
  fs.writeFileSync(s.join('h3', 'plugins'), 'file');
  L.push(`removePlugins on a file ${RC.removePlugins(s.join('h3'))} tree ${JSON.stringify(tree(s.join('h3')))}`);
});

sec('xprov-run.cjs: removeRunHome (393), resetSystemSkills (482), removeRunDir (573), revertSnapshot git clean (355)', (L) => {
  const R = mod('xprov-run.cjs');
  const s = xscene('run');
  fs.mkdirSync(s.xh, { mode: 0o700 });
  for (const n of ['run-home-abc', 'plain-dir']) { fs.mkdirSync(path.join(s.xh, n)); fs.writeFileSync(path.join(s.xh, n, 'f'), 'x'); }
  R.removeRunHome(path.join(s.xh, 'run-home-abc'));
  R.removeRunHome(path.join(s.xh, 'plain-dir'));
  R.removeRunHome(s.join('home'));
  R.removeRunHome(null);
  L.push(`removeRunHome: ${JSON.stringify(tree(s.xh))} home kept ${fs.existsSync(s.join('home'))}`);
  const P = loadPriv('xprov-run.cjs', ['resetSystemSkills', 'removeRunDir', 'revertSnapshot']);
  const ch = s.join('codex');
  fs.mkdirSync(path.join(ch, 'skills', '.system', 'x'), { recursive: true });
  fs.writeFileSync(path.join(ch, 'skills', '.system', 'x', 'SKILL.md'), 'x');
  fs.mkdirSync(path.join(ch, 'skills', 'mine'));
  fs.writeFileSync(path.join(ch, 'auth.json'), '{}');
  process.env.A1_XPROV_CODEX_HOME = ch;
  L.push(`resetSystemSkills: ${JSON.stringify(P.resetSystemSkills())} tree ${JSON.stringify(tree(ch))}`);
  L.push(`resetSystemSkills again: ${JSON.stringify(P.resetSystemSkills())}`);
  fs.symlinkSync(s.join('home'), path.join(ch, 'skills', 'link'));
  L.push(`with a symlink in the home: ${JSON.stringify(P.resetSystemSkills())} tree ${JSON.stringify(tree(ch))}`);
  const art = s.join('art');
  for (const n of ['claudex-1', 'other-1']) { fs.mkdirSync(path.join(art, n), { recursive: true }); fs.writeFileSync(path.join(art, n, 'f'), 'x'); }
  fs.writeFileSync(path.join(art, 'claudex-file'), 'x');
  P.removeRunDir(path.join(art, 'claudex-1'), art);
  P.removeRunDir(path.join(art, 'other-1'), art);
  P.removeRunDir(path.join(art, 'claudex-file'), art);
  P.removeRunDir(s.join('claudex-outside'), art);
  P.removeRunDir(null, art);
  L.push(`removeRunDir: ${JSON.stringify(tree(art))}`);
  const snap = s.join('snap');
  gitRepo(snap, [['t.txt', 'tracked\n'], ['.gitignore', 'ign.log\n']]);
  fs.writeFileSync(path.join(snap, 't.txt'), 'changed\n');
  fs.writeFileSync(path.join(snap, 'new.txt'), 'u');
  fs.writeFileSync(path.join(snap, 'ign.log'), 'i');
  fs.mkdirSync(path.join(snap, 'newdir', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(snap, 'newdir', 'deep', 'f'), 'u');
  P.revertSnapshot(snap);
  L.push(`revertSnapshot: t.txt = ${JSON.stringify(fs.readFileSync(path.join(snap, 't.txt'), 'utf8'))} tree ${JSON.stringify(tree(snap).filter((x) => !x.includes('.git/') && x !== 'd .git/'))}`);
  P.revertSnapshot(s.join('not-a-repo'));
  L.push('revertSnapshot on a missing dir: no throw');
});

sec('xprov-snapshot.cjs: removeDir (125), stripRepoLocal (567), runnerLikeGit (648), gitleaksBlobs (729); xprov-snapshot-exclude.cjs noteInputs (139)', (L) => {
  const SN = mod('xprov-snapshot.cjs');
  const EX = mod('xprov-snapshot-exclude.cjs');
  const s = xscene('snapshot');
  fs.mkdirSync(s.join('d', 'sub'), { recursive: true });
  fs.writeFileSync(s.join('d', 'sub', 'f'), 'x');
  SN.removeDir(s.join('d'));
  SN.removeDir(s.join('d'));
  SN.removeDir(s.join('nodir', 'x'));
  L.push(`removeDir: ${JSON.stringify(tree(s.dir))}`);
  const P = loadPriv('xprov-snapshot.cjs', ['stripRepoLocal', 'runnerLikeGit', 'gitleaksBlobs']);
  const sn = s.join('sn');
  fs.mkdirSync(path.join(sn, '.codex', 'c'), { recursive: true });
  fs.mkdirSync(path.join(sn, '.agents'));
  fs.writeFileSync(path.join(sn, 'AGENTS.md'), 'x');
  fs.writeFileSync(path.join(sn, 'README.md'), 'x');
  L.push(`stripRepoLocal: ${JSON.stringify(P.stripRepoLocal(sn))} tree ${JSON.stringify(tree(sn))}`);
  L.push(`stripRepoLocal again: ${JSON.stringify(P.stripRepoLocal(sn))}`);
  const repo = s.join('repo');
  gitRepo(repo, [['a.txt', 'a\n']]);
  const before = tree(s.tmp).length;
  const g = P.runnerLikeGit(repo, ['rev-parse', '--is-inside-work-tree']);
  L.push(`runnerLikeGit: status ${g.status} stdout ${JSON.stringify(String(g.stdout).trim())} tmp entries ${tree(s.tmp).length - before}`);
  L.push(`runnerLikeGit on a missing dir: status ${P.runnerLikeGit(s.join('missing'), ['status']).status !== 0 ? 'nonzero' : 'zero'} tmp entries ${tree(s.tmp).length - before}`);
  P.gitleaksBlobs([{ path: 'a/b.txt', buf: Buffer.from('hello') }, { path: 'c.txt', buf: Buffer.from('x') }]);
  L.push(`gitleaksBlobs: tmp entries ${tree(s.tmp).length - before}`);
  const ni = EX.noteInputs([{ key: 'other', source: 'x', label: 'o' }], [{ path: 'a.txt' }, { path: 'a.txt' }]);
  L.push(`noteInputs: note ${fs.readFileSync(ni.inputs.find((i) => i.key === 'feedback').source, 'utf8').trim()} tmp ${JSON.stringify(tree(s.tmp).filter((x) => !x.startsWith('d a1-xprov-githome')))}`);
  ni.cleanup();
  ni.cleanup();
  L.push(`after cleanup (twice): tmp entries ${tree(s.tmp).length - before}`);
});

sec('xprov-snapshot-exclude.cjs excludeFromClone (85, 89, 104): work-tree file, loose objects and old packs go', (L) => {
  const EX = mod('xprov-snapshot-exclude.cjs');
  const s = xscene('exclude');
  const src = s.join('src');
  const head = gitRepo(src, [['keep.txt', 'keep\n'], ['secret.txt', 'secret-value\n']]);
  const clone = s.join('clone');
  const c = run(s.dir, 'git', ['clone', '-q', src, clone]);
  L.push(`clone status ${c.status}`);
  const r = EX.excludeFromClone(clone, ['secret.txt'], [head]);
  L.push(`result ${JSON.stringify(r)}`);
  L.push(`work tree: ${JSON.stringify(tree(clone).filter((x) => !x.startsWith('d .git') && !x.startsWith('f .git') && !x.startsWith('l .git')))}`);
  const loose = tree(path.join(clone, '.git', 'objects')).filter((x) => /^d [0-9a-f]{2}\/$/.test(x));
  const packs = tree(path.join(clone, '.git', 'objects', 'pack')).map((x) => x.replace(/pack-[0-9a-f]+/, 'pack-<id>'));
  L.push(`loose object dirs left ${loose.length}; pack files ${JSON.stringify(packs)}`);
  const miss = EX.excludeFromClone(clone, ['nothere.txt'], [head]);
  L.push(`path without a blob: ${JSON.stringify(miss)}`);
});

sec('xprov-consent-record.cjs revokeConsent (253): .a1/xprov.json handling', (L) => {
  const CR = mod('xprov-consent-record.cjs');
  const s = xscene('revoke');
  const repo = s.join('repo');
  gitRepo(repo, [['a.txt', 'a\n']]);
  fs.mkdirSync(path.join(repo, '.a1'));
  fs.writeFileSync(path.join(repo, '.a1', 'xprov.json'), '{"external_review":"allowed"}\n');
  const r = capture(() => CR.revokeConsent({ root: repo, now: '2026-01-01T00:00:00.000Z' }));
  L.push(`revoke: ${JSON.stringify(r.value && { ok: r.value.ok, refused: r.value.refused, reason: r.value.reason, changed: r.value.changed, removed: r.value.removed })} ${r.threw || ''} exit ${r.exit}`);
  L.push(`.a1 after: ${JSON.stringify(tree(path.join(repo, '.a1')))} home: ${JSON.stringify(tree(s.xh).map((x) => x.replace(/\d{10,}/, '<ms>')))}`);
});

finish();
