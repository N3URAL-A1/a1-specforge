'use strict';

// Preload for the "nothing started" cases: appends one line to A1_FX_MKDTEMP_LOG for every a1-verify-* directory this process creates.
// Counting the names in the shared TMPDIR would also count the directories of a suite that runs beside this one.
const fs = require('fs');
const path = require('path');

const log = process.env.A1_FX_MKDTEMP_LOG;
if (log) {
  const original = fs.mkdtempSync;
  fs.mkdtempSync = function mkdtempSync(prefix, ...rest) {
    if (path.basename(String(prefix)).startsWith('a1-verify-')) fs.appendFileSync(log, 'mkdtemp\n');
    return original.call(fs, prefix, ...rest);
  };
}
