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
  const dl = path.join(s.tmp, 'a1-xprov-delta-char'); // the delta dir is a mkdtemp child of TMPDIR (spec 046 root register)
  fs.mkdirSync(path.join(dl, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dl, 'PLAN.md'), 'x');
  DL.cleanup({ dir: dl });
  DL.cleanup({ dir: dl });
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
  const snap = path.join(s.tmp, 'snap'); // revertSnapshot takes its root as the second argument (default: the snapshots root)
  gitRepo(snap, [['t.txt', 'tracked\n'], ['.gitignore', 'ign.log\n']]);
  fs.writeFileSync(path.join(snap, 't.txt'), 'changed\n');
  fs.writeFileSync(path.join(snap, 'new.txt'), 'u');
  fs.writeFileSync(path.join(snap, 'ign.log'), 'i');
  fs.mkdirSync(path.join(snap, 'newdir', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(snap, 'newdir', 'deep', 'f'), 'u');
  P.revertSnapshot(snap, s.tmp);
  L.push(`revertSnapshot: t.txt = ${JSON.stringify(fs.readFileSync(path.join(snap, 't.txt'), 'utf8'))} tree ${JSON.stringify(tree(snap).filter((x) => !x.includes('.git/') && x !== 'd .git/'))}`);
  P.revertSnapshot(path.join(s.tmp, 'not-a-repo'), s.tmp);
  L.push('revertSnapshot on a missing dir: no throw');
});

