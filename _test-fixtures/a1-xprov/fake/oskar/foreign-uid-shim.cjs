'use strict';
// Preload (node --require) for corpus row T15c (spec 041 wave 7): the file named by XP_FOREIGN_FILE looks owned by another uid to `fs.lstatSync` (uid + 1);
// every other path is untouched. Changing a file's owner needs root, so this keeps the real claim CLI and the real transcript check in the loop; the stat of that ONE
// path is the only thing faked. Never loaded by production code.
const fs = require('fs');
const target = process.env.XP_FOREIGN_FILE;
const real = fs.lstatSync;
fs.lstatSync = function lstatSync(p, ...rest) {
  const st = real.call(this, p, ...rest);
  if (st && target && String(p) === target) return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: st.uid + 1 });
  return st;
};
