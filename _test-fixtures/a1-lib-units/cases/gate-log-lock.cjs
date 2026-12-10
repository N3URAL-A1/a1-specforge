'use strict';

// gate-log-lock.cjs (spec 037, FR-021): gate-log.cjs reads A1_GATE_LOG_LOCK_DIR for the lock location. The value is
// honoured only together with A1_OUTER_SANDBOX=1 and only when it is an absolute path, its parent is a writable
// directory and nothing but a directory owned by this user (a held or stale lock: waited for or stolen like the
// default one) lies at the path; anything else is ignored and the default <common .git>/a1-gate-log.lock.d applies.
// The mkdir/rename/rmdir protocol is unchanged. An EROFS while writing info/exclude is skipped with one stderr note.
//
// The cases drive the real appendGateLine; the lock directories it creates are observed by wrapping fs.mkdirSync
// (the module calls it through the fs object), never by a copy of the logic.
// Measured red (each re-inserted, see the wave report): ignore the env var (GL1, GL8); accept a relative path (GL2);
// fall back for an existing directory (GL3, GL3i, GL9b); drop the no-symlink check (GL3b); drop the owner check (GL3g);
// honour the override without A1_OUTER_SANDBOX=1 (GL10); drop the parent-writable check (GL4, GL4b);
// change the default name (GL5, GL6); let EROFS on info/exclude escape (GL11).

const fs = require('fs');
const { spawn } = require('child_process');
const path = require('path');
const { check, eq, done } = require('../lib.cjs');

const LIB = process.argv[2];
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = mkWork('gate-log-lock'); // a fresh dir below this process's own guarded root (deleted at exit)
const G = require(path.join(LIB, 'gate-log.cjs'));

const ENV = 'A1_GATE_LOG_LOCK_DIR';
const DEFAULT_NAME = 'a1-gate-log.lock.d';
const STALE_AGE_MS = 120000;
const PATTERN = '.a1/phases/*/gate-log.jsonl';
let seq = 0;

// fresh repo root + common dir (exclude pattern already present, as after the first gate run)
function mkRepo() {
  seq += 1;
  const dir = path.join(WORK, `r${seq}`);
  const root = path.join(dir, 'wt');
  const common = path.join(dir, 'common');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(common, 'info'), { recursive: true });
  fs.writeFileSync(path.join(common, 'info', 'exclude'), `${PATTERN}\n`);
  return { dir, root, common, log: path.join(root, '.a1', 'phases', 'pr-1', 'gate-log.jsonl') };
}

// appends one line with ENV set to `override` (undefined = unset) and A1_OUTER_SANDBOX=1 (unless sandbox === false);
// returns the lock dirs that were created
function append(repo, override, sandbox = true) {
  const saved = process.env[ENV];
  const savedSbx = process.env.A1_OUTER_SANDBOX;
  if (override === undefined) delete process.env[ENV]; else process.env[ENV] = override;
  if (sandbox) process.env.A1_OUTER_SANDBOX = '1'; else delete process.env.A1_OUTER_SANDBOX;
  const made = [];
  const realMkdir = fs.mkdirSync;
  fs.mkdirSync = function patched(p, ...rest) {
    if (typeof p === 'string' && p.endsWith('.lock.d')) made.push(p);
    return realMkdir.call(fs, p, ...rest);
  };
  try {
    G.appendGateLine({ root: repo.root, commonDir: repo.common, scope: 'pr-1', gateId: 'merge-check', verdict: 'pass', exitCode: 0, headSha: 'abc' });
  } finally {
    fs.mkdirSync = realMkdir;
    if (saved === undefined) delete process.env[ENV]; else process.env[ENV] = saved;
    if (savedSbx === undefined) delete process.env.A1_OUTER_SANDBOX; else process.env.A1_OUTER_SANDBOX = savedSbx;
  }
  return made;
}

const lines = (repo) => fs.readFileSync(repo.log, 'utf8').split('\n').filter((l) => l !== '').length;

