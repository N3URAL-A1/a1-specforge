'use strict';

// gate-log-lock.cjs (spec 037, FR-021): gate-log.cjs reads A1_GATE_LOG_LOCK_DIR for the lock location. The value is
// used only when it is an absolute path to a not-yet-existing directory whose parent is writable; anything else is
// ignored and the default <common .git>/a1-gate-log.lock.d applies. The mkdir/rename/rmdir protocol is unchanged.
//
// The cases drive the real appendGateLine; the lock directories it creates are observed by wrapping fs.mkdirSync
// (the module calls it through the fs object), never by a copy of the logic.
// Measured red (each re-inserted, see the wave report): ignore the env var (GL1, GL8); accept a relative path (GL2);
// drop the existence check (GL3, GL3b); drop the parent-writable check (GL4, GL4b); change the default name (GL5, GL6).

const fs = require('fs');
const path = require('path');
const { check, eq, done } = require('../lib.cjs');

const LIB = process.argv[2];
const WORK = fs.mkdtempSync(path.join(process.argv[3], 'gl-'));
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

// appends one line with ENV set to `override` (undefined = unset); returns the lock dirs that were created
function append(repo, override) {
  const saved = process.env[ENV];
  if (override === undefined) delete process.env[ENV]; else process.env[ENV] = override;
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

// GL3: existing dir ignored (it must never count as a held lock nor be removed)
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'existing.lock.d');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'keep'), 'x');
  const made = append(r, lock);
  eq('GL3 existing override dir ignored: default lock used', made, [path.join(r.common, DEFAULT_NAME)]);
  check('GL3a existing dir is left untouched', fs.existsSync(path.join(lock, 'keep')));
}
{
  const r = mkRepo();
  const lock = path.join(r.dir, 'dangling.lock.d');
  fs.symlinkSync(path.join(r.dir, 'nowhere'), lock);
  const made = append(r, lock);
  eq('GL3b dangling symlink at the override ignored: default lock used', made, [path.join(r.common, DEFAULT_NAME)]);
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

done();