sec('xprov-snapshot.cjs: removeDir (125), stripRepoLocal (567), runnerLikeGit (648), gitleaksBlobs (729); xprov-snapshot-exclude.cjs noteInputs (139)', (L) => {
  const SN = mod('xprov-snapshot.cjs');
  const EX = mod('xprov-snapshot-exclude.cjs');
  const s = xscene('snapshot');
  const rd = path.join(s.tmp, 'd'); // removeDir takes its root as the second argument (default: the snapshots root)
  fs.mkdirSync(path.join(rd, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(rd, 'sub', 'f'), 'x');
  SN.removeDir(rd, s.tmp);
  SN.removeDir(rd, s.tmp);
  SN.removeDir(path.join(s.tmp, 'nodir', 'x'), s.tmp);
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
  fs.writeFileSync(s.join('unreachable.bin'), 'unreachable loose object\n');
  run(clone, 'git', ['hash-object', '-w', s.join('unreachable.bin')]); // a loose object no pack holds: purgeObjects removes its dir (xprov-snapshot-exclude.cjs:89)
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

// ---- site-level hostile tests (spec 046 Wave 6): every guard call of the xprov group that a real exported (or loaded private) function can
// reach with an out-of-root or protected target. The REAL function runs; the guard must refuse with one `FAIL rm-guard:` line and the canary
// must stay. Two hostile shapes: the root is the protected fake owner HOME (a root the caller may never delete in), or the target lies
// outside the named root. In-root behaviour is the golden transcript above (a wrong root refuses an in-root target there and turns it red).
// Not reachable by a function call (named in the evidence): xprov-gate.cjs:512 and xprov-run.cjs:877 (inside a full gate / runner call).
const SITE_ENV = ['TMPDIR', 'HOME', 'CODEX_HOME', 'A1_XPROV_CODEX_HOME', 'PATH'];
function site(name, fn) {
  const saved = SITE_ENV.map((k) => process.env[k]);
  try { fn(); } catch (e) { check(`xprov site ${name}: harness`, false, e && e.message ? e.message : String(e)); }
  SITE_ENV.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
}
// run `fn` (it must throw or log the refusal) and assert the refusal; `kept` says whether the canary is still there
function refusedWith(name, reason, thrown, fn, kept) {
  const r = capture(fn);
  check(`xprov site ${name}: one FAIL rm-guard line, reason ${reason}`, r.stderr.split('\n').filter((l) => l.startsWith('FAIL rm-guard:')).length >= 1 && r.stderr.includes(`reason=${reason}`), `stderr ${JSON.stringify(r.stderr.slice(0, 300))} threw ${r.threw}`);
  if (thrown) check(`xprov site ${name}: the caller sees E_RM_GUARD`, /^E_RM_GUARD /.test(r.threw || ''), `threw ${r.threw}`);
  check(`xprov site ${name}: the canary stays`, kept(), 'the canary is gone');
}
const plant = (dir, rel) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'canary'); return f; };

site('xprov-delta.cjs cleanup (156): a delta dir outside TMPDIR', () => {
  const DL = mod('xprov-delta.cjs');
  const s = xscene('site-delta');
  const c = plant(s.join('victim'), 'f');
  refusedWith('delta cleanup', 'target-outside-root', true, () => DL.cleanup({ dir: s.join('victim') }), () => fs.existsSync(c));
});

site('xprov-snapshot.cjs removeDir (125): a dir outside the given base', () => {
  const SN = mod('xprov-snapshot.cjs');
  const s = xscene('site-removedir');
  const c = plant(s.join('victim'), 'f');
  refusedWith('snapshot removeDir', 'target-outside-root', false, () => SN.removeDir(s.join('victim'), s.tmp), () => fs.existsSync(c));
});

site('xprov-run.cjs revertSnapshot (355): a repo outside the base keeps its edits and its untracked files', () => {
  const s = xscene('site-revert');
  const P = loadPriv('xprov-run.cjs', ['revertSnapshot', 'removeRunDir', 'resetSystemSkills']);
  const repo = s.join('repo');
  gitRepo(repo, [['t.txt', 'tracked\n']]);
  fs.writeFileSync(path.join(repo, 't.txt'), 'changed\n');
  const u = plant(repo, 'untracked.txt');
  refusedWith('revertSnapshot', 'target-outside-root', true, () => P.revertSnapshot(repo, s.tmp), () => fs.existsSync(u) && fs.readFileSync(path.join(repo, 't.txt'), 'utf8') === 'changed\n');
  const defaultRoot = capture(() => P.revertSnapshot(repo));
  check('xprov site revertSnapshot: the default root (absent snapshots root) cleans nothing', fs.existsSync(u) && defaultRoot.stderr === '', defaultRoot.stderr);
  const run = plant(s.home, 'claudex-1/f');
  refusedWith('removeRunDir in the protected home', 'root-protected', true, () => P.removeRunDir(path.join(s.home, 'claudex-1'), s.home), () => fs.existsSync(run));
  const sk = plant(s.home, 'skills/.system/x/SKILL.md');
  process.env.A1_XPROV_CODEX_HOME = s.home;
  refusedWith('resetSystemSkills with the review home = the owner HOME', 'root-protected', true, () => P.resetSystemSkills(), () => fs.existsSync(sk));
});

site('xprov-recover.cjs removePlugins (254): a review home that is the owner HOME', () => {
  const RC = mod('xprov-recover.cjs');
  const s = xscene('site-plugins');
  const c = plant(s.home, 'plugins/p/f');
  refusedWith('removePlugins', 'root-protected', true, () => RC.removePlugins(s.home), () => fs.existsSync(c));
});

site('xprov-artifacts.cjs sweepDirs (174): a sweep over the protected HOME', () => {
  const { sweepDirs } = loadPriv('xprov-artifacts.cjs', ['sweepDirs']);
  const s = xscene('site-sweep');
  const c = plant(s.home, 'claudex-old/f');
  refusedWith('sweepDirs', 'root-protected', true, () => sweepDirs(s.home, 'claudex-', Date.now() + 1e7), () => fs.existsSync(c));
});

site('xprov-snapshot.cjs stripRepoLocal (567): a snapshot dir that is the protected HOME', () => {
  const { stripRepoLocal } = loadPriv('xprov-snapshot.cjs', ['stripRepoLocal']);
  const s = xscene('site-strip');
  const c = plant(s.home, '.codex/c/f');
  refusedWith('stripRepoLocal', 'root-protected', true, () => stripRepoLocal(s.home), () => fs.existsSync(c));
});

site('audit lock (227 248 250 252 286 293): a lock dir that is the protected owner HOME', () => {
  const AU = mod('xprov-audit.cjs');
  const s = xscene('site-audit');
  refusedWith('withLock in the protected HOME', 'root-protected', true, () => AU.withLock(s.home, () => 'body'), () => fs.readdirSync(s.home).length >= 1);
  const lock = path.join(s.home, AU.LOCK_FILE);
  fs.writeFileSync(lock, 'dead');
  aged(lock, 3600 * 1000);
  const obs = fs.lstatSync(lock);
  refusedWith('takeoverStale in the protected HOME', 'root-protected', true, () => AU.takeoverStale(lock, obs), () => fs.readdirSync(s.home).some((n) => n.includes('.stale.')));
  const other = s.join('other-store'); // a lock dir that is not below the xprov home works (the ux-gate store uses withLock this way)
  fs.mkdirSync(other);
  check('xprov site withLock: a lock dir outside the xprov home still locks and releases', AU.withLock(other, () => 'ok') === 'ok' && fs.readdirSync(other).length === 0, JSON.stringify(fs.readdirSync(other)));
});

site('TMPDIR is the owner HOME: tmp-rooted cleanups refuse and keep their dir (xprov-snapshot-exclude 139, xprov-snapshot 538 648 729)', () => {
  const EX = mod('xprov-snapshot-exclude.cjs');
  const SN = mod('xprov-snapshot.cjs');
  const s = xscene('site-tmp-home');
  const P = loadPriv('xprov-snapshot.cjs', ['runnerLikeGit', 'gitleaksBlobs']);
  process.env.TMPDIR = s.home;
  const leftover = (prefix) => () => fs.readdirSync(s.home).some((n) => n.startsWith(prefix));
  const ni = EX.noteInputs([], [{ path: 'a.txt' }]);
  refusedWith('noteInputs cleanup', 'root-protected', true, () => ni.cleanup(), leftover('a1-xprov-excl-'));
  const repo = s.join('repo');
  gitRepo(repo, [['a.txt', 'a\n']]);
  refusedWith('runnerLikeGit', 'root-protected', true, () => P.runnerLikeGit(repo, ['status']), leftover('a1-xprov-githome-'));
  refusedWith('gitleaksBlobs', 'root-protected', true, () => P.gitleaksBlobs([{ path: 'a.txt', buf: Buffer.from('x') }]), leftover('a1-xprov-base-'));
  const bin = s.join('bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gitleaks'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // a stub: no real scanner, no network
  process.env.PATH = `${bin}:${process.env.PATH}`;
  refusedWith('gitleaksScan', 'root-protected', true, () => SN.gitleaksScan(repo), leftover('a1-xprov-gl-'));
});

site('xprov-consent-decline.cjs declineLocked (134): a failed marker write removes the half-made run dir below the artifacts base', () => {
  const R = mod('xprov-consent-record.cjs');
  const X = mod('xprov.cjs');
  const A = mod('xprov-artifacts.cjs');
  const { declineLocked } = loadPriv('xprov-consent-decline.cjs', ['declineLocked']);
  const s = xscene('site-declinelocked');
  const root = s.join('repo');
  fs.mkdirSync(root);
  const indexPath = s.join('x', 'index.json');
  fs.mkdirSync(path.dirname(indexPath));
  fs.writeFileSync(indexPath, '[]\n');
  const b = { key: 'k', planSha: HEX64, head: SHA40, question: { hash: HEX64 }, phaseCtx: { indexPath, phase: 'p' } };
  const claim = () => ({ ok: true, marker: { tool_use_id: 't', session_id: 's', answer: { at: 'a' } } });
  const base = X.artifactsDir(A.repoSlug(root));
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const fail = () => { throw Object.assign(new Error('disk full injected'), { code: 'ENOSPC' }); };
  const r = withPatched(R, 'claimDecision', claim, () => withPatched(fs, 'writeFileSync', fail, () => capture(() => declineLocked({ root }, b))));
  check('xprov site declineLocked: the failed write is a refusal, not a throw', r.threw === undefined && r.value && r.value.reason === 'decline_unwritable', `value ${JSON.stringify(r.value)} threw ${r.threw} stderr ${r.stderr.slice(0, 200)}`);
  check('xprov site declineLocked: the half-made run dir is gone, the base stays', fs.existsSync(base) && fs.readdirSync(base).length === 0, JSON.stringify(fs.readdirSync(base)));
});

finish();