// GL1: valid override (absolute, not existing, writable parent): locked there, removed after release, default untouched
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'elsewhere', DEFAULT_NAME);
  fs.mkdirSync(path.dirname(lock));
  const made = append(r, lock);
  eq('GL1 valid override: the lock dir that was created is the override', made, [lock]);
  check('GL1a valid override: the lock dir is removed after release', !fs.existsSync(lock));
  check('GL1b valid override: the default lock location was never used', !fs.existsSync(path.join(r.common, DEFAULT_NAME)));
  eq('GL1c valid override: the gate line was appended', lines(r), 1);
}

// GL2: relative path ignored
{
  const r = mkRepo();
  const cwd = process.cwd();
  fs.mkdirSync(path.join(r.dir, 'rel-lock')); // the relative parent exists and is writable: only the absolute-path rule can reject it
  process.chdir(r.dir);
  let made;
  try { made = append(r, `rel-lock/${DEFAULT_NAME}`); } finally { process.chdir(cwd); }
  eq('GL2 relative override ignored: default lock used', made, [path.join(r.common, DEFAULT_NAME)]);
  check('GL2a relative override: nothing created at the relative path', fs.readdirSync(path.join(r.dir, 'rel-lock')).length === 0);
  eq('GL2b relative override: line appended', lines(r), 1);
}
{
  const r = mkRepo();
  eq('GL2c empty override ignored: default lock used', append(r, ''), [path.join(r.common, DEFAULT_NAME)]);
}

// GL3: an existing directory at the override IS a lock (held or stale): it is never skipped for the default.
// A stale one (old, dead owner) is stolen by the normal logic and the override is used.
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'existing.lock.d');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner'), '99999:dead');
  const old = new Date(Date.now() - STALE_AGE_MS);
  fs.utimesSync(lock, old, old);
  const made = append(r, lock);
  eq('GL3 stale lock dir at the override: stolen, only the override is ever locked (mkdir tried, EEXIST, stolen, mkdir again)', [...new Set(made)], [lock]);
  eq('GL3a the gate line was appended', lines(r), 1);
  check('GL3d the default location was never used', !fs.existsSync(path.join(r.common, DEFAULT_NAME)));
}
// an existing entry that is not a directory is ignored (default lock used), and left untouched
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'file.lock.d');
  fs.writeFileSync(lock, 'x');
  eq('GL3e a regular file at the override: ignored, default lock used', append(r, lock), [path.join(r.common, DEFAULT_NAME)]);
  check('GL3f the file is left in place', fs.readFileSync(lock, 'utf8') === 'x');
}
// a directory owned by someone else is ignored (the uid check uses the real stat of the real directory)
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'foreign.lock.d');
  fs.mkdirSync(lock);
  const realUid = process.getuid;
  process.getuid = () => realUid.call(process) + 1;
  let made;
  let err = null;
  try { made = append(r, lock); } catch (e) { err = e; } finally { process.getuid = realUid; }
  eq(`GL3g a lock dir owned by another user: ignored, default lock used${err ? ` (threw: ${err.message})` : ''}`, made, [path.join(r.common, DEFAULT_NAME)]);
  check('GL3h the foreign dir is left in place', fs.existsSync(lock));
}
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'dangling.lock.d');
  fs.symlinkSync(path.join(r.dir, 'nowhere'), lock);
  let made;
  let err = null;
  try { made = append(r, lock); } catch (e) { err = e; }
  eq(`GL3b dangling symlink at the override ignored: default lock used${err ? ` (threw: ${err.message})` : ''}`, made, [path.join(r.common, DEFAULT_NAME)]);
  check('GL3c the symlink is left in place', fs.lstatSync(lock).isSymbolicLink());
}

// GL4: parent not writable (or not there) -> ignored
{
  const r = mkRepo();
  const parent = path.join(r.dir, 'ro-parent');
  fs.mkdirSync(parent);
  fs.chmodSync(parent, 0o555);
  let writable = true;
  try { fs.accessSync(parent, fs.constants.W_OK); } catch (_e) { writable = false; }
  if (writable) {
    console.log('PASS  GL4 (skipped: this user ignores directory modes)');
    console.log('PASS  GL4a (skipped: this user ignores directory modes)');
  } else {
    const made = append(r, path.join(parent, DEFAULT_NAME));
    eq('GL4 unwritable parent ignored: default lock used', made, [path.join(r.common, DEFAULT_NAME)]);
    check('GL4a the unwritable parent stays empty', fs.readdirSync(parent).length === 0);
  }
  fs.chmodSync(parent, 0o755);
}
{
  const r = mkRepo();
  const made = append(r, path.join(r.dir, 'no-such-parent', DEFAULT_NAME));
  eq('GL4b missing parent ignored: default lock used', made, [path.join(r.common, DEFAULT_NAME)]);
}
{
  const r = mkRepo();
  const file = path.join(r.dir, 'a-file');
  fs.writeFileSync(file, 'x');
  eq('GL4c parent is a file: ignored, default lock used', append(r, path.join(file, DEFAULT_NAME)), [path.join(r.common, DEFAULT_NAME)]);
}

