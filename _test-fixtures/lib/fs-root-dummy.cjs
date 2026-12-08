// preload (see rm-dummy.sh): fs delete calls on a path that RESOLVES to the file system root are logged and skipped; the path is
// resolved (fs.realpathSync of the path, or of its directory part), not compared as text, so "/..", "//", "/./x/.." and a symlink
// to "/" are all caught. Strings, Buffers and file: URLs are understood. Covered: rmSync, rmdirSync, unlinkSync, rm, rmdir, unlink
// (callback) and promises.rm / rmdir / unlink. NOT covered (documented in CONVENTIONS.md): a delete through child_process that uses an
// absolute path of rm (PATH `rm` is the dummy), fs.opendir tricks and native addons.
const fs = require('fs'); const path = require('path'); const { fileURLToPath } = require('url');
const asPath = (p) => (Buffer.isBuffer(p) ? p.toString() : (p instanceof URL ? fileURLToPath(p) : p));
const resolved = (p0) => {
  const p = asPath(p0);
  if (typeof p !== 'string' || p === '') return null;
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch (_) { /* absent: resolve the directory part */ }
  try { return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch (_) { return abs; }
};
const isRoot = (p) => { const r = resolved(p); return r !== null && r === path.parse(r).root; };
const hit = (p) => { fs.appendFileSync(process.env.RM_LOG, String(asPath(p)) + '\n'); };
// a1-fx-lint: allow-data names of the fs methods the dummy wraps, strings only
const SYNC = ['rmSync', 'rmdirSync', 'unlinkSync'];
for (const name of SYNC) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) { if (isRoot(p)) { hit(p); return undefined; } return orig.call(this, p, ...rest); };
}
// a1-fx-lint: allow-data names of the callback methods the dummy wraps, strings only
const CALLBACK = ['rm', 'rmdir', 'unlink'];
for (const name of CALLBACK) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) {
    if (isRoot(p)) { hit(p); const cb = rest[rest.length - 1]; if (typeof cb === 'function') process.nextTick(cb, null); return undefined; }
    return orig.call(this, p, ...rest);
  };
}
// a1-fx-lint: allow-data names of the promise methods the dummy wraps, strings only
const PROMISE = ['rm', 'rmdir', 'unlink'];
for (const name of PROMISE) {
  const orig = fs.promises[name];
  fs.promises[name] = async function (p, ...rest) { if (isRoot(p)) { hit(p); return undefined; } return orig.call(this, p, ...rest); };
}

module.exports = { isRoot, resolved };   // for the control in the counter tests: the decision is testable without a delete call
