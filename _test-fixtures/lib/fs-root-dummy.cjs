'use strict';
// preload (see rm-dummy.sh): fs delete calls on a root-like path are logged and skipped
const fs = require('fs'); const path = require('path');
const isRoot = (p) => typeof p === 'string' && p !== '' && path.resolve(p) === path.parse(path.resolve(p)).root;
const hit = (p) => { fs.appendFileSync(process.env.RM_LOG, String(p) + '\n'); };
// a1-fx-lint: allow-data names of the fs methods the dummy wraps, strings only
const WRAPPED = ['rmSync', 'rmdirSync', 'unlinkSync'];
for (const name of WRAPPED) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) { if (isRoot(p)) { hit(p); return undefined; } return orig.call(this, p, ...rest); };
}
const origRm = fs.rm;
fs.rm = function (p, ...rest) { if (isRoot(p)) { hit(p); const cb = rest[rest.length - 1]; if (typeof cb === 'function') cb(null); return undefined; } return origRm.call(this, p, ...rest); };
const origP = fs.promises.rm;
fs.promises.rm = async function (p, ...rest) { if (isRoot(p)) { hit(p); return undefined; } return origP.call(this, p, ...rest); };