// GL5/GL6: default unchanged; a stale default lock is stolen by the existing logic (default_steal_unchanged)
{
  const r = mkRepo();
  eq('GL5 no override: default lock <common .git>/a1-gate-log.lock.d', append(r, undefined), [path.join(r.common, DEFAULT_NAME)]);
  check('GL5a default lock removed after release', !fs.existsSync(path.join(r.common, DEFAULT_NAME)));
}
{
  const r = mkRepo();
  const lock = path.join(r.common, DEFAULT_NAME);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner'), '99999:dead');
  const old = new Date(Date.now() - STALE_AGE_MS);
  fs.utimesSync(lock, old, old);
  append(r, undefined);
  eq('GL6 default_steal_unchanged: a stale default lock is stolen, the line is appended', lines(r), 1);
  check('GL6a default_steal_unchanged: no lock or stale leftovers remain', fs.readdirSync(r.common).every((n) => !n.startsWith(DEFAULT_NAME)), fs.readdirSync(r.common).join(','));
}

// GL7: valid override leaves a stale default lock alone (it is never consulted)
{
  const r = mkRepo();
  const def = path.join(r.common, DEFAULT_NAME);
  fs.mkdirSync(def);
  fs.writeFileSync(path.join(def, 'owner'), '99999:dead');
  const old = new Date(Date.now() - STALE_AGE_MS);
  fs.utimesSync(def, old, old);
  const lock = path.join(r.dir, `ov-${DEFAULT_NAME}`);
  eq('GL7 valid override: only the override is locked', append(r, lock), [lock]);
  check('GL7a the default (stale) lock is neither stolen nor removed', fs.existsSync(path.join(def, 'owner')));
}

// GL8: read-only common dir (the sandbox case): append works with an override, the default location would fail
{
  const r = mkRepo();
  const lock = path.join(r.dir, `ro-${DEFAULT_NAME}`);
  fs.chmodSync(r.common, 0o555);
  fs.chmodSync(path.join(r.common, 'info'), 0o555);
  let writable = true;
  try { fs.accessSync(r.common, fs.constants.W_OK); } catch (_e) { writable = false; }
  if (writable) {
    console.log('PASS  GL8 (skipped: this user ignores directory modes)');
  } else {
    let defaultFails = false;
    try { append(r, undefined); } catch (_e) { defaultFails = true; }
    check('GL8a control: without the override a read-only common dir cannot be locked', defaultFails);
    append(r, lock);
    eq('GL8 read-only common dir plus override: the gate line is appended', lines(r), 1);
    check('GL8b the common dir stays unchanged (no entry added)', fs.readdirSync(r.common).join(',') === 'info');
  }
  fs.chmodSync(path.join(r.common, 'info'), 0o755);
  fs.chmodSync(r.common, 0o755);
}

// GL10: without A1_OUTER_SANDBOX=1 the override is ignored (a stray exported variable must not split the lock)
{
  const r = mkRepo();
  const lock = path.join(r.dir, `stray-${DEFAULT_NAME}`);
  eq('GL10 override without A1_OUTER_SANDBOX=1: ignored, default lock used', append(r, lock, false), [path.join(r.common, DEFAULT_NAME)]);
}

