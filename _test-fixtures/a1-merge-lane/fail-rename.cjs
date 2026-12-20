'use strict';
// Preloaded into a child CLI process with NODE_OPTIONS=--require <this file> (suite a1-merge-lane, Wave 6 round 2): the Nth rename of a file
// below docs/product fails with EIO (A1_FAIL_RENAME_AT=N); with A1_FAIL_REVERT=1 every later rename or write below docs/product fails too, so the
// rollback of the renames that already happened cannot finish (a partial rollback). Not a check file (the runner globs *-checks.cjs only).

const fs = require('fs');

const failAt = Number(process.env.A1_FAIL_RENAME_AT || '0');
const failRevert = process.env.A1_FAIL_REVERT === '1';
const inProduct = (p) => String(p).split('\\').join('/').includes('docs/product/');
let renames = 0;
let broken = false;

function eio(what) {
  const e = new Error(`EIO: injected ${what}`);
  e.code = 'EIO';
  return e;
}

const realRename = fs.renameSync;
fs.renameSync = function renameSync(from, to) {
  if (failAt > 0 && inProduct(to)) {
    renames += 1;
    if (renames === failAt) { broken = true; throw eio('rename'); }
    if (broken && failRevert) throw eio('revert rename');
  }
  return realRename.apply(this, arguments);
};

const realWrite = fs.writeFileSync;
fs.writeFileSync = function writeFileSync(file) {
  if (broken && failRevert && typeof file === 'string' && inProduct(file) && !file.endsWith('.lock')) throw eio('revert write');
  return realWrite.apply(this, arguments);
};