// GL11: EROFS while writing info/exclude is skipped with ONE stderr note, the gate line is kept; other errors are not swallowed
{
  const r = mkRepo();
  fs.writeFileSync(path.join(r.common, 'info', 'exclude'), '# nothing yet\n');
  const realAppend = fs.appendFileSync;
  const realWrite = process.stderr.write;
  const notes = [];
  fs.appendFileSync = function patched(f, ...rest) {
    if (String(f).endsWith(path.join('info', 'exclude'))) throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    return realAppend.call(fs, f, ...rest);
  };
  process.stderr.write = (chunk) => { notes.push(String(chunk)); return true; };
  let threw = null;
  try { append(r, undefined); } catch (e) { threw = e; } finally { fs.appendFileSync = realAppend; process.stderr.write = realWrite; }
  check('GL11 EROFS on info/exclude does not lose the gate line', threw === null && lines(r) === 1, threw && threw.message);
  eq('GL11a exactly one stderr note, naming info/exclude', notes.filter((n) => n.includes('info/exclude') || n.includes(path.join('info', 'exclude'))).length, 1);
}
{
  const r = mkRepo();
  fs.writeFileSync(path.join(r.common, 'info', 'exclude'), '# nothing yet\n');
  const realAppend = fs.appendFileSync;
  fs.appendFileSync = function patched(f, ...rest) {
    if (String(f).endsWith(path.join('info', 'exclude'))) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return realAppend.call(fs, f, ...rest);
  };
  let threw = null;
  try { append(r, undefined); } catch (e) { threw = e; } finally { fs.appendFileSync = realAppend; }
  check('GL11b any other error (EACCES) is not swallowed', threw !== null && threw.code === 'EACCES');
}

// GL3i/GL9: a HELD lock at the override (fresh existing dir) is waited for by a second writer in another process;
// two writers on the same override with a read-only common dir both land their line, in order.
const CHILD = `
const G = require(process.argv[1]);
G.appendGateLine({ root: process.argv[2], commonDir: process.argv[3], scope: 'pr-1', gateId: process.argv[4], verdict: 'pass', exitCode: 0, headSha: 'abc' });
`;
function child(r, gate, lock) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', CHILD, path.join(LIB, 'gate-log.cjs'), r.root, r.common, gate], {
      env: { ...process.env, [ENV]: lock, A1_OUTER_SANDBOX: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('exit', (code) => resolve({ code, err }));
  });
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

(async () => {
  {
    const r = mkRepo();
    const lock = path.join(r.dir, `held-${DEFAULT_NAME}`);
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner'), `${process.pid}:held`); // fresh: a live holder
    const c = child(r, 'merge-check', lock);
    await sleep(700);
    check('GL3i a held lock at the override: the second writer waits (no line yet, no fallback to the default lock)', !fs.existsSync(r.log) && !fs.existsSync(path.join(r.common, DEFAULT_NAME)));
    rmTree(lock); // the holder releases (guarded: only below the own root)
    const res = await c;
    eq('GL3j after the release the waiting writer finishes with exit 0', res.code, 0);
    eq('GL3k and its line is in the log', lines(r), 1);
  }
  {
    const r = mkRepo();
    const lock = path.join(r.dir, `two-${DEFAULT_NAME}`);
    fs.chmodSync(path.join(r.common, 'info'), 0o555);
    fs.chmodSync(r.common, 0o555);
    let writable = true;
    try { fs.accessSync(r.common, fs.constants.W_OK); } catch (_e) { writable = false; }
    if (writable) {
      console.log('PASS  GL9 (skipped: this user ignores directory modes)');
    } else {
      const results = await Promise.all([child(r, 'gate-a', lock), child(r, 'gate-b', lock), child(r, 'gate-c', lock)]);
      eq('GL9 three writers on the same override with a read-only common dir: all exit 0', results.map((x) => x.code), [0, 0, 0]);
      const got = fs.readFileSync(r.log, 'utf8').split('\n').filter((l) => l !== '');
      eq('GL9a all three lines landed', got.length, 3);
      check('GL9b the hash chain is intact (each prev is the sha256 of the line before)', got.every((l, i) => {
        const prev = JSON.parse(l).prev;
        return i === 0 ? prev === '0'.repeat(64) : prev === require('crypto').createHash('sha256').update(got[i - 1]).digest('hex');
      }));
      check('GL9c the lock dir is gone and the common dir is untouched', !fs.existsSync(lock) && fs.readdirSync(r.common).join(',') === 'info');
    }
    fs.chmodSync(path.join(r.common, 'info'), 0o755);
    fs.chmodSync(r.common, 0o755);
  }
  done();
})();
